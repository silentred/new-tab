import test from 'node:test'
import assert from 'node:assert/strict'

import { EMPTY_CODE, MAX_BYTES, initial } from '@newtab/shared'

import { CloudError, cloud, endpoint } from '../src/cloud.ts'

const credentials = { base: 'https://a.test', token: 'fake' }

function assertCode(code: CloudError['code']) {
  return (error: unknown) => error instanceof CloudError && error.code === code
}

test('rejects unsafe endpoints and normalizes safe deployment paths', () => {
  for (const value of [
    'http://a.test',
    'http://localhost.example:8787',
    'http://127.0.0.1.example:8787',
    'http://192.168.1.10:8787',
    'http://0.0.0.0:8787',
    'http://localhost@remote.test',
    'http://user:pass@localhost:8787',
    'http://127.0.0.1:8787/?token=x',
    'https://u:p@a.test',
    'https://a.test/?secret=x',
    'https://a.test/#secret',
  ]) {
    assert.throws(() => endpoint(value), assertCode('invalid'))
  }

  assert.equal(endpoint('  https://a.test/prefix///  '), 'https://a.test/prefix')
})

test('local HTTP endpoints keep their protocol and port for authenticated requests', async () => {
  for (const host of ['localhost', '127.0.0.1']) {
    const base = `http://${host}:8787`
    assert.equal(endpoint(base + '/'), base)
    const api = cloud({ ...credentials, base }, async (input, init) => {
      const request = new Request(input, init)
      assert.equal(request.url, base + '/v1/bookmarks')
      assert.equal(request.headers.get('Authorization'), 'Bearer fake')
      assert.equal(request.redirect, 'error')
      return Response.json({ code: EMPTY_CODE }, { status: 404 })
    })
    assert.deepEqual(await api.read(), { kind: 'missing' })
  }
})

test('only the agreed error code represents an empty bucket', async () => {
  const empty = cloud(credentials, async () =>
    Response.json({ code: EMPTY_CODE }, { status: 404 }),
  )
  assert.deepEqual(await empty.read(), { kind: 'missing' })

  await assert.rejects(
    cloud(credentials, async () => new Response(null, { status: 404 })).read(),
    assertCode('service'),
  )
})

test('uses distinct conditions for create, update, and ordinary writes', async () => {
  const calls: Request[] = []
  const api = cloud(credentials, async (input, init) => {
    calls.push(new Request(input, init))
    return new Response(null, { status: 204, headers: { ETag: '"v2"' } })
  })
  const doc = initial(new Date().toISOString())

  await api.write(doc, null)
  await api.write(doc, '"v1"')
  await api.write(doc)

  assert.equal(calls[0].headers.get('If-None-Match'), '*')
  assert.equal(calls[1].headers.get('If-Match'), '"v1"')
  assert.equal(calls[2].headers.has('If-Match'), false)
  assert.equal(calls[2].url, 'https://a.test/v1/bookmarks')
  assert.ok(calls.every((request) => request.redirect === 'error'))
  assert.ok(calls.every((request) => request.credentials === 'omit'))
  assert.ok(calls.every((request) => request.cache === 'no-store'))
  assert.ok(calls.every((request) => !request.url.includes('fake')))
})

test('reads snapshots and handles conditional reads', async () => {
  const doc = initial('2026-12-12T00:00:00.000Z')
  const calls: Request[] = []
  const api = cloud(credentials, async (input, init) => {
    calls.push(new Request(input, init))
    return new Response(JSON.stringify(doc), {
      status: 200,
      headers: { ETag: '"v1"' },
    })
  })

  assert.deepEqual(await api.read('"old"'), { kind: 'found', doc, etag: '"v1"' })
  assert.equal(calls[0].headers.get('If-None-Match'), '"old"')

  const unchanged = cloud(credentials, async () => new Response(null, { status: 304 }))
  assert.deepEqual(await unchanged.read('"v1"'), { kind: 'unchanged' })
  await assert.rejects(unchanged.read(), assertCode('service'))
})

test('rejects missing etags, invalid documents, and oversized snapshots', async () => {
  await assert.rejects(
    cloud(credentials, async () => Response.json(initial('2026-12-12T00:00:00.000Z'))).read(),
    assertCode('invalid'),
  )
  await assert.rejects(
    cloud(credentials, async () =>
      Response.json({ version: 1 }, { headers: { ETag: '"v1"' } }),
    ).read(),
    assertCode('invalid'),
  )
  await assert.rejects(
    cloud(credentials, async () =>
      new Response('x'.repeat(MAX_BYTES + 1), { headers: { ETag: '"v1"' } }),
    ).read(),
    assertCode('invalid'),
  )
})

test('classifies response and transport failures without exposing response bodies', async () => {
  for (const [status, code] of [
    [401, 'auth'],
    [403, 'auth'],
    [412, 'stale'],
    [500, 'service'],
  ] as const) {
    await assert.rejects(
      cloud(credentials, async () => new Response('secret', { status })).read(),
      (error: unknown) =>
        assertCode(code)(error) && !String((error as Error).message).includes('secret'),
    )
  }

  await assert.rejects(
    cloud(credentials, async () => {
      throw new TypeError('offline')
    }).read(),
    assertCode('network'),
  )
})

test('classifies response body transport failures as network errors', async () => {
  function broken(status: number) {
    return new Response(
      new ReadableStream({
        start(controller) {
          controller.error(new DOMException('aborted', 'AbortError'))
        },
      }),
      { status, headers: status === 200 ? { ETag: '"v1"' } : undefined },
    )
  }

  await assert.rejects(cloud(credentials, async () => broken(404)).read(), assertCode('network'))
  await assert.rejects(cloud(credentials, async () => broken(200)).read(), assertCode('network'))
})

test('times out and cancels a stalled response body', async (t) => {
  const timeout = AbortSignal.timeout
  AbortSignal.timeout = () => timeout(1)
  t.after(() => {
    AbortSignal.timeout = timeout
  })

  let controller: ReadableStreamDefaultController<Uint8Array> | undefined
  let cancelled = false
  const stalled = new ReadableStream<Uint8Array>({
    start(value) {
      controller = value
    },
    cancel() {
      cancelled = true
    },
  })
  const reading = cloud(credentials, async () =>
    new Response(stalled, { headers: { ETag: '"v1"' } }),
  ).read()

  try {
    await assert.rejects(
      Promise.race([
        reading,
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('body read ignored request timeout')), 100),
        ),
      ]),
      assertCode('network'),
    )
    assert.equal(cancelled, true)
  } finally {
    if (!cancelled) controller?.error(new Error('test cleanup'))
  }
})

test('cancels an oversized response before pulling more body data', async () => {
  let pulls = 0
  let cancelled = false
  const oversized = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        pulls += 1
        if (pulls === 1) controller.enqueue(new Uint8Array(MAX_BYTES))
        else if (pulls === 2) controller.enqueue(new Uint8Array(1))
        else controller.close()
      },
      cancel() {
        cancelled = true
      },
    },
    { highWaterMark: 0 },
  )

  await assert.rejects(
    cloud(credentials, async () =>
      new Response(oversized, { headers: { ETag: '"v1"' } }),
    ).read(),
    assertCode('invalid'),
  )
  assert.equal(cancelled, true)
  assert.equal(pulls, 2)
})

test('classifies invalid conditional header values as invalid', async () => {
  const doc = initial('2026-12-12T00:00:00.000Z')
  const api = cloud(credentials, async () => {
    throw new Error('must not send invalid headers')
  })

  await assert.rejects(api.read('"bad\r\ntag"'), assertCode('invalid'))
  await assert.rejects(api.write(doc, '"bad\r\ntag"'), assertCode('invalid'))
})

test('writes encoded documents and requires an etag on a 204 response', async () => {
  const doc = initial('2026-12-12T00:00:00.000Z')
  let request: Request | undefined
  const api = cloud(credentials, async (input, init) => {
    request = new Request(input, init)
    return new Response(null, { status: 204, headers: { ETag: '"v2"' } })
  })

  assert.equal(await api.write(doc, null), '"v2"')
  assert.equal(request?.method, 'PUT')
  assert.equal(request?.headers.get('Authorization'), 'Bearer fake')
  assert.equal(request?.headers.get('Content-Type'), 'application/json')
  assert.equal(await request?.text(), JSON.stringify(doc))
  assert.equal(request?.url, 'https://a.test/v1/bookmarks?mode=initialize')

  await assert.rejects(
    cloud(credentials, async () => new Response(null, { status: 204 })).write(doc),
    assertCode('invalid'),
  )
})
