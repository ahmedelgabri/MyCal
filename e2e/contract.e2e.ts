import { expect, test } from './app'

// Check the complete bridge envelope. The normal e2e proxy unwraps successes
// and throws only the message, which hides wrong tags and added null fields.
test('keeps failure tags and fields for invalid requests and a missing account', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const api = window.calendarBridge
    return {
      range: await api.events('not-a-date', 'not-a-date'),
      cloud: await api.connectICloud('', ''),
      address: await api.lookUpPerson('hello', false),
      reconnect: await api.reconnectAccount('google:nobody'),
      color: await api.setCalendarColor('icloud:someone/gone', '#123456'),
    }
  })
  expect(result).toEqual({
    range: { ok: false, error: { tag: 'InvalidInput', fields: { message: 'Invalid date range.' } } },
    cloud: {
      ok: false,
      error: {
        tag: 'SignInFailed',
        fields: { message: 'Enter the Apple Account email and a MyCal app-specific password.' },
      },
    },
    address: { ok: false, error: { tag: 'InvalidInput', fields: { message: '"hello" is not a mail address.' } } },
    reconnect: {
      ok: false,
      error: { tag: 'UnknownAccount', fields: { id: 'google:nobody', message: 'That account is no longer in MyCal.' } },
    },
    color: {
      ok: false,
      error: { tag: 'UnknownAccount', fields: { id: 'icloud:someone', message: 'Unknown account: icloud:someone' } },
    },
  })
})
