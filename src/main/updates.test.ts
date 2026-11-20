import { expect, it } from 'vitest'

import { findUpdate } from './updates'

const cask = (version: string): string => `cask "mycal" do\n  version "${version}"\n  sha256 "abc"\nend\n`
const from = (version: string, viaHomebrew = false): Parameters<typeof findUpdate>[0] => ({
  current: '0.2.0-412.g1a2b3c4',
  fetchCask: async () => cask(version),
  viaHomebrew,
})

const offline = async (): Promise<string> => {
  throw new Error('offline')
}

it('finds a newer release in the cask, with its release page', async () => {
  await expect(findUpdate(from('0.2.0-413.gabcdef1'))).resolves.toEqual({
    version: '0.2.0-413.gabcdef1',
    url: 'https://github.com/ahmedelgabri/MyCal/releases/tag/v0.2.0-413.gabcdef1',
  })
})

it('gives the Homebrew command only to an install made with Homebrew', async () => {
  await expect(findUpdate(from('0.2.0-413.gabcdef1', true))).resolves.toMatchObject({
    command: 'HOMEBREW_GITHUB_API_TOKEN="$(gh auth token)" brew upgrade --cask ahmedelgabri/tap/mycal',
  })
})

it('finds nothing when the cask is not newer, or cannot be read', async () => {
  await expect(findUpdate(from('0.2.0-412.g1a2b3c4'))).resolves.toBeNull()
  await expect(findUpdate({ ...from(''), fetchCask: offline })).resolves.toBeNull()
})
