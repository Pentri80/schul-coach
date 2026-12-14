self.addEventListener("install",()=>self.skipWaiting());
self.addEventListener("activate",e=>e.waitUntil(self.clients.claim()));
self.addEventListener("push",e=>{let d={};try{d=e.data.json()}catch(x){}
  e.waitUntil((async()=>{
    try{if(self.navigator.setAppBadge&&d.n!=null){d.n>0?await self.navigator.setAppBadge(d.n):await self.navigator.clearAppBadge()}}catch(x){}
    await self.registration.showNotification(d.title||"Schul-Coach",{body:d.body||"",icon:"apple-touch-icon.png",tag:"vok",data:{url:d.url||"./"}});
  })());
});
self.addEventListener("notificationclick",e=>{e.notification.close();
  e.waitUntil((async()=>{const l=await self.clients.matchAll({type:"window",includeUncontrolled:true});
    for(const c of l){if("focus" in c){await c.focus();return}}
    await self.clients.openWindow(e.notification.data&&e.notification.data.url||"./")})());
});
