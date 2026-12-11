import assert from 'node:assert/strict'
import fs from 'node:fs'

const app = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8')
const shell = fs.readFileSync(new URL('../src/components/layout/AppShell.jsx', import.meta.url), 'utf8')
const searchLoader = fs.readFileSync(new URL('../src/pages/loadSearchPage.js', import.meta.url), 'utf8')
const catalogSearch = fs.readFileSync(new URL('../src/components/layout/CatalogSearch.jsx', import.meta.url), 'utf8')
const routePages = ['HomePage', 'LibraryPage', 'PlaylistPage', 'AlbumPage', 'ArtistPage', 'TrackPage', 'AuthPage', 'NotFoundPage']
for (const page of routePages) {
  assert.match(app, new RegExp(`const ${page} = lazy\\(\\(\\) => import\\('./pages/${page}\\.jsx'\\)\\)`, 'u'))
}
assert.match(app, /const SearchPage = lazy\(loadSearchPage\)/u)
assert.match(searchLoader, /loadSearchPage = \(\) => import\('\.\/SearchPage\.jsx'\)/u)
assert.match(catalogSearch, /onFocus=\{\(\) => \{ void loadSearchPage\(\)\.catch/u)
for (const provider of ['ThemeProvider', 'UIProvider', 'AuthProvider', 'LibraryProvider', 'PlayerProvider', 'BrowserRouter']) {
  assert.match(app, new RegExp(`<${provider}[\\s>]`, 'u'))
}
assert.match(app, /<Suspense fallback=\{<RouteFallback \/>\}>/u)
assert.match(app, /<Route path="\*"/u)
assert.match(shell, /const accountKey = JSON\.stringify\(\[user\?\.id, sessionRevision\]\)/u)
assert.match(shell, /<div key=\{accountKey\} className=\{shellClass\}>/u, 'an account change remounts page and dialog state')
console.log('frontend-architecture: lazy route chunks, providers, loading fallback, and not-found route are intact')
