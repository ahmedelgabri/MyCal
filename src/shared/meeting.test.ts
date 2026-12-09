import { describe, expect, it } from 'vitest'

import { meetingApp, meetingLink } from './meeting'

describe('meetingApp', () => {
  it('does not match look-alike hosts or non-https schemes', () => {
    expect(meetingApp('https://notzoom.us/j/1')).toBeUndefined()
    expect(meetingApp('https://zoom.us.example.com/j/1')).toBeUndefined()
    expect(meetingApp('http://zoom.us/j/1')).toBeUndefined()
    expect(meetingApp('javascript://zoom.us/%0aalert(1)')).toBeUndefined()
    expect(meetingApp('https://support.zoom.us/hc/en-us')).toBeUndefined()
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

  it('trims trailing punctuation, decodes &amp;, and ignores unsafe videoUrl schemes', () => {
    expect(
      meetingLink({
        videoUrl: 'javascript:alert(1)',
        description: 'Help at https://support.zoom.us/hc and join at https://acme.zoom.us/j/1?pwd=a&amp;from=1.',
      }),
    ).toEqual({
      url: 'https://acme.zoom.us/j/1?pwd=a&from=1',
      app: { name: 'Zoom', color: '#0b5cff' },
    })
  })
})
