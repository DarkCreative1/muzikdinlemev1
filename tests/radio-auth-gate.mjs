import assert from 'node:assert/strict'
import fs from 'node:fs'

const source = fs.readFileSync(new URL('../src/context/PlayerContext.jsx', import.meta.url), 'utf8')
const playStart = source.indexOf('const playRadio = useCallback')
const valueStart = source.indexOf('const value = useMemo', playStart)
assert.ok(playStart >= 0 && valueStart > playStart, 'playRadio callback should remain defined before context value')
const playRadio = source.slice(playStart, valueStart)
assert.match(playRadio, /if \(auth\.loading\) return/u)
assert.match(playRadio, /if \(!auth\.user\)\s*\{[\s\S]*?openAuthPrompt\(\)[\s\S]*?return/u)
assert.ok(playRadio.indexOf('if (!auth.user)') < playRadio.indexOf("dispatch({ type: 'START_RADIO'"))
assert.match(source, /if \(auth\.loading \|\| !auth\.user\)\s*\{[\s\S]*?if \(autoAdvance\) dispatch\(\{ type: 'NEXT' \}\)/u)
console.log('radio-auth-gate: unauthenticated and unresolved sessions cannot start personal radio')
