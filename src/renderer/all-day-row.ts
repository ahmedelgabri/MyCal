/** The height the chevron in the row's corner needs: itself, with the room above it also below it. */
function chevronNeeds(row: HTMLElement, rowTop: number): number {
  const chevron = row.querySelector('.nt-all-day-toggle')?.getBoundingClientRect()
  return chevron ? chevron.bottom - rowTop + (chevron.top - rowTop) : 0
}

/**
 * Keeps the all-day row as tall as the days in view need, with one empty line to click in.
 *
 * FullCalendar sizes the row for the fullest of all the days it draws, and MyCal has it draw weeks to
 * both sides of the view for panning. One full day far outside the view would make the row tall for
 * every week near it.
 */
export function createAllDayFit(calendarEl: HTMLElement): { changed: (exact: boolean) => void } {
  let frame: number | undefined
  let exactNext = false

  function fit(exact: boolean): void {
    const cells = calendarEl.querySelector<HTMLElement>('[data-pan-x] .nt-day-row')
    const row = cells?.closest<HTMLElement>('[role="row"]')
    const scroller = cells?.closest<HTMLElement>('[data-pan-x]')
    if (!cells || !row || !scroller) return
    if (cells !== watched) {
      moves.disconnect()
      moves.observe(cells, { subtree: true, childList: true, attributes: true, attributeFilter: ['style'] })
      watched = cells
    }
    const boxes = [...cells.querySelectorAll('[role="listitem"]')].map((item) => item.getBoundingClientRect())
    const [line] = boxes
    if (!line) {
      row.style.maxHeight = ''
      return
    }
    const view = scroller.getBoundingClientRect()
    const inView = boxes.filter((box) => box.right > view.left && box.left < view.right)
    const firstLine = Math.min(...boxes.map((box) => box.top))
    const top = cells.getBoundingClientRect().top
    const lines = Math.max(firstLine, ...inView.map((box) => box.bottom)) - top + line.height
    const height = Math.max(lines, chevronNeeds(row, top))
    // In the middle of a pan the row only grows: a row that shrank would move the hours under the pointer.
    if (!exact && height <= row.getBoundingClientRect().height) return
    row.style.overflow = 'hidden'
    row.style.maxHeight = `${height}px`
  }

  // FullCalendar puts the events on their lines one step after they appear, with inline styles, and
  // nothing tells when. So the cells are watched for that.
  let watched: HTMLElement | undefined
  const moves = new MutationObserver(() => {
    changed(true)
  })

  function changed(exact: boolean): void {
    exactNext ||= exact
    frame ??= requestAnimationFrame(() => {
      frame = undefined
      fit(exactNext)
      exactNext = false
    })
  }

  // Scroll events do not bubble, so these listen on the way down.
  calendarEl.addEventListener(
    'scroll',
    () => {
      changed(false)
    },
    { capture: true, passive: true },
  )
  calendarEl.addEventListener(
    'scrollend',
    () => {
      changed(true)
    },
    { capture: true, passive: true },
  )
  return { changed }
}
