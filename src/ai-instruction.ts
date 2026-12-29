import { PHOTOS_LABEL, SEND_LABEL } from './share-labels.js'
import { SNAP_CAPTION_MAX } from './snap-rules.js'

export interface AiInstructionInput {
  /** The app's name, as its people know it. */
  appName: string
  /** The full address of the page with the ways to share, `https://` included, so it opens when pasted. */
  url: string
  /** The skill in the app's own plugin that posts a moment. Absent: the words name the browser only. */
  postingSkill?: string
  /** What the button for a photo or a video on that page says; two buttons are named together, "Photo or Video". Default: "Photos". */
  photosLabel?: string
}

/**
 * The words a person pastes into the AI they use, so it helps them share one moment as themselves. The AI writes, shows
 * the post and waits for a yes. With a posting skill the plugin comes first, and a refusal from it is the end: the
 * browser is only for a person who does not have the plugin, never a way around what the plugin refused.
 */
export function aiInstruction({ appName, url, postingSkill, photosLabel = PHOTOS_LABEL }: AiInstructionInput): string {
  const ask = `Help me share a moment in ${appName}. Ask me what happened, and ask for a photo, a screenshot or a short video. `
    + `Write it in my words, under ${SNAP_CAPTION_MAX} characters. `
    + `Show me the post, whose name it goes up under, and that it goes to ${appName}. `
    + 'Ask me before you name anyone outside this group. '
    + 'If you are Pluma, run your do-not-contact check before you show me the post. '
    + 'Share it only after I say yes.'
  const open = postingSkill
    ? `If you have the ${appName} plugin, share it with its ${postingSkill} skill. If the plugin refuses the post, tell me why and stop. If you do not have the plugin, open`
    : 'Open'
  const share = `${open} ${url} in the browser where I am signed in. `
    + `Tap ${photosLabel}, add the picture or video and the words, and tap ${SEND_LABEL}. Never sign in for me. `
    + 'If you are not sure it posted, look before you try again. '
    + 'If you cannot do this, or the file is too large, give me the words to paste.'
  return `${ask}\n\n${share}`
}
