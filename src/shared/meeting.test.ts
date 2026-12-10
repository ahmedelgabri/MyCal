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

describe('the meeting ID and passcode', () => {
  it('reads a Google Meet code from the link', () => {
    expect(meetingLink({ videoUrl: 'https://meet.google.com/abc-defg-hij' })).toMatchObject({
      id: { label: 'Code', value: 'abc-defg-hij' },
    })
  })

  it("groups a Zoom ID from the link as Zoom does, with the passcode from the invitation, not the link's pwd", () => {
    expect(
      meetingLink({
        location: 'https://acme.zoom.us/j/81234567890?pwd=bXlzZWNyZXQ',
        description: 'Join Zoom Meeting\nMeeting ID: 812 3456 7890\nPasscode: 4f9Kq2\nOne tap mobile',
      }),
    ).toMatchObject({ id: { label: 'ID', value: '812 3456 7890' }, passcode: '4f9Kq2' })
    expect(meetingLink({ location: 'https://zoom.us/j/1234567890' })).toMatchObject({
      id: { value: '123 456 7890' },
    })
  })

  it('reads a new Teams link, and finds an old one in the HTML invitation', () => {
    expect(meetingLink({ videoUrl: 'https://teams.microsoft.com/meet/312845096271?p=Xa7bQ3' })).toMatchObject({
      id: { label: 'ID', value: '312 845 096 271' },
      passcode: 'Xa7bQ3',
    })
    expect(
      meetingLink({
        description:
          '<a href="https://teams.microsoft.com/l/meetup-join/19%3ameeting_ZjQ0">Join the meeting now</a><br>' +
          '<span>Meeting ID:</span>&nbsp;<span>312 845 096 271</span><br><span>Passcode:</span> <span>Xa7bQ3</span>',
      }),
    ).toMatchObject({ id: { label: 'ID', value: '312 845 096 271' }, passcode: 'Xa7bQ3' })
  })

  it('gives none for an app without them, or a link and invitation that do not have them', () => {
    const links = [
      meetingLink({ videoUrl: 'https://whereby.com/team-room' }),
      meetingLink({ videoUrl: 'https://meet.google.com/lookup/abc' }),
      meetingLink({ location: 'https://zoom.us/my/lena', description: 'Bring your passcode ideas' }),
    ]
    expect(links.map((link) => [link?.id, link?.passcode])).toEqual(links.map(() => [undefined, undefined]))
  })
})
