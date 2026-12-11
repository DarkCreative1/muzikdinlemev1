import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import { secureWindow, trustedServer } from '../electron/security.cjs'

const origin = 'https://music.example'
function windowFixture() {
  const contents = new EventEmitter()
  contents.session = {
    setPermissionCheckHandler(handler) { this.check = handler },
    setPermissionRequestHandler(handler) { this.request = handler },
  }
  secureWindow(contents, origin)
  return contents
}

test('only development may use HTTP on loopback', () => {
  assert.equal(trustedServer(origin), origin + '/')
  assert.equal(trustedServer('http://localhost:5173', true), 'http://localhost:5173/')
  assert.throws(() => trustedServer('http://localhost:5173'))
  for (const url of ['http://music.example', 'file:///index.html', 'https://user@music.example']) {
    assert.throws(() => trustedServer(url, true))
  }
})

test('frame navigation and redirects stay on the configured origin', () => {
  const contents = windowFixture()
  for (const event of ['will-frame-navigate', 'will-redirect']) {
    for (const url of [origin + '/player', origin + ':444', origin + '.other', 'blob:' + origin + '/id', 'invalid']) {
      let blocked = false
      contents.emit(event, { url, preventDefault() { blocked = true } })
      assert.equal(blocked, url !== origin + '/player', event + ' ' + url)
    }
  }
})

test('only the trusted window can write sanitized clipboard data', () => {
  const contents = windowFixture()
  const write = 'clipboard-sanitized-write'
  for (const [sender, permission, requestingUrl, allowed] of [
    [contents, write, origin, true],
    [contents, write, origin + '.other', false],
    [null, write, origin, false],
    [contents, 'clipboard-read', origin, false],
    [contents, 'media', origin, false],
  ]) {
    assert.equal(contents.session.check(sender, permission, requestingUrl), allowed)
    for (const isMainFrame of [true, false]) {
      let result
      contents.session.request(sender, permission, value => { result = value }, { requestingUrl, isMainFrame })
      assert.equal(result, allowed && isMainFrame)
    }
  }
})
