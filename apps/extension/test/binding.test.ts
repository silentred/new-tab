import test from 'node:test'
import assert from 'node:assert/strict'
import { initial } from '@newtab/shared'
import { CloudError } from '../src/cloud.ts'
import { compare, confirm, disconnect } from '../src/binding.ts'
import type { Local } from '../src/store.ts'

const hasCode = (code: CloudError['code']) =>
  (error: unknown) => error instanceof CloudError && error.code === code

test('confirmation rejects changed local or cloud snapshots', () => {
  const doc = initial('2026-12-12T00:00:00.000Z')
  const state = { doc, revision: 1, pending: false }
  const found = { kind: 'found' as const, doc: structuredClone(doc), etag: '"1"' }
  const view = compare(state, found)

  assert.deepEqual(view.remote, {
    groups: 1,
    sites: 0,
    updatedAt: '2026-12-12T00:00:00.000Z',
  })
  assert.equal(compare(state, { kind: 'missing' }).remote, null)
  assert.throws(() => confirm({ ...state, revision: 2 }, view, found, 'pull'), hasCode('stale'))
  assert.throws(() => confirm(state, view, { ...found, etag: '"2"' }, 'push'), hasCode('stale'))
})

test('pull requires a cloud snapshot and returns only the confirmed document', () => {
  const doc = initial('2026-12-12T00:00:00.000Z')
  const state = { doc, revision: 1, pending: false }
  const found = { kind: 'found' as const, doc: structuredClone(doc), etag: '"1"' }

  assert.throws(
    () => confirm(state, compare(state, { kind: 'missing' }), { kind: 'missing' }, 'pull'),
    hasCode('invalid'),
  )
  assert.deepEqual(confirm(state, compare(state, found), found, 'pull'), found.doc)
  assert.deepEqual(confirm(state, compare(state, found), found, 'push'), state.doc)
})

test('disconnect removes credentials and issue while preserving documents', () => {
  const doc = initial('2026-12-12T00:00:00.000Z')
  const backup = initial('2026-12-11T00:00:00.000Z')
  const off = disconnect({
    doc,
    backup,
    revision: 4,
    pending: true,
    issue: 'auth',
    binding: {
      id: 'old',
      base: 'https://a.test',
      token: 'fake',
      etag: '"1"',
      lastSync: doc.updatedAt,
    },
  })

  assert.equal(off.binding, undefined)
  assert.equal(off.issue, undefined)
  assert.deepEqual(off.doc, doc)
  assert.deepEqual(off.backup, backup)
  assert.equal(off.revision, 5)
  assert.equal(off.pending, false)
})

type PortHarness = {
  port: chrome.runtime.Port
  send: (message: unknown) => void
  disconnect: () => void
  next: () => Promise<unknown>
}

function portHarness(url = 'chrome-extension://extension-id/settings.html'): PortHarness {
  const messages: unknown[] = []
  const waiters: Array<(message: unknown) => void> = []
  const messageListeners: Array<(message: unknown, port: chrome.runtime.Port) => void> = []
  const disconnectListeners: Array<(port: chrome.runtime.Port) => void> = []
  let disconnected = false
  const port = {
    name: 'settings',
    sender: { id: 'extension-id', url },
    postMessage(message: unknown) {
      if (disconnected) throw new Error('disconnected port')
      const waiter = waiters.shift()
      if (waiter) waiter(message)
      else messages.push(message)
    },
    onMessage: {
      addListener(listener: (message: unknown, port: chrome.runtime.Port) => void) {
        messageListeners.push(listener)
      },
    },
    onDisconnect: {
      addListener(listener: (port: chrome.runtime.Port) => void) {
        disconnectListeners.push(listener)
      },
    },
  } as unknown as chrome.runtime.Port
  return {
    port,
    send: (message) => { for (const listener of messageListeners) listener(message, port) },
    disconnect: () => {
      disconnected = true
      for (const listener of disconnectListeners) listener(port)
    },
    next: () => messages.length > 0
      ? Promise.resolve(messages.shift())
      : new Promise((resolve) => waiters.push(resolve)),
  }
}

test('settings session blocks stale pushes and keeps binding metadata through local edits', async () => {
  const doc = initial('2026-12-12T00:00:00.000Z')
  let saved: Local = {
    doc,
    revision: 1,
    pending: false,
    backup: initial('2026-12-10T00:00:00.000Z'),
    binding: {
      id: 'old-id',
      base: 'https://old.test',
      token: 'old-secret',
      etag: '"old"',
      lastSync: '2026-12-11T00:00:00.000Z',
    },
  }
  let connect: ((port: chrome.runtime.Port) => void) | undefined
  let message: Parameters<typeof chrome.runtime.onMessage.addListener>[0] | undefined
  const requests: Request[] = []
  let continueBindRead: ((response: Response) => void) | undefined
  let bindReadStarted: (() => void) | undefined
  const reading = new Promise<void>((resolve) => { bindReadStarted = resolve })
  globalThis.fetch = (async (input, init) => {
    const request = new Request(input, init)
    requests.push(request)
    if (request.method === 'PUT') {
      return new Response(null, { status: 204, headers: { ETag: '"new"' } })
    }
    if (requests.filter((value) => value.method === 'GET').length === 2) {
      bindReadStarted?.()
      return new Promise<Response>((resolve) => { continueBindRead = resolve })
    }
    return Response.json(doc, { headers: { ETag: '"cloud"' } })
  }) as typeof fetch
  globalThis.chrome = {
    runtime: {
      id: 'extension-id',
      getURL: (path: string) => `chrome-extension://extension-id/${path}`,
      onConnect: { addListener: (listener: (port: chrome.runtime.Port) => void) => { connect = listener } },
      onMessage: { addListener: (listener: Parameters<typeof chrome.runtime.onMessage.addListener>[0]) => { message = listener } },
    },
    storage: {
      local: {
        get: async () => ({ state: structuredClone(saved) }),
        set: async ({ state }: { state: Local }) => { saved = structuredClone(state) },
        setAccessLevel: async () => {},
      },
    },
    permissions: { contains: async () => true },
  } as unknown as typeof chrome

  await import('../src/background.ts')
  assert.ok(connect)
  assert.ok(message)
  const channel = portHarness()
  connect(channel.port)
  channel.send({ kind: 'preview', candidate: { base: 'https://new.test', token: 'new-secret' } })
  const compared = await channel.next() as { kind: string; session: string }
  assert.equal(compared.kind, 'compared')
  assert.equal(JSON.stringify(compared).includes('secret'), false)

  channel.send({ kind: 'bind', direction: 'push', session: compared.session })
  await reading
  await new Promise<unknown>((resolve) => {
    message?.(
      { kind: 'edit', action: { kind: 'group', id: 'local-group', name: '本地修改' } },
      { id: 'extension-id', url: 'chrome://newtab/' },
      resolve,
    )
  })
  continueBindRead?.(Response.json(doc, { headers: { ETag: '"cloud"' } }))
  const stale = await channel.next() as { kind: string; code: string }
  assert.deepEqual(stale, { kind: 'error', code: 'stale' })
  const refreshed = await channel.next() as { kind: string }
  assert.equal(refreshed.kind, 'compared')
  assert.equal(requests.filter((request) => request.method === 'PUT').length, 0)
  assert.equal(requests.filter((request) => request.url.startsWith('https://old.test')).length, 0)
  assert.equal(saved.pending, true)
  assert.equal(saved.binding?.etag, '"old"')
  assert.equal(saved.binding?.token, 'old-secret')
  assert.ok(saved.backup)

  channel.send({ kind: 'cancel' })
  await channel.next()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(requests.filter((request) => request.url.startsWith('https://old.test')).length, 1)
  assert.equal(requests.filter((request) => request.url.startsWith('https://old.test') && request.method === 'PUT').length, 1)
})

test('a new settings port invalidates the previous comparison', async () => {
  const doc = initial('2026-12-12T00:00:00.000Z')
  let saved: Local = { doc, revision: 0, pending: false }
  let connect: ((port: chrome.runtime.Port) => void) | undefined
  let puts = 0
  globalThis.fetch = (async (input, init) => {
    const request = new Request(input, init)
    if (request.method === 'PUT') puts += 1
    return request.method === 'PUT'
      ? new Response(null, { status: 204, headers: { ETag: '"next"' } })
      : Response.json(doc, { headers: { ETag: '"remote"' } })
  }) as typeof fetch
  globalThis.chrome = {
    runtime: {
      id: 'extension-id',
      getURL: (path: string) => `chrome-extension://extension-id/${path}`,
      onConnect: { addListener: (listener: (port: chrome.runtime.Port) => void) => { connect = listener } },
      onMessage: { addListener: () => {} },
    },
    storage: {
      local: {
        get: async () => ({ state: structuredClone(saved) }),
        set: async ({ state }: { state: Local }) => { saved = structuredClone(state) },
        setAccessLevel: async () => {},
      },
    },
  } as unknown as typeof chrome

  await import(`../src/background.ts?ports=${Date.now()}`)
  assert.ok(connect)
  const first = portHarness()
  const second = portHarness()
  connect(first.port)
  connect(second.port)
  first.send({ kind: 'preview', candidate: { base: 'https://first.test', token: 'first-secret' } })
  const old = await first.next() as { session: string }
  second.send({ kind: 'preview', candidate: { base: 'https://second.test', token: 'second-secret' } })
  await second.next()
  first.send({ kind: 'bind', direction: 'push', session: old.session })

  assert.deepEqual(await first.next(), { kind: 'error', code: 'stale' })
  assert.equal(puts, 0)
})

test('disconnecting a settings port ignores its late preview response', async () => {
  const doc = initial('2026-12-12T00:00:00.000Z')
  let connect: ((port: chrome.runtime.Port) => void) | undefined
  let finishRead: ((response: Response) => void) | undefined
  let readStarted: (() => void) | undefined
  const reading = new Promise<void>((resolve) => { readStarted = resolve })
  globalThis.fetch = (async () => {
    readStarted?.()
    return new Promise<Response>((resolve) => { finishRead = resolve })
  }) as typeof fetch
  globalThis.chrome = {
    runtime: {
      id: 'extension-id',
      getURL: (path: string) => `chrome-extension://extension-id/${path}`,
      onConnect: { addListener: (listener: (port: chrome.runtime.Port) => void) => { connect = listener } },
      onMessage: { addListener: () => {} },
    },
    storage: {
      local: {
        get: async () => ({ state: { doc, revision: 0, pending: false } }),
        set: async () => {},
        setAccessLevel: async () => {},
      },
    },
  } as unknown as typeof chrome

  await import(`../src/background.ts?disconnect=${Date.now()}`)
  assert.ok(connect)
  const channel = portHarness()
  connect(channel.port)
  channel.send({ kind: 'preview', candidate: { base: 'https://new.test', token: 'secret' } })
  await reading
  channel.disconnect()
  finishRead?.(Response.json(doc, { headers: { ETag: '"remote"' } }))
  await new Promise((resolve) => setTimeout(resolve, 0))
})

test('cancelled PUT preserves the prior binding and cannot invalidate a superseding port', async () => {
  const doc = initial('2026-12-12T00:00:00.000Z')
  let saved: Local = {
    doc,
    revision: 2,
    pending: true,
    binding: {
      id: 'old-id',
      base: 'https://old.test',
      token: 'old-secret',
      etag: '"old"',
      lastSync: '2026-12-11T00:00:00.000Z',
    },
  }
  let connect: ((port: chrome.runtime.Port) => void) | undefined
  let finishPut: ((response: Response) => void) | undefined
  let putStarted: (() => void) | undefined
  const writing = new Promise<void>((resolve) => { putStarted = resolve })
  globalThis.fetch = (async (input, init) => {
    const request = new Request(input, init)
    if (request.method === 'PUT') {
      putStarted?.()
      return new Promise<Response>((resolve) => { finishPut = resolve })
    }
    return Response.json(doc, { headers: { ETag: '"cloud"' } })
  }) as typeof fetch
  globalThis.chrome = {
    runtime: {
      id: 'extension-id',
      getURL: (path: string) => `chrome-extension://extension-id/${path}`,
      onConnect: { addListener: (listener: (port: chrome.runtime.Port) => void) => { connect = listener } },
      onMessage: { addListener: () => {} },
    },
    storage: {
      local: {
        get: async () => ({ state: structuredClone(saved) }),
        set: async ({ state }: { state: Local }) => { saved = structuredClone(state) },
        setAccessLevel: async () => {},
      },
    },
  } as unknown as typeof chrome

  await import(`../src/background.ts?cancel-put=${Date.now()}`)
  assert.ok(connect)
  const first = portHarness()
  const second = portHarness()
  connect(first.port)
  connect(second.port)
  first.send({ kind: 'preview', candidate: { base: 'https://first.test', token: 'first-secret' } })
  const firstView = await first.next() as { session: string }
  first.send({ kind: 'bind', direction: 'push', session: firstView.session })
  await writing
  first.send({ kind: 'cancel' })
  second.send({ kind: 'preview', candidate: { base: 'https://second.test', token: 'second-secret' } })
  const secondView = await second.next() as { session: string }
  finishPut?.(new Response(null, { status: 204, headers: { ETag: '"first-write"' } }))
  await new Promise((resolve) => setTimeout(resolve, 0))
  second.send({ kind: 'bind', direction: 'pull', session: secondView.session })

  assert.deepEqual(await second.next(), {
    kind: 'status',
    enabled: true,
    pending: false,
    lastSync: saved.binding?.lastSync,
  })
  assert.equal(saved.revision, 3)
  assert.equal(saved.backup?.updatedAt, doc.updatedAt)
  assert.equal(saved.binding?.base, 'https://second.test')
})

test('cancel during pull persistence restores the prior state before queued status reads', async () => {
  const local = initial('2026-12-12T00:00:00.000Z')
  const remote = initial('2026-12-13T00:00:00.000Z')
  const prior: Local = {
    doc: local,
    revision: 4,
    pending: true,
    binding: {
      id: 'old-id',
      base: 'https://old.test',
      token: 'old-secret',
      etag: '"old"',
      lastSync: '2026-12-11T00:00:00.000Z',
    },
  }
  let saved = structuredClone(prior)
  let connect: ((port: chrome.runtime.Port) => void) | undefined
  let finishSave: (() => void) | undefined
  let saveStarted: (() => void) | undefined
  const saving = new Promise<void>((resolve) => { saveStarted = resolve })
  let candidateWrites = 0
  globalThis.fetch = (async () => Response.json(remote, { headers: { ETag: '"remote"' } })) as typeof fetch
  globalThis.chrome = {
    runtime: {
      id: 'extension-id',
      getURL: (path: string) => `chrome-extension://extension-id/${path}`,
      onConnect: { addListener: (listener: (port: chrome.runtime.Port) => void) => { connect = listener } },
      onMessage: { addListener: () => {} },
    },
    storage: {
      local: {
        get: async () => ({ state: structuredClone(saved) }),
        set: async ({ state }: { state: Local }) => {
          if (state.binding?.base === 'https://new.test') {
            candidateWrites += 1
            saveStarted?.()
            await new Promise<void>((resolve) => { finishSave = resolve })
          }
          saved = structuredClone(state)
        },
        setAccessLevel: async () => {},
      },
    },
  } as unknown as typeof chrome

  await import(`../src/background.ts?cancel-save=${Date.now()}`)
  assert.ok(connect)
  const channel = portHarness()
  connect(channel.port)
  channel.send({ kind: 'preview', candidate: { base: 'https://new.test', token: 'new-secret' } })
  const view = await channel.next() as { session: string }
  channel.send({ kind: 'bind', direction: 'pull', session: view.session })
  await saving
  channel.send({ kind: 'cancel' })
  finishSave?.()

  assert.deepEqual(await channel.next(), {
    kind: 'status',
    enabled: true,
    pending: true,
    lastSync: '2026-12-11T00:00:00.000Z',
  })
  assert.equal(candidateWrites, 1)
  assert.deepEqual(saved, prior)
  channel.send({ kind: 'configuration' })
  assert.deepEqual(await channel.next(), { kind: 'configuration', base: 'https://old.test' })
})

test('status reports storage failures as structured service errors', async () => {
  let connect: ((port: chrome.runtime.Port) => void) | undefined
  globalThis.chrome = {
    runtime: {
      id: 'extension-id',
      getURL: (path: string) => `chrome-extension://extension-id/${path}`,
      onConnect: { addListener: (listener: (port: chrome.runtime.Port) => void) => { connect = listener } },
      onMessage: { addListener: () => {} },
    },
    storage: {
      local: {
        get: async () => { throw new Error('storage unavailable') },
        set: async () => {},
        setAccessLevel: async () => {},
      },
    },
  } as unknown as typeof chrome

  await import(`../src/background.ts?status-failure=${Date.now()}`)
  assert.ok(connect)
  const channel = portHarness()
  connect(channel.port)
  channel.send({ kind: 'status' })

  assert.deepEqual(await Promise.race([
    channel.next(),
    new Promise((resolve) => setTimeout(() => resolve('timeout'), 100)),
  ]), { kind: 'error', code: 'service' })
})

test('pull commits cloud document, local backup, and new binding in one state write', async () => {
  const local = initial('2026-12-12T00:00:00.000Z')
  const remote = initial('2026-12-13T00:00:00.000Z')
  let saved: Local = { doc: local, revision: 2, pending: true }
  let writes = 0
  let connect: ((port: chrome.runtime.Port) => void) | undefined
  globalThis.fetch = (async () => Response.json(remote, { headers: { ETag: '"remote"' } })) as typeof fetch
  globalThis.chrome = {
    runtime: {
      id: 'extension-id',
      getURL: (path: string) => `chrome-extension://extension-id/${path}`,
      onConnect: { addListener: (listener: (port: chrome.runtime.Port) => void) => { connect = listener } },
      onMessage: { addListener: () => {} },
    },
    storage: {
      local: {
        get: async () => ({ state: structuredClone(saved) }),
        set: async ({ state }: { state: Local }) => {
          writes += 1
          saved = structuredClone(state)
        },
        setAccessLevel: async () => {},
      },
    },
  } as unknown as typeof chrome

  await import(`../src/background.ts?pull=${Date.now()}`)
  assert.ok(connect)
  const channel = portHarness()
  connect(channel.port)
  channel.send({ kind: 'preview', candidate: { base: 'https://new.test', token: 'new-secret' } })
  const compared = await channel.next() as { session: string }
  channel.send({ kind: 'bind', direction: 'pull', session: compared.session })
  const status = await channel.next()

  assert.deepEqual(status, {
    kind: 'status',
    enabled: true,
    pending: false,
    lastSync: saved.binding?.lastSync,
  })
  assert.equal(writes, 1)
  assert.deepEqual(saved.doc, remote)
  assert.deepEqual(saved.backup, local)
  assert.equal(saved.revision, 3)
  assert.equal(saved.binding?.etag, '"remote"')
  assert.equal(JSON.stringify(status).includes('secret'), false)
})
