import { bodyOf } from './body.ts'
import { KEY, nocache, read, saved } from './objects.ts'

export interface WorkerEnv extends Env {
  ACCESS_TOKEN: string
}

function authorized(request: Request, secret: string) {
  if (!secret) return false
  const encoder = new TextEncoder()
  const actual = encoder.encode(request.headers.get('Authorization') ?? '')
  const expected = encoder.encode(`Bearer ${secret}`)
  const subtle = crypto.subtle as SubtleCrypto & {
    timingSafeEqual(a: ArrayBufferView, b: ArrayBufferView): boolean
  }
  return actual.length === expected.length && subtle.timingSafeEqual(actual, expected)
}

const worker = {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url)
    if (url.pathname !== '/v1/bookmarks') {
      return Response.json({ error: 'Not found' }, { status: 404, headers: nocache })
    }
    if (request.method !== 'GET' && request.method !== 'PUT') {
      return Response.json({ error: 'Method not allowed' }, { status: 405, headers: nocache })
    }
    if (!authorized(request, env.ACCESS_TOKEN)) {
      return Response.json({ error: 'Unauthorized' }, { status: 401, headers: nocache })
    }
    if (url.searchParams.has('mode')) {
      return Response.json({ error: 'Invalid mode' }, { status: 400, headers: nocache })
    }

    if (request.method === 'GET') {
      try {
        return await read(env.BOOKMARKS, request.headers.get('If-None-Match'))
      } catch {
        return Response.json({ error: 'Service unavailable' }, { status: 503, headers: nocache })
      }
    }

    let body: string
    try {
      body = await bodyOf(request)
    } catch (error) {
      const status = error instanceof RangeError ? 413 : 400
      return Response.json({ error: 'Invalid body' }, { status, headers: nocache })
    }
    try {
      const obj = await env.BOOKMARKS.put(KEY, body)
      if (!obj) throw new Error('R2 write failed')
      return saved(obj)
    } catch {
      return Response.json({ error: 'Service unavailable' }, { status: 503, headers: nocache })
    }
  },
} satisfies ExportedHandler<WorkerEnv>

export default worker
