using System.Text.Json;

// Camera.Name remains the archive directory. Labels follow the stable camera key.
static class CameraLabels{
    static readonly string Dir=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"BlueVMS","Viewer");
    static readonly string FileName=Path.Combine(Dir,"labels.json");
    static readonly Lock Gate=new();
    static Dictionary<string,string> labels=[];
    static long next;
    static DateTime stamp;
    static string Id(Camera c)=>c.Owner?.Address=="127.0.0.1"?c.WireKey:ChannelId.Of(c.Key);
    static void Refresh(){
        var updated=File.GetLastWriteTimeUtc(FileName);
        if(updated==stamp)return;
        labels=File.Exists(FileName)?JsonSerializer.Deserialize<Dictionary<string,string>>(File.ReadAllText(FileName))??[]:[];
        stamp=updated;
    }
    public static string Get(Camera c){
        lock(Gate){
            if(Environment.TickCount64>=next){
                next=Environment.TickCount64+1000;
                try{Refresh();}catch{return c.Name;}
            }
            return labels.GetValueOrDefault(Id(c),c.Name);
        }
    }
    public static void Set(Camera camera,string value,IEnumerable<Camera> cameras){
        value=value.Trim();
        if(value.Length is <1 or >64||value.Any(char.IsControl))throw new ArgumentException("Tên phải có từ 1 đến 64 ký tự.");
        lock(Gate){
            Directory.CreateDirectory(Dir);
            using var guard=File.Open(FileName+".lock",FileMode.OpenOrCreate,FileAccess.Write,FileShare.None);
            Refresh();
            if(cameras.Any(c=>c.Key!=camera.Key&&!c.Removed&&Get(c).Equals(value,StringComparison.OrdinalIgnoreCase)))
                throw new ArgumentException("Tên camera đã được sử dụng.");
            var copy=new Dictionary<string,string>(labels);
            if(value==camera.Name)copy.Remove(Id(camera));
            else copy[Id(camera)]=value;
            File.WriteAllText(FileName+".tmp",JsonSerializer.Serialize(copy));
            File.Move(FileName+".tmp",FileName,true);
            labels=copy;
        }
    }
}
