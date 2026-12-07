import { describe, expect, it } from 'vitest'

import { meetingApp, meetingLink } from './meeting'

describe('meetingApp', () => {
  it('does not match look-alike hosts', () => {
    expect(meetingApp('https://notzoom.us/j/1')).toBeUndefined()
    expect(meetingApp('https://zoom.us.example.com/j/1')).toBeUndefined()
  })
})

describe('meetingLink', () => {
  it('finds a known meeting link in the location or description', () => {
    const event = { description: 'Agenda: https://docs.example.com/a\nJoin: https://acme.zoom.us/j/987?pwd=x' }
    expect(meetingLink(event)).toEqual({
      url: 'https://acme.zoom.us/j/987?pwd=x',
      app: { name: 'Zoom', color: '#0b5cff' },
    })
  })
})
