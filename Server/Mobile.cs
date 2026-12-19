using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using System.Diagnostics;
using System.Globalization;
using System.Net;
using System.Security.Cryptography;
using System.Text;

sealed partial class Node{
    static bool SameOrigin(HttpContext ctx){
        var origin=ctx.Request.Headers.Origin.ToString();
        return origin.Length==0 || Uri.TryCreate(origin,UriKind.Absolute,out var uri)
            && uri.Scheme==ctx.Request.Scheme && uri.Authority==ctx.Request.Host.Value;
    }
    void MobilePublicRoutes(WebApplication app){
        app.MapGet("/mobile/assets/{file}",(HttpContext ctx,string file)=>{
            if(file is not ("index.html" or "app.js" or "style.css" or "sw.js" or "manifest.webmanifest" or "icon.svg" or "192.png" or "512.png"))return Results.NotFound();
            var asset=typeof(Node).Assembly.GetManifestResourceStream("Mobile."+file);
            if(asset==null)return Results.NotFound();
            if(file=="sw.js")ctx.Response.Headers["Service-Worker-Allowed"]="/mobile/";
            ctx.Response.Headers.ContentSecurityPolicy="default-src 'self'; img-src 'self' blob:; media-src 'self' blob:; frame-ancestors 'none'; object-src 'none'";
            var mime=file.EndsWith(".png")?"image/png":file.EndsWith(".js")?"text/javascript":file.EndsWith(".css")?"text/css":file.EndsWith(".svg")?"image/svg+xml":file.EndsWith(".webmanifest")?"application/manifest+json":"text/html";
            return Results.Stream(asset,mime);
        });
        app.MapPost("/mobile/login",(HttpContext ctx,Login login)=>{
            if(!SameOrigin(ctx))return Results.StatusCode(403);
            var state=current;if(state==null)return Results.StatusCode(503);
            var user=login.Name?.Trim().ToLowerInvariant();
            if(string.IsNullOrEmpty(user)||string.IsNullOrEmpty(login.Password)||!state.Data.Policy.Verify(user,login.Password))return Results.Unauthorized();
            foreach(var pair in state.Sessions)if(pair.Value.Expires<=DateTime.UtcNow)state.Sessions.TryRemove(pair.Key,out _);
            if(state.Sessions.Count>=500)return Results.StatusCode(429);
            var token=Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
            state.Sessions[Digest(token)]=new(user,DateTime.UtcNow.AddHours(12));Store(state);
            ctx.Response.Cookies.Append("cv_session",token,new CookieOptions{HttpOnly=true,Secure=true,SameSite=SameSiteMode.Strict,Path="/mobile",MaxAge=TimeSpan.FromHours(12)});
            return Results.NoContent();
        }).RequireRateLimiting("login");
    }
    static readonly SemaphoreSlim conversions=new(2);
    static readonly SemaphoreSlim comparisons=new(2);
    // Relay sends a four-byte little-endian length followed by one JPEG.
    sealed class TileSink(int slot,System.Threading.Channels.ChannelWriter<(int,byte[])> queue):MemoryStream{
        long next;
        public override ValueTask WriteAsync(ReadOnlyMemory<byte> buffer,CancellationToken token=default){
            token.ThrowIfCancellationRequested();
            if(Environment.TickCount64>=next){
                next=Environment.TickCount64+180;
                queue.TryWrite((slot,buffer.ToArray()));
            }
            return ValueTask.CompletedTask;
        }
    }
    async Task GridStream(HttpContext ctx){
        var keys=ctx.Request.Query["key"];
        if(keys.Count is <1 or >9||keys.Distinct().Count()!=keys.Count){ctx.Response.StatusCode=400;return;}
        var cams=keys.Select(key=>MobileAllowed(ctx,key!)).ToArray();
        if(cams.Any(c=>c==null)){ctx.Response.StatusCode=404;return;}
        var relay=((State)ctx.Items["state"]!).Relay;
        using var stop=CancellationTokenSource.CreateLinkedTokenSource(ctx.RequestAborted);
        var queue=System.Threading.Channels.Channel.CreateBounded<(int,byte[])>(new System.Threading.Channels.BoundedChannelOptions(12){
            SingleReader=true,FullMode=System.Threading.Channels.BoundedChannelFullMode.DropOldest});
        async Task Pump(Camera camera,int slot){
            using var sink=new TileSink(slot,queue.Writer);
            while(!stop.IsCancellationRequested){
                try{await relay.Send(camera,false,sink,stop.Token);}
                catch(Exception) when(!stop.IsCancellationRequested){}
                await Task.Delay(3000,stop.Token);
            }
        }
        ctx.Response.ContentType="application/octet-stream";
        ctx.Response.Headers["X-Accel-Buffering"]="no";
        var pumps=cams.Select((c,i)=>Pump(c!,i)).ToArray();
        try{
            await foreach(var (slot,frame) in queue.Reader.ReadAllAsync(stop.Token)){
                await ctx.Response.Body.WriteAsync(new byte[]{(byte)slot},stop.Token);
                await ctx.Response.Body.WriteAsync(frame,stop.Token);
                await ctx.Response.Body.FlushAsync(stop.Token);
            }
        }finally{
            stop.Cancel();
            await Task.WhenAll(pumps).ConfigureAwait(ConfigureAwaitOptions.SuppressThrowing);
        }
    }
    void MobileRoutes(WebApplication app){
        DisplayRoutes(app);
        app.MapGet("/mobile/api/grid",GridStream);
        app.MapPost("/mobile/api/export/{key}/{day}",ExportMobile);
        app.MapGet("/mobile/api/timeline/{key}/{day}",(HttpContext ctx,string key,string day)=>{
            var camera=MobileAllowed(ctx,key);
            if(camera==null)return Results.NotFound();
            return Results.Ok(Segments(((State)ctx.Items["state"]!).Data.Settings,camera,day)
                .OrderBy(s=>s.Start).Select(s=>new{s.Id,s.Start,s.End}).ToArray());
        });
        app.MapGet("/mobile/",()=>Results.Redirect("/mobile/assets/index.html"));
        app.MapGet("/mobile/api/catalog",(HttpContext ctx)=>{
            var state=(State)ctx.Items["state"]!;var user=(string)ctx.Items["user"]!;
            var rows=state.Data.Settings.Cameras.Where(c=>!c.Removed&&state.Data.Policy.Allowed(user,c))
                .Select(c=>new ChannelInfo(ChannelId.Of(c.Key),CameraLabels.Get(c),c.Server,c.Sub!="",state.Data.Policy.Allowed(user,c,true)&&c.Mode!="Disabled")).ToArray();
            return Results.Ok(new{server=Environment.MachineName,cameras=rows,clips=state.Data.Settings.Clips,ptz=state.Data.Policy.Accounts[user].Admin,now=DateTimeOffset.Now});
        });
        app.MapPost("/mobile/api/ptz/{key}/{direction}",async (HttpContext ctx,string key,string direction)=>{
            var state=(State)ctx.Items["state"]!;
            if(!SameOrigin(ctx)||!ctx.Request.Headers.ContainsKey("X-CameraView")||
                !state.Data.Policy.Accounts[(string)ctx.Items["user"]!].Admin)return Results.StatusCode(403);
            var camera=MobileAllowed(ctx,key);
            if(camera==null)return Results.NotFound();
            if(camera.Url=="demo")return Results.StatusCode(422);
            var (x,y,z)=direction switch{
                "left"=>(-1,0,0),"right"=>(1,0,0),"up"=>(0,1,0),"down"=>(0,-1,0),
                "in"=>(0,0,1),"out"=>(0,0,-1),_=>(0,0,0)};
            if(direction!="check"&&x==0&&y==0&&z==0)return Results.BadRequest();
            if(!motorLocks.TryAdd(key,0))return Results.StatusCode(409);
            try{
                using var motor=new Ptz(camera);
                await motor.Connect();
                if(direction=="check")return Results.Ok(new{motor.Pan,motor.Zoom});
                if(z==0?!motor.Pan:!motor.Zoom)return Results.StatusCode(422);
                await motor.Pulse(x,y,z,ctx.RequestAborted);
                return Results.NoContent();
            }catch(NotSupportedException){return Results.StatusCode(422);}
            finally{motorLocks.TryRemove(key,out _);}
        }).RequireRateLimiting("probes");
        app.MapPost("/mobile/api/logout",(HttpContext ctx)=>{
            if(!SameOrigin(ctx))return Results.StatusCode(403);
            var state=(State)ctx.Items["state"]!;
            var token=ctx.Request.Cookies["cv_session"]??"";
            if(state.Sessions.TryRemove(Digest(token),out var session)){session.End.Cancel();Store(state);}
            ctx.Response.Cookies.Delete("cv_session",new CookieOptions{Path="/mobile"});
            return Results.NoContent();
        });
        app.MapGet("/mobile/api/signal/{key}",async (HttpContext ctx,string key)=>{
            var camera=MobileAllowed(ctx,key);
            if(camera==null)return Results.NotFound();
            var state=(State)ctx.Items["state"]!;
            bool online=await state.Relay.Check(camera,ctx.RequestAborted);
            return Results.Ok(new{online});
        }).RequireRateLimiting("probes");
        app.MapGet("/mobile/api/alerts",(HttpContext ctx)=>{
            var state=(State)ctx.Items["state"]!;var user=(string)ctx.Items["user"]!;
            return Results.Ok(state.Data.Settings.Cameras.Where(c=>!c.Removed&&c.Mode!="Disabled"&&state.Data.Policy.Allowed(user,c,true))
                .Select(c=>(Key:ChannelId.Of(c.Key),Ticks:Engine.Motion(ChannelId.Of(c.Key))))
                .Where(x=>x.Ticks>DateTime.UtcNow.AddSeconds(-20).Ticks).ToDictionary(x=>x.Key,x=>x.Ticks));
        });
        app.MapGet("/mobile/api/clips",(HttpContext ctx)=>{
            var state=(State)ctx.Items["state"]!;var user=(string)ctx.Items["user"]!;
            var allowed=state.Data.Settings.Cameras.Where(c=>!c.Removed&&state.Data.Policy.Allowed(user,c,true))
                .ToDictionary(c=>EventClip.Identity(c.Key),CameraLabels.Get);
            var keys=state.Data.Settings.Cameras.Where(c=>!c.Removed&&state.Data.Policy.Allowed(user,c,true))
                .ToDictionary(c=>EventClip.Identity(c.Key),c=>ChannelId.Of(c.Key));
            var clips=EventClip.Load(Path.Combine(Folder,"Clips"),allowed,false);
            return Results.Ok(clips.Take(ctx.Request.Query["recent"]=="true"?12:clips.Count)
                .Select(c=>new{c.Id,c.Name,c.When,c.BeforeMs,c.LengthMs,key=keys[c.CameraId]}));
        });
        app.MapGet("/mobile/api/clips/{id}",(HttpContext ctx,string id)=>FindClip(ctx,id) is {} clip
            ?Results.File(clip.FilePath,"video/mp4",enableRangeProcessing:true):Results.NotFound());
        app.MapGet("/mobile/api/clips/{id}/thumbnail",Thumbnail);
        app.MapGet("/mobile/api/live/{key}",async (HttpContext ctx,string key,bool main)=>{
            var camera=MobileAllowed(ctx,key);if(camera==null){ctx.Response.StatusCode=404;return;}
            ctx.Response.ContentType="multipart/x-mixed-replace; boundary=frame";
            await ((State)ctx.Items["state"]!).Relay.Send(camera,main,ctx.Response.Body,ctx.RequestAborted,true);
        });
        app.MapGet("/mobile/api/videos/{key}/{day}",(HttpContext ctx,string key,string day)=>{
            var camera=MobileAllowed(ctx,key);if(camera==null)return Results.NotFound();
            var files=FilesFor(((State)ctx.Items["state"]!).Data.Settings,camera,day).OrderByDescending(x=>x.Item.Name).ToList();
            // A segment still held by the recorder may have no readable MKV header.
            while(files.Count>0){
                try{
                    using var input=File.Open(files[0].Path,FileMode.Open,FileAccess.Read,FileShare.Read);
                    if(input.Length>0)break;
                }catch(IOException){}
                files.RemoveAt(0);
            }
            return Results.Ok(files.Select(x=>x.Item).Reverse().ToArray());
        });
        app.MapGet("/mobile/api/videos/{key}/{day}/{id}",async (HttpContext ctx,string key,string day,string id)=>{
            var camera=MobileAllowed(ctx,key);if(camera==null){ctx.Response.StatusCode=404;return;}
            var file=FilesFor(((State)ctx.Items["state"]!).Data.Settings,camera,day).FirstOrDefault(x=>x.Item.Id==id);
            if(file.Path==null){ctx.Response.StatusCode=404;return;}
            var small=ctx.Request.Query["tile"]=="1";
            var pool=small?comparisons:conversions;
            if(!await pool.WaitAsync(small?20000:0,ctx.RequestAborted)){ctx.Response.StatusCode=429;return;}
            try{
            var info=new ProcessStartInfo(StreamWorker.Exe){UseShellExecute=false,CreateNoWindow=true,RedirectStandardOutput=true,RedirectStandardError=true};
            if(int.TryParse(ctx.Request.Query["offset"],out var offset)&&offset is >0 and <86400){
                info.ArgumentList.Add("-ss");info.ArgumentList.Add(offset.ToString());
            }
            foreach(var arg in new[]{"-v","error","-threads","2","-i",file.Path,"-map","0:v:0"})info.ArgumentList.Add(arg);
            if(small){
                foreach(var arg in new[]{"-t","12","-an","-vf","fps=8,scale=480:-2","-filter_threads","1"})info.ArgumentList.Add(arg);
            }else foreach(var arg in new[]{"-map","0:a?"})info.ArgumentList.Add(arg);
            foreach(var arg in new[]{"-c:v","libx264","-threads","2","-g","30","-preset","veryfast","-pix_fmt","yuv420p","-c:a","aac","-movflags","frag_keyframe+empty_moov+default_base_moof","-f","mp4","pipe:1"})info.ArgumentList.Add(arg);
            using var process=Process.Start(info)!;
            process.BeginErrorReadLine();
            using var cancel=ctx.RequestAborted.Register(()=>{try{if(!process.HasExited)process.Kill(true);}catch{}});
            ctx.Response.ContentType="video/mp4";
            try{await process.StandardOutput.BaseStream.CopyToAsync(ctx.Response.Body,ctx.RequestAborted);await process.WaitForExitAsync(ctx.RequestAborted);}
            finally{if(!process.HasExited)process.Kill(true);}
            }finally{pool.Release();}
        });
    }
    record MobileClip(string Id,string Key,int BeforeMs,int LengthMs,bool Demo){
        public string FilePath{get;init;}="";
    }
    MobileClip? FindClip(HttpContext ctx,string id){
        if(!Guid.TryParseExact(id,"N",out _))return null;
        var state=(State)ctx.Items["state"]!;
        var user=(string)ctx.Items["user"]!;
        var path=Path.Combine(Folder,"Clips",id);
        try{
            var clip=System.Text.Json.JsonSerializer.Deserialize<MobileClip>(File.ReadAllBytes(path+".json"));
            if(clip==null||clip.Demo||clip.Id!=id||clip.LengthMs is <=0 or >180000||!File.Exists(path+".mp4"))return null;
            if(!state.Data.Settings.Cameras.Any(c=>!c.Removed&&EventClip.Identity(c.Key)==clip.Key&&state.Data.Policy.Allowed(user,c,true)))return null;
            return clip with{FilePath=path+".mp4"};
        }catch(Exception ex)when(ex is IOException or System.Text.Json.JsonException){return null;}
    }
    readonly SemaphoreSlim previews=new(2);
    readonly Dictionary<string,byte[]> images=new();
    async Task<IResult> Thumbnail(HttpContext ctx,string id){
        var clip=FindClip(ctx,id);
        if(clip==null)return Results.NotFound();
        await previews.WaitAsync(ctx.RequestAborted);
        try{
            lock(images)if(images.TryGetValue(id,out var hit))return Results.Bytes(hit,"image/jpeg");
            using var limit=CancellationTokenSource.CreateLinkedTokenSource(ctx.RequestAborted);
            limit.CancelAfter(10000);
            var info=EventClip.FF();
            info.RedirectStandardOutput=true;
            var offset=Math.Clamp(clip.BeforeMs,0,Math.Max(0,clip.LengthMs-EventClip.Step))/1000d;
            foreach(var arg in new[]{"-nostdin","-v","error","-threads","1","-ss",offset.ToString(CultureInfo.InvariantCulture),
                "-i",clip.FilePath,"-frames:v","1","-vf","scale=320:180","-c:v","mjpeg","-threads","1","-q:v","4","-f","image2pipe","pipe:1"})
                info.ArgumentList.Add(arg);
            using var process=Process.Start(info)!;
            using var kill=limit.Token.Register(()=>{try{process.Kill(true);}catch{}});
            process.BeginErrorReadLine();
            using var output=new MemoryStream();
            await process.StandardOutput.BaseStream.CopyToAsync(output,limit.Token);
            await process.WaitForExitAsync(limit.Token);
            if(process.ExitCode!=0||output.Length==0)return Results.NotFound();
            var data=output.ToArray();
            lock(images){
                if(images.Count>=256)images.Remove(images.Keys.First());
                images[id]=data;
            }
            return Results.Bytes(data,"image/jpeg");
        }finally{previews.Release();}
    }
    readonly System.Collections.Concurrent.ConcurrentDictionary<string,byte> motorLocks=new();
    static Camera? MobileAllowed(HttpContext ctx,string key){
        var state=(State)ctx.Items["state"]!;
        return state.Data.Settings.Cameras.SingleOrDefault(c=>!c.Removed&&ChannelId.Of(c.Key)==key&&state.Data.Policy.Allowed((string)ctx.Items["user"]!,c));
    }
}
