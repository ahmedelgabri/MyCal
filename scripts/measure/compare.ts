import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'

import electron from 'electron'

type Engine = 'electron' | 'tauri' | 'rune'
const engines: Engine[] = ['electron', 'tauri', 'rune']
const BINARY = 'src-tauri/target/measure/release/bundle/macos/MyCal Next.app/Contents/MacOS/mycal'
const RUNE = 'experiments/rune/target/release/mycal-alpha'
const SOCKETS = { electron: 'mycal.sock', tauri: 'mycal-next.sock', rune: 'mycal-alpha.sock' }
const webkit = /^com\.apple\.WebKit\.(?:WebContent|Networking|GPU)$/u
const processes = () =>
  execFileSync('/bin/ps', ['-axo', 'pid=,ppid=,comm='], { encoding: 'utf8' })
    .trim()
    .split('\n')
    .map((line) => {
      const [pid, parent, ...name] = line.trim().split(/\s+/u)
      return { pid: Number(pid), parent: Number(parent), name: path.basename(name.join(' ')) }
    })

// WebKit services are started by launchd, not by the app. Reject concurrent WebKit launches.
function members(pid: number, previous: Set<number>, web: boolean) {
  const current = processes()
  const group = new Set([pid])
  const services = current.filter((p) => webkit.test(p.name) && !previous.has(p.pid))
  if (!web && services.length) throw new Error('Unexpected WebKit launch: ' + JSON.stringify(services))
  if (web) {
    if (services.length !== 3 || new Set(services.map((p) => p.name)).size !== 3)
      throw new Error('Ambiguous WebKit attribution: ' + JSON.stringify(services))
    for (const p of services) group.add(p.pid)
  }
  for (let n = 0; n < group.size; n++) for (const p of current) if (group.has(p.parent)) group.add(p.pid)
  return current.filter((p) => group.has(p.pid))
}

// This runs from a local file in disposable copies of both builds. The test log is the only return channel.
function observe(storage: Record<string, string>, scrolls: boolean) {
  const documentStart = Date.now()
  localStorage.clear()
  for (const [key, value] of Object.entries(storage)) localStorage.setItem(key, value)
  const events = '[aria-roledescription="event"]'
  const report = (data: object) => window.calendarBridge.noteProblem('BENCH ' + JSON.stringify(data))
  const first = new MutationObserver(() => {
    if (!document.querySelector(events)) return
    first.disconnect()
    const event = Date.now()
    void report({ event, documentStart, visibility: document.visibilityState })
    const visible = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        visible.disconnect()
        void report({ visibleEvent: Date.now() })
      }
    })
    for (const node of document.querySelectorAll(events)) visible.observe(node)
    setTimeout(async () => {
      const count = document.querySelectorAll(events).length
      const days = () => {
        const area = document.querySelector('[data-pan-x][data-pan-y]')!.getBoundingClientRect()
        // The days scroll under the column of hours.
        const left = document.querySelector('[data-pan-x] .nt-axis')!.getBoundingClientRect().right
        return Array.from(document.querySelectorAll('[data-day-number]'))
          .filter((el) => {
            const box = el.getBoundingClientRect()
            return box.x + box.width / 2 > left && box.x + box.width / 2 < area.right
          })
          .map((el) => el.textContent)
          .join(',')
      }
      const start = days()
      // A covered WebKit view can suspend animation frames. Name the step
      // and report the last layout even if no further frame arrives.
      let step = 'size report'
      const diagnostic = setTimeout(() => {
        void report({
          stalled: step,
          visibility: document.visibilityState,
          shown: days(),
          dialog: !!document.querySelector('[data-dialog]'),
        })
      }, 12000)
      await report({ count, days: start, width: innerWidth, height: innerHeight })
      const until = async (test: () => boolean) => {
        const t = performance.now()
        while (!test()) {
          if (performance.now() - t > 5000) throw new Error('UI timeout')
          await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
        }
      }
      const click = (label: string) =>
        document.querySelector<HTMLButtonElement>('[aria-label="' + label + '"]')!.click()
      step = 'frames'
      const frames = 60
      const frameStart = performance.now()
      for (let i = 0; i < frames; i++) await new Promise((resolve) => requestAnimationFrame(resolve))
      await report({ fps: (frames * 1000) / (performance.now() - frameStart) })
      // The same distances as in experiments/rune/src/bench.rs.
      const scroll = async (name: string, move: (i: number) => void) => {
        step = name
        const times: number[] = []
        let last = await new Promise<number>((resolve) => requestAnimationFrame(resolve))
        for (let i = 1; i <= 360; i++) {
          move(i)
          const now = await new Promise<number>((resolve) => requestAnimationFrame(resolve))
          times.push(now - last)
          last = now
        }
        times.sort((x, y) => x - y)
        const at = (share: number) => times[Math.floor((times.length - 1) * share)]
        const mean = times.reduce((sum, ms) => sum + ms, 0) / times.length
        await report({
          [name]: { fps: 1000 / mean, p95: at(0.95), max: at(1), slow: times.filter((ms) => ms > 12.5).length },
        })
      }
      if (scrolls) {
        const area = document.querySelector('[data-pan-x][data-pan-y]')!
        await scroll('across', () => area.scrollBy(15, 0))
        await scroll('down', (i) => {
          area.scrollTop = Math.abs(((i * 12) % 800) - 400)
        })
        step = 'today'
        Array.from(document.querySelectorAll('button'))
          .find((button) => button.textContent?.trim() === 'Today')!
          .click()
        await until(() => days() === start)
        await new Promise((resolve) => setTimeout(resolve, 500))
      }
      step = 'navigation'
      const before = performance.now()
      click('Next')
      const next = new Set(start.split(','))
      await until(() => {
        const shown = days().split(',')
        return shown.length === 7 && shown.every((day) => !next.has(day))
      })
      const navigation = performance.now() - before
      if (scrolls) await report({ navigation })
      else {
        await new Promise((resolve) => setTimeout(resolve, 500))
        step = 'new event'
        const editStart = performance.now()
        click('New event')
        await until(() => !!document.querySelector('[data-dialog] input'))
        await report({ navigation, editor: performance.now() - editStart })
      }
      clearTimeout(diagnostic)
    }, 6500)
  })
  first.observe(document, { subtree: true, childList: true })
}

/** The reference with its normal sync interval, in a copy: its own checkout stays as it is. */
async function electronBuild(root: string, reference: string): Promise<string> {
  const dir = path.join(root, 'electron-build')
  await mkdir(dir)
  for (const name of [
    'src',
    'resources',
    'package.json',
    'tsconfig.json',
    'tsconfig.base.json',
    'electron.vite.config.ts',
  ])
    await cp(path.join(reference, name), path.join(dir, name), { recursive: true })
  await symlink(path.resolve('node_modules'), path.join(dir, 'node_modules'), 'dir')
  const ipc = path.join(dir, 'src/main/ipc.ts')
  const code = await readFile(ipc, 'utf8')
  const timer = 'const TEST_SYNC_MS = 1000'
  if (code.split(timer).length !== 2) throw new Error('Review the sync timers in ' + reference)
  await writeFile(ipc, code.replace(timer, 'const TEST_SYNC_MS = SYNC_MS'))
  execFileSync(path.resolve('node_modules/.bin/electron-vite'), ['build'], { cwd: dir })
  return dir
}

export async function compare(
  reference: string,
  env: Record<string, string>,
  storage: Record<string, string>,
  standup: { summary: string },
): Promise<void> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'mycal-compare-'))
  const sample = path.join(root, 'usage')
  const windowTime = path.join(root, 'window')
  const probe = path.join(root, 'probe.js')
  const el = path.join(root, 'reference')
  const results: object[] = []
  const mode = process.env.MYCAL_MODE ?? 'window'
  const minute = mode === 'sync'
  const scrolls = mode === 'scroll'
  const rounds = Number(process.env.MYCAL_ROUNDS ?? (minute ? 1 : 5))
  if (!Number.isInteger(rounds) || rounds < 1) throw new Error('Expected positive MYCAL_ROUNDS')
  let expectedDays: string | number | undefined
  let expectedCount: string | number | undefined
  let expectedEvents: string | undefined
  try {
    execFileSync('xcrun', ['clang', '-O2', 'scripts/measure/usage.c', '-o', sample])
    execFileSync('xcrun', [
      'clang',
      '-O2',
      'scripts/measure/window.c',
      '-framework',
      'CoreGraphics',
      '-framework',
      'CoreFoundation',
      '-o',
      windowTime,
    ])
    const resultFile = `src-tauri/target/compare-${mode}.json`
    const baseline = await electronBuild(root, reference)
    for (const file of ['out', 'package.json', 'resources/brand'])
      await cp(path.join(baseline, file), path.join(el, file), { recursive: true })
    const entry = path.join(el, 'out/main/index.js')
    await writeFile(
      entry,
      "import { app as measuredApp } from 'electron'; measuredApp.on('browser-window-created',(_,win)=>win.showInactive());\n" +
        (await readFile(entry, 'utf8')),
    )
    const script = `(${observe.toString()})(${JSON.stringify(storage)}, ${scrolls})`
    await writeFile(probe, script)
    const html = path.join(el, 'out/renderer/index.html')
    await writeFile(path.join(el, 'out/renderer/measure.js'), script)
    const initial = await readFile(html, 'utf8')
    await writeFile(html, initial.replace('</head>', '<script src="./measure.js"></script></head>'))
    const run = async (engine: Engine, background: boolean, round: number) => {
      const profile = path.join(root, engine + '-' + round + '-' + background)
      await cp(env.MYCAL_E2E_USER_DATA!, profile, { recursive: true, filter: (file) => !file.endsWith('.sock') })
      const log = path.join(profile, 'problems.log')
      // MyCal Alpha keeps the window's settings and place in a file.
      const place = { x: 200, y: 200, width: 2560, height: 1640, scale: 2, maximized: false }
      if (engine === 'rune')
        await writeFile(
          path.join(profile, 'window-import.json'),
          JSON.stringify({ ...storage, 'window-place': JSON.stringify(place) }),
        )
      const socket = path.join(profile, SOCKETS[engine])
      if (existsSync(log)) throw new Error('Setup logged problems: ' + (await readFile(log, 'utf8')))
      const before = new Set(processes().map((p) => p.pid))
      const args = background ? ['--background'] : []
      const isTauri = engine === 'tauri'
      const isRune = engine === 'rune'
      const start = Date.now()
      const child = spawn(
        isRune ? RUNE : isTauri ? BINARY : String(electron),
        isTauri || isRune ? args : [el, ...args],
        {
          detached: true,
          env: {
            ...process.env,
            ...env,
            MYCAL_E2E_USER_DATA: profile,
            MYCAL_E2E_PROBE: probe,
            MYCAL_ALPHA_PROFILE: profile,
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      )
      const pid = child.pid!
      const ended = once(child, 'exit')
      let output = ''
      for (const stream of [child.stdout, child.stderr])
        stream.on('data', (data) => {
          output += String(data)
        })
      const read = async () => {
        const text = isRune ? output : existsSync(log) ? await readFile(log, 'utf8') : ''
        const data: Record<string, number | string> = {}
        for (const line of text.trim().split('\n').filter(Boolean)) {
          const record = line.split(isRune ? 'BENCH ' : 'Window: BENCH ')[1]
          if (!record) throw new Error(line)
          Object.assign(data, JSON.parse(record))
        }
        return data
      }
      const until = async (test: () => boolean | Promise<boolean>, cleanup = false) => {
        const deadline = Date.now() + 30000
        while (!(await test())) {
          if ((!cleanup && child.exitCode !== null) || Date.now() > deadline)
            throw new Error('Timed out: ' + JSON.stringify(await read()) + ' ' + output.slice(-1200))
          await wait(50)
        }
      }
      let group: ReturnType<typeof members> = []
      try {
        const windowMs = background
          ? undefined
          : Number(execFileSync(windowTime, [String(pid)], { encoding: 'utf8' })) - start
        if (background) await until(() => existsSync(socket))
        else await until(async () => !!(await read()).event)
        await wait(3000)
        group = members(pid, before, isTauri && !background)
        const usage = () =>
          execFileSync(
            sample,
            group.map((p) => String(p.pid)),
            { encoding: 'utf8' },
          )
            .trim()
            .split('\n')
            .map((line, i) => {
              const [, bytes, ms, nj] = line.split(' ').map(Number)
              return { name: group[i]!.name, MiB: bytes! / 1048576, ms: ms!, nj: nj! }
            })
        const settled = usage()
        const idleStart = Date.now()
        if (!background) await wait(3000)
        const initial = background ? settled : usage()
        const elapsed = Date.now()
        if (minute) {
          // A cached CLI response must reflect the scheduled sync, not the initial fill or a forced refresh.
          standup.summary = 'Updated Standup'
          await wait(65000)
        } else if (background) await wait(10000)
        else await until(async () => !!(await read())[scrolls ? 'navigation' : 'editor'])
        const final = usage()
        const finished = Date.now()
        // Rune gives graphics memory back after 10 seconds at rest.
        if (scrolls) await wait(12000)
        const rested = scrolls ? usage() : undefined
        const data = await read()
        const [command, cli] =
          engine === 'electron'
            ? [process.execPath, [path.resolve(reference, 'out/cli/mycal.mjs')]]
            : [isTauri ? BINARY : RUNE, ['--cli']]
        const events = execFileSync(command, [...cli, 'events', '--json'], {
          encoding: 'utf8',
          env: { ...process.env, MYCAL_E2E: '1', MYCAL_E2E_USER_DATA: profile, MYCAL_SOCKET: socket },
        })
        const titles = JSON.stringify(
          JSON.parse(events)
            .events.map((event: { title: string }) => event.title)
            .sort(),
        )
        expectedEvents ??= titles
        if (!titles.includes(JSON.stringify(standup.summary)) || titles !== expectedEvents)
          throw new Error('CLI disagrees about today: ' + titles)
        if (background && data.event) throw new Error('Window opened during background sync')
        if (!background) {
          if (!isRune) {
            expectedDays ??= data.days
            expectedCount ??= data.count
          }
          if (
            !isRune &&
            (data.days !== expectedDays ||
              data.visibility !== 'visible' ||
              !data.visibleEvent ||
              !data.count ||
              data.count !== expectedCount ||
              data.width !== 1280 ||
              data.height !== 820 ||
              String(data.days).split(',').length !== 7)
          )
            throw new Error('Incomplete view: ' + JSON.stringify(data))
          data.event = Number(data.event) - start
          data.visibleEvent = Number(data.visibleEvent) - start
          data.documentStart = Number(data.documentStart) - start
        }
        const result = {
          engine,
          round,
          background,
          ...data,
          windowMs,
          footprint: settled.reduce((n, p) => n + p.MiB, 0),
          activeFootprint: background ? undefined : final.reduce((n, p) => n + p.MiB, 0),
          restFootprint: rested?.reduce((n, p) => n + p.MiB, 0),
          afterSyncFootprint: minute ? final.reduce((n, p) => n + p.MiB, 0) : undefined,
          idleElapsed: background ? undefined : elapsed - idleStart,
          idleCpuMs: background ? undefined : initial.reduce((n, p, i) => n + p.ms - settled[i]!.ms, 0),
          idleEnergyMJ: background ? undefined : initial.reduce((n, p, i) => n + p.nj - settled[i]!.nj, 0) / 1e6,
          elapsed: finished - elapsed,
          cpuMs: final.reduce((n, p, i) => n + p.ms - initial[i]!.ms, 0),
          energyMJ: final.reduce((n, p, i) => n + p.nj - initial[i]!.nj, 0) / 1e6,
          processes: settled,
        }
        console.log(JSON.stringify(result))
        results.push(result)
        await writeFile(resultFile, JSON.stringify(results, null, 2))
      } finally {
        standup.summary = 'Standup'
        if (child.exitCode === null && child.signalCode === null) process.kill(-pid, 'SIGKILL')
        await ended
        await until(() => !processes().some((p) => group.some((g) => g.pid === p.pid && webkit.test(g.name))), true)
      }
    }
    // macOS checks a new binary on its first run, which takes about 300 ms. The set-up already ran Electron.
    execFileSync(BINARY, ['--cli', '--help'])
    execFileSync(RUNE, ['--cli', '--help'])
    for (let i = 0; i < rounds; i++)
      for (const engine of i % 2 ? [...engines].reverse() : engines)
        await run(engine, minute || mode === 'background', i)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}
