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
  const localHttp = url.protocol === 'http:' && (url.hostname === '127.0.0.1' || url.hostname === 'localhost')
  if (
    (url.protocol !== 'https:' && !localHttp) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new CloudError('invalid')
  }
  return url.href.replace(/\/+$/, '')
}

export function hostPermission(base: string): string {
  const { protocol, hostname } = new URL(endpoint(base))
  return `${protocol}//${hostname}/*`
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
  try {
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
  } catch (error) {
    if (error instanceof CloudError) throw error
    throw new CloudError('invalid')
  }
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

async function readChunk(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  signal: AbortSignal,
): Promise<ReadableStreamReadResult<Uint8Array>> {
  if (signal.aborted) {
    void reader.cancel().catch(() => undefined)
    throw new CloudError('network')
  }

  return new Promise((resolve, reject) => {
    const aborted = () => {
      void reader.cancel().catch(() => undefined)
      reject(new CloudError('network'))
    }
    signal.addEventListener('abort', aborted, { once: true })
    reader.read().then(resolve, () => reject(new CloudError('network'))).finally(() => {
      signal.removeEventListener('abort', aborted)
    })
  })
}

async function body(response: Response, signal: AbortSignal): Promise<Uint8Array> {
  const declared = Number(response.headers.get('Content-Length'))
  if (Number.isFinite(declared) && declared > MAX_BYTES) {
    void response.body?.cancel().catch(() => undefined)
    throw new CloudError('invalid')
  }
  if (!response.body) return new Uint8Array()

  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const result = await readChunk(reader, signal)
    if (result.done) break
    total += result.value.byteLength
    if (total > MAX_BYTES) {
      void reader.cancel().catch(() => undefined)
      throw new CloudError('invalid')
    }
    chunks.push(result.value)
  }

  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

async function missing(response: Response, signal: AbortSignal): Promise<boolean> {
  const bytes = await body(response, signal)
  try {
    const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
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

async function document(response: Response, signal: AbortSignal): Promise<Bookmarks> {
  const bytes = await body(response, signal)
  try {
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
  try {
    const headers = new Headers({ 'Content-Type': 'application/json' })
    if (expected === null) headers.set('If-None-Match', '*')
    else if (expected !== undefined) {
      if (!expected) throw new CloudError('invalid')
      headers.set('If-Match', expected)
    }
    const suffix = expected === undefined ? '' : '?mode=initialize'
    return request(credentials, 'PUT', headers, suffix, encode(doc))
  } catch (error) {
    if (error instanceof CloudError) throw error
    throw new CloudError('invalid')
  }
}

export function cloud(credentials: Credentials, send: typeof fetch = fetch) {
  return {
    async read(tag?: string): Promise<Remote> {
      let outgoing: Request
      try {
        const headers = new Headers()
        if (tag !== undefined) {
          if (!tag) throw new CloudError('invalid')
          headers.set('If-None-Match', tag)
        }
        outgoing = request(credentials, 'GET', headers)
      } catch (error) {
        if (error instanceof CloudError) throw error
        throw new CloudError('invalid')
      }
      const response = await sendRequest(send, outgoing)

      if (response.status === 304 && tag !== undefined) return { kind: 'unchanged' }
      if (response.status === 404 && (await missing(response, outgoing.signal))) {
        return { kind: 'missing' }
      }
      if (response.status !== 200) throw responseError(response.status)

      const version = etag(response)
      return { kind: 'found', doc: await document(response, outgoing.signal), etag: version }
    },

    async write(doc: Bookmarks, expected?: string | null): Promise<string> {
      const response = await sendRequest(send, writeRequest(credentials, doc, expected))
      if (response.status !== 204) throw responseError(response.status)
      return etag(response)
    },
  }
}
