const NON_MUSIC_RE = /(?<![\p{L}\p{N}_])(?:vlog|bebek|baby|family|market|alışveriş|challenge|prank|reaction|reaksiyon|podcast|interview|röportaj|shorts?|tiktok|fyp|gameplay|oyun|makyaj|unboxing|routine|günlük|hamile|doğum|ev turu|temizlik|yemek tarifi|bayram vlog|aylık|deniz macerası|gerçek hayat|playlist|çalma listesi|full album|tam albüm|compilation|mixtape|trailer|teaser|fragman|documentary|belgesel|choreography|koreografi|dans video|bölüm|bolum|episode|series|dizi|sezon|season|live\s*stream(?:ing)?|livestream(?:ing)?|stream(?:er|ing)?|broadcast|vod|yayıncı|yayin(ci)?|yayın|sohbet|just chatting)(?![\p{L}\p{N}_])/iu
const NON_MUSIC_PHRASE_RE = /\b(?:behind the scenes|making of|directed by|official trailer|music video trailer)\b/iu
const MUSIC_MARKER_RE = /(?<![\p{L}\p{N}_])(?:official|music|audio|lyrics?|şarkı|sarkı|klip|remix|cover|acoustic|live|concert|session|performance)(?![\p{L}\p{N}_])/iu
const STRUCTURED_TITLE_RE = /\s[-–—|]\s/
const VERSION_RE = /\b(?:sped up|speed up|slowed|reverb|nightcore|remix|cover|karaoke|instrumental|8d audio|bass boosted|version|arabic|türkçe|turkish|translation|çeviri)\b/iu
const DANCE_VIDEO_RE = /\b(?:dance (?:video|practice|performance|cover|version)|dance ver|dans (?:vide[oa]\p{L}*|prati[kğ]\p{L}*|versiyon\p{L}*|performans\p{L}*)|choreography|koreografi)\b/u

const normalize = (value) => String(value || '').normalize('NFKC').trim().toLocaleLowerCase('tr-TR')
const searchWords = (value) => normalize(value).normalize('NFKD')
  .replace(/\p{M}/gu, '').replace(/ı/g, 'i').match(/[\p{L}\p{N}]+/gu) || []
export const isDanceVideo = (value) => DANCE_VIDEO_RE.test(searchWords(value).join(' '))

export function scoreTrackSearch(query, track, video) {
  const tokens = searchWords(query)
  const words = [...new Set(tokens)]
  if (!words.length) return 0
  const phrase = tokens.join(' ')
  const title = searchWords(track.title).join(' ')
  const artist = searchWords(track.artist).join(' ')
  const channel = searchWords(String(video?.channel || '').replace(/\s*-\s*topic$|vevo$/iu, '')).join(' ')
  const videoTitle = searchWords(video?.title).join(' ')
  const allWords = new Set(`${title} ${artist} ${channel} ${videoTitle}`.split(' '))
  const matched = words.filter((word) => allWords.has(word)).length
  const containsPhrase = (text) => ` ${text} `.includes(` ${phrase} `)
  // Çok kelimeli sorguda başlık eşleşmesi esas alınır. Sadece sanatçı adında
  // geçen ifade (ör. "blinding lights" -> The Blinding Lights grubu) tam
  // eşleşme gücünde değerlendirilmez.
  const titlePhrase = containsPhrase(title) || containsPhrase(videoTitle)
    || (words.length > 1 && (containsPhrase(`${artist} ${title}`) || containsPhrase(`${title} ${artist}`)))
  const artistPhrase = containsPhrase(artist) || containsPhrase(channel)
  const combinedStrength = titlePhrase ? 34 : artistPhrase ? 18 : 0
  const matchStrength = Math.max(
    title === phrase ? 43 : containsPhrase(title) ? 32 : 0,
    artist === phrase ? 36 : containsPhrase(artist) ? 20 : 0,
    channel === phrase ? (query.startsWith('@') ? 49 : 37) : containsPhrase(channel) ? 19 : 0,
    combinedStrength,
  )
  // Aynı ada sahip başka bir sanatçının parçası, aranan sanatçının
  // resmi kaydının önüne geçmesin (ör. "duman" -> Edis - Duman).
  const queryKey = compactName(query)
  const artistKey = compactName(track.artist)
  const channelKey = compactName(String(video?.channel || '').replace(/\s*-\s*topic$/iu, ''))
  const exactArtistBoost = artistKey && queryKey && artistKey === queryKey ? 14 : 0
  const officialChannelBoost = artistKey && channelKey && channelKey === artistKey ? 9 : 0
  const verifiedBoost = video?.verified ? 10 : 0
  const views = Number(video?.views) || 0
  // Popülerlik, aynı adı taşıyan kapak/fan yüklemeleriyle resmi kaydı
  // ayırmaya yardımcı olur; log ölçeği küçük kanalları ezmez.
  const popularityBoost = views > 0 ? Math.min(12, Math.log10(views + 1) * 1.4) : 0
  const officialMarker = /\bofficial\b/iu.test(`${title} ${videoTitle}`)
  const canonicalBoost = video?.verified && officialMarker && views >= 1_000_000 ? 8 : 0
  const studioBoost = video?.isMusicTrack ? 24 : 0
  const variantPenalty = VERSION_RE.test(`${title} ${videoTitle}`) && !VERSION_RE.test(phrase)
    ? (video?.verified ? 10 : 26)
    : 0
  const longFormPenalty = Number(track.duration) > 15 * 60 ? 20 : Number(track.duration) > 8 * 60 ? 6 : 0
  const playlistPenalty = NON_MUSIC_RE.test(`${title} ${videoTitle}`) && !NON_MUSIC_RE.test(phrase) ? 22 : 0
  // Resmi doğrulanmış kanal değilse, şarkı adı birebir eşleşen kapak/fan
  // yüklemeleri resmi kaydın önüne geçmesin.
  const unofficialTitlePenalty = track.source === 'youtube' && title === phrase && !artistPhrase && !video?.verified ? 18 : 0
  // Çok kelimeli sorguda yalnızca sanatçı adında geçen eşleşme, şarkı adı
  // eşleşmesi kadar güçlü değildir (ör. "blinding lights" -> The Blinding
  // Lights grubu). Sanatçı adı sorguyla birebir aynıysa (ör. "the weeknd")
  // bu ceza uygulanmaz.
  const artistOnlyPenalty = words.length > 1 && artistPhrase && !titlePhrase
    ? (artist === phrase || artistKey === queryKey ? 0 : 32)
    : 0
  const handlePenalty = /@[\p{L}\p{N}_]+/u.test(`${title} ${videoTitle}`) ? 10 : 0
  // Kapak ve lyrics yüklemeleri aynı şarkının resmi kaydından sonra gelmeli.
  const coverPenalty = /\bcover\b/iu.test(`${title} ${videoTitle}`) && !/\bcover\b/iu.test(phrase) ? 30 : 0
  const lyricsPenalty = /\blyrics?\b|가사|해석|자막/iu.test(`${title} ${videoTitle}`) && !/\blyrics?\b/iu.test(phrase) ? 24 : 0
  // "Blinding Lights by The Weeknd" gibi, kanalı doğrulanmamış ve başka bir
  // sanatçıya atıf yapan yüklemeler fan/lyrics kopyasıdır.
  const fanCreditPenalty = !video?.verified && title.startsWith(`${phrase} by `) ? 18 : 0
  // Eşit alaka düzeyinde katalog (Spotify) kaydı, rastgele bir YouTube
  // yüklemesinin önünde kalmalı; YouTube'un resmi/doğrulanmış avantajları
  // puanlamanın geri kalanında zaten uygulanıyor.
  const sourcePreference = track.source === 'spotify' ? 6 : track.source === 'youtube' ? 5 : track.source === 'soundcloud' ? -8 : 0
  return 50 * matched / words.length + matchStrength + exactArtistBoost + officialChannelBoost + verifiedBoost + popularityBoost
    + canonicalBoost + studioBoost + sourcePreference - variantPenalty - longFormPenalty - playlistPenalty
    - unofficialTitlePenalty - artistOnlyPenalty - handlePenalty - coverPenalty - lyricsPenalty - fanCreditPenalty
    - (track.is_playable === false ? 30 : 0)
}
export const compactName = (value) => normalize(value)
  .replace(/ç/g, 'c').replace(/ğ/g, 'g').replace(/ı/g, 'i')
  .replace(/ö/g, 'o').replace(/ş/g, 's').replace(/ü/g, 'u')
  .replace(/[^a-z0-9]/g, '')

const levenshtein = (a, b) => {
  if (a === b) return 0
  if (!a.length) return b.length
  if (!b.length) return a.length
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index)
  for (let rowIndex = 1; rowIndex <= a.length; rowIndex += 1) {
    const row = [rowIndex]
    for (let columnIndex = 1; columnIndex <= b.length; columnIndex += 1) {
      row[columnIndex] = Math.min(
        previous[columnIndex] + 1,
        row[columnIndex - 1] + 1,
        previous[columnIndex - 1] + (a[rowIndex - 1] === b[columnIndex - 1] ? 0 : 1),
      )
    }
    previous = row
  }
  return previous[b.length]
}

export function isLikelyMusicVideo(item, query = '') {
  const title = normalize(item?.title)
  const channel = normalize(item?.channel)
  const duration = Number(item?.duration) || 0
  if (!title || item?.is_short || (duration > 0 && duration < 30)) return false
  if (isDanceVideo(title) && !/\b(?:dance|dans|choreography|koreografi)\b/u.test(searchWords(query).join(' '))) return false
  // Şarkı sorgusunda bölüm/konferans gibi çok uzun videoları getirme; kullanıcı
  // açıkça mix/albüm/konser aramıyorsa bunlar şarkı sonucu değildir.
  const wantsLongForm = /\b(?:mix|compilation|album|concert|canlı|live|set|full|belgesel)\b/iu.test(normalize(query))
  if (duration > 30 * 60 && !wantsLongForm) return false

  const searchableText = `${title} ${channel}`
  // Türkçe küçük harfe çevirme, İngilizce büyük "I"yı noktasız "ı" yapar
  // ("PLAYLIST" -> "playlıst"). Hem ham hem ASCII sadeleştirilmiş metni
  // kontrol ederek iki yazımı da yakala.
  const asciiText = searchWords(searchableText).join(' ')
  const normalizedQueryWords = new Set(searchWords(query))
  const nonMusicWords = [
    ...(searchableText.match(new RegExp(NON_MUSIC_RE.source, 'giu')) || []),
    ...(asciiText.match(new RegExp(NON_MUSIC_RE.source, 'giu')) || []),
  ]
  if (nonMusicWords.some((word) => !searchWords(word).every((token) => normalizedQueryWords.has(token)))) return false
  const nonMusicPhrases = [
    ...(searchableText.match(NON_MUSIC_PHRASE_RE) || []),
    ...(asciiText.match(NON_MUSIC_PHRASE_RE) || []),
  ]
  if (nonMusicPhrases.some((phrase) => !searchWords(phrase).every((token) => normalizedQueryWords.has(token)))) return false

  const searchableWords = new Set(searchWords(searchableText))
  const queryWords = searchWords(query)
  return MUSIC_MARKER_RE.test(searchableText) || MUSIC_MARKER_RE.test(asciiText)
    || STRUCTURED_TITLE_RE.test(title)
    || (queryWords.length > 0 && queryWords.every((word) => searchableWords.has(word)))
}

// Çok kelimeli bir şarkı adı sorgusunda, yalnızca sanatçı/kanal adında geçen
// ifade (ör. "blinding lights" -> The Blinding Lights grubu) alakasız sonucu
// getirmemeli. Sanatçı adı sorguyla birebir aynıysa (ör. "the weeknd") sonuç
// korunur; çünkü burada kullanıcı şarkı değil sanatçı arıyor.
export function isRelevantSearchResult(item, query = '') {
  const tokens = searchWords(query)
  const queryText = normalize(query)
  const queryWantsVersion = VERSION_RE.test(queryText) || /\b(?:remix|cover|live|lyrics?|version|mix|edit|instrumental|karaoke)\b/iu.test(queryText)
  const rawTitle = normalize(item?.title)
  const channelName = normalize(item?.channel)
  // Kullanıcı özellikle lyrics aramıyorsa lyrics kopyalarını hiç getirme.
  // Cover'lar puan cezasıyla alt sıralarda tutulur; tamamen gizlenmez.
  if (!queryWantsVersion && /\blyrics?\b|가사|해석|자막/iu.test(`${rawTitle} ${channelName}`)) return false
  // @handle içeren sosyal medya klipleri şarkı aramasında görünmesin.
  if (!queryText.includes('@') && /@[\p{L}\p{N}_]+/u.test(rawTitle)) return false
  if (tokens.length < 2) return true
  const phrase = tokens.join(' ')
  if (queryWantsVersion) return true

  // Ham YouTube başlığı "Sanatçı - Şarkı" biçiminde olabilir; şarkı adına
  // bakarken sanatçı önekini ayır, yoksa grup adı eşleşmesi yanlış geçer.
  const titleParts = rawTitle.split(/\s+[-–—|]\s+/u)
  const prefix = titleParts[0]?.trim() || ''
  const prefixLooksLikeChannel = channelName.includes(prefix) || prefix.includes(channelName)
  // Dizi/film kanalı, bölüm adını başlığın başına yazıp şarkı adını sona
  // koyabiliyor ("Bölüm Adı | Bir Derdim Var"). Doğrulanmamış kanalda bu
  // önek kanal adıyla eşleşmiyorsa sonucu şarkı sayma.
  if (titleParts.length >= 2 && !prefixLooksLikeChannel && !item?.verified && !prefix.includes(phrase)) return false
  const songTitle = titleParts.length >= 2 ? titleParts.slice(1).join(' - ') : rawTitle
  const title = searchWords(songTitle).join(' ')
  const channel = String(item?.channel || '')
    .replace(/\s*-\s*Topic$/iu, '')
    .replace(/VEVO$/iu, '')
  const channelText = searchWords(channel).join(' ')
  // Ayırıcısız ve şarkı adıyla başlamayan doğrulanmamış yüklemeler genelde
  // "The Weeknd, blinding lights. US NAVY" gibi fan klipleridir.
  if (!item?.verified && titleParts.length < 2 && !title.startsWith(phrase) && !` ${channelText} `.includes(` ${phrase} `)) return false
  if (` ${title} `.includes(` ${phrase} `)) return true
  if (` ${channelText} `.includes(` ${phrase} `)) {
    return compactName(channel) === compactName(query)
  }
  return true
}

// Aynı ada sahip çok daha popüler ve doğrulanmış bir kayıt varsa, farklı
// sanatçıların düşük görüntülenmeli kapak/fan yüklemeleri üst sıralara
// tırmanmasın. Yalnızca YouTube meta verisi olan sonuçlara uygulanır.
export function rankScoredResults(query, scored, getVideo = () => null) {
  const ranked = scored.map((entry) => ({ ...entry })).sort((a, b) => b.score - a.score)
  const anchor = ranked[0]
  if (!anchor) return ranked
  const anchorVideo = getVideo(anchor.track)
  const anchorViews = Number(anchorVideo?.views) || 0
  const queryKey = compactName(query)
  const anchorTitle = compactName(anchor.track?.title)
  if (!anchorVideo?.verified || anchorViews < 20_000_000 || !queryKey || !anchorTitle.includes(queryKey)) return ranked

  const anchorArtist = compactName(anchor.track?.artist)
  const anchorBaseTitle = compactName(anchor.track?.title)
  for (const entry of ranked.slice(1)) {
    if (compactName(entry.track?.artist) === anchorArtist) continue
    const video = getVideo(entry.track)
    if (!video) continue
    const views = Number(video.views) || 0
    const share = views / anchorViews
    // Aynı adı taşıyan ama çok daha az izlenen farklı sanatçı kaydı, devasa
    // resmi kaydın yanında büyük ihtimalle cover/fan yüklemesidir.
    if (compactName(entry.track?.title) === anchorBaseTitle && share < 0.01) {
      entry.suppressed = true
      continue
    }
    if (share < 0.01) entry.score -= 40
    else if (share < 0.05) entry.score -= 30
    else if (share < 0.2) entry.score -= 15
  }
  return ranked.sort((a, b) => b.score - a.score)
}

export function isChannelMatch(query, channel) {
  const queryKey = compactName(query)
  if (queryKey.length < 3) return false
  const candidates = [channel?.title, String(channel?.handle || '').replace(/^@/, '')]
    .map(compactName)
    .filter((value) => value.length >= 3)
  return candidates.some((candidate) => {
    if (queryKey === candidate) return true
    const tolerance = Math.max(2, Math.floor(Math.max(queryKey.length, candidate.length) * 0.3))
    return levenshtein(queryKey, candidate) <= tolerance
  })
}

export function isChannelIntent(query, channel) {
  const text = normalize(query)
  const queryKey = compactName(query)
  const handleKey = compactName(String(channel?.handle || '').replace(/^\/?@/, ''))
  if (!isChannelMatch(query, channel)) return false
  return text.startsWith('@') || /\s/.test(text) || Boolean(handleKey && queryKey === handleKey)
}

export function isRelevantMusicTrack(item, query) {
  const words = searchWords(query)
  const available = new Set(searchWords(`${item.title} ${item.channel}`))
  if (words.length && words.every((word) => available.has(word))) return true
  return item.artists.some((artist) => {
    const name = searchWords(artist).join(' ')
    const text = words.join(' ')
    return name.length >= 5 && text.length >= 5 && levenshtein(name, text) <= 1
  })
}
