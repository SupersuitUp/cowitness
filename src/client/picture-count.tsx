const label = (n: number) => `${n} pictures`

/** The words a tile's own label adds for a snap of several pictures and clips; nothing for one. */
export const pictureCountWords = (n: number | undefined) => (n && n > 1 ? `, ${label(n)}` : '')

// On a tile, how many pictures and clips its snap holds; nothing for one. Top right, before "Just us": the foot of a
// tile is for who shared it.
export function PictureCount({ n }: { n: number | undefined }) {
  if (!n || n < 2) return null
  return (
    <span role="img" aria-label={label(n)} className="absolute right-1.5 top-1.5 flex h-6 items-center gap-1 rounded-full px-2 text-[13px] font-medium tabular-nums text-white" style={{ backgroundColor: 'rgba(0, 0, 0, 0.55)' }}>
      <svg aria-hidden="true" viewBox="0 0 12 12" width={10} height={10} fill="none" stroke="currentColor" strokeWidth={1.4}><rect x="1" y="3.5" width="7.5" height="7.5" rx="1.2" /><path d="M3.8 1h6A1.2 1.2 0 0 1 11 2.2v6" /></svg>
      {n}
    </span>
  )
}
