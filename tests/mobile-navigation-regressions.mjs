import assert from 'node:assert/strict'
import fs from 'node:fs'
import { getMobileLibrarySelection, shouldOpenMobileMiniPlayer } from '../src/lib/navigationState.js'

const mobileNavigation = fs.readFileSync(new URL('../src/components/layout/MobileNavigation.jsx', import.meta.url), 'utf8')

assert.match(mobileNavigation, /getMobileLibrarySelection/u, 'mobile library tabs need query-aware active navigation state')
assert.match(mobileNavigation, /className="mobile-mini-player__open"[\s\S]*?<\/BaseButton>\s*<div className="mobile-mini-player__transport">/u, 'the mini-player shortcut is a separate button from the transport controls')
assert.equal(getMobileLibrarySelection('/library', ''), 'playlists')
assert.equal(getMobileLibrarySelection('/library', '?tab=playlists'), 'playlists')
assert.equal(getMobileLibrarySelection('/library', '?tab=favorites'), 'library')
assert.equal(getMobileLibrarySelection('/library', '?tab=history'), 'library')
assert.equal(getMobileLibrarySelection('/library', '?tab=library'), 'library')
assert.equal(getMobileLibrarySelection('/library', '?tab=unknown'), 'playlists')
assert.equal(getMobileLibrarySelection('/search', ''), null)

const miniPlayer = {}
const nestedPlayButton = {}
assert.equal(shouldOpenMobileMiniPlayer('Enter', miniPlayer, miniPlayer), true)
assert.equal(shouldOpenMobileMiniPlayer(' ', miniPlayer, miniPlayer), true)
assert.equal(shouldOpenMobileMiniPlayer('Enter', nestedPlayButton, miniPlayer), false)
assert.equal(shouldOpenMobileMiniPlayer('Space', miniPlayer, miniPlayer), false)
