'use client'

// Named exports only: Next.js refuses `export *` inside a client boundary.
export { CowitnessProvider } from './provider.js'
export type { CowitnessClientConfig, ThreadSlotProps, PlumaSlotProps } from './config.js'
export { setTheme, useCowitnessTheme, fieldOn, DEFAULT_THEME, LIBRARY_THEME, type ThemeTokens } from './theme.js'
export { CowitnessHome, StreakNote, PLUMA_STREAK_NOTE, AI_STREAK_NOTE } from './cowitness-home.js'
export { ShareViaAi } from './share-via-ai.js'
export { SnapDetail } from './snap-detail.js'
export { SnapsArchive } from './snaps-archive.js'
export { bylineLabel } from './byline.js'
export { StreakStrip } from './streak-strip.js'
export { AddSnap } from './add-snap.js'
export { WitnessSession } from './witness-session.js'

// The recording pieces an app's other screens may share (a notes screen that records voice can reuse them).
export {
  RECORD_MAX_SEC, AUDIO_BITS_PER_SECOND, MIC_CONSTRAINTS, SESSION_MIC_CONSTRAINTS, pickMimeType, formatClock, nearCap, atCap,
  NOTHING_HEARD_NOTE, voiceFailure, type VoiceStage,
} from './recorder.js'
export { SPEECH_LEVEL, SPEECH_FLOOR_SEC, MAX_FRAME_GAP_MS, startTally, tally, heardSpeech, shouldKeep, type SpeechTally } from './speech.js'
export { newAudioContext, analyserListener, type Listener } from './mic-level.js'
export { levelOf, SOUND_FLOOR, QUIET_SEC, hearing, meterWidth, type Hearing } from './hearing.js'
export {
  VAULT_KEEP_DAYS, newRecordingId, beginRecording, keepChunk, endRecording, forget, audioOf, isEmpty, recoverable, expired,
  describeRecovered, downloadName, indexedDbVault, memoryVault, type VaultRecord, type VaultStore,
} from './recording-vault.js'
export {
  grabAndClose, THUMB_EDGE, frameThumb, cameraConstraints, openStream, playing, browserCamera,
  type Facing, type Frame, type Camera, type Shot, type CameraIo,
} from './dual-camera.js'
export { clientFeatures } from './config.js'
export { VoiceNote } from './voice-note.js'
export { VoiceMedia } from './voice-media.js'
export { CaptionText } from './caption-text.js'
export { MediaCarousel } from './media-carousel.js'
export { CompactAudio, type AudioPlace } from './compact-audio.js'
export { KaraokeText } from './karaoke-text.js'
export { CaptureReminders } from './capture-reminders.js'
export { LinkAccounts } from './link-accounts.js'
export { NoticeSettings, NOTICE_LABELS } from './notice-settings.js'
export { PlumaSettings, type PlumaSettingsAnswer } from './pluma-settings.js'
export { useLinkedApps, type MyLinkedApp } from './linked-apps.js'
export { sendVoiceSnap, sendHeldVoiceSnaps, voiceSnapKey, type VoiceSnapMeta, type VoiceSnapOptions, type DroppedVoiceSnap } from './voice-snap.js'
export { sendReaction, sendHeld, reactionKey } from './reaction-send.js'
export { keepMeta, keepNoteId } from './recording-vault.js'
export { ReplyAction, type ReplyActionIcon } from './reply-action.js'
export { DiscussionInput, DiscussionSend, EmojiReactions, EmojiFreePick, readDiscussionDraft, writeDiscussionDraft, clearDiscussionDraft } from './discussion-controls.js'
// A phone video is made small on the phone before it goes up; an app's own video uploads can use it too.
export {
  shrinkVideo, planShrink, webCodecsEngine, SHRINK_LONG_EDGE, SHRINK_VIDEO_BPS, SHRINK_MAX_FPS, SHRINK_KEEP_RATIO,
  type ShrinkResult, type ShrinkOptions, type ShrinkEngine, type ShrinkTarget,
} from './shrink-video.js'
// The conversation under any shared item: reactions on it and on each message, typed and kept voice replies.
export { Discussion, forgetDiscussionDrafts, sendDiscussionVoice, transcriberAt } from './discussion.js'
export { VoiceBubble, peaksOf, resampleLevels, BUBBLE_BARS, BUBBLE_MAX_PX } from './voice-bubble.js'
// Every Co-witness reply box and posted voice reply: the library's voice field and the one bubble.
export { SnapReplyField, VoiceReplyBubble, commentVoice, useVoiceFieldLook, replyStoreName } from './voice-reply.js'
