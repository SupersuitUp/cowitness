// @vitest-environment node
import { describe, it, expect } from 'vitest'
import sharp from 'sharp'
import { exifDateParts } from '../exif-date.js'
import { hasExifDate, insertExifDate } from './exif-date.js'
import { readTakenAt } from '../client/photo-date.js'

const ZONE = 'America/Chicago'
const plainJpeg = () => sharp({ create: { width: 64, height: 32, channels: 3, background: '#c33' } }).jpeg({ quality: 90 }).toBuffer()
const bytes = (b: Buffer) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer

describe('the date a photo was taken, as EXIF', () => {
  it('a camera wall time (no zone) is written as it is, with no offset', () => {
    expect(exifDateParts('2026-09-15T19:42:10', ZONE)).toEqual({ dateTime: '2026:09:15 19:42:10', offset: null })
  })
  it('an instant is written as wall time in the zone with its offset, summer and winter', () => {
    expect(exifDateParts('2026-09-20T23:05:00.000Z', ZONE)).toEqual({ dateTime: '2026:09:20 18:05:00', offset: '-05:00' })
    expect(exifDateParts('2026-01-10T15:00:00.000Z', ZONE)).toEqual({ dateTime: '2026:01:10 09:00:00', offset: '-06:00' })
    expect(exifDateParts('2026-01-10T15:00:00.000Z', 'Asia/Tokyo')).toEqual({ dateTime: '2026:01:11 00:00:00', offset: '+09:00' })
  })
  it('refuses a date that does not parse', () => {
    expect(() => exifDateParts('yesterday', ZONE)).toThrow()
  })
})

describe('writing the date into a stored original', () => {
  it('adds it WITHOUT re-encoding: every byte of the image data is unchanged', async () => {
    const jpeg = await plainJpeg()
    expect(hasExifDate(jpeg)).toBe(false)
    const out = insertExifDate(jpeg, '2026-09-15T19:42:10', ZONE)
    expect(out.subarray(out.length - (jpeg.length - 2))).toEqual(jpeg.subarray(2))
    const m = await sharp(out).metadata()
    expect([m.width, m.height]).toEqual([64, 32])
    expect(readTakenAt(bytes(out))).toBe('2026-09-15T19:42:10')
    expect(hasExifDate(out)).toBe(true)
  })
  it('writes the offset when the time is an instant', async () => {
    const out = insertExifDate(await plainJpeg(), '2026-09-20T23:05:00.000Z', ZONE)
    expect(readTakenAt(bytes(out))).toBe('2026-09-20T18:05:00-05:00')
  })
  it('sees a date a camera wrote', async () => {
    const cam = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#000' } })
      .withExif({ IFD2: { DateTimeOriginal: '2025:12:31 23:59:59' } }).jpeg().toBuffer()
    expect(hasExifDate(cam)).toBe(true)
  })
  it('leaves a photo that already has a date exactly as it is', async () => {
    const dated = insertExifDate(await plainJpeg(), '2026-09-15T19:42:10', ZONE)
    expect(insertExifDate(dated, '2020-01-01T00:00:00', ZONE)).toBe(dated)
  })
  it('refuses something that is not a JPEG', () => {
    expect(() => insertExifDate(Buffer.from('not a jpeg'), '2026-09-15T19:42:10', ZONE)).toThrow(/JPEG/)
    expect(() => hasExifDate(Buffer.from('not a jpeg'))).toThrow(/JPEG/)
  })
})
