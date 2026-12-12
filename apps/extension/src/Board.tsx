import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragMoveEvent,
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
import { boardCollisionDetection, commitDrop, placement, type Drag, type Target } from './drop.ts'
import type { Edit } from './model.ts'

type Edge = 'before' | 'after'
type Indicator = { target: Target; edge?: Edge }
type BoardState = {
  indicator: Indicator | null
  emptyGroups: ReadonlySet<string>
  consumeClick: (id: string, event: MouseEvent<HTMLAnchorElement>) => boolean
}

const BoardContext = createContext<BoardState | null>(null)

function useBoardState(): BoardState {
  const state = useContext(BoardContext)
  if (!state) throw new Error('拖拽项目必须位于 Board 内')
  return state
}

function targetFrom(event: DragMoveEvent | DragOverEvent | DragEndEvent, pointerX: number | undefined): Target | null {
  const target = event.over?.data.current?.target as Target | undefined
  if (!target) return null
  if (!target.site) return target
  const x = pointerX ?? (event.active.rect.current.translated
    ? event.active.rect.current.translated.left + event.active.rect.current.translated.width / 2
    : undefined)
  return { ...target, after: x === undefined ? false : x > event.over!.rect.left + event.over!.rect.width / 2 }
}

export function Board({ doc, save, children }: { doc: Bookmarks; save: (action: Edit) => Promise<void>; children: ReactNode }) {
  const [indicator, setIndicator] = useState<Indicator | null>(null)
  const [saveError, setSaveError] = useState('')
  const pointerX = useRef<number | undefined>(undefined)
  const suppressedSite = useRef<string | null>(null)
  const emptyGroups = useMemo(() => new Set(doc.groups.filter((group) => group.sites.length === 0).map((group) => group.id)), [doc.groups])
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  useEffect(() => {
    const rememberPointer = (event: PointerEvent) => { pointerX.current = event.clientX }
    window.addEventListener('pointermove', rememberPointer, { passive: true })
    return () => window.removeEventListener('pointermove', rememberPointer)
  }, [])

  function updateIndicator(event: DragMoveEvent | DragOverEvent) {
    const drag = event.active.data.current?.drag as Drag | undefined
    const target = targetFrom(event, event.activatorEvent instanceof KeyboardEvent ? undefined : pointerX.current)
    const next = drag ? placement(doc, drag, target) : null
    setIndicator(next && { target: next.target, edge: next.edge })
  }

  function finishDrag(event: DragEndEvent) {
    setIndicator(null)
    setSaveError('')
    const drag = event.active.data.current?.drag as Drag | undefined
    if (!drag) return
    if (drag.kind === 'site') {
      suppressedSite.current = drag.id
      window.setTimeout(() => {
        if (suppressedSite.current === drag.id) suppressedSite.current = null
      }, 0)
    }
    const x = event.activatorEvent instanceof KeyboardEvent ? undefined : pointerX.current
    void commitDrop(doc, drag, targetFrom(event, x), save).then(setSaveError)
  }

  const state = useMemo<BoardState>(() => ({
    indicator,
    emptyGroups,
    consumeClick(id, event) {
      if (suppressedSite.current !== id) return false
      suppressedSite.current = null
      return !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey
    },
  }), [emptyGroups, indicator])

  return <BoardContext value={state}>
    <DndContext
      sensors={sensors}
      collisionDetection={boardCollisionDetection}
      onDragStart={() => setIndicator(null)}
      onDragMove={updateIndicator}
      onDragOver={updateIndicator}
      onDragCancel={() => setIndicator(null)}
      onDragEnd={finishDrag}
    >
      <SortableContext items={doc.groups.map((group) => `group/${group.id}`)} strategy={verticalListSortingStrategy}>
        {children}
      </SortableContext>
      {saveError && <p role="alert" style={{ gridColumn: '1 / -1', margin: 0, color: '#b5464e' }}>{saveError}</p>}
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
  const { emptyGroups, indicator } = useBoardState()
  const droppable = useDroppable({
    id: `zone/${group}`,
    data: { accept: 'zone', empty: emptyGroups.has(group), target: { group } satisfies Target },
  })
  return {
    ...droppable,
    isDropTarget: indicator?.target.group === group && !indicator.target.site,
  }
}
