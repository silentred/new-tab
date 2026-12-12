import { StrictMode, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { Bookmarks, Group, Site } from '@newtab/shared'
import { Board, SiteSortContext, useGroupDrag, useSiteDrag, useSiteZone } from './Board.tsx'
import { Editor, type EditorTarget } from './Editor.tsx'
import { Icon } from './Icon.tsx'
import type { Edit } from './model.ts'
import { reconcileSnapshot, watchSync } from './sync.ts'
import './home.css'

type ReadResponse = { ok: true; doc: Bookmarks; revision: number } | { ok: false; error: string }
type Snapshot = { doc: Bookmarks; revision: number }

const PlusIcon = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M12 5v14" /></svg>
const SettingsIcon = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9.5 4 .6-2h3.8l.6 2 2.5 1.5 2.1-.5 1.9 3.4-1.5 1.6v4l1.5 1.6-1.9 3.4-2.1-.5-2.5 1.5-.6 2h-3.8l-.6-2L7 18.5l-2.1.5L3 15.6 4.5 14v-4L3 8.4 4.9 5l2.1.5z" /><circle cx="12" cy="12" r="3.3" /></svg>

function SiteTile({ group, site, edit }: { group: string; site: Site; edit: () => void }) {
  const drag = useSiteDrag(group, site.id)
  const dropClass = drag.dropEdge ? ` drop-${drag.dropEdge}` : ''
  return <article ref={drag.setNodeRef} className={`site${dropClass}${drag.isDragging ? ' is-dragging' : ''}`}>
    <a href={site.url} title={site.name} draggable={false} onClick={drag.suppressClick}>
      <span ref={drag.setActivatorNodeRef} className="site-drag-handle" {...drag.attributes} {...drag.listeners}>
        <Icon site={site} />
      </span>
      <span className="site-name">{site.name}</span>
    </a>
    <button className="site-more" type="button" aria-label={`编辑网站 ${site.name}`} onClick={edit}>•••</button>
  </article>
}

function GroupSection({
  group,
  editGroup,
  newSite,
  editSite,
}: {
  group: Group
  editGroup: (element: HTMLElement) => void
  newSite: (element: HTMLElement) => void
  editSite: (site: Site, element: HTMLElement) => void
}) {
  const drag = useGroupDrag(group.id)
  const zone = useSiteZone(group.id)
  const dropClass = drag.dropEdge ? ` drop-${drag.dropEdge}` : ''
  const zoneClass = zone.isDropTarget ? ' is-drop-target' : ''

  return <section ref={drag.setNodeRef} className={`group${dropClass}${drag.isDragging ? ' is-dragging' : ''}`}>
    <header className="group-head">
      <h2><span ref={drag.setActivatorNodeRef} className="group-drag-handle" {...drag.attributes} {...drag.listeners}>{group.name}</span></h2>
      <span>{group.sites.length}</span>
      <div className="rule" />
      <button className="group-more icon-button" type="button" aria-label={`管理分组 ${group.name}`} onClick={(event) => editGroup(event.currentTarget)}>•••</button>
      <button className="icon-button" type="button" aria-label={`在 ${group.name} 中新增网站`} onClick={(event) => newSite(event.currentTarget)}><PlusIcon /></button>
    </header>
    <SiteSortContext ids={group.sites.map((site) => site.id)}>
      {group.sites.length > 0
        ? <div ref={zone.setNodeRef} className={`sites${zoneClass}`}>{group.sites.map((site) => <SiteTile
            key={site.id}
            group={group.id}
            site={site}
            edit={() => {
              const focused = document.activeElement
              if (focused instanceof HTMLElement) editSite(site, focused)
            }}
          />)}</div>
        : <button ref={zone.setNodeRef} className={`empty-state${zoneClass}`} type="button" onClick={(event) => newSite(event.currentTarget)}>
            <span className="empty-plus"><PlusIcon /></span>
            <span><strong>添加第一个网站</strong><small>把经常访问的地方放在这里</small></span>
          </button>}
    </SiteSortContext>
  </section>
}

export function Home() {
  const [snapshot, setSnapshot] = useState<Snapshot>()
  const [editor, setEditor] = useState<EditorTarget>()
  const [loadError, setLoadError] = useState('')
  const [settingsError, setSettingsError] = useState('')
  const trigger = useRef<HTMLElement | null>(null)
  const hasOptionsPage = typeof chrome.runtime.getManifest().options_page === 'string'

  useEffect(() => {
    let active = true
    let readGeneration = 0
    const requestSync = () => { void chrome.runtime.sendMessage({ kind: 'sync' }).catch(() => undefined) }
    const stopWatching = watchSync(window, requestSync)
    const apply = (nextDoc: Bookmarks, nextRevision: number, authoritative = false) => {
      if (!active) return
      setLoadError('')
      setSnapshot((current) => reconcileSnapshot(
        current,
        { doc: nextDoc, revision: nextRevision },
        authoritative,
      ))
    }
    const readLatest = (authoritative: boolean, syncAfter = false) => {
      const generation = ++readGeneration
      void chrome.runtime.sendMessage({ kind: 'read' }).then((response: ReadResponse) => {
        if (!active) return
        if (generation !== readGeneration) {
          if (syncAfter) requestSync()
          return
        }
        if (response?.ok) {
          apply(response.doc, response.revision, authoritative)
        } else setLoadError('暂时无法读取收藏，请刷新后重试。')
        if (syncAfter) requestSync()
      }).catch(() => active && generation === readGeneration && setLoadError('暂时无法读取收藏，请刷新后重试。'))
    }
    const changed = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'local' && changes.state) readLatest(true)
    }
    chrome.storage.onChanged.addListener(changed)
    readLatest(false, true)
    return () => {
      active = false
      stopWatching()
      chrome.storage.onChanged.removeListener(changed)
    }
  }, [])

  function openEditor(next: EditorTarget, element: HTMLElement) {
    trigger.current = element
    setEditor(next)
  }

  function closeEditor() {
    setEditor(undefined)
    requestAnimationFrame(() => trigger.current?.focus())
  }

  async function save(action: Edit) {
    const result: ReadResponse = await chrome.runtime.sendMessage({ kind: 'edit', action })
    if (!result?.ok) throw new Error('保存失败，请重试')
    setSnapshot((current) => current && result.revision < current.revision
      ? current
      : { doc: result.doc, revision: result.revision })
  }

  async function openOptions() {
    setSettingsError('')
    try {
      await chrome.runtime.openOptionsPage()
    } catch {
      setSettingsError('无法打开设置，请重新加载扩展后重试。')
    }
  }

  if (!snapshot) return <div className="loading" role="status">{loadError || '正在准备你的新标签页…'}</div>
  const { doc } = snapshot

  return <>
    <nav className="tools" aria-label="新标签页操作">
      <div className="add-menu">
        <button className="icon-button" type="button" aria-label="新增" aria-haspopup="menu"><PlusIcon /></button>
        <div className="menu" role="menu">
          <button type="button" role="menuitem" onClick={(event) => openEditor({ kind: 'newSite', groupId: doc.groups[0].id }, event.currentTarget)}>新增网站<span>添加一个常用链接</span></button>
          <button type="button" role="menuitem" onClick={(event) => openEditor({ kind: 'newGroup' }, event.currentTarget)}>新增分组<span>整理不同场景的网站</span></button>
        </div>
      </div>
      {settingsError && <p className="settings-error" role="alert">{settingsError}</p>}
      {hasOptionsPage && <button className="icon-button" type="button" aria-label="设置" onClick={() => void openOptions()}><SettingsIcon /></button>}
    </nav>

    <main>
      <Board doc={doc} save={save}>
        {doc.groups.map((group) => <GroupSection
          key={group.id}
          group={group}
          editGroup={(element) => openEditor({ kind: 'group', groupId: group.id }, element)}
          newSite={(element) => openEditor({ kind: 'newSite', groupId: group.id }, element)}
          editSite={(site, element) => openEditor({ kind: 'site', groupId: group.id, site }, element)}
        />)}
      </Board>
    </main>
    {editor && <Editor doc={doc} target={editor} save={save} close={closeEditor} />}
  </>
}

const root = document.querySelector('#root')
if (!root) throw new Error('页面缺少根节点')
createRoot(root).render(<StrictMode><Home /></StrictMode>)
