// What compare.ts does inside MyCal's window. reference.ts puts this file into the page as `compare`, so it
// imports nothing but types.
import type { Box, Without } from './shots.ts'

type Values = Record<string, unknown>

export interface Place {
  x: number
  y: number
}

/** What `prepare` changes in the page. */
interface Page {
  Date: typeof Date
  told: Record<string, unknown>
  calendarBridge: unknown
}

/** Runs before the scripts of MyCal. */
export function prepare(stored: Values, given: Values, time: number): void {
  const own = globalThis as unknown as Page
  const Real = Date
  own.Date = new Proxy(Real, {
    construct: (_, args: [string]) => (args.length === 0 ? new Real(time) : new Real(...args)),
    get: (target, name) => (name === 'now' ? () => time : (Reflect.get(target, name) as unknown)),
  })
  for (const [key, value] of Object.entries(stored))
    localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value))

  const answer = async (name: string, args: string[]): Promise<unknown> => {
    const value = given[name]
    const { $waits: waits, $error: message } = (value ?? {}) as { $waits?: boolean; $error?: string }
    // Some requests take long, or fail.
    if (waits === true) return Promise.withResolvers().promise
    if (message !== undefined) return { ok: false, error: { tag: 'Error', fields: { message } } }
    if (name !== 'events') return { ok: true, value }
    const read = value as { events: { start: string; end: string }[] }
    const [start = 0, end = 0] = args.map((text) => new Real(text).getTime())
    const events = read.events.filter(
      (event) => new Real(event.start).getTime() < end && new Real(event.end).getTime() > start,
    )
    return { ok: true, value: { ...read, events } }
  }
  own.told = {}
  const listen = (name: string) => (listener: unknown) => {
    own.told[name] = listener
  }
  own.calendarBridge = new Proxy(
    {},
    {
      get: (_, name: string) =>
        name.startsWith('on') ? listen(name) : async (...args: string[]) => answer(name, args),
    },
  )
}

const visible = (element: Element): boolean => {
  const box = element.getBoundingClientRect()
  return box.width > 0 && box.right > 0 && box.left < innerWidth && box.bottom > 0 && box.top < innerHeight
}

/** Where the element is that a step names, by selector or text. */
export function place(target: string): Place | null {
  const [, kind, text] = /^(text|menu)=(.*)$/u.exec(target) ?? []
  const named = kind === 'menu' ? '[role=menu] *' : '*'
  const all = [...document.querySelectorAll(kind === undefined ? target : named)].filter(visible)
  const is = (element: Element): boolean => element.textContent.trim() === text && element.children.length === 0
  const box = (kind === undefined ? all[0] : all.find(is))?.getBoundingClientRect()
  return box ? { x: box.x + box.width / 2, y: box.y + box.height / 2 } : null
}

/** Takes out what MyCal Alpha leaves out. */
export function hide({ button, section, text }: Without): void {
  const parts = [...document.querySelectorAll('h2')].filter((one) => one.textContent === section)
  const buttons = [...document.querySelectorAll('button')].filter((one) => one.textContent.startsWith(button))
  for (const one of [...parts.map((title) => title.parentElement), ...buttons])
    one?.style.setProperty('display', 'none')
  const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  while (texts.nextNode()) {
    const node = texts.currentNode as Text
    if (node.data.includes(text)) node.data = node.data.replace(text, '')
  }
}

const round = (value: number): number => Math.round(value * 100) / 100

const rounded = ({ x, y, width, height }: DOMRect): [number, number, number, number] => [
  round(x),
  round(y),
  round(width),
  round(height),
]

/** The values of a box that are not what every box has. */
const surface = (style: CSSStyleDeclaration): Box => {
  const known: [string, string, RegExp][] = [
    ['background', style.backgroundColor, /^rgba\(0, 0, 0, 0\)$/u],
    ['image', style.backgroundImage, /^none$/u],
    ['shadow', style.boxShadow, /^none$/u],
    ['outline', `${style.outlineWidth} ${style.outlineStyle} ${style.outlineColor}`, /^0px|none/u],
    ['opacity', style.opacity, /^1$/u],
    ['radius', style.borderRadius, /^0px$/u],
    ['border', `${style.borderWidth} ${style.borderStyle} ${style.borderColor}`, /^0px/u],
    ['padding', style.padding, /^0px$/u],
    ['gap', style.gap, /^normal$/u],
  ]
  return Object.fromEntries(known.flatMap(([name, value, none]) => (none.test(value) ? [] : [[name, value]])))
}

const letters = (style: CSSStyleDeclaration): Box => ({
  font: `${style.fontWeight} ${style.fontSize}/${style.lineHeight} ${style.fontFamily.split(',')[0] ?? ''} ${style.letterSpacing} ${style.fontVariantNumeric} ${style.fontFeatureSettings}`,
  color: style.color,
})

const written = (element: Element, style: CSSStyleDeclaration): Box => {
  // The text of a field is not in its nodes.
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement)
    return {
      ...letters(style),
      ink: rounded(element.getBoundingClientRect()),
      value: element.value === '' ? element.placeholder : element.value,
    }
  const texts = [...element.childNodes].filter((node) => node instanceof Text && node.data.trim() !== '')
  const [from, to] = [texts[0], texts.at(-1)]
  if (!from || !to) return {}
  const range = document.createRange()
  range.setStart(from, 0)
  range.setEnd(to, to.textContent?.length ?? 0)
  return {
    ...letters(style),
    text: texts.map((node) => node.textContent).join('|'),
    ink: rounded(range.getBoundingClientRect()),
    lines: range.getClientRects().length,
  }
}

const drawn = (element: Element, style: CSSStyleDeclaration): Box => {
  if (!(element instanceof SVGElement)) return {}
  const shape = element.getAttribute('d') ?? element.getAttribute('viewBox') ?? ''
  return { draw: `${style.fill} ${style.stroke} ${style.strokeWidth} ${shape}` }
}

/** Every box that is drawn, with the values its look comes from. */
export function measure(): Box[] {
  const boxes: Box[] = []

  const visit = (element: Element, depth: number): void => {
    const style = getComputedStyle(element)
    const box = element.getBoundingClientRect()
    if (style.display === 'none' || style.visibility === 'hidden') return
    const inside = box.right > 0 && box.left < innerWidth && box.bottom > 0 && box.top < innerHeight
    if (inside && box.width > 0 && box.height > 0)
      boxes.push({
        depth,
        tag: element.tagName.toLowerCase(),
        at: rounded(box),
        label: element.getAttribute('aria-label') ?? undefined,
        ...surface(style),
        ...written(element, style),
        ...drawn(element, style),
      })
    for (const child of element.children) visit(child, depth + 1)
  }
  visit(document.body, 0)
  return boxes
}

/** Holds each animation that starts from now on at this many milliseconds. */
export function freeze(during: number): void {
  const held = new WeakSet(document.getAnimations())
  const hold = (): void => {
    for (const one of document.getAnimations()) {
      if (held.has(one)) continue
      held.add(one)
      one.pause()
      one.currentTime = during
    }
    requestAnimationFrame(hold)
  }
  hold()
}
