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
      classList:{add(){},remove(){},contains(){return false}},addEventListener(){},replaceChildren(){},
      dataset:{},append(child){this.child=child},showModal(){this.open=true}
    })
    const document={getElementById:key=>nodes[key]??=element(),createElement:element,querySelectorAll:()=>[]}
    const clips=['b'.repeat(32),id].map(id=>({id,name:'Gate',when:new Date().toISOString(),lengthMs:1000}))
    const fetch=async path=>({ok:true,status:200,json:async()=>path==='/mobile/api/catalog'?{cameras:[]}:clips})
    vm.runInNewContext(read('app.js'),{document,fetch,window:element(),navigator:{},location:new URL(target),
      history:{replaceState(){}},URLSearchParams,clearInterval})
    await new Promise(resolve=>setImmediate(resolve))
    assert.equal(nodes.player.open,true)
    assert.equal(nodes['player-media'].child.src,'/mobile/api/clips/'+id)
  })
}
