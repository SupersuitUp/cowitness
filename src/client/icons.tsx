import type { ReactNode } from 'react'

// Co-witness's own few line icons, drawn alike: 24 units, a 1.9 line, round ends, in the colour of the words beside them.
const Line = ({ children, size = 20 }: { children: ReactNode; size?: number }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
)
export const CameraIcon = () => <Line><path d="M4 8.5h3l1.6-2.5h6.8L17 8.5h3a1 1 0 0 1 1 1V18a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9.5a1 1 0 0 1 1-1Z" /><circle cx="12" cy="13.4" r="3.4" /></Line>
export const PhotosIcon = () => <Line><rect x="3" y="7" width="14" height="13" rx="2" /><path d="M7 4h12a2 2 0 0 1 2 2v10" /><path d="m3.5 17.5 4-4 3 3 2-2 4.5 4.5" /></Line>
export const VideoIcon = () => <Line><rect x="3" y="6" width="12.5" height="12" rx="2" /><path d="m15.5 11 5.5-3v8l-5.5-3" /></Line>
export const MicIcon = ({ size }: { size?: number }) => <Line size={size}><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3" /></Line>
export const CloseIcon = () => <Line size={22}><path d="M6 6l12 12M18 6 6 18" /></Line>
export const LockIcon = ({ size }: { size?: number }) => <Line size={size}><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></Line>
export const SmileIcon = () => <Line><circle cx="12" cy="12" r="8.5" /><path d="M8.7 14.2a4 4 0 0 0 6.6 0M9.2 9.6v.01M14.8 9.6v.01" /></Line>
