import { EMPTY_CODE } from '@newtab/shared'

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
