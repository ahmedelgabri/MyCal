const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
]
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']

/** A name by itself or by its first three letters or more: "nov", "sept", "november". */
const indexOfName = (names: string[], text: string): number =>
  text.length < 3 ? -1 : names.findIndex((name) => name.startsWith(text))

const day = (year: number, month: number, date: number): Date | null => {
  const made = new Date(year, month, date)
  // "31 feb" rolls over into March; that is not what was typed.
  return made.getMonth() === month && made.getDate() === date ? made : null
}

/** The Monday of an ISO week: week 1 is the week with January 4 in it. */
function isoWeekStart(year: number, week: number): Date {
  const jan4 = new Date(year, 0, 4)
  return new Date(year, 0, 4 - ((jan4.getDay() + 6) % 7) + (week - 1) * 7)
}

/** A day and a month in the year typed, or else the next time that date comes, today included. */
function inYear(month: number, date: number, year: number | undefined, today: Date): Date | null {
  if (year !== undefined) return day(year, month, date)
  const thisYear = day(today.getFullYear(), month, date)
  return thisYear && thisYear >= today ? thisYear : day(today.getFullYear() + 1, month, date)
}

/** What a reader gives for text that is not written its way. Null is its way, but no real date. */
const NO_MATCH = 'no match'

const READERS: ((text: string, today: Date, dayFirst: boolean) => Date | null | typeof NO_MATCH)[] = [
  (text, today) => {
    const offsets = { today: 0, tomorrow: 1, yesterday: -1 }
    if (!Object.hasOwn(offsets, text)) return NO_MATCH
    return new Date(today.getFullYear(), today.getMonth(), today.getDate() + offsets[text as keyof typeof offsets])
  },
  // A weekday: the next one, today included. "next friday" is the Friday after that.
  (text, today) => {
    const [first, second] = text.split(' ')
    const weekday = indexOfName(WEEKDAYS, second ?? first ?? '')
    if (weekday === -1 || (second !== undefined && first !== 'next')) return NO_MATCH
    const ahead = ((weekday - today.getDay() + 7) % 7) + (second === undefined ? 0 : 7)
    return new Date(today.getFullYear(), today.getMonth(), today.getDate() + ahead)
  },
  // 2026-12-01
  (text) => {
    const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/u.exec(text)
    return iso ? day(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])) : NO_MATCH
  },
  // 18/11, 18.11.2026, or 11/18 where the month comes first
  (text, today, dayFirst) => {
    const numbers = /^(\d{1,2})[./-](\d{1,2})(?:[./-](\d{4}))?$/u.exec(text)
    if (!numbers) return NO_MATCH
    const [first, second] = [Number(numbers[1]), Number(numbers[2])]
    const year = numbers[3] === undefined ? undefined : Number(numbers[3])
    return dayFirst ? inYear(second - 1, first, year, today) : inYear(first - 1, second, year, today)
  },
  // 18 nov, nov 18, 18 november 2027, november, nov 2027
  (text, today) => {
    const words = text.replaceAll(',', ' ').split(/\s+/u)
    const month = words.map((word) => indexOfName(MONTHS, word)).find((index) => index !== -1)
    const numbers = words.filter((word) => /^\d+$/u.test(word)).map(Number)
    if (month === undefined || words.length !== numbers.length + 1) return NO_MATCH
    const year = numbers.find((n) => n > 31)
    const date = numbers.find((n) => n <= 31)
    if (numbers.length > (year === undefined ? 1 : 2)) return null
    return inYear(month, date ?? 1, year, today)
  },
  // 2027
  (text) => (/^\d{4}$/u.test(text) ? new Date(Number(text), 0, 1) : NO_MATCH),
  // w47, week 47, week 2 2027
  (text, today) => {
    const week = /^(?:w|week) ?(\d{1,2})(?: (\d{4}))?$/u.exec(text)
    if (!week) return NO_MATCH
    const number = Number(week[1])
    return number >= 1 && number <= 53 ? isoWeekStart(Number(week[2] ?? today.getFullYear()), number) : null
  },
]

/** True where dates are written day first, as in 18/11; false where the month comes first. */
export function isDayFirst(locale?: string): boolean {
  const parts = new Intl.DateTimeFormat(locale).formatToParts(new Date(2026, 10, 18))
  return parts.findIndex((part) => part.type === 'day') < parts.findIndex((part) => part.type === 'month')
}

/**
 * The date someone means by what they typed in the command menu, or null when it is no date. It reads
 * "tomorrow", a weekday, "18 nov", "nov 18 2027", "18/11", "2026-12-01", a month, a year and "week 47".
 * Without a year, a date means the next time it comes.
 */
export function parseDate(typed: string, now: Date, dayFirst: boolean): Date | null {
  const text = typed.trim().toLowerCase()
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  for (const read of READERS) {
    const date = read(text, today, dayFirst)
    if (date !== NO_MATCH) return date
  }
  return null
}
