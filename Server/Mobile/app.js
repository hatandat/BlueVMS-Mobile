const $=id=>document.getElementById(id);
const api='/mobile/api';
let catalog=null
const formatDate=value=>new Date(value).toLocaleString('vi-VN',{dateStyle:'short',timeStyle:'medium'});
const errorText=error=>error?.message||'Không kết nối được máy chủ';
async function request(path,options={}){const response=await fetch(api+path,{credentials:'same-origin',cache:'no-store',...options});if(response.status===401){showLogin();throw Error('Phiên đăng nhập đã hết hạn')}if(!response.ok)throw Error('Lỗi máy chủ '+response.status);return response.status===204?null:response.json()}
function showLogin(){stopGrid();pageIndex=0;catalog=null;$('login').classList.remove('hidden');$('app').classList.add('hidden');$('logout').classList.add('hidden');resetView();$('cameras').replaceChildren()}
function showApp(){ $('login').classList.add('hidden');$('app').classList.remove('hidden');$('logout').classList.remove('hidden');$('server').textContent=catalog.server;$('camera-count').textContent=catalog.cameras.length+' camera';openFromUrl() }
async function boot(){try{catalog=await request('/catalog');showApp()}catch{showLogin()}}
$('login-form').addEventListener('submit',async event=>{event.preventDefault();$('login-error').textContent='';try{const response=await fetch('/mobile/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:$('username').value,password:$('password').value})});if(!response.ok)throw Error(response.status===401?'Tài khoản hoặc mật khẩu không đúng':'Không đăng nhập được');$('password').value='';await boot()}catch(error){$('login-error').textContent=errorText(error)}});
$('logout').onclick=async()=>{try{const registration=await navigator.serviceWorker?.getRegistration();const subscription=await registration?.pushManager.getSubscription();if(subscription){await request('/push-remove',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(subscription.toJSON())});await subscription.unsubscribe()}}catch{}try{await request('/logout',{method:'POST'})}catch{}showLogin()};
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
  if(!catalog||document.hidden||selected)return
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


function empty(message){const item=document.createElement('div');item.className='empty';item.textContent=message;return item}
function row(title,subtitle,action){const button=document.createElement('button');button.className='row';const text=document.createElement('span');const strong=document.createElement('strong');strong.textContent=title;const small=document.createElement('small');small.textContent=subtitle;text.append(strong,small);const arrow=document.createElement('span');arrow.className='arrow';arrow.textContent='›';button.append(text,arrow);button.onclick=action;return button}
let selected=null, currentMode='live', task=null
const modes=['replay','events','ptz']
const statusText=text=>$('player-status').textContent=text
const localDay=()=>new Date(Date.now()-new Date().getTimezoneOffset()*60000).toISOString().slice(0,10)
function clearMedia(){
  const media=$('player-media').firstElementChild
  if(media){
    media.onerror=null
    media.removeAttribute('src')
    media.load?.()
  }
  $('player-media').replaceChildren()
}
function resetView(){
  task?.abort()
  clearMedia()
  selected=null
  $('player').hidden=true
  $('live-page').hidden=false
  $('items').replaceChildren()
}
function openLive(camera){
  history.pushState({camera:true},'','#camera='+camera.key)
  enter(camera)
}
function enter(camera,mode='live',clipId=null){
  stopGrid()
  selected=camera
  $('live-page').hidden=true
  $('player').hidden=false
  $('camera-name').textContent=camera.name
  $('replay-day').value=localDay()
  window.scrollTo(0,0)
  switchMode(mode,clipId)
}
function play(path,title){
  clearMedia()
  statusText(title)
  const video=document.createElement('video')
  video.controls=true
  video.autoplay=true
  video.muted=true
  video.playsInline=true
  video.onerror=()=>statusText('Không phát được video. Hãy chọn lại hoặc đăng nhập lại.')
  video.src=api+path
  $('player-media').append(video)
}
function showLive(){
  const img=document.createElement('img')
  img.alt=selected.name
  img.onerror=()=>statusText('Mất kết nối. Chạm Trực tiếp để thử lại.')
  img.src=api+'/live/'+selected.key+'?main=true'
  $('player-media').append(img)
}
function mark(button){
  for(const b of $('items').children)b.classList.toggle('chosen',b===button)
  window.scrollTo(0,0)
}
async function switchMode(mode,clipId=null){
  task?.abort()
  task=new AbortController()
  const {signal}=task
  currentMode=mode
  clearMedia()
  const list=$('items')
  list.replaceChildren()
  statusText('')
  $('player-title').textContent=mode==='events'?'Sự kiện':mode==='replay'?'Xem lại':'Trực tiếp'
  $('live').classList.toggle('on',mode==='live'||mode==='ptz')
  for(const name of modes)$(name).hidden=name!==mode
  document.querySelectorAll('[data-mode]').forEach(b=>b.classList.toggle('active',b.dataset.mode===mode))
  const key=selected.key
  if(mode==='live'||mode==='ptz')showLive()
  if(mode==='live')return
  try{
    if(mode==='ptz'){
      $('pad').hidden=true
      if(!catalog.ptz)return statusText('Chỉ quản trị viên có thể điều khiển PTZ.')
      statusText('Đang kiểm tra PTZ…')
      const caps=await motor('check',signal)
      if(signal.aborted)return
      for(const b of document.querySelectorAll('[data-dir]'))b.disabled=!(['in','out'].includes(b.dataset.dir)?caps.zoom:caps.pan)
      $('pad').hidden=false
      return statusText('Chạm một lần để di chuyển một bước.')
    }
    const events=mode==='events'
    const day=$('replay-day').value
    if(!events&&!day)return statusText('Chọn ngày xem lại.')
    statusText('Đang tải…')
    const base=events?'/clips':'/videos/'+key+'/'+day
    let items=await request(base,{signal})
    if(signal.aborted)return
    if(events)items=items.filter(item=>item.key===key)
    else items.reverse()
    const first=clipId?items.find(item=>item.id===clipId):items[0]
    if(!first)return statusText(events?'Camera này chưa có clip khả dụng.':'Không có bản ghi trong ngày này.')
    for(const item of items){
      const title=events?formatDate(item.when):item.name
      const choose=()=>{
        mark(button)
        history.replaceState(history.state,'',events?'#clip='+item.id:'#camera='+key)
        play(base+'/'+item.id,title)
      }
      const button=row(title,events?Math.round(item.lengthMs/1000)+' giây':day,choose)
      list.append(button)
      if(item===first)choose()
    }
  }catch(e){if(!signal.aborted)statusText(mode==='ptz'?'PTZ không khả dụng trên camera này.':errorText(e))}
}
function motor(dir,signal){
  return request('/ptz/'+selected.key+'/'+dir,{method:'POST',headers:{'X-CameraView':'ptz'},signal})
}
document.querySelectorAll('[data-dir]').forEach(b=>b.onclick=async()=>{
  const {signal}=task
  const pad=$('pad')
  if(pad.inert)return
  pad.inert=true
  try{await motor(b.dataset.dir,signal)}
  catch{if(!signal.aborted)statusText('Không điều khiển được camera.')}
  finally{pad.inert=false}
})
function chooseMode(mode){
  if(!selected)return
  history.replaceState(history.state,'','#camera='+selected.key)
  switchMode(mode)
}
document.querySelectorAll('[data-mode]').forEach(b=>b.onclick=()=>chooseMode(b.dataset.mode))
$('live').onclick=()=>chooseMode('live')
$('replay-day').onchange=()=>chooseMode('replay')
$('back').onclick=()=>{
  if(history.state?.camera)return history.back()
  history.replaceState(null,'',location.pathname)
  openFromUrl()
}
async function openFromUrl(){
  if(!catalog)return
  resetView()
  const hash=new URLSearchParams(location.hash.slice(1))
  const id=hash.get('clip')
  let key=hash.get('camera')
  if(id){
    task=new AbortController()
    const {signal}=task
    try{
      const clips=await request('/clips',{signal})
      if(signal.aborted)return
      key=clips.find(c=>c.id===id)?.key
    }catch{if(signal.aborted)return}
  }
  const camera=catalog.cameras.find(c=>c.key===key)
  if(camera)return enter(camera,id?'events':'live',id)
  renderCameras()
  if(id)$('camera-count').textContent='Clip không còn hoặc chưa được cấp quyền'
}

function decodeKey(value){const base64=value.replace(/-/g,'+').replace(/_/g,'/');return Uint8Array.from(atob(base64.padEnd(Math.ceil(base64.length/4)*4,'=')),c=>c.charCodeAt(0))}
async function enableNotifications(){if(!catalog?.clips){$('enable-notify').textContent='Cần bật lưu clip';return}if(!('Notification'in window)||!('serviceWorker'in navigator)||!('PushManager'in window)){$('enable-notify').textContent='Không hỗ trợ';return}try{const permission=await Notification.requestPermission();if(permission!=='granted'){$('enable-notify').textContent='Chưa được cấp quyền';return}const registration=await Promise.race([navigator.serviceWorker.ready,new Promise((_,reject)=>setTimeout(reject,7000))]);const {key}=await request('/push-key');let subscription=await registration.pushManager.getSubscription();if(subscription&&subscription.options.applicationServerKey&&String(new Uint8Array(subscription.options.applicationServerKey))!==String(decodeKey(key))){await subscription.unsubscribe();subscription=null}if(!subscription)subscription=await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:decodeKey(key)});await request('/push',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(subscription.toJSON())});$('enable-notify').textContent='Đã bật thông báo'}catch(error){$('enable-notify').textContent='Thử bật lại';console.error(error)}}
$('enable-notify').onclick=enableNotifications;
if('serviceWorker'in navigator)navigator.serviceWorker.register('sw.js',{scope:'/mobile/'}).catch(()=>{});
window.addEventListener('hashchange',openFromUrl);boot();
