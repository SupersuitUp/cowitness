'use client'

import { CowitnessHome, CowitnessProvider, CompactAudio, DiscussionInput, DiscussionSend, EmojiReactions, type ThemeTokens, type ThreadSlotProps } from '@supersuit/cowitness/client'
import type { SnapView } from '@supersuit/cowitness'

const Thread = ({ comments }: ThreadSlotProps) => <ul>{(comments ?? []).map((c) => <li key={c.id}>{c.text}</li>)}</ul>

// One snap waiting, so the card, its prints and its face are drawn, not only the empty home.
const WAITING: SnapView = {
  id: 's1', by: 'b', caption: 'a caption', kind: 'photo', takenAt: '2026-09-30T08:00:00', width: 3, height: 4,
  paths: { original: 'o', display: 'd', thumb: 't' }, witnessedAt: null, hiddenAt: null, createdAt: '2026-09-30T09:00:00.000Z',
  thumbUrl: '/example.jpg', displayUrl: '/example.jpg',
}

export function Home({ theme = { ink: '#222222' }, waiting = false }: { theme?: Partial<ThemeTokens>; waiting?: boolean }) {
  return (
    <CowitnessProvider
      config={{
        apiBase: '/api/snaps', pageBase: '/moments', vaultName: 'consumer-recordings',
        uploadUrls: { photo: '/api/photos/upload-url', video: '/api/videos/upload-url' },
        renderThread: (p) => <Thread {...p} />,
        ...(waiting ? { ai: { appName: 'Example' } } : {}),
      }}
      theme={theme}
    >
      <CowitnessHome rows={[]} streak={[]} witnessed={waiting ? 2 : 0} queue={waiting ? [WAITING] : []} me="a" names={{ a: 'A', b: 'B' }} />
      <EmojiReactions me="a" names={{ a: 'A', b: 'B' }} marks={[]} onToggle={() => {}} />
      <DiscussionInput aria-label="Reply" />
      <DiscussionSend busy={false} canSend={false} onSend={() => {}} />
      <CompactAudio src="/example.m4a" label="Example voice" durationSec={9} />
    </CowitnessProvider>
  )
}
