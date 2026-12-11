// The date a photo was taken, in the shape EXIF stores it, read in the album's own zone. Pure and
// dependency-free, so a browser (a download's file name) and a server (the date written into a
// JPEG, server/exif-date.ts) read a taken-at the same way.
//
// A wall time with no zone ('2026-09-15T19:42:10') is written as it is, with no offset. An instant
// is written as the wall time in `zone`, with its offset, which a phone uses to place it correctly.

const pad = (n: number) => String(n).padStart(2, '0')

export function exifDateParts(takenAt: string, zone: string): { dateTime: string; offset: string | null } {
  const wall = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?$/.exec(takenAt)
  if (wall) return { dateTime: `${wall[1]}:${wall[2]}:${wall[3]} ${wall[4]}:${wall[5]}:${wall[6]}`, offset: null }
  const t = Date.parse(takenAt)
  if (Number.isNaN(t)) throw new Error(`not a date: ${takenAt}`)
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(t)).map((p) => [p.type, p.value]))
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second)
  const mins = Math.round((asUtc - Math.floor(t / 1000) * 1000) / 60000)
  const sign = mins < 0 ? '-' : '+'
  return {
    dateTime: `${parts.year}:${parts.month}:${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`,
    offset: `${sign}${pad(Math.floor(Math.abs(mins) / 60))}:${pad(Math.abs(mins) % 60)}`,
  }
}
