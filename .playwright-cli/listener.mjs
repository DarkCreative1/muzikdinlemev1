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
const cards=page.locator('#home-trending .media-card')
await cards.first().hover()
await cards.first().locator('.media-card__play').click()
await page.waitForFunction(()=>window.testAudio?.currentTime>0)
await cards.nth(3).hover()
await cards.nth(3).locator('.track-options').click()
await snap('menu')
await page.getByText('Sıradaki yap',{exact:true}).click()
await page.locator('.player-bar [aria-label="Çalma sırasını aç"]').click()
const upcoming=page.locator('.queue-item strong')
await upcoming.first().waitFor()
assert.equal(await upcoming.first().textContent(),tracks[3].title)
assert.equal(await upcoming.count(),11)
await snap('queue')
const handle=page.locator('.queue-item__grip').first()
await handle.focus()
await page.keyboard.press('Space')
await page.waitForTimeout(180)
await page.keyboard.press('ArrowDown')
await page.waitForTimeout(200)
await page.keyboard.press('Space')
await page.waitForTimeout(230)
assert.equal(await upcoming.nth(1).textContent(),tracks[3].title)
assert.ok(await page.locator('.queue-item__grip').nth(1).evaluate(el=>document.activeElement===el))
console.log('keyboard reordered with focus')
await page.locator('.queue-item__grip').nth(1).focus()
await page.keyboard.press('Space')
await page.waitForTimeout(150)
await page.keyboard.press('ArrowUp')
await page.waitForTimeout(190)
await page.keyboard.press('Space')
await page.waitForTimeout(200)
assert.equal(await upcoming.first().textContent(),tracks[3].title)
await page.locator('.player-bar .sleep-trigger').click()
await snap('sleep')
await page.getByText('15 dk',{exact:true}).click()
await page.locator('.player-bar .sleep-trigger.is-active').waitFor()
await page.locator('.player-bar .sleep-trigger').click()
await page.getByText('Zamanlayıcıyı kapat').click()
console.log(await page.evaluate(()=>[window.testAudio.currentTime,window.testAudio.duration,window.testAudio.seekable.end(0)]))
await page.evaluate(()=>window.testAudio.currentTime=32)
await page.waitForFunction(()=>window.testAudio.currentTime>=32)
await page.reload()
await page.locator('.resume-listening').waitFor()
await snap('resume')
assert.ok(await page.evaluate(()=>window.testAudio.paused))
await page.getByText('Devam et',{exact:true}).click()
await page.waitForFunction(()=>window.testAudio.currentTime>=32&&!window.testAudio.paused)
console.log('Resumed at',await page.evaluate(()=>window.testAudio.currentTime))
await page.setViewportSize({width:390,height:844})
await page.locator('.mobile-mini-player__open').click()
await page.locator('.mobile-now-playing__toggle').waitFor()
await snap('now')
await page.locator('.mobile-upcoming .sleep-trigger').click()
await snap('moon')
await page.getByText('Bu parçanın sonunda',{exact:true}).click()
await page.setViewportSize({width:320,height:568})
await snap('small')
await page.setViewportSize({width:390,height:844})
await page.locator('.mobile-upcoming > button').first().click()
await upcoming.first().waitFor()
assert.equal(await upcoming.first().textContent(),tracks[3].title)
await snap('mq')
await page.getByText('Temizle',{exact:true}).click()
await snap('confirm')
await page.getByText('Sırayı temizle',{exact:true}).click()
await page.locator('.queue-list__empty').waitFor()
assert.ok(await page.evaluate(()=>!window.testAudio.paused))
await page.evaluate(()=>{window.testAudio.currentTime=99.6})
await page.waitForFunction(()=>window.testAudio.ended)
await page.locator('.mobile-now-playing .queue-current[aria-label="Seçili parçayı çal"]').waitFor()
assert.equal(await page.locator('.queue-current strong').textContent(), tracks[0].title)
assert.deepEqual(errors,[])
console.log('Queue, session, mobile timer, confirm and end OK')
} catch (e){await snap('issue');throw e}
}finally{await browser.close();await vite.close()}
