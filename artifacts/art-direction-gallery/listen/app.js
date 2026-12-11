import { tracks } from './catalog.js'

const icons = {
  wave:'<path d="M3 13v-2m4 5V8m5 12V4m5 12V8m4 5v-2"/>',
  home:'<path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z"/>',
  search:'<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',
  library:'<path d="M4 4v16M9 4v16m5-15 6 14"/>',
  heart:'<path d="M20.8 5.8a5 5 0 0 0-7.1 0L12 7.5l-1.7-1.7a5 5 0 0 0-7.1 7.1L12 21l8.8-8.1a5 5 0 0 0 0-7.1z"/>',
  clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  note:'<path d="M9 18V5l11-2v13M9 9l11-2"/><ellipse cx="6" cy="18" rx="3" ry="2"/><ellipse cx="17" cy="16" rx="3" ry="2"/>',
  play:'<path fill="currentColor" stroke="none" d="M8 4.7v14.6L20 12z"/>',
  pause:'<path fill="currentColor" stroke="none" d="M7 5h4v14H7zm6 0h4v14h-4z"/>',
  prev:'<path fill="currentColor" stroke="none" d="M6 5h2v14H6zm12 0L8 12l10 7z"/>',
  next:'<path fill="currentColor" stroke="none" d="M16 5h2v14h-2zM6 5l10 7-10 7z"/>',
  queue:'<path d="M3 6h18M3 12h18M3 18h10"/><path fill="currentColor" stroke="none" d="m17 15 5 3-5 3z"/>',
  volume:'<path d="M3 9h4l5-4v14l-5-4H3zm13 0a4 4 0 0 1 0 6m3-9a8 8 0 0 1 0 12"/>',
  palette:'<circle cx="12" cy="12" r="8"/><path d="M12 4v16m-8-8h16"/>',
  more:'<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  download:'<path d="M12 3v13m-5-5 5 5 5-5M4 16v5h16v-5"/>',
}
const icon = name => '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">'+icons[name]+'</svg>'
const themes = {neo:'Neo-Brutalism',clay:'Digital Clay',obsidian:'Obsidian Studio',kinetic:'Kinetic Typography'}
const params = new URLSearchParams(location.search)
const param = params.get('theme')
const live = params.get('live') === '1'
const theme = Object.hasOwn(themes,param) ? param : 'obsidian'
document.documentElement.dataset.theme = theme
document.title = 'Wavebox · '+themes[theme]
let order = live ? [] : ['sem','bangir','doldum','kral','heyecan','yk','ah']
const saved = new Set(live ? [] : ['ah','sem','doldum'])
const recent = live ? [] : ['ah','sem','doldum','kral','yk']
let current = live ? null : 'ah'
let playing = false
let catalogStatus = 'Katalog yükleniyor…'
const escapeHtml = value => String(value).replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]))
const img = key => tracks[key].art ? '<img src="'+escapeHtml(tracks[key].art)+'" alt="" decoding="async" width="160" height="160">' : '<span class="art-placeholder" aria-hidden="true">'+icon('note')+'</span>'
function registerTracks(items){
  return items.filter(item=>item.id && item.title).map(item=>{
    const key='live-'+encodeURIComponent(item.id)
    tracks[key]={
      title:escapeHtml(item.display_title || item.title),
      artist:escapeHtml(item.artist || ''),
      art:/^https?:\/\//i.test(item.cover_url || '') ? item.cover_url : '',
      duration:Number(item.duration) || 0,
    }
    return key
  })
}
const button = (glyph,label,action, extra='') => '<button type="button" class="icon '+extra+'" data-action="'+action+'" aria-label="'+label+'" title="'+label+'">'+icon(glyph)+'</button>'
const nav = (glyph,label,action) => '<button class="nav-item" data-action="'+action+'">'+icon(glyph)+'<span>'+label+'</span></button>'
const shortcut = (glyph,label,action) => '<button class="shortcut" data-action="'+action+'"><span class="shortcut-icon">'+icon(glyph)+'</span><strong>'+label+'</strong></button>'
const card = key => '<button class="cover-card" data-action="play:'+key+'"><span class="cover">'+img(key)+'<span class="cover-play">'+icon('play')+'</span></span><strong>'+tracks[key].title+'</strong><small>'+tracks[key].artist+'</small></button>'
const row = (key,index) => '<div class="track-row"><span class="rank">'+String(index+1).padStart(2,'0')+'</span><button class="track-info" data-action="play:'+key+'">'+img(key)+'<span><strong>'+tracks[key].title+'</strong><small>'+tracks[key].artist+'</small></span></button>'+button('play',tracks[key].title+' çal','play:'+key,'row-play')+'</div>'
const navItems = nav('home','Ana Sayfa','home')+nav('search','Ara','search')+nav('library','Kitaplığın','library')
const app = document.querySelector('#app')
app.innerHTML = `
<header class="top">
  <button class="brand" data-action="home">${icon('wave')}<span>Wavebox</span></button>
  <form class="search" role="search">${icon('search')}<input type="search" aria-label="Katalogda ara" placeholder="Şarkı veya sanatçı ara" enterkeyhint="search"></form>
  <label class="themes">${icon('palette')}<select aria-label="Tema">${Object.entries(themes).map(([id,name])=>'<option value="'+id+'"'+(id===theme?' selected':'')+'>'+name+'</option>').join('')}</select></label>
</header>
<div class="body">
  <aside class="sidebar">
    <nav aria-label="Ana menü">${nav('home','Ana Sayfa','home')}${nav('library','Kitaplığın','library')}</nav>
    <section class="collection"><h2>Kitaplığından</h2>
      ${shortcut('heart','Beğenilen Şarkılar','library')}
      ${shortcut('clock','Son Dinlenenler','recent')}
      ${shortcut('download','İndirilenler','downloads')}
    </section>
    <button class="import" data-action="import">${icon('download')} Spotify’dan aktar</button>
  </aside>
  <main id="main" tabindex="-1"></main>
</div>
<footer class="controls">
  <div class="now"></div>
  <div class="transport">
    <div class="transport-buttons">${button('prev','Önceki parça','prev','previous')}${button('play','Çal','toggle','toggle')}${button('next','Sonraki parça','next','next')}</div>
    <div class="progress"><span>0:48</span><input aria-label="Parça konumu" type="range" value="25" style="--value:25%"><span>3:12</span></div>
  </div>
  <div class="utilities">${button('queue','Çalma sırası','queue')}${icon('volume')}<input aria-label="Ses düzeyi" type="range" value="72" style="--value:72%"></div>
</footer>
<nav class="mobile" aria-label="Ana menü">${navItems}</nav>
<dialog aria-labelledby="dialog-title"><h2 id="dialog-title"></h2><div class="dialog-content"></div><form method="dialog"><button>Kapat</button></form></dialog>`

const main = document.querySelector('main')
const search = document.querySelector('.search input')
const dialog = document.querySelector('dialog')
const searchKey = value => value.toLocaleLowerCase('tr').normalize('NFD').replace(/\p{M}/gu,'').replace(/ı/g,'i')
let currentView = 'home'
const grid = keys => '<div class="shelf">'+keys.map(card).join('')+'</div>'
const list = keys => '<div class="track-list">'+keys.map(row).join('')+'</div>'
const heading = (title,action) => '<div class="section-head"><h2>'+title+'</h2><button class="text-button" data-action="'+action+'" aria-label="'+title+' — tümünü gör">Tümünü gör</button></div>'
const home = () => `
<h1>Ana Sayfa</h1>
<div class="home-links">${nav('heart','Beğenilen Şarkılar','library')}</div>
${recent.length ? '<section class="recent-section">'+heading('Son dinlenenler','recent')+grid(recent.slice(0,5))+'</section>' : order.length ? '<section class="recent-section">'+heading('Keşfet','trends')+grid(order.slice(6,11).length ? order.slice(6,11) : order.slice(0,5))+'</section>' : ''}
<section>${order.length?heading('Türkiye’de trend','trends')+list(order.slice(0,6)):'<p class="empty" role="status">'+catalogStatus+'</p>'}</section>`

function render(view='home'){
  currentView = view
  const activeTab = { recent:'home', trends:'home', downloads:'library' }[view] ?? view
  document.querySelectorAll('.nav-item').forEach(item=>{
    if(item.dataset.action===activeTab) item.setAttribute('aria-current','page')
    else item.removeAttribute('aria-current')
  })
  if(view==='home'){ main.innerHTML=home(); return }
  const pages = {
    library:['Kitaplığın','<section><h2>Beğenilen Şarkılar</h2>'+(saved.size?grid([...saved]):'<p class="empty">Henüz beğendiğin şarkı yok. Bir şarkı seçip oynatıcıdaki kalbe dokun.</p>')+'</section><div class="library-tools">'+nav('download','İndirilenler','downloads')+nav('download','Spotify’dan aktar','import')+'</div>'],
    recent:['Son dinlenenler',list(recent)],
    trends:['Türkiye’de trend',list(order)],
    downloads:['İndirilenler','<p>Önizlemede indirilmiş parça yok.</p>'],
  }
  if(view==='search'){
    const q=searchKey(search.value.trim())
    const keys=order.filter(key=>searchKey(tracks[key].title+' '+tracks[key].artist).includes(q))
    const results = q ? (keys.length?list(keys):'<p class="empty">Sonuç bulunamadı. Başka bir şarkı veya sanatçı adı dene.</p>') : '<p class="empty">Şarkı veya sanatçı adı yaz.</p>'
    if(!main.querySelector('#search-results')) main.innerHTML='<h1>Ara</h1><div id="search-results"></div><span class="sr-only" role="status" id="search-status"></span>'
    main.querySelector('#search-results').innerHTML=live && q ? '<p class="empty">Aranıyor…</p>' : results
    main.querySelector('#search-status').textContent=q && !live ? keys.length+' sonuç':''
    if(live) scheduleSearch(search.value.trim())
    main.scrollTop=0
  } else {
    const [title,content]=pages[view]
    main.innerHTML='<h1>'+title+'</h1>'+content
  }
}
function updatePlayer(){
  const track=tracks[current]
  const now=document.querySelector('.now')
  document.querySelectorAll('.transport-buttons button').forEach(button=>{button.disabled=!order.length && !current})
  if(!track){now.innerHTML='<span>Çalan parça yok</span>';return}
  now.innerHTML=img(current)+'<span><strong>'+track.title+'</strong><small>'+track.artist+'</small></span>'+button('heart','Beğenilen Şarkılar’a ekle','save')
  now.querySelector('[data-action=save]').setAttribute('aria-pressed',String(saved.has(current)))
  const toggle=document.querySelector('.toggle')
  toggle.innerHTML=icon(playing?'pause':'play')
  toggle.setAttribute('aria-label',playing?'Duraklat':'Çal')
  toggle.title=playing?'Duraklat':'Çal'
}
function openDialog(title,content){
  dialog.querySelector('h2').textContent=title
  dialog.querySelector('.dialog-content').innerHTML=content
  dialog.showModal()
}
document.querySelector('select').addEventListener('change',event=>{
  const nextTheme=event.target.value
  const url=new URL(location.href)
  url.searchParams.set('theme',nextTheme)
  history.replaceState(null,'',url)
  document.documentElement.dataset.theme=nextTheme
  document.title='Wavebox · '+themes[nextTheme]
})
const progress=document.querySelector('.progress input')
const timeLabel = seconds => Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0')
function updateProgress(){
  const duration=live ? tracks[current]?.duration || 0 : 192
  const seconds=Math.round(Number(progress.value)*duration/100)
  progress.previousElementSibling.textContent=timeLabel(seconds)
  progress.nextElementSibling.textContent=timeLabel(Math.round(duration))
  document.querySelector('.controls').style.setProperty('--progress-ratio',Number(progress.value)/100)
}
function selectTrack(key){
  if(current!==key){
    current=key
    progress.value=0
    updateProgress()
  }
  updatePlayer()
}
search.addEventListener('input',()=>render('search'))
document.querySelector('.search').addEventListener('submit',event=>{event.preventDefault();render('search')})
document.addEventListener('input',event=>{
  if(event.target===progress) updateProgress()
})
document.addEventListener('click',event=>{
  const target=event.target.closest('[data-action]')
  if(!target) return
  const [action,key]=target.dataset.action.split(':')
  if(action==='play'){
    if(live){const previous=recent.indexOf(key);if(previous!==-1) recent.splice(previous,1);recent.unshift(key)}
    playing=true;selectTrack(key);return
  }
  if(action==='toggle'){playing=!playing;updatePlayer();return}
  if(action==='save'){
    if(saved.has(current)) saved.delete(current); else saved.add(current)
    updatePlayer()
    if(currentView==='library') render('library')
    document.querySelector('.now [data-action=save]').focus()
    return
  }
  if(action==='next'||action==='prev'){
    if(!order.length) return
    const index=order.indexOf(current)
    selectTrack(order[index<0 ? (action==='next'?0:order.length-1) : (index+(action==='next'?1:-1)+order.length)%order.length])
    return
  }
  if(action==='queue'){openDialog('Çalma sırası',list(order.filter(item=>item!==current).slice(0,4)));return}
  if(action==='import'){openDialog('Spotify’dan aktar','<p>Spotify bağlantısı ve içe aktarma canlı uygulamada kullanılabilir.</p>');return}
  if(action==='search'){render('search');main.scrollTop=0;search.focus({preventScroll:true});return}
  search.value=''
  render(action)
  main.scrollTop=0
  main.focus({preventScroll:true})
})
let searchTimer
let searchRequest
function scheduleSearch(query){
  clearTimeout(searchTimer)
  searchRequest?.abort()
  if(!query) return
  searchTimer=setTimeout(async()=>{
    const request=new AbortController()
    searchRequest=request
    const isCurrent=()=>!request.signal.aborted && currentView==='search' && search.value.trim()===query
    try {
      const response=await fetch('/api/search?'+new URLSearchParams({q:query,limit:'12',quick:'1'}),{signal:request.signal})
      if(!response.ok) throw new Error('Search response failed')
      const data=await response.json()
      if(!isCurrent()) return
      const keys=registerTracks(data.results || [])
      main.querySelector('#search-results').innerHTML=keys.length ? list(keys) : '<p class="empty">Sonuç bulunamadı. Başka bir şarkı veya sanatçı adı dene.</p>'
      main.querySelector('#search-status').textContent=keys.length+' sonuç'
    } catch {
      if(isCurrent()) main.querySelector('#search-results').innerHTML='<p class="empty">Arama tamamlanamadı. Tekrar dene.</p>'
    }
  },250)
}

async function loadCatalog(){
  try {
    const response=await fetch('/api/trending?limit=12')
    if(!response.ok) throw new Error('Catalog response failed')
    const data=await response.json()
    order=registerTracks(data.trending_tracks || [])
    catalogStatus='Katalogda gösterilecek trend parça yok.'
    if(!current && order.length) selectTrack(order[0])
  } catch {
    catalogStatus='Katalog yüklenemedi. Yeniden yüklemeyi dene.'
  }
  if(currentView==='home' || currentView==='trends') render(currentView)
}
render()
updatePlayer()
updateProgress()
if(live) loadCatalog()


