import buildInfo from '../build-info.generated.ts'
import { bodyOf, BodyError } from './body.ts'
import { initialize, KEY, nocache, read, saved } from './objects.ts'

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

function unavailable(): Response {
  return Response.json({ error: 'Service unavailable' }, { status: 503, headers: nocache })
}

const worker = {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url)
    if (url.pathname === '/' && request.method === 'GET') {
      return Response.json(buildInfo, { headers: nocache })
    }
    if (url.pathname !== '/v1/bookmarks') {
      return Response.json({ error: 'Not found' }, { status: 404, headers: nocache })
    }
    if (request.method !== 'GET' && request.method !== 'PUT') {
      return Response.json({ error: 'Method not allowed' }, {
        status: 405,
        headers: { ...nocache, Allow: 'GET, PUT' },
      })
    }
    if (!authorized(request, env.ACCESS_TOKEN)) {
      return Response.json({ error: 'Unauthorized' }, { status: 401, headers: nocache })
    }
    const modes = url.searchParams.getAll('mode')
    const mode = modes.length === 1 ? modes[0] : null
    if (modes.length > 0 && (request.method !== 'PUT' || mode !== 'initialize')) {
      return Response.json({ error: 'Invalid mode' }, { status: 400, headers: nocache })
    }

    if (request.method === 'GET') {
      try {
        return await read(env.BOOKMARKS, request.headers.get('If-None-Match'))
      } catch {
        return unavailable()
      }
    }

    let body: string
    try {
      body = await bodyOf(request)
    } catch (error) {
      if (error instanceof BodyError) {
        return Response.json({ error: 'Invalid body' }, { status: error.status, headers: nocache })
      }
      return unavailable()
    }
    try {
      if (mode === 'initialize') {
        return await initialize(env.BOOKMARKS, body, request.headers)
      }
      const obj = await env.BOOKMARKS.put(KEY, body)
      if (!obj) throw new Error('R2 write failed')
      return saved(obj)
    } catch {
      return unavailable()
    }
  },
} satisfies ExportedHandler<WorkerEnv>

export default worker
