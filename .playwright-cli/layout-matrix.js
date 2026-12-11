async page => {
 page.setDefaultTimeout(5000)
 const base='http://127.0.0.1:5173'
 const checks=[]
 const viewports=[{n:'375x667',w:375,h:667},{n:'393x852',w:393,h:852},{n:'440x956',w:440,h:956},{n:'667x375',w:667,h:375}]
 const routes=['/','/search','/library','/auth','/track/1adec72070f9d0babc271d43','/artist/Tefo','/album/test','/playlist/test']
 for(const v of viewports){await page.setViewportSize({width:v.w,height:v.h});for(const path of routes){await page.goto(base+path,{waitUntil:'domcontentloaded'});await page.waitForTimeout(250);try{checks.push(await page.evaluate(device=>({device,path:location.pathname,viewport:innerWidth,document:document.documentElement.scrollWidth,body:document.body.scrollWidth}),v.n))}catch(error){checks.push({device:v.n,path,error:error.message})}}}
 return JSON.stringify(checks)
}
