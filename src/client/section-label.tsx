import type { ReactNode } from 'react'
import { useCowitnessTheme } from './theme.js'

// The heading over a group: a day in a list, "Reactions". One definition, so every heading of this kind is the same size
// and weight. A sentence in the ink, as the library's own list headings are (0.10.0; small grey capitals before).
export const SECTION_LABEL = 'text-[15px] leading-snug font-semibold'

export function SectionLabel({ as: Tag = 'h2', className = '', children }: { as?: 'h2' | 'h3' | 'p' | 'span'; className?: string; children: ReactNode }) {
  const { ink: INK } = useCowitnessTheme()
  return <Tag className={className ? `${className} ${SECTION_LABEL}` : SECTION_LABEL} style={{ color: INK }}>{children}</Tag>
}
