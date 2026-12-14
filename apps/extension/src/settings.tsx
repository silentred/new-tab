import { StrictMode, useEffect, useRef, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import type { Comparison, Direction } from './binding.ts'
import { endpoint, hostPermission } from './cloud.ts'
import type { SettingsResponse } from './background.ts'
import './settings.css'

type Status = Extract<SettingsResponse, { kind: 'status' }>

const ERROR_TEXT: Record<string, string> = {
  auth: '访问密钥无效，请检查后重试。',
  network: '无法连接服务，请检查网络和服务地址。',
  invalid: '服务返回的数据无法使用，请检查服务版本。',
  service: '服务暂时不可用，请稍后重试。',
  stale: '数据已经变化，请重新验证后再次选择。',
}

function date(value: string): string {
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return '修改时间未知'
  return `${new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  }).format(parsed)} 修改`
}

function statusView(status: Status, paused: boolean): { label: string; className: string; summary: string } {
  if (paused || status.issue === 'auth' || status.issue === 'invalid') {
    return { label: '已暂停', className: 'paused', summary: '同步已暂停，请重新配置连接。' }
  }
  if (!status.enabled) {
    return { label: '仅本地', className: '', summary: '网站和分组只保存在这台设备。' }
  }
  if (status.pending) {
    return { label: '待同步', className: 'pending', summary: '更改已保存在本地，等待上传到云端。' }
  }
  return { label: '已开启', className: 'ok', summary: '本地和云端已连接，数据会自动保持同步。' }
}

function App() {
  const port = useRef<chrome.runtime.Port | null>(null)
  const reconnect = useRef<(initialize?: boolean) => chrome.runtime.Port | null>(() => null)
  const compareDialog = useRef<HTMLDialogElement>(null)
  const confirmDialog = useRef<HTMLDialogElement>(null)
  const disconnectDialog = useRef<HTMLDialogElement>(null)
  const actionLocked = useRef(false)
  const [base, setBase] = useState('')
  const [token, setToken] = useState('')
  const [status, setStatus] = useState<Status>({ kind: 'status', enabled: false, pending: false })
  const [view, setView] = useState<Comparison | null>(null)
  const [session, setSession] = useState('')
  const [direction, setDirection] = useState<Direction | null>(null)
  const [candidateActive, setCandidateActive] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const post = (message: unknown): boolean => {
    const connection = port.current || reconnect.current(false)
    if (!connection) {
      actionLocked.current = false
      setBusy(false)
      setError(ERROR_TEXT.service)
      return false
    }
    try {
      connection.postMessage(message)
      return true
    } catch {
      if (port.current === connection) port.current = null
      actionLocked.current = false
      setBusy(false)
      setError(ERROR_TEXT.service)
      return false
    }
  }

  useEffect(() => {
    let active = true
    const receive = (message: SettingsResponse) => {
      if (message.kind === 'configuration') {
        setBase(message.base || '')
      } else if (message.kind === 'status') {
        setStatus(message)
        setError(message.issue ? ERROR_TEXT[message.issue] || ERROR_TEXT.service : '')
        if (message.live) return
        actionLocked.current = false
        setCandidateActive(false)
        setToken('')
        setBusy(false)
        setView(null)
        setDirection(null)
        compareDialog.current?.close()
        confirmDialog.current?.close()
        disconnectDialog.current?.close()
      } else if (message.kind === 'compared') {
        actionLocked.current = false
        setCandidateActive(true)
        setView(message.view)
        setSession(message.session)
        setDirection(null)
        setBusy(false)
        setError('')
        confirmDialog.current?.close()
        if (!compareDialog.current?.open) compareDialog.current?.showModal()
      } else {
        setError(ERROR_TEXT[message.code] || ERROR_TEXT.service)
        confirmDialog.current?.close()
        compareDialog.current?.close()
        setDirection(null)
        setView(null)
        actionLocked.current = false
        setCandidateActive(false)
        setBusy(false)
      }
    }
    const open = (initialize = false): chrome.runtime.Port | null => {
      if (!active) return null
      let connection: chrome.runtime.Port
      try {
        connection = chrome.runtime.connect({ name: 'settings' })
      } catch {
        return null
      }
      const disconnected = () => {
        connection.onMessage.removeListener(receive)
        connection.onDisconnect.removeListener(disconnected)
        if (!active || port.current !== connection) return
        port.current = null
        actionLocked.current = false
        setBusy(false)
        setError(ERROR_TEXT.service)
      }
      port.current = connection
      connection.onMessage.addListener(receive)
      connection.onDisconnect.addListener(disconnected)
      if (initialize) {
        try {
          connection.postMessage({ kind: 'configuration' })
          connection.postMessage({ kind: 'status' })
        } catch {
          port.current = null
          return null
        }
      }
      return connection
    }
    reconnect.current = open
    open(true)
    return () => {
      active = false
      reconnect.current = () => null
      const connection = port.current
      port.current = null
      connection?.disconnect()
    }
  }, [])

  const changeBase = (value: string) => {
    setBase(value)
    setToken('')
    setError('')
  }

  const verify = async (event: FormEvent) => {
    event.preventDefault()
    if (actionLocked.current) return
    setError('')
    let clean: string
    try {
      clean = endpoint(base)
      if (!token || /\s/.test(token)) throw new Error('invalid token')
    } catch {
      setError('请检查服务地址和访问密钥。只有 127.0.0.1 和 localhost 可以使用 HTTP。')
      return
    }

    actionLocked.current = true
    setBusy(true)
    try {
      const origin = hostPermission(clean)
      const granted = await chrome.permissions.request({ origins: [origin] })
      if (!granted) throw new Error('permission')
      setBase(clean)
      setCandidateActive(true)
      post({ kind: 'preview', candidate: { base: clean, token } })
    } catch {
      actionLocked.current = false
      setBusy(false)
      setError('未授权，仍保留原有配置。')
    }
  }

  const cancelComparison = () => {
    actionLocked.current = false
    compareDialog.current?.close()
    confirmDialog.current?.close()
    setView(null)
    setDirection(null)
    setCandidateActive(false)
    setBusy(false)
    post({ kind: 'cancel' })
    post({ kind: 'configuration' })
  }

  const choose = (next: Direction) => {
    setDirection(next)
    compareDialog.current?.close()
    confirmDialog.current?.showModal()
  }

  const backToComparison = () => {
    confirmDialog.current?.close()
    setDirection(null)
    compareDialog.current?.showModal()
  }

  const bind = () => {
    if (!direction || actionLocked.current) return
    actionLocked.current = true
    setBusy(true)
    post({ kind: 'bind', direction, session })
  }

  const disconnect = () => {
    if (actionLocked.current) return
    actionLocked.current = true
    setBusy(true)
    disconnectDialog.current?.close()
    post({ kind: 'disconnect' })
  }

  const paused = candidateActive && status.enabled
  const currentStatus = statusView(status, paused)
  const source = direction === 'push' ? view?.local : view?.remote
  const target = direction === 'push' ? '云端' : '本地'
  const overwritten = direction === 'push' ? view?.remote : view?.local
  const zeroWarning = source?.sites === 0 && (overwritten?.sites || 0) > 0

  return <main className="settings-page">
    <a className="back-link" href="newtab.html">←　返回新标签页</a>
    <header>
      <p className="eyebrow">NEWTAB</p>
      <h1>设置</h1>
      <p>管理你的私有同步连接。不开启同步时，所有数据只保存在当前设备。</p>
    </header>

    <section className="panel" aria-labelledby="sync-title">
      <div className="panel-head">
        <div><h2 id="sync-title">云端同步</h2><p>{currentStatus.summary}</p></div>
        <span className={`badge ${currentStatus.className}`}>{currentStatus.label}</span>
      </div>
      {status.lastSync && <p className="field-hint">上次同步：{date(status.lastSync).replace(' 修改', '')}</p>}

      <form onSubmit={(event) => void verify(event)}>
        <label htmlFor="endpoint">服务地址</label>
        <input id="endpoint" type="url" inputMode="url" autoComplete="url" placeholder="https://newtab.example.com" value={base} onChange={(event) => changeBase(event.target.value)} disabled={busy} required />
        <p className="field-hint">使用 HTTPS 地址。本机测试可填 http://127.0.0.1:8787。仅申请访问所填主机。</p>

        <label htmlFor="token">访问密钥（Token）</label>
        <input id="token" type="password" autoComplete="off" placeholder={status.enabled ? '输入密钥以重新验证' : '输入部署时设置的密钥'} value={token} onChange={(event) => { setToken(event.target.value); setError('') }} disabled={busy} required />
        <p className="field-hint">密钥不会预填，也不会写入收藏、日志或请求地址。</p>

        {error && <div className="error-box" role="alert"><strong>连接未完成</strong><span>{error}</span></div>}

        <div className="form-actions">
          {status.enabled && <button className="quiet danger" type="button" disabled={busy} onClick={() => disconnectDialog.current?.showModal()}>关闭同步</button>}
          <button className="primary" type="submit" disabled={busy}>{busy ? '正在验证…' : status.enabled ? '重新验证连接' : '验证连接'}</button>
        </div>
      </form>
    </section>

    <p className="privacy-note">同步是可选功能。关闭同步不会删除本地或云端的收藏。</p>

    <dialog className="modal compare-modal" ref={compareDialog} aria-labelledby="compare-title" onCancel={(event) => { event.preventDefault(); cancelComparison() }}>
      {view && <>
        <div className="modal-head"><div><p className="eyebrow">连接成功</p><h2 id="compare-title">首次同步，保留哪一份？</h2></div></div>
        <p>两份数据不会自动合并。选择后还需要再次确认，此时两端都不会被修改。</p>
        <div className="comparison">
          <Snapshot title="本地" counts={view.local} />
          <Snapshot title="云端" counts={view.remote} />
        </div>
        <button className="direction" type="button" disabled={!view.remote || busy} onClick={() => choose('pull')}>
          <strong>保留云端，覆盖本地</strong>
          <span>{view.remote ? `将云端的 ${view.remote.sites} 个网站同步到这台设备` : '云端暂无数据，无法选择此方向'}</span>
        </button>
        <button className="direction" type="button" disabled={busy} onClick={() => choose('push')}>
          <strong>保留本地，覆盖云端</strong>
          <span>用本地的 {view.local.sites} 个网站替换云端数据</span>
        </button>
        <div className="modal-actions"><button className="quiet" type="button" onClick={cancelComparison}>暂不开启</button></div>
      </>}
    </dialog>

    <dialog className="modal confirm-modal" ref={confirmDialog} aria-labelledby="confirm-title" onCancel={(event) => { event.preventDefault(); backToComparison() }}>
      {view && direction && <>
        <p className="eyebrow">请再次确认</p>
        <h2 id="confirm-title">确认覆盖{target}？</h2>
        <p>{direction === 'push' ? '其他设备下次同步也会采用这个版本。' : '本机独有的网站将被替换。'}</p>
        <div className="impact">
          <span>覆盖目标</span><strong>{target} · {overwritten?.sites ?? 0} 个网站</strong>
          <span>覆盖后</span><strong>{source?.sites ?? 0} 个网站</strong>
        </div>
        {zeroWarning && <p className="zero-warning">覆盖后为 0 个网站，现有内容将被清空。</p>}
        <div className="modal-actions split">
          <button className="quiet" type="button" autoFocus disabled={busy} onClick={backToComparison}>返回</button>
          <button className="confirm" type="button" disabled={busy} onClick={bind}>{busy ? '正在确认…' : `覆盖${target}并开启同步`}</button>
        </div>
      </>}
    </dialog>

    <dialog className="modal confirm-modal" ref={disconnectDialog} aria-labelledby="disconnect-title">
      <p className="eyebrow">关闭同步</p>
      <h2 id="disconnect-title">停止这台设备的同步？</h2>
      <p>本地和云端收藏都会保留，但这台设备不再自动同步，并会清除本机保存的密钥。</p>
      <div className="modal-actions split">
        <button className="quiet" type="button" autoFocus onClick={() => disconnectDialog.current?.close()}>取消</button>
        <button className="confirm" type="button" disabled={busy} onClick={disconnect}>关闭同步</button>
      </div>
    </dialog>
  </main>
}

function Snapshot({ title, counts }: { title: string; counts: Comparison['local'] | null }) {
  return <div className={!counts ? 'missing' : ''}>
    <span>{title}</span>
    {counts ? <><strong>{counts.sites} 个网站</strong><span>{counts.groups} 个分组</span><small>{date(counts.updatedAt)}</small></> : <><strong>暂无数据</strong><small>可以用本地数据首次上传</small></>}
  </div>
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
