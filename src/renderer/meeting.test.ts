import { describe, expect, it } from 'vitest'

import { meetingApp, meetingLink } from './meeting'

describe('meetingApp', () => {
  it('names the app from the link, including subdomains', () => {
    expect(meetingApp('https://meet.google.com/abc-defg-hij')?.name).toBe('Google Meet')
    expect(meetingApp('https://us02web.zoom.us/j/123')?.name).toBe('Zoom')
    expect(meetingApp('https://teams.microsoft.com/l/meetup-join/x')?.name).toBe('Microsoft Teams')
  })

  it('does not match look-alike hosts', () => {
    expect(meetingApp('https://notzoom.us/j/1')).toBeUndefined()
    expect(meetingApp('https://zoom.us.example.com/j/1')).toBeUndefined()
  })
})

describe('meetingLink', () => {
  it("prefers the link Google attached, even for an app it doesn't know", () => {
    expect(meetingLink({ videoUrl: 'https://call.example.com/x', location: 'https://zoom.us/j/1' })).toEqual({
      url: 'https://call.example.com/x',
      app: undefined,
    })
  })

  it('finds a known meeting link in the location or description', () => {
    const event = { description: 'Agenda: https://docs.example.com/a\nJoin: https://acme.zoom.us/j/987?pwd=x' }
    expect(meetingLink(event)).toEqual({
      url: 'https://acme.zoom.us/j/987?pwd=x',
      app: { name: 'Zoom', color: '#0b5cff' },
    })
  })

  it('ignores ordinary links', () => {
    expect(meetingLink({ location: 'https://maps.example.com/office' })).toBeUndefined()
  })
})
