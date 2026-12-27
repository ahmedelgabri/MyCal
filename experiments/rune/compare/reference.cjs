// Runs in Electron: draws MyCal's own window with fake data, for compare.mjs.
const { app, BrowserWindow } = require('electron')
const { mkdirSync, readFileSync, writeFileSync } = require('node:fs')
const { join, resolve } = require('node:path')

const [out] = process.argv.slice(-1)
const { shots, answers, now } = JSON.parse(readFileSync(join(out, 'shots.json'), 'utf8'))
const page = resolve(__dirname, '../../../out/renderer/index.html')

app.setPath('userData', join(out, 'profile'))
app.dock?.hide()

const pause = (ms) => new Promise((done) => setTimeout(done, ms))

/** Runs in the page before its own scripts. */
function prepare({ stored, answers, now }) {
  const Real = Date
  window.Date = class extends Real {
    constructor(...args) {
      if (args.length === 0) super(now)
      else super(...args)
    }
    static now() {
      return now
    }
  }
  for (const [key, value] of Object.entries(stored)) {
    localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value))
  }
  window.told = {}
  window.calendarBridge = new Proxy(
    {},
    {
      get: (_, name) =>
        name.startsWith('on')
          ? (listener) => (window.told[name] = listener)
          : async (...args) => {
              const value = answers[name]
              // Some requests take long, or fail.
              if (value?.$waits) return new Promise(() => {})
              if (value?.$error) return { ok: false, error: { tag: 'Error', fields: { message: value.$error } } }
              if (name !== 'events') return { ok: true, value }
              const [start, end] = args.map((text) => new Real(text))
              const events = value.events.filter((event) => new Real(event.start) < end && new Real(event.end) > start)
              return { ok: true, value: { ...value, events } }
            },
    },
  )
}

/** Runs in the page: where the element is that a step names, by selector, text or place. */
function place(target) {
  if (Array.isArray(target)) return { x: target[0], y: target[1] }
  const visible = (element) => {
    const box = element.getBoundingClientRect()
    return box.width > 0 && box.right > 0 && box.left < innerWidth && box.bottom > 0 && box.top < innerHeight
  }
  const [, kind, text] = /^(text|menu)=(.*)$/u.exec(target) ?? []
  const all = [...document.querySelectorAll({ text: '*', menu: '[role=menu] *' }[kind] ?? target)].filter(visible)
  const wanted = kind ? all.filter((element) => element.textContent.trim() === text && element.children.length === 0) : all
  const box = wanted[0]?.getBoundingClientRect()
  return box ? { x: box.x + box.width / 2, y: box.y + box.height / 2 } : null
}

/** Runs in the page: takes out what MyCal Rune leaves out: a button by its name, a section by its title, a part of a text. */
function hide({ button, section, text }) {
  for (const one of document.querySelectorAll('h2')) if (one.textContent === section) one.parentElement.style.display = 'none'
  for (const one of document.querySelectorAll('button')) if (one.textContent.startsWith(button)) one.style.display = 'none'
  const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  while (texts.nextNode()) texts.currentNode.data = texts.currentNode.data.replace(text, '')
}

/** Runs in the page: every box that is drawn, with the values its look comes from. */
function measure() {
  const round = (value) => Math.round(value * 100) / 100
  const boxes = []
  const visit = (element, depth) => {
    const style = getComputedStyle(element)
    const box = element.getBoundingClientRect()
    if (style.display === 'none' || style.visibility === 'hidden') return
    const inside = box.right > 0 && box.left < innerWidth && box.bottom > 0 && box.top < innerHeight
    const text = [...element.childNodes].filter((node) => node.nodeType === 3 && node.textContent.trim())
    if (inside && box.width > 0 && box.height > 0) {
      const look = { depth, tag: element.tagName.toLowerCase(), at: [box.x, box.y, box.width, box.height].map(round) }
      const label = element.getAttribute('aria-label')
      if (label) look.label = label
      const known = { background: style.backgroundColor, image: style.backgroundImage, shadow: style.boxShadow, outline: `${style.outlineWidth} ${style.outlineStyle} ${style.outlineColor}`, opacity: style.opacity, radius: style.borderRadius, border: `${style.borderWidth} ${style.borderStyle} ${style.borderColor}`, padding: style.padding, gap: style.gap }
      const none = [/^rgba\(0, 0, 0, 0\)$/, /^none$/, /^none$/, /^0px|none/, /^1$/, /^0px$/, /^0px/, /^0px$/, /^normal$/]
      Object.entries(known).forEach(([name, value], index) => {
        if (!none[index].test(value)) look[name] = value
      })
      if (text.length > 0) {
        const range = document.createRange()
        range.setStart(text[0], 0)
        range.setEnd(text.at(-1), text.at(-1).textContent.length)
        const ink = range.getBoundingClientRect()
        look.text = text.map((node) => node.textContent).join('|')
        look.ink = [ink.x, ink.y, ink.width, ink.height].map(round)
        look.font = `${style.fontWeight} ${style.fontSize}/${style.lineHeight} ${style.fontFamily.split(',')[0]} ${style.letterSpacing} ${style.fontVariantNumeric} ${style.fontFeatureSettings}`
        look.color = style.color
        look.lines = range.getClientRects().length
      }
      // The text of a field is not in its nodes.
      if (look.tag === 'input' || look.tag === 'textarea') {
        look.ink = look.at
        look.value = element.value || element.placeholder
        look.font = `${style.fontWeight} ${style.fontSize}/${style.lineHeight} ${style.fontFamily.split(',')[0]} ${style.letterSpacing}`
        look.color = style.color
      }
      if (['svg', 'path', 'circle', 'rect', 'line'].includes(look.tag)) {
        look.draw = `${style.fill} ${style.stroke} ${style.strokeWidth} ${element.getAttribute('d') ?? element.getAttribute('viewBox') ?? ''}`
      }
      boxes.push(look)
    }
    for (const child of element.children) visit(child, depth + 1)
  }
  visit(document.body, 0)
  return boxes
}

/** Holds each animation that starts from now on at this many milliseconds. */
const freeze = (during) => {
  const held = new WeakSet(document.getAnimations())
  const hold = () => {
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

async function draw({ name, data, dark, size, steps, stored, answers: own, without, during }) {
  const window = new BrowserWindow({
    show: false,
    width: size[0],
    height: size[1],
    useContentSize: true,
    frame: false,
    webPreferences: { partition: `shot-${name}`, backgroundThrottling: false },
  })
  window.webContents.on('console-message', ({ level, message }) => {
    if (level === 'error') console.log(`${name}: ${message}`)
  })
  // The debugger answers only when there is a page.
  await window.loadURL('about:blank')
  const cdp = window.webContents.debugger
  cdp.attach('1.3')
  const send = (method, params) => cdp.sendCommand(method, params)
  const ask = async (code) => {
    const { result, exceptionDetails } = await send('Runtime.evaluate', { expression: code, awaitPromise: true, returnByValue: true })
    if (exceptionDetails) throw new Error(`${name}: ${exceptionDetails.exception?.description ?? exceptionDetails.text}`)
    return result.value
  }
  await send('Page.enable')
  // A window of its own on a Retina screen, not an offscreen one: Chromium rounds the height of
  // letters to whole pixels of the screen, and offscreen pages have a pixel for each point.
  if ((await ask('devicePixelRatio')) !== 2) throw new Error('The pictures need a Retina screen')
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] })
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: `(${prepare})(${JSON.stringify({ stored, answers: { ...answers[data], ...own }, now })})`,
  })
  await window.loadFile(page)
  await ask('document.fonts.ready.then(() => null)')
  // The caret blinks, so it is not in the pictures.
  await window.webContents.insertCSS('* { caret-color: transparent !important }')
  await pause(1500)
  const done = []
  const leaveOut = async () => {
    if (without) await ask(`(${hide})(${JSON.stringify(without)})`)
  }
  for (const [index, step] of steps.entries()) {
    const held = during !== undefined && index === steps.length - 1
    // What starts to move from now on stands still at the moment of the picture.
    if (held) await ask(`(${freeze})(${during})`)
    const target = step.click ?? step.right ?? step.hover ?? step.down
    if (step.drag) {
      // In two moves: the first one starts the drag.
      const from = done.at(-1)
      for (const share of [0.5, 1]) {
        const at = { x: from.x + (step.drag[0] - from.x) * share, y: from.y + (step.drag[1] - from.y) * share }
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at, button: 'left', buttons: 1 })
        await pause(100)
      }
      done.push({ ...step, x: step.drag[0], y: step.drag[1] })
    } else if (step.wheel) {
      const [x, y] = step.wheel
      await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY: step.by })
      done.push({ ...step, x, y })
    } else if (target) {
      const at = await ask(`(${place})(${JSON.stringify(target)})`)
      if (!at) throw new Error(`${name}: no ${target} in the window`)
      const button = step.right ? 'right' : 'left'
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at })
      if (!step.hover) {
        await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...at, button, buttons: step.right ? 2 : 1, clickCount: 1 })
        if (!step.down) await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...at, button, clickCount: 1 })
      }
      done.push({ ...step, ...at })
    } else if (step.key) {
      window.webContents.sendInputEvent({ type: 'keyDown', keyCode: step.key, modifiers: step.mods ?? [] })
      window.webContents.sendInputEvent({ type: 'char', keyCode: step.key, modifiers: step.mods ?? [] })
      window.webContents.sendInputEvent({ type: 'keyUp', keyCode: step.key, modifiers: step.mods ?? [] })
      done.push(step)
    } else if (step.menu) {
      await ask(`window.told.${step.menu}()`)
      done.push(step)
    } else if (step.type) {
      await send('Input.insertText', { text: step.type })
      done.push(step)
    }
    // Something that leaves is taken away after a while, also when its motion stands still.
    await pause(held ? 350 : during === undefined ? 600 : 1000)
    await leaveOut()
  }
  const { data: png } = await send('Page.captureScreenshot', { format: 'png' })
  writeFileSync(join(out, `${name}.mycal.png`), Buffer.from(png, 'base64'))
  writeFileSync(join(out, `${name}.boxes.json`), `[\n${(await ask(`(${measure})()`)).map((box) => JSON.stringify(box)).join(',\n')}\n]\n`)
  writeFileSync(join(out, `${name}.steps.json`), JSON.stringify(done))
  window.destroy()
}

app.on('window-all-closed', () => {})
app.whenReady().then(async () => {
  mkdirSync(out, { recursive: true })
  // A few at a time: together they would wait for each other.
  const waiting = [...shots]
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      for (let next = waiting.shift(); next; next = waiting.shift()) {
        // One that fails does not stop the others.
        await draw(next).catch((error) => {
          console.error(error.message)
          process.exitCode = 1
        })
      }
    }),
  )
  app.exit(process.exitCode ?? 0)
})
