import { encode, type Bookmarks, type Site } from '@newtab/shared'

export type Edit =
  | { kind: 'group'; id: string; name: string }
  | { kind: 'site'; group: string; site: Site }
  | { kind: 'removeGroup'; id: string; into?: string }
  | { kind: 'removeSite'; id: string }
  | { kind: 'moveGroup'; id: string; index: number }
  | { kind: 'moveSite'; id: string; group: string; index: number }

function move<T extends { id: string }>(source: T[], dest: T[], id: string, index: number): void {
  const at = source.findIndex((value) => value.id === id)
  if (at < 0) throw new Error('原项目已不存在')
  const [item] = source.splice(at, 1)
  if (!Number.isInteger(index) || index < 0 || index > dest.length) throw new Error('位置无效')
  dest.splice(index, 0, item)
}

function hasId(input: Bookmarks, id: string): boolean {
  return input.groups.some((group) => group.id === id || group.sites.some((site) => site.id === id))
}

function findSite(input: Bookmarks, id: string) {
  for (const group of input.groups) {
    const index = group.sites.findIndex((site) => site.id === id)
    if (index >= 0) return { group, index }
  }
  return undefined
}

export function edit(input: Bookmarks, action: Edit, now: string): Bookmarks {
  const output = structuredClone(input)

  switch (action.kind) {
    case 'group': {
      const group = output.groups.find((candidate) => candidate.id === action.id)
      if (group) {
        group.name = action.name
      } else {
        if (hasId(output, action.id)) throw new Error('ID 已存在')
        output.groups.push({ id: action.id, name: action.name, sites: [] })
      }
      break
    }
    case 'site': {
      const target = output.groups.find((group) => group.id === action.group)
      if (!target) throw new Error('目标分组不存在')
      const existing = findSite(output, action.site.id)
      const site = structuredClone(action.site)
      if (!existing) {
        if (hasId(output, action.site.id)) throw new Error('ID 已存在')
        target.sites.push(site)
      } else if (existing.group === target) {
        existing.group.sites[existing.index] = site
      } else {
        existing.group.sites.splice(existing.index, 1)
        target.sites.push(site)
      }
      break
    }
    case 'removeGroup': {
      const index = output.groups.findIndex((group) => group.id === action.id)
      if (index < 0) throw new Error('分组不存在')
      if (output.groups.length === 1) throw new Error('不能删除最后一个分组')
      if (action.into === action.id) throw new Error('不能转移到原分组')
      const source = output.groups[index]
      const target = action.into === undefined
        ? undefined
        : output.groups.find((group) => group.id === action.into)
      if (action.into !== undefined && !target) throw new Error('目标分组不存在')
      if (source.sites.length > 0 && !target) throw new Error('非空分组需要转移目标')
      if (target) target.sites.push(...source.sites)
      output.groups.splice(index, 1)
      break
    }
    case 'removeSite': {
      const existing = findSite(output, action.id)
      if (!existing) throw new Error('网站不存在')
      existing.group.sites.splice(existing.index, 1)
      break
    }
    case 'moveGroup':
      move(output.groups, output.groups, action.id, action.index)
      break
    case 'moveSite': {
      const existing = findSite(output, action.id)
      if (!existing) throw new Error('网站不存在')
      const target = output.groups.find((group) => group.id === action.group)
      if (!target) throw new Error('目标分组不存在')
      move(existing.group.sites, target.sites, action.id, action.index)
      break
    }
  }

  output.updatedAt = now
  encode(output)
  return output
}
