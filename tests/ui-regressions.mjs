import assert from 'node:assert/strict'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createServer, transformWithEsbuild } from 'vite'
import { canSubmitPlaylistName, readFavoriteState } from '../src/lib/uiState.js'
import { shouldToggleMenu } from '../src/lib/menuState.js'
import { mediaKey } from '../src/lib/mediaKey.js'

assert.equal(readFavoriteState({ is_favorite: true }), true)
assert.equal(readFavoriteState({ favorite: false, is_favorite: true }), false)
assert.equal(canSubmitPlaylistName('  Mix  '), true)
assert.equal(canSubmitPlaylistName('   '), false)
assert.equal(shouldToggleMenu('track-1', 'track-1'), true)
assert.equal(shouldToggleMenu('track-1', 'track-2'), false)
assert.equal(mediaKey({ id: 'spotify:abc' }, 'track', 2), 'track:spotify:abc:2')

const vite = await createServer({
  configFile: false,
  root: fileURLToPath(new URL('..', import.meta.url)),
  server: { middlewareMode: true },
  optimizeDeps: { noDiscovery: true, entries: [] },
  appType: 'custom',
})
try {
  const { mapLibraryRefreshResults } = await vite.ssrLoadModule('/src/context/LibraryContext.jsx')
  assert.equal(typeof mapLibraryRefreshResults, 'function', 'library refresh results should retain failed collection status')
  const failure = new Error('offline')
  assert.deepEqual(mapLibraryRefreshResults([
    { status: 'rejected', reason: failure },
    { status: 'fulfilled', value: { favorites: [{ id: 'fav-1' }] } },
    { status: 'fulfilled', value: { history: [] } },
    { status: 'fulfilled', value: { tracks: [] } },
  ]), {
    loading: false,
    favorites: [{ id: 'fav-1' }],
    history: [],
    library: [],
    errors: { playlists: 'offline' },
  })
  const libraryPagePath = fileURLToPath(new URL('../src/pages/LibraryPage.jsx', import.meta.url))
  const libraryPageSource = fs.readFileSync(libraryPagePath, 'utf8')
  const compiledLibraryPage = await transformWithEsbuild(libraryPageSource, libraryPagePath, { loader: 'jsx' })
  assert.ok(compiledLibraryPage.code.includes('Yeniden Dene'))
  assert.match(libraryPageSource, /kind="error"[\s\S]*?actionLabel="Yeniden Dene"/u)
} finally {
  await vite.close()
}
console.log('ui-regressions: favorite precedence, playlist validation, menus, stable media keys, and library failures passed')
