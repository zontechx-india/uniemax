// When the automatic "Install UnieMax" popup may show. Pure logic over a fake
// localStorage / sessionStorage: `npm run test:unit`.
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

class MemoryStorage {
  private data = new Map<string, string>()
  getItem(k: string) {
    return this.data.has(k) ? this.data.get(k)! : null
  }
  setItem(k: string, v: string) {
    this.data.set(k, String(v))
  }
  removeItem(k: string) {
    this.data.delete(k)
  }
  clear() {
    this.data.clear()
  }
}

const g = globalThis as unknown as { localStorage: MemoryStorage; sessionStorage: MemoryStorage }
g.localStorage = new MemoryStorage()
g.sessionStorage = new MemoryStorage()

const { shouldAutoPrompt, markAutoPromptShown, snoozeInstall } = await import(
  '../src/shared/pwa/installPrompt'
)

/** A new browser session: same device memory, fresh session storage. */
const newSession = () => g.sessionStorage.clear()

beforeEach(() => {
  g.localStorage.clear()
  g.sessionStorage.clear()
})

test('first visit never shows; second visit does', () => {
  assert.equal(shouldAutoPrompt(), false)
  // More pages in the SAME session are still the first visit.
  assert.equal(shouldAutoPrompt(), false)
  newSession()
  assert.equal(shouldAutoPrompt(), true)
})

test('once shown, not again in the same session', () => {
  newSession()
  shouldAutoPrompt()
  newSession()
  assert.equal(shouldAutoPrompt(), true)
  markAutoPromptShown()
  assert.equal(shouldAutoPrompt(), false)
})

test('"Not now" snoozes 30 days', (t) => {
  shouldAutoPrompt()
  newSession()
  snoozeInstall()
  assert.equal(shouldAutoPrompt(), false)

  const realNow = Date.now
  t.after(() => {
    Date.now = realNow
  })
  Date.now = () => realNow() + 29 * 86_400_000
  newSession()
  assert.equal(shouldAutoPrompt(), false)
  Date.now = () => realNow() + 31 * 86_400_000
  newSession()
  assert.equal(shouldAutoPrompt(), true)
})

test('three "Not now"s stop it for good', () => {
  shouldAutoPrompt()
  newSession()
  g.localStorage.setItem(
    'um.install',
    JSON.stringify({ visits: 5, dismissCount: 3, dismissedAt: 0 }),
  )
  assert.equal(shouldAutoPrompt(), false)
})
