/** A calendar row's color checkbox with a label and optional second line. Shared by every sidebar section. */
export function createSourceToggle(options: {
  label: string
  detail?: string
  checked: boolean
  onToggle: () => void
}): HTMLButtonElement {
  const toggle = document.createElement('button')
  toggle.type = 'button'
  toggle.className = 'account-toggle'
  toggle.setAttribute('role', 'checkbox')
  toggle.setAttribute('aria-checked', String(options.checked))

  const swatch = document.createElement('span')
  swatch.className = 'swatch'
  const text = document.createElement('span')
  text.className = 'account-text'
  const label = document.createElement('span')
  label.className = 'account-email'
  label.textContent = options.label
  text.append(label)
  if (options.detail !== undefined && options.detail !== '') {
    const detail = document.createElement('span')
    detail.className = 'account-provider'
    detail.textContent = options.detail
    text.append(detail)
  }

  toggle.append(swatch, text)
  toggle.addEventListener('click', options.onToggle)
  return toggle
}

/** The hover button on a calendar row that opens the color picker. */
export function createColorButton(label: string, onClick: (anchor: DOMRect) => void): HTMLButtonElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'calendar-color'
  button.title = 'Change color'
  button.setAttribute('aria-label', `Change color of ${label}`)
  button.addEventListener('click', () => onClick(button.getBoundingClientRect()))
  return button
}
