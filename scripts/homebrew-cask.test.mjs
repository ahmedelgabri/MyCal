import { expect, it } from 'vitest'

import { cask } from './homebrew-cask.mjs'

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

it('keeps MyCal Next apart from MyCal, so both can be installed and only its own data is removed', () => {
  const next = '0.6.0-next.1'
  const url = `https://github.com/ahmedelgabri/MyCal/releases/download/v${next}/MyCal-Next-${next}-arm64.dmg`
  const file = cask({ ...release, version: next, assetUrl: url })
  expect(file).toContain('cask "mycal-next" do')
  expect(file).toContain('app "MyCal Next.app"')
  expect(file).toContain('binary "#{appdir}/MyCal Next.app/Contents/Resources/bin/mycal-next"')
  const removed = [...file.matchAll(/"~\/.+"/gu)].map(([folder]) => folder)
  expect(removed).toHaveLength(5)
  expect(removed.filter((folder) => !folder.includes('com.ahmedelgabri.mycal-next'))).toEqual([])
  expect(() => cask({ ...release, version: next })).toThrow('Invalid cask asset URL')
})

it('rejects malformed or empty release values before writing Ruby', () => {
  expect(() => cask({ ...release, version: '0.4.0-beta.1' })).toThrow('Invalid cask version')
  expect(() => cask({ ...release, sha256: 'not-a-hash' })).toThrow('Invalid cask sha256')
  expect(() => cask({ ...release, version: '0.3.0' })).toThrow('Invalid cask asset URL')
  expect(() =>
    cask({ ...release, assetUrl: 'https://api.github.com/repos/ahmedelgabri/MyCal/releases/assets/1' }),
  ).toThrow('Invalid cask asset URL')
})
