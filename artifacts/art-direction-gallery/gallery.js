const tracks = {
  ah: {
    title: 'Ah Canım Vah Canım',
    artist: 'Ahmet',
    art: 'https://i.scdn.co/image/ab67616d0000b27309f83f40d539d47cc2f2331d',
  },
  sem: {
    title: 'Ritim 34',
    artist: 'Semicenk',
    art: 'https://i1.sndcdn.com/artworks-JqtpMqUj4UuFZXcz-WImIFA-large.jpg',
  },
  yk: {
    title: 'Yakışıklı Güvenlik',
    artist: 'Ah Sana Vah Sana',
    art: 'https://i.ytimg.com/vi/W8thl5ZcjaU/mqdefault.jpg',
  },
  doldum: {
    title: 'Doldum',
    artist: 'Ahiyan',
    art: 'https://i.ytimg.com/vi/Z9TJrlpYEPU/mqdefault.jpg',
  },
  bangir: {
    title: 'Bangır Bangır',
    artist: 'Gülşen',
    art: 'https://i.ytimg.com/vi/icZ-OlVSvb4/mqdefault.jpg',
  },
  heyecan: {
    title: 'Heyecan',
    artist: 'Tefo & Seko Ft. Serdar Ortaç',
    art: 'https://i.ytimg.com/vi/GR6r-jIryH0/mqdefault.jpg',
  },
  kral: {
    title: 'Kralın Kızı',
    artist: 'Ahiyan',
    art: 'https://i1.sndcdn.com/artworks-u3eERPEDM58h-0-large.jpg',
  },
}

const themes = [
  {
    id: 'neo',
    name: 'Neo-Brutalism',
    short: 'Printed matter, hard rhythm',
    intro: 'Keep the print-room conviction; decide whether the homepage should act as poster, chart, or listening record.',
    directionIds: ['neo-scene', 'neo-chart', 'neo-ledger'],
  },
  {
    id: 'clay',
    name: 'Digital Clay',
    short: 'Warmth with material restraint',
    intro: 'Move beyond rounded cards. Let the page feel like a place to listen, a still life, or one continuous shelf.',
    directionIds: ['clay-bowl', 'clay-still', 'clay-flow'],
  },
  {
    id: 'obsidian',
    name: 'Obsidian Studio',
    short: 'A listening room, archive, or instrument',
    intro: 'The dark room can focus on a single record, the listener’s crate, or a precise sound index.',
    directionIds: ['obsidian-booth', 'obsidian-crate', 'obsidian-index'],
  },
  {
    id: 'kinetic',
    name: 'Kinetic Typography',
    short: 'Type as image and rhythm',
    intro: 'Use scale, sequence, or motion as the core composition; keep the acid signal earned by playback.',
    directionIds: ['kinetic-poster', 'kinetic-score', 'kinetic-marquee'],
  },
]

const directions = [
  {
    id: 'neo-scene', theme: 'neo', layout: 'neo-poster', title: 'The Scene Sheet', number: '01',
    thesis: 'One record earns the whole page. A featured listen reads like a single-sheet music poster.',
    risk: 'Needs a graceful fallback when no recent track is available.',
  },
  {
    id: 'neo-chart', theme: 'neo', layout: 'neo-chart', title: 'The Local Chart', number: '02',
    thesis: 'Home is a tally of what is moving. Ranking numbers carry the visual hierarchy.',
    risk: 'The chart only works if the catalog order is meaningful.',
  },
  {
    id: 'neo-ledger', theme: 'neo', layout: 'neo-ledger', title: 'The Listening Ledger', number: '03',
    thesis: 'Recent listening becomes a printed record you can continue from.',
    risk: 'Needs an equally authored first-listen state.',
  },
  {
    id: 'clay-bowl', theme: 'clay', layout: 'clay-bowl', title: 'The Listening Bowl', number: '01',
    thesis: 'One recent track has a place to settle: a broad, shallow listening surface with one tactile action.',
    risk: 'Too much relief would make the controls feel like toys.',
  },
  {
    id: 'clay-still', theme: 'clay', layout: 'clay-still', title: 'The Record Still Life', number: '02',
    thesis: 'A cover is treated like an object placed on a quiet studio table; copy and supporting listens stay spare.',
    risk: 'The still life must stay connected to live catalog content, not become a static campaign.',
  },
  {
    id: 'clay-flow', theme: 'clay', layout: 'clay-continuum', title: 'The Warm Listening Shelf', number: '03',
    thesis: 'Recent, popular, and curated listening form one low, continuous shelf rather than isolated cards.',
    risk: 'Too many levels would turn the surface into a row of disguised tiles.',
  },
  {
    id: 'obsidian-booth', theme: 'obsidian', layout: 'obsidian-booth', title: 'The Listening Booth', number: '01',
    thesis: 'One recommendation sits like a record on the studio desk; the rest of the room stays quiet.',
    risk: 'An arbitrary feature would make the calm composition feel empty.',
  },
  {
    id: 'obsidian-crate', theme: 'obsidian', layout: 'obsidian-crate', title: 'The Personal Crate', number: '02',
    thesis: 'The listener’s own history is the home page’s main material; art becomes a sleeve, not a tile.',
    risk: 'A new listener needs a clear trend fallback.',
  },
  {
    id: 'obsidian-index', theme: 'obsidian', layout: 'obsidian-index', title: 'The Signal Index', number: '03',
    thesis: 'A quiet three-zone instrument: resume, ranked discovery, and artists in one aligned field.',
    risk: 'The side index must collapse cleanly before tablet widths.',
  },
  {
    id: 'kinetic-poster', theme: 'kinetic', layout: 'kinetic-poster', title: 'The Signal Poster', number: '01',
    thesis: 'One featured listen becomes a poster. Turkish track text is the image, and the cover acts as a counterweight.',
    risk: 'Long titles need careful responsive line breaks.',
  },
  {
    id: 'kinetic-score', theme: 'kinetic', layout: 'kinetic-score', title: 'The Typographic Score', number: '02',
    thesis: 'A ranked list reads like a score: numbers set the beat and track names carry the melody.',
    risk: 'The largest row must not make every title compete for attention.',
  },
  {
    id: 'kinetic-marquee', theme: 'kinetic', layout: 'kinetic-marquee', title: 'The Listening Marquee', number: '03',
    thesis: 'Real track names move through the page as the discovery interface, with a still listening list below.',
    risk: 'Motion must stay slow, pausable, and legible; reduced-motion shows a static line.',
  },
]

const escapeHTML = (value) => String(value).replace(/[&<>"']/g, (character) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[character])

const cover = (key, className = '') => {
  const track = tracks[key]
  return `<div class="cover-frame ${className}"><img class="mock-cover" src="${track.art}" alt="${escapeHTML(track.title)} cover art" loading="lazy"></div>`
}

const play = (label = 'Çal') => `<span class="mock-play"><span class="mock-play__dot">▶</span>${label}</span>`
const player = (key = 'ah') => {
  const track = tracks[key]
  return `<div class="mock-player"><div class="mock-player__track"><div class="mock-player__art">${cover(key)}</div><div class="mock-player__name"><strong>${escapeHTML(track.title)}</strong><small>${escapeHTML(track.artist)}</small></div></div><div class="mock-player__controls">‹ Ⅱ ›</div><div class="mock-player__progress" aria-hidden="true"></div></div>`
}

const row = (key, rank, stamp = '') => {
  const track = tracks[key]
  return `<div class="neo-chart__row"><span class="neo-chart__rank">${rank}</span><div class="neo-chart__cover">${cover(key)}</div><span class="neo-chart__name">${escapeHTML(track.title)}<small class="neo-chart__artist">${escapeHTML(track.artist)}</small></span><span class="mock-meta">${stamp}</span></div>`
}

const renderLayout = (layout) => {
  switch (layout) {
    case 'neo-poster': return `
      <main class="mock-main neo-poster">
        <section class="neo-poster__copy"><span class="mock-label">WAVEBOX · BUGÜN</span><h1 class="mock-title">Son<br>sesini<br>seç.</h1><p class="mock-subtitle">Kaldığın yerden, yeni bir yere.</p>${play()}</section>
        <section class="neo-poster__feature">${cover('ah')}<div class="neo-poster__caption"><span class="mock-meta">ŞİMDİYE DÖN</span><strong>Ah Canım Vah Canım</strong><span class="mock-subtitle">Ahmet</span></div></section>
        <div class="neo-poster__list"><div><b>01</b> Doldum</div><div><b>02</b> Bangır Bangır</div><div><b>03</b> Ritim 34</div><div><b>04</b> Heyecan</div></div>
      </main>`
    case 'neo-chart': return `
      <main class="mock-main neo-chart"><section><header class="neo-chart__head"><div><span class="mock-label">26 KASIM · TÜRKİYE</span><h1 class="mock-title">Şu an çalanlar</h1></div><span class="mock-meta">TÜMÜ ↗</span></header><div class="neo-chart__rows">${row('bangir','01','↗ 12')}${row('sem','02','↗ 04')}${row('yk','03','—')}${row('doldum','04','↗ 08')}${row('heyecan','05','↘ 02')}</div></section><aside class="neo-chart__aside">${cover('bangir')}<span class="mock-meta">NO. 01 · GÜLŞEN</span><h2 class="mock-title">Bangır<br>Bangır</h2>${play('SIRADAKİ')}</aside></main>`
    case 'neo-ledger': return `
      <main class="mock-main neo-ledger"><aside class="neo-ledger__intro"><span class="mock-label">KİŞİSEL ARŞİV</span><h1 class="mock-title">Kaldığın<br>yerden.</h1><p class="mock-subtitle">Son dinlediklerin burada duruyor.</p><span class="neo-ledger__date">26 / 11 / 26</span></aside><section class="neo-ledger__rows">${['ah','sem','yk','doldum','kral'].map((key,index)=>{const t=tracks[key];return `<div class="neo-ledger__row"><span class="neo-ledger__time">${['21:14','20:52','19:30','18:06','16:42'][index]}</span><div class="neo-ledger__cover">${cover(key)}</div><span class="neo-ledger__name">${escapeHTML(t.title)}<small class="neo-chart__artist">${escapeHTML(t.artist)}</small></span><span class="mock-meta">▶</span></div>`}).join('')}</section></main>`
    case 'clay-bowl': return `
      <main class="mock-main clay-bowl"><header class="clay-bowl__intro"><div><span class="mock-label">KALDIĞIN YER</span><h1 class="mock-title">Dinlemeye devam et</h1></div><span class="mock-meta">SON 7 GÜN</span></header><section class="clay-bowl__dish"><div class="clay-bowl__art">${cover('ah')}</div><div><span class="mock-label">SON DİNLEDİĞİN</span><h2 class="mock-title">Ah Canım<br>Vah Canım</h2><p class="mock-subtitle">Ahmet · Türkçe Pop</p>${play('YENİDEN DİNLE')}</div></section><div class="clay-bowl__other"><span>Ardından</span>${cover('doldum','')}<strong>Doldum</strong><span>·</span><strong>Bangır Bangır</strong></div></main>`
    case 'clay-stilllife': return `
      <main class="mock-main clay-stilllife"><div class="clay-stilllife__art">${cover('doldum')}</div><section class="clay-stilllife__copy"><span class="mock-label">BUGÜNÜN SEÇKİSİ · 04</span><h1 class="mock-title">Biraz daha<br>derine.</h1><p class="mock-subtitle">Doldum<br>Ahiyan · Türkçe Rock</p>${play('DİNLE')}</section><div class="clay-stilllife__foot">${['ah','kral','bangir'].map(k=>`<div class="clay-stilllife__mini">${cover(k)}<span>${escapeHTML(tracks[k].title)}</span></div>`).join('')}</div></main>`
    case 'clay-continuum': return `
      <main class="mock-main clay-continuum"><header class="clay-continuum__head"><div><span class="mock-label">SENİN AKIŞIN</span><h1 class="mock-title">Bir dinleme yolu</h1></div><span class="mock-meta">SON · POPÜLER · SEÇKİ</span></header><section class="clay-continuum__strip"><div class="clay-continuum__feature">${cover('sem')}<div><span class="mock-label">YENİDEN AÇ</span><h2 class="mock-title">Ritim 34</h2><p class="mock-subtitle">Semicenk</p>${play('ÇAL')}</div></div>${['ah','bangir','doldum'].map((k,i)=>`<div class="clay-continuum__tile">${cover(k)}<span class="mock-meta">${['SON','TREND','KARIŞIK'][i]}</span><strong>${escapeHTML(tracks[k].title)}</strong></div>`).join('')}</section></main>`
    case 'obsidian-booth': return `
      <main class="mock-main obsidian-booth"><header class="obsidian-booth__intro"><div><span class="mock-label">LISTENING ROOM · 01</span><h1 class="mock-title">Bu akşamın sesi</h1></div><span class="mock-meta">SANA ÖZEL</span></header><section class="obsidian-booth__feature"><div class="obsidian-booth__art">${cover('sem')}</div><div class="obsidian-booth__copy"><span class="mock-label">KALDIĞIN YERDEN</span><h2 class="mock-title">Ritim 34</h2><p class="mock-subtitle">Semicenk<br>En son dün akşam dinledin.</p>${play('DEVAM ET')}</div></section><div class="obsidian-booth__recent"><span class="mock-meta">YAKINDA</span>${['ah','doldum','bangir'].map(k=>`<div class="mock-player__track"><div class="cover-frame" style="width:23px;height:23px">${cover(k)}</div><span>${escapeHTML(tracks[k].title)}</span></div>`).join('')}</div></main>`
    case 'obsidian-crate': return `
      <main class="mock-main obsidian-crate"><aside class="obsidian-crate__intro"><span class="mock-label">MY LISTENING HISTORY</span><h1 class="mock-title">Your crate,<br>in motion.</h1><p class="obsidian-crate__aside">A quiet record of what you returned to. Five recent listens, ready to resume.</p><span class="mock-meta">SON 7 GÜN · 18 PARÇA</span></aside><section class="obsidian-crate__rows">${['ah','yk','sem','doldum','kral'].map((key,index)=>{const t=tracks[key];return `<div class="obsidian-crate__row"><span class="obsidian-crate__rank">0${index+1}</span><div class="obsidian-crate__cover">${cover(key)}</div><span class="obsidian-crate__name">${escapeHTML(t.title)}<small class="obsidian-crate__artist">${escapeHTML(t.artist)}</small></span><span class="obsidian-crate__action">▶</span></div>`}).join('')}</section></main>`
    case 'obsidian-index': return `
      <main class="mock-main obsidian-index"><aside class="obsidian-index__rail"><span><b>01</b> ŞİMDİ</span><span>02 · GEÇMİŞ</span><span>03 · KEŞFET</span><span>04 · ARTİST</span></aside><section class="obsidian-index__main"><span class="mock-label">SOUND INDEX · TR</span><h1 class="mock-title">Signal / Türkiye</h1>${['bangir','sem','yk','doldum','heyecan'].map((key,index)=>{const t=tracks[key];return `<div class="obsidian-index__row"><span class="mock-meta">0${index+1}</span>${cover(key)}<strong>${escapeHTML(t.title)}</strong><span class="mock-meta">▶</span></div>`}).join('')}</section><aside class="obsidian-index__side"><span class="mock-label">ARTISTS</span><div class="obsidian-index__artist">Gülşen</div><div class="obsidian-index__artist">Semicenk</div><div class="obsidian-index__artist">Ahiyan</div><div class="obsidian-index__artist">Ahmet</div></aside></main>`
    case 'kinetic-poster': return `
      <main class="mock-main kinetic-poster"><section class="kinetic-poster__type"><span class="mock-label">WAVEBOX · 26 / 11</span><h1 class="kinetic-poster__title"><span>Ah</span><span>Canım</span><span>Vah</span><span>Canım</span></h1><p class="mock-subtitle">Bir sonraki dinleyiş burada.</p><div class="kinetic-poster__track">AHMET · YENİDEN DİNLE</div></section><section class="kinetic-poster__feature">${cover('ah')}${play('DİNLE')}</section></main>`
    case 'kinetic-score': return `
      <main class="mock-main kinetic-score"><aside class="kinetic-score__intro"><div><span class="mock-label">TÜRKİYE · 26.11</span><h1 class="mock-title">Trend<br>score</h1></div><span class="kinetic-score__foot">Aşağı doğru ritim.<br>Her satır oynatılabilir.</span></aside><section class="kinetic-score__rows">${['bangir','sem','yk','doldum','heyecan'].map((key,index)=>{const t=tracks[key];return `<div class="kinetic-score__row"><span class="kinetic-score__rank">${['01','02','03','04','05'][index]}</span><strong class="kinetic-score__name">${escapeHTML(t.title)}</strong><small class="kinetic-score__artist">${escapeHTML(t.artist)}</small></div>`}).join('')}</section></main>`
    case 'kinetic-marquee': return `
      <main class="mock-main kinetic-marquee"><header class="kinetic-marquee__head"><div><span class="mock-label">WAVEBOX · TÜRKİYE'DE</span><h1 class="mock-title">Trending, in motion</h1></div><span class="mock-play">Ⅱ DURAKLAT</span></header><section class="kinetic-marquee__window" aria-label="Hareketli parça başlıkları"><div class="kinetic-marquee__line"><span>Bangır Bangır</span><span class="kinetic-marquee__marker">01</span><span>Ritim 34</span><span class="kinetic-marquee__marker">02</span><span>Ah Canım Vah Canım</span><span class="kinetic-marquee__marker">03</span><span>Doldum</span><span class="kinetic-marquee__marker">01</span><span>Bangır Bangır</span><span class="kinetic-marquee__marker">02</span><span>Ritim 34</span></div></section><div class="kinetic-marquee__list">${['bangir','sem','ah'].map(k=>`<div class="kinetic-marquee__item">${cover(k)}<div><strong>${escapeHTML(tracks[k].title)}</strong><span>${escapeHTML(tracks[k].artist)}</span></div></div>`).join('')}</div></main>`
    default: return '<main class="mock-main"></main>'
  }
}

const shell = (direction) => `<div class="mock-app" data-theme="${direction.theme}" data-layout="${direction.layout}"><header class="mock-topbar"><span class="mock-brand">WAVEBOX</span><span class="mock-search"><b>⌕</b> Şarkı, sanatçı veya albüm ara</span><span class="mock-profile">E</span></header>${renderLayout(direction.layout)}${player(direction.theme === 'obsidian' ? 'sem' : direction.theme === 'clay' ? 'doldum' : 'ah')}</div>`

const renderGallery = () => {
  const sections = themes.map((theme) => {
    const cards = theme.directionIds.map((id) => {
      const direction = directions.find((item) => item.id === id)
      return `<article class="direction-card" data-theme="${theme.id}"><div class="direction-card__top"><span class="direction-number">${theme.name} / ${direction.number}</span><span class="direction-medium">Homepage study</span></div><a class="preview-link" href="?preview=${direction.id}" aria-label="Open full-size preview: ${direction.title}"><div class="preview-stage">${shell(direction)}</div><span class="preview-open">Open full-size ↗</span></a><div class="direction-card__copy"><h3>${direction.title}</h3><p>${direction.thesis}</p><p class="risk"><strong>Risk:</strong> ${direction.risk}</p></div></article>`
    }).join('')
    return `<section class="theme-section" id="${theme.id}"><div class="theme-heading"><div><span class="theme-kicker">${theme.short}</span><h2>${theme.name}</h2></div><p>${theme.intro}</p></div><div class="direction-grid">${cards}</div></section>`
  }).join('')

  document.title = 'Wavebox — Home Art Direction Studies'
  document.body.innerHTML = `<main class="gallery-shell"><header class="gallery-head"><div><span class="gallery-kicker">Wavebox · homepage art-direction studies · 26 November 2026</span><h1>Four themes.<br>Twelve possible homepages.</h1><p>Same listening product. Different editorial decisions about what deserves the first screen. Open any study to inspect the composition at full size.</p></div><div class="gallery-count">12 browser-rendered studies<br>4 distinct worlds · 3 routes each</div></header><nav class="theme-nav" aria-label="Jump to a theme">${themes.map((theme) => `<a href="#${theme.id}">${theme.name}</a>`).join('')}</nav>${sections}<footer class="gallery-footer"><p>These are art-direction prototypes, not application changes. Search, playback, history, and catalog actions are shown for placement only. No production code or theme settings have been changed.</p><p>Reference study: NTS · Bandcamp · Apple Music · Resident Advisor</p></footer></main>`
}

const renderSolo = (direction) => {
  document.title = `Wavebox — ${direction.title}`
  document.body.innerHTML = `<main class="solo-page"><header class="solo-top"><a href="${location.pathname}">← Back to all 12 directions</a><div class="solo-heading"><span class="solo-kicker">${themes.find((theme) => theme.id === direction.theme).name} / ${direction.number}</span><h1>${direction.title}</h1></div></header><p class="solo-thesis">${direction.thesis}</p><section class="solo-frame" aria-label="${direction.title} homepage visual preview">${shell(direction)}</section><p class="solo-risk"><strong>Design risk to weigh:</strong> ${direction.risk} &nbsp;·&nbsp; This is a static composition preview; functional behavior remains in the application.</p></main>`
}

const selectedId = new URLSearchParams(location.search).get('preview')
const selectedDirection = directions.find((direction) => direction.id === selectedId)
if (selectedDirection) renderSolo(selectedDirection)
else renderGallery()
