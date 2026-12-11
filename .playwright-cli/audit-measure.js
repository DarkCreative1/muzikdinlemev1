async page => {
 page.setDefaultTimeout(5000)
 await page.setViewportSize({width:393,height:852})
 const base='http://127.0.0.1:5173'
 await page.goto(base+'/')
 await page.waitForTimeout(1400)
 await page.getByRole('button',{name:'Tema ve görünüm ayarları'}).click()
 await page.waitForTimeout(250)
 const settings=await page.evaluate(()=>{const e=document.querySelector('[role=dialog]'),r=e?.getBoundingClientRect();return {rect:r&&{x:r.x,y:r.y,width:r.width,height:r.height,bottom:r.bottom},viewport:{w:innerWidth,h:innerHeight},scroll:e?.scrollHeight,client:e?.clientHeight,overflow:getComputedStyle(e).overflowY}})
 await page.screenshot({path:'.playwright-cli/audit-settings-current.png'})
 await page.keyboard.press('Escape')
 await page.goto(base+'/library')
 const buttons=await page.getByRole('button').allTextContents()
 const visibleButtons=await page.evaluate(()=>[...document.querySelectorAll('button')].map(e=>({text:e.innerText,label:e.getAttribute('aria-label'),cls:e.className})).filter(e=>e.text||e.label))
 return JSON.stringify({settings,buttons:visibleButtons})
}
