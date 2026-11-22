// Draws MyCal's icon as PNG files, from the shapes in src/renderer/app-icon.ts. Run by draw-icon-files.sh,
// in Electron, because a canvas draws the same paths the window draws.
import fs from 'node:fs'
import path from 'node:path'

import { app, BrowserWindow } from 'electron'

const [repo, out] = process.argv.slice(2)
const source = fs.readFileSync(path.join(repo, 'src/renderer/app-icon.ts'), 'utf8')
const shape = (name) => source.match(new RegExp(String.raw`export const ${name} =\s*'([^']+)'`, 'u'))[1]
const SHAPES = JSON.stringify({ TILE: shape('TILE'), SUN: shape('SUN'), LINES: shape('LINES') })

const THEMES = ['classic', 'daylight', 'pebble', 'dial']
/**
 * Each theme's [ground, land, sun] for a light and a dark Mac, from ICONS in app-icon.ts.
 * @type {Record<string, { light: string[]; dark: string[] }>}
 */
const colors = Object.fromEntries(
  THEMES.map((theme) => {
    const block = source.match(new RegExp(String.raw`\n  ${theme}: \{([^}]+\}[^}]+\})`, 'u'))[1]
    /** @type {(name: string) => string[]} */
    const side = (name) => {
      const found = block.match(
        new RegExp(String.raw`${name}: \{ ground: '(#\w+)', land: '(#\w+)', sun: '(#\w+)' \}`, 'u'),
      )
      return found.slice(1, 4)
    }
    return [theme, { light: side('light'), dark: side('dark') }]
  }),
)
const LIGHT = colors.classic.light
const DARK = colors.classic.dark

/** Code for the page: a canvas of `px` pixels with `body` drawn on it, as a PNG data URL. */
const drawn = (px, body) =>
  `(() => { const S = ${SHAPES}; const c = document.createElement('canvas'); c.width = c.height = ${px}; const p = c.getContext('2d'); ${body}; return c.toDataURL('image/png') })()`

const mark = (land, sun) =>
  `p.fillStyle='${sun}'; p.fill(new Path2D(S.SUN),'evenodd'); p.fillStyle='${land}'; p.fill(new Path2D(S.LINES)); p.beginPath(); p.roundRect(116.116,576,795,65,32.5); p.fill();`

/** The tile with room around it and a soft shadow, as macOS icons have. */
const tile = (px, [ground, land, sun]) =>
  drawn(
    px,
    `const k=${px}/1024*824/1024, i=${px}*(1-824/1024)/2; p.translate(i,i); p.scale(k,k); const t=new Path2D(S.TILE); p.save(); p.shadowColor='rgb(0 0 0 / 0.28)'; p.shadowBlur=${px}*0.03/k; p.shadowOffsetY=${px}*0.012/k; p.fillStyle='${ground}'; p.fill(t); p.restore(); ${mark(land, sun)}`,
  )

/** The menu bar: the drawing alone, black on nothing; macOS colors it. */
const menuBar = (px) => drawn(px, `const k=${px}/835; p.scale(k,k); p.translate(-96,-83); ${mark('#000', '#000')}`)

const HORIZON = '<rect x="116.116" y="576" width="795" height="65" rx="32.5" fill="LAND"/>'
/** @type {(land: string, sun: string, viewBox: string, ground?: string) => string} */
const markSvg = (land, sun, viewBox, ground = '') =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" role="img" aria-label="MyCal">${
    ground ? `<path d="${shape('TILE')}" fill="${ground}"/>` : ''
  }<path d="${shape('SUN')}" fill="${sun}" fill-rule="evenodd"/><path d="${shape('LINES')}" fill="${land}"/>${HORIZON.replace('LAND', land)}</svg>\n`

/** For the README and docs/brand: the mark alone in Classic's ink, and each theme's icon. */
function writeSvgs() {
  const [, lightInk] = LIGHT
  const [, darkInk] = DARK
  fs.writeFileSync(path.join(out, 'mark-light.svg'), markSvg(lightInk, lightInk, '96 83 835 833'))
  fs.writeFileSync(path.join(out, 'mark-dark.svg'), markSvg(darkInk, darkInk, '96 83 835 833'))
  for (const [theme, looks] of Object.entries(colors)) {
    for (const [look, [ground = '', land = '', sun = '']] of Object.entries(looks)) {
      fs.writeFileSync(path.join(out, `icon-${theme}-${look}.svg`), markSvg(land, sun, '0 0 1024 1024', ground))
    }
  }
}

async function drawAll() {
  writeSvgs()
  const win = new BrowserWindow({ show: false, webPreferences: { offscreen: true } })
  await win.loadURL('about:blank')
  const files = [
    ['dock-icon-light.png', tile(512, LIGHT)],
    ['dock-icon-dark.png', tile(512, DARK)],
    ['trayTemplate.png', menuBar(16)],
    ['trayTemplate@2x.png', menuBar(32)],
    ...[16, 32, 64, 128, 256, 512, 1024].map((px) => [`icns-${px}.png`, tile(px, LIGHT)]),
  ]
  /** @type {(code: string) => Promise<string>} */
  const run = async (code) => {
    /** @type {unknown} */
    const made = await win.webContents.executeJavaScript(code)
    return String(made)
  }
  const pictures = await Promise.all(files.map(async ([, code = '']) => run(code)))
  for (const [i, [name = '']] of files.entries()) {
    fs.writeFileSync(path.join(out, name), Buffer.from((pictures[i] ?? '').split(',')[1] ?? '', 'base64'))
  }
  app.quit()
}

// Not awaited at the top: Electron waits for this file to finish before it says it is ready.
app.once('ready', () => {
  // A failure ends with a status that the shell script stops at.
  drawAll().catch(() => {
    app.exit(1)
  })
})
