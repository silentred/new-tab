import { encode, EMPTY_CODE, MAX_BYTES, parseDoc } from '@newtab/shared'
import type { Bookmarks } from '@newtab/shared'

export type Credentials = { base: string; token: string }
export type Snapshot = { kind: 'found'; doc: Bookmarks; etag: string }
export type Remote = Snapshot | { kind: 'missing' } | { kind: 'unchanged' }

export class CloudError extends Error {
  code: 'auth' | 'network' | 'stale' | 'invalid' | 'service'

  constructor(code: CloudError['code']) {
    super(code)
    this.name = 'CloudError'
    this.code = code
  }
}

export function endpoint(raw: string): string {
  let url: URL
  try {
    url = new URL(raw.trim())
  } catch {
    throw new CloudError('invalid')
  }
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new CloudError('invalid')
  }
  return url.href.replace(/\/+$/, '')
}

function authorization(credentials: Credentials): string {
  if (
    typeof credentials?.base !== 'string' ||
    typeof credentials.token !== 'string' ||
    credentials.token.length === 0 ||
    /\s/.test(credentials.token)
  ) {
    throw new CloudError('invalid')
  }
  return `Bearer ${credentials.token}`
}

function request(
  credentials: Credentials,
  method: 'GET' | 'PUT',
  headers: Headers,
  suffix = '',
  body?: string,
): Request {
  headers.set('Authorization', authorization(credentials))
  return new Request(`${endpoint(credentials.base)}/v1/bookmarks${suffix}`, {
    method,
    headers,
    credentials: 'omit',
    redirect: 'error',
    cache: 'no-store',
    body,
    signal: AbortSignal.timeout(12_000),
  })
}

async function sendRequest(send: typeof fetch, outgoing: Request): Promise<Response> {
  try {
    return await send(outgoing)
  } catch {
    throw new CloudError('network')
  }
}

function responseError(status: number): CloudError {
  if (status === 401 || status === 403) return new CloudError('auth')
  if (status === 412) return new CloudError('stale')
  return new CloudError('service')
}

function etag(response: Response): string {
  const value = response.headers.get('ETag')
  if (!value) throw new CloudError('invalid')
  return value
}

async function missing(response: Response): Promise<boolean> {
  try {
    const value: unknown = await response.json()
    return (
      typeof value === 'object' &&
      value !== null &&
      !Array.isArray(value) &&
      (value as Record<string, unknown>).code === EMPTY_CODE
    )
  } catch {
    return false
  }
}

async function document(response: Response): Promise<Bookmarks> {
  const declared = Number(response.headers.get('Content-Length'))
  if (Number.isFinite(declared) && declared > MAX_BYTES) throw new CloudError('invalid')

  try {
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.byteLength > MAX_BYTES) throw new CloudError('invalid')
    const doc = parseDoc(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)))
    encode(doc)
    return doc
  } catch (error) {
    if (error instanceof CloudError) throw error
    throw new CloudError('invalid')
  }
}

function writeRequest(
  credentials: Credentials,
  doc: Bookmarks,
  expected?: string | null,
): Request {
  const headers = new Headers({ 'Content-Type': 'application/json' })
  if (expected === null) headers.set('If-None-Match', '*')
  else if (expected !== undefined) {
    if (!expected) throw new CloudError('invalid')
    headers.set('If-Match', expected)
  }
  const suffix = expected === undefined ? '' : '?mode=initialize'
  try {
    return request(credentials, 'PUT', headers, suffix, encode(doc))
  } catch (error) {
    if (error instanceof CloudError) throw error
    throw new CloudError('invalid')
  }
}

export function cloud(credentials: Credentials, send: typeof fetch = fetch) {
  return {
    async read(tag?: string): Promise<Remote> {
      const headers = new Headers()
      if (tag !== undefined) {
        if (!tag) throw new CloudError('invalid')
        headers.set('If-None-Match', tag)
      }
      const response = await sendRequest(send, request(credentials, 'GET', headers))

      if (response.status === 304 && tag !== undefined) return { kind: 'unchanged' }
      if (response.status === 404 && (await missing(response))) return { kind: 'missing' }
      if (response.status !== 200) throw responseError(response.status)

      const version = etag(response)
      return { kind: 'found', doc: await document(response), etag: version }
    },

    async write(doc: Bookmarks, expected?: string | null): Promise<string> {
      const response = await sendRequest(send, writeRequest(credentials, doc, expected))
      if (response.status !== 204) throw responseError(response.status)
      return etag(response)
    },
  }
}
