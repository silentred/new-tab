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
    'https://u:p@a.test',
    'https://a.test/?secret=x',
    'https://a.test/#secret',
  ]) {
    assert.throws(() => endpoint(value), assertCode('invalid'))
  }

  assert.equal(endpoint('  https://a.test/prefix///  '), 'https://a.test/prefix')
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
