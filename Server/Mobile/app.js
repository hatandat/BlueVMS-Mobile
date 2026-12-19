const $=id=>document.getElementById(id);
const api='/mobile/api';
let catalog=null,clips=[],lastAlerts={},activeLive=null,notificationTimer=null;
const formatDate=value=>new Date(value).toLocaleString('vi-VN',{dateStyle:'short',timeStyle:'medium'});
const errorText=error=>error?.message||'Không kết nối được máy chủ';
async function request(path,options={}){const response=await fetch(api+path,{credentials:'same-origin',cache:'no-store',...options});if(response.status===401){showLogin();throw Error('Phiên đăng nhập đã hết hạn')}if(!response.ok)throw Error('Lỗi máy chủ '+response.status);return response.status===204?null:response.json()}
function showLogin(){stopGrid();pageIndex=0;catalog=null;$('login').classList.remove('hidden');$('app').classList.add('hidden');$('logout').classList.add('hidden');stopLive();$('player').close();clips=[]; $('clips').replaceChildren();$('recordings').replaceChildren();$('cameras').replaceChildren()}
function showApp(){ $('login').classList.add('hidden');$('app').classList.remove('hidden');$('logout').classList.remove('hidden');$('server').textContent=catalog.server;$('camera-count').textContent=catalog.cameras.length+' camera';renderCameras();renderCameraOptions();if(location.hash)openFromUrl() }
async function boot(){try{catalog=await request('/catalog');showApp()}catch{showLogin()}}
$('login-form').addEventListener('submit',async event=>{event.preventDefault();$('login-error').textContent='';try{const response=await fetch('/mobile/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:$('username').value,password:$('password').value})});if(!response.ok)throw Error(response.status===401?'Tài khoản hoặc mật khẩu không đúng':'Không đăng nhập được');$('password').value='';await boot()}catch(error){$('login-error').textContent=errorText(error)}});
$('logout').onclick=async()=>{try{const registration=await navigator.serviceWorker?.getRegistration();const subscription=await registration?.pushManager.getSubscription();if(subscription){await request('/push-remove',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(subscription.toJSON())});await subscription.unsubscribe()}}catch{}try{await request('/logout',{method:'POST'})}catch{}showLogin()};
document.querySelectorAll('nav button').forEach(button=>button.onclick=()=>setPage(button.dataset.page));
function setPage(name){document.querySelectorAll('nav button').forEach(button=>button.classList.toggle('active',button.dataset.page===name));document.querySelectorAll('.page').forEach(page=>page.classList.toggle('hidden',page.id!==name+'-page'));renderCameras();if(name==='replay')loadRecordings();if(name==='events')loadClips()}
function cameraName(key){return catalog?.cameras.find(c=>c.key===key)?.name||'Camera'}
let size=2, pageIndex=0, grid=null
try { size=[1,2,3].includes(+localStorage.cvSize)?+localStorage.cvSize:2 } catch {}
function stopGrid(){
  grid?.abort()
  grid=null
}
function renderCameras(){
  stopGrid()
  const root=$('cameras')
  root.replaceChildren()
  if(!catalog||document.hidden||$('live-page').classList.contains('hidden')||$('player').open)return
  const capacity=size*size
  const total=catalog.cameras.length
  const pages=Math.ceil(total/capacity)
  pageIndex=Math.max(0,Math.min(pageIndex,pages-1))
  $('pager').hidden=pages<2
  $('position').textContent=(pageIndex+1)+' / '+pages
  $('prev').disabled=!pageIndex
  $('next').disabled=pageIndex+1>=pages
  document.querySelectorAll('[data-size]').forEach(b=>b.setAttribute('aria-pressed',String(+b.dataset.size===size)))
  root.dataset.size=size
  if(!total){root.append(empty('Chưa có camera được cấp quyền'));return}
  const cams=catalog.cameras.slice(pageIndex*capacity,(pageIndex+1)*capacity)
  const params=new URLSearchParams()
  const tiles=cams.map(camera=>{
    params.append('key',camera.key)
    const tile=document.createElement('button')
    tile.className='tile'
    tile.title=camera.name
    const img=document.createElement('img')
    img.alt=''
    const label=document.createElement('span')
    label.textContent=camera.name
    const state=document.createElement('small')
    state.textContent='Đang kết nối…'
    tile.append(img,state,label)
    tile.onclick=()=>openLive(camera)
    root.append(tile)
    return {img,state,at:Date.now(),url:null}
  })
  grid=new AbortController()
  const signal=grid.signal
  const timer=setInterval(()=>{
    for(const t of tiles)if(Date.now()-t.at>9000)t.state.textContent='Mất tín hiệu'
  },1500)
  signal.addEventListener('abort',()=>{
    clearInterval(timer)
    for(const t of tiles)if(t.url)URL.revokeObjectURL(t.url)
  })
  readGrid(params,tiles,signal).catch(()=>{
    if(!signal.aborted)setTimeout(()=>{if(!signal.aborted)renderCameras()},3000)
  })
}
async function readGrid(params,tiles,signal){
  const response=await fetch(api+'/grid?'+params,{signal,cache:'no-store'})
  if(response.status===401)return showLogin()
  if(!response.ok)throw Error('grid')
  const reader=response.body.getReader()
  let chunk=new Uint8Array(),offset=0
  async function take(length){
    const out=new Uint8Array(length)
    for(let n=0;n<length;){
      if(offset===chunk.length){
        const result=await reader.read()
        if(result.done)throw Error('disconnected')
        chunk=result.value
        offset=0
      }
      const count=Math.min(length-n,chunk.length-offset)
      out.set(chunk.subarray(offset,offset+count),n)
      offset+=count
      n+=count
    }
    return out
  }
  try{
    while(!signal.aborted){
      const header=await take(5)
      const tile=tiles[header[0]]
      const length=new DataView(header.buffer).getUint32(1,true)
      if(!tile||!length||length>8388608)throw Error('frame')
      const jpeg=await take(length)
      if(signal.aborted)return
      const old=tile.url
      tile.img.src=tile.url=URL.createObjectURL(new Blob([jpeg],{type:'image/jpeg'}))
      if(old)URL.revokeObjectURL(old)
      tile.at=Date.now()
      tile.state.textContent=''
    }
  }finally{await reader.cancel().catch(()=>{})}
}
document.querySelectorAll('[data-size]').forEach(button=>button.onclick=()=>{
  const first=pageIndex*size*size
  size=+button.dataset.size
  pageIndex=Math.floor(first/(size*size))
  try{localStorage.cvSize=size}catch{}
  renderCameras()
})
$('prev').onclick=()=>{pageIndex--;renderCameras()}
$('next').onclick=()=>{pageIndex++;renderCameras()}
window.addEventListener('pagehide',stopGrid)
window.addEventListener('pageshow',()=>{if(catalog&&!grid)renderCameras()})
window.addEventListener('visibilitychange',()=>{if(catalog)renderCameras()})

function renderCameraOptions(){const select=$('replay-camera');select.replaceChildren();for(const camera of catalog.cameras){const option=document.createElement('option');option.value=camera.key;option.textContent=camera.name;select.append(option)}$('replay-day').value=new Date(Date.now()-new Date().getTimezoneOffset()*60000).toISOString().slice(0,10)}
function empty(message){const item=document.createElement('div');item.className='empty';item.textContent=message;return item}
function row(title,subtitle,action){const button=document.createElement('button');button.className='row';const text=document.createElement('span');const strong=document.createElement('strong');strong.textContent=title;const small=document.createElement('small');small.textContent=subtitle;text.append(strong,small);const arrow=document.createElement('span');arrow.className='arrow';arrow.textContent='›';button.append(text,arrow);button.onclick=action;return button}
async function loadRecordings(){const key=$('replay-camera').value,day=$('replay-day').value,root=$('recordings');root.replaceChildren(empty('Đang tải bản ghi…'));if(!key||!day)return;try{const items=await request('/videos/'+encodeURIComponent(key)+'/'+day);root.replaceChildren();if(!items.length){root.append(empty('Không có bản ghi trong ngày này'));return}for(const item of items)root.append(row(item.name,'Bấm để phát',()=>openRecording(key,day,item)))}catch(error){root.replaceChildren(empty(errorText(error)))}}
$('replay-camera').onchange=loadRecordings;$('replay-day').onchange=loadRecordings;
async function loadClips(){const root=$('clips');try{clips=await request('/clips');root.replaceChildren();if(!clips.length){root.append(empty('Chưa có clip sự kiện'));return}for(const clip of clips)root.append(row(clip.name,formatDate(clip.when)+' · '+Math.round(clip.lengthMs/1000)+' giây',()=>openClip(clip)))}catch(error){root.replaceChildren(empty(errorText(error)))}}
function stopLive(){if(activeLive){activeLive.src='';activeLive=null}}
function showPlayer(title){stopGrid();stopLive();$('player-title').textContent=title;$('player-status').textContent='';$('player-media').replaceChildren();if(!$('player').open)$('player').showModal()}
function openLive(camera){showPlayer(camera.name+' · Trực tiếp');const image=document.createElement('img');image.alt='Trực tiếp '+camera.name;image.onerror=()=>{$('player-status').textContent='Mất kết nối camera. Đóng và mở lại để thử tiếp.'};image.src=api+'/live/'+encodeURIComponent(camera.key)+'?main=false';activeLive=image;$('player-media').append(image)}
function openRecording(key,day,item){showPlayer(cameraName(key)+' · '+item.name);const video=document.createElement('video');video.controls=true;video.autoplay=true;video.playsInline=true;video.src=api+'/videos/'+encodeURIComponent(key)+'/'+day+'/'+encodeURIComponent(item.id);video.onerror=()=>{$('player-status').textContent='Không phát được bản ghi này'};$('player-media').append(video)}
function openClip(clip){history.replaceState(null,'','#clip='+encodeURIComponent(clip.id));showPlayer(clip.name+' · '+formatDate(clip.when));const video=document.createElement('video');video.controls=true;video.autoplay=true;video.playsInline=true;video.src=api+'/clips/'+encodeURIComponent(clip.id);video.onerror=()=>{$('player-status').textContent='Không phát được clip này'};$('player-media').append(video)}
function openFromUrl(){const id=new URLSearchParams(location.hash.slice(1)).get('clip');if(id){const clip=clips.find(c=>c.id===id);if(clip)openClip(clip);else loadClips().then(()=>{const found=clips.find(c=>c.id===id);if(found)openClip(found);else if(catalog)showPlayer('Clip kh\u00f4ng c\u00f2n ho\u1eb7c b\u1ea1n ch\u01b0a c\u00f3 quy\u1ec1n xem')})}}
$('close-player').onclick=()=>{$('player').close()};$('player').addEventListener('close',()=>{stopLive();history.replaceState(null,'',location.pathname);$('player-media').replaceChildren();renderCameras()});
function decodeKey(value){const base64=value.replace(/-/g,'+').replace(/_/g,'/');return Uint8Array.from(atob(base64.padEnd(Math.ceil(base64.length/4)*4,'=')),c=>c.charCodeAt(0))}
async function enableNotifications(){if(!catalog?.clips){$('enable-notify').textContent='Cần bật lưu clip';return}if(!('Notification'in window)||!('serviceWorker'in navigator)||!('PushManager'in window)){$('enable-notify').textContent='Không hỗ trợ';return}try{const permission=await Notification.requestPermission();if(permission!=='granted'){$('enable-notify').textContent='Chưa được cấp quyền';return}const registration=await Promise.race([navigator.serviceWorker.ready,new Promise((_,reject)=>setTimeout(reject,7000))]);const {key}=await request('/push-key');let subscription=await registration.pushManager.getSubscription();if(subscription&&subscription.options.applicationServerKey&&String(new Uint8Array(subscription.options.applicationServerKey))!==String(decodeKey(key))){await subscription.unsubscribe();subscription=null}if(!subscription)subscription=await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:decodeKey(key)});await request('/push',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(subscription.toJSON())});$('enable-notify').textContent='Đã bật thông báo'}catch(error){$('enable-notify').textContent='Thử bật lại';console.error(error)}}
$('enable-notify').onclick=enableNotifications;
if('serviceWorker'in navigator)navigator.serviceWorker.register('sw.js',{scope:'/mobile/'}).catch(()=>{});
window.addEventListener('hashchange',openFromUrl);boot();
