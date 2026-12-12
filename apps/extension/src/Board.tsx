import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  pointerWithin,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
} from '@dnd-kit/core'
import {
  rectSortingStrategy,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { createContext, useContext, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import type { Bookmarks } from '@newtab/shared'
import { drop, type Drag, type Target } from './drop.ts'
import type { Edit } from './model.ts'

type Edge = 'before' | 'after'
type Indicator = { target: Target; edge?: Edge }
type BoardState = {
  indicator: Indicator | null
  consumeClick: (id: string, event: MouseEvent<HTMLAnchorElement>) => boolean
}

const BoardContext = createContext<BoardState | null>(null)

function useBoardState(): BoardState {
  const state = useContext(BoardContext)
  if (!state) throw new Error('拖拽项目必须位于 Board 内')
  return state
}

function targetFrom(event: DragOverEvent | DragEndEvent, pointerX: number | undefined): Target | null {
  const target = event.over?.data.current?.target as Target | undefined
  if (!target) return null
  if (!target.site) return target
  const x = pointerX ?? (event.active.rect.current.translated
    ? event.active.rect.current.translated.left + event.active.rect.current.translated.width / 2
    : undefined)
  return { ...target, after: x === undefined ? false : x > event.over!.rect.left + event.over!.rect.width / 2 }
}

function indicatorFor(doc: Bookmarks, drag: Drag, target: Target): Indicator {
  if (drag.kind === 'group') {
    const from = doc.groups.findIndex((group) => group.id === drag.id)
    const to = doc.groups.findIndex((group) => group.id === target.group)
    return { target, edge: from >= 0 && from < to ? 'after' : 'before' }
  }
  if (!target.site) return { target }
  const sourceGroup = doc.groups.find((group) => group.sites.some((site) => site.id === drag.id))
  const targetGroup = doc.groups.find((group) => group.id === target.group)
  const from = sourceGroup?.sites.findIndex((site) => site.id === drag.id) ?? -1
  const to = targetGroup?.sites.findIndex((site) => site.id === target.site) ?? -1
  const edge = sourceGroup === targetGroup && from >= 0 && from < to
    ? 'after'
    : target.after ? 'after' : 'before'
  return { target, edge }
}

export function Board({ doc, save, children }: { doc: Bookmarks; save: (action: Edit) => Promise<void>; children: ReactNode }) {
  const [indicator, setIndicator] = useState<Indicator | null>(null)
  const pointerX = useRef<number | undefined>(undefined)
  const suppressedSite = useRef<string | null>(null)
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  useEffect(() => {
    const rememberPointer = (event: PointerEvent) => { pointerX.current = event.clientX }
    window.addEventListener('pointermove', rememberPointer, { passive: true })
    return () => window.removeEventListener('pointermove', rememberPointer)
  }, [])

  const collisionDetection: CollisionDetection = (args) => {
    const drag = args.active.data.current?.drag as Drag | undefined
    if (!drag) return []
    const accepted = (accept: string) => args.droppableContainers.filter((container) => container.data.current?.accept === accept)
    if (drag.kind === 'group') {
      const groups = accepted('group')
      return args.pointerCoordinates
        ? pointerWithin({ ...args, droppableContainers: groups })
        : closestCenter({ ...args, droppableContainers: groups })
    }
    const sites = accepted('site')
    const zones = accepted('zone')
    if (args.pointerCoordinates) {
      const siteHits = pointerWithin({ ...args, droppableContainers: sites })
      if (siteHits.length > 0) return siteHits
      const zoneHits = pointerWithin({ ...args, droppableContainers: zones })
      if (zoneHits.length > 0) return zoneHits
      return []
    } else {
      const siteHits = closestCenter({ ...args, droppableContainers: sites })
      if (siteHits.length > 0) return siteHits
    }
    return closestCenter({ ...args, droppableContainers: zones })
  }

  function updateIndicator(event: DragOverEvent) {
    const drag = event.active.data.current?.drag as Drag | undefined
    const target = targetFrom(event, event.activatorEvent instanceof KeyboardEvent ? undefined : pointerX.current)
    setIndicator(drag && target ? indicatorFor(doc, drag, target) : null)
  }

  function finishDrag(event: DragEndEvent) {
    setIndicator(null)
    const drag = event.active.data.current?.drag as Drag | undefined
    if (!drag) return
    if (drag.kind === 'site') {
      suppressedSite.current = drag.id
      window.setTimeout(() => {
        if (suppressedSite.current === drag.id) suppressedSite.current = null
      }, 0)
    }
    const x = event.activatorEvent instanceof KeyboardEvent ? undefined : pointerX.current
    const action = drop(doc, drag, targetFrom(event, x))
    if (action) void save(action)
  }

  const state = useMemo<BoardState>(() => ({
    indicator,
    consumeClick(id, event) {
      if (suppressedSite.current !== id) return false
      suppressedSite.current = null
      return !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey
    },
  }), [indicator])

  return <BoardContext value={state}>
    <DndContext
      sensors={sensors}
      collisionDetection={collisionDetection}
      onDragStart={() => setIndicator(null)}
      onDragOver={updateIndicator}
      onDragCancel={() => setIndicator(null)}
      onDragEnd={finishDrag}
    >
      <SortableContext items={doc.groups.map((group) => `group/${group.id}`)} strategy={verticalListSortingStrategy}>
        {children}
      </SortableContext>
    </DndContext>
  </BoardContext>
}

export function SiteSortContext({ ids, children }: { ids: string[]; children: ReactNode }) {
  return <SortableContext items={ids.map((id) => `site/${id}`)} strategy={rectSortingStrategy}>{children}</SortableContext>
}

export function useGroupDrag(id: string) {
  const { indicator } = useBoardState()
  const sortable = useSortable({
    id: `group/${id}`,
    data: { accept: 'group', drag: { kind: 'group', id } satisfies Drag, target: { group: id } satisfies Target },
  })
  return {
    ...sortable,
    dropEdge: indicator?.target.group === id && !indicator.target.site ? indicator.edge : undefined,
  }
}

export function useSiteDrag(group: string, id: string) {
  const { indicator, consumeClick } = useBoardState()
  const sortable = useSortable({
    id: `site/${id}`,
    data: { accept: 'site', drag: { kind: 'site', id } satisfies Drag, target: { group, site: id } satisfies Target },
  })
  return {
    ...sortable,
    dropEdge: indicator?.target.group === group && indicator.target.site === id ? indicator.edge : undefined,
    suppressClick: (event: MouseEvent<HTMLAnchorElement>) => {
      if (consumeClick(id, event)) event.preventDefault()
    },
  }
}

export function useSiteZone(group: string) {
  const { indicator } = useBoardState()
  const droppable = useDroppable({
    id: `zone/${group}`,
    data: { accept: 'zone', target: { group } satisfies Target },
  })
  return {
    ...droppable,
    isDropTarget: indicator?.target.group === group && !indicator.target.site,
  }
}
