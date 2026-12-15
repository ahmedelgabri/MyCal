import { expect, it } from 'vitest'

import { caskVersion } from '../src/main/updates.ts'
import { cask } from './homebrew-cask.mjs'

const version = '0.4.0'
const assetUrl = `https://github.com/ahmedelgabri/MyCal/releases/download/v${version}/MyCal-${version}-arm64.dmg`
const release = { version, sha256: 'a'.repeat(64), assetUrl }

it('installs the public DMG and CLI without credentials and exposes the version to MyCal', () => {
  const file = cask(release)
  expect(caskVersion(file)).toBe(version)
  expect(file).toContain(`sha256 "${'a'.repeat(64)}"`)
  expect(file).toContain(`url "${assetUrl}"`)
  expect(file).not.toMatch(/header:|Authorization|TOKEN|gh auth/u)
  expect(file).toContain('app "MyCal.app"')
  expect(file).toContain('binary "#{appdir}/MyCal.app/Contents/Resources/bin/mycal"')
})

it('rejects malformed or empty release values before writing Ruby', () => {
  expect(() => cask({ ...release, version: '0.4.0-beta.1' })).toThrow('Invalid cask version')
  expect(() => cask({ ...release, sha256: 'not-a-hash' })).toThrow('Invalid cask sha256')
  expect(() => cask({ ...release, version: '0.3.0' })).toThrow('Invalid cask asset URL')
  expect(() =>
    cask({ ...release, assetUrl: 'https://api.github.com/repos/ahmedelgabri/MyCal/releases/assets/1' }),
  ).toThrow('Invalid cask asset URL')
})
