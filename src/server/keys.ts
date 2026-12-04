import 'server-only'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

// The key helpers every key this package issues shares (linked-app keys `cwl1_...`, pluma keys `cwp1_...`): a key's
// secret is kept only as its SHA-256, compared in constant time, and ids are minted from letters and digits.
export const hashOf = (secret: string) => createHash('sha256').update(secret).digest('hex')
export const sameHash = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))
export function mint(n: number): string {
  const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
  let id = ''
  while (id.length < n) for (const b of randomBytes(32)) if (b < 248 && id.length < n) id += abc[b % 62]
  return id
}
/** 32 random bytes as base64url: 43 characters. */
export const secret = () => randomBytes(32).toString('base64url')
