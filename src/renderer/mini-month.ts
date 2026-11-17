import { isoWeek, monthGrid, sameDay, startOfDay } from './dates'

interface Options {
  onPick: (date: Date) => void
  /** 0 is Sunday, 1 is Monday. */
  weekStart: () => number
  showWeekNumbers: () => boolean
}

export interface MiniMonth {
  /** Highlights the main view's range, if any, and follows it to its month. */
  show: (current: Date, visible: { start: Date; end: Date } | null) => void
  /** Draws again, for a new week start. */
  redraw: () => void
}

/** A row's ISO week, from its Thursday, so Sunday-first rows get the week most of their days belong to. */
const weekNumber = (week: Date[]): number => isoWeek(week.find((d) => d.getDay() === 4) ?? week[0] ?? new Date())

export function createMiniMonth(el: HTMLElement, options: Options): MiniMonth {
  let shown = new Date()
  let range: { start: Date; end: Date } | null = null

  function render(): void {
    const today = new Date()
    const weeks = monthGrid(shown, options.weekStart())
    const month = shown.toLocaleDateString(undefined, { month: 'long' })
    const weekdays = (weeks[0] ?? []).map((d) => d.toLocaleDateString(undefined, { weekday: 'narrow' }))
    const showWeeks = options.showWeekNumbers()

    el.innerHTML = `
      <div class="mini-head">
        <span class="mini-title"><strong>${month}</strong> ${shown.getFullYear()}</span>
        <span class="mini-nav">
          <button type="button" class="icon small" data-step="-1" aria-label="Previous month"><svg viewBox="0 0 16 16"><path d="M10 3 5 8l5 5" /></svg></button>
          <button type="button" class="icon small" data-step="1" aria-label="Next month"><svg viewBox="0 0 16 16"><path d="m6 3 5 5-5 5" /></svg></button>
        </span>
      </div>
      <div class="mini-grid${showWeeks ? ' has-weeks' : ''}">
        ${showWeeks ? '<span class="mini-weekday"></span>' : ''}
        ${weekdays.map((w) => `<span class="mini-weekday">${w}</span>`).join('')}
        ${weeks
          .flatMap((week) => (showWeeks ? [weekNumber(week), ...week] : week))
          .map((d) => {
            if (typeof d === 'number') return `<span class="mini-week">${d}</span>`
            const classes = [
              'mini-day',
              d.getMonth() !== shown.getMonth() && 'is-outside',
              sameDay(d, today) && 'is-today',
              range && d >= range.start && d < range.end && 'is-in-range',
            ].filter(Boolean)
            return `<button type="button" class="${classes.join(' ')}" data-date="${d.getTime()}">${d.getDate()}</button>`
          })
          .join('')}
      </div>`
  }

  el.addEventListener('click', (e) => {
    const target = e.target instanceof Element ? e.target.closest('button') : null
    if (!target) return
    const { step, date } = target.dataset
    if (step !== undefined) {
      shown = new Date(shown.getFullYear(), shown.getMonth() + Number(step), 1)
      render()
    } else if (date !== undefined) {
      options.onPick(new Date(Number(date)))
    }
  })

  render()

  return {
    /** Highlights the main view's range, if any, and follows it to its month. */
    show(current: Date, visible: { start: Date; end: Date } | null): void {
      range = visible && { start: startOfDay(visible.start), end: visible.end }
      shown = current
      render()
    },
    redraw: render,
  }
}
