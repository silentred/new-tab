import type { Bookmarks } from '@newtab/shared'
import type { Edit } from './model.ts'

export type Drag = { kind: 'group' | 'site'; id: string }
export type Target = { group: string; site?: string; after?: boolean }

export function drop(doc: Bookmarks, drag: Drag, over: Target | null): Edit | null {
  if (!over) return null
  const groupIndex = doc.groups.findIndex((group) => group.id === over.group)
  if (groupIndex < 0) return null

  if (drag.kind === 'group') {
    return drag.id === over.group
      ? null
      : { kind: 'moveGroup', id: drag.id, index: groupIndex }
  }

  const sites = doc.groups[groupIndex].sites
  const oldIndex = sites.findIndex((site) => site.id === drag.id)
  const targetIndex = over.site
    ? sites.findIndex((site) => site.id === over.site)
    : sites.length
  if (targetIndex < 0) return null

  const index = oldIndex >= 0
    ? Math.min(targetIndex, sites.length - 1)
    : targetIndex + Number(Boolean(over.site && over.after))
  return index === oldIndex
    ? null
    : { kind: 'moveSite', id: drag.id, group: over.group, index }
}
