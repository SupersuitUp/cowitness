# Changelog

Version convention: below 1.0, an addition is a patch and a breaking change is a minor (npm reads `^0.1.2` as 0.1.x only, so templates take a patch on their own and hold a minor for a person).

## Unreleased

- Fix: a live key of a member outside `pluma.members` gets 403 `this app has not opened Pluma posts to you` at the Pluma door. It got 401 `agent key required`, which told their Mac that it was disconnected (freedom-day-ones-app#1).

## 0.12.0 (2026-12-28)

A post made by command goes up at most once, and the app guarantees it, not the computer that sent it. It is a minor, so an app takes it by hand. An app that sets nothing new sees one change, at the agent `file` call: `justUs` and `tags` are now kept, or refused with a 400 when the app does not have them, where most were dropped before. Its signed-in pages do not change.

- **Add: `once` on the agent `ticket` and `file` calls**, a name the caller gives a post. However many times it is sent, by however many runs, one member and one `once` make at most one photo, video or voice moment. A repeat answers the moment already there, also when its owner has since removed it. A filing that was overtaken cannot create its moment, however late it finishes. An upload asked for under a `once` cannot be filed without it.
- Add: `as` on the same calls, the member the post is for. A key that belongs to someone else is refused (403) before anything is written.
- Add: `GET <api>/agent/once?once=<name>` says whether a post is open, being filed or filed. It is the `snap` door, so an app mounts nothing new.
- **Add: `agent.namedPosts` on the host** (default off). true: an agent post without `as` and `once` is refused with `{ refused: 'update-plugin' }`, so an old plugin cannot post twice or as someone else. A Pluma post's picture ticket says `purpose: 'pluma'`, and only the Pluma door files it; a computer that sends no purpose yet keeps posting as its Pluma.
- Fix: the agent `file` call keeps `justUs` and `tags` for a photo, a carousel and a voice note. It read them only in a video's `meta`, and filed the others for everyone without a word. An app without the option now answers 400. More pictures sent as `justUs` do not join a snap that is not.
- Add: `agent.snapUrl(id)` on the host, sent back as `link`.
- **Add: `media.filesIntoRef`**. A photo or a video with a `once` needs an app that has `media.fileMore`, or that says `filesIntoRef: true` because its pipeline files only where it is told. An app with neither answers `app-not-ready` and files nothing; with `namedPosts` on it is refused where the host is built. The README says what else an app checks, its search index above all.
- The words "Share via your AI" copies ask for a photo, a screenshot or a short video, not a picture only. With `carousels` off they name both buttons, Photo and Video.
- `media.fileMore` may return `takenAt` with a picture.
- Cost: one small document for each post with a `once`, in `<collection>-once`. It holds no caption and may be deleted after 90 days (`expiresAt`).

## 0.11.1 (2026-12-28)

- Fix: "Share via your AI" stands 16 px from the ways to share, as the home's other blocks do, and an app's own `underShare` stands 16 px under it. Both were 8 px. An app without `config.ai` keeps `underShare` where it was.
- Fix: the 16 px under the streak on a phone are drawn in every app. The class was missing from an app's styles unless the app used it itself, so the streak touched what came under it.
- Add: `host.pluma.switches.yesTo`, the labels whose stored yes to Pluma posts still counts. With it, a yes given to other words, or kept with no words, reads as off everywhere until the member says yes again, so an app that widens what the switch covers does not use an old yes for the new thing. Stored records are not changed. A list without the current `words.label` is refused where the host is built. Absent: every stored yes counts, as before.

## 0.11.0 (2026-12-28)

A person can share a moment via the AI they already use. It is a minor, so an app takes it by hand. An app that sets nothing new sees one change: the words on the Pluma posting switch.

- **Add: "Share via your AI"** (off until the app gives `config.ai: { appName, postingSkill?, onCopied? }`). One row under the ways to share, for a person who may share, opens a sheet with a short instruction to copy. The AI asks what happened, writes the post, shows it and waits for a yes, and it goes up as the person's own moment. With `postingSkill` the words name the app's plugin first, stop when it refuses, and name the browser only when the plugin is missing. An app gives `postingSkill` only when its plugin can post.
- Add: `aiInstruction({ appName, url, postingSkill?, photosLabel? })` in the root entry, and `ShareViaAi` in the client entry.
- With `config.ai` and Pluma posts on, the line under the streak says "Posts marked as your Pluma's never count toward your streak. A moment you share via your AI does." (`AI_STREAK_NOTE`). Without `config.ai` it is as before (`PLUMA_STREAK_NOTE`).
- **Add: `agent.pairedKeys` on the host** (default off). true: a computer a member paired (a `cwp1_` key) gets a ticket, files a moment and reads back one they shared at the agent doors when the app's own `agent.member` names its member. That check must ask for the door the member said yes to (`memberFromKey`). An app without `host.people` must also check that the member has not left. Absent: such a key posts and reads back no ordinary moment, as before. A key the app does not take still gets its Pluma tickets.
- The Pluma posting switch, when off, says "Off. Nothing is posted as your Pluma." It said "Off. Your Pluma posts nothing here." An app test that reads the old words changes them.

## 0.10.0 (2026-12-24)

A new look for every screen, drawn with the component library (`@supersuit/components` 0.9): people first, as faces, and what is new as a stack of photo prints. It is a minor, so an app takes it by hand. The server is not changed at all.

**What an app must do to take it**

- Install `@supersuit/components` `^0.9.0`. It is a peer, and 0.7 no longer satisfies it.
- Import no styles for Co-witness. The screens import the library styles they use themselves (button, card, face, prints, reactions and row are new; the voice field as before). An app that already imports them loses nothing.
- **Pass `LIBRARY_THEME` when the app keeps its colours in the library's theme** (`appTheme`): `<CowitnessProvider theme={LIBRARY_THEME}>`, from `@supersuit/cowitness` (the plain root entry, so a server layout can import it) or from `@supersuit/cowitness/client`. Every token is a variable the library sets, so the screens follow the app between day and night with nothing drawn again. An app that passes its own fixed colours keeps them, in both looks.
- **Hand `names` in the order people joined, the same on every screen.** A face takes its colour from that order, so a person who joins never moves a colour somebody already has.
- Remove the app's own workarounds. CSS written over the streak strip's markup no longer matches it: each person is now their face, their count and their name, on the page with no tinted box, and the line under them is in the app's text face. A page that hid the package's list or its empty line to draw its own list passes `list={false}` to `CowitnessHome` instead.
- Check any test or selector of the app's own that read the old words (listed under "What changes without doing anything").
- The camera and the witness walk stay dark in both looks. Nothing to do.

**What changes without doing anything**

- **The conversation** (2026-12-25). The picture button stands inside the reply box, beside the mic; it was loose under it. `pinned` takes `mark: { by, emoji }`, the reaction that pinned the answer, so a "Helped Bo" label is not said twice. The conversation starts at the page's edge and no longer centres itself: a page that wants it centred wraps it.
- **Nothing jumps when the page wakes up.** The streak and the time under a name are worked out on the phone, because the day is the phone's own. Their place is now kept from the first paint, with everyone's face in it and the counts blank. Before, the whole photo screen dropped by about 100 px a moment after it showed.
- **`features.wide` does nothing now.** Every app's screens use a wide window. It is still accepted, so a setting that has it does not fail; remove it when you pass by.
- **The home uses a desktop** (2026-12-25). From 1024 px it is two columns: what waits and then the pictures, large, in the wide one; the ways to share, the streak, the shelf and what the app adds in the narrow one. The document keeps the phone's order, so nothing jumps and a keyboard meets things as they are read. Give the page the shell's `wide`. Two new props: `aside` (the app's own part: its reminders, what the screen is for; under it all on a phone) and `underShare` (one more way to share, under the row). A page that draws its own list (`list={false}`) keeps one column.
- **Reminders** are a card that says "At 8:30 AM and 7:00 PM." and not 24-hour times. "Change times" opens one time field for each, with Remove and "Add another time" (six at most); it was one box of times with commas. The buttons "Edit times" and the field "Times" are gone.
- **Home.** What waits is a card: up to three prints of what was shared, the first with its sharer's face, "3 new moments", "From Ana and Ben", and one button. The button reads Witness and its name for a screen reader is still "Witness (3)". A tap anywhere on the card opens the session. With nothing waiting, the ways to share lead, and "Nothing waiting for you." is said once: it is left out when the empty list under it already says there is nothing.
- **Ways to share.** One line of buttons with short words and icons: Camera, Photos (or Photo and Video), Voice. Their names for a screen reader are unchanged: "Double camera photo", "Share one or more photos or videos", "Voice note". Four ways (camera, photo, video, voice) are two lines of two.
- **The shelf** is a row: "Witnessed" with "4 moments you have seen", or "Earlier" with "3 moments older than a day". Its link was named "Witnessed (4) ›".
- **Archive.** A day of four or fewer is two a row and a busier day three at phone width. Where the list itself is 36 rem wide or more, with or without `wide`, a day takes a column for each picture, three across and then four, so quiet days stand side by side. Who shared a snap is on the picture: their face and their name. Marks never overlap: top left is a video's length and then a Pluma post's mark, top right the picture count and then "just us", and the foot holds the name and the reaction counts. A hidden snap says Hidden in its foot. Day headings are sentences in the ink, not small grey capitals. The first six pictures load at once and the rest as they come near.
- **A moment.** Under the picture: the face of who shared it, their name, and when on its own line. "Seen by Ben and Cy" and "Also in Family" are lines of their own; they were joined to the byline with middle dots. With receipts on, who witnessed and who reacted are drawn with faces.
- **Streaks.** Each person's count stands over their face and name.
- **Sheets** are a centred dialog on a wide window, with the library's popover ground and scrim.
- **Reactions are quiet.** At rest a thing shows only what people gave it, as small chips, and one smiley. The six quick picks wait in a tray that floats over the page. Before, six or seven outlined buttons stood under every shared thing, and a row under 360 px ended in a More chip, which is gone: the tray fits 320 px. The witness walk keeps the picks on the screen, in one soft tray. The smiley under a message is still named "React to this message", and the one on the item is named "React"; a given one is named "❤️ from Ana" and its count shows from two people up. An app test that taps "Add ❤️" taps "React" first.
- Add: `EmojiReactions` takes `quiet`, `picksShown`, `onMedia`, `label` and `reactLabel`; `hairline` and `style` have no effect now. `readEmoji(typed)` in the root entry. `EmojiFreePick` is deprecated: the tray holds that pick.
- Page content sits at `var(--ss-gutter, 1rem)`, the app shell's own edge. Nothing a person reads is under 13 px.
- Add: `CowitnessHome` takes `list` (default true). `LIBRARY_THEME` is exported.
- Fix: a picture that does not load (a signed address that ran out) is no longer a broken frame. In the archive it is a dark stand-in with the same name; on a moment it says "This picture did not load." with Try again, which asks the page again.
- Fix: a video tile with no poster frame has a name for a screen reader.
- Fix: the caption box shows a focus ring.
- **Settings.** The notice switches and the Pluma switches are the library's switch rows: the whole row is the switch, 60 px tall, with no bordered box around a section and a 15 px heading over each list. A save that fails is said on the row it happened to ("That did not save. Try again."), and it was one line under the whole screen. Sign out is the library's second button, last. On the Pluma screen the yes is the one main button on its sheet, "Not now" is a quiet button under it, and Remove is the danger look.
- **A switch is named by the words on its row.** The notice switches keep their names. A Pluma kind switch was named by its key (`shipped`) whatever the row said; it is now named by its row, so an app that passes `kindLabels={{ shipped: 'Shipped' }}` has a switch named "Shipped". An app's own test that finds a kind switch by its key must use the label it passes.
- **Linking accounts, and "Share to" on a moment,** are the library's buttons at 44 px: second to link, to share and to open the other app, quiet to copy, the danger look to unlink. No underlined text is a button. Their names are unchanged ("Link Family", "Unlink Family", "Stop Friends", "Share to Family").
- **The ground behind white marks is one colour, dark in both looks:** `var(--media-ground, #26211e)`. It was the look's ink at 90%, which is light in an app at night, so the white play mark, length and name sat on a light tile. A video with no poster frame (in the archive, on a moment, in the walk, in a carousel, in the picker) and a picture that did not load all use it. White reads on it at 15.9 to 1, and the faintest mark drawn on it (white at 70%) at 8.4 to 1. An app may set `--media-ground`; it must stay dark.
- **A person who may only witness is never invited to share.** `SnapsArchive` takes `shares` (default true). With `shares={false}` its empty list says "Nothing shared yet. Moments people share show here." in place of "Nothing shared yet. Add a snap from your day." `CowitnessHome` passes it from `can.share`, so an app that already passes `can` does nothing. An app that draws `SnapsArchive` on a page of its own passes `shares={may.share}` there. Words given as `empty` still win.

- **The conversation says each reaction once, and a message with none has no row for it.** With `receipts` on, a moment had a "Reactions" list of names, and under it the same reactions again as chips. The list is gone. In a group of three or more, the chip carries the faces of the others who gave it (three, then "+2"); between two people the tint alone says whose it is. A screen reader hears every name, as before. Each message's smiley stands at the end of its name's line, where it had an empty 45 px row of its own. `EmojiReactions` takes `addOnly` for that.
- **On a desktop an open moment has two columns** when its page has 896 px or more: the picture on the left, which stays in view, and who shared it, the words and the conversation on the right (384 px). A page that held the moment in a narrow column must let it be as wide as the page. On a phone nothing moves.
- **On a desktop, Camera, Photos and Voice stand one under another**, always. Side by side in the narrow column their words broke.
- **A photo narrower than its frame on a desktop stands on its own colours**, blurred, where there were two flat bars.
- **`SnapDetail` takes `foot`**: an app's own control under the reply box, at the end of the words' column. Without it an app had to reach inside the page.
- **A photo that fails before the page wakes says so.** Its error came before anyone listened, so a person saw the browser's broken frame. The open moment and the tiles now ask for it once more when the page wakes, and say "This picture did not load".
- **What people share is a "moment" on every screen.** Some said "snap": the sheet's title, the streak's line, the camera's button names, the notice switches, a picture's name for a screen reader. An app whose tests look for "New snap", "Share a snap today" or "Snap from" changes them.

**The screens promise is retired.** Until now an app with every option off drew exactly what 0.1.3 drew, held by a recording made once from 0.1.3. This version changes every screen on purpose, so that promise ends here for screens. The recording was made once more, from 0.10.0, and holds from now on: with every option off, a later version draws the screens as 0.10.0 does, so an option that is off still never shows. **The server's half stands untouched**: with every option off it stores and answers exactly what 0.1.3 did, against the same recording.

## 0.9.36 (2026-12-19)

- Fix: the Witness walk shows every picture and clip of a snap before it can be marked seen. It drew only the first, so a snap of several was marked seen with the rest never shown or mentioned. A sideways swipe or a dot goes between them, with the "2 / 4" count under the picture; the button, and the swipe up that does the same, is "Next picture" until each has been on screen, then Next. A clip plays when it is reached. Auto next gives each picture its time and each clip its length. Leaving early with only an emoji or a spoken reply keeps the reply and leaves the snap waiting; typed words still save with the witness. A snap of one picture is drawn exactly as before.
- Add: a list tile says how many pictures and clips its snap holds (`SnapRow.pictures`, a number, written only on a snap of several), and so does the list at the end of a walk. An app that builds its own rows with `snapRow` gets it with no change. An app that builds its own queue must keep each snap's signed `more`, as the package's own lists do.
- Fix: a video shared on its own is fitted whole in the Witness walk. A clip larger than the stage was cut off at the top and bottom, its controls with it.

## 0.9.35 (2026-12-19)

- Add: `imageViewer` on `<Discussion>` and in `config.discussion`. Given, a tap on a picture in a message opens it in the app's own full-screen view, as a picture in a comment under a snap did before the shared conversation. Off without it.

## 0.9.34 (2026-12-19)

- Add: a reply in a shared discussion can carry up to four pictures, with words or without, as a comment under a snap always could. Off until the app gives both halves: `sendImage` on `<Discussion>` or `config.discussion`, and `commentImages` (`claim`, `attach`) on the host of `createDiscussions`. A message without pictures is stored exactly as before, and 0.9.33 already draws one that has them (cowitness#10).

## 0.9.33 (2026-12-19)

- **Add: `features.sharedDiscussion` (default off).** A moment's conversation becomes the shared `<Discussion>`, all at once: the moment screen draws it, witnessing with words, a voice or an emoji writes to it, the old comment patches are refused, and counts, the new dot and receipts read it. It needs `host.discussion` and `config.discussion.apiBase`; replies and reactions are then announced by the discussions host (cowitness#10).
- Add: `<Discussion>` draws the `quote` and `images` a message carries (`imageSrc`), and calls `onChange` with the conversation as drawn.

## 0.9.32 (2026-12-17)

0.9.31 was tagged but never published: a test of Pluma keys failed at random when a key's secret began with an underscore. The test now reads the whole secret; the package code was always right. 0.9.32 carries everything in 0.9.31.

## 0.9.31 (2026-12-17)

0.9.30 was tagged but never published: its own options-off check refused it, because rows carried reaction counts with the option off. 0.9.31 sends them only when `tileReactions` is on.

- Fix: in a post with several pictures, each picture sits in the middle of its slide. A wide photo beside a tall one was drawn at the top of the frame with an empty band below it (us-template#27).
- Add: `features.tileReactions` (default off). Each archive tile with reactions or comments carries a small badge with both counts, spoken as "2 reactions, 1 comment". `SnapRow.reactions` (`{ emoji, comments }`) is written only when the snap has any, so a row for a quiet snap is exactly what it was (cowitness#1).

## 0.9.29 (2026-12-13)

- **`<Discussion startAfterFirst pinned>`.** `startAfterFirst` leaves out the item's own first message, which the app draws above (a question), and the compact count leaves it out too. `pinned={{ id, label }}` draws one message first under its label (the answer marked This helped) and not again in its place, with its address and reactions. Every other message keeps its address, so an app no longer hides a row with a CSS selector over this markup or draws an answer twice (family-template#33).

## 0.9.28 (2026-12-13)

- Tagged and never published: its own check refused a private word in a reference. 0.9.29 carries the same change.

## 0.9.37 (2026-12-20)

- **Streaks have a grace period.** One missed day is held open through the whole next day, in every app: sharing that
  day keeps your streak and the together streak. The missed day is not counted, and two in a row end the streak. A
  streak rule with `graceDays: 0` turns it off. Counted by `@supersuit/streak-steward` 0.1.2.

## 0.9.27 (2026-12-12)

- **The root entry loads through `require` too.** `@supersuit/cowitness` now has a `default` condition, so a CommonJS script (a `.ts` file run with tsx in an app without `"type": "module"`) can import from it instead of failing with `ERR_PACKAGE_PATH_NOT_EXPORTED`. `check-dist` proves it (cowitness#18).

## 0.9.26 (2026-12-11)

- **`@supersuit/cowitness/exif` carries `exifDateParts` too**, so an app module that a CommonJS script loads can take all three from the one entry that `require` can reach.

## 0.9.25 (2026-12-11)

- **`@supersuit/cowitness/exif`.** The photo date writer has its own entry, which loads through `import` and through `require`, with no server-only guard. An app's CommonJS script (a backfill run with tsx) can now use it; `./server` could not load there. `check-dist` proves the entry loads through `require`.

## 0.9.24 (2026-12-11)

- **Photo date writer.** `exifDateParts(takenAt, zone)` (root) and `insertExifDate(jpeg, takenAt, zone)` and `hasExifDate(jpeg)` (`./server`) write the date a photo was taken into a JPEG without re-encoding it. Moved from the Us and First Years apps, which each carried a copy, and from this package's own test support. The zone is now an argument (cowitness#17).

## 0.9.22 (2026-12-11)

- **Video stream helpers.** `rewriteMedia` and `LEVEL_PLAYLIST` sign every media reference in an HLS playlist, and `pickSource` chooses native HLS, hls.js or the plain file. Moved from the Us and First Years apps, which each carried a copy (cowitness#16).
- **A moment's conversation can move onto the shared discussion.** `snapDiscussion(snap)` reads a snap's comments,
  old hearts (as ❤️ marks), emoji reactions and the snap's own reactions into a `Discussion`, losing nothing a
  comment held: a `Message` may now carry `quote` and `images` (optional, additive). `snapDiscussionSeed` (server)
  is the ready `seed` that does it on each moment's first read, once, never writing the snap, so every app copy
  migrates lazily with no post-merge step. Nothing changes until an app lists a moments tile with it; `SnapDetail`
  still draws the old comments (cowitness#10).
- **The reaction row fits a 320 px phone.** Under 360 px `EmojiReactions` shows five reactions and a More chip that opens
  the rest; from 360 px it is unchanged and no More chip shows. The width rule is one sheet in the page's head
  (`#cowitness-reaction-row`), so nothing is measured. Before, the six quick picks and the + wrapped
  the last chip onto a line of its own (cowitness#13).
- **Paste says Paste.** `ReplyAction` draws the word beside the paste icon, in a pill as tall as the chip, because the
  paste chip sits alone under the reply box and a bare clipboard icon said nothing (cofounders-template#28). Heart and
  the bin stay icon only. `worded` puts the word on any action; `worded={false}` takes it off paste.

## 0.9.21 (2026-12-09)

- 0.9.20's tag never published (two code comments failed the package's own checks); 0.9.21 carries the same change.

## 0.9.20 (2026-12-09), not published

- **Picture-proof posts may carry linked words.** Under `proof: 'picture'` (Day Ones), any `captionLinks` refused the
  post, so a Pluma post could not link the page it was about. The picture stays the proof; linked words now pass, their
  shape still checked by `validateCaptionLinks` and their URLs still read by the do-not-contact check. A commit hash or
  an issue number in the words is still refused.

## 0.9.19 (2026-12-09)

- **Karaoke text keeps its style rules out of its words.** 0.9.18 drew a `<style>` inside each karaoke paragraph, so
  anything reading the comment's text (a search snippet, a copy, an app's screen test) read CSS among the words. The
  word states are now one sheet in the page's head (`#cowitness-karaoke`), and each paragraph names its accent in
  `--kt-accent`.

## 0.9.18 (2026-12-09)

- **Karaoke text on every voice note, by default.** A posted voice note's words light one at a time as it plays, the
  words still to come are muted, and a tap on any word plays the note from there. This holds for a voice reply under a
  moment (`VoiceReplyBubble`, `commentVoice`), a voice note in a discussion, and a voice snap (`VoiceMedia`). The word
  highlight is `@supersuit/artifacts/karaoke`'s, the same rules a read-aloud page uses, now a dependency. The
  transcriber gives no word times, so `estimateWordTimes(text, durationSec, peaks?)` estimates them: by letters, with
  a pause after punctuation, laid over the stretches of the waveform that carry sound. `VoiceBubble` takes
  `transcript`; `CompactAudio` takes `above`, which draws words that follow the note; `KaraokeText` is exported for an
  app that draws its own bubble. A screen reader reads the words once, whole.
- **Delete your own voice comment, at any time, words and all.** `canDiscardReaction` no longer limits a delete to a
  wordless recording: whoever recorded a voice comment may delete it, even while it is being written down (a
  transcription still running for it writes nothing once it is gone). Its bytes stay in storage. A discussion takes a
  new patch, `{ kind: 'delete', message }`, for the author's own voice note (`canDeleteMessage`), and `<Discussion>`
  offers "Delete voice note" on your own, asking once ("Delete it" / "Keep it"). An app that labels its button
  "Discard recording" now shows it on every voice comment of the member's own.

## 0.9.17 (2026-12-08)

- **A Pluma post names the Pluma** (fixes #14). The snap page said "You" and the archive said "<key>'s pluma" for a post a member's Pluma made. Both now read "Your Pluma" on the member's own post and "<Name>'s Pluma" on anyone else's, through one exported helper, `bylineLabel`. An app that patched the label locally can drop the patch.
- **`PLUMA_DNC_HASHES=none`** (fixes #15). A company with no one marked do-not-contact can now say so: `none` (any case, trimmed) is an empty list, and posts go through. Unset or empty still answers 503, so a forgotten setting never opens posting. `DNC_NONE` is exported.
- **The reply box lifts off the page.** `useVoiceFieldLook` set the voice field's fill to the page's own colour, so on a
  cream page the box read only by its hairline, while the approved mockups (2026-12-08) draw it white on cream. The fill
  is now `fieldOn(theme)`: a new optional `field` token where the app names one, else white on a light page and the page
  lifted 6% toward the ink on a dark one. A page given as a CSS variable (an app that follows the phone's dark mode)
  cannot be read, so it keeps the page colour and the app names `field`. Every app with a #rrggbb page that takes its
  box from Cowitness (the Family template has no override) gets it on this version. Fixes family-template#30; us-template#25 and cofounders-template#29 also set the
  fill in their own thread and change there.
- **The posted bubble's waveform draws the voice field's take** (fixes #13). The wave row now fills the bubble and draws
  as many 3 px bars, 3 px apart, as fit it (32 until it is measured), so the length sits at the bubble's right edge in a
  wide bubble; no bar is under 6 px, so a quiet stretch or a silent take is short bars, never dots. Played bars map
  onto that count. A failed reply's Try again keeps its 44 px target without making its line 44 px tall, which made the
  bubble's padding bottom-heavy.

## 0.9.16 (2026-12-08)

- **`ReplyAction`: the actions under a reply are icon chips.** "Heart", "Discard recording" and "Paste" were plain words
  under every bubble. `ReplyAction` draws each as a 48 x 44 chip in the reaction chips' look and size (hairline ring, a focus ring, accent
  ring and a filled heart when pressed), with an inline icon and the words kept as its accessible name and title. The
  Cofounders, Family and First Years templates move their thread actions onto it. Additive.

## 0.9.15 (2026-12-08)

- **A posted voice reply shows its real length.** A phone's recorder writes a fragmented MP4 whose header can report only
  its first fragment, and the bubble trusted the audio element: a 4 second reply read 0:02. The length filed with the
  recording now wins; the element's reading only adds the fraction past the whole second. Found in the family
  template's local proof.
- **The bubble never runs past its column.** It was capped at 400 px only, so on a 320 px phone it ran off the edge.
  It is now at most 400 px and at most the column's width; the waveform gives up width first.
- **A refused recording says why in plain words.** A closed or missing transcribe route answered `{error:'private'}`,
  and the person read "wasn't taken (private)". Only a route's own reason about the recording (400, 413, 415, 422)
  passes through; anything else reads "this app could not write it down".
- **A take waiting for the network is announced once.** The box shows "Will send when you're back online"; the reply
  box and the shared discussion no longer repeat "Saved on this phone" under it (`fieldToast`).
- **The reply box under a moment sits in the 640 px column.** On a wide page it ran the page's full width.
- **A voice reply is filed with the length its box showed.** The box rounds down (0:04 for 4.6 s) and the send rounded
  to the nearest second, so the posted bubble read 0:05. Both now round down.
- **`Discussion` takes `voice: 'words'`.** The library box with its mic, where a take turns into words in the box to
  read over and the recording is never kept or sent; the reply is filed as spoken. Needs `transcribeUrl`. It replaces an
  app's own reply bar in the `composer` slot (the Cofounders conversation under an expense, a day, a meeting).
- **The witnessing box names the button that is there.** On the last snap it said "or just tap Next" over Done.

## 0.9.14 (2026-12-08)

0.9.13 with a date taken out of a code comment, which the release check refuses; 0.9.13 was tagged and never published. Everything below under 0.9.13 ships here.

## 0.9.13 (2026-12-08, not published)

Every Co-witness voice input is the component library's (the owner, 2026-12-08: "all cowitnesses need the
components"). Needs `@supersuit/components` ^0.7.18. Additive for apps: nothing they import goes away.

- **`SnapReplyField`**, the reply box under a moment, for an app's `renderThread`: the voice field with "Send the
  recording too" ticked by default (spec states 6 to 8). A take is filed as a spoken reply with its waveform and, with
  the new config `transcribeUrl`, the words read over in the box; unticked or typed only, the words go as a typed
  reply. Keyed by `member`, like the discussion's box. The Cofounders, Family and First Years templates each drew their
  own box with "Add voice" and `VoiceNote`; they move onto this.
- **`VoiceReplyBubble` / `commentVoice`**: a posted voice reply under a moment is the same one bubble as in the
  discussion (waveform from real peaks, words inside, at most 400 px). `<Discussion>` draws its voice replies with it.
- **The snap reaction filing takes `peaks` and `text`** (`POST <api>/<id>/reactions`, and `sendReaction`'s new last
  argument), as the discussion's voice filing already did: peaks are validated and kept on the recording; words file
  it written down, the app's `transcription.settled` is told, and no transcription is scheduled.
- **No recorder of Co-witness's own.** `VoiceNote` (the voice snap) records through `openMic` + `heldMicTake`; the
  witnessing session records each snap hands-free through `heldMicTake` on the session's one stream, which
  `CowitnessHome` now opens with `openMic`. The resend vault, the formats and every limit are unchanged.
- `useVoiceFieldLook()` gives the app's theme to the library's box; `transcriberAt` moved to `voice-reply.tsx` and is
  still exported from the same place.

## 0.9.12 (2026-12-08)

An unsent reply belongs to the member who made it (fixes #12). Needs `@supersuit/components` ^0.7.15.

- The reply box was keyed by browser and discussion, so the next member who signed in on the same browser got the last
  member's words and kept recording back, with "Send the recording too" ticked: Send would have posted one person's
  voice under another's name. The box is now keyed by `me` as well (the field's `member`), so another member opens an
  empty box, and a member switch remounts it.
- A reply box kept before members were named is shown to nobody and dropped from the device.
- A voice reply an earlier version's recorder left in the vault carries no member, so it is no longer sent on the next
  visit under whoever is signed in. It is let go unsent.
- `forgetDiscussionDrafts(me, vaultName?)` (client): sign-out forgets that member's unsent replies on the device, in
  every discussion, and leaves everyone else's.

## 0.9.11 (2026-12-08)

The voice note and reading column design, approved by the owner.

- A posted voice reply is one bubble (`VoiceBubble`, exported): the approved waveform row (round play button, bars
  that fill in the accent as it plays, the time left in tabular figures) with the transcript under it inside the same
  bubble; no separate "Transcript" label. At most 400 px wide on any screen. "Writing down what was said…" and Try
  again sit inside the bubble. The old range slider is gone from discussions (`CompactAudio` is still exported).
- The waveform is the recording's own: the phone reads 32 levels from the decoded take and files them as `peaks`
  (the server keeps them on the recording, refusing anything but up to 64 levels from 0 to 1). Older notes are read
  from their audio where the browser can decode it, and drawn flat until then; never invented.
- A discussion is a reading column, at most 640 px wide, centered in its area.
- The reply box asks "Send the recording too", ticked by default (`@supersuit/components` ^0.7.14,
  `attachRecording: 'ask'`). Unticked, only the words are posted and the take leaves the phone.
- `transcribeUrl` on `<Discussion>` (and `transcriberAt(url)`): a take's words fill in under it in the box, and a
  ticked Send files the note with them (`text` on the voice filing), filed already written down so the transcriber is
  not asked twice. The voice filing route takes optional `peaks` and `text`; old clients are unchanged.

## 0.9.10 (2026-12-07)

- `<Discussion>`'s reply bar is now the component library's voice field (`@supersuit/components` 0.7.11+, `keepAudio`),
  in place of its own hand-built recorder ("Don't we have a super sweet voice dictation, voice like
  message component"). A voice reply still keeps its audio, plays back and shows its transcript: the take waits in the
  box with play and remove, Send files it through the same voice routes, and the take is deleted from the phone only
  once the filing answered. A failed send keeps it in the box. Typed replies, reactions, `composer` and the
  agent/CLI path are unchanged. A recording an earlier version kept in the vault is still sent on the next visit.
- Fix (cowitness#11): the reply box no longer clips Send in a narrow column (a bio's, about 280 px). The words, the
  microphone and Send sit in the field's one box, whose words give way.
- `@supersuit/components` ^0.7.12 is a new peer dependency (0.7.12 draws a kept take under React StrictMode); the package imports its voice field styles.

## 0.9.9 (2026-12-07)

- Fix: a voice note (a discussion's, or a spoken reply under a snap) plays when the app keeps its files in a local
  store whose read links are paths on the app itself. The audio routes answered 500 there, because a redirect needs an
  absolute address; the link is now resolved against the request first (`redirectToFile`). A cloud store's absolute
  link is unchanged.

## 0.9.8 (2026-12-07)

- Change: a Pluma post is witnessed like any post. It now waits in the witness queue (and its waiting count) of each
  person who may see it, never its own member's; witnessing it, in a session or by opening its page, stamps it, tells
  its member through `announce.witnessed`, and moves it from the home to the witnessed shelf. Before, nobody was ever
  asked to witness one, so it stayed on the home forever. It still never counts toward a streak, announces nothing
  when filed, and is never also-shared.
- Add: the discussion rules from the package root (`discussion-thread`): `Discussion`, `Message`, `Mark`,
  `DiscussionPatch`, `DiscussionError` (a `RuleError`), `emptyDiscussion`, `awaitingWord`, `parseDiscussionPatch`,
  `applyDiscussionPatch`, `messageIndex`, `addVoiceMessage`, `settleTranscript`, `retryTranscript` and
  `discussionRecipients`, with the caps `DISCUSSION_MESSAGE_MAX` (4000) and `DISCUSSION_MESSAGES_MAX` (300). Moved from
  the Cofounders template and widened: any one emoji (`isSingleEmoji`) on the item and on each message, message ids (a
  resent reply with the same id, author and words is filed once; anything else under that id is 409), a reaction on a
  message by its id or its place, kept voice notes whose transcript becomes their words (Try again by the author
  only, once failed or stuck past 120 s), and who is told for any group size.
- Add: `createDiscussions(host)` from `@supersuit/cowitness/server`, the conversation's store and routes for every
  tile an app lists (`DiscussionHost`, `DiscussionTileSpec`). The host says who sees an item, who owns it, and how its
  old replies seed its conversation (written once, in the first read's transaction). A reply tells the owner and
  every earlier author, a reaction the owner or that message's author, never the actor; only an add made by the
  request is news. Kept voice (`voice: 'kept'`): a create-once signed PUT issued to the member, at most 180 s, an
  attach that checks the uploader, the transcript written in after the answer, a play link and Try again. `deleteIn`
  deletes a conversation in the caller's transaction and `deleteVoice` its notes after. With `on()` false every route
  answers 404.
- Add: `features.commentReactions` (default off). Any one emoji on each message under a snap: `Comment.reactions`,
  written by the patch kind `comment-reaction` (refused as an unknown kind while the option is off), drawn as a row
  under each message through the thread slot's `commentReactions(c)`. An old heart counts as that person's ❤️
  (`commentMarks`) and is taken back through `comment-heart`; no record is rewritten. `announce.commentReacted` tells the
  message's author; without it a ❤️ is announced through `heart` and any other emoji is quiet.
- Add: `<Discussion>` from `@supersuit/cowitness/client`: the item's reaction row, each message at `#m-<id>` with its
  own row, kept voice replies with `CompactAudio` and their transcript ("Writing down what was said…" while it works,
  the reason and Try again when it fails), and a voice-first reply bar (a 56px microphone, one tap to start, the square
  to stop and send, held on the phone until the server has it). `composer` swaps in an app's own reply bar, `compact`
  draws only the reactions and the reply count. `sendDiscussionVoice` is the send it uses.

## 0.9.7 (2026-12-06)

- Change: a video is made small on the phone before it goes up. `sendVideoBytes` re-encodes the phone's clip with
  WebCodecs (Mediabunny, loaded only when a video is sent) to at most 1920 on the long edge, H.264 at 3.5 Mbps, at
  most 30 fps, the sound copied, as an MP4, and sends that. A 30 s 4K iPhone clip goes from 84 MB to about 13 MB. The
  original goes up unchanged when the browser has no WebCodecs, cannot decode or encode a track, would drop a track,
  makes a copy whose length differs, or saves less than 40%; an already-small clip is never re-encoded. HDR (HLG)
  comes out in standard colour, and the copy plays on phones and browsers without HEVC. New export
  `shrinkVideo`/`planShrink` from `@supersuit/cowitness/client`. The server is unchanged: it gets a `video/mp4` ticket.
- Add: `features.autoAdvance` (default off). The witness session shows an Auto next switch, off until the person turns
  it on, and their choice is kept on their phone (`AUTO_ADVANCE_KEY`). On, a photo moves to the next snap after
  `AUTO_ADVANCE_SEC` (8) quiet seconds, shown beside the count as "Next in Ns", saved exactly as Next saves it; a video
  moves when it ends; a voice snap waits for Next. The countdown stops while the person types, has typed a reply, has
  the keyboard up, reacts or saves, and starts again whenever they talk, so a reply is never cut short (#9).
- Add: `features.reviewAtEnd` (default off). "You're all caught up" lists the snaps the session witnessed, each a link
  to its own page to react or comment, and stays open until Close instead of closing itself after two seconds. A link
  takes the session's history entry off first, so Back from the snap's page lands on the page underneath (#9).

## 0.9.6 (2026-12-05)

- Fix: a screenshot added to a front/back snap looked right only when it was a phone screenshot. Its panel copied the
  camera photo's shape and the screenshot was cover-cropped into it, so a landscape desktop capture lost about two
  thirds of its width, and a square, an iPad capture, a panorama or a long scroll lost its edges. The screenshot panel
  now takes the screenshot's own shape and the screenshot is drawn whole (`panelLayout(camera, screen)`,
  `containRect`); the two panels meet along whichever seam shows both biggest in a phone's 2:3 viewing box, so a tall
  screenshot sits beside a portrait photo and a wide one stacks under it. The photo panel keeps the photo's shape, so
  the selfie corner is never cut. A square photo and square screenshot now stack rather than sit 2:1 side by side.
  The one-picture preview in the New snap sheet shows the whole snap (`PickedPreview fit="contain"`) instead of
  cropping it to a square.
- Change: with `features.carousels` on, the share buttons offer ONE library picker, "Share one or more photos or
  videos" (`Choose photos or videos`, `image/*,video/*`, multiple), in place of a Photo button and a Video button. Two
  pickers read as two kinds of post, and nobody could tell which one made a gallery. On a phone the picker and Voice
  note stack, each 48px tall (Voice note had been squashed to a sliver in the stack); from 640px they sit side by side.
  With carousels off the buttons are exactly as before.
- Add: `features.wide` (default off). From 640px the archive grid shows 4 tiles a row and from 1024px 5, so a desktop
  no longer draws three tiles each a third of the page. Off: 3 a row at every width, as before.
- Add: `memberKeyIds(host, member)` from `@supersuit/cowitness/server` lists the ids of a member's live keys, oldest
  first, with no session. A host widening a member's keys (the family template's `keys-widen`) passes each id to
  `grantDoors` instead of reading the `key:<id>` records, so a change to the record layout cannot make it find
  nothing and answer 0 (#8). `macs` reads its list through the same function.

## 0.9.5 (2026-12-04)

- Fix: a carousel's page dots could not be seen. The inactive dots were drawn in the hairline colour on the hairline
  card, so an 8-picture post showed one dot, and the "1 / N" count, laid over the picture's top right corner,
  half-covered the edge of a tall, letterboxed screenshot. The dots and the count now sit together under the picture:
  inactive dots in the ink at 60%, the active one in the accent and twice as wide, smaller dots past 6 pictures. Each
  dot is a button ("Show picture 3 of 8", `aria-current` on the one showing) with a 24px tap target, and a tap goes
  to that picture.

## 0.9.4 (2026-12-04)

- Fix: sharing a carousel to a linked app ("Share to ...", and "Also share to") sent only its first picture. The share
  now uploads every extra on its own ticket, in order, and files ONE moment carrying them in `more`. The receiving
  door (`links/door`) reads `more`; an app with carousels off refuses the whole moment 400, so it never lands as its
  first picture alone and is not marked shared.

## 0.9.3 (2026-12-04)

- `completeCarousel(m, snapId, items, at = 0)` and the agent door's `at`: where the snap's own picture sits in the
  completed carousel, so a repaired carousel keeps the order its pictures were picked in. A place other than first
  moves photos only; outside 0 to the number of extras is refused 400 before anything is filed.

## 0.9.2 (2026-12-04)

- Fix: the Mac's agent door (`agent.file`) dropped a carousel's `more`, so a several-picture post from a Mac was filed
  as its first picture alone, with no error. It now reads `more` as the member's photo and video doors do: with
  `features.carousels` on the extras are filed with the main picture as one snap; off, a `more` is refused 400.
- New store method `completeCarousel(m, snapId, items)`. Posting the same main picture again through the agent door
  with `more` joins the extras to that member's snap filed without them (nothing else about it changes, nothing is
  announced again). Refused 404 for another member's snap, 409 for a snap that already has extras.

## 0.9.1 (2026-12-04)

(0.9.0 was tagged but never published: its composer changed the options-off screens, which the 0.1.3 golden refuses.
0.9.1 is the same change behind a new option.)

- New option `features.carousels` (default off). Off: one picture a snap, exactly as before, and a `more` on the photo or
  video door is refused 400 `this app takes one picture a snap`. On: everything below.

## 0.9.0 (2026-12-04, not published)

- Carousels for every member. The New snap sheet's Photo and Video pickers select several at once (`multiple`), up to
  ten photos and videos mixed (`SNAP_ITEMS_MAX`). Picked items show as a strip: remove one, move one earlier, or Add more
  (one picker for photos and videos). They go as ONE snap: the first leads and the rest draw as the carousel. One item
  is sent exactly as before, with the large preview.
- The member's `photo` and `video` doors take `more`: up to nine `{ kind, photoId, clientTakenAt? | meta }` items after
  the main one, each checked as a Pluma post's item is (and each clip's meta as the video door checks it). The store's
  `finalizeSnapPhoto` / `finalizeSnapVideo` file them first and the main picture last, carrying them in `more`.
- New client export `postSnapItems(files, caption, opts)`; a retry with `sent` files the same ids again.
- New exports `SNAP_ITEMS_MAX` and `parseMoreItems` from the package root.
- An app without `media.fileMore` now files extras through its own `filePhoto` / `fileVideo`, into
  `<collection>-more/<id>` (a receipt naming the snap), for member carousels and Pluma posts alike. An app whose
  `media.urls` returns no `more` has each extra signed through `media.urls`.
- **Breaking:** an app whose pipeline ignores `into.ref` (files into a record of its own choosing) must supply
  `media.fileMore`, or each extra would be filed as a snap of its own. A Pluma post with several items is no longer
  refused 400 "this app files one picture a post" by an app without `fileMore`.

## 0.8.0 (2026-12-04)

- Member keys. A pluma key (`cwp1_...`) now carries a list of doors, so a member connects one computer once and uses it
  for several of the app's doors. New option `features.memberKeys` (default off) and `host.keys` (`collection`, `doors`,
  `pairUrl()`, `pairText`). New session routes `handlers.keys.pair` (GET), `handlers.keys.connect` (POST) and
  `handlers.keys.macs` (GET, DELETE): the connect yes grants `keys.doors`, plus `'pluma'` first when Pluma posts are on
  and the member may post. Posting stays its own switch.
- New exports from `@supersuit/cowitness/server`: `memberFromKey(host, req, door)` (null with no key, 401 for a key that
  does not act, 403 `this key does not open that door`), `grantDoors(host, m, keyId, doors)`, `connectedMembers(host)`,
  `doorsFor(host, m)`, and the types `ConnectedMac`, `ConnectedMember`, `PairRecord`, `PlumaKeyRecord`.
- Pair start and claim (and `agent/pluma/macs`) answer when `plumaPosts` or `memberKeys` is on. With member keys on,
  start answers the connect link and `words: keys.pairText`.
- A key paired before 0.8.0 has no doors and reads as `['pluma']`. The Pluma settings yes with `pair` grants `['pluma']`.
- **Breaking:** the key check no longer refuses a member outside `pluma.members` up front; `memberFromKey` refuses them
  (401) only when the `pluma` door is asked. The Pluma post door and ticket answer exactly as before for such a key.
  A live key may list and revoke itself at `agent/pluma/macs` whatever its member's Pluma posts permission.
- **Breaking:** `ConnectedMac` (the `macs` answers) gains `doors`.
- **Breaking:** with `memberKeys` on, `host.keys` is required; `assertHostFits` throws at startup without it, and,
  with `plumaPosts` on too, when `keys.collection` is not `pluma.collection` (keys paired before would stop working).
- `memberFromKey` with door `pluma` is 401 whenever Pluma posts are off. With neither option set up, `memberFromKey` is
  null and `grantDoors` and `connectedMembers` are 404 `not found`.

## 0.7.0 (2026-12-03)

- Pluma posts get member switches. `host.pluma.switches` (`kinds`, `words`, `postingDefault`, optional `collections` for
  switches an app already stores) and `host.pluma.collection` hold each member's own yes to posting and one switch for
  each kind. `readSwitches`, `changePlumaSettings` and `defaultPlumaCheck` are exported from `@supersuit/cowitness/server`.
  Before any post, the door runs `defaultPlumaCheck`: posting off is 409 `not-on`, an unlisted kind is 422, a kind
  switched off is 409 `kind-off`.
- Mac pairing, in the shape of the OAuth device grant. A Mac gets a pluma key (`cwp1_...`) that files Pluma posts as one
  member and does nothing else. New agent routes: `pluma/pair/start`, `pluma/pair/claim`, `pluma/macs` (GET, DELETE).
  A start is limited to five a minute across the app (429).
- New session routes: `handlers.pluma.settings` (GET, POST), `handlers.pluma.pair` (GET), `handlers.pluma.macs` (GET, DELETE).
- A paired Mac gets photo and video tickets on its pluma key from `host.agent`, as its member. A voice ticket is 401. A
  ticket is 409 `not-on` while the member's posting is off.
- New screen: `PlumaSettings({ api, pairApi, macsApi, initial, pair?, kindLabels? })` from `@supersuit/cowitness/client`.
- `host.pluma.member` and `host.pluma.check` are now optional (an app may rely on pluma keys alone).
- **Breaking:** with `plumaPosts` on, `host.pluma.switches`, `host.pluma.collection` and `host.pluma.pairUrl()` are
  required; `assertHostFits` throws at startup without them.
- **Breaking:** `host.pluma.settings`, `saveSettings` and `proofOfWork` are removed. The do-not-contact check always runs:
  `PLUMA_DNC_HASHES` must be set, or every post is 503.
- **Breaking:** `defaultPlumaCheck` (switches and kinds) runs before the app's own `check`, so an app's `check` should hold
  extra policy only.
- **Breaking:** an app with `proof: 'picture'` needs `host.agent` (`photoTicket`, `videoTicket`) or no post can be filed.

## 0.6.2 (2026-12-03)

(0.6.1 was tagged but never published: its test file failed the private-words check. 0.6.2 is the same change.)

- A Pluma post's picture no longer says "Snap from <Name>": the poster is the member's Pluma, not the member. Its alt
  text (and the label on a carousel or video) is the post's caption, on one line and cut at a word to 120 characters
  (`ALT_MAX`), or "Picture from <Name>'s Pluma" when it has no caption. On the detail page, in the witness session and
  on an archive tile with no caption. A person's own snap keeps its alt text.

## 0.6.0 (2026-12-03)

- A Pluma post's caption may run to 1,000 characters (`PLUMA_CAPTION_MAX`), through the pluma door and the store's
  pluma filing. A person's snap stays at 500 (`SNAP_CAPTION_MAX`). `validateCaption` takes the limit as a second argument.
- The pluma door owns the proof-of-work checks that were `@supersuit/plumabook`'s (PlumaBook is retired). After the
  app's `check` passes a post, the door runs its own: the do-not-contact list over every word it would store, then
  the proof rule (every record name, commit hash or issue number in the words sits inside a link to one of the post's
  pinned proofs; superscript marks are refused). The rules are exported from a new plain-Node entry,
  `@supersuit/cowitness/pluma` (`plumaPostRefusal`, `plumaReplyRefusal`, `proofProblems`, `bareHashProblems`,
  `isPinned`, `proofContext`, `normalizeName`, `dncHash`, `dncSet`, `dncProblems`, `wordsRefusal`, `DNC_UNSET`), so a
  Mac that posts runs the same rule before it uploads anything.
- The hash list is read from `PLUMA_DNC_HASHES`, or `PLUMABOOK_DNC_HASHES` (the name from before, so an app that set it
  needs no new setting), in `host.pluma.env` or process.env.
- **Breaking:** with `plumaPosts` on, a post is refused 503 while the do-not-contact list is not set, and 422 when the
  proof rule fails. `host.pluma.proofOfWork: false` turns the door's own check off, for an app whose Pluma posts claim no work.

## 0.5.0 (2026-12-03)

- Caption links. A snap's caption can carry linked words (`captionLinks`). A shape rule checks each link, and the
  detail page and the witness session draw the linked words so they open their page.
- Carousels on one snap. A snap can hold more pictures and clips (`more`, filed with `media.fileMore`). `MediaCarousel`
  draws them, and the first item still leads.
- The pluma door takes several items (`items`, up to ten) and `captionLinks`, and files the extras first.
- A new check door answers before any upload, so a refused filing never leaves media behind.
- `PlumaSlotProps.place` says where the slot draws: `'over'` or `'under'`.
- A clip plays once on tap. A clip with no poster draws a dark tile. The play glyph takes the theme's `pluma` colour.
- **Breaking:** `PlumaCheckInput` gains `captionLinks`. An app's `check` that builds its own input type may need a change.
- **Breaking:** `SnapView` is now `Omit<Snap,'more'> & MediaUrls`. A view's `more` holds signed URLs, so code that
  passes a `SnapView` where a `Snap` is expected may need a change.
- **Breaking:** the slot is now called twice, with `place: 'over'` (inside the media box, top-left) and
  `place: 'under'` (under the caption). An app slot that ignores `place` draws twice.
- **Breaking:** the pluma door checks each video item's meta (whole-number dims, local taken time), as the single
  video door did.

## 0.4.1 (2026-12-03)

- A new `plumaPosts` option, off by default. With it on, a member's Pluma files a moment through the pluma door
  (`handlers.agent.pluma.file`), mounted under the agent route, with the app's own key check (`host.pluma.member`).
  The server sets `origin: 'pluma'`; a request never can. `extra` holds the app's own data, stored as sent, with a
  `key` the door uses to answer a repeat as `{ same: true }`.
- `host.pluma.check` runs before any media is filed, and its refusal is the door's answer.
- A pluma moment never counts toward a streak, never waits in the witness queue or its count, announces nothing when
  filed or opened, and is never shared to a linked app (403).
- `host.pluma.viewers` names who sees pluma moments; absent, everyone who sees the app does.
- On screen: a navy ring and feather on a pluma tile, "<member>'s pluma" under it, a note under the streak strip, and
  a `renderPluma` slot on the moment's page. New theme tokens `pluma` and `onPluma`.

## 0.4.0 (2026-12-03)

- The look now travels by React context. `CowitnessProvider` hands its `theme`
  down to the parts in its tree and no longer writes module variables while it renders. Before,
  on a Next.js server (one process for every request) the first page to render the provider left
  its look set for every later request, so a page drawing Cowitness parts without a provider drew
  that app's look on the server and the defaults in a fresh browser: a hydration mismatch, and on
  a server holding several apps, one app's look in another (found 2026-12-03 on an inspo board).
- **Breaking:** a part drawn outside any provider now always draws `DEFAULT_THEME`. An app that
  relied on the old leak, drawing a part outside its provider and getting its own look only
  because another screen had rendered first, wraps that part in the provider or passes colours.
- A provider's `theme` is laid over `DEFAULT_THEME`, never over another provider's look.
- New: `useCowitnessTheme()` returns the look in force where a component renders.
- `setTheme()` is deprecated and kept for existing callers: in a browser it sets the look parts
  draw outside a provider; on a server it is ignored, with a warning, because a server's module
  is shared by every request. Use the provider's `theme`.
- `SnapCamera` edges the selfie in the `bg` of the look it renders under.

## 0.3.14 (2026-12-02)

- A new `receipts` option (#6). The snap page tells the person who shared it who witnessed it, each
  with when, and shows everyone every reaction with who gave it, voice reactions included. In the
  each-other kind it keeps each person's first seen in `witnessedBy` too, so three or more people
  are each named. Off by default; with it off the page is as it was.
- Who witnessed a snap now reaches its sharer only. Every snap the server sends a phone carries the
  sharer's full `witnessedBy`, and anyone else's phone only their own seen.
- Notice settings (#6): a new host part, `notices`, keeps each person's switch for each kind of
  notice (a new snap, someone witnessed my snap, a reaction, a comment, being tagged). Every kind
  starts on but "someone witnessed my snap"; an app can set its own defaults. New: `handlers.notices`,
  `createNoticeSettings(host).hears(kind, people)` and `store.hears`, `noticeKindOf`, and the
  `NoticeSettings` screen with Sign out.
- The picture on a notice (#5): `store.noticeImage(snap)` signs a photo's thumbnail or a video's
  poster for a push to show; `noticeImagePath(snap)` is the stored path.

## 0.3.13 (2026-12-01)

- Linked apps, a new `links` option: a person links their account in one app built on Cowitness
  with their account in another, and shares a moment of their own into it under their own name.
  The share sheet offers "Also share to <app>" (unticked every time it opens), and `SnapDetail`
  offers "Share to <app>" on the person's own moment, then shows "Also in <app>". The receiving app
  issues each person a key that can file only their moments (kept hashed), at a new door that
  files once per source moment; the sharing app keeps the key on its server. New: the `links`
  host part, `handlers.links` and `handlers.share`, the `LinkAccounts` screen, `useLinkedApps`,
  and `sharedTo` on a snap. Off by default; with it off nothing changes. See the README,
  "Linked apps".

## 0.3.12 (2026-11-30)

- A new home option, `home: 'open-or-recent'`: the home keeps everything unwitnessed and
  everything shared in the last 48 hours, witnessed or not, and the shelf holds only what is both
  witnessed and older. Wanted by a family app (2026-11-30): a photo from yesterday should not drop
  under Witnessed the moment someone looks at it. The default is unchanged.

- A host can switch streaks off with `streak: false` (#4). The home draws no streak strip and
  `listCowitness` sends no streak rows, so nothing is computed or shipped for one. The default is
  unchanged. Wanted by a family app, where a streak that breaks on a hard day becomes guilt and
  hiding it with CSS still computed and sent it.

## 0.3.11 (2026-11-11)

- Opening someone else's snap on its own page counts as seeing it. Only a witness session recorded
  a seen, so a snap opened from a notification, the home, the shelf or a link stayed unseen and the
  person who shared it was told nothing. `SnapDetail` now sends one silent witness patch on open when
  `witnessesOnOpen(snap, me)` says this is a first sighting: never for one's own snap, a hidden one,
  or one already seen; where `witnessedBy` is present only the viewer's own entry is read.

## 0.3.10 (2026-11-02)

- `StreakStrip` draws a pill for every person, then Together, when more than two share. It drew exactly
  one other, so a third member (a continent of three) had a streak nobody could see. The line under it
  names everyone who has not shared yet today, or says everyone else did. Two people read as before.

## 0.3.9 (2026-10-28)

- Any single emoji is a reaction, not only the six quick picks. `isSingleEmoji(value)`, exported
  from the root entry, accepts exactly one emoji (flags, keycaps, skin tones and joined sequences
  included) and refuses words or two emoji; the snap rules now validate reactions with it.
- `EmojiReactions` shows any emoji already used on an item after the six, so everyone can see and
  tap it, and a new opt-in `anyEmoji` prop adds a + that opens the phone's own emoji keyboard and
  sends the one emoji typed. It is opt-in because a host whose server still checks the six would
  refuse the pick. `WitnessSession` turns it on.
- `EmojiFreePick`, the free pick on its own, is exported from the client entry for hosts that draw
  their own reaction row.

## 0.3.8 (2026-10-20)

- A pinch on the back camera in `SnapCamera` no longer freezes the page. The camera is asked for one
  zoom at a time, the newest waiting, instead of once per touchmove; and the camera view refuses the
  page its own pinch from the first finger (`touch-action: none` plus a native listener on
  `touchmove`, `gesturestart` and `gesturechange`), so Safari never zooms the page under the camera.

## 0.3.7 (2026-10-20)

- 0.3.6 was tagged and never published: a test read the real clock and its dates had aged out of
  the keep window. The test now runs on a fixed date; the package is unchanged.

- The back camera in `SnapCamera` zooms: pinch the preview, or tap the step buttons under it
  (1×, 2×, 3×, plus 0.5× and 5× where the lens reaches them). A phone that reports a zoom
  capability zooms the camera itself; any other is zoomed digitally, up to 3×, and the shot is
  cropped to exactly the middle that was framed. Labels count from the view the camera opened
  at, so 1× is always what was first shown. The selfie is never zoomed, and Retake starts at 1×.

## 0.3.5 (2026-10-18)

- A video in a witness session carries the phone's own controls, so it can be paused and seeked
  while catching up, as it already could on a snap's own page. It used to play once with no way
  back. A scrub is a sideways drag, so it never reads as the swipe up that means Next.

## 0.3.4 (2026-10-17)

- A video with no poster frame draws its stand-in tile when the app's ink is a CSS variable (a theme
  that follows the phone's light and dark). It appended hex alpha digits to the ink, which made
  `var(--ink)e6`, not a colour, so the tile had no background. A hex ink draws exactly what it did.

## 0.3.3 (2026-10-13)

- **`@supersuit/cowitness/camera`: the two-shot capture layer on its own.** `SnapCamera`,
  `openStream` and `askForMotion`, from an entry that reaches nothing but React, so an app that
  is not a Next.js app (or mounts none of Cowitness's screens) can take the same photo: the
  selfie first, then the back camera, an optional screenshot, one composed jpeg handed to
  `onCapture`. `/client` is unchanged.

## 0.3.2 (2026-10-12)

- `VoiceNote` accepts `maxSec` so a custom conversation can stop a spoken reaction at the same three-minute limit the server accepts. Voice snaps retain their default twenty-minute limit.

## 0.3.1 (2026-10-12)

- Witness with emojis and typing first. Add voice optionally; after that tap, speech is recorded hands-free and transcribed through the host adapter. Each snap keeps its own emoji selection and retries remain quiet.
- Shared discussion input, send button, emoji palette, draft helpers, retry-id rules and reaction toggle rules can be reused by a host's other tiles, including transcript passages.
- Compact custom audio playback keeps transcripts foremost, supports keyboard seeking and labeled play/pause, and reports playback failures. Voice-note words refresh automatically while transcription is pending.
- An author can discard a wordless recorded reply after transcription finishes. The conversation hides it while retaining its record and audio; other people's replies, words, images and active transcriptions are protected.
- The optional transcription settled hook lets hosts index words after they are saved. Member-scoped held reaction retries and signed-in identity checks prevent replaying a recorded reply under another person after an account change.

## 0.3.0 (2026-10-12)

- **`host.agent` and `handlers.agent`: the Mac posts a snap as one member (ticket, file, read back).**
  An app that adds an `agent` block to its host (`member`, `photoTicket`, `videoTicket`) mounts
  three routes. The agent key acts as exactly one member and never reads the session; a snap is
  filed and announced as that member's own share, through the app's own upload pipeline, and can
  be read back for its witness state. Without the block every agent route answers 401. An app that
  adds nothing changes in nothing.

## 0.2.4 (2026-10-12)

- **The streak takes a time zone, and the counting is no longer Cowitness's own copy of it.**
  `CowitnessHome` and `StreakStrip` take `timeZone`: one named zone for everyone
  (`'America/Chicago'`) or the zone each member keeps
  (`{ ana: 'America/Chicago', ben: 'America/New_York' }`). A day then counts in every zone in play
  rather than only its owner's, so a member's days are the union of those day keys and a together
  day is the intersection of the members' unions. Left out, the strip counts the phone's own
  calendar day exactly as it did in 0.2.3, so no app that passes nothing changes.

  What this fixes: a phone an hour east of the zone the streak is kept in filed a late-evening
  snap on the NEXT day, which opened a gap on every day its owner shared only late and showed that
  owner's streak and the together streak as broken when neither was. Two people in Central and
  Eastern, both sharing every day for fifteen days, read as 15 / 1 / 0 on the eastern phone and
  15 / 15 / 15 in the zone they keep.

- `src/streak.ts` and `src/zoned.ts` are now re-exports of
  [`@supersuit/streak-steward`](https://www.npmjs.com/package/@supersuit/streak-steward) (a new
  dependency), not implementations. They were a copy of the same code, which is why this one bug
  existed in two places and was fixed in only one. Every name they exported is still exported, with
  the same behaviour, plus `zonedStreakOf`, `zonedStreaksOf`, `zonesOf`, `localDayKey`,
  `msUntilMidnight` and the types `StreakRow` and `StreakZones`.

## 0.2.3 (2026-10-09)

- The language picker, the tag picker and the reminder times field were set at 14px, so iOS Safari zoomed the page when one was focused. They are now 16px (`text-base`) with the same height and padding. A test reads every input, textarea and select in the screens and fails if one is under 16px.

## 0.2.2 (2026-10-05)

- New option `home: 'today'`, off by default. The Cowitness home shows the last 24 hours (a rolling window, witnessed or not), and the shelf behind the link, now named "Earlier", holds everything older. Nothing is deleted and the streak still counts every snap, so the home feels new each day and the record stays whole. With the option off, every answer and screen is what 0.2.1 produced. New rules `todayOf` and `earlierOf`.

## 0.2.1 (2026-10-02)

- The camera screen now says why the camera did not open instead of a bare "No camera." and the reason was previously thrown away. Blocked permission, another app (such as a video call) holding the camera, no camera at all, and anything else each get their own plain-language title and fix, and an unrecognized failure shows the error's name in small text so a screenshot says what happened. A "Try again" button re-opens the camera; "Choose a photo instead" stays. A browser with no camera API at all now rejects as a missing camera. The other catches in the camera screen (taking the shot, reading a screenshot, saving) never led to this screen and are unchanged.

## 0.2.0 (2026-10-01)

Options, all off by default. With none turned on, for every request 0.1.3's own client sends, every answer, stored record, call into the host and screen is what 0.1.3 produced (a golden recorded from 0.1.3 proves it). One request 0.1.3's client never sent is now refused: with the options off, a filing body carrying a `justUs` other than `false` or `null`, or non-null `tags` answers 400 instead of being filed with the field ignored, because ignoring it would show a private snap to everyone.

- The audience kind: the app says who shares and who witnesses (`people()`); each witness has their own seen (`witnessedBy`), their own queue and shelves; the first seen stays the snap's receipt.
- "Just us": a snap visible only to the people who share. It fails closed: a snap filed "just us" stays private whatever the options say later, and with no circle to say who shares it is its author's alone, across covers, counts, lists, signed links and announcements. Its author always sees it; someone who does not share cannot file one (400). Every announcement hands the app the snap with its flag, and the app must check each recipient with the new `mayHear` before telling them.
- Tags from a list the app supplies (`tags.list`, at most `tags.max` per snap, default one), set when sharing or later; `announce.tagged` tells the app, at filing and when they change.
- Voice notes as snaps: recorded into the phone's vault, sent under its own id so a retry files the same snap, transcribed afterwards like a spoken reaction, played from a signed link. The upload is stamped with who it was issued to (`x-goog-meta-cowitness-by`, in the ticket's `requiredHeaders`), and filing refuses bytes stamped for anyone else. Its words can be asked for again by its author at any time except during a live run, and by anyone else who can see it only when the run failed or stalled.
- Capture reminders: each person's own times, one person per reminder, snooze a day, claimed once before the app's `prompts.nudge` is called; `store.sendDuePrompts` runs from the app's own timer.
- The household streak: one count in one time zone from a start date, with one free skip a week when the app allows it. A person who only witnesses is shown no streak.
- The double camera can be turned off.
- `announce.spoken` tells the app when a spoken reaction is filed. It is opt-in by supplying the callback, not by an option: an app without it hears nothing new.
- `askPeopleOnce(host)` makes a request's store ask the app who its people are once. Make it per request, never at module scope.
- Handlers to mount: an app upgrading from 0.1.3 adds four groups to its routes, `voiceUploadUrl`, `voice`, `voiceTranscribe` and `prompts` (the README's table gives each file). They answer 404 while their option is off. The bucket's CORS must also allow the `x-goog-meta-cowitness-by` request header for voice uploads.
- Types: `media.urls` now returns `MediaSnap`.
- Screens: `CowitnessHome` takes `can`, `tagChoices` and `languages`; `SnapDetail` and `SnapsArchive` take `tagLabels`; `AddSnap` takes `shares`; new `VoiceNote`, `VoiceMedia` and `CaptureReminders`; `sendHeldVoiceSnaps` reports a note the server refused for good through `onDropped`.

Why a minor: `Snap.kind` now includes `'voice'` and `Snap`, `SnapRow` and `SnapPatch` gained members. Nothing behaves differently with the options off, but an app that branches on `kind` or assigns a `Snap` to its own photo type may need a line changed, so a template takes this through `living/bump.mjs --allow-major` and its own check, never silently.

## 0.1.3 (2026-10-01)

- A host's `commentImages.attach` that throws after a comment was saved no longer answers 500 (which
  made the phone send the comment again). The failure goes to `host.log('commentImages.attach
  failed', err)`, or is dropped, and the message is still announced.

## 0.1.2 (2026-10-01)

- The phone's resend no longer depends on one app's refusal wording. On a retried Send, any 400,
  403 or 409 refusal makes it ask whether the snap was already filed (found: sent; gone: start over
  from a fresh ticket), whatever the host's pipeline calls it.
- A host `announce` that throws, or returns a promise that rejects, after its snap or comment was
  saved no longer turns the answer into a 500 (which made the phone send it twice). The failure
  goes to the new optional `host.log(message, err)`, or is dropped.
- A refusal answers with its own status only when that is 400-499 (403 when it has none). A refusal
  carrying any other status is logged and answers an opaque 500, instead of a success or a crash.
- Documented the host's duties: `media.filePhoto`/`fileVideo` must check the upload was issued to
  the member, claim it exactly once and refuse when the record exists; and a pipeline with
  refusals of its own must pass them as `isRefusal`, which the phone's resend relies on.
- README: points at the exported `CowitnessHost` type rather than an unshipped source file, and
  documents `ThreadSlotProps`. The publish workflow now runs the comment-date check.

## 0.1.1 (2026-10-01)

- First release through GitHub Actions with npm trusted publishing and provenance. No change to the package's behaviour.

## 0.1.0 (2026-10-01)

- First version: Cowitness moved out of the app it was built in, unchanged in behaviour.
