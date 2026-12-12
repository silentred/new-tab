import test from 'node:test'
import assert from 'node:assert/strict'
import { initial, parseDoc, encode, MAX_BYTES } from '../src/index.ts'

test('拒绝未知字段、错误版本、重复 ID、危险链接与超限文档', () => {
  const d = initial('2026-12-12T00:00:00.000Z')
  assert.deepEqual(parseDoc(JSON.parse(encode(d))), d)
  assert.equal(d.groups[0].name, '常用')
  assert.equal(MAX_BYTES, 2097152)
  const g = d.groups[0]
  const site = { id: 'x', name: 'X', url: 'javascript:1', icon: { type: 'text', color: '#303844' } }
  for (const v of [
    { ...d, token: 'x' },
    { ...d, schemaVersion: 2 },
    { ...d, groups: [] },
    { ...d, groups: [g, g] },
    { ...d, groups: [{ ...g, sites: [site] }] },
  ]) {
    assert.throws(() => parseDoc(v))
  }
  g.name = '汉'.repeat(700000)
  assert.throws(() => encode(d), RangeError)
})

test('严格校验每层字段、字符串、时间、颜色、链接和图标联合类型', () => {
  const base = {
    schemaVersion: 1,
    updatedAt: '2026-12-12T10:30:00Z',
    groups: [{
      id: 'g1',
      name: '常用',
      sites: [{
        id: 's1',
        name: 'GitHub',
        url: 'https://github.com/',
        icon: { type: 'text', color: '#303844' },
      }],
    }],
  }
  assert.deepEqual(parseDoc(base), base)

  const invalid = [
    { ...base, updatedAt: 'not-a-date' },
    { ...base, updatedAt: '2026-02-31T10:30:00Z' },
    { ...base, groups: [{ ...base.groups[0], extra: true }] },
    { ...base, groups: [{ ...base.groups[0], name: ' ' }] },
    { ...base, groups: [{ ...base.groups[0], sites: [{ ...base.groups[0].sites[0], extra: true }] }] },
    { ...base, groups: [{ ...base.groups[0], sites: [{ ...base.groups[0].sites[0], id: 'g1' }] }] },
    { ...base, groups: [{ ...base.groups[0], sites: [{ ...base.groups[0].sites[0], url: 'https://user:secret@example.com' }] }] },
    { ...base, groups: [{ ...base.groups[0], sites: [{ ...base.groups[0].sites[0], icon: { type: 'text', color: '#fff' } }] }] },
    { ...base, groups: [{ ...base.groups[0], sites: [{ ...base.groups[0].sites[0], icon: { type: 'text', color: ['#303844'] } }] }] },
    { ...base, groups: [{ ...base.groups[0], sites: [{ ...base.groups[0].sites[0], icon: { type: 'text', color: '#303844', url: 'https://example.com/icon.png' } }] }] },
    { ...base, groups: [{ ...base.groups[0], sites: [{ ...base.groups[0].sites[0], icon: { type: 'image', color: '#303844', url: 'http://example.com/icon.png' } }] }] },
    { ...base, groups: [{ ...base.groups[0], sites: [{ ...base.groups[0].sites[0], icon: { type: 'image', color: '#303844', url: 'https://user:secret@example.com/icon.png' } }] }] },
  ]
  for (const value of invalid) assert.throws(() => parseDoc(value))
})
