import { expect, it } from 'vitest'

import { linkParts } from './linked-text'

it('finds web links in text, without the punctuation that ends the sentence', () => {
  expect(linkParts('Room 4, or https://meet.example.com/abc. See (https://wiki.example.com/a_(b)).')).toEqual([
    'Room 4, or ',
    { text: 'https://meet.example.com/abc', url: 'https://meet.example.com/abc' },
    '. See (',
    { text: 'https://wiki.example.com/a_(b)', url: 'https://wiki.example.com/a_(b)' },
    ').',
  ])
  expect(linkParts('javascript:alert(1) and ftp://files.example.com')).toEqual([
    'javascript:alert(1) and ftp://files.example.com',
  ])
})
