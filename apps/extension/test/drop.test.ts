import test from 'node:test'
import assert from 'node:assert/strict'
import { initial } from '@newtab/shared'
import { drop, placement } from '../src/drop.ts'

test('整组向下落在标题上仍移动，空组可接收网站', () => {
  const doc = initial(new Date().toISOString())
  const group = doc.groups[0]
  group.sites.push({ id: 's', name: 'X', url: 'https://x.com', icon: { type: 'text', color: '#303844' } })
  doc.groups.push({ id: 'b', name: '工作', sites: [] })

  assert.deepEqual(drop(doc, { kind: 'group', id: group.id }, { group: 'b' }), { kind: 'moveGroup', id: group.id, index: 1 })
  assert.deepEqual(drop(doc, { kind: 'site', id: 's' }, { group: 'b' }), { kind: 'moveSite', id: 's', group: 'b', index: 0 })
  assert.equal(drop(doc, { kind: 'site', id: 's' }, null), null)
})

test('网站以落点半区决定跨组位置，并忽略原位和无效目标', () => {
  const doc = initial(new Date().toISOString())
  const source = doc.groups[0]
  source.sites.push(
    { id: 'a', name: 'A', url: 'https://a.example', icon: { type: 'text', color: '#303844' } },
    { id: 'b', name: 'B', url: 'https://b.example', icon: { type: 'text', color: '#303844' } },
  )
  doc.groups.push({
    id: 'target',
    name: '目标',
    sites: [
      { id: 'c', name: 'C', url: 'https://c.example', icon: { type: 'text', color: '#303844' } },
      { id: 'd', name: 'D', url: 'https://d.example', icon: { type: 'text', color: '#303844' } },
    ],
  })

  assert.deepEqual(drop(doc, { kind: 'site', id: 'a' }, { group: 'target', site: 'c' }), { kind: 'moveSite', id: 'a', group: 'target', index: 0 })
  assert.deepEqual(drop(doc, { kind: 'site', id: 'a' }, { group: 'target', site: 'c', after: true }), { kind: 'moveSite', id: 'a', group: 'target', index: 1 })
  assert.deepEqual(drop(doc, { kind: 'site', id: 'a' }, { group: source.id, site: 'b', after: true }), { kind: 'moveSite', id: 'a', group: source.id, index: 1 })
  assert.equal(drop(doc, { kind: 'site', id: 'a' }, { group: source.id, site: 'a' }), null)
  assert.equal(drop(doc, { kind: 'site', id: 'a' }, { group: 'missing' }), null)
  assert.equal(drop(doc, { kind: 'site', id: 'a' }, { group: 'target', site: 'missing' }), null)
})

test('组内从后往前拖动时保持向前插入语义且落点边一致', () => {
  const doc = initial(new Date().toISOString())
  const group = doc.groups[0]
  group.sites.push(
    { id: 'google', name: 'Google', url: 'https://google.example', icon: { type: 'text', color: '#303844' } },
    { id: 'notion', name: 'Notion', url: 'https://notion.example', icon: { type: 'text', color: '#303844' } },
    { id: 'douban', name: '豆瓣', url: 'https://douban.example', icon: { type: 'text', color: '#303844' } },
  )

  assert.deepEqual(
    placement(doc, { kind: 'site', id: 'douban' }, { group: group.id, site: 'google', after: true }),
    {
      target: { group: group.id, site: 'google', after: true },
      edge: 'before',
      action: { kind: 'moveSite', id: 'douban', group: group.id, index: 0 },
    },
  )
  assert.deepEqual(
    placement(doc, { kind: 'site', id: 'douban' }, { group: group.id, site: 'google' }),
    {
      target: { group: group.id, site: 'google' },
      edge: 'before',
      action: { kind: 'moveSite', id: 'douban', group: group.id, index: 0 },
    },
  )
})

test('跨组在同一网站内移动时每个半区都产生完整落点', () => {
  const doc = initial(new Date().toISOString())
  const source = doc.groups[0]
  source.sites.push({ id: 'douban', name: '豆瓣', url: 'https://douban.example', icon: { type: 'text', color: '#303844' } })
  doc.groups.push({
    id: 'target',
    name: '目标',
    sites: [{ id: 'notion', name: 'Notion', url: 'https://notion.example', icon: { type: 'text', color: '#303844' } }],
  })

  assert.equal(placement(doc, { kind: 'site', id: 'douban' }, { group: 'target', site: 'notion' })?.edge, 'before')
  assert.deepEqual(
    placement(doc, { kind: 'site', id: 'douban' }, { group: 'target', site: 'notion', after: true }),
    {
      target: { group: 'target', site: 'notion', after: true },
      edge: 'after',
      action: { kind: 'moveSite', id: 'douban', group: 'target', index: 1 },
    },
  )
})
