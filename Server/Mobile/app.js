const $=id=>document.getElementById(id);
const api='/mobile/api';
let catalog=null
const formatDate=value=>new Date(value).toLocaleString('vi-VN',{dateStyle:'short',timeStyle:'medium'});
const errorText=error=>error?.message||'Không kết nối được máy chủ';
async function request(path,options={}){const response=await fetch(api+path,{credentials:'same-origin',cache:'no-store',...options});if(response.status===401){showLogin();throw Error('Phiên đăng nhập đã hết hạn')}if(!response.ok)throw Error('Lỗi máy chủ '+response.status);return response.status===204?null:response.json()}
function showLogin(){monitor?.abort();catalog=null;stopGrid();pageIndex=0;$('login').classList.remove('hidden');$('app').classList.add('hidden');$('logout').classList.add('hidden');resetView();$('cameras').replaceChildren()}
function showApp(){ serverClock(catalog.now);$('stay-open').hidden=!catalog.ptz; slots=catalog.cameras.slice();chosen=-1; $('login').classList.add('hidden');$('app').classList.remove('hidden');$('logout').classList.remove('hidden');$('server').textContent=catalog.server;$('camera-count').textContent=catalog.cameras.length+' kênh';openFromUrl();startMonitor() }
async function boot(){try{catalog=await request('/catalog');showApp()}catch{showLogin()}}
$('login-form').addEventListener('submit',async event=>{event.preventDefault();$('login-error').textContent='';try{const response=await fetch('/mobile/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:$('username').value,password:$('password').value})});if(!response.ok)throw Error(response.status===401?'Tài khoản hoặc mật khẩu không đúng':'Không đăng nhập được');$('password').value='';await boot()}catch(error){$('login-error').textContent=errorText(error)}});
$('logout').onclick=async()=>{try{const registration=await navigator.serviceWorker?.getRegistration();const subscription=await registration?.pushManager.getSubscription();if(subscription){await request('/push-remove',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(subscription.toJSON())});await subscription.unsubscribe()}}catch{}try{await request('/logout',{method:'POST'})}catch{}showLogin()};
let size=2, pageIndex=0, grid=null
try { size=[1,2,3].includes(+localStorage.cvSize)?+localStorage.cvSize:2 } catch {}
function stopGrid(){
  grid?.abort()
  grid=null
  if(!catalog){
    $('recent').replaceChildren()
    $('camera-list').replaceChildren()
    $('find-camera').value=''
  }
}
let slots=[],chosen=-1,fill=false
function highlight(){
  const cam=slots[chosen]
  $('cell-name').textContent=cam?.name||(chosen>=0?'Chọn camera cho ô '+(chosen+1):'Chọn ô để đổi camera')
  for(const id of ['focus-cell','play-cell','close-cell'])$(id).disabled=!cam
  document.querySelectorAll('.tile').forEach(t=>t.classList.toggle('picked',Number(t.dataset.slot)===chosen))
  cameraList()
}
function pick(index){
  chosen=chosen===index?-1:index
  highlight()
  if(!slots[index])showRail()
}
function showRail(){
  $('app').classList.remove('hide-rail')
  if(window.innerWidth<760)$('rail').scrollIntoView({block:'nearest'})
}
function assign(camera){
  if(selected){
    if(currentMode==='replay'&&reviewSize>1)return assignReview(camera)
    history.replaceState(history.state,'','#camera='+camera.key)
    return enter(camera,currentMode)
  }
  const existing=slots.indexOf(camera)
  let dest=chosen
  if(dest<0)dest=existing>=0?existing:slots.findIndex(c=>!c)
  if(dest<0)dest=slots.length
  if(existing>=0&&existing!==dest)slots[existing]=slots[dest]||null
  slots[dest]=camera
  chosen=dest
  pageIndex=Math.floor(dest/(size*size))
  renderCameras()
  window.scrollTo(0,0)
}
function removeCell(index){
  slots[index]=null
  chosen=-1
  renderCameras()
}
function showReview(){
  const cam=selected||slots[chosen]||slots.slice(pageIndex*size*size,(pageIndex+1)*size*size).find(Boolean)||catalog.cameras[0]
  if(!cam)return
  if(selected)return chooseMode('replay')
  history.pushState({camera:true},'','#camera='+cam.key)
  enter(cam,'replay')
}
$('review').onclick=$('play-cell').onclick=showReview
$('focus-cell').onclick=()=>openLive(slots[chosen])
$('close-cell').onclick=()=>removeCell(chosen)
$('reset-grid').onclick=()=>{slots=catalog.cameras.slice();chosen=-1;pageIndex=0;renderCameras()}
$('fit').onclick=()=>{
  fill=!fill
  $('app').classList.toggle('fill',fill)
  $('fit').textContent=fill?'Lấp đầy':'Tỷ lệ gốc'
}
$('toggle-list').onclick=()=>{
  if(window.innerWidth<760&&window.innerHeight>window.innerWidth)showRail()
  else $('app').classList.toggle('hide-rail')
}
$('full').onclick=async()=>{
  if(document.fullscreenElement)return document.exitFullscreen()
  if(document.documentElement.requestFullscreen){
    try{return await document.documentElement.requestFullscreen()}catch{}
  }
  const enabled=document.body.classList.toggle('immersive')
  $('full').textContent=enabled?'Thu nhỏ':'Toàn màn hình'
}
document.addEventListener?.('fullscreenchange',()=>{$('full').textContent=document.fullscreenElement?'Thu nhỏ':'Toàn màn hình'})
function activate(tile,index,camera){
  tile.dataset.slot=index
  tile.draggable=!!camera
  tile.ondragstart=e=>e.dataTransfer.setData('text/camera',camera.key)
  tile.ondragover=e=>e.preventDefault()
  tile.ondrop=e=>{
    e.preventDefault()
    const cam=catalog.cameras.find(c=>c.key===e.dataTransfer.getData('text/camera'))
    if(cam){chosen=index;assign(cam)}
  }
  let last=0
  tile.onclick=e=>{
    const now=Date.now()
    if(camera&&(e.detail===2||now-last<350)){chosen=index;openLive(camera);return}
    last=now
    pick(index)
  }
  tile.oncontextmenu=e=>{e.preventDefault();chosen=index;highlight();if(camera)contextFor(e,camera)}
}

// A fresh frame takes precedence over a background RTSP probe.
let monitor=null
function paintSignals(){
  if(!catalog)return
  const now=Date.now(), map=new Map()
  for(const c of catalog.cameras){
    const live=now-(c.frameAt||0)<9000
    const signal=live?'online':now-(c.checkedAt||0)<120000?c.signal:'pending'
    map.set(c.key,{signal,alarm:c.alarmUntil>now})
  }
  const banner=$('signal-summary')
  const values=[...map.values()]
  const count=s=>values.filter(v=>v.signal===s).length
  banner.textContent=count('online')+' online · '+count('offline')+' mất tín hiệu · '+count('pending')+' chờ kiểm tra'
  const alarms=values.filter(v=>v.alarm).length
  if(alarms)banner.textContent+=' · '+alarms+' báo động'
  if(catalog.alertError)banner.textContent+=' · Chưa nhận được trạng thái báo động'
  banner.classList.toggle('warning',!!alarms||!!catalog.alertError)
  const title=$('camera-name')
  title.dataset.channel=selected?.key||''
  for(const el of document.querySelectorAll('[data-channel]')){
    const v=map.get(el.dataset.channel)
    if(!v){el.removeAttribute('data-signal');el.classList.remove('alarming');continue}
    el.dataset.signal=v.signal
    el.classList.toggle('alarming',v.alarm)
    const status=v.signal==='online'?'Online':v.signal==='offline'?'Mất tín hiệu':'Chờ kiểm tra'
    el.setAttribute('aria-label',(el.classList.contains('tile')?el.title:el.textContent)+' · '+status+(v.alarm?' · Báo động':''))
    if(el.closest('#camera-list'))el.title=el.textContent+' · '+status+(v.alarm?' · Báo động':'')
  }
}
function startMonitor(){
  monitor?.abort()
  monitor=new AbortController()
  const {signal}=monitor, data=catalog
  let cursor=0
  async function poll(){
    if(signal.aborted||catalog!==data)return
    if(!document.hidden)try{
      const values=await request('/alerts',{signal,cache:'no-store'})
      data.alertError=false
      for(const c of data.cameras)c.alarmUntil=Object.hasOwn(values,c.key)?Date.now()+4500:0
    }catch{data.alertError=true}
    if(!signal.aborted){paintSignals();setTimeout(poll,3000)}
  }
  async function probe(){
    if(signal.aborted||catalog!==data)return
    const list=data.cameras
    if(!document.hidden&&list.length){
      const due=c=>Date.now()-(c.frameAt||0)>9000&&Date.now()-(c.checkedAt||0)>45000
      let c=selected&&due(selected)?selected:null
      for(let i=0;!c&&i<list.length;i++){
        const next=list[cursor++%list.length]
        if(due(next))c=next
      }
      if(c)try{
        const {online}=await request('/signal/'+encodeURIComponent(c.key),{signal,cache:'no-store'})
        c.signal=online==null?'pending':online?'online':'offline'
        c.checkedAt=Date.now()
      }catch{}
    }
    if(!signal.aborted)setTimeout(probe,650)
  }
  poll();probe()
}
function cameraList(){
  const query=($('find-camera').value||'').trim().toLocaleLowerCase('vi')
  const list=$('camera-list')
  list.replaceChildren()
  catalog.cameras.forEach((camera,index)=>{
    if(!camera.name.toLocaleLowerCase('vi').includes(query))return
    const b=document.createElement('button')
    b.textContent=camera.name
    b.dataset.channel=camera.key
    b.className=Math.floor(slots.indexOf(camera)/(size*size))===pageIndex?'visible-camera':''
    b.classList.toggle('current',selected===camera||(!selected&&slots[chosen]===camera))
    b.draggable=true
    b.ondragstart=e=>e.dataTransfer.setData('text/camera',camera.key)
    b.onclick=()=>assign(camera)
    b.oncontextmenu=e=>contextFor(e,camera)
    list.append(b)
  })
  if(!list.children.length)list.append(empty('Không tìm thấy camera'))
  paintSignals()
}
$('find-camera').oninput=cameraList
function eventRow(item,title,detail,choose){
  const button=row(title,detail,choose)
  const preview=document.createElement('img')
  preview.alt=''
  preview.loading='lazy'
  preview.decoding='async'
  preview.className='event-preview'
  preview.onerror=()=>{preview.hidden=true}
  preview.src=api+'/clips/'+encodeURIComponent(item.id)+'/thumbnail'
  button.prepend(preview)
  return button
}
function showRecent(clips){
  const root=$('recent')
  root.replaceChildren()
  for(const clip of clips.slice(0,12)){
    const camera=catalog.cameras.find(c=>c.key===clip.key)
    if(!camera)continue
    root.append(eventRow(clip,camera.name,formatDate(clip.when)+' · '+Math.round(clip.lengthMs/1000)+' giây',()=>{
      history.pushState({camera:true},'','#replayClip='+clip.id)
      enter(camera,'replay',clip)
    }))
  }
  if(!root.children.length)root.append(empty('Chưa có sự kiện'))
}
function watchRecent(signal){
  let busy=false,previous=''
  const refresh=async()=>{
    if(busy||signal.aborted)return
    busy=true
    $('recent-refresh').disabled=true
    try{
      const clips=await request('/clips?recent=true',{signal})
      if(signal.aborted)return
      const signature=JSON.stringify(clips.map(c=>c.id))
      if(signature!==previous)showRecent(clips)
      previous=signature
    }catch{
      if(!signal.aborted){
        previous=''
        $('recent').replaceChildren(empty('Không tải được sự kiện. Hãy làm mới.'))
      }
    }finally{
      busy=false
      if(!signal.aborted)$('recent-refresh').disabled=false
    }
  }
  $('recent-refresh').onclick=refresh
  refresh()
  const timer=setInterval(refresh,20000)
  signal.addEventListener('abort',()=>clearInterval(timer),{once:true})
}
function renderCameras(){
  stopGrid()
  const root=$('cameras')
  root.replaceChildren()
  if(!catalog||document.hidden||selected)return
  $('app').classList.remove('reviewing')
  const capacity=size*size
  const total=slots.length
  const pages=Math.ceil(total/capacity)
  pageIndex=Math.max(0,Math.min(pageIndex,pages-1))
  $('pager').hidden=pages<2
  $('position').textContent=(pageIndex+1)+' / '+pages
  $('prev').disabled=!pageIndex
  $('next').disabled=pageIndex+1>=pages
  document.querySelectorAll('[data-size]').forEach(b=>b.setAttribute('aria-pressed',String(+b.dataset.size===size)))
  root.dataset.size=size
  cameraList()
  if(!total){root.append(empty('Chưa có camera được cấp quyền'));return}
  const cams=Array.from({length:capacity},(_,j)=>slots[pageIndex*capacity+j])
  const params=new URLSearchParams()
  const tiles=[]
  cams.forEach((camera,j)=>{
    const tile=document.createElement('button')
    if(!displaySecret)activate(tile,pageIndex*capacity+j,camera)
    else tile.tabIndex=-1
    if(!camera){
      tile.className='tile blank'
      tile.textContent='+'
      tile.setAttribute('aria-label','Thêm camera')
      root.append(tile)
      return
    }
    params.append('key',camera.key)
    tile.className='tile'
    tile.title=camera.name
    tile.dataset.channel=camera.key
    const img=document.createElement('img')
    img.alt=''
    const label=document.createElement('span')
    label.textContent=camera.name
    const state=document.createElement('small')
    state.textContent='Đang kết nối…'
    tile.append(img,state,label,document.createElement('time'))
    img.draggable=false
    root.append(tile)
    tiles.push({img,state,camera,at:Date.now(),url:null})
  })
  highlight()
  grid=new AbortController()
  const signal=grid.signal
  refreshClock()
  if(!displaySecret)watchRecent(signal)
  if(!tiles.length)return
  const timer=setInterval(()=>{
    for(const t of tiles)if(Date.now()-t.at>9000){
      t.state.textContent='Mất tín hiệu'
      t.camera.signal='offline';t.camera.checkedAt=Date.now()
    }
    paintSignals()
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
  const response=displaySecret?await fetch('/mobile/display/grid?'+params,{method:'POST',headers:displayHeaders(),credentials:'omit',signal,cache:'no-store'}):await fetch(api+'/grid?'+params,{signal,cache:'no-store'})
  if(displaySecret&&[401,403].includes(response.status))return displayError()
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
      tile.camera.frameAt=tile.at=Date.now()
      tile.state.textContent=''
    }
  }finally{await reader.cancel().catch(()=>{})}
}
document.querySelectorAll('[data-size]').forEach(button=>button.onclick=()=>{
  const first=chosen>=0?chosen:pageIndex*size*size
  size=+button.dataset.size
  pageIndex=Math.floor(first/(size*size))
  try{localStorage.cvSize=size}catch{}
  renderCameras()
})
$('prev').onclick=()=>{chosen=-1;pageIndex--;renderCameras()}
$('next').onclick=()=>{chosen=-1;pageIndex++;renderCameras()}
window.addEventListener('pagehide',stopGrid)
window.addEventListener('pageshow',()=>{if(catalog&&!grid)renderCameras()})
window.addEventListener('visibilitychange',()=>{if(catalog)renderCameras()})


function empty(message){const item=document.createElement('div');item.className='empty';item.textContent=message;return item}
function row(title,subtitle,action){const button=document.createElement('button');button.className='row';const text=document.createElement('span');const strong=document.createElement('strong');strong.textContent=title;const small=document.createElement('small');small.textContent=subtitle;text.append(strong,small);const arrow=document.createElement('span');arrow.className='arrow';arrow.textContent='›';button.append(text,arrow);button.onclick=action;return button}
let reviewSize=1, reviewPick=0, reviewSlots=[], together=true, compareTask=null
function stopComparisons(){
  compareTask?.abort()
  compareTask=null
  document.querySelectorAll('.comparison').forEach(el=>el.remove())
  $('screens').classList.remove('focused')
  $('screens').dataset.count='1'
}
function toggleReviewFocus(){
  if(reviewSize>1)$('screens').classList.toggle('focused')
  else $('full').onclick()
}
function assignReview(camera){
  if(reviewPick===0){
    const other=reviewSlots.indexOf(camera)
    if(other>0)reviewSlots[other]=selected
    selected=camera
    reviewSlots[0]=camera
    $('camera-name').textContent=camera.name
    history.replaceState(history.state,'','#camera='+camera.key)
    cameraList()
    const at=point
    switchMode('replay',null,at)
    return
  }
  const other=reviewSlots.indexOf(camera)
  if(other===0){pickReview(0);return}
  if(other>0)reviewSlots[other]=reviewSlots[reviewPick]
  reviewSlots[reviewPick]=camera
  compareAt(point)
}
function pickReview(i){
  reviewPick=i
  Array.from($('screens').children).forEach((el,j)=>el.classList.toggle('picked',i===j))
}
function compareAt(time){
  if(currentMode!=='replay'||reviewSize===1)return
  const focused=$('screens').classList.contains('focused')
  stopComparisons()
  compareTask=new AbortController()
  const {signal}=compareTask
  const day=$('replay-day').value
  const screens=$('screens')
  screens.dataset.count=reviewSize
  for(let i=1;i<reviewSize*reviewSize;i++){
    const camera=reviewSlots[i]
    const cell=document.createElement('button')
    cell.className='comparison'
    cell.onclick=()=>{pickReview(i);if(!camera)showRail()}
    cell.ondblclick=toggleReviewFocus
    const caption=document.createElement('span')
    caption.textContent=camera?.name||'Chọn camera'
    const note=document.createElement('small')
    note.textContent=camera?'Đang tải…':'+'
    cell.append(caption,note)
    screens.append(cell)
    if(!camera)continue
    const video=document.createElement('video')
    video.muted=true
    video.playsInline=true
    cell.append(video)
    let url,begin
    signal.addEventListener('abort',()=>{
      video.pause()
      if(url)URL.revokeObjectURL(url)
    })
    async function load(at){
      try{
        const frames=await request('/timeline/'+camera.key+'/'+day,{signal})
        const part=frames.findLast(f=>f.start<=at&&at<f.end)
        if(!part){note.textContent='Không có bản ghi';return}
        begin=Math.floor(at)
        const res=await fetch(api+'/videos/'+camera.key+'/'+day+'/'+part.id+'?tile=1&offset='+(begin-part.start),{signal})
        if(!res.ok)throw Error()
        const blob=await res.blob()
        if(signal.aborted)return
        if(url)URL.revokeObjectURL(url)
        video.src=url=URL.createObjectURL(blob)
        video.playbackRate=Number($('speed').value)||1
        video.onloadedmetadata=()=>{
          if(signal.aborted)return
          note.textContent=''
          const master=$('player-media').firstElementChild
          if(together&&point>begin&&point-begin<video.duration)video.currentTime=point-begin
          if(!together||!master?.paused)video.play().catch(()=>{})
        }
        video.onerror=()=>{note.textContent='Không phát được'}
        video.onended=()=>{
          if(!signal.aborted)load(Math.max(begin+1,Math.round(begin+video.duration),together?Math.floor(point):0))
        }
        video.ontimeupdate=()=>{
          caption.textContent=camera.name+' · '+day.split('-').reverse().join('/')+' '+clock(begin+video.currentTime)
          if(together&&!drag&&Math.abs(begin+video.currentTime-point)>.65&&point>=begin&&point<begin+video.duration-.2)
            video.currentTime=point-begin
        }
      }catch{if(!signal.aborted)note.textContent='Không tải được'}
    }
    load(Math.min(time,(segments.at(-1)?.end??86401)-.1))
  }
  pickReview(reviewPick)
  screens.classList.toggle('focused',focused)
}
function followPlayback(paused){
  $('pause').textContent=paused?'Phát':'Tạm dừng'
  if(together)document.querySelectorAll('.comparison video').forEach(v=>{
    if(paused)v.pause()
    else if(v.readyState)v.play().catch(()=>{})
  })
}
$('stage').onclick=()=>pickReview(0)
$('review-size').onchange=()=>{
  stopComparisons()
  reviewSize=Number($('review-size').value)
  reviewPick=0
  reviewSlots=[selected,...catalog.cameras.filter(c=>c!==selected)].slice(0,reviewSize*reviewSize)
  compareAt(point)
}
$('sync').onclick=()=>{
  together=!together
  $('sync').setAttribute('aria-pressed',together)
  $('sync').textContent=together?'Đồng bộ':'Độc lập'
  if(together)compareAt(point)
}
$('pause').onclick=()=>{
  const video=!together&&reviewPick?$('screens').children[reviewPick]?.querySelector('video'):$('player-media').firstElementChild
  if(video?.paused)video.play().catch(()=>{})
  else video?.pause()
}
$('speed').onchange=()=>{
  const speed=Number($('speed').value)
  document.querySelectorAll('#screens video').forEach(v=>{if(together||v.closest('.picked'))v.playbackRate=speed})
}
$('seek-go').onclick=()=>{
  if($('seek-clock').value)seekTime(parseTime($('seek-clock').value))
}
$('export-open').onclick=()=>{
  $('trim').hidden=!$('trim').hidden
  draw()
  if(!$('trim').hidden){setCut();$('trim').scrollIntoView({block:'nearest'})}
}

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
  stopComparisons()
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
  reviewSize=1
  reviewPick=0
  $('review-size').value='1'
  chosen=slots.indexOf(camera)
  if(chosen>=0)pageIndex=Math.floor(chosen/(size*size))
  cameraList()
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
  video.onplay=()=>followPlayback(false)
  video.onpause=()=>followPlayback(true)
  video.src=api+path
  video.playbackRate=Number($('speed').value)||1
  $('player-media').append(video)
  return video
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
const widths=[60,300,900,3600,14400,43200,86400]
const ticks=$('ticks')
let segments=[],point=0,scaleIndex=3,drag=null,vertical=false
const clock=sec=>new Date(Math.floor(sec)*1000).toISOString().slice(11,19)
const clampTime=sec=>Math.max(0,Math.min(86399,Math.round(sec)))
const parseTime=value=>value.split(':').reduce((sum,v,i)=>sum+Number(v)*[3600,60,1][i],0)
try{$('axis').value=localStorage.cvAxis||'auto'}catch{}
function layoutTime(){
  const axis=$('axis').value
  vertical=axis==='y'||(axis==='auto'&&window.innerWidth>window.innerHeight&&window.innerWidth>=640&&window.innerWidth<1100)
  $('timeline').classList.toggle('vertical',vertical)
  draw()
}
$('axis').onchange=()=>{
  try{localStorage.cvAxis=$('axis').value}catch{}
  layoutTime()
}
window.addEventListener('resize',layoutTime)
$('refresh-day').onclick=()=>chooseMode('replay')
function draw(){
  if(currentMode!=='replay'||!segments.length||$('timeline').hidden)return
  const w=ticks.clientWidth,h=ticks.clientHeight
  if(!w||!h)return
  const ratio=Math.min(3,window.devicePixelRatio||1)
  ticks.width=w*ratio;ticks.height=h*ratio
  const ctx=ticks.getContext('2d')
  ctx.scale(ratio,ratio)
  const length=vertical?h:w,span=widths[scaleIndex]
  const left=point-span/2
  const pos=t=>(t-left)*length/span
  const rect=(x,y,a,b,color)=>{
    ctx.fillStyle=color
    if(vertical)ctx.fillRect(w-y-b,x,b,a)
    else ctx.fillRect(x,y,a,b)
  }
  const step=[10,60,180,600,3600,7200,14400][scaleIndex]
  const minor=step/5
  ctx.font='12px system-ui'
  ctx.textAlign=vertical?'right':'center'
  for(let t=Math.max(0,Math.ceil(left/minor)*minor);t<=Math.min(86400,left+span);t+=minor){
    const x=pos(t),major=t%step===0
    rect(x,48,1,major?15:7,major?'#90afc5':'#405269')
    if(major){
      ctx.fillStyle='#ccdeee'
      const label=t===86400?'24:00':clock(t).slice(scaleIndex===0?3:0,scaleIndex===0?8:5)
      ctx.fillText(label,vertical?w-70:x,vertical?x+4:81)
    }
  }
  for(const s of segments){
    if(s.end<left||s.start>left+span)continue
    rect(pos(s.start),18,Math.max(1,pos(s.end)-pos(s.start)),25,'#39c7bb')
  }
  const from=parseTime($('cut-start').value)
  if(!$('trim').hidden&&$('cut-start').value)rect(pos(from),9,Number($('minutes').value)*60*length/span,6,'#f6b95b')
  rect(length/2-1,0,2,68,'#fff')
  $('at').textContent=clock(point)
  if(document.activeElement!==$('seek-clock'))$('seek-clock').value=clock(point)
  ticks.setAttribute('aria-valuenow',Math.floor(point))
  ticks.setAttribute('aria-valuetext',clock(point))
  $('span-label').textContent=($('trim').hidden?'Khoảng xem':'Đoạn cắt')+'  ·  '+(span>=3600?span/3600+' giờ':span/60+' phút')
  $('zoom-out').disabled=scaleIndex===widths.length-1
  $('zoom-in').disabled=scaleIndex===0
}
$('zoom-out').onclick=()=>{scaleIndex=Math.min(widths.length-1,scaleIndex+1);draw()}
$('zoom-in').onclick=()=>{scaleIndex=Math.max(0,scaleIndex-1);draw()}
function setCut(){
  $('cut-start').value=clock(point)
  draw()
}
$('use-time').onclick=setCut
$('minutes').oninput=draw
$('cut-start').oninput=draw
function seekTime(time,manual=true){
  point=clampTime(time)
  if(manual)setCut()
  if(together||!compareTask)compareAt(point)
  draw()
  const s=segments.findLast(s=>s.start<=point&&point<s.end)
  if(!s){
    clearMedia()
    return statusText('Không có hình tại mốc này. Chọn vùng xanh trên dòng thời gian.')
  }
  const begin=point
  play('/videos/'+selected.key+'/'+$('replay-day').value+'/'+s.id+'?offset='+(begin-s.start),'')
  const video=$('player-media').firstElementChild
  videoClock(video,$('replay-day').value,begin)
  video.ontimeupdate=()=>{
    if(!drag&&video===$('player-media').firstElementChild){
      point=Math.min(86399,s.end-.001,begin+video.currentTime)
      draw()
    }
  }
  video.onended=()=>{
    if(video!==$('player-media').firstElementChild||drag)return
    const next=segments[segments.indexOf(s)+1]
    if(next&&next.start<=s.end+0.55)seekTime(next.start,false)
    else statusText('Đã hết đoạn ghi liên tục.')
  }
}
function coord(e){return vertical?e.clientY:e.clientX}
ticks.onpointerdown=e=>{
  if(drag||!e.isPrimary)return
  ticks.setPointerCapture(e.pointerId)
  drag={id:e.pointerId,start:coord(e),time:point}
}
ticks.onpointermove=e=>{
  if(drag?.id!==e.pointerId)return
  point=clampTime(drag.time+(drag.start-coord(e))*widths[scaleIndex]/(vertical?ticks.clientHeight:ticks.clientWidth))
  draw()
}
ticks.onpointerup=e=>{
  if(drag?.id!==e.pointerId)return
  const box=ticks.getBoundingClientRect()
  if(Math.abs(coord(e)-drag.start)<4)point=drag.time+((coord(e)-(vertical?box.top:box.left))/(vertical?box.height:box.width)-.5)*widths[scaleIndex]
  drag=null
  seekTime(point)
}
ticks.onpointercancel=()=>{drag=null}
ticks.onkeydown=e=>{
  if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key))return
  e.preventDefault()
  seekTime(point+(['ArrowLeft','ArrowUp'].includes(e.key)?-1:1)*(e.shiftKey?60:1))
}
function startTime(items,at){
  segments=items
  if(!items.length){
    compareAt(at??point)
    return statusText('Không có bản ghi trong ngày này.')
  }
  $('timeline').hidden=false
  scaleIndex=items.at(-1).end-items[0].start<600?1:3
  point=at??items.at(-1).start
  layoutTime()
  seekTime(point)
}
$('trim').onsubmit=async e=>{
  e.preventDefault()
  const {signal}=task
  const day=$('replay-day').value
  const start=parseTime($('cut-start').value),minutes=Number($('minutes').value)
  const result=$('cut-result')
  const button=$('save-mp4')
  button.disabled=true
  result.textContent='Đang tạo MP4…'
  try{
    const res=await fetch(api+'/export/'+selected.key+'/'+day+'?start='+start+'&minutes='+minutes,{
      method:'POST',headers:{'X-CameraView':'export'},signal
    })
    if(res.status===401)return showLogin()
    if(!res.ok)throw Error(res.status===409?'Không đủ hình liên tục. Chọn giờ sớm hơn hoặc giảm số phút.':res.status===429?'Máy chủ đang bận, hãy thử lại sau.':'Không tạo được MP4. Kiểm tra lại thời gian.')
    const blob=await res.blob()
    if(signal.aborted)return
    const link=document.createElement('a')
    link.href=URL.createObjectURL(blob)
    link.download='BlueVMS-'+day+'-'+clock(start).replaceAll(':','')+'-'+minutes+'min.mp4'
    link.textContent='Lưu lại MP4'
    result.replaceChildren(link)
    signal.addEventListener('abort',()=>URL.revokeObjectURL(link.href),{once:true})
    link.click()
  }catch(err){if(!signal.aborted)result.textContent=errorText(err)}
  finally{if(!signal.aborted)button.disabled=false}
}

async function switchMode(mode,clipId=null,at=null){
  stopComparisons()
  $('trim').hidden=true
  task?.abort()
  task=new AbortController()
  const {signal}=task
  currentMode=mode
  $('app').classList.toggle('reviewing',mode==='replay')
  segments=[]
  drag=null
  $('timeline').hidden=true
  $('save-mp4').disabled=false
  $('cut-result').replaceChildren()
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
    if(mode==='replay'&&clipId){
      const clip=clipId
      const day=clip.when.slice(0,10)
      $('replay-day').value=day
      const video=play('/clips/'+clip.id,'Sự kiện · '+formatDate(clip.when))
      const start=parseTime(clip.when.slice(11,19))-(clip.beforeMs||0)/1000
      videoClock(video,day,parseTime(clip.when.slice(11,19))-(clip.beforeMs||0)/1000)
      const items=await request('/timeline/'+key+'/'+day,{signal}).catch(()=>[])
      if(signal.aborted||!items.length)return
      segments=items
      scaleIndex=1
      $('timeline').hidden=false
      video.ontimeupdate=()=>{
        if(!drag&&video===$('player-media').firstElementChild){
          point=Math.max(0,Math.min(86399,start+video.currentTime))
          draw()
        }
      }
      video.ontimeupdate()
      setCut()
      layoutTime()
      return
    }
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
    const base=events?'/clips':'/timeline/'+key+'/'+day
    let items=await request(base,{signal})
    if(signal.aborted)return
    if(events)items=items.filter(item=>item.key===key)
    else return startTime(items,at)
    const first=clipId?items.find(item=>item.id===clipId):items[0]
    if(!first)return statusText(events?'Camera này chưa có clip khả dụng.':'Không có bản ghi trong ngày này.')
    for(const item of items){
      const title=events?formatDate(item.when):item.name
      const choose=()=>{
        mark(button)
        history.replaceState(history.state,'',events?'#clip='+item.id:'#camera='+key)
        videoClock(play(base+'/'+item.id,title),item.when.slice(0,10),parseTime(item.when.slice(11,19))-(item.beforeMs||0)/1000)
      }
      const button=eventRow(item,title,Math.round(item.lengthMs/1000)+' giây',choose)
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
$('home').onclick=()=>{if(selected)$('back').onclick()}
$('stage').ondblclick=()=>{if(currentMode==='live')$('back').onclick();else toggleReviewFocus()}
async function openFromUrl(){
  if(!catalog)return
  resetView()
  const hash=new URLSearchParams(location.hash.slice(1))
  const quick=hash.get('replayClip')
  const id=quick||hash.get('clip')
  let event
  let key=hash.get('camera')
  if(id){
    task=new AbortController()
    const {signal}=task
    try{
      const clips=await request('/clips',{signal})
      if(signal.aborted)return
      event=clips.find(c=>c.id===id)
      key=event?.key
    }catch{if(signal.aborted)return}
  }
  const camera=catalog.cameras.find(c=>c.key===key)
  if(camera)return enter(camera,quick?'replay':id?'events':'live',quick?event:id)
  renderCameras()
  if(id)$('camera-count').textContent='Clip không còn hoặc chưa được cấp quyền'
}

function decodeKey(value){const base64=value.replace(/-/g,'+').replace(/_/g,'/');return Uint8Array.from(atob(base64.padEnd(Math.ceil(base64.length/4)*4,'=')),c=>c.charCodeAt(0))}
async function enableNotifications(){if(!catalog?.clips){$('enable-notify').textContent='Cần bật lưu clip';return}if(!('Notification'in window)||!('serviceWorker'in navigator)||!('PushManager'in window)){$('enable-notify').textContent='Không hỗ trợ';return}try{const permission=await Notification.requestPermission();if(permission!=='granted'){$('enable-notify').textContent='Chưa được cấp quyền';return}const registration=await Promise.race([navigator.serviceWorker.ready,new Promise((_,reject)=>setTimeout(reject,7000))]);const {key}=await request('/push-key');let subscription=await registration.pushManager.getSubscription();if(subscription&&subscription.options.applicationServerKey&&String(new Uint8Array(subscription.options.applicationServerKey))!==String(decodeKey(key))){await subscription.unsubscribe();subscription=null}if(!subscription)subscription=await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:decodeKey(key)});await request('/push',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(subscription.toJSON())});$('enable-notify').textContent='Đã bật thông báo'}catch(error){$('enable-notify').textContent='Thử bật lại';console.error(error)}}
$('enable-notify').onclick=enableNotifications;
if('serviceWorker'in navigator)navigator.serviceWorker.register('sw.js',{scope:'/mobile/'}).catch(()=>{});
const displaySecret=new URLSearchParams(location.hash.slice(1)).get('stay')
let timeOffset=0, zoneOffset=0, contextCamera=null
function serverClock(now){
  if(!now)return
  timeOffset=Date.parse(now)-Date.now()
  const m=now.match(/([+-])(\d\d):(\d\d)$/)
  zoneOffset=m?(m[1]==='-'?-1:1)*(Number(m[2])*60+Number(m[3]))*60000:0
}
function timestamp(date){
  const iso=date.toISOString()
  return iso.slice(0,10).split('-').reverse().join('/')+' '+iso.slice(11,19)
}
function refreshClock(){
  const now=timestamp(new Date(Date.now()+timeOffset+zoneOffset))
  $('wall-time').textContent=now
  document.querySelectorAll('.tile time').forEach(t=>t.textContent=now)
  const output=$('video-time')
  const media=$('player-media').firstElementChild
  if(!selected||!media){output.textContent='';return}
  if(media.tagName==='IMG')output.textContent=now
  else if(media.dataset?.start)output.textContent=timestamp(new Date(Number(media.dataset.start)+Math.round((media.currentTime||0)*1000)))
  else output.textContent=''
}
function videoClock(video,day,seconds){
  video.dataset.start=String(Date.parse(day+'T00:00:00Z')+seconds*1000)
  video.addEventListener('timeupdate',refreshClock)
  refreshClock()
}
if(typeof setInterval==='function')setInterval(refreshClock,1000)
function contextFor(event,camera){
  event.preventDefault()
  contextCamera=camera
  const menu=$('cam-menu')
  $('menu-title').textContent=camera.name
  $('menu-name').hidden=!catalog.ptz
  menu.hidden=false
  menu.style.left=Math.max(4,Math.min(event.clientX,window.innerWidth-menu.offsetWidth-6))+'px'
  menu.style.top=Math.max(4,Math.min(event.clientY,window.innerHeight-menu.offsetHeight-6))+'px'
}
document.addEventListener?.('pointerdown',e=>{if(!$('cam-menu').contains(e.target))$('cam-menu').hidden=true})
document.addEventListener?.('keydown',e=>{if(e.key==='Escape')$('cam-menu').hidden=true})
function cameraMenuMode(mode){
  $('cam-menu').hidden=true
  const c=contextCamera
  if(!selected)history.pushState({camera:true},'','#camera='+c.key)
  else history.replaceState(history.state,'','#camera='+c.key)
  enter(c,mode)
}
$('menu-live').onclick=()=>cameraMenuMode('live')
$('menu-replay').onclick=()=>cameraMenuMode('replay')
$('menu-name').onclick=()=>{
  $('cam-menu').hidden=true
  $('new-label').value=contextCamera.name
  $('name-error').textContent=''
  $('edit-label').showModal()
  $('new-label').select()
}
$('cancel-name').onclick=()=>$('edit-label').close()
function sendEdit(path,body){
  return request(path,{method:'POST',headers:{'Content-Type':'application/json','X-CameraView':'edit'},body:JSON.stringify(body)})
}
$('label-form').onsubmit=async e=>{
  e.preventDefault()
  const camera=contextCamera
  try{
    const saved=await sendEdit('/name/'+camera.key,{name:$('new-label').value.trim()})
    camera.name=saved.name
    $('edit-label').close()
    $('find-camera').value=''
    if(selected){cameraList();$('camera-name').textContent=selected.name}
    else renderCameras()
  }catch{$('name-error').textContent='Không lưu được tên. Kiểm tra tên trùng và quyền quản trị.'}
}
async function listDisplays(){
  const entries=await request('/displays')
  $('stay-list').replaceChildren()
  for(const entry of entries){
    const line=document.createElement('div')
    const title=document.createElement('span')
    title.textContent=entry.name+' · '+(!entry.active?'Không còn hiệu lực':entry.until?'Hết hạn '+formatDate(entry.until):'Vĩnh viễn')
    const remove=document.createElement('button')
    remove.className='soft'
    remove.textContent='Thu hồi'
    remove.onclick=async()=>{
      if(!confirm('Thu hồi link '+entry.name+'?'))return
      try{
        await request('/displays/'+entry.id,{method:'DELETE',headers:{'X-CameraView':'edit'}})
        line.remove()
        $('stay-output').hidden=true
        $('stay-message').textContent='Đã thu hồi.'
      }catch{$('stay-message').textContent='Không thu hồi được link.'}
    }
    line.append(title,remove)
    $('stay-list').append(line)
  }
}
$('stay-open').onclick=()=>{
  $('stay-output').hidden=true
  $('stay-message').textContent=''
  $('stay-name').value='Trang '+(pageIndex+1)+' · '+size+'×'+size
  $('stay-duration').value='30'
  $('stay-panel').showModal()
  listDisplays().catch(()=>$('stay-message').textContent='Không đọc được danh sách link.')
}
$('stay-close').onclick=()=>$('stay-panel').close()
$('stay-panel').addEventListener('close',()=>{$('stay-url').value=''})
$('stay-form').onsubmit=async e=>{
  e.preventDefault()
  const keys=Array.from({length:size*size},(_,i)=>slots[pageIndex*size*size+i]?.key||null)
  try{
    const grant=await sendEdit('/displays',{name:$('stay-name').value.trim(),size,fill,keys,permanent:$('stay-duration').value==='forever'})
    $('stay-url').value=location.origin+'/mobile/assets/index.html#stay='+grant.secret
    $('stay-output').hidden=false
    $('stay-message').textContent='Sao chép ngay và dán vào URL của hồ sơ StayView. Link chỉ hiện một lần.'
    await listDisplays()
  }catch{$('stay-message').textContent='Không tạo được link. Kiểm tra quyền quản trị và các ô đang mở.'}
}
$('copy-stay').onclick=async()=>{
  $('stay-url').select()
  try{await navigator.clipboard.writeText($('stay-url').value);$('stay-message').textContent='Đã sao chép link.'}
  catch{$('stay-message').textContent='Nhấn Ctrl+C để sao chép link đã chọn.'}
}
const displayHeaders=()=>({'X-Display':displaySecret})
let displayCheck
async function verifyDisplay(){
  try{
    const res=await fetch('/mobile/display/layout',{method:'POST',headers:displayHeaders(),credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(4500)})
    if(res.status===401||res.status===403)return displayError()
  }catch{}
  displayCheck=setTimeout(verifyDisplay,5000)
}
function displayError(){
  clearTimeout(displayCheck)
  stopGrid()
  $('app').classList.add('hidden')
  $('stay-error').textContent='Link StayView không còn hiệu lực. Hãy tạo link mới từ BlueVMS.'
  $('stay-error').hidden=false
}
async function openDisplay(){
  document.body.classList.add('display-only')
  $('login').classList.add('hidden')
  try{
    const res=await fetch('/mobile/display/layout',{method:'POST',headers:displayHeaders(),credentials:'omit',cache:'no-store'})
    if(res.status===401||res.status===403)return displayError()
    if(!res.ok)throw Error()
    const data=await res.json()
    serverClock(data.now)
    size=data.size
    slots=data.cameras
    catalog={cameras:slots.filter(Boolean)}
    $('app').classList.toggle('fill',data.fill)
    $('app').classList.remove('hidden')
    $('stay-error').hidden=true
    renderCameras()
    displayCheck=setTimeout(verifyDisplay,5000)
  }catch{
    $('stay-error').textContent='Đang kết nối lại…'
    $('stay-error').hidden=false
    setTimeout(openDisplay,5000)
  }
}

window.addEventListener('hashchange',()=>{
  if(displaySecret||location.hash.startsWith('#stay='))location.reload()
  else openFromUrl()
})
if(displaySecret)openDisplay()
else boot()
