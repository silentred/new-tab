import { CloudError, cloud, type Remote } from './cloud.ts'
import type { Local, stateStore } from './store.ts'

export type Result = Remote | { kind: 'uploaded'; etag: string }

export function intent(state: Local): 'idle' | 'push' | 'pull' {
  if (!state.binding || state.issue === 'auth' || state.issue === 'invalid') return 'idle'
  return state.pending ? 'push' : 'pull'
}

export function finish(now: Local, start: Local, result: Result, at: string): Local {
  if (!now.binding || now.binding.id !== start.binding?.id || now.revision !== start.revision) return now
  if (result.kind === 'missing') return { ...now, issue: 'invalid' }

  const binding = {
    ...now.binding,
    lastSync: at,
    etag: result.kind === 'unchanged' ? now.binding.etag : result.etag,
  }
  const next: Local = { ...now, binding, issue: undefined }
  if (result.kind === 'found') return { ...next, doc: result.doc, revision: now.revision + 1 }
  if (result.kind === 'uploaded') return { ...next, pending: false }
  return next
}

export function permissionRevoked(state: Local, removedOrigins: readonly string[]): Local {
  if (!state.binding || state.issue === 'auth') return state
  const origin = `https://${new URL(state.binding.base).hostname}/*`
  return removedOrigins.includes(origin)
    ? { ...state, revision: state.revision + 1, issue: 'auth' }
    : state
}

type Store = ReturnType<typeof stateStore>
type SchedulerDependencies = {
  store: Store
  send?: typeof fetch
  contains: (permission: chrome.permissions.Permissions) => Promise<boolean>
  now: () => string
}

export function createSyncScheduler(dependencies: SchedulerDependencies) {
  let running: Promise<void> | undefined
  let wanted = false
  let pauses = 0

  const requestSync = (): Promise<void> => {
    wanted = true
    if (pauses > 0) return Promise.resolve()
    if (running) return running

    running = (async () => {
      while (wanted && pauses === 0) {
        wanted = false
        let start: Local | undefined
        try {
          start = await dependencies.store.read()
          const snapshot = start
          const mode = intent(snapshot)
          if (!snapshot.binding || mode === 'idle') continue
          const origins = [`https://${new URL(snapshot.binding.base).hostname}/*`]
          if (!await dependencies.contains({ origins })) throw new CloudError('auth')
          const api = cloud(snapshot.binding, dependencies.send)
          const result: Result = mode === 'push'
            ? { kind: 'uploaded', etag: await api.write(snapshot.doc) }
            : await api.read(snapshot.binding.etag)
          await dependencies.store.update((state) => finish(state, snapshot, result, dependencies.now()))
        } catch (error) {
          if (!start) continue
          const snapshot = start
          const issue = error instanceof CloudError && error.code !== 'stale' ? error.code : 'service'
          try {
            await dependencies.store.update((state) => (
              state.revision === snapshot.revision && state.binding?.id === snapshot.binding?.id
                ? { ...state, issue }
                : state
            ))
          } catch {
            // A later trigger retries from durable storage after persistence recovers.
          }
        }
      }
    })().finally(() => { running = undefined })
    return running
  }

  const pause = async (): Promise<() => void> => {
    pauses += 1
    try {
      await running
    } catch (error) {
      pauses -= 1
      throw error
    }
    let released = false
    return () => {
      if (released) return
      released = true
      pauses -= 1
      if (pauses === 0 && wanted) void requestSync()
    }
  }

  const whenIdle = async (): Promise<void> => {
    while (running) await running
  }

  return { requestSync, pause, whenIdle }
}

export function watchSync(target: EventTarget, trigger: () => void): () => void {
  target.addEventListener('focus', trigger)
  target.addEventListener('online', trigger)
  return () => {
    target.removeEventListener('focus', trigger)
    target.removeEventListener('online', trigger)
  }
}

export function reconcileSnapshot<T extends { revision: number }>(
  current: T | undefined,
  next: T,
  authoritative: boolean,
): T {
  return !authoritative && current && next.revision < current.revision ? current : next
}
