import { describe, expect, it } from 'vitest'

import { errorText } from './calendar-api'

describe('errorText', () => {
  it('keeps only the message of an error from the main process, whatever its class', () => {
    expect(errorText(new Error("Error invoking remote method 'save': Error: Enter both."))).toBe('Enter both.')
    expect(
      errorText(new Error("Error invoking remote method 'create': ApiError: Google Calendar: Forbidden (error 403)")),
    ).toBe('Google Calendar: Forbidden (error 403)')
  })
})
