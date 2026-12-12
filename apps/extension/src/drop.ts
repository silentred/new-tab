import type { Bookmarks } from '@newtab/shared'
import { closestCenter, pointerWithin, rectIntersection, type CollisionDetection } from '@dnd-kit/core'
import type { Edit } from './model.ts'

export type Drag = { kind: 'group' | 'site'; id: string }
export type Target = { group: string; site?: string; after?: boolean }
export type Placement = { target: Target; edge?: 'before' | 'after'; action: Edit | null }
export const DROP_SAVE_ERROR = '保存排序失败，请重试。'

export const boardCollisionDetection: CollisionDetection = (args) => {
  const drag = args.active.data.current?.drag as Drag | undefined
  if (!drag) return []
  const accepted = (accept: string) => args.droppableContainers.filter((container) => container.data.current?.accept === accept)
  if (drag.kind === 'group') {
    const groups = accepted('group')
    return args.pointerCoordinates
      ? pointerWithin({ ...args, droppableContainers: groups })
      : closestCenter({ ...args, droppableContainers: groups })
  }

  const sites = accepted('site')
  const zones = accepted('zone')
  if (args.pointerCoordinates) {
    const siteHits = pointerWithin({ ...args, droppableContainers: sites })
    if (siteHits.length > 0) return siteHits
    const zoneHits = pointerWithin({ ...args, droppableContainers: zones })
    return zoneHits.length > 0 ? zoneHits : []
  }

  const siteHits = rectIntersection({ ...args, droppableContainers: sites })
  if (siteHits.length > 0) return siteHits
  const emptyZones = zones.filter((zone) => zone.data.current?.empty === true)
  const emptyZoneHits = rectIntersection({ ...args, droppableContainers: emptyZones })
  if (emptyZoneHits.length > 0) return emptyZoneHits
  return [...sites, ...emptyZones]
    .map((droppableContainer) => {
      const rect = args.droppableRects.get(droppableContainer.id)
      if (!rect) return undefined
      const horizontal = Math.max(rect.left - args.collisionRect.right, args.collisionRect.left - rect.right, 0)
      const vertical = Math.max(rect.top - args.collisionRect.bottom, args.collisionRect.top - rect.bottom, 0)
      return { id: droppableContainer.id, data: { droppableContainer, value: Math.hypot(horizontal, vertical) } }
    })
    .filter((collision) => collision !== undefined)
    .sort((a, b) => a.data.value - b.data.value)
}

export function placement(doc: Bookmarks, drag: Drag, over: Target | null): Placement | null {
  if (!over) return null
  const groupIndex = doc.groups.findIndex((group) => group.id === over.group)
  if (groupIndex < 0) return null

  if (drag.kind === 'group') {
    const sourceIndex = doc.groups.findIndex((group) => group.id === drag.id)
    return {
      target: over,
      edge: sourceIndex >= 0 && sourceIndex < groupIndex ? 'after' : 'before',
      action: drag.id === over.group
      ? null
      : { kind: 'moveGroup', id: drag.id, index: groupIndex },
    }
  }

  const sites = doc.groups[groupIndex].sites
  const oldIndex = sites.findIndex((site) => site.id === drag.id)
  const targetIndex = over.site
    ? sites.findIndex((site) => site.id === over.site)
    : sites.length
  if (targetIndex < 0) return null

  const sameGroup = oldIndex >= 0
  const index = sameGroup
    ? Math.min(targetIndex, sites.length - 1)
    : targetIndex + Number(Boolean(over.site && over.after))
  const edge = over.site
    ? sameGroup
      ? oldIndex < targetIndex ? 'after' : 'before'
      : over.after ? 'after' : 'before'
    : undefined
  return {
    target: over,
    edge,
    action: index === oldIndex
      ? null
      : { kind: 'moveSite', id: drag.id, group: over.group, index },
  }
}

export function drop(doc: Bookmarks, drag: Drag, over: Target | null): Edit | null {
  return placement(doc, drag, over)?.action ?? null
}

export async function commitDrop(
  doc: Bookmarks,
  drag: Drag,
  over: Target | null,
  save: (action: Edit) => Promise<void>,
): Promise<string> {
  const action = drop(doc, drag, over)
  if (!action) return ''
  try {
    await save(action)
    return ''
  } catch {
    return DROP_SAVE_ERROR
  }
}
