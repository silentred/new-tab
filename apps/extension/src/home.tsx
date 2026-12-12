import { StrictMode, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { Bookmarks, Site } from '@newtab/shared'
import { Editor, type EditorTarget } from './Editor.tsx'
import type { Edit } from './model.ts'
import './home.css'

type ReadResponse = { ok: true; doc: Bookmarks; revision: number } | { ok: false; error: string }

const PlusIcon = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M12 5v14" /></svg>
const SettingsIcon = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9.5 4 .6-2h3.8l.6 2 2.5 1.5 2.1-.5 1.9 3.4-1.5 1.6v4l1.5 1.6-1.9 3.4-2.1-.5-2.5 1.5-.6 2h-3.8l-.6-2L7 18.5l-2.1.5L3 15.6 4.5 14v-4L3 8.4 4.9 5l2.1.5z" /><circle cx="12" cy="12" r="3.3" /></svg>

function initials(name: string): string {
  return Array.from(name.trim()).slice(0, 2).join('')
}

function SiteTile({ site, edit }: { site: Site; edit: () => void }) {
  return <article className="site" style={{ '--tile-color': site.icon.color } as React.CSSProperties}>
    <a href={site.url} title={site.name} draggable={false}>
      <span className="site-icon" aria-hidden="true">{initials(site.name)}</span>
      <span className="site-name">{site.name}</span>
    </a>
    <button className="site-more" type="button" aria-label={`编辑网站 ${site.name}`} onClick={edit}>•••</button>
  </article>
}

export function Home() {
  const [doc, setDoc] = useState<Bookmarks>()
  const [revision, setRevision] = useState(-1)
  const [editor, setEditor] = useState<EditorTarget>()
  const [loadError, setLoadError] = useState('')
  const trigger = useRef<HTMLElement | null>(null)

  useEffect(() => {
    let active = true
    const apply = (nextDoc: Bookmarks, nextRevision: number) => {
      if (!active) return
      setRevision((current) => {
        if (nextRevision < current) return current
        setDoc(nextDoc)
        setLoadError('')
        return nextRevision
      })
    }
    const changed = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area !== 'local') return
      const state = changes.state?.newValue as { doc?: Bookmarks; revision?: number } | undefined
      if (state?.doc && typeof state.revision === 'number') apply(state.doc, state.revision)
    }
    chrome.storage.onChanged.addListener(changed)
    void chrome.runtime.sendMessage({ kind: 'read' }).then((response: ReadResponse) => {
      if (response?.ok) apply(response.doc, response.revision)
      else if (active) setLoadError('暂时无法读取收藏，请刷新后重试。')
    }).catch(() => active && setLoadError('暂时无法读取收藏，请刷新后重试。'))
    return () => {
      active = false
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
    setRevision((current) => {
      if (result.revision < current) return current
      setDoc(result.doc)
      return result.revision
    })
  }

  if (!doc) return <div className="loading" role="status">{loadError || '正在准备你的新标签页…'}</div>

  return <>
    <nav className="tools" aria-label="新标签页操作">
      <div className="add-menu">
        <button className="icon-button" type="button" aria-label="新增" aria-haspopup="menu"><PlusIcon /></button>
        <div className="menu" role="menu">
          <button type="button" role="menuitem" onClick={(event) => openEditor({ kind: 'newSite', groupId: doc.groups[0].id }, event.currentTarget)}>新增网站<span>添加一个常用链接</span></button>
          <button type="button" role="menuitem" onClick={(event) => openEditor({ kind: 'newGroup' }, event.currentTarget)}>新增分组<span>整理不同场景的网站</span></button>
        </div>
      </div>
      <button className="icon-button" type="button" aria-label="设置" onClick={() => void chrome.runtime.openOptionsPage()}><SettingsIcon /></button>
    </nav>

    <main>
      {doc.groups.map((group) => <section className="group" key={group.id}>
        <header className="group-head">
          <h2>{group.name}</h2>
          <span>{group.sites.length}</span>
          <div className="rule" />
          <button className="group-more icon-button" type="button" aria-label={`管理分组 ${group.name}`} onClick={(event) => openEditor({ kind: 'group', groupId: group.id }, event.currentTarget)}>•••</button>
          <button className="icon-button" type="button" aria-label={`在 ${group.name} 中新增网站`} onClick={(event) => openEditor({ kind: 'newSite', groupId: group.id }, event.currentTarget)}><PlusIcon /></button>
        </header>
        {group.sites.length > 0
          ? <div className="sites">{group.sites.map((site) => <SiteTile key={site.id} site={site} edit={() => {
              const focused = document.activeElement
              if (focused instanceof HTMLElement) openEditor({ kind: 'site', groupId: group.id, site }, focused)
            }} />)}</div>
          : <button className="empty-state" type="button" onClick={(event) => openEditor({ kind: 'newSite', groupId: group.id }, event.currentTarget)}>
              <span className="empty-plus"><PlusIcon /></span>
              <span><strong>添加第一个网站</strong><small>把经常访问的地方放在这里</small></span>
            </button>}
      </section>)}
    </main>
    {editor && <Editor doc={doc} target={editor} save={save} close={closeEditor} />}
  </>
}

const root = document.querySelector('#root')
if (!root) throw new Error('页面缺少根节点')
createRoot(root).render(<StrictMode><Home /></StrictMode>)
