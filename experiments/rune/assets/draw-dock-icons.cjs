// Draws the pictures for the Dock with MyCal's own code, so that both apps show the same ones. Run it after
// src/renderer/app-icon.ts changes: node_modules/.bin/electron experiments/rune/assets/draw-dock-icons.cjs
const { app, BrowserWindow } = require('electron')
const { readFileSync, writeFileSync } = require('node:fs')
const { stripTypeScriptTypes } = require('node:module')
const { join } = require('node:path')

const PX = 512
const source = readFileSync(join(__dirname, '../../../src/renderer/app-icon.ts'), 'utf8')

/** Runs in the page. */
async function draw(code, px) {
  const { drawDockIcon, ICONS } = await import(`data:text/javascript,${encodeURIComponent(code)}`)
  return Object.entries(ICONS).flatMap(([theme, looks]) =>
    Object.entries(looks).map(([look, colors]) => {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = px
      drawDockIcon(canvas.getContext('2d', { willReadFrequently: true }), px, colors)
      return [`${theme}-${look}.png`, canvas.toDataURL('image/png').split(',')[1]]
    }),
  )
}

app.dock?.hide()
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false })
  await win.loadURL('about:blank')
  const code = JSON.stringify(stripTypeScriptTypes(source))
  for (const [name, png] of await win.webContents.executeJavaScript(`(${draw})(${code}, ${PX})`))
    writeFileSync(join(__dirname, 'dock', name), Buffer.from(png, 'base64'))
  app.quit()
})
