import { spawnSync } from 'node:child_process'
import { mkdtempSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { expect, it } from 'vitest'

import { cask, checkLink } from './homebrew-cask.mjs'

const version = '0.4.0'
const assetUrl = `https://github.com/ahmedelgabri/MyCal/releases/download/v${version}/MyCal-${version}-arm64.dmg`
const release = { version, sha256: 'a'.repeat(64), assetUrl }

it('installs the public DMG and CLI without credentials and lets MyCal update itself', () => {
  const file = cask(release)
  expect(file).toContain(`version "${version}"`)
  expect(file).toContain('auto_updates true')
  expect(file).toContain(`sha256 "${'a'.repeat(64)}"`)
  expect(file).toContain(`url "${assetUrl}"`)
  expect(file).not.toMatch(/header:|Authorization|TOKEN|gh auth/u)
  expect(file).toContain('app "MyCal.app"')
  expect(file).toContain('binary "#{appdir}/MyCal.app/Contents/Resources/bin/mycal"')
})

it('allows its own command link but protects dangling and redirected links', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'mycal-cask-'))
  t.onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const link = path.join(dir, 'mycal-next')
  const own = path.join(dir, 'MyCal Next command')
  const other = path.join(dir, 'another command')
  const check = () => spawnSync('/bin/sh', ['-c', checkLink, 'check-link', link, own], { encoding: 'utf8' })

  expect(check().status).toBe(0)
  symlinkSync(own, link)
  expect(check().status).toBe(0)
  rmSync(link)
  symlinkSync(other, link)
  const blocked = check()
  expect(blocked.status).toBe(1)
  expect(blocked.stdout).toBe('')
  expect(blocked.stderr).toContain(link)
  writeFileSync(other, 'another tool')
  expect(check().status).toBe(1)
  expect(readlinkSync(link)).toBe(other)
})

it('rejects malformed or empty release values before writing Ruby', () => {
  expect(() => cask({ ...release, version: '0.4.0-beta.1' })).toThrow('Invalid cask version')
  expect(() => cask({ ...release, sha256: 'not-a-hash' })).toThrow('Invalid cask sha256')
  expect(() => cask({ ...release, version: '0.3.0' })).toThrow('Invalid cask asset URL')
  expect(() =>
    cask({ ...release, assetUrl: 'https://api.github.com/repos/ahmedelgabri/MyCal/releases/assets/1' }),
  ).toThrow('Invalid cask asset URL')
})

it('isolates the preview cask, including zap and the installed command', () => {
  const preview = '0.6.0-next.1'
  const input = {
    ...release,
    version: preview,
    assetUrl: assetUrl.replaceAll(version, preview).replace('/MyCal-', '/MyCal-Next-'),
  }
  const file = cask(input, true)
  expect(file).toContain('cask "mycal-next"')
  expect(file).toContain('MyCal Next.app/Contents/Resources/bin/mycal-next"')
  expect(file).toContain('/Application Support/com.ahmedelgabri.mycal.tauri"')
  expect(file).not.toMatch(/MyCal\.app|Support\/MyCal"|mycal\.plist/u)
  expect(() => cask(input)).toThrow('Invalid cask version')
  expect(() => cask(release, true)).toThrow('Next version')
})
