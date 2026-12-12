import type { Bookmarks } from '@newtab/shared'
import { edit, type Edit } from './model.ts'
import { stateStore, type Local } from './store.ts'

type Request = { kind: 'read' } | { kind: 'edit'; action: Edit }
type Response =
  | { ok: true; doc: Bookmarks; revision: number }
  | { ok: false; error: string }

const store = stateStore({
  load: async () => (await chrome.storage.local.get('state')).state as Local | undefined,
  save: (state) => chrome.storage.local.set({ state }),
})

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
  if (input.kind === 'read' && Object.keys(input).length === 1) return { kind: 'read' }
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
    const state = input.kind === 'read'
      ? await store.read()
      : await store.update((current) => ({
        doc: edit(current.doc, input.action, new Date().toISOString()),
        revision: current.revision + 1,
        pending: false,
      }))
    return { ok: true, doc: state.doc, revision: state.revision }
  } catch {
    return { ok: false, error: '操作失败' }
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  void handle(message, sender).then(sendResponse)
  return true
})
