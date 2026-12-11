async page => {
 page.setDefaultTimeout(6000)
 const base='http://127.0.0.1:5173'
 const report=[]
 await page.setViewportSize({width:393,height:852})
 await page.goto(base+'/')
 await page.waitForTimeout(1200)
 report.push(await page.evaluate(()=>({page:'home',width:innerWidth,doc:document.documentElement.scrollWidth,quick:[...document.querySelectorAll('.quick-tile__title')].map(e=>({text:e.innerText,mobile:getComputedStyle(e.querySelector('.quick-tile__title-mobile')).display,rect:Math.round(e.getBoundingClientRect().width)})),cards:[...document.querySelectorAll('.shelf__row > .media-card')].slice(0,2).map(e=>({left:Math.round(e.getBoundingClientRect().left),right:Math.round(e.getBoundingClientRect().right)})),play:[...document.querySelectorAll('.shelf__row .media-card__play')].slice(0,2).map(e=>({opacity:getComputedStyle(e).opacity,pointer:getComputedStyle(e).pointerEvents}))})))
 await page.goto(base+'/track/1adec72070f9d0babc271d43')
 await page.waitForFunction(()=>!!document.querySelector('h1'))
 await page.locator('button[aria-label$=" çal"]').first().click()
 await page.locator('.mobile-mini-player').waitFor({state:'visible'})
 await page.locator('.mobile-mini-player').click()
 report.push(await page.evaluate(()=>{const d=document.querySelector('[role=dialog]');const r=d.getBoundingClientRect();return {page:'player',bounds:{x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height),bottom:Math.round(r.bottom)},viewport:{w:innerWidth,h:innerHeight},doc:document.documentElement.scrollWidth}}))
 await page.keyboard.press('Escape')
 await page.getByRole('button',{name:'Tema ve görünüm ayarları'}).click()
 report.push(await page.evaluate(()=>{const d=document.querySelector('[role=dialog]'),r=d.getBoundingClientRect();return {page:'settings-393',bounds:{x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height),bottom:Math.round(r.bottom)},viewport:{w:innerWidth,h:innerHeight},scroll:{client:d.clientHeight,total:d.scrollHeight},themeColumns:getComputedStyle(document.querySelector('.settings-theme-list')).gridTemplateColumns}}))
 await page.keyboard.press('Escape')
 await page.setViewportSize({width:375,height:667})
 await page.getByRole('button',{name:'Tema ve görünüm ayarları'}).click()
 report.push(await page.evaluate(()=>{const d=document.querySelector('[role=dialog]'),r=d.getBoundingClientRect();return {page:'settings-375',bounds:{x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height),bottom:Math.round(r.bottom)},viewport:{w:innerWidth,h:innerHeight},scroll:{client:d.clientHeight,total:d.scrollHeight}}}))
 return JSON.stringify(report)
}
