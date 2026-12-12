import { encode, initial, parseDoc, type Bookmarks } from '@newtab/shared'

export type Local = { doc: Bookmarks; revision: number; pending: boolean }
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
  return { doc, revision: state.revision, pending: state.pending }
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
  }
}
