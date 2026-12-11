const timestamp = /^\[(\d+):([0-5]?\d)(?:[.:](\d{1,3}))?\]/

export function readLyrics(data) {
  const source = data?.lyrics || ''
  const offset = Number(source.match(/^\s*\[offset:\s*([+-]?\d+)\s*\]/im)?.[1] || 0)
  const requestedAdjustment = Number(data?.syncOffsetSeconds)
  const adjustment = Number.isFinite(requestedAdjustment) ? requestedAdjustment : 0
  const timed = []
  const untimed = []

  for (const line of source.split(/\r?\n/)) {
    let text = line.trim()
    const times = []
    for (let match = timestamp.exec(text); match; match = timestamp.exec(text)) {
      const [, minutes, seconds, fraction = ''] = match
      const milliseconds = (Number(minutes) * 60 + Number(seconds)) * 1000 + Number(fraction.padEnd(3, '0'))
      // A positive LRC offset makes the line appear earlier.
      times.push(Math.max(0, (milliseconds - offset) / 1000 + adjustment))
      text = text.slice(match[0].length).trimStart()
    }
    if (times.length) {
      timed.push(...times.map((at) => ({ at, text })))
    } else if (text && !/^\[[a-z]+:.*\]$/i.test(text)) {
      untimed.push({ text })
    }
  }

  if (data?.synced && timed.some(({ text }) => text)) {
    return { synced: true, lines: timed.sort((first, second) => first.at - second.at) }
  }
  const plain = data?.plain?.split(/\r?\n/).map((text) => text.trim()).filter(Boolean)
  return {
    synced: false,
    lines: plain?.length ? plain.map((text) => ({ text })) : [...timed.filter(({ text }) => text), ...untimed],
  }
}

export function activeLyricIndex(lines, progress) {
  let index = -1
  while (index + 1 < lines.length && lines[index + 1].at <= progress) index += 1
  return index
}
