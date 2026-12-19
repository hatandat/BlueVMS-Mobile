// Copy into Server/ and call await node.CheckPush(phone,camera,clip.Id);
// in Smoke.Run after mobile login and retrieval of the permitted event clip.
// Run dotnet run --project Server/CameraView.Server.csproj -c Release -- --self-test
using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

sealed partial class Node{
    // Exercise the production sender without contacting a push provider.
    sealed class TestBrowser(ECDiffieHellman browser,byte[] auth,string key):HttpMessageHandler{
        public readonly List<string> Received=[];
        static ECParameters Point(byte[] p)=>new(){
            Curve=ECCurve.NamedCurves.nistP256,Q=new ECPoint{X=p[1..33],Y=p[33..65]}
        };
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage req,CancellationToken token){
            var header=req.Headers.GetValues("Authorization").Single();
            var jwt=header.Split(',')[0]["vapid t=".Length..].Split('.');
            using var verifier=ECDsa.Create(Point(Un64(key)));
            if(!header.EndsWith("k="+key)||!verifier.VerifyData(Encoding.ASCII.GetBytes(jwt[0]+"."+jwt[1]),Un64(jwt[2]),HashAlgorithmName.SHA256))
                throw new InvalidDataException("VAPID signature");
            using var claims=JsonDocument.Parse(Un64(jwt[1]));
            if(claims.RootElement.GetProperty("aud").GetString()!=req.RequestUri!.GetLeftPart(UriPartial.Authority))
                throw new InvalidDataException("VAPID audience");
            var body=await req.Content!.ReadAsByteArrayAsync(token);
            if(!req.Content.Headers.ContentEncoding.Contains("aes128gcm")||body[20]!=65)throw new InvalidDataException();
            var sender=body[21..86];
            using var peer=ECDiffieHellman.Create(Point(sender));
            var shared=browser.DeriveRawSecretAgreement(peer.PublicKey);
            byte[] context=[.."WebPush: info\0"u8,..Public(browser.ExportParameters(false)),..sender];
            var ikm=HKDF.DeriveKey(HashAlgorithmName.SHA256,shared,32,auth,context);
            byte[] Derive(int length,string label)=>HKDF.DeriveKey(HashAlgorithmName.SHA256,ikm,length,body[..16],Encoding.ASCII.GetBytes("Content-Encoding: "+label+"\0"));
            using var cipher=new AesGcm(Derive(16,"aes128gcm"),16);
            var plain=new byte[body.Length-86-16];
            cipher.Decrypt(Derive(12,"nonce"),body[86..^16],body[^16..],plain);
            if(plain[^1]!=2)throw new InvalidDataException("Web Push delimiter");
            using var message=JsonDocument.Parse(plain[..^1]);
            Received.Add(message.RootElement.GetProperty("url").GetString()!);
            return new HttpResponseMessage(HttpStatusCode.Created);
        }
    }
    internal async Task CheckPush(HttpClient phone,Camera camera,string id){
        using var browser=ECDiffieHellman.Create(ECCurve.NamedCurves.nistP256);
        var auth=RandomNumberGenerator.GetBytes(16);
        var key=(await phone.GetFromJsonAsync<JsonElement>("api/push-key")).GetProperty("key").GetString()!;
        var sink=new TestBrowser(browser,auth,key);
        using var transport=new HttpClient(sink);
        pushHttp=transport;
        try{
            var subscription=new PushSubscription("https://web.push.apple.com/test",new(B64(Public(browser.ExportParameters(false))),B64(auth)));
            (await phone.PostAsJsonAsync("api/push",subscription)).EnsureSuccessStatusCode();
            var clip=EventClip.Load(Path.Combine(Folder,"Clips"),new(){{EventClip.Identity(camera.Key),camera.Name}},false).Single(x=>x.Id==id);
            var state=current!;
            await PushClip(state.Data.Settings.Cameras.Single(c=>c.Key==camera.Key),clip,state,default);
            (await phone.PostAsJsonAsync("api/push-remove",subscription)).EnsureSuccessStatusCode();
            await PushClip(state.Data.Settings.Cameras.Single(c=>c.Key==camera.Key),clip,state,default);
            if(sink.Received.Single()!="/mobile/assets/index.html#clip="+id)throw new InvalidDataException("Push clip");
            Console.WriteLine("OK local Web Push subscription, VAPID, decryption, event URL and unsubscribe");
        }finally{pushHttp=defaultPushHttp;}
    }
}
