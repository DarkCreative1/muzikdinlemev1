async page => {
 page.setDefaultTimeout(8000)
 await page.setViewportSize({width:393,height:852})
 await page.goto('http://127.0.0.1:5173/track/1adec72070f9d0babc271d43')
 await page.waitForFunction(()=>!document.querySelector('[aria-busy="true"]'),{timeout:10000}).catch(()=>{})
 await page.waitForTimeout(250)
 const buttons=await page.evaluate(()=>[...document.querySelectorAll('button')].map(e=>({text:e.innerText,label:e.getAttribute('aria-label')})).filter(e=>e.text||e.label))
 const result=await page.evaluate(()=>({title:document.querySelector('h1')?.innerText,doc:document.documentElement.scrollWidth,viewport:innerWidth}))
 return JSON.stringify({result,buttons})
}
