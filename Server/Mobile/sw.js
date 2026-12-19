self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()));
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
self.addEventListener('push',event=>{let data={};try{data=event.data?.json()||{}}catch{}const url=data.url||'/mobile/assets/index.html';event.waitUntil(self.registration.showNotification(data.title||'CameraView · Sự kiện mới',{body:data.body||'Có sự kiện camera mới',icon:'/mobile/assets/icon.svg',badge:'/mobile/assets/icon.svg',tag:data.tag||url,data:{url}}))});
self.addEventListener('notificationclick',event=>{
  event.notification.close()
  const url=new URL(event.notification.data?.url||'/mobile/assets/index.html',self.location.origin)
  if(url.origin!==self.location.origin||url.pathname!=='/mobile/assets/index.html')return
  event.waitUntil(openEvent(url.href))
})

async function openEvent(href){
  const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true})
  for(const client of windows){
    if(!client.url.startsWith(self.location.origin+'/mobile/'))continue
    try{
      const destination=await client.navigate(href)
      if(destination)return await destination.focus()
    }catch{
      // A suspended window can disappear between matchAll and navigate.
    }
  }
  return self.clients.openWindow(href)
}
