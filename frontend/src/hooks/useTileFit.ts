import { useCallback, useLayoutEffect, useState } from 'react'
import type { RefObject } from 'react'

/** Height of a tile's "Show more" footer — keep in step with .seeAll in widget.module.css. */
const FOOTER_HEIGHT = 41

/** More rows than any screen fits, so a long list isn't all rendered just to be measured. */
export const MAX_FITTED_ROWS = 25

/**
 * A list's rows are its children, unless it has groups inside it. Then they're
 * the elements marked `data-fit-row`, with group headings marked "heading".
 */
function getRows(list: HTMLElement): HTMLElement[] {
  const marked = Array.from(list.querySelectorAll<HTMLElement>('[data-fit-row]'))
  return marked.length > 0 ? marked : (Array.from(list.children) as HTMLElement[])
}

const isHeading = (row: HTMLElement | undefined) => row?.dataset.fitRow === 'heading'

/**
 * How many of a dashboard tile's rows fit in it without scrolling.
 *
 * `listRef` is the list element, a direct child of the tile. Every row stays
 * rendered so it can be measured, but those that don't fit whole are made
 * invisible, which also takes them out of the tab order. Room is left for the
 * "Show more" footer whenever some of the `total` rows can't be shown.
 *
 * Re-measures after every render and whenever the tile or a row resizes, except
 * while `paused` (rows being dragged aren't where they'll end up).
 */
export function useTileFit(listRef: RefObject<HTMLElement | null>, total: number, enabled: boolean, paused = false): number {
  const [fitting, setFitting] = useState(total)

  const measure = useCallback(() => {
    const list = listRef.current
    const tile = list?.parentElement
    if (!list || !tile || paused) return

    const rows = getRows(list)
    const tileBottom = tile.getBoundingClientRect().bottom - parseFloat(getComputedStyle(tile).borderBottomWidth)
    // Relative to the list, less its scroll position in case it was scrollable.
    const bottoms = rows.map((row) => row.getBoundingClientRect().bottom + list.scrollTop)
    const countAbove = (limit: number) => bottoms.filter((bottom) => bottom <= limit + 1).length

    let count = countAbove(tileBottom)
    if (count < total) count = countAbove(tileBottom - FOOTER_HEIGHT)
    // A heading with its rows cut off would look like an empty group.
    if (isHeading(rows[count - 1]) && count < rows.length && !isHeading(rows[count])) count--
    // A tile too short for even one row is the one case left to scroll.
    const tooShort = count === 0 && rows.length > 0
    if (tooShort) count = 1

    list.style.overflowY = tooShort ? 'auto' : 'hidden'
    rows.forEach((row, index) => {
      row.style.visibility = index < count ? '' : 'hidden'
    })
    setFitting(count)
  }, [listRef, total, paused])

  useLayoutEffect(() => {
    if (enabled) measure()
  })

  // No dependency list, so that rows added since the last render are watched too.
  useLayoutEffect(() => {
    const list = listRef.current
    if (!enabled || !list) return
    // ResizeObserver only arrived in Safari 13.1; older iPads fall back to
    // window resizes, which covers rotation.
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure)
      return () => window.removeEventListener('resize', measure)
    }
    const observer = new ResizeObserver(measure)
    observer.observe(list)
    getRows(list).forEach((row) => observer.observe(row))
    return () => observer.disconnect()
  })

  // Switching to a stacked layout hands the rows back to normal flow.
  useLayoutEffect(() => {
    const list = listRef.current
    if (enabled || !list) return
    list.style.overflowY = ''
    getRows(list).forEach((row) => {
      row.style.visibility = ''
    })
  }, [enabled, listRef])

  return enabled ? fitting : total
}
