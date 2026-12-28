import type { ReactNode } from 'react'
import type { Comment, CommentImage, MemberNames, EmojiReaction, PlumaExtra } from '../types.js'
import { resolveFeatures, type CowitnessFeatures } from '../features.js'

// What a snap's conversation slot is given. The app draws the conversation itself, so a snap's
// messages look exactly like every other conversation in that app.
export interface ThreadSlotProps {
  snapId: string
  me: string
  names: MemberNames
  comments: Comment[] | undefined
  reactions?: EmojiReaction[]
  onReact?(emoji: string, value: boolean): void
  onDiscard?(commentId: string): void
  /** The server's conversation after a send landed. */
  onSent(next: Comment[]): void
  /** Where a message's recording plays from, or null. */
  audioSrc(c: Comment): string | null
  /** Transcribe this message's recording again. */
  onRetranscribe(commentId: string): void
  /** The commentReactions option: the reaction row to draw under one message. Absent: the option is off, and nothing is drawn. */
  commentReactions?(c: Comment): ReactNode
}

/** What a Pluma post's slot is given: the app draws its kind, proofs and picture source from `extra`. */
export interface PlumaSlotProps { snapId: string; by: string; me: string; names: MemberNames; extra: PlumaExtra; at: string
  /** 'over' is drawn inside the media box at the top-left; 'under' is drawn under the caption. */
  place: 'over' | 'under' }

export interface CowitnessClientConfig {
  /** Where the app mounted the snap handlers; a snap is <apiBase>/<id>. */
  apiBase: string
  /** Where the Cowitness pages live: the shelf at <pageBase>/witnessed, a snap at <pageBase>/<id>. */
  pageBase: string
  /** The app's own upload tickets, which a snap's bytes travel through as an album photo's do. */
  uploadUrls: { photo: string; video: string }
  /** The IndexedDB database spoken reactions wait in until the server has them. An app that held
   *  recordings before it used this package passes the name it always used. */
  vaultName: string
  /** Draws the conversation under a snap. */
  renderThread(props: ThreadSlotProps): ReactNode
  /** Draws what a Pluma post carries beyond a moment (Pluma posts). Absent: a Pluma post shows as its picture and caption. */
  renderPluma?(props: PlumaSlotProps): ReactNode
  /** Which options are on, the same value the app gives its host. Absent: none. */
  features?: Partial<CowitnessFeatures>
  /**
   * Required when the `sharedDiscussion` option is on: where a moment's discussion is mounted (the base of the app's
   * discussion handlers for that moment, e.g. `/api/moments/<id>/discussion`). The moment screen then draws
   * <Discussion> there and `renderThread` is not asked. `imageSrc` is the address of a picture an old comment carried;
   * without it the message says how many pictures it has. `told` is the line under the reply bar. `sendImage` uploads one
   * picked picture, start to finish, and lets a reply carry up to four; give it with the host's `commentImages`, or leave
   * both out and no reply offers a picture. `imageViewer` is the app's own full-screen view of one picture; with it, a tap
   * on a picture opens it.
   */
  discussion?: { apiBase(snapId: string): string; imageSrc?(image: CommentImage): string; sendImage?(file: File): Promise<CommentImage>; imageViewer?(image: CommentImage, onClose: () => void): ReactNode; told?: string }
  /** An app route that turns raw audio into `{ text }` and keeps nothing. Given, a spoken reply's words fill in under
   *  the take in a moment's reply box (SnapReplyField), to read over before Send, and go with the recording. */
  transcribeUrl?: string
  /**
   * Given, the home draws "Share via your AI" under the ways to share, for a person who may share: a short instruction
   * to copy into the AI they use, which posts as them, on their yes. `appName` is the app's name in those words.
   * `postingSkill` is the skill in the app's own plugin that posts a moment; without one the words name the browser.
   * `onCopied` is called once the words are on the clipboard (a copy is not a post). Absent: no row.
   */
  ai?: { appName: string; postingSkill?: string; onCopied?(): void }
}

let current: CowitnessClientConfig | null = null

export function configure(c: CowitnessClientConfig): void {
  if (c.features?.sharedDiscussion && typeof c.discussion?.apiBase !== 'function') throw new Error('cowitness: sharedDiscussion needs config.discussion.apiBase, where a moment\'s discussion is mounted')
  current = c
}

export function clientConfig(): CowitnessClientConfig {
  if (!current) throw new Error('Cowitness is not configured: render its screens inside <CowitnessProvider>')
  return current
}

// The options the screens draw for. Unconfigured or absent, every option is off.
export const clientFeatures = (): CowitnessFeatures => resolveFeatures(current?.features)
