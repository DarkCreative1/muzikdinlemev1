async page => {
 page.setDefaultTimeout(5000)
 await page.setViewportSize({width:393,height:852})
 const base='http://127.0.0.1:5173'
 const out=[]
 await page.goto(base+'/auth')
 await page.waitForTimeout(200)
 await page.screenshot({path:'.playwright-cli/audit-auth.png',fullPage:true})
 out.push(await page.evaluate(()=>({route:location.pathname,width:document.documentElement.scrollWidth,viewport:innerWidth,inputs:[...document.querySelectorAll('input')].map(x=>({type:x.type,autocomplete:x.autocomplete,w:Math.round(x.getBoundingClientRect().width)}))})))
 await page.goto(base+'/track/1adec72070f9d0babc271d43')
 await page.waitForTimeout(250)
 const play=page.getByRole('button',{name:'ÇAL',exact:true})
 await play.click().catch(()=>{})
 await page.waitForTimeout(150)
 const mini=page.locator('.mobile-mini-player')
 const current=await mini.count()
 if(current){await mini.click();await page.waitForTimeout(200);await page.screenshot({path:'.playwright-cli/audit-mobile-player.png'});out.push(await page.evaluate(()=>{const e=document.querySelector('.mobile-now-playing');const r=e?.getBoundingClientRect();return {route:location.pathname,mini:!!document.querySelector('.mobile-mini-player'),modal:r&&{x:r.x,y:r.y,width:r.width,height:r.height,bottom:r.bottom},viewport:{w:innerWidth,h:innerHeight},doc:document.documentElement.scrollWidth}}))}
 return JSON.stringify(out)
}
