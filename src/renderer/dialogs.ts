import type { BlockMode, CalendarChoice, EditScope, EventFields } from '../shared/types'
import { fieldsFromForm, formValues, type FormValues } from './editing'

/** One reusable <dialog>; it handles Escape, focus trapping and the backdrop. */
async function showDialog<T>(
  build: (finish: (value: T | null) => void) => HTMLElement[],
  className = '',
): Promise<T | null> {
  const dialog = document.createElement('dialog')
  dialog.className = `dialog ${className}`.trim()
  document.body.append(dialog)

  return new Promise((resolve) => {
    let settled = false
    const finish = (value: T | null): void => {
      if (settled) return
      settled = true
      dialog.close()
      dialog.remove()
      resolve(value)
    }
    dialog.addEventListener('cancel', () => finish(null))
    // A click on the backdrop lands on the dialog element itself.
    dialog.addEventListener('mousedown', (e) => {
      if (e.target === dialog) finish(null)
    })
    dialog.append(...build(finish))
    dialog.showModal()
  })
}

function button(text: string, onClick: () => void, kind: 'primary' | 'danger' | 'plain' = 'plain'): HTMLButtonElement {
  const el = document.createElement('button')
  el.type = 'button'
  el.className = `dialog-button is-${kind}`
  el.textContent = text
  el.addEventListener('click', onClick)
  return el
}

function heading(text: string): HTMLHeadingElement {
  const el = document.createElement('h2')
  el.className = 'dialog-title'
  el.textContent = text
  return el
}

function actions(...buttons: HTMLButtonElement[]): HTMLDivElement {
  const el = document.createElement('div')
  el.className = 'dialog-actions'
  el.append(...buttons)
  return el
}

/** For recurring events: change only this occurrence or the whole series. */
export async function askScope(kind: 'change' | 'delete'): Promise<EditScope | null> {
  return showDialog<EditScope>((finish) => [
    heading(kind === 'change' ? 'Change recurring event' : 'Delete recurring event'),
    actions(
      button('Cancel', () => finish(null)),
      button('All events', () => finish('all'), kind === 'delete' ? 'danger' : 'plain'),
      button('This event', () => finish('this'), 'primary'),
    ),
  ])
}

/** Asks before a destructive action; resolves true only when confirmed. */
/** A one-line text prompt. Resolves with the trimmed text, or null when cancelled. */
export async function promptText(title: string, label: string, value: string): Promise<string | null> {
  return showDialog<string>((finish) => {
    const form = document.createElement('form')
    const field = document.createElement('input')
    field.type = 'text'
    field.value = value
    field.setAttribute('aria-label', label)
    field.className = 'dialog-input'
    form.addEventListener('submit', (e) => {
      e.preventDefault()
      finish(field.value.trim())
    })
    form.append(field)
    setTimeout(() => {
      field.select()
    })
    return [
      heading(title),
      form,
      actions(
        button('Cancel', () => finish(null)),
        button('Save', () => finish(field.value.trim()), 'primary'),
      ),
    ]
  })
}

export async function confirmAction(question: string, action: string): Promise<boolean> {
  const result = await showDialog<true>((finish) => [
    heading(question),
    actions(
      button('Cancel', () => finish(null)),
      button(action, () => finish(true), 'danger'),
    ),
  ])
  return result === true
}

/** One radio choice in the block dialog. */
function blockChoice(value: BlockMode, label: string, hint: string, checked: boolean): HTMLLabelElement {
  const el = document.createElement('label')
  el.className = 'block-mode'
  const radio = document.createElement('input')
  radio.type = 'radio'
  radio.name = 'mode'
  radio.value = value
  radio.checked = checked
  const text = document.createElement('span')
  text.textContent = label
  const small = document.createElement('small')
  small.textContent = hint
  text.append(small)
  el.append(radio, text)
  return el
}

function input(name: keyof FormValues, type: string, value: string): HTMLInputElement {
  const el = document.createElement('input')
  el.name = name
  el.type = type
  el.value = value
  return el
}

/** A labelled form row: the label on the left, its controls on the right. */
function row(label: string, ...controls: HTMLElement[]): HTMLLabelElement {
  const el = document.createElement('label')
  el.className = 'editor-row'
  const text = document.createElement('span')
  text.textContent = label
  el.append(text, ...controls)
  return el
}

/** Where to block an event, and whether the block shows its details. */
export async function openBlockDialog(
  title: string,
  calendars: CalendarChoice[],
): Promise<{ sourceId: string; mode: BlockMode } | null> {
  return showDialog((finish) => {
    const calendar = document.createElement('select')
    calendar.append(...calendars.map((c) => new Option(c.label, c.sourceId)))

    const mode = document.createElement('div')
    mode.className = 'block-modes'
    mode.append(
      blockChoice('busy', 'Busy', 'Shows only "Busy" and the time', true),
      blockChoice('details', 'Copy details', 'Shows the title, location and description', false),
    )

    const picked = (): BlockMode =>
      (mode.querySelector<HTMLInputElement>('input:checked')?.value as BlockMode | undefined) ?? 'busy'

    const form = document.createElement('div')
    form.className = 'editor'
    const label = document.createElement('label')
    label.className = 'editor-row'
    const text = document.createElement('span')
    text.textContent = 'Calendar'
    label.append(text, calendar)
    form.append(heading(`Block “${title}”`), label, mode)

    return [
      form,
      actions(
        button('Cancel', () => finish(null)),
        button('Block time', () => finish({ sourceId: calendar.value, mode: picked() }), 'primary'),
      ),
    ]
  })
}

interface EditorOptions {
  title: string
  fields: EventFields
  /** Calendars to pick from: any writable one when creating, or those an existing event can move to. */
  calendars?: CalendarChoice[]
  sourceId: string
}

export async function openEditor(options: EditorOptions): Promise<{ sourceId: string; fields: EventFields } | null> {
  return showDialog((finish) => {
    const form = document.createElement('form')
    form.className = 'editor'
    const values = formValues(options.fields)

    const title = input('title', 'text', options.fields.title === '(no title)' ? '' : values.title)
    title.placeholder = 'Add title'
    title.className = 'editor-title'

    const allDay = input('allDay', 'checkbox', '')
    allDay.checked = values.allDay
    const startDate = input('startDate', 'date', values.startDate)
    const startTime = input('startTime', 'time', values.startTime)
    const endDate = input('endDate', 'date', values.endDate)
    const endTime = input('endTime', 'time', values.endTime)
    const syncTimes = (): void => {
      startTime.hidden = allDay.checked
      endTime.hidden = allDay.checked
    }
    allDay.addEventListener('change', syncTimes)
    syncTimes()

    const showAs = document.createElement('select')
    showAs.name = 'busy'
    showAs.append(new Option('Busy', 'true', false, values.busy), new Option('Free', 'false', false, !values.busy))

    const location = input('location', 'text', values.location)
    location.placeholder = 'Add location'

    const description = document.createElement('textarea')
    description.name = 'description'
    description.rows = 4
    description.value = values.description
    description.placeholder = 'Add description'

    const rows: HTMLElement[] = [title]
    let calendar: HTMLSelectElement | undefined
    if (options.calendars) {
      calendar = document.createElement('select')
      calendar.name = 'calendar'
      calendar.append(
        ...options.calendars.map((c) => new Option(c.label, c.sourceId, false, c.sourceId === options.sourceId)),
      )
      rows.push(row('Calendar', calendar))
    }
    rows.push(
      row('All day', allDay),
      row('Starts', startDate, startTime),
      row('Ends', endDate, endTime),
      row('Show as', showAs),
      row('Location', location),
      row('Description', description),
    )

    const error = document.createElement('p')
    error.className = 'editor-error'
    error.hidden = true

    form.addEventListener('submit', (e) => {
      e.preventDefault()
      try {
        const fields = fieldsFromForm({
          title: title.value,
          allDay: allDay.checked,
          startDate: startDate.value,
          startTime: startTime.value,
          endDate: endDate.value,
          endTime: endTime.value,
          busy: showAs.value === 'true',
          location: location.value,
          description: description.value,
        })
        finish({ sourceId: calendar?.value ?? options.sourceId, fields })
      } catch (err) {
        error.textContent = (err as Error).message
        error.hidden = false
      }
    })

    const save = button('Save', () => form.requestSubmit(), 'primary')
    form.append(
      heading(options.title),
      ...rows,
      error,
      actions(
        button('Cancel', () => finish(null)),
        save,
      ),
    )
    queueMicrotask(() => title.focus())
    return [form]
  }, 'is-editor')
}
