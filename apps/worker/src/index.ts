import { nocache, read } from './objects.ts'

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
    if (request.method !== 'GET' || url.pathname !== '/v1/bookmarks') {
      return Response.json({ error: 'Not found' }, { status: 404, headers: nocache })
    }
    if (!authorized(request, env.ACCESS_TOKEN)) {
      return Response.json({ error: 'Unauthorized' }, { status: 401, headers: nocache })
    }

    try {
      return await read(env.BOOKMARKS, request.headers.get('If-None-Match'))
    } catch {
      return Response.json({ error: 'Service unavailable' }, { status: 503, headers: nocache })
    }
  },
} satisfies ExportedHandler<WorkerEnv>

export default worker
