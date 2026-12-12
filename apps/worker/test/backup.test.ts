import test from 'node:test'
import assert from 'node:assert/strict'
import { encode, initial } from '@newtab/shared'
import { BACKUP, initialize, KEY } from '../src/objects.ts'

test('备份写入失败不写主对象', async () => {
  const writes: string[] = []
  const body = encode(initial('2026-12-12T00:00:00.000Z'))
  const bucket = {
    get: async () => ({
      httpEtag: '"v1"',
      etag: 'v1',
      text: async () => body,
    }),
    put: async (key: string) => {
      writes.push(key)
      throw new Error('unavailable')
    },
  } as unknown as R2Bucket

  await assert.rejects(initialize(bucket, body, new Headers({ 'If-Match': '"v1"' })))
  assert.deepEqual(writes, [BACKUP])
})

test('已有对象先备份旧内容再以原始 ETag 条件覆盖', async () => {
  const old = encode(initial('2026-12-11T00:00:00.000Z'))
  const nextDoc = initial('2026-12-12T00:00:00.000Z')
  nextDoc.groups[0].name = '主动覆盖'
  const body = encode(nextDoc)
  const writes: Array<{ key: string, value: string, options?: R2PutOptions }> = []
  const bucket = {
    get: async () => ({
      httpEtag: '"v1"',
      etag: 'v1',
      text: async () => old,
    }),
    put: async (key: string, value: string, options?: R2PutOptions) => {
      writes.push({ key, value, options })
      return key === KEY ? { httpEtag: '"v2"' } : { httpEtag: '"backup"' }
    },
  } as unknown as R2Bucket

  const response = await initialize(bucket, body, new Headers({ 'If-Match': '"v1"' }))

  assert.equal(response.status, 204)
  assert.equal(response.headers.get('ETag'), '"v2"')
  assert.deepEqual(writes, [
    { key: BACKUP, value: old, options: undefined },
    { key: KEY, value: body, options: { onlyIf: { etagMatches: 'v1' } } },
  ])
})

test('备份成功后主对象条件写入失败返回 412', async () => {
  const old = encode(initial('2026-12-11T00:00:00.000Z'))
  const body = encode(initial('2026-12-12T00:00:00.000Z'))
  const writes: string[] = []
  const bucket = {
    get: async () => ({
      httpEtag: '"v1"',
      etag: 'v1',
      text: async () => old,
    }),
    put: async (key: string) => {
      writes.push(key)
      return key === BACKUP ? { httpEtag: '"backup"' } : null
    },
  } as unknown as R2Bucket

  const response = await initialize(bucket, body, new Headers({ 'If-Match': '"v1"' }))

  assert.equal(response.status, 412)
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store')
  assert.equal(response.body, null)
  assert.deepEqual(writes, [BACKUP, KEY])
})
