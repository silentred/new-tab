import { encode, MAX_BYTES, parseDoc } from '@newtab/shared'

export class BodyError extends Error {
  readonly status: 400 | 413

  constructor(status: 400 | 413, options?: ErrorOptions) {
    super('Invalid request body', options)
    this.name = 'BodyError'
    this.status = status
  }
}

function decoded(decoder: TextDecoder, value?: Uint8Array, stream = false): string {
  try {
    return decoder.decode(value, { stream })
  } catch (error) {
    if (error instanceof TypeError) throw new BodyError(400, { cause: error })
    throw error
  }
}

export async function bodyOf(request: Request): Promise<string> {
  if (Number(request.headers.get('Content-Length')) > MAX_BYTES) throw new BodyError(413)

  const reader = request.body?.getReader()
  if (!reader) throw new BodyError(400)

  const decoder = new TextDecoder('utf-8', { fatal: true })
  let bytes = 0
  let text = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    bytes += value.byteLength
    if (bytes > MAX_BYTES) {
      await reader.cancel()
      throw new BodyError(413)
    }
    text += decoded(decoder, value, true)
  }

  let value: unknown
  try {
    value = JSON.parse(text + decoded(decoder))
  } catch (error) {
    if (error instanceof SyntaxError) throw new BodyError(400, { cause: error })
    throw error
  }

  try {
    return encode(parseDoc(value))
  } catch (error) {
    if (error instanceof TypeError) throw new BodyError(400, { cause: error })
    if (error instanceof RangeError) throw new BodyError(413, { cause: error })
    throw error
  }
}
