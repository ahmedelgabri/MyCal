import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { once } from 'node:events'
import path from 'node:path'
import { createInterface } from 'node:readline'

import { webkit, type BrowserContext, type ElectronApplication, type Page } from '@playwright/test'

import { tauriBinary } from './tauri-path'

interface Reply {
  id: number
  answer?: { Ok?: unknown; Err?: string }
  event?: Parameters<Window['receiveCalendar']>[0]
}

interface Host {
  app: ChildProcessWithoutNullStreams
  request: (message: { op: string }) => Promise<unknown>
  send: (message: object) => void
  quit: () => Promise<void>
}

export type DesktopApp = (ElectronApplication & { profile: string }) | WebKitApp
interface WebKitApp {
  context: () => BrowserContext
  process: () => ChildProcessWithoutNullStreams
  close: () => Promise<void>
  profile: string
  firstWindow: () => Promise<Page>
  menu: (id: string) => void
}

type Pending = Map<number, ReturnType<typeof Promise.withResolvers<unknown>>>

// Parse inside the async handler: malformed stdout must reject just like a failed delivery.
export async function receiveReply(
  line: string,
  pending: Pending,
  deliver: (event: NonNullable<Reply['event']>) => Promise<void>,
): Promise<void> {
  const { id, answer, event } = JSON.parse(line) as Reply
  if (event) return deliver(event)
  const result = pending.get(id)
  if (!result || !answer || !('Ok' in answer || 'Err' in answer)) throw new Error('Unexpected Tauri reply')
  pending.delete(id)
  if (answer.Err === undefined) result.resolve(answer.Ok)
  else result.reject(new Error(answer.Err))
}

function connect(page: Page, env: NodeJS.ProcessEnv): Host {
  const app = spawn(tauriBinary, ['--playwright'], { env })
  const done = once(app, 'close')
  const pending: Pending = new Map()
  let sequence = 0
  let errors = ''
  app.stderr.setEncoding('utf8').on('data', (data: string) => {
    errors += data
  })
  const send = (message: object): void => {
    app.stdin.write(JSON.stringify(message) + '\n')
  }
  const deliver = async (event: NonNullable<Reply['event']>): Promise<void> => {
    await page.evaluate((message) => window.receiveCalendar?.(message), event)
  }
  createInterface({ input: app.stdout }).on('line', (line) => {
    void receiveReply(line, pending, deliver).catch((error: unknown) => {
      if (page.isClosed() || String(error).includes('Execution context was destroyed')) return
      errors += String(error)
      for (const result of pending.values()) result.reject(error)
      pending.clear()
    })
  })
  const request = async (message: { op: string }): Promise<unknown> => {
    if (message.op === 'flushed') {
      // The window must stop issuing reads before the service disposes its database.
      await page.close()
      send(message)
      return
    }
    sequence += 1
    const reply = Promise.withResolvers<unknown>()
    pending.set(sequence, reply)
    send({ ...message, id: sequence })
    return reply.promise
  }
  return {
    app,
    request,
    send,
    async quit(): Promise<void> {
      if (app.exitCode === null && app.signalCode === null) send({ op: 'quit' })
      await done
      if (app.exitCode !== 0 || errors !== '')
        throw new Error(`Tauri exit: ${app.exitCode ?? app.signalCode} ${errors}`)
    },
  }
}

// Only the webview transport differs. The packaged Rust process owns the calendar
// service, menus, update checks, and shutdown. No listening port is needed.
export async function launchWebKit(profile: string, env: NodeJS.ProcessEnv): Promise<DesktopApp> {
  const context = await webkit.launchPersistentContext(path.join(profile, 'browser'), {
    viewport: { width: 1280, height: 820 },
  })
  const page = context.pages()[0] ?? (await context.newPage())
  const host = connect(page, env)
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.origin !== 'https://mycal.test') return route.abort()
    await route.fulfill({
      path: path.join('src-tauri/target/playwright', url.pathname === '/' ? 'index.html' : url.pathname),
    })
  })
  await page.exposeFunction('sendCalendar', host.request)
  // Let the fixture install its startup preferences before the first navigation.
  // Loading once here and again there can run first-launch prompts twice.
  return {
    profile,
    context: () => context,
    process: () => host.app,
    async firstWindow(): Promise<Page> {
      if (page.url() === 'about:blank') await page.goto('https://mycal.test/')
      return page
    },
    menu(id: string) {
      host.send({ op: 'menu', id: id === 'copy-debug-info' ? 'debug' : id })
    },
    async close(): Promise<void> {
      try {
        await host.quit()
      } finally {
        await context.close()
      }
    },
  }
}

// Playwright exposes a public protocol session only for Chromium. Use the same
// WebKit command as its timezoneId launch option without reloading the open editor.
export async function changeWebKitZone(page: Page, timeZone: string): Promise<void> {
  interface Session {
    send: (name: string, options: { timeZone: string }) => Promise<void>
  }
  const client = page as Page & { _connection: { toImpl: (page: Page) => { delegate: { _session: Session } } } }
  // oxlint-disable-next-line no-underscore-dangle -- In-process Playwright protocol access, see above.
  await client._connection.toImpl(page).delegate._session.send('Page.setTimeZone', { timeZone })
}
