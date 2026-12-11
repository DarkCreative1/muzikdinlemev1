async page => {
 page.setDefaultTimeout(5000)
 const base='http://127.0.0.1:5173'
 const checks=[]
 const viewports=[{n:'small',w:375,h:667},{n:'iphone',w:393,h:852},{n:'large',w:440,h:956},{n:'landscape',w:667,h:375}]
 const routes=['/','/search','/library','/library?tab=favorites','/library?tab=history','/library?tab=library','/auth','/track/1adec72070f9d0babc271d43','/artist/Tefo','/album/2026 EN ÇOK DİNLENEN ŞARKILAR?artist=2026 EN ÇOK DİNLENEN ŞARKILAR','/playlist/test']
 for(const v of viewports){await page.setViewportSize({width:v.w,height:v.h});for(const path of routes){await page.goto(base+path);await page.waitForTimeout(180);checks.push(await page.evaluate(device=>({device,path:location.pathname+location.search,viewport:innerWidth,document:document.documentElement.scrollWidth,body:document.body.scrollWidth} ),v.n))}}
 await page.setViewportSize({width:393,height:852})
 await page.goto(base+'/library')
 await page.waitForTimeout(400)
 await page.screenshot({path:'.playwright-cli/audit-library-refined.png'})
 const library=await page.evaluate(()=>({tabButtons:[...document.querySelectorAll('.library-tabs button')].map(b=>({text:b.innerText,pressed:b.getAttribute('aria-pressed'),w:Math.round(b.getBoundingClientRect().width)})),filter:!!document.querySelector('.library-filter'),empty:document.querySelector('.state-view')?.innerText,doc:document.documentElement.scrollWidth}))
 await page.locator('.library-tabs button').nth(1).click()
 const tabClick=await page.evaluate(()=>location.search)
 await page.locator('.library-tabs button').nth(0).click()
 await page.locator('button.btn--primary').first().click()
 const playlist=await page.evaluate(()=>{const d=document.querySelector('[role=dialog]'),r=d?.getBoundingClientRect();return {open:!!d,rect:r&&{y:Math.round(r.y),bottom:Math.round(r.bottom),h:Math.round(r.height)},fields:[...d?.querySelectorAll('input')||[]].map(e=>Math.round(e.getBoundingClientRect().width))}})
 await page.keyboard.press('Escape')
 await page.goto(base+'/track/1adec72070f9d0babc271d43')
 await page.waitForFunction(()=>!!document.querySelector('h1'))
 const buttons=await page.locator('.track-table button[aria-label$="için seçenekler"]').count()
 await page.locator('.track-table button[aria-label$="için seçenekler"]').first().click()
 const context=await page.evaluate(()=>{const e=document.querySelector('.context-menu'),r=e?.getBoundingClientRect();return {open:!!e,rect:r&&{x:Math.round(r.x),y:Math.round(r.y),right:Math.round(r.right),bottom:Math.round(r.bottom)},viewport:{w:innerWidth,h:innerHeight}}})
 return JSON.stringify({checks,library,tabClick,playlist,context,buttons})
}
