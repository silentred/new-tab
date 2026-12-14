import test from 'node:test'
import assert from 'node:assert/strict'
import { initial } from '@newtab/shared'
import {
  createSyncScheduler,
  finish,
  intent,
  permissionRevoked,
  reconcileSnapshot,
  watchSync,
} from '../src/sync.ts'
import { stateStore, type Local } from '../src/store.ts'

test('local pending work wins and stale cloud results cannot overwrite newer edits', () => {
  const at = '2026-12-13T00:00:00.000Z'
  const state: Local = {
    doc: initial(at),
    revision: 1,
    pending: false,
    binding: { id: 'a', base: 'https://a.test', token: 'fake', etag: '"1"', lastSync: at },
  }
  const newer: Local = { ...state, revision: 2, pending: true }
  const found = { kind: 'found' as const, doc: initial(at), etag: '"2"' }

  assert.equal(intent(state), 'pull')
  assert.equal(intent(structuredClone(newer)), 'push')
  assert.equal(intent({ ...newer, issue: 'auth' }), 'idle')
  assert.deepEqual(finish(newer, state, found, at), newer)
  assert.equal(finish({ ...newer, revision: 3 }, newer, { kind: 'uploaded', etag: '"3"' }, at).pending, true)
  assert.equal(finish(newer, newer, { kind: 'uploaded', etag: '"3"' }, at).pending, false)
  assert.deepEqual(finish({ ...state, binding: undefined }, state, found, at), { ...state, binding: undefined })
  assert.deepEqual(finish(state, state, { kind: 'unchanged' }, at).doc, state.doc)
  assert.equal(finish(state, state, { kind: 'missing' }, at).issue, 'invalid')
})

function memoryStore(initialState: Local) {
  let saved = structuredClone(initialState)
  return {
    store: stateStore({
      load: async () => structuredClone(saved),
      save: async (next) => { saved = structuredClone(next) },
    }),
    saved: () => structuredClone(saved),
  }
}

test('local HTTP sync checks and revokes only its own host permission', async () => {
  const at = '2026-12-13T00:00:00.000Z'
  const memory = memoryStore({
    doc: initial(at), revision: 1, pending: true,
    binding: { id: 'local', base: 'http://127.0.0.1:8787', token: 'fake', etag: '"1"', lastSync: at },
  })
  const origins = ['http://127.0.0.1/*']
  const scheduler = createSyncScheduler({
    store: memory.store,
    contains: async (permission) => permission.origins?.[0] === origins[0],
    send: async () => new Response(null, { status: 204, headers: { ETag: '"2"' } }),
    now: () => at,
  })
  await scheduler.requestSync()
  assert.equal(memory.saved().pending, false)
  assert.equal(permissionRevoked(memory.saved(), ['https://127.0.0.1/*']).issue, undefined)
  assert.equal(permissionRevoked(memory.saved(), origins).issue, 'auth')
})

test('an edit during an upload schedules one serialized follow-up upload', async () => {
  const at = '2026-12-13T00:00:00.000Z'
  const memory = memoryStore({
    doc: initial(at),
    revision: 1,
    pending: true,
    binding: { id: 'a', base: 'https://a.test', token: 'fake', etag: '"1"', lastSync: at },
  })
  let releaseFirst: ((response: Response) => void) | undefined
  let firstStarted: (() => void) | undefined
  const started = new Promise<void>((resolve) => { firstStarted = resolve })
  let calls = 0
  let active = 0
  let maximumActive = 0
  const send: typeof fetch = async () => {
    calls += 1
    active += 1
    maximumActive = Math.max(maximumActive, active)
    const response = calls === 1
      ? await new Promise<Response>((resolve) => { releaseFirst = resolve; firstStarted?.() })
      : new Response(null, { status: 204, headers: { ETag: '"3"' } })
    active -= 1
    return response
  }
  const scheduler = createSyncScheduler({
    store: memory.store,
    send,
    contains: async () => true,
    now: () => '2026-12-13T00:01:00.000Z',
  })

  const first = scheduler.requestSync()
  await started
  await memory.store.update((state) => ({ ...state, revision: 2, pending: true }))
  const followUp = scheduler.requestSync()
  releaseFirst?.(new Response(null, { status: 204, headers: { ETag: '"2"' } }))
  await Promise.all([first, followUp])

  assert.equal(calls, 2)
  assert.equal(maximumActive, 1)
  assert.equal(memory.saved().pending, false)
  assert.equal(memory.saved().binding?.etag, '"3"')
})

test('persisted pending work retries after a scheduler restart', async () => {
  const at = '2026-12-13T00:00:00.000Z'
  const memory = memoryStore({
    doc: initial(at),
    revision: 4,
    pending: true,
    binding: { id: 'a', base: 'https://a.test', token: 'fake', etag: '"4"', lastSync: at },
  })
  const offline = createSyncScheduler({
    store: memory.store,
    send: async () => { throw new TypeError('offline') },
    contains: async () => true,
    now: () => at,
  })

  await offline.requestSync()
  assert.equal(memory.saved().pending, true)
  assert.equal(memory.saved().issue, 'network')

  let uploads = 0
  const restarted = createSyncScheduler({
    store: memory.store,
    send: async () => {
      uploads += 1
      return new Response(null, { status: 204, headers: { ETag: '"5"' } })
    },
    contains: async () => true,
    now: () => '2026-12-13T00:02:00.000Z',
  })
  await restarted.requestSync()

  assert.equal(uploads, 1)
  assert.equal(memory.saved().pending, false)
  assert.equal(memory.saved().issue, undefined)
})

test('permission revocation invalidates an in-flight result and preserves auth pause', async () => {
  const at = '2026-12-13T00:00:00.000Z'
  const memory = memoryStore({
    doc: initial(at),
    revision: 7,
    pending: true,
    binding: { id: 'a', base: 'https://a.test', token: 'fake', etag: '"7"', lastSync: at },
  })
  let rejectUpload: ((error: Error) => void) | undefined
  let uploadStarted: (() => void) | undefined
  const started = new Promise<void>((resolve) => { uploadStarted = resolve })
  const scheduler = createSyncScheduler({
    store: memory.store,
    send: async () => new Promise<Response>((_resolve, reject) => {
      rejectUpload = reject
      uploadStarted?.()
    }),
    contains: async () => true,
    now: () => at,
  })

  const running = scheduler.requestSync()
  await started
  await memory.store.update((state) => permissionRevoked(state, ['https://a.test/*']))
  const revoked = memory.saved()
  const staleSuccess = finish(
    revoked,
    { ...revoked, revision: 7, issue: undefined },
    { kind: 'uploaded', etag: '"8"' },
    at,
  )
  assert.deepEqual(staleSuccess, revoked)
  rejectUpload?.(new TypeError('offline'))
  await running

  assert.equal(memory.saved().revision, 8)
  assert.equal(memory.saved().issue, 'auth')
  assert.equal(memory.saved().pending, true)
  assert.equal(memory.saved().binding?.etag, '"7"')
})

test('storage failures stay contained and a paused scheduler can resume', async () => {
  const at = '2026-12-13T00:00:00.000Z'
  let saved: Local = {
    doc: initial(at),
    revision: 1,
    pending: true,
    binding: { id: 'a', base: 'https://a.test', token: 'fake', etag: '"1"', lastSync: at },
  }
  let failLoad = true
  let failSave = true
  const store = stateStore({
    load: async () => {
      if (failLoad) {
        failLoad = false
        throw new Error('read failed')
      }
      return structuredClone(saved)
    },
    save: async (next) => {
      if (failSave) throw new Error('save failed')
      saved = structuredClone(next)
    },
  })
  let failNetwork = true
  let uploads = 0
  const scheduler = createSyncScheduler({
    store,
    send: async () => {
      uploads += 1
      if (failNetwork) throw new TypeError('offline')
      return new Response(null, { status: 204, headers: { ETag: '"2"' } })
    },
    contains: async () => true,
    now: () => at,
  })

  const failedRead = scheduler.requestSync()
  const resume = await scheduler.pause()
  await assert.doesNotReject(failedRead)
  resume()

  await assert.doesNotReject(scheduler.requestSync())
  assert.equal(uploads, 1)
  failSave = false
  failNetwork = false
  await scheduler.requestSync()
  assert.equal(uploads, 2)
  assert.equal(saved.pending, false)
})

test('binding pause waits for the active request and resumes queued sync once', async () => {
  const at = '2026-12-13T00:00:00.000Z'
  const memory = memoryStore({
    doc: initial(at),
    revision: 1,
    pending: false,
    binding: { id: 'a', base: 'https://a.test', token: 'fake', etag: '"1"', lastSync: at },
  })
  let releaseRead: ((response: Response) => void) | undefined
  let readStarted: (() => void) | undefined
  const started = new Promise<void>((resolve) => { readStarted = resolve })
  let reads = 0
  const scheduler = createSyncScheduler({
    store: memory.store,
    send: async () => {
      reads += 1
      if (reads === 1) return new Promise<Response>((resolve) => { releaseRead = resolve; readStarted?.() })
      return new Response(null, { status: 304 })
    },
    contains: async () => true,
    now: () => '2026-12-13T00:03:00.000Z',
  })

  void scheduler.requestSync()
  await started
  let paused = false
  const pause = scheduler.pause().then((resume) => { paused = true; return resume })
  await Promise.resolve()
  assert.equal(paused, false)
  releaseRead?.(new Response(null, { status: 304 }))
  const resume = await pause
  assert.equal(reads, 1)
  await scheduler.requestSync()
  assert.equal(reads, 1)
  resume()
  await scheduler.whenIdle()
  assert.equal(reads, 2)
})

test('background responds after local save while its single upload continues', async () => {
  const at = '2026-12-13T00:00:00.000Z'
  let saved: Local = {
    doc: initial(at),
    revision: 1,
    pending: false,
    binding: { id: 'a', base: 'https://a.test', token: 'fake', etag: '"1"', lastSync: at },
  }
  let message: Parameters<typeof chrome.runtime.onMessage.addListener>[0] | undefined
  let connect: ((port: chrome.runtime.Port) => void) | undefined
  let storageChanged: ((changes: Record<string, chrome.storage.StorageChange>, areaName: string) => void) | undefined
  let permissionRemoved: ((permissions: chrome.permissions.Permissions) => void) | undefined
  let releaseUpload: ((response: Response) => void) | undefined
  let uploads = 0
  globalThis.fetch = (async () => {
    uploads += 1
    return new Promise<Response>((resolve) => { releaseUpload = resolve })
  }) as typeof fetch
  globalThis.chrome = {
    runtime: {
      id: 'extension-id',
      getURL: (path: string) => `chrome-extension://extension-id/${path}`,
      onMessage: { addListener: (listener: Parameters<typeof chrome.runtime.onMessage.addListener>[0]) => { message = listener } },
      onConnect: { addListener: (listener: (port: chrome.runtime.Port) => void) => { connect = listener } },
    },
    storage: {
      local: {
        get: async () => ({ state: structuredClone(saved) }),
        set: async ({ state }: { state: Local }) => { saved = structuredClone(state) },
        setAccessLevel: async () => {},
      },
      onChanged: { addListener: (listener: typeof storageChanged) => { storageChanged = listener } },
    },
    permissions: {
      contains: async () => true,
      onRemoved: { addListener: (listener: typeof permissionRemoved) => { permissionRemoved = listener } },
    },
  } as unknown as typeof chrome

  await import(`../src/background.ts?sync=${Date.now()}`)
  assert.ok(message)
  const response = await new Promise<{ ok: boolean; revision?: number }>((resolve) => {
    message?.(
      { kind: 'edit', action: { kind: 'group', id: 'work', name: '工作' } },
      { id: 'extension-id', url: 'chrome://newtab/' },
      resolve,
    )
  })
  await new Promise((resolve) => setImmediate(resolve))

  assert.equal(response.ok, true)
  assert.equal(response.revision, 2)
  assert.equal(saved.pending, true)
  assert.equal(uploads, 1)

  releaseUpload?.(new Response(null, { status: 204, headers: { ETag: '"2"' } }))
  for (let attempt = 0; attempt < 10 && saved.pending; attempt += 1) {
    await new Promise((resolve) => setImmediate(resolve))
  }
  assert.equal(saved.pending, false)
  assert.equal(saved.binding?.etag, '"2"')

  assert.ok(permissionRemoved)
  permissionRemoved({ origins: ['https://a.test/*'] })
  for (let attempt = 0; attempt < 10 && saved.issue !== 'auth'; attempt += 1) {
    await new Promise((resolve) => setImmediate(resolve))
  }
  assert.equal(saved.issue, 'auth')

  assert.ok(connect)
  assert.ok(storageChanged)
  const outgoing: unknown[] = []
  let receive: ((message: unknown) => void) | undefined
  const port = {
    name: 'settings',
    sender: { id: 'extension-id', url: 'chrome-extension://extension-id/settings.html' },
    postMessage: (value: unknown) => { outgoing.push(value) },
    onMessage: { addListener: (listener: (message: unknown) => void) => { receive = listener } },
    onDisconnect: { addListener: () => {} },
  } as unknown as chrome.runtime.Port
  connect(port)
  receive?.({ kind: 'status' })
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(outgoing.at(-1), {
    kind: 'status',
    enabled: true,
    pending: false,
    issue: 'auth',
    lastSync: saved.binding?.lastSync,
  })
  receive?.({ kind: 'configuration' })
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(outgoing.at(-1), { kind: 'configuration', base: 'https://a.test' })

  const pending = { ...saved, issue: undefined, pending: true }
  storageChanged({ state: { oldValue: saved, newValue: pending } }, 'local')
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(outgoing.at(-1), {
    kind: 'status',
    enabled: true,
    pending: true,
    lastSync: saved.binding?.lastSync,
    live: true,
  })
})

test('active page triggers sync on focus and online until it unmounts', () => {
  const target = new EventTarget()
  let triggers = 0
  const stop = watchSync(target, () => { triggers += 1 })

  target.dispatchEvent(new Event('focus'))
  target.dispatchEvent(new Event('online'))
  assert.equal(triggers, 2)

  stop()
  target.dispatchEvent(new Event('focus'))
  assert.equal(triggers, 2)
})

test('authoritative storage reread can display a cancelled lower revision', () => {
  const newer = { doc: initial('2026-12-13T01:00:00.000Z'), revision: 5 }
  const rolledBack = { doc: initial('2026-12-13T00:00:00.000Z'), revision: 4 }

  assert.equal(reconcileSnapshot(newer, rolledBack, false), newer)
  assert.equal(reconcileSnapshot(newer, rolledBack, true), rolledBack)
})
