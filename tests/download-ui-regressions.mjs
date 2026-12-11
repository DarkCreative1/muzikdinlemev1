import assert from 'node:assert/strict'
import fs from 'node:fs'
import { audioDownloadFilename } from '../src/lib/audioDownloadFilename.js'

const panel = fs.readFileSync(new URL('../src/components/player/NowPlayingPanel.jsx', import.meta.url), 'utf8')

assert.match(panel, /anchor\.href = api\.getDownloadFileUrl\(track\.id\)/u, 'the browser downloads from the server attachment endpoint')
assert.match(panel, /downloadCtrl\.current\?\.abort\(\)[\s\S]*?\[sessionRevision\]/u, 'switching accounts cancels download preparation')
assert.doesNotMatch(panel, /localStorage/u, 'the download panel must not read cross-tab tokens itself')
assert.equal(audioDownloadFilename({ artist: 'Artist', title: 'Track' }, 'audio/webm'), 'Artist - Track.webm')
assert.equal(audioDownloadFilename({ artist: 'Artist', title: 'Track' }, 'audio/mp4'), 'Artist - Track.m4a')
assert.equal(audioDownloadFilename({ artist: 'Artist', title: 'Track' }, 'audio/opus; codecs=opus'), 'Artist - Track.opus')
assert.equal(audioDownloadFilename({ id: 'track-id' }, 'audio/mpeg'), 'Artist - track-id.mp3')
