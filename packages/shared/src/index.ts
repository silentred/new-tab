export type IconSpec = { color: string } & (
  | { type: 'text' }
  | { type: 'favicon' }
  | { type: 'image'; url: string }
)

export type Site = {
  id: string
  name: string
  url: string
  icon: IconSpec
}

export type Group = {
  id: string
  name: string
  sites: Site[]
}

export type Bookmarks = {
  schemaVersion: 1
  updatedAt: string
  groups: Group[]
}

export const MAX_BYTES = 2 * 1024 * 1024
export const EMPTY_CODE = 'BOOKMARKS_NOT_FOUND'

type JsonObject = Record<string, unknown>

function object(value: unknown, label: string): JsonObject {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TypeError(`${label}必须是对象`)
  }
  return value as JsonObject
}

function exactKeys(value: JsonObject, keys: readonly string[], label: string): void {
  const actual = Object.keys(value)
  if (actual.length !== keys.length || actual.some((key) => !keys.includes(key))) {
    throw new TypeError(`${label}字段无效`)
  }
}

function nonEmptyString(value: unknown, label: string): asserts value is string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new TypeError(`${label}必须是非空字符串`)
  }
}

function webUrl(value: unknown, label: string, httpsOnly = false): asserts value is string {
  nonEmptyString(value, label)
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    throw new TypeError(`${label}无效`)
  }
  const allowed = httpsOnly ? parsed.protocol === 'https:' : parsed.protocol === 'http:' || parsed.protocol === 'https:'
  if (!allowed || parsed.username !== '' || parsed.password !== '') {
    throw new TypeError(`${label}无效`)
  }
}

function isoTimestamp(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.exec(value)
  if (match === null || !Number.isFinite(Date.parse(value))) return false
  const [, year, month, day, hour, minute, second] = match.map(Number)
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return month >= 1 && month <= 12
    && day >= 1 && day <= daysInMonth
    && hour <= 23 && minute <= 59 && second <= 59
}

function icon(value: unknown): IconSpec {
  const input = object(value, '图标')
  nonEmptyString(input.type, '图标类型')
  if (typeof input.color !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(input.color)) {
    throw new TypeError('图标颜色无效')
  }

  if (input.type === 'text' || input.type === 'favicon') {
    exactKeys(input, ['type', 'color'], '图标')
    return input as IconSpec
  }
  if (input.type === 'image') {
    exactKeys(input, ['type', 'color', 'url'], '图标')
    webUrl(input.url, '图片地址', true)
    return input as IconSpec
  }
  throw new TypeError('图标类型无效')
}

function site(value: unknown, ids: Set<string>): Site {
  const input = object(value, '网站')
  exactKeys(input, ['id', 'name', 'url', 'icon'], '网站')
  nonEmptyString(input.id, '网站 ID')
  nonEmptyString(input.name, '网站名称')
  webUrl(input.url, '网站地址')
  if (ids.has(input.id)) throw new TypeError('ID 重复')
  ids.add(input.id)
  return { id: input.id, name: input.name, url: input.url, icon: icon(input.icon) }
}

function group(value: unknown, ids: Set<string>): Group {
  const input = object(value, '分组')
  exactKeys(input, ['id', 'name', 'sites'], '分组')
  nonEmptyString(input.id, '分组 ID')
  nonEmptyString(input.name, '分组名称')
  if (!Array.isArray(input.sites)) throw new TypeError('网站列表必须是数组')
  if (ids.has(input.id)) throw new TypeError('ID 重复')
  ids.add(input.id)
  return { id: input.id, name: input.name, sites: input.sites.map((entry) => site(entry, ids)) }
}

export function initial(now: string): Bookmarks {
  return {
    schemaVersion: 1,
    updatedAt: now,
    groups: [{ id: crypto.randomUUID(), name: '常用', sites: [] }],
  }
}

export function parseDoc(value: unknown): Bookmarks {
  const input = object(value, '收藏文档')
  exactKeys(input, ['schemaVersion', 'updatedAt', 'groups'], '收藏文档')
  if (input.schemaVersion !== 1) throw new TypeError('收藏文档版本无效')
  nonEmptyString(input.updatedAt, '修改时间')
  if (!isoTimestamp(input.updatedAt)) throw new TypeError('修改时间无效')
  if (!Array.isArray(input.groups) || input.groups.length === 0) throw new TypeError('至少需要一个分组')

  const ids = new Set<string>()
  return {
    schemaVersion: 1,
    updatedAt: input.updatedAt,
    groups: input.groups.map((entry) => group(entry, ids)),
  }
}

export function encode(doc: Bookmarks): string {
  const text = JSON.stringify(parseDoc(doc))
  if (new TextEncoder().encode(text).byteLength > MAX_BYTES) throw new RangeError('收藏过大')
  return text
}
