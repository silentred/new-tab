import { encode, initial, parseDoc, type Bookmarks } from '@newtab/shared'
import type { Credentials } from './cloud.ts'

export type Binding = Credentials & { id: string; etag: string; lastSync: string }
export type Local = {
  doc: Bookmarks
  revision: number
  pending: boolean
  binding?: Binding
  backup?: Bookmarks
  issue?: 'auth' | 'network' | 'invalid' | 'service'
}
export type IO = {
  load: () => Promise<Local | undefined>
  save: (state: Local) => Promise<void>
}

function queue() {
  let tail: Promise<void> = Promise.resolve()
  return function run<T>(job: () => Promise<T>): Promise<T> {
    const work = tail.then(job)
    tail = work.then(() => {}, () => {})
    return work
  }
}

function validate(state: Local): Local {
  const doc = parseDoc(state.doc)
  encode(doc)
  if (!Number.isSafeInteger(state.revision) || state.revision < 0) {
    throw new TypeError('本地修订号无效')
  }
  if (typeof state.pending !== 'boolean') throw new TypeError('本地同步状态无效')
  const result: Local = { doc, revision: state.revision, pending: state.pending }
  if (state.backup !== undefined) {
    result.backup = parseDoc(state.backup)
    encode(result.backup)
  }
  if (state.issue !== undefined) {
    if (!['auth', 'network', 'invalid', 'service'].includes(state.issue)) {
      throw new TypeError('本地同步问题无效')
    }
    result.issue = state.issue
  }
  if (state.binding !== undefined) {
    const binding = state.binding
    if (
      typeof binding.id !== 'string' || binding.id.length === 0 ||
      typeof binding.base !== 'string' || binding.base.length === 0 ||
      typeof binding.token !== 'string' || binding.token.length === 0 ||
      typeof binding.etag !== 'string' || binding.etag.length === 0 ||
      typeof binding.lastSync !== 'string' || binding.lastSync.length === 0
    ) {
      throw new TypeError('本地绑定状态无效')
    }
    result.binding = { ...binding }
  }
  return result
}

export function stateStore(io: IO) {
  const run = queue()

  async function load(): Promise<Local> {
    const saved = await io.load()
    if (saved !== undefined) return validate(saved)

    const state: Local = { doc: initial(new Date().toISOString()), revision: 0, pending: false }
    encode(state.doc)
    await io.save(state)
    return structuredClone(state)
  }

  return {
    read: () => run(load),
    update: (change: (state: Local) => Local) => run(async () => {
      const state = validate(change(structuredClone(await load())))
      await io.save(state)
      return structuredClone(state)
    }),
    guardedUpdate: (change: (state: Local) => Local, valid: () => boolean) => run(async () => {
      const prior = await load()
      if (!valid()) return { state: structuredClone(prior), committed: false }
      const next = validate(change(structuredClone(prior)))
      if (!valid()) return { state: structuredClone(prior), committed: false }

      await io.save(next)
      if (valid()) return { state: structuredClone(next), committed: true }

      const current = await io.load()
      if (current === undefined) return { state: structuredClone(prior), committed: false }
      const checked = validate(current)
      if (JSON.stringify(checked) === JSON.stringify(next)) {
        await io.save(prior)
        return { state: structuredClone(prior), committed: false }
      }
      return { state: structuredClone(checked), committed: false }
    }),
  }
}
