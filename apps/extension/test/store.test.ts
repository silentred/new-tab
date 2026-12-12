import test from 'node:test'
import assert from 'node:assert/strict'
import { stateStore, type Local } from '../src/store.ts'

test('写入失败不污染缓存，也不阻断下一次编辑', async () => {
  let saved: Local | undefined
  let fail = false
  const store = stateStore({
    load: async () => saved,
    save: async (state) => {
      if (fail) throw new Error('quota')
      saved = structuredClone(state)
    },
  })

  await store.read()
  const bump = (state: Local): Local => ({ ...state, revision: state.revision + 1 })
  fail = true
  await assert.rejects(store.update(bump))
  fail = false
  await Promise.all([store.update(bump), store.update(bump)])

  assert.equal((await store.read()).revision, 2)
})

test('只接受扩展内部的新标签页消息', async () => {
  let listener: Parameters<typeof chrome.runtime.onMessage.addListener>[0] | undefined
  let saved: Local | undefined
  globalThis.chrome = {
    runtime: {
      id: 'extension-id',
      getURL: (path: string) => `chrome-extension://extension-id/${path}`,
      onMessage: {
        addListener: (value: Parameters<typeof chrome.runtime.onMessage.addListener>[0]) => {
          listener = value
        },
      },
    },
    storage: {
      local: {
        get: async () => ({ state: saved }),
        set: async ({ state }: { state: Local }) => { saved = structuredClone(state) },
        setAccessLevel: async () => {},
      },
    },
  } as unknown as typeof chrome

  await import('../src/background.ts')
  assert.ok(listener)

  const send = (sender: chrome.runtime.MessageSender) => new Promise<unknown>((resolve) => {
    assert.equal(listener?.({ kind: 'read' }, sender, resolve), true)
  })
  const accepted = await send({ id: 'extension-id', url: 'chrome://newtab/' })
  const rejected = await send({ id: 'extension-id', url: 'https://example.com/' })

  assert.deepEqual(Object.keys(accepted as object).sort(), ['doc', 'ok', 'revision'])
  assert.equal((accepted as { ok?: boolean }).ok, true)
  assert.equal((accepted as { revision?: number }).revision, 0)
  assert.equal((accepted as { doc?: { groups?: unknown[] } }).doc?.groups?.length, 1)
  assert.deepEqual(rejected, { ok: false, error: '请求无效' })
})
