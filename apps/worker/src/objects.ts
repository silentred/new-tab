import { EMPTY_CODE, encode, parseDoc } from '@newtab/shared'

export const KEY = 'users/default/bookmarks.json'
export const BACKUP = 'users/default/backups/previous.json'
export const nocache = { 'Cache-Control': 'private, no-store' }

export function saved(obj: R2Object): Response {
  return new Response(null, { status: 204, headers: { ...nocache, ETag: obj.httpEtag } })
}

export async function read(bucket: R2Bucket, tag: string | null): Promise<Response> {
  const obj = await bucket.get(KEY)
  if (!obj) return Response.json({ code: EMPTY_CODE }, { status: 404, headers: nocache })

  const headers = {
    ...nocache,
    ETag: obj.httpEtag,
    'Content-Type': 'application/json',
  }
  if (tag === obj.httpEtag) {
    await obj.body.cancel()
    return new Response(null, { status: 304, headers })
  }
  return new Response(obj.body, { headers })
}

export async function initialize(
  bucket: R2Bucket,
  body: string,
  headers: Headers,
): Promise<Response> {
  const conflict = () => new Response(null, { status: 412, headers: nocache })
  const match = headers.get('If-Match')
  const none = headers.get('If-None-Match')

  if (none === '*' && match === null) {
    const obj = await bucket.put(KEY, body, {
      onlyIf: new Headers({ 'If-None-Match': '*' }),
    })
    return obj ? saved(obj) : conflict()
  }
  if (!match || none !== null) {
    return new Response(null, { status: 400, headers: nocache })
  }

  const previous = await bucket.get(KEY)
  if (!previous || previous.httpEtag !== match) return conflict()

  const old = await previous.text()
  encode(parseDoc(JSON.parse(old)))
  const backup = await bucket.put(BACKUP, old)
  if (!backup) throw new Error('R2 backup write failed')

  const obj = await bucket.put(KEY, body, {
    onlyIf: { etagMatches: previous.etag },
  })
  return obj ? saved(obj) : conflict()
}
