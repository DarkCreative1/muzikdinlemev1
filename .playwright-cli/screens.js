async page => {
 await page.setViewportSize({width:393,height:852})
 await page.goto('http://127.0.0.1:5173/')
 await page.waitForTimeout(1200)
 await page.screenshot({path:'.playwright-cli/home-after.png'})
 await page.getByRole('button',{name:'Tema ve görünüm ayarları'}).click()
 await page.waitForTimeout(200)
 await page.screenshot({path:'.playwright-cli/settings-after.png'})
 return 'captured'
}
