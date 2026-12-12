import test from 'node:test'
import assert from 'node:assert/strict'
import { initial } from '@newtab/shared'
import { boardCollisionDetection, commitDrop, DROP_SAVE_ERROR } from '../src/drop.ts'

function rect(left: number, top: number, width: number, height: number) {
  return { left, top, right: left + width, bottom: top + height, width, height }
}

function container(id: string, data: Record<string, unknown>) {
  return {
    id,
    key: id,
    data: { current: data },
    disabled: false,
    node: { current: null },
    rect: { current: null },
  }
}

test('键盘向下移动网站时可命中宽空组而非退回原网站', () => {
  const site = container('site/a', { accept: 'site', drag: { kind: 'site', id: 'a' } })
  const zone = container('zone/empty', { accept: 'zone', empty: true, target: { group: 'empty' } })
  const siteRect = rect(0, 0, 100, 80)
  const zoneRect = rect(0, 180, 900, 96)
  const keyboardRect = rect(0, 120, 100, 40)
  const collisions = boardCollisionDetection({
    active: { id: site.id, data: site.data, rect: { current: { initial: siteRect, translated: keyboardRect } } },
    collisionRect: keyboardRect,
    droppableRects: new Map([[site.id, siteRect], [zone.id, zoneRect]]),
    droppableContainers: [site, zone],
    pointerCoordinates: null,
  } as never)

  assert.equal(collisions[0]?.id, 'zone/empty')
})

test('指针拖拽仍优先命中具体网站而不是所在区域', () => {
  const site = container('site/b', { accept: 'site', target: { group: 'target', site: 'b' } })
  const zone = container('zone/target', { accept: 'zone', empty: false, target: { group: 'target' } })
  const siteRect = rect(20, 20, 100, 80)
  const zoneRect = rect(0, 0, 900, 120)
  const collisions = boardCollisionDetection({
    active: { id: 'site/a', data: { current: { drag: { kind: 'site', id: 'a' } } }, rect: { current: { initial: null, translated: null } } },
    collisionRect: rect(30, 30, 100, 80),
    droppableRects: new Map([[site.id, siteRect], [zone.id, zoneRect]]),
    droppableContainers: [site, zone],
    pointerCoordinates: { x: 50, y: 50 },
  } as never)

  assert.equal(collisions[0]?.id, 'site/b')
})

test('落盘拒绝时返回可显示错误且保留原动作', async () => {
  const doc = initial(new Date().toISOString())
  const source = doc.groups[0]
  source.sites.push({ id: 'a', name: 'A', url: 'https://a.example', icon: { type: 'text', color: '#303844' } })
  doc.groups.push({ id: 'empty', name: '空组', sites: [] })
  let received: unknown

  const error = await commitDrop(doc, { kind: 'site', id: 'a' }, { group: 'empty' }, async (action) => {
    received = action
    throw new Error('quota')
  })

  assert.equal(error, DROP_SAVE_ERROR)
  assert.deepEqual(received, { kind: 'moveSite', id: 'a', group: 'empty', index: 0 })
})
