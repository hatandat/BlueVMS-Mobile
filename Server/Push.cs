using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

record PushKeys(string P256dh,string Auth);
record PushSubscription(string Endpoint,PushKeys Keys);
record SavedPush(string User,string Endpoint,string P256dh,string Auth);

sealed partial class Node{
    readonly Lock pushGate=new();
    readonly Dictionary<string,SavedPush> subscriptions=[];
    ECDsa? vapid;
    static readonly HttpClient defaultPushHttp=new(new HttpClientHandler{AllowAutoRedirect=false,UseProxy=false}){Timeout=TimeSpan.FromSeconds(15)};
    HttpClient pushHttp=defaultPushHttp;
    static string B64(byte[] bytes)=>Convert.ToBase64String(bytes).TrimEnd('=').Replace('+','-').Replace('/','_');
    static byte[] Un64(string value)=>Convert.FromBase64String(value.Replace('-','+').Replace('_','/')+new string('=',(4-value.Length%4)%4));
    static byte[] Public(ECParameters key)=>[4,..key.Q.X!,..key.Q.Y!];
    string PushPath=>Path.Combine(Folder,"push.dat");
    void LoadPush(){
        lock(pushGate){
            if(vapid!=null)return;
            try{
                var raw=ProtectedData.Unprotect(File.ReadAllBytes(PushPath),null,DataProtectionScope.CurrentUser);
                var saved=JsonSerializer.Deserialize<PushStore>(raw)!;
                vapid=ECDsa.Create();vapid.ImportECPrivateKey(Un64(saved.Key),out _);
                foreach(var item in saved.Subscriptions)subscriptions[item.Endpoint]=item;
            }catch(FileNotFoundException){
                vapid=ECDsa.Create(ECCurve.NamedCurves.nistP256);SavePush();
            }
        }
    }
    record PushStore(string Key,SavedPush[] Subscriptions);
    void SavePush(){
        lock(pushGate){
            Directory.CreateDirectory(Folder);
            var raw=JsonSerializer.SerializeToUtf8Bytes(new PushStore(B64(vapid!.ExportECPrivateKey()),subscriptions.Values.ToArray()));
            File.WriteAllBytes(PushPath+".tmp",ProtectedData.Protect(raw,null,DataProtectionScope.CurrentUser));
            File.Move(PushPath+".tmp",PushPath,true);
        }
    }
    static bool ValidEndpoint(string address){
        if(!Uri.TryCreate(address,UriKind.Absolute,out var uri)||uri.Scheme!="https"||uri.Port!=443||uri.UserInfo.Length>0)return false;
        var host=uri.IdnHost.ToLowerInvariant();
        return host is "fcm.googleapis.com" or "updates.push.services.mozilla.com" or "web.push.apple.com" or "push.apple.com"
            ||host.EndsWith(".push.apple.com",StringComparison.Ordinal);
    }
    void PushRoutes(WebApplication app){
        app.MapGet("/mobile/api/push-key",(HttpContext ctx)=>{
            var state=(State)ctx.Items["state"]!;
            if(!state.Data.Settings.Clips)return Results.StatusCode(409);
            LoadPush();lock(pushGate)return Results.Ok(new{key=B64(Public(vapid!.ExportParameters(false)))});
        });
        app.MapPost("/mobile/api/push",(HttpContext ctx,PushSubscription sub)=>{
            if(!SameOrigin(ctx))return Results.StatusCode(403);
            var state=(State)ctx.Items["state"]!;
            if(!state.Data.Settings.Clips)return Results.StatusCode(409);
            try{
                if(!ValidEndpoint(sub.Endpoint)||Un64(sub.Keys.P256dh).Length!=65||Un64(sub.Keys.Auth).Length!=16)return Results.BadRequest();
            }catch{return Results.BadRequest();}
            LoadPush();lock(pushGate){subscriptions[sub.Endpoint]=new((string)ctx.Items["user"]!,sub.Endpoint,sub.Keys.P256dh,sub.Keys.Auth);SavePush();}
            return Results.NoContent();
        });
        app.MapPost("/mobile/api/push-remove",(HttpContext ctx,PushSubscription sub)=>{
            if(!SameOrigin(ctx))return Results.StatusCode(403);
            LoadPush();lock(pushGate){if(subscriptions.TryGetValue(sub.Endpoint,out var saved)&&saved.User==(string)ctx.Items["user"]!){subscriptions.Remove(sub.Endpoint);SavePush();}}
            return Results.NoContent();
        });
    }
    async Task PushClip(Camera camera,EventClip clip,State state,CancellationToken stop){
        if(!state.Data.Settings.Clips||!state.Data.Settings.Cameras.Contains(camera))return;
        using var lifetime=CancellationTokenSource.CreateLinkedTokenSource(stop,state.End.Token);
        try{LoadPush();}catch{return;}
        SavedPush[] targets;lock(pushGate)targets=subscriptions.Values.ToArray();
        foreach(var sub in targets){
            if(lifetime.IsCancellationRequested)return;
            if(!state.Data.Policy.Accounts.ContainsKey(sub.User)||!state.Data.Policy.Allowed(sub.User,camera,true))continue;
            var payload=JsonSerializer.Serialize(new{title="CameraView · "+CameraLabels.Get(camera),body="Có clip sự kiện mới",url="/mobile/assets/index.html#clip="+clip.Id,tag=clip.Id});
            try{var status=await SendPush(sub,payload,lifetime.Token);if(status is HttpStatusCode.Gone or HttpStatusCode.NotFound){lock(pushGate){subscriptions.Remove(sub.Endpoint);SavePush();}}}catch{}
        }
    }
    static byte[] Expand(byte[] prk,byte[] info,int length){var input=new byte[info.Length+1];info.CopyTo(input,0);input[^1]=1;return HMACSHA256.HashData(prk,input)[..length];}
    static byte[] Info(string text)=>[..Encoding.ASCII.GetBytes(text),0];
    async Task<HttpStatusCode> SendPush(SavedPush sub,string payload,CancellationToken stop){
        var uri=new Uri(sub.Endpoint);if(!ValidEndpoint(sub.Endpoint))throw new InvalidDataException();
        ECDsa signing;lock(pushGate)signing=vapid!;
        byte[] pub;lock(pushGate)pub=Public(signing.ExportParameters(false));
        var jwtHead=B64(Encoding.UTF8.GetBytes("{\"typ\":\"JWT\",\"alg\":\"ES256\"}"));
        var aud=uri.GetLeftPart(UriPartial.Authority);
        var jwtBody=B64(JsonSerializer.SerializeToUtf8Bytes(new{aud,exp=DateTimeOffset.UtcNow.AddHours(1).ToUnixTimeSeconds(),sub="mailto:admin@cameraview.local"}));
        var signingInput=jwtHead+"."+jwtBody;
        byte[] signature;lock(pushGate)signature=signing.SignData(Encoding.ASCII.GetBytes(signingInput),HashAlgorithmName.SHA256,DSASignatureFormat.IeeeP1363FixedFieldConcatenation);
        var jwt=signingInput+"."+B64(signature);
        using var ephemeral=ECDiffieHellman.Create(ECCurve.NamedCurves.nistP256);
        var ua=Un64(sub.P256dh);var uaKey=new ECParameters{Curve=ECCurve.NamedCurves.nistP256,Q=new ECPoint{X=ua[1..33],Y=ua[33..65]}};
        using var receiver=ECDiffieHellman.Create(uaKey);
        var secret=ephemeral.DeriveRawSecretAgreement(receiver.PublicKey);
        var serverPub=Public(ephemeral.ExportParameters(false));
        var ikm=Expand(HMACSHA256.HashData(Un64(sub.Auth),secret),[..Info("WebPush: info"),..ua,..serverPub],32);
        var salt=RandomNumberGenerator.GetBytes(16);
        var prk=HMACSHA256.HashData(salt,ikm);
        var cek=Expand(prk,Info("Content-Encoding: aes128gcm"),16);
        var nonce=Expand(prk,Info("Content-Encoding: nonce"),12);
        byte[] plain=[..Encoding.UTF8.GetBytes(payload),2];
        var encrypted=new byte[plain.Length];var tag=new byte[16];
        using(var aes=new AesGcm(cek,16))aes.Encrypt(nonce,plain,encrypted,tag);
        var body=new byte[16+4+1+serverPub.Length+encrypted.Length+tag.Length];
        salt.CopyTo(body,0);body[16]=0;body[17]=0;body[18]=16;body[19]=0;body[20]=(byte)serverPub.Length;
        serverPub.CopyTo(body,21);encrypted.CopyTo(body,21+serverPub.Length);tag.CopyTo(body,21+serverPub.Length+encrypted.Length);
        using var request=new HttpRequestMessage(HttpMethod.Post,uri);
        request.Headers.TryAddWithoutValidation("Authorization","vapid t="+jwt+", k="+B64(pub));
        request.Headers.TryAddWithoutValidation("TTL","3600");
        request.Content=new ByteArrayContent(body);request.Content.Headers.ContentType=new MediaTypeHeaderValue("application/octet-stream");
        request.Content.Headers.ContentEncoding.Add("aes128gcm");
        using var response=await pushHttp.SendAsync(request,stop);
        return response.StatusCode;
    }
}
