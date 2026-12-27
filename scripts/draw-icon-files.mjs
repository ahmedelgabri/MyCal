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

/** The first letter of the badges in build/badges, with its left and right edge. */
const LETTERS = {
  next: {
    path: 'M266.7 870L266.7 742L300.1 742L335.8 799.8Q339.3 805.6 342.6 811.7Q345.9 817.9 349.2 825.4Q352.4 832.9 355.8 842.5L352.9 842.5Q352.4 835.5 351.8 826.9Q351.3 818.3 350.8 810.2Q350.4 802.1 350.4 796.5L350.4 742L381.5 742L381.5 870L348.1 870L315.4 817Q310.9 809.7 307.4 803.2Q303.8 796.6 300.3 789Q296.7 781.3 291.9 771L295.4 771Q296 780.2 296.6 788.9Q297.1 797.6 297.5 804.9Q297.8 812.2 297.8 817L297.8 870Z',
    left: 266.7,
    right: 381.5,
  },
  alpha: {
    path: 'M195.1 870L237.8 742L278.4 742L322.4 870L288.4 870L270.6 814Q266.3 800.1 262.3 784.3Q258.3 768.6 254.3 751.6L261.1 751.6Q257.2 768.6 253.6 784.4Q250 800.2 245.9 814L228.8 870ZM224.1 842.8L224.1 819.6L293.4 819.6L293.4 842.8Z',
    left: 195.1,
    right: 322.4,
  },
}

/** The menu bar of MyCal Next or MyCal Alpha: a large letter in the corner, with room around it and no lowest line. */
const letteredMenuBar = (px, { path: letter, left, right }) => {
  const scale = 400 / 128
  const x = 925 - right * scale
  const y = 916 - 870 * scale
  const room = x + left * scale - 50
  return drawn(
    px,
    `const k=${px}/835; p.scale(k,k); p.translate(-96,-83); ${mark('#000', '#000')} p.clearRect(${room},466,1024,1024); p.clearRect(0,800,1024,1024); p.translate(${x},${y}); p.scale(${scale},${scale}); p.fill(new Path2D('${letter}'));`,
  )
}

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
    ...Object.entries(LETTERS).flatMap(([edition, letter]) => [
      [`menu-bar-${edition}.png`, letteredMenuBar(16, letter)],
      [`menu-bar-${edition}@2x.png`, letteredMenuBar(32, letter)],
    ]),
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
