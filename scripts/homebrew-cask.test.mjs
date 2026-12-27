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

it.each([
  { preview: '0.6.0-next.1', app: 'MyCal Next', command: 'mycal-next', folders: 5 },
  { preview: '0.6.0-alpha.1', app: 'MyCal Alpha', command: 'mycal-alpha', folders: 4 },
])(
  'keeps $app apart from MyCal, so both can be installed and only its own data is removed',
  ({ preview, app, command, folders }) => {
    const url = `https://github.com/ahmedelgabri/MyCal/releases/download/v${preview}/${app.replace(' ', '-')}-${preview}-arm64.dmg`
    const file = cask({ ...release, version: preview, assetUrl: url })
    expect(file).toContain(`cask "${command}" do`)
    expect(file).toContain(`app "${app}.app"`)
    expect(file).toContain(`binary "#{appdir}/${app}.app/Contents/Resources/bin/${command}"`)
    const removed = [...file.matchAll(/"~\/.+"/gu)].map(([folder]) => folder)
    expect(removed).toHaveLength(folders)
    expect(removed.filter((folder) => !folder.includes(`com.ahmedelgabri.${command}`))).toEqual([])
    expect(() => cask({ ...release, version: preview })).toThrow('Invalid cask asset URL')
  },
)

it('rejects malformed or empty release values before writing Ruby', () => {
  expect(() => cask({ ...release, version: '0.4.0-beta.1' })).toThrow('Invalid cask version')
  expect(() => cask({ ...release, sha256: 'not-a-hash' })).toThrow('Invalid cask sha256')
  expect(() => cask({ ...release, version: '0.3.0' })).toThrow('Invalid cask asset URL')
  expect(() =>
    cask({ ...release, assetUrl: 'https://api.github.com/repos/ahmedelgabri/MyCal/releases/assets/1' }),
  ).toThrow('Invalid cask asset URL')
})
