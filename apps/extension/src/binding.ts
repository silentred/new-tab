import type { Bookmarks } from '@newtab/shared'
import { CloudError, type Remote } from './cloud.ts'
import type { Local } from './store.ts'

export type Direction = 'pull' | 'push'
type Counts = { groups: number; sites: number; updatedAt: string }
export type Comparison = {
  revision: number
  etag: string | null
  local: Counts
  remote: Counts | null
}

function counts(doc: Bookmarks): Counts {
  return {
    groups: doc.groups.length,
    sites: doc.groups.reduce((total, group) => total + group.sites.length, 0),
    updatedAt: doc.updatedAt,
  }
}

export function compare(state: Local, remote: Remote): Comparison {
  if (remote.kind === 'unchanged') throw new CloudError('invalid')
  return {
    revision: state.revision,
    etag: remote.kind === 'found' ? remote.etag : null,
    local: counts(state.doc),
    remote: remote.kind === 'found' ? counts(remote.doc) : null,
  }
}

export function confirm(
  state: Local,
  view: Comparison,
  remote: Remote,
  direction: Direction,
): Bookmarks {
  if (view.revision !== state.revision || view.etag !== compare(state, remote).etag) {
    throw new CloudError('stale')
  }
  if (direction === 'push') return state.doc
  if (remote.kind !== 'found') throw new CloudError('invalid')
  return remote.doc
}

export function disconnect(state: Local): Local {
  const { binding: _binding, issue: _issue, ...kept } = state
  return { ...kept, revision: state.revision + 1, pending: false }
}
