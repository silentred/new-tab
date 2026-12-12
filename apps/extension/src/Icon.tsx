import { useEffect, useState } from 'react'
import type { Site } from '@newtab/shared'
import { letters } from './icon-model.ts'

type Props = {
  site: Site
  className?: string
}

function favicon(pageUrl: string): string {
  const url = new URL(chrome.runtime.getURL('/_favicon/'))
  url.searchParams.set('pageUrl', pageUrl)
  url.searchParams.set('size', '64')
  return url.href
}

export function Icon({ site, className = '' }: Props) {
  const source = site.icon.type === 'image'
    ? site.icon.url
    : site.icon.type === 'favicon'
      ? favicon(site.url)
      : undefined
  const [failed, setFailed] = useState(false)

  useEffect(() => setFailed(false), [source])

  const classes = ['site-icon', className].filter(Boolean).join(' ')
  const style = { '--tile-color': site.icon.color } as React.CSSProperties
  if (source && !failed) {
    return <span className={classes} style={style} aria-hidden="true">
      <img src={source} alt="" referrerPolicy="no-referrer" draggable={false} onError={() => setFailed(true)} />
    </span>
  }
  return <span className={classes} style={style} aria-hidden="true">{letters(site.name) || 'Aa'}</span>
}
