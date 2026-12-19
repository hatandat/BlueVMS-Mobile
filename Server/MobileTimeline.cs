using Microsoft.AspNetCore.Http;
using System.Diagnostics;
using System.Globalization;
using System.Text;
using System.Buffers.Binary;

sealed partial class Node{
    record Segment(string Id,string Path,int Start,double End);
    static IEnumerable<Segment> Segments(Settings settings,Camera camera,string day){
        var header=new byte[8192];
        foreach(var (item,path) in FilesFor(settings,camera,day)){
            if(item.Name.Length<8||!TimeOnly.TryParseExact(item.Name[..8],"HH-mm-ss",CultureInfo.InvariantCulture,DateTimeStyles.None,out var time))continue;
            int start=(int)time.ToTimeSpan().TotalSeconds;
            double duration;
            try{
                using var file=File.Open(path,FileMode.Open,FileAccess.Read,FileShare.Read);
                int count=file.Read(header);
                // FFmpeg Matroska Info: Duration is a big-endian float in timestamp ticks.
                var info=header.AsSpan(0,count);
                int scale=info.IndexOf(new byte[]{0x2a,0xd7,0xb1,0x83});
                int len=info.IndexOf(new byte[]{0x44,0x89,0x88});
                if(scale<0||scale+7>count||len<scale||len+11>count)continue;
                int tick=(header[scale+4]<<16)|(header[scale+5]<<8)|header[scale+6];
                duration=BinaryPrimitives.ReadDoubleBigEndian(info.Slice(len+3,8))*tick/1e9;
                if(!double.IsFinite(duration)||duration<=0||duration>86400)continue;
            }catch(IOException){continue;}
            yield return new(item.Id,path,start,start+duration);
        }
    }
    async Task<IResult> ExportMobile(HttpContext ctx,string key,string day,int start,int minutes){
        var camera=MobileAllowed(ctx,key);
        if(camera==null)return Results.NotFound();
        if(!SameOrigin(ctx)||!ctx.Request.Headers.ContainsKey("X-CameraView"))return Results.StatusCode(403);
        if(start is <0 or >=86400||minutes is <1 or >60||
           !DateTime.TryParseExact(day,"yyyy-MM-dd",CultureInfo.InvariantCulture,DateTimeStyles.None,out var date))return Results.BadRequest();
        if(!await conversions.WaitAsync(0,ctx.RequestAborted))return Results.StatusCode(429);
        try{
            var settings=((State)ctx.Items["state"]!).Data.Settings;
            var end=start+60*minutes;
            var parts=Segments(settings,camera,day);
            if(end>86400)parts=parts.Concat(Segments(settings,camera,date.AddDays(1).ToString("yyyy-MM-dd",CultureInfo.InvariantCulture))
                .Select(s=>s with{Start=s.Start+86400,End=s.End+86400}));
            var ordered=parts.Where(s=>s.End>start&&s.Start<end).OrderBy(s=>s.Start).ThenByDescending(s=>s.End).DistinctBy(s=>s.Start).ToArray();
            double cursor=start;
            var list=new StringBuilder("ffconcat version 1.0\n");
            for(int i=0;i<ordered.Length;i++){
                var s=ordered[i];
                if(s.Start>cursor+0.55)return Results.StatusCode(409);
                var safe=s.Path.Replace('\\','/').Replace("'","'\\''");
                list.AppendLine($"file '{safe}'");
                if(i+1<ordered.Length)list.AppendLine($"duration {ordered[i+1].Start-s.Start}");
                cursor=s.End;
            }
            if(ordered.Length==0||ordered[0].Start>start||cursor<end-0.55)return Results.StatusCode(409);
            var token=ctx.RequestAborted;
            var dir=Directory.CreateTempSubdirectory("CV-Mobile-");
            var output=Path.Combine(dir.FullName,"clip.mp4");
            try{
                await File.WriteAllTextAsync(Path.Combine(dir.FullName,"files.txt"),list.ToString(),new UTF8Encoding(false),token);
                var info=new ProcessStartInfo(StreamWorker.Exe){WorkingDirectory=dir.FullName,UseShellExecute=false,CreateNoWindow=true,RedirectStandardError=true};
                foreach(var arg in new[]{"-nostdin","-v","error","-xerror","-protocol_whitelist","file","-f","concat","-safe","0","-i","files.txt",
                    "-ss",(start-ordered[0].Start).ToString(),"-t",(minutes*60).ToString(),"-map","0:v:0","-map","0:a:0?",
                    "-c:v","libx264","-preset","veryfast","-threads","2","-pix_fmt","yuv420p","-c:a","aac","-movflags","+faststart","clip.mp4"})info.ArgumentList.Add(arg);
                using var process=Process.Start(info)!;
                process.BeginErrorReadLine();
                using var kill=token.Register(()=>{try{process.Kill(true);}catch{}});
                await process.WaitForExitAsync();
                token.ThrowIfCancellationRequested();
                if(process.ExitCode!=0||new FileInfo(output).Length<512)return Results.StatusCode(422);
                var stream=new FileStream(output,FileMode.Open,FileAccess.Read,FileShare.Read|FileShare.Delete,65536,FileOptions.DeleteOnClose|FileOptions.Asynchronous);
                ctx.Response.RegisterForDispose(stream);
                return Results.Stream(stream,"video/mp4",$"BlueVMS-{day}-{start/3600:00}{start/60%60:00}{start%60:00}-{minutes}min.mp4");
            }finally{
                File.Delete(Path.Combine(dir.FullName,"files.txt"));
                ctx.Response.OnCompleted(()=>{try{File.Delete(output);dir.Delete();}catch(IOException){}return Task.CompletedTask;});
            }
        }finally{conversions.Release();}
    }
}
