async page => {
 page.setDefaultTimeout(5000)
 await page.setViewportSize({width:393,height:852})
 await page.goto('http://127.0.0.1:5173/track/1adec72070f9d0babc271d43')
 await page.waitForFunction(()=>!!document.querySelector('h1'))
 await page.locator('button[aria-label$=" çal"]').first().click()
 await page.waitForTimeout(300)
 const hasMini=await page.locator('.mobile-mini-player').count()
 if(hasMini){await page.locator('.mobile-mini-player').click();await page.waitForTimeout(200);await page.screenshot({path:'.playwright-cli/audit-player-modal.png'});}
 return JSON.stringify({hasMini,modal:await page.getByRole('dialog').count(),viewport:await page.evaluate(()=>({w:innerWidth,h:innerHeight,doc:document.documentElement.scrollWidth})),html:await page.locator('body').innerText()})
}
