import { expect, it } from 'vitest'

import { calendarOptions } from './calendar-options'

it('groups calendars by account, so two accounts with one address stay apart', () => {
  const google = { id: 'google:1', name: 'me@example.com', from: 'Google' }
  const icloud = { id: 'icloud:1', name: 'me@example.com', from: 'iCloud' }
  const options = calendarOptions([
    { sourceId: 'google:1/birthdays', title: 'Birthdays', color: '#000000', account: google },
    { sourceId: 'icloud:1/family', title: 'Family', color: '#000000', account: icloud },
    { sourceId: 'google:1/family', title: 'Family', color: '#000000', account: google },
  ])
  expect(options.map((option) => [option.value, option.group?.id])).toEqual([
    ['google:1/birthdays', 'google:1'],
    ['google:1/family', 'google:1'],
    ['icloud:1/family', 'icloud:1'],
  ])
})
