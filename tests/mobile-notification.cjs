const {readFileSync}=require('node:fs')
const vm=require('node:vm')
const assert=require('node:assert/strict')
const test=require('node:test')
const origin='https://camera.example'
const page=origin+'/mobile/assets/index.html'
const read=name=>readFileSync(__dirname+'/../Server/Mobile/'+name,'utf8')

for(const mode of ['closed','open','stale']){
  test('notification opens the matching clip with window '+mode,async()=>{
    let target,notification,pending
    const listeners={}
    const client={
      url:page,
      async navigate(url){
        if(mode==='stale')throw Error('window closed')
        target=url
        return client
      },
      async focus(){return client}
    }
    const self={
      location:{origin},
      addEventListener:(name,handler)=>listeners[name]=handler,
      registration:{showNotification:async(title,options)=>notification=options},
      clients:{matchAll:async()=>mode==='closed'?[]:[client],openWindow:async url=>target=url}
    }
    vm.runInNewContext(read('sw.js'),{self,URL})
    const waitUntil=p=>pending=p
    const id='a'.repeat(32)
    listeners.push({waitUntil,data:{json:()=>({url:'/mobile/assets/index.html#clip='+id,tag:id})}})
    await pending
    listeners.notificationclick({waitUntil,notification:{...notification,close(){}}})
    await pending
    assert.equal(target,page+'#clip='+id)

    const nodes={}
    const element=()=>({
      classList:{toggle(){},add(){},remove(){},contains(){return false}},addEventListener(){},replaceChildren(){},
      children:[],dataset:{},removeAttribute(){},prepend(child){this.children.unshift(child)},append(child){this.firstElementChild=this.child=child;this.children.push(child)},showModal(){this.open=true}
    })
    const document={getElementById:key=>nodes[key]??=element(),createElement:element,querySelectorAll:()=>[]}
    const clips=['b'.repeat(32),id].map(id=>({id,key:'cam',name:'Gate',when:new Date().toISOString(),lengthMs:1000}))
    clips.unshift({...clips[0],key:'different',id:'other'})
    const fetch=async path=>({ok:true,status:200,json:async()=>path==='/mobile/api/catalog'?{cameras:[{key:'cam',name:'Gate'}]}:path.includes('/timeline/')?[{id:'record',start:3600,end:3900}]:clips})
    const app=vm.createContext({document,fetch,window:{...element(),scrollTo(){}},AbortController,navigator:{},location:new URL(target),
      history:{replaceState(){},pushState(state,unused,url){app.location.hash=url}},URLSearchParams,clearInterval,setTimeout(){}})
    vm.runInContext(read('app.js'),app)
    await new Promise(resolve=>setImmediate(resolve))
    assert.equal(nodes.player.hidden,false)
    assert.equal(nodes['player-media'].child.src,'/mobile/api/clips/'+id)
    assert.equal(nodes.items.children[1].children[0].src,'/mobile/api/clips/'+id+'/thumbnail')
    const frame=nodes['player-media']
    await app.switchMode('replay')
    assert.equal(nodes['player-title'].textContent,'Xem lại')
    assert.match(frame.child.src,/\/videos\/cam\/.*\/record\?offset=0$/)
    app.seekTime(3635)
    assert.ok(frame.child.src.endsWith('?offset=35'))
    assert.equal(nodes['cut-start'].value,'01:00:35')
    app.seekTime(3999)
    assert.match(nodes['player-status'].textContent,/Không có hình/)
    nodes.axis.value='auto'
    Object.assign(app.window,{innerWidth:844,innerHeight:390})
    app.layoutTime()
    assert.equal(vm.runInContext('vertical',app),true)
    nodes.axis.value='x'
    app.layoutTime()
    assert.equal(vm.runInContext('vertical',app),false)
    await app.switchMode('events')
    assert.equal(frame.child.src,'/mobile/api/clips/'+'b'.repeat(32))
    await app.switchMode('ptz')
    assert.equal(frame.child.src,'/mobile/api/live/cam?main=true')
    assert.equal(nodes.pad.hidden,true)
    await app.switchMode('live')
    assert.equal(nodes['player-title'].textContent,'Trực tiếp')
    nodes['find-camera'].value='GAT'
    app.cameraList()
    assert.equal(nodes['camera-list'].children[0].textContent,'Gate')
    app.showRecent(clips)
    assert.equal(nodes.recent.children.length,2)
    nodes.recent.children[1].onclick()
    await new Promise(resolve=>setImmediate(resolve))
    assert.equal(nodes['camera-name'].textContent,'Gate')
    assert.equal(nodes['player-title'].textContent,'Xem lại')
    assert.equal(nodes.replay.hidden,false)
    assert.equal(frame.child.src,'/mobile/api/clips/'+id)
    assert.equal(nodes['replay-day'].value,clips[2].when.slice(0,10))
    await app.openFromUrl()
    assert.equal(frame.child.src,'/mobile/api/clips/'+id)
  })
}
