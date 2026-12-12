import { useEffect, useId, useRef, useState } from 'react'
import type { Bookmarks, IconSpec, Site } from '@newtab/shared'
import { Icon } from './Icon.tsx'
import { colorFor } from './icon-model.ts'
import type { Edit } from './model.ts'

export type EditorTarget =
  | { kind: 'newSite'; groupId: string }
  | { kind: 'site'; groupId: string; site: Site }
  | { kind: 'newGroup' }
  | { kind: 'group'; groupId: string }

type Props = {
  doc: Bookmarks
  target: EditorTarget
  save: (action: Edit) => Promise<void>
  close: () => void
}

const colors = ['#4169c8', '#408cda', '#2d8764', '#d95468', '#dd7199', '#e78438', '#8865bb', '#303844']

function validWebUrl(value: string, httpsOnly = false): boolean {
  try {
    const url = new URL(value)
    return (httpsOnly ? url.protocol === 'https:' : ['http:', 'https:'].includes(url.protocol))
      && url.username === '' && url.password === ''
  } catch {
    return false
  }
}

function automaticColor(value: string): string {
  try {
    return colorFor(new URL(value).hostname)
  } catch {
    return colorFor('')
  }
}

export function Editor({ doc, target, save, close }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const nameId = useId()
  const urlId = useId()
  const groupId = useId()
  const iconId = useId()
  const imageId = useId()
  const transferId = useId()
  const editingSite = target.kind === 'site' ? target.site : undefined
  const editingGroup = target.kind === 'group' ? doc.groups.find((group) => group.id === target.groupId) : undefined
  const isSite = target.kind === 'site' || target.kind === 'newSite'
  const isNew = target.kind === 'newSite' || target.kind === 'newGroup'
  const [name, setName] = useState(editingSite?.name ?? editingGroup?.name ?? '')
  const [url, setUrl] = useState(editingSite?.url ?? '')
  const [selectedGroup, setSelectedGroup] = useState(target.kind === 'site' || target.kind === 'newSite' ? target.groupId : '')
  const [icon, setIcon] = useState<IconSpec>(editingSite?.icon ?? { type: 'text', color: automaticColor('') })
  const [customColor, setCustomColor] = useState(Boolean(editingSite))
  const [transfer, setTransfer] = useState(doc.groups.find((group) => group.id !== editingGroup?.id)?.id ?? '')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)

  function clearError(field: string) {
    setErrors((current) => {
      if (!(field in current)) return current
      const next = { ...current }
      delete next[field]
      return next
    })
  }

  useEffect(() => {
    const node = dialog.current
    if (node && !node.open) node.showModal()
  }, [])

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    const cleanName = name.trim()
    const nextErrors: Record<string, string> = {}
    if (!cleanName) nextErrors.name = isSite ? '请输入网站名称' : '请输入分组名称'
    if (isSite && !validWebUrl(url.trim())) nextErrors.url = '请输入有效的 HTTP 或 HTTPS 地址'
    if (isSite && icon.type === 'image' && !validWebUrl(icon.url.trim(), true)) nextErrors.image = '图片地址必须使用 HTTPS'
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors)
      return
    }

    const action: Edit = isSite
      ? {
          kind: 'site',
          group: selectedGroup,
          site: {
            id: editingSite?.id ?? crypto.randomUUID(),
            name: cleanName,
            url: url.trim(),
            icon: icon.type === 'image' ? { ...icon, url: icon.url.trim() } : icon,
          },
        }
      : { kind: 'group', id: editingGroup?.id ?? crypto.randomUUID(), name: cleanName }

    setSaving(true)
    setErrors({})
    try {
      await save(action)
      close()
    } catch (error) {
      setErrors({ form: error instanceof Error ? error.message : '保存失败，请重试' })
    } finally {
      setSaving(false)
    }
  }

  async function remove() {
    if (target.kind === 'site') {
      if (!confirm(`确定删除“${target.site.name}”吗？`)) return
      await performRemove({ kind: 'removeSite', id: target.site.id })
      return
    }
    if (target.kind !== 'group' || !editingGroup) return
    const receivingGroup = doc.groups.find((group) => group.id === transfer)
    if (editingGroup.sites.length > 0 && !receivingGroup) {
      setErrors({ form: '请先选择接收网站的分组' })
      return
    }
    const message = editingGroup.sites.length > 0
      ? `确定删除“${editingGroup.name}”，并将其中 ${editingGroup.sites.length} 个网站移至“${receivingGroup?.name}”吗？`
      : `确定删除空分组“${editingGroup.name}”吗？`
    if (!confirm(message)) return
    const action: Edit = editingGroup.sites.length > 0
      ? { kind: 'removeGroup', id: editingGroup.id, into: transfer }
      : { kind: 'removeGroup', id: editingGroup.id }
    await performRemove(action)
  }

  async function performRemove(action: Edit) {
    setSaving(true)
    setErrors({})
    try {
      await save(action)
      close()
    } catch (error) {
      setErrors({ form: error instanceof Error ? error.message : '删除失败，请重试' })
    } finally {
      setSaving(false)
    }
  }

  function changeIconType(type: IconSpec['type']) {
    const color = icon.color
    setIcon(type === 'image' ? { type, color, url: icon.type === 'image' ? icon.url : '' } : { type, color })
  }

  const title = isSite ? `${isNew ? '新增' : '编辑'}网站` : `${isNew ? '新增' : '编辑'}分组`
  const canDeleteGroup = target.kind === 'group' && doc.groups.length > 1
  const previewSite: Site = {
    id: editingSite?.id ?? 'preview',
    name,
    url,
    icon,
  }

  return (
    <dialog ref={dialog} className="editor" aria-labelledby="editor-title" onClose={close}>
      <form onSubmit={submit}>
        <header className="editor-head">
          {isSite && <Icon site={previewSite} className="icon-preview" />}
          <div>
            <h2 id="editor-title">{title}</h2>
            <p>{isSite ? '保存后立即出现在新标签页' : '给常用网站留一个清晰的位置'}</p>
          </div>
          <button type="button" className="icon-button close-button" aria-label="关闭" onClick={() => dialog.current?.close()}>×</button>
        </header>

        <label htmlFor={nameId}>名称</label>
        <input id={nameId} value={name} autoFocus onChange={(event) => { setName(event.target.value); clearError('name') }} aria-invalid={!!errors.name} aria-describedby={errors.name ? `${nameId}-error` : undefined} placeholder={isSite ? '例如：GitHub' : '例如：工作'} />
        {errors.name && <p className="field-error" id={`${nameId}-error`}>{errors.name}</p>}

        {isSite && <>
          <label htmlFor={urlId}>网址</label>
          <input id={urlId} type="url" value={url} onChange={(event) => {
            const nextUrl = event.target.value
            setUrl(nextUrl)
            if (!customColor) setIcon((current) => ({ ...current, color: automaticColor(nextUrl) }))
            clearError('url')
          }} aria-invalid={!!errors.url} aria-describedby={errors.url ? `${urlId}-error` : undefined} placeholder="https://example.com" />
          {errors.url && <p className="field-error" id={`${urlId}-error`}>{errors.url}</p>}

          <label htmlFor={groupId}>分组</label>
          <select id={groupId} value={selectedGroup} onChange={(event) => setSelectedGroup(event.target.value)}>
            {doc.groups.map((group) => <option value={group.id} key={group.id}>{group.name}</option>)}
          </select>

          <label htmlFor={iconId}>图标</label>
          <select id={iconId} value={icon.type} onChange={(event) => changeIconType(event.target.value as IconSpec['type'])}>
            <option value="text">文字图标</option>
            <option value="image">图片 URL</option>
            <option value="favicon">网站图标（Favicon）</option>
          </select>

          {icon.type === 'image' && <>
            <label htmlFor={imageId}>图片地址</label>
            <input id={imageId} type="url" value={icon.url} onChange={(event) => { setIcon({ ...icon, url: event.target.value }); clearError('image') }} aria-invalid={!!errors.image} aria-describedby={errors.image ? `${imageId}-error` : undefined} placeholder="https://example.com/icon.png" />
            {errors.image && <p className="field-error" id={`${imageId}-error`}>{errors.image}</p>}
          </>}

          <fieldset className="color-fieldset">
            <legend>背景色</legend>
            <div className="swatches">
              {colors.map((color) => <button key={color} type="button" aria-label={`选择颜色 ${color}`} aria-pressed={icon.color === color} style={{ '--swatch': color } as React.CSSProperties} onClick={() => { setCustomColor(true); setIcon({ ...icon, color }) }} />)}
            </div>
          </fieldset>
        </>}

        {target.kind === 'group' && editingGroup && editingGroup.sites.length > 0 && canDeleteGroup && <>
          <label htmlFor={transferId}>删除时将 {editingGroup.sites.length} 个网站移至</label>
          <select id={transferId} value={transfer} onChange={(event) => setTransfer(event.target.value)}>
            {doc.groups.filter((group) => group.id !== editingGroup.id).map((group) => <option value={group.id} key={group.id}>{group.name}</option>)}
          </select>
        </>}

        {errors.form && <p className="form-error" role="alert">{errors.form}</p>}
        <footer className="editor-actions">
          {!isNew && <button type="button" className="danger-button" disabled={saving || (target.kind === 'group' && !canDeleteGroup)} title={target.kind === 'group' && !canDeleteGroup ? '至少保留一个分组' : undefined} onClick={() => void remove()}>删除</button>}
          <button type="button" disabled={saving} onClick={() => dialog.current?.close()}>取消</button>
          <button type="submit" className="primary-button" disabled={saving}>{saving ? '保存中…' : '保存'}</button>
        </footer>
      </form>
    </dialog>
  )
}
