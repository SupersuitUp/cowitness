const label = (n: number) => `${n} pictures`

/** The words a tile's own label adds for a snap of several pictures and clips; nothing for one. */
export const pictureCountWords = (n: number | undefined) => (n && n > 1 ? `, ${label(n)}` : '')

// On a tile, how many pictures and clips its snap holds; nothing for one. Bottom left: the length and the reaction
// counts sit bottom right, "Just us" top right, a Pluma post's mark top left.
export function PictureCount({ n }: { n: number | undefined }) {
  if (!n || n < 2) return null
  return (
    <span role="img" aria-label={label(n)} className="absolute bottom-1 left-1 flex items-center gap-1 rounded px-1 text-[11px] leading-4 font-medium tabular-nums text-white" style={{ backgroundColor: 'rgba(0, 0, 0, 0.55)' }}>
      <svg aria-hidden="true" viewBox="0 0 12 12" width={10} height={10} fill="none" stroke="currentColor" strokeWidth={1.4}><rect x="1" y="3.5" width="7.5" height="7.5" rx="1.2" /><path d="M3.8 1h6A1.2 1.2 0 0 1 11 2.2v6" /></svg>
      {n}
    </span>
  )
}
