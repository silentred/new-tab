import type { Bookmarks } from '@newtab/shared'
import { compare, confirm, disconnect, type Comparison, type Direction } from './binding.ts'
import { CloudError, cloud, endpoint, type Credentials, type Remote } from './cloud.ts'
import { edit, type Edit } from './model.ts'
import { stateStore, type Local } from './store.ts'
import { createSyncScheduler, permissionRevoked } from './sync.ts'

type Request = { kind: 'read' | 'sync' } | { kind: 'edit'; action: Edit }
type Response =
  | { ok: true; doc: Bookmarks; revision: number }
  | { ok: false; error: string }

export type SettingsRequest =
  | { kind: 'preview'; candidate: Credentials }
  | { kind: 'bind'; direction: Direction; session: string }
  | { kind: 'cancel' | 'configuration' | 'disconnect' | 'status' }

export type SettingsResponse =
  | { kind: 'compared'; view: Comparison; session: string }
  | { kind: 'configuration'; base?: string }
  | { kind: 'status'; enabled: boolean; pending: boolean; issue?: string; lastSync?: string; live?: true }
  | { kind: 'error'; code: string }

type Store = ReturnType<typeof stateStore>
type Cloud = ReturnType<typeof cloud>
export type SyncPause = () => Promise<() => void>

let pauseSync: SyncPause = async () => () => {}
let activeSettingsSession: (() => void) | undefined
const statusSubscribers = new Set<(state: Local) => void>()

export function setSyncPause(next: SyncPause): void {
  pauseSync = next
}

const store = stateStore({
  load: async () => (await chrome.storage.local.get('state')).state as Local | undefined,
  save: (state) => chrome.storage.local.set({ state }),
})
const sync = createSyncScheduler({
  store,
  contains: (permission) => chrome.permissions?.contains?.(permission) ?? Promise.resolve(false),
  now: () => new Date().toISOString(),
})
setSyncPause(() => sync.pause())

export function requestSync(): Promise<void> {
  return sync.requestSync()
}

void chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })

function isOwnPage(sender: chrome.runtime.MessageSender): boolean {
  if (sender.id !== chrome.runtime.id || sender.url === undefined) return false
  if (sender.url.startsWith(chrome.runtime.getURL(''))) return true
  try {
    const url = new URL(sender.url)
    return url.protocol === 'chrome:' && url.hostname === 'newtab' && url.pathname === '/'
  } catch {
    return false
  }
}

function request(value: unknown): Request | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const input = value as Record<string, unknown>
  if ((input.kind === 'read' || input.kind === 'sync') && Object.keys(input).length === 1) {
    return { kind: input.kind }
  }
  if (input.kind !== 'edit' || typeof input.action !== 'object' || input.action === null) return undefined
  const action = input.action as Record<string, unknown>
  if (!['group', 'site', 'removeGroup', 'removeSite', 'moveGroup', 'moveSite'].includes(String(action.kind))) {
    return undefined
  }
  return { kind: 'edit', action: input.action as Edit }
}

async function handle(message: unknown, sender: chrome.runtime.MessageSender): Promise<Response> {
  if (!isOwnPage(sender)) return { ok: false, error: '请求无效' }
  const input = request(message)
  if (input === undefined) return { ok: false, error: '请求无效' }
  try {
    const state = input.kind === 'edit'
      ? await store.update((current) => ({
        ...current,
        doc: edit(current.doc, input.action, new Date().toISOString()),
        revision: current.revision + 1,
        pending: current.binding !== undefined,
      }))
      : await store.read()
    if (input.kind === 'edit' || input.kind === 'sync') void requestSync()
    return { ok: true, doc: state.doc, revision: state.revision }
  } catch {
    return { ok: false, error: '操作失败' }
  }
}

function settingsRequest(value: unknown): SettingsRequest | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const input = value as Record<string, unknown>
  if (['cancel', 'configuration', 'disconnect', 'status'].includes(String(input.kind))) {
    return Object.keys(input).length === 1
      ? { kind: input.kind as 'cancel' | 'configuration' | 'disconnect' | 'status' }
      : undefined
  }
  if (input.kind === 'preview' && Object.keys(input).length === 2) {
    const candidate = input.candidate
    if (typeof candidate !== 'object' || candidate === null) return undefined
    const fields = candidate as Record<string, unknown>
    if (Object.keys(fields).length !== 2 || typeof fields.base !== 'string' || typeof fields.token !== 'string') {
      return undefined
    }
    return { kind: 'preview', candidate: { base: fields.base, token: fields.token } }
  }
  if (
    input.kind === 'bind' && Object.keys(input).length === 3 &&
    (input.direction === 'pull' || input.direction === 'push') && typeof input.session === 'string'
  ) {
    return { kind: 'bind', direction: input.direction, session: input.session }
  }
  return undefined
}

function publicStatus(state: Local, live = false): SettingsResponse {
  const status: SettingsResponse = {
    kind: 'status',
    enabled: state.binding !== undefined,
    pending: state.pending,
  }
  if (state.binding !== undefined) status.lastSync = state.binding.lastSync
  if (state.issue !== undefined) status.issue = state.issue
  if (live) status.live = true
  return status
}

function errorCode(error: unknown): string {
  return error instanceof CloudError ? error.code : 'service'
}

type SessionDependencies = {
  store: Store
  createCloud: (candidate: Credentials) => Cloud
  pause: SyncPause
  now: () => string
  id: () => string
}

export function serveSettingsPort(
  port: chrome.runtime.Port,
  dependencies: SessionDependencies = {
    store,
    createCloud: (candidate) => cloud(candidate),
    pause: () => pauseSync(),
    now: () => new Date().toISOString(),
    id: () => crypto.randomUUID(),
  },
): void {
  let connected = true
  let generation = 0
  let release: (() => void) | undefined
  let active: {
    candidate: Credentials
    view: Comparison
    session: string
    committing: boolean
  } | undefined

  const send = (response: SettingsResponse) => {
    if (!connected) return
    try {
      port.postMessage(response)
    } catch {
      connected = false
    }
  }
  const announce = (state: Local) => send(publicStatus(state, true))
  statusSubscribers.add(announce)
  const stopPause = () => {
    const resume = release
    release = undefined
    resume?.()
  }
  const relinquish = () => {
    if (activeSettingsSession === invalidate) activeSettingsSession = undefined
  }
  const invalidate = () => {
    generation += 1
    active = undefined
    stopPause()
    relinquish()
  }
  const claim = () => {
    const previous = activeSettingsSession
    if (previous !== invalidate) previous?.()
    activeSettingsSession = invalidate
  }
  const status = async () => {
    try {
      send(publicStatus(await dependencies.store.read()))
    } catch (error) {
      send({ kind: 'error', code: errorCode(error) })
    }
  }
  const configuration = async () => {
    try {
      const state = await dependencies.store.read()
      send({ kind: 'configuration', base: state.binding?.base })
    } catch (error) {
      send({ kind: 'error', code: errorCode(error) })
    }
  }

  const compareCandidate = async (candidate: Credentials, expectedGeneration: number): Promise<void> => {
    const remote = await dependencies.createCloud(candidate).read()
    if (generation !== expectedGeneration) return
    const state = await dependencies.store.read()
    if (generation !== expectedGeneration) return
    const view = compare(state, remote)
    const session = dependencies.id()
    active = { candidate, view, session, committing: false }
    send({ kind: 'compared', view, session })
  }

  const preview = async (raw: Credentials): Promise<void> => {
    invalidate()
    claim()
    const currentGeneration = generation
    let resume: (() => void) | undefined
    try {
      const candidate = { base: endpoint(raw.base), token: raw.token }
      resume = await dependencies.pause()
      if (generation !== currentGeneration) {
        resume()
        return
      }
      release = resume
      await compareCandidate(candidate, currentGeneration)
    } catch (error) {
      if (resume !== undefined && release !== resume) resume()
      if (generation === currentGeneration) {
        stopPause()
        send({ kind: 'error', code: errorCode(error) })
      }
    }
  }

  const recompare = async (candidate: Credentials, code: string, expectedGeneration: number): Promise<void> => {
    send({ kind: 'error', code })
    try {
      await compareCandidate(candidate, expectedGeneration)
    } catch (error) {
      if (generation !== expectedGeneration) return
      stopPause()
      relinquish()
      send({ kind: 'error', code: errorCode(error) })
    }
  }

  const bind = async (direction: Direction, session: string): Promise<void> => {
    const selected = active
    if (selected === undefined || selected.session !== session || selected.committing) {
      send({ kind: 'error', code: 'stale' })
      return
    }
    selected.committing = true
    const currentGeneration = generation
    try {
      const api = dependencies.createCloud(selected.candidate)
      const remote: Remote = await api.read()
      if (generation !== currentGeneration || active !== selected) return
      const state = await dependencies.store.read()
      if (generation !== currentGeneration || active !== selected) return
      const doc = confirm(state, selected.view, remote, direction)
      let etag = selected.view.etag
      if (direction === 'push') {
        if (generation !== currentGeneration || active !== selected) return
        etag = await api.write(doc, selected.view.etag)
      }
      if (!etag) throw new CloudError('invalid')
      if (generation !== currentGeneration || active !== selected) return
      const bindingId = dependencies.id()
      const result = await dependencies.store.guardedUpdate(
        (current) => {
          if (generation !== currentGeneration || active !== selected) return current
          if (current.revision !== selected.view.revision) throw new CloudError('stale')
          return {
            ...current,
            doc,
            revision: current.revision + 1,
            pending: false,
            issue: undefined,
            backup: direction === 'pull' ? current.doc : current.backup,
            binding: {
              ...selected.candidate,
              id: bindingId,
              etag,
              lastSync: dependencies.now(),
            },
          }
        },
        () => generation === currentGeneration && active === selected,
      )
      if (!result.committed) return
      active = undefined
      stopPause()
      relinquish()
      send(publicStatus(result.state))
    } catch (error) {
      if (generation !== currentGeneration || active !== selected) return
      active = undefined
      if (connected) await recompare(selected.candidate, errorCode(error), currentGeneration)
      else {
        stopPause()
        relinquish()
      }
    }
  }

  const turnOff = async (): Promise<void> => {
    invalidate()
    const currentGeneration = generation
    let resume: (() => void) | undefined
    try {
      resume = await dependencies.pause()
      if (generation !== currentGeneration) return
      const next = await dependencies.store.update(disconnect)
      send(publicStatus(next))
    } catch (error) {
      send({ kind: 'error', code: errorCode(error) })
    } finally {
      resume?.()
    }
  }

  port.onMessage.addListener((message) => {
    const input = settingsRequest(message)
    if (input === undefined) {
      send({ kind: 'error', code: 'invalid' })
      return
    }
    if (input.kind === 'preview') void preview(input.candidate)
    else if (input.kind === 'bind') void bind(input.direction, input.session)
    else if (input.kind === 'disconnect') void turnOff()
    else if (input.kind === 'configuration') void configuration()
    else if (input.kind === 'cancel') {
      invalidate()
      void status()
    } else void status()
  })
  port.onDisconnect.addListener(() => {
    connected = false
    statusSubscribers.delete(announce)
    invalidate()
  })
}

function isSettingsPort(port: chrome.runtime.Port): boolean {
  return port.name === 'settings' && port.sender?.id === chrome.runtime.id &&
    port.sender.url === chrome.runtime.getURL('settings.html')
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  void handle(message, sender).then(sendResponse)
  return true
})

chrome.runtime.onConnect.addListener((port) => {
  if (isSettingsPort(port)) serveSettingsPort(port)
})

chrome.storage.onChanged?.addListener((changes, areaName) => {
  if (areaName !== 'local') return
  const state = changes.state?.newValue as Local | undefined
  if (!state) return
  for (const announce of statusSubscribers) announce(state)
})

chrome.permissions?.onRemoved?.addListener((permissions) => {
  void store.update((state) => permissionRevoked(state, permissions.origins || [])).catch(() => undefined)
})
