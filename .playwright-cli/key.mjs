import {createServer} from 'vite'
import {createRequire} from 'node:module'
import assert from 'node:assert/strict'
const {chromium} = createRequire(import.meta.url)(process.env.APPDATA+'/npm/node_modules/@playwright/cli/node_modules/playwright')
const browser=await chromium.launch({channel:'chrome',headless:true})
const vite=await createServer({server:{open:false,host:'127.0.0.1',port:5201}})
try {
await vite.listen()
const url=vite.resolvedUrls.local[0]
const page=await browser.newPage({viewport:{width:1366,height:830}, reducedMotion:'reduce'})
page.setDefaultTimeout(5000)
const errors=[]
page.on('pageerror',e=>{console.log(e);errors.push(String(e))})
page.on('console',m=>{if(m.type()==='error')console.log(m.text().slice(0,280))})
const tracks=['Kendime Yalan Söyledim','Deniz Üstü Köpürür','Güneşi Beklerken','Yıldızlar','İstanbul','Kalbim','Bir Derdim Var','İki Yabancı','Şehir','Dans','Bir Gün','Rüya'].map((title,i)=>({title,id:'song-'+i,artist:['Duman','Cem Karaca','mor ve ötesi','Teoman','Melike Şahin','Mabel Matiz','Şebnem Ferah','Tarkan','Yüzyüzeyken Konuşuruz','Sıla','Büyük Ev Ablukada','Ezginin Günlüğü'][i],album:title,duration:100}))
let fail=false, created=0, added=0
await page.route('**/api/**',async route=>{
 const path=new URL(route.request().url()).pathname
 if(path==='/api/trending'&&fail)return route.fulfill({status:503,json:{detail:'offline'}})
 if(path==='/api/playlists/test-playlist')return route.fulfill({json:{id:'test-playlist',name:'Deneme',tracks:tracks.slice(0,4)}})
 if(path==='/api/playlists'){
   const playlist={id:'test-playlist',name:'Deneme'}
   if(route.request().method()==='POST'){created++;return route.fulfill({json:{playlist}})}
   return route.fulfill({json:{playlists:created?[playlist]:[]}})
 }
 if(path.startsWith('/api/playlists/test-playlist/tracks/')){
   added++
   return route.fulfill({json:{success:true}})
 }
 if(path==='/api/auth/me')return route.fulfill({json:{user:{id:'test',display_name:'Deniz'}}})
 if(path==='/api/recommendations')return route.fulfill({json:{tracks}})
 if(path.startsWith('/api/play/'))return route.fulfill({json:{recorded:true}})
 if(path==='/api/history')return route.fulfill({json:{history:tracks.slice(3,9)}})
 const json=path==='/api/trending'?{trending_tracks:tracks}:path.includes('search')?{tracks,results:tracks}:path.includes('resolve')?{url:'/api/stream/'+path.split('/').at(-1)}:{is_downloaded:true}
 if(path.includes('/stream/')){
 const data=Buffer.alloc(800044)
 data.write('RIFF');data.writeUInt32LE(data.length-8,4);data.write('WAVEfmt ',8);data.writeUInt32LE(16,16);data.writeUInt16LE(1,20);data.writeUInt16LE(1,22);data.writeUInt32LE(8000,24);data.writeUInt32LE(8000,28);data.writeUInt16LE(1,32);data.writeUInt16LE(8,34);data.write('data',36);data.writeUInt32LE(data.length-44,40);data.fill(128,44)
 const range=route.request().headers().range
 const start=Number(range?.match(/bytes=(\d+)/)?.[1]||0)
 return route.fulfill({status:range?206:200,headers:{'accept-ranges':'bytes',...(range?{'content-range':'bytes '+start+'-'+(data.length-1)+'/'+data.length}:{})},contentType:'audio/wav',body:data.subarray(start)})
 }
 return route.fulfill({json})
})
const snap=async name=>{await page.evaluate(()=>document.fonts.ready);await page.waitForTimeout(230);await page.screenshot({path:'.playwright-cli/wb12-'+name+'.png'})}
await page.addInitScript(()=>{
  const Native=window.Audio
  window.Audio=class extends Native{constructor(...args){super(...args); window.testAudio=this}}
})
try {
await page.goto(url)
await page.evaluate(()=>{localStorage.setItem('wavebox-auth-token','local-fixture');localStorage.setItem('wavebox_theme','claymorphism')})
await page.reload()
await page.locator('#home-personal .media-card__play').nth(1).waitFor()
await page.keyboard.press('Control+k')
const input=page.locator('.catalog-search input')
assert.equal(await input.evaluate(el=>document.activeElement===el),true)
await input.fill('deneme')
await input.press('Enter')
await page.locator('.track-row__title').first().click()
await page.locator('.player-bar__toggle[aria-label="Duraklat"]').waitFor()
await page.locator('.search-page h1').first().click()
await page.keyboard.press('Space')
await page.locator('.player-bar__toggle[aria-label="Çal"]').waitFor()
await page.keyboard.press('Shift+ArrowRight')
await page.locator('.player-bar__title').filter({hasText:tracks[2].title}).waitFor()
await page.keyboard.press('Control+k')
await page.keyboard.type('yeni arama')
assert.equal(await input.inputValue(),'yeni arama')
assert.equal(await page.locator('.player-bar__title').textContent(),tracks[2].title)
await page.keyboard.press('Escape')
for(const width of [1024,1100,1180,1200,1280,1366,1440]){
await page.setViewportSize({width,height:840})
await page.waitForTimeout(180)
const size=await page.locator('.player-bar__volume .range-slider').boundingBox()
console.log(width,'Volume width',size?.width)
if(width===1024)await snap('keytest')
}
await page.evaluate(()=>window.testAudio.currentTime=22)
await page.reload()
await page.locator('.sidebar a[href="/"]').first().click()
await page.locator('.resume-listening').waitFor()
await page.setViewportSize({width:375,height:812})
await snap('saved')
await page.locator('.resume-listening [aria-label="Kaldığım yeri unut"]').click()
await page.reload()
await page.locator('#home-personal .media-card__play').nth(1).waitFor()
assert.equal(await page.locator('.resume-listening').count(),0)
await page.locator('#home-recent .media-card').first().scrollIntoViewIfNeeded()
await snap('recent')
await page.goto(url+'playlist/test-playlist')
for(const remove of [false,true]){
  await page.locator('.track-row .track-options').first().click()
  await page.getByRole('menuitem',{name:'Listeden çıkar'}).click()
  const confirm=page.getByRole('alertdialog')
  await confirm.waitFor()
  await confirm.getByRole('button',{name:remove?'Listeden çıkar':'Vazgeç'}).click()
  await confirm.waitFor({state:'hidden'})
  await page.waitForTimeout(160)
  assert.equal(added,remove?1:0)
  assert.equal(await page.locator('.track-row').count(),remove?3:4)
}
console.log('Passed cancel & remove')
await page.goto(url+'search?q=trend')
await page.locator('.search-best-result__play .track-options').click()
await page.getByText('Sıraya ekle',{exact:true}).click()
await page.locator('.mobile-mini-player__open').waitFor()
await snap('search375')
await page.locator('.track-row .track-options').first().click()
await snap('t_menu')
await page.getByText('Sıranın sonuna ekle',{exact:true}).click()
await page.locator('.mobile-mini-player__open').click()
await page.locator('.mobile-upcoming > button').first().click()
await page.locator('.queue-item strong').waitFor()
assert.equal(await page.locator('.queue-item strong').textContent(),tracks[1].title)
assert.deepEqual(errors,[])
console.log('Passed shortcut checks, signed-in session, dismiss bookmark, enqueue and append on mobile')
} catch(e){ await snap('kissue'); throw e }
} finally{await browser.close();await vite.close()}