using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using System.Security.Cryptography;
using System.Text.Json;

sealed partial class Node{
    record DisplayLayout(string Name,int Size,bool Fill,string?[] Keys,bool Permanent=false);
    record DisplayGrant(string Owner,string Version,DateTimeOffset? Until,DisplayLayout Layout);
    record LabelEdit(string Name);
    readonly Lock displayGate=new();
    readonly Dictionary<string,CancellationTokenSource> screens=[];
    string Displays=>Path.Combine(Folder,"Displays");
    string GrantPath(string id)=>Path.Combine(Displays,id+".dat");
    DisplayGrant? GrantFor(string id){
        if(id.Length!=64||!id.All(Uri.IsHexDigit))return null;
        try{
            return JsonSerializer.Deserialize<DisplayGrant>(ProtectedData.Unprotect(File.ReadAllBytes(GrantPath(id)),null,DataProtectionScope.CurrentUser));
        }catch{return null;}
    }
    static bool UiPost(HttpContext ctx)=>SameOrigin(ctx)&&ctx.Request.Headers.ContainsKey("X-CameraView");
    void DisplayRoutes(WebApplication app){
        app.MapPost("/mobile/api/name/{key}",(HttpContext ctx,string key,LabelEdit edit)=>{
            var state=(State)ctx.Items["state"]!;
            if(!UiPost(ctx)||!state.Data.Policy.Accounts[(string)ctx.Items["user"]!].Admin)return Results.StatusCode(403);
            var camera=MobileAllowed(ctx,key);
            if(camera==null)return Results.NotFound();
            try{CameraLabels.Set(camera,edit.Name??"",state.Data.Settings.Cameras);}
            catch(ArgumentException){return Results.BadRequest();}
            return Results.Ok(new{name=CameraLabels.Get(camera)});
        });
        app.MapPost("/mobile/api/displays",(HttpContext ctx,DisplayLayout layout)=>{
            var state=(State)ctx.Items["state"]!;
            var owner=(string)ctx.Items["user"]!;
            if(!UiPost(ctx)||!state.Data.Policy.Accounts[owner].Admin)return Results.StatusCode(403);
            if(string.IsNullOrWhiteSpace(layout.Name)||layout.Name.Length>60||layout.Size is <1 or >3||
                layout.Keys==null||layout.Keys.Length!=layout.Size*layout.Size)return Results.BadRequest();
            var keys=layout.Keys.OfType<string>().ToArray();
            if(keys.Length==0||keys.Distinct().Count()!=keys.Length||keys.Any(k=>MobileAllowed(ctx,k)==null))return Results.BadRequest();
            var secret=Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
            var grant=new DisplayGrant(owner,state.Version,layout.Permanent?null:DateTimeOffset.UtcNow.AddDays(30),layout);
            lock(displayGate){
                Directory.CreateDirectory(Displays);
                File.WriteAllBytes(GrantPath(Digest(secret)),ProtectedData.Protect(JsonSerializer.SerializeToUtf8Bytes(grant),null,DataProtectionScope.CurrentUser));
            }
            return Results.Ok(new{secret,grant.Until});
        });
        app.MapGet("/mobile/api/displays",(HttpContext ctx)=>{
            var state=(State)ctx.Items["state"]!;
            var owner=(string)ctx.Items["user"]!;
            if(!state.Data.Policy.Accounts[owner].Admin)return Results.StatusCode(403);
            lock(displayGate){
                Directory.CreateDirectory(Displays);
                return Results.Ok(Directory.EnumerateFiles(Displays,"*.dat").Select(f=>Path.GetFileNameWithoutExtension(f))
                    .Select(id=>(id,g:GrantFor(id))).Where(x=>x.g?.Owner==owner)
                    .Select(x=>new{x.id,x.g!.Layout.Name,x.g.Until,active=x.g.Version==state.Version&&(x.g.Until==null||x.g.Until>DateTimeOffset.UtcNow)}).ToArray());
            }
        });
        app.MapDelete("/mobile/api/displays/{id}",(HttpContext ctx,string id)=>{
            if(!UiPost(ctx))return Results.StatusCode(403);
            lock(displayGate){
                if(GrantFor(id)?.Owner!=(string)ctx.Items["user"]!)return Results.NotFound();
                File.Delete(GrantPath(id));
                if(screens.Remove(id,out var end))end.Cancel();
            }
            return Results.NoContent();
        });
        app.MapPost("/mobile/display/{action}",async (HttpContext ctx,string action)=>{
            var secret=ctx.Request.Headers["X-Display"].ToString();
            var state=current;
            if(state==null||!SameOrigin(ctx)||secret.Length!=64){ctx.Response.StatusCode=401;return;}
            var id=Digest(secret);
            DisplayGrant? grant;
            CancellationToken revoke;
            lock(displayGate){
                grant=GrantFor(id);
                if(grant==null||grant.Version!=state.Version||grant.Until<=DateTimeOffset.UtcNow||
                    !state.Data.Policy.Accounts.TryGetValue(grant.Owner,out var account)||!account.Admin){
                    ctx.Response.StatusCode=401;return;
                }
                if(!screens.TryGetValue(id,out var end))screens[id]=end=new();
                revoke=end.Token;
            }
            ctx.Items["state"]=state;ctx.Items["user"]=grant.Owner;
            var layout=grant.Layout;
            var keys=layout.Keys.OfType<string>().ToArray();
            if(keys.Any(k=>MobileAllowed(ctx,k)==null)){ctx.Response.StatusCode=403;return;}
            if(action=="layout"){
                var cameras=layout.Keys.Select(k=>k==null?null:new{key=k,name=CameraLabels.Get(MobileAllowed(ctx,k)!)}).ToArray();
                await ctx.Response.WriteAsJsonAsync(new{layout.Size,layout.Fill,cameras,now=DateTimeOffset.Now});return;
            }
            if(action!="grid"||!ctx.Request.Query["key"].SequenceEqual(keys)){ctx.Response.StatusCode=403;return;}
            using var cancel=CancellationTokenSource.CreateLinkedTokenSource(ctx.RequestAborted,state.End.Token,revoke);
            if(grant.Until is {} until)cancel.CancelAfter(TimeSpan.FromSeconds(Math.Max(1,(until-DateTimeOffset.UtcNow).TotalSeconds)));
            ctx.RequestAborted=cancel.Token;
            ctx.Items["session"]=new Session(grant.Owner,grant.Until?.UtcDateTime??DateTime.MaxValue);
            try{await GridStream(ctx);}catch{ctx.Abort();}
        });
    }
}
