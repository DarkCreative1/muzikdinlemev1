const EXTENSION_BY_CONTENT_TYPE = {
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/mp4': 'm4a',
  'audio/aac': 'aac',
  'audio/webm': 'webm',
  'audio/opus': 'opus',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
}

export function audioDownloadFilename(track, contentType) {
  const mediaType = String(contentType || '').split(';', 1)[0].trim().toLowerCase()
  const extension = EXTENSION_BY_CONTENT_TYPE[mediaType] || 'mp3'
  const artist = String(track?.artist || 'Artist')
  const title = String(track?.title || track?.id || 'Audio')
  return `${artist} - ${title}.${extension}`
}
