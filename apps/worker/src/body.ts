import { encode, MAX_BYTES, parseDoc } from '@newtab/shared'

export async function bodyOf(request: Request): Promise<string> {
  if (Number(request.headers.get('Content-Length')) > MAX_BYTES) throw new RangeError()

  const reader = request.body?.getReader()
  if (!reader) throw new SyntaxError()

  const decoder = new TextDecoder('utf-8', { fatal: true })
  let bytes = 0
  let text = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    bytes += value.byteLength
    if (bytes > MAX_BYTES) {
      await reader.cancel()
      throw new RangeError()
    }
    text += decoder.decode(value, { stream: true })
  }

  return encode(parseDoc(JSON.parse(text + decoder.decode())))
}
