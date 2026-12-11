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
 return route.fulfill({contentType:'audio/wav',body:data})
 }
 return route.fulfill({json})
})
const snap=async name=>{await page.evaluate(()=>document.fonts.ready);await page.waitForTimeout(230);await page.screenshot({path:'.playwright-cli/wb12-'+name+'.png'})}
await page.goto(url)
await page.locator('#home-trending .media-card').first().waitFor()
await snap('home')
await page.setViewportSize({width:390,height:844})
await snap('mobile')
const checkPlaying=async (n, selector='.mobile-mini-player__title')=>{
  await page.locator(selector).getByText(tracks[n].title,{exact:true}).or(page.locator(selector).filter({hasText:tracks[n].title})).first().waitFor()
}
await page.locator('#home-trending .media-card__play').nth(1).click()
await checkPlaying(1)
await page.locator('.mobile-mini-player [aria-label="Sonraki parça"]').click()
await checkPlaying(2)
await snap('playing')
await page.setViewportSize({width:1366,height:850})
await checkPlaying(2,'.player-bar__title')
await page.locator('.player-bar__toggle[aria-label="Duraklat"]').waitFor()
await snap('player')
for(const width of [1024,1100,1280,1366,1536,1920]){
  await page.setViewportSize({width,height:800})
  await page.waitForTimeout(140)
  const stats=await page.evaluate(()=>{
    const box=s=>document.querySelector(s).getBoundingClientRect()
    return [box('.topbar .catalog-search').width,box('.topbar__actions').left-box('.topbar .catalog-search').right,box('.topbar__actions .account-chip').right-box('.topbar').right]
  })
  console.log('topbar',width,stats)
  if(width===1024)await snap('1024')
  assert.ok(stats[0]>110&&stats[1]>=0&&stats[2]<=0)
}
await page.setViewportSize({width:1366,height:850})
await page.locator('.player-bar__toggle').click()
await page.locator('.player-bar__toggle[aria-label="Çal"]').waitFor()
await page.goto(url+'search?q=trend')
await page.locator('button.track-row__play').nth(4).click()
await checkPlaying(5,'.player-bar__title')
await page.locator('.player-bar [aria-label="Sonraki parça"]').click()
await checkPlaying(6,'.player-bar__title')
await snap('search')
assert.ok((await page.locator('.track-row__title').first().boundingBox()).width>105)
await page.locator('.track-row__favorite').first().click()
await page.getByRole('alertdialog').waitFor()
await page.getByText('Şimdi değil').click()
await page.goto(url+'library?tab=favorites')
await page.getByText('Kitaplığını görmek için giriş yap').waitFor()
await page.locator('.state-view button').click()
await page.waitForURL('**/auth')
await page.evaluate(()=>localStorage.setItem('wavebox_theme','claymorphism'))
await page.goto(url)
await page.locator('#home-trending .media-card').first().waitFor()
await snap('light')
await page.setViewportSize({width:320,height:680})
await snap('small')
await page.setViewportSize({width:390,height:844})
fail=true
await page.reload()
await page.getByText('Tekrar Dene').first().waitFor()
await snap('error')
fail=false
await page.getByText('Tekrar Dene').first().click()
await page.locator('#home-trending .media-card').first().waitFor()
await page.evaluate(()=>localStorage.setItem('wavebox-auth-token','local-fixture'))
await page.reload()
await page.locator('#home-personal .media-card__play').nth(1).click()
await checkPlaying(1)
await page.setViewportSize({width:1366,height:900})
await checkPlaying(1,'.player-bar__title')
await snap('profile')
await page.locator('.player-bar [aria-label="Çalma listesine ekle"]').click()
await page.locator('#new-playlist-name').fill('Deneme')
await page.getByText('Oluştur ve ekle',{exact:true}).click()
await page.locator('#new-playlist-name').waitFor({state:'hidden'})
assert.equal(created,1)
assert.equal(added,1)
console.log('Passed playlist creation & add track')
await page.locator('.player-bar [aria-label="Sonraki parça"]').click()
await checkPlaying(2,'.player-bar__title')
await page.setViewportSize({width:390,height:844})
await page.locator('.mobile-mini-player__open').click()
await page.locator('.mobile-now-playing__toggle').waitFor()
await snap('fullscreen')
assert.deepEqual(errors,[])
console.log('Passed desktop & mobile playback, next, pause, search queue, theme, retry')
}finally{await browser.close();await vite.close()}
