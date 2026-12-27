// Draws the pictures for the Dock with MyCal's own code, so that both apps show the same ones. Run it after
// src/renderer/app-icon.ts changes: node_modules/.bin/electron experiments/rune/assets/draw-dock-icons.ts
import { readFileSync, writeFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import path from 'node:path'

import { app, BrowserWindow } from 'electron'

import type * as Icons from '../../../src/renderer/app-icon.ts'

const PX = 512
const here = import.meta.dirname
const source = readFileSync(path.join(here, '../../../src/renderer/app-icon.ts'), 'utf8')

/** Runs in the page. */
async function draw(code: string, px: number): Promise<[string, string][]> {
  const { drawDockIcon, ICONS } = (await import(`data:text/javascript,${encodeURIComponent(code)}`)) as typeof Icons
  return Object.entries(ICONS).flatMap(([theme, looks]) =>
    Object.entries(looks).map(([look, colors]): [string, string] => {
      const canvas = document.createElement('canvas')
      canvas.width = px
      canvas.height = px
      const pen = canvas.getContext('2d', { willReadFrequently: true })
      if (pen) drawDockIcon(pen, px, colors)
      return [`${theme}-${look}.png`, canvas.toDataURL('image/png').split(',')[1] ?? '']
    }),
  )
}

app.dock?.hide()
async function start(): Promise<void> {
  const win = new BrowserWindow({ show: false })
  await win.loadURL('about:blank')
  const code = JSON.stringify(stripTypeScriptTypes(source))
  const drawn = (await win.webContents.executeJavaScript(`(${draw.toString()})(${code}, ${String(PX)})`)) as [
    string,
    string,
  ][]
  for (const [name, png] of drawn) writeFileSync(path.join(here, 'dock', name), Buffer.from(png, 'base64'))
  app.quit()
}
// Electron is ready only after this module has run, so an `await` here would never end.
app.on('ready', () => {
  void start()
})
