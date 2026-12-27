// Runs in Electron: draws MyCal's own window with fake data, for compare.ts.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import path from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'

import { app, BrowserWindow } from 'electron'

import type * as Page from './page.ts'
import type { Box, Shot, Step } from './shots.ts'

type Place = Page.Place

type Values = Record<string, unknown>

const out = process.argv.at(-1) ?? ''
const page = path.join(import.meta.dirname, '../../../out/renderer/index.html')
const { shots, answers, now } = JSON.parse(readFileSync(path.join(out, 'shots.json'), 'utf8')) as {
  shots: Shot[]
  answers: Record<string, Values>
  now: number
}

app.setPath('userData', path.join(out, 'profile'))
app.dock?.hide()

const source = stripTypeScriptTypes(readFileSync(path.join(import.meta.dirname, 'page.ts'), 'utf8'))
const IN_PAGE = `var compare = (() => {
${source.replaceAll(/^export /gmu, '')}
return { prepare, place, hide, measure, freeze }
})();`

/** A call of a function of page.ts, as code for the page. */
const call = <K extends keyof typeof Page>(name: K, ...args: Parameters<(typeof Page)[K]>): string =>
  `compare.${name}(${args.map((arg) => JSON.stringify(arg)).join(',')})`

/** The window of one picture, and the ways to reach into it. */
class Stage {
  readonly #name: string
  readonly #window: BrowserWindow

  public constructor({ name, size: [width, height] }: Shot) {
    this.#name = name
    this.#window = new BrowserWindow({
      show: false,
      width,
      height,
      useContentSize: true,
      frame: false,
      webPreferences: { partition: `shot-${name}`, backgroundThrottling: false },
    })
    this.#window.webContents.on('console-message', ({ level, message }) => {
      if (level === 'error') process.stdout.write(`${name}: ${message}\n`)
    })
  }

  public async open({ data, dark, stored, answers: own }: Shot): Promise<void> {
    // The debugger answers only when there is a page.
    await this.#window.loadURL('about:blank')
    this.#window.webContents.debugger.attach('1.3')
    await this.send('Page.enable')
    // A window of its own on a Retina screen, not an offscreen one: Chromium rounds the height of
    // letters to whole pixels of the screen, and offscreen pages have a pixel for each point.
    if ((await this.ask('devicePixelRatio')) !== 2) throw new Error('The pictures need a Retina screen')
    const scheme = { name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }
    await this.send('Emulation.setEmulatedMedia', { features: [scheme] })
    await this.send('Page.addScriptToEvaluateOnNewDocument', {
      source: IN_PAGE + call('prepare', stored, { ...answers[data], ...own }, now),
    })
    await this.#window.loadFile(page)
    await this.ask('document.fonts.ready.then(() => null)')
    // The caret blinks, so it is not in the pictures.
    await this.#window.webContents.insertCSS('* { caret-color: transparent !important }')
    await pause(1500)
  }

  public async send(method: string, params?: object): Promise<unknown> {
    return this.#window.webContents.debugger.sendCommand(method, params) as Promise<unknown>
  }

  public async ask(code: string): Promise<unknown> {
    const answer = await this.send('Runtime.evaluate', { expression: code, awaitPromise: true, returnByValue: true })
    const { result, exceptionDetails: failed } = answer as {
      result: { value: unknown }
      exceptionDetails?: { text: string; exception?: { description?: string } }
    }
    if (failed) throw new Error(`${this.#name}: ${failed.exception?.description ?? failed.text}`)
    return result.value
  }

  async #find(target: string | [number, number]): Promise<Place> {
    if (typeof target !== 'string') return { x: target[0], y: target[1] }
    const at = (await this.ask(call('place', target))) as Place | null
    if (!at) throw new Error(`${this.#name}: no ${target} in the window`)
    return at
  }

  async #mouse(type: string, at: Place, more = {}): Promise<void> {
    await this.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, ...more })
  }

  /** In two moves: the first one starts the drag. */
  async #drag(from: Place, to: Place): Promise<void> {
    const held = { button: 'left', buttons: 1 }
    await this.#mouse('mouseMoved', { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }, held)
    await pause(100)
    await this.#mouse('mouseMoved', to, held)
    await pause(100)
  }

  #key(key: string): void {
    for (const type of ['keyDown', 'char', 'keyUp'] as const)
      this.#window.webContents.sendInputEvent({ type, keyCode: key })
  }

  async #press(step: Step, target: string | [number, number]): Promise<Place> {
    const at = await this.#find(target)
    await this.#mouse('mouseMoved', at)
    if (step.hover !== undefined) return at
    const button = step.right === undefined ? 'left' : 'right'
    await this.#mouse('mousePressed', at, { button, buttons: button === 'left' ? 1 : 2, clickCount: 1 })
    if (step.down === undefined) await this.#mouse('mouseReleased', at, { button, clickCount: 1 })
    return at
  }

  /** Does the step. Gives where that was, for those that have a place. */
  public async do(step: Step, before: Step | undefined): Promise<Place | undefined> {
    const target = step.click ?? step.right ?? step.hover ?? step.down
    if (target !== undefined) return this.#press(step, target)
    if (step.drag !== undefined) {
      const to = await this.#find(step.drag)
      await this.#drag({ x: before?.x ?? 0, y: before?.y ?? 0 }, to)
      return to
    }
    if (step.wheel !== undefined) {
      const at = await this.#find(step.wheel)
      await this.#mouse('mouseWheel', at, { deltaX: 0, deltaY: step.by })
      return at
    }
    if (step.key !== undefined) this.#key(step.key)
    if (step.menu !== undefined) await this.ask(`window.told.${step.menu}()`)
    // Key by key, and not too fast: Chromium checks the spelling of what is typed so, not of what is put in.
    for (const letter of step.type ?? '') {
      this.#key(letter === ' ' ? 'Space' : letter)
      // oxlint-disable-next-line no-await-in-loop -- One key after the other.
      await pause(20)
    }
    return undefined
  }

  public close(): void {
    this.#window.destroy()
  }
}

async function draw(shot: Shot): Promise<void> {
  const { name, steps, without, during } = shot
  const stage = new Stage(shot)
  await stage.open(shot)
  const done: Step[] = []
  for (const [index, step] of steps.entries()) {
    const held = during !== undefined && index === steps.length - 1
    // What starts to move from now on stands still at the moment of the picture.
    // oxlint-disable-next-line no-await-in-loop -- One step after the other, as a user does them.
    if (held) await stage.ask(call('freeze', during))
    // oxlint-disable-next-line no-await-in-loop -- See above.
    done.push({ ...step, ...(await stage.do(step, done.at(-1))) })
    // Something that leaves is taken away after a while, also when its motion stands still.
    const rest = during === undefined ? 600 : 1000
    // oxlint-disable-next-line no-await-in-loop -- See above.
    await pause(held ? 350 : rest)
    // oxlint-disable-next-line no-await-in-loop -- See above.
    if (without) await stage.ask(call('hide', without))
  }
  const { data: png } = (await stage.send('Page.captureScreenshot', { format: 'png' })) as { data: string }
  const boxes = (await stage.ask(call('measure'))) as Box[]
  const lines = boxes.map((box) => JSON.stringify(box)).join(',\n')
  writeFileSync(path.join(out, `${name}.mycal.png`), Buffer.from(png, 'base64'))
  writeFileSync(path.join(out, `${name}.boxes.json`), `[\n${lines}\n]\n`)
  writeFileSync(path.join(out, `${name}.steps.json`), JSON.stringify(done))
  stage.close()
}

const waiting = [...shots]
async function work(): Promise<void> {
  const next = waiting.shift()
  if (next === undefined) return
  try {
    await draw(next)
  } catch (error) {
    // One that fails does not stop the others.
    process.stderr.write(`${String(error)}\n`)
    process.exitCode = 1
  }
  await work()
}

app.on('window-all-closed', () => {
  // The next picture opens a window again.
})
async function start(): Promise<void> {
  mkdirSync(out, { recursive: true })
  // A few at a time: together they would wait for each other.
  await Promise.all(Array.from({ length: 4 }, work))
  app.exit(Number(process.exitCode ?? 0))
}
// Electron is ready only after this module has run, so an `await` here would never end.
app.on('ready', () => {
  void start()
})
