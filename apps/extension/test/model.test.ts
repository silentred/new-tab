import test from 'node:test'
import assert from 'node:assert/strict'
import { initial, type Site } from '@newtab/shared'
import { edit } from '../src/model.ts'

test('网站跨组后仍能按 ID 编辑，非空分组删除不丢网站', () => {
  const now = new Date().toISOString()
  const a = initial(now), from = a.groups[0].id
  const site: Site = { id: 's', name: 'X', url: 'https://x.com', icon: { type: 'text', color: '#303844' } }
  const b = edit(a, { kind: 'group', id: 'b', name: '工作' }, now)
  const c = edit(b, { kind: 'site', group: from, site }, now)
  const d = edit(c, { kind: 'moveSite', id: 's', group: 'b', index: 0 }, now)
  assert.equal(d.groups[1].sites[0].id, 's')
  assert.throws(() => edit(d, { kind: 'removeGroup', id: 'b' }, now))
  const e = edit(d, { kind: 'removeGroup', id: 'b', into: from }, now)
  assert.deepEqual(e.groups[0].sites, [site])
  assert.throws(() => edit(e, { kind: 'removeGroup', id: from }, now))
  assert.equal(a.groups[0].sites.length, 0)
})

test('编辑和移动按稳定 ID 操作并保持有序', () => {
  const now = new Date().toISOString()
  const a = initial(now), first = a.groups[0].id
  const one: Site = { id: 'one', name: 'One', url: 'https://one.example', icon: { type: 'text', color: '#303844' } }
  const two: Site = { id: 'two', name: 'Two', url: 'https://two.example', icon: { type: 'favicon', color: '#445566' } }
  const editedOne = { ...one, name: 'Edited' }
  let doc = edit(a, { kind: 'group', id: 'second', name: 'Second' }, now)
  doc = edit(doc, { kind: 'group', id: 'third', name: 'Third' }, now)
  doc = edit(doc, { kind: 'site', group: first, site: one }, now)
  doc = edit(doc, { kind: 'site', group: first, site: two }, now)
  doc = edit(doc, { kind: 'site', group: first, site: editedOne }, now)
  assert.deepEqual(doc.groups[0].sites.map((site) => site.id), ['one', 'two'])
  doc = edit(doc, { kind: 'moveSite', id: 'one', group: first, index: 1 }, now)
  assert.deepEqual(doc.groups[0].sites.map((site) => site.id), ['two', 'one'])
  doc = edit(doc, { kind: 'moveGroup', id: 'third', index: 0 }, now)
  assert.deepEqual(doc.groups.map((group) => group.id), ['third', first, 'second'])
  doc = edit(doc, { kind: 'removeSite', id: 'two' }, now)
  assert.deepEqual(doc.groups[1].sites, [editedOne])
})

test('拒绝缺失目标、重复 ID、无效位置和无效分组删除', () => {
  const now = new Date().toISOString()
  const doc = initial(now)
  const first = doc.groups[0].id
  const site: Site = { id: 'site', name: 'Site', url: 'https://site.example', icon: { type: 'text', color: '#303844' } }
  const withSite = edit(doc, { kind: 'site', group: first, site }, now)

  assert.throws(() => edit(withSite, { kind: 'group', id: 'site', name: 'Duplicate' }, now))
  assert.throws(() => edit(withSite, { kind: 'site', group: 'missing', site: { ...site, id: 'other' } }, now))
  assert.throws(() => edit(withSite, { kind: 'removeSite', id: 'missing' }, now))
  assert.throws(() => edit(withSite, { kind: 'moveSite', id: 'site', group: first, index: 2 }, now))
  assert.throws(() => edit(withSite, { kind: 'moveGroup', id: first, index: -1 }, now))
  assert.throws(() => edit(withSite, { kind: 'removeGroup', id: first, into: first }, now))
})
