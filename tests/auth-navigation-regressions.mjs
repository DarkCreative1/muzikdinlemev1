import assert from 'node:assert/strict'
import fs from 'node:fs'
import { getReturnRoute, safeReturnRoute } from '../src/lib/navigationState.js'

const topbar = fs.readFileSync(new URL('../src/components/layout/Topbar.jsx', import.meta.url), 'utf8')
const authPrompt = fs.readFileSync(new URL('../src/components/ui/AuthRequiredDialog.jsx', import.meta.url), 'utf8')

assert.match(topbar, /getReturnRoute/u, 'account navigation should preserve query and hash')
assert.match(authPrompt, /getReturnRoute/u, 'auth-required navigation should preserve query and hash')
assert.equal(getReturnRoute({ pathname: '/library', search: '?tab=favorites', hash: '#songs' }), '/library?tab=favorites#songs')
assert.equal(getReturnRoute({ pathname: '/search', search: '?q=Mor%20ve%20%C3%96tesi' }), '/search?q=Mor%20ve%20%C3%96tesi')
assert.equal(getReturnRoute({ pathname: '/library' }), '/library')
assert.equal(safeReturnRoute('/library?tab=history#recent'), '/library?tab=history#recent')
assert.equal(safeReturnRoute('/auth/?tab=options'), '/')
assert.equal(safeReturnRoute('https://external.example.test/music'), '/')
assert.equal(safeReturnRoute('//external.example.test/music'), '/')
assert.equal(safeReturnRoute({ pathname: '/search' }), '/')
