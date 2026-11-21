import { expect, it } from 'vitest'

import { readClientFile } from './google-client'

it('reads the client ID and secret from a Desktop app client file', () => {
  expect(
    readClientFile(JSON.stringify({ installed: { client_id: 'id', client_secret: 'secret', project_id: 'p' } })),
  ).toEqual({
    id: 'id',
    secret: 'secret',
  })
})

it('says why a file is refused', () => {
  expect(() => readClientFile(JSON.stringify({ web: { client_id: 'id', client_secret: 'secret' } }))).toThrow(
    'MyCal needs one of type Desktop app.',
  )
  expect(() => readClientFile('{"type": "service_account"}')).toThrow('not a Google OAuth client file')
  expect(() => readClientFile('not json')).toThrow('not JSON')
})
