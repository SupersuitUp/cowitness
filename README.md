# @supersuit/cowitness

Cowitness: you share a photo, a video or a voice note from your day, and the people you share with witness it.
They go through what is waiting one item at a time, full screen, and can say something back,
typed or spoken. You can see when they have seen it. A streak counts the days in a row you shared.

The package knows how the feature works: the record of a snap, every rule (who sees what, what is
waiting for whom and in what order, hiding, streaks, how long a spoken reaction may be), reading
and writing snaps, every screen, spoken reactions held on the phone until the server has them,
and the request handlers. The app says who the people are, where things are kept, how a file is
uploaded, what each moment becomes for the people told, and how it looks.

## Install

```bash
npm install @supersuit/cowitness
```

Peers: `react` and `react-dom` 19, `next` 16, `@supersuit/components` 0.9 (the buttons, cards, faces, prints and rows
the screens are drawn with), and `firebase-admin` 13 for the server entry. With Tailwind 4, add to the stylesheet that
imports Tailwind:

```css
@source "../node_modules/@supersuit/cowitness/dist";
```

The screens import the component library's styles they need themselves (button, card, face, prints, row, voice field),
so an app imports none of them for Co-witness.

## Three entry points

- `@supersuit/cowitness`: the types and every rule, pure (`snapRow`, `streaksOf`, `cowitnessTile`, ...).
  The streak counting itself is [`@supersuit/streak-steward`](https://www.npmjs.com/package/@supersuit/streak-steward),
  re-exported from here (`streakOf`, `streaksOf`, `zonedStreakOf`, `zonedStreaksOf`, `captureStreak`,
  `householdStreakOf`, and the day arithmetic `zoned`, `addDays`, `weekStart`, ...), so a day is counted
  the same way here as in every other screen an app gives its people.
- `@supersuit/cowitness/server`: `createCowitnessStore(host)` and `createCowitnessHandlers(host)`. Server only.
- `@supersuit/cowitness/camera`: `SnapCamera`, `openStream`, `askForMotion`. The two-shot capture
  layer alone (selfie, then the back camera, an optional screenshot, one composed jpeg to
  `onCapture`), from an entry that reaches nothing but React, for an app that is not a Next.js
  app. The opening tap calls `askForMotion()` and `openStream('user')` and passes the promise as
  `stream`. Its classes are Tailwind's, so point the app's Tailwind at this package's `dist/`.
  The back camera zooms by pinch or by the step buttons under the preview: on the camera itself
  where the phone reports a zoom capability, otherwise digitally (up to 3×, cropped at the shutter
  to exactly what was framed). The selfie is never zoomed.
- `@supersuit/cowitness/client`: `CowitnessProvider`, `CowitnessHome`, `SnapDetail`, `SnapsArchive`,
  `StreakStrip`, `AddSnap`, `WitnessSession`, and the recording pieces other screens may share.

  Also exported from `/client`, for an app that wires its own screens:
  - `clientFeatures()`: the options the provider was configured with, every option off when none.
  - `voiceSnapKey(snapId)`: the phone-vault key a held voice snap is kept under (`voice-snap:<id>`).
  - `keepMeta(store, id, meta)`: keeps what was typed for a held recording (a caption, its switches) beside it, so a resend files it as meant.
  - `keepNoteId(store, id, noteId)`: re-keys a held recording after a send under a fresh id, so a later resend files the snap the server may already have started.
  - `sendHeld(store, send?)`: sends the held spoken reactions the server never confirmed, and returns how many it sent.
  - `reactionKey(snapId)`: the phone-vault key a held spoken reaction is kept under (`snap:<id>`).

## The host (server)

The `CowitnessHost<M>` type, exported from `@supersuit/cowitness/server`, documents every member in
its JSDoc. In short:

- `member(req)` says who is asking, or `null`. **The host enforces membership**: the package asks
  who the caller is and acts for that member, but it never decides who may use the feature at all.
  Anyone `member` returns can read and write snaps, so `member` is where a signed-out visitor, or
  a signed-in stranger, is turned away.
- `db()` and `collection`: the Firestore list snaps are kept in.
- `storage.bucket()` and `storage.prefix`: spoken reactions are stored at
  `<prefix>snaps-audio/<snap>/<id>.<ext>`.
- `media.urls`, `media.signedUrl`, and the app's own upload pipeline as `media.filePhoto` and
  `media.fileVideo`.
- `announce.shared / witnessed / message / heart`: what each moment becomes for the people told.
  The package never sends a push itself. Two more are optional: `announce.spoken` (a spoken
  reaction was filed; its words arrive later) and `announce.tagged` (a snap's tags were set, when
  it was shared or later). Each is called only if the host supplies it: `spoken` is how an app opts
  in to hearing about spoken reactions, and `tagged` is only ever called when tags are on.
- Optional `commentImages` for pictures sent in messages, and optional `transcription` (without it,
  spoken reactions stay playable with no words).
- Optional `isRefusal(err)`. A refusal is an error whose words reach the phone. The package's own
  rule errors are always refusals; `isRefusal` **adds** to them and never replaces them, so an
  app lists only its own. An error that is not a refusal never has its words sent to the phone,
  whatever status it carries. A refusal answers with its `status` when that is 400-499, and 403
  when it has none; any other status is treated as an internal error (logged, opaque 500).
- `media.urls` is never given a voice snap. A voice snap has no picture, so its one URL, the
  recording's, comes from `media.signedUrl`, behind the same visibility check.
- The options' parts, each needed only when its option is on: `features`, `people()`, `tags` and
  `prompts` (see [Options](#options)).
- Optional `log(message, err)`: where failures the person must not see are reported, such as an
  `announce` call or a `commentImages.attach` that throws after its snap or comment was saved. That
  failure never changes the route's answer; without `log` it is dropped.

### What the host is responsible for

The package hands these security decisions to the host, and cannot check them for you.

- **`member` turns away anyone who is not a member.** See above.
- **`media.filePhoto` and `media.fileVideo` guard the upload.** The `photoId` a phone sends comes
  straight from the request body and becomes the snap's id, so the pipeline must:
  - check that the upload was issued to the member `m` it is filing for;
  - claim it exactly once;
  - refuse when `into.ref` already exists.

  Without those checks a member could file over another member's snap, or take another member's
  upload.
- **A snap of several pictures (a carousel) files its extras through the same pipeline.** With
  `features.carousels` on, a member may pick up to ten photos and videos for one snap (`SNAP_ITEMS_MAX`); the phone sends the first as
  the snap and the rest as `more`. The extras are filed first, and the main picture last carries them,
  so the snap exists once or not at all. With `media.fileMore` the app files the extras itself; without
  it, the package calls `media.filePhoto` / `media.fileVideo` for each extra with `into.ref` in a side
  collection, `<collection>-more/<id>`, which holds a receipt naming the snap. **That needs a pipeline
  that writes into the `into.ref` it is handed.** A pipeline that pins its own record must supply
  `fileMore`, or each extra would become a snap of its own. The extras are signed by `media.urls`: when
  it returns no `more`, the package calls it once for each extra.
- **Your pipeline's refusals must reach the phone, so pass them as `isRefusal`.** If
  `media.filePhoto`, `media.fileVideo` or `transcription.transcribe` throw refusals of your own
  (an expired or already-claimed upload, a transcriber's readable reason), list them in
  `isRefusal`. The phone's resend depends on it. A Send whose first answer was lost files the same
  id again, and a 400, 403 or 409 from your pipeline is what makes the phone ask whether the snap
  was already filed. If `isRefusal` leaves them out, that refusal becomes an opaque 500 and the
  retry fails. The person then sends again, and a second snap is filed. The wording is yours; the
  phone reads only the status.
- **An announcement MUST be filtered with `mayHear`.** Every announcement hands the host the snap,
  and a "just us" snap carries `justUs: true`. Before telling anyone, check each recipient:

  ```ts
  import { circleOf, mayHear } from '@supersuit/cowitness'

  const circle = witnessing === 'audience' || justUs ? circleOf(witnessing, await people()) : undefined
  const told = everyone.filter((p) => p !== actor && mayHear(snap, p, circle))
  ```

  Pass a circle exactly when the package builds one: when the audience kind or "just us" is on,
  made from `people()` as it reads now. With neither on, pass none, and never keep a circle from
  before an option was turned off. A snap filed "just us" stays "just us" after the option goes off,
  and with no circle it may be told to its author only. "Tell everyone but the actor" puts a private
  moment on the lock screen of a person every route refuses to show it to.
- **Let the bucket's CORS accept the voice stamp header.** The phone PUTs a voice note straight to
  the bucket with `x-goog-meta-cowitness-by`, and a browser preflights any header that is not
  simple. The bucket answers the preflight only for request headers its CORS `responseHeader` names,
  so a file that lists just `Content-Type` and the other `x-goog-*` headers makes every voice PUT
  fail on every phone, while reactions keep working. Apply this (`gcloud storage buckets update
  gs://<bucket> --cors-file=cors.json`), with your own origins:

  ```json
  [
    {
      "origin": ["https://your-app.example"],
      "method": ["PUT"],
      "responseHeader": [
        "Content-Type",
        "x-goog-content-length-range",
        "x-goog-if-generation-match",
        "x-goog-meta-cowitness-by"
      ],
      "maxAgeSeconds": 3600
    }
  ]
  ```

  Check it against the real bucket before relying on voice: record a note on a phone and confirm the
  PUT succeeds.
- **Apply a lifecycle rule to abandoned voice uploads.** A voice note goes straight to storage on a
  signed PUT, at `<prefix>snaps-voice/<snap>.<ext>`, before it is filed, so a phone that uploads
  and never files leaves bytes nobody will play. Filed notes live at the same paths, and a storage
  age rule cannot tell the two apart, so the rule runs from the app's own timer: delete objects
  under `<prefix>snaps-voice/` older than a day whose id has no snap in the collection.

## Options

With no options the server is exactly what 0.1.3 was; every new field is optional and written
only by an app that turned its option on. This holds for every request 0.1.3's own client sends.
The screens kept the same promise until 0.10.0, which gave every one of them a new look on purpose.
Since then, with no options the screens are what 0.10.0 draws: an option that is off still never shows.
One request it did not send is now refused: with the options off, a filing body that carries
a `justUs` other than `false` or `null`, or any `tags` but `null`, answers 400 rather than being filed with the field ignored, because an app
that sends them believes the option is on, and ignoring the flag would show a private snap to
everyone.

Turn options on in `host.features` (`Partial<CowitnessFeatures>`), and pass the same value to the
screens as `config.features`. A misspelt option or a wrong value is refused when the app starts, and
so is an option turned on without the host part it needs.

| Option | What it does for a person | Host part it needs | Default | Record fields it writes |
|---|---|---|---|---|
| `witnessing: 'audience'` | Some people share and others only witness (a household and its relatives). Each witness has their own seen, their own queue and their own shelf; the first seen stays the snap's receipt for the person who shared it. | `people()`, each person's `role`: `'shares'`, `'witnesses'` or `'both'` | `'each-other'`: everyone shares and witnesses everyone else | `witnessedBy` (each witness's seen) |
| `justUs: true` | A snap can be marked "just us": seen only by the people who share. | `people()` | off | `justUs: true`, only when set |
| `tags: true` | A snap is tagged from the app's list, when it is shared or later. | `tags.list()`, and `tags.max` per snap (default 1) | off | `tags`, only a non-empty list |
| `voiceSnaps: true` | A voice note can be shared as a snap, played with its words under it. | `transcription` makes the words; without it a voice snap plays with none | off | `kind: 'voice'` and `voice` |
| `prompts: true` | Capture reminders at each person's own times, one person per reminder, "not today" for a day. | `prompts`: `collection`, `timeZone`, `people()`, `save()`, `nudge()` | off | none on a snap; one claim per reminder sent in `prompts.collection` |
| `streak: { kind: 'household', ... }` | One streak for everyone who shares, in one time zone, from a start date, with one free skip a week when `freeSkipsPerWeek` is 1. A person who only witnesses is shown no streak. | none | `{ kind: 'each-and-together' }` | none |
| `streak: { ..., graceDays: 0 }` | Turns off the grace period. By default one missed day is held open through the whole next day: sharing that day keeps the streak, the missed day is not counted, and two missed days in a row end it. | none | `1` on both kinds | none |
| `streak: false` | No streak anywhere: the home draws no streak strip and `listCowitness` sends no streak rows, for an app where a streak that breaks on a hard day would read as guilt. | none | `{ kind: 'each-and-together' }` | none |
| `carousels: true` | A member picks up to ten photos and videos for one snap; the sheet shows them as a strip to reorder or trim, and the snap draws them as a carousel. The Witness walk shows every one of them before the snap can be marked seen: a sideways swipe or a dot goes between them, and its button reads "Next picture" until each has been on screen. A list tile says how many the snap holds (`SnapRow.pictures`, only on a snap of several). The library is ONE button, "Share one or more photos or videos", in place of Photo and Video. One picture sends as it always did. | none (`media.fileMore` optional; a pipeline that ignores `into.ref` needs it) | off | `more`, only on a snap of several |
| `wide: true` | Nothing since 0.10.0: every app's screens use a wide window, with or without it. Still accepted, so a setting that has it does not fail. | none | off | none |
| `autoAdvance: true` | The witness session shows an Auto next switch. It starts off, and each person's choice is kept on their phone. On, a photo moves to the next snap after 8 quiet seconds (`AUTO_ADVANCE_SEC`), shown as "Next in Ns"; a video moves when it ends; a voice snap waits for Next. The countdown stops while the person types, talks, reacts or saves. | none | off | none |
| `reviewAtEnd: true` | The end of a witness session lists the snaps just witnessed, each one tap from its own page to react or comment, and stays open until Close. Off, "You're all caught up" closes itself after two seconds. | none | off | none |
| `doubleCamera: false` | The share sheet stops offering the double camera. | none | on | none |
| `home: 'today'` | The home holds the last 24 hours, witnessed or not, and the shelf (`listWitnessed`, the link reads "Earlier") holds everything older. Nothing is deleted; the streak still counts every snap. | none | `'open'`: the home holds what nobody has witnessed yet | none |
| `links: { self, apps }` | A person links their account here with their account in another app built on Cowitness, and shares a moment of their own into it, under their own name: a switch on the share sheet ("Also share to <app>", unticked every time) and a "Share to <app>" on each of their own moments. See [Linked apps](#linked-apps-also-share-to). | `links`: `collection`, `isMember()`, and to receive, `photoTicket()` and `videoTicket()` | `false` | `sharedTo` on a snap shared out, only when shared |
| `receipts: true` | The snap page tells the person who shared it who witnessed it, each with when. Who gave each reaction is on the reaction itself, for everyone, with this option on or off. Who witnessed a snap is sent to its sharer only: anyone else's phone gets their own seen and nothing more, whatever the options. | none | off | `witnessedBy` in the each-other kind too (each person's first seen) |
| `sharedDiscussion: true` | A moment's conversation is the shared discussion: the same replies, quotes, voice notes and reactions as every other discussion in the app, on the moment screen and in a witness session. See [One conversation under a moment](#one-conversation-under-a-moment). | `discussion`: `tile` and `of()`; on the screens, `config.discussion.apiBase` | off | none on a snap; the discussion's own record |
| `home: 'open-or-recent'` | The home holds everything not yet witnessed, whatever its age, and everything shared in the last 48 hours, witnessed or not. The shelf (`listWitnessed`, "Witnessed") holds only what is both witnessed and older. Nothing is deleted. | none | `'open'` | none |
| `plumaPosts: true` | Lets a member's Pluma file moments through the pluma door; see [Pluma posts](#pluma-posts). | `pluma`: `switches`, `collection` and `pairUrl()` (`member()` and `check()` are optional; `members` limits who may turn it on), and `viewers()` to say who sees them | off | `origin: 'pluma'` and `extra`, only on a pluma moment |

A record without the new fields reads exactly as before. A snap filed "just us" stays private
whatever the options say later: with no circle to say who shares, it is its author's alone.

### Notice settings and the picture on a notice

Each person can switch each kind of notice on or off for themselves: a new snap (`shared`), someone
witnessed my snap (`witnessed`), a reaction (`reaction`, a heart on a comment included), a comment
(`comment`, a spoken reaction included) and being tagged (`tagged`, offered only where tags are on).
Every kind starts on but `witnessed`, which starts off because the snap page says who saw it.

```ts
notices: { collection: 'notices', defaults: { reaction: false } },   // defaults: optional, this app's own
```

One record per person in `collection`, keyed by member. Mount `handlers.notices` (`GET`, `PATCH`) at
`<api>/notices/route.ts`, draw `NoticeSettings` on the person's Settings page, and **before telling
anyone, after `mayHear`, ask who wants it**:

```ts
import { mayHear, noticeKindOf } from '@supersuit/cowitness'
import { createNoticeSettings } from '@supersuit/cowitness/server'

const may = everyone.filter((p) => p !== actor && mayHear(snap, p, circle))
const told = await createNoticeSettings(host).hears(noticeKindOf('reacted'), may)
```

`noticeKindOf` names the switch each announcement answers to (`message` and `spoken` are `comment`;
`heart` and `reacted` are `reaction`). The store has the same as `store.hears(kind, people)`.

`NoticeSettings({ initial, labels?, onSignOut?, children? })`: `initial` is
`{ kinds: store.noticeKinds(), settings: await store.noticeSettings(me) }`; each tap saves at once and
is put back if the save fails, which is said on the row it happened to. The switches are the component
library's rows: the whole row is the switch, named by its words. `labels` words a kind the app's own way (`{ shared: 'A new moment' }`);
`children` holds the app's own extras (its notification permission); `onSignOut` draws Sign out.

A notice can show the snap it is about: `store.noticeImage(snap)` answers a signed URL for a photo's
thumbnail or a video's poster, or null for a voice note (`noticeImagePath(snap)` is the stored path).
Ask it only for a snap the recipient may hear about. Put it in the push as the notification's `image`
where the browser shows one; a phone that does not shows the notice without it.

### Running reminders

The package never sends a reminder on its own schedule. The app calls `store.sendDuePrompts(new Date())`
from its own authorized timer (a cron route that checks its own secret, for example). Every ten
minutes is enough: a slot stays due for an hour, and each one is claimed in `prompts.collection`
before it is sent, so overlapping or repeated runs never send it twice. The app decides in
`prompts.nudge(m, slotKey)` what a reminder becomes, usually a push.

## Pluma posts

`plumaPosts: true` (in `host.features`, off by default) lets a member's Pluma file a moment of its own
into the feature. The moment is filed through the pluma door, `handlers.agent.pluma.file.POST`, mounted under
the agent route. A pluma key (a Mac paired by its member, below) decides who may file, then the app's own key check
(`host.pluma.member`, optional), and
`host.pluma.check`, when set, runs before any media is filed; its refusal is the door's answer. The server sets
`origin: 'pluma'` itself, so a request never can. `extra` holds the app's own data, stored as sent, and
a `key` makes a repeat answer `{ same: true }` rather than filing twice.

**Switches and the default check.** `host.pluma.switches` holds each member's own switches: `kinds` (the kinds of post the
app takes; each starts on), `words` (`label`, `line` and `yes`: the yes a member gives, and the exact `label` it must send as
`consent`), and `postingDefault` (what an absent record means; `false` for a community, so a Pluma posts only after the
member's own yes). `host.pluma.collection` is where they are kept, as `posting:<m>` and `kinds:<m>`; `switches.collections:
{ posting, kinds }` keeps switches an app already stores instead (document `<m>` in each, shapes `{ member, on, at, said? }`
and `{ author, kinds }`). Before any post is filed the door runs `defaultPlumaCheck`: posting off is 409 `not-on`, a kind the
app does not list is 422, a kind switched off is 409 `kind-off`. Then `host.pluma.check` (optional, extra policy only), then
the do-not-contact and proof check. `readSwitches(host, m)`, `changePlumaSettings(host, m, body)` and `defaultPlumaCheck(host,
m, input)` are exported from `@supersuit/cowitness/server`.

**When the switch comes to cover something new, set `switches.yesTo`.** A stored yes was given to the words shown then, and
a new kind starts on, so an old yes would allow the new kind unasked. Change `words`, and give `yesTo: [words.label]`: the
labels whose yes still counts. A member who said yes to other words, or whose words were not kept, reads as off in settings,
at the post door and at the ticket door (409 `not-on`) until they turn it on again. Their record stays as it was. List an
older label too when its yes still covers everything. A host whose `yesTo` lacks `words.label` is refused. Without `yesTo`
every stored yes counts. A member with no record gets `postingDefault` either way.

**The settings door.** `handlers.pluma.settings.GET` and `.POST` (mount both on one route) take the member's session only
(`host.member`): an agent key or a pluma key is no session (403), and it is 404 while `plumaPosts` is off. GET answers `{
allowed: true, posting, kinds, words, kindsList, macs }` (`macs` is the member's connected Macs, below). POST takes one
change and answers the same: `{ posting: false }` (off at once), `{ posting: true, consent }` (on only when `consent` is
`words.label`, else 403; the record keeps it as `said`), `{ posting: true, consent, pair }` (the same yes, which also
approves a Mac's pairing code; the answer adds `paired: { mac }`), or `{ kind, on }`. A Pluma can never switch its own
posting on, nor approve its own pairing, because only the member's own session reaches this door.

**Who may.** `host.pluma.members`, when set, names the only members who may turn posting on and approve a pairing. Anyone
else gets 403 on any change (nothing is written for them), and GET answers `{ allowed: false }` and nothing more, so the screen draws nothing. A key whose
member is not in `members` stops working. Absent, every member may.

**Pairing a Mac (pluma keys).** A Mac gets a key that files Pluma posts as one member and does nothing else, in the shape
of the OAuth device grant ([RFC 8628](https://www.rfc-editor.org/rfc/rfc8628)):

1. The Mac calls `POST <api>/agent/pluma/pair/start` with `{ mac }` (its name; no key) and gets `{ deviceCode, userCode,
   url, expiresIn: 600, interval: 5 }`. `userCode` is `XXXX-XXXX`, letters and digits without 0, O, 1 or I. `url` is
   `host.pluma.pairUrl(userCode)`, the app's settings page with the code (`<site>/cowitness/settings?pair=<code>`). The Mac
   sends its own member that link. At most five codes start in one minute across the app (429), counted in one record a
   minute (`start:<YYYYMMDDHHmm>`) inside the transaction that writes the code. An expired code is deleted when a claim
   meets it.
2. The member opens the link on the phone. Before the tap, the screen reads `GET <api>/pluma/pair?code=<userCode>`
   (`handlers.pluma.pair.GET`, session only), which answers `{ mac }` for a live code and 404 otherwise, so the member
   sees which Mac they connect. They check the code matches the one on the Mac, and tap the yes only on a code their own Mac showed them: `POST
   <api>/pluma/settings` with `{ posting: true, consent, pair: userCode }`. One transaction turns posting on and binds the
   code to that member. A code that is unknown, expired or already used is 403 `this code is not active`, and nothing is
   saved, posting included.
3. The Mac polls `POST <api>/agent/pluma/pair/claim` with `{ deviceCode }` every `interval` seconds: 428 `{ pending: true }`
   before the yes, `{ key }` once after it, and 401 `this code is not active` when the code is expired, unknown or already
   claimed. A code lives ten minutes.

Both codes are kept only as SHA-256 hashes, in `host.pluma.collection` (`pair:<hash of the device code>`). The key is
`cwp1_<key id>_<secret>`, sent as `Authorization: Bearer <key>`; its record is `key:<key id>` `{ kind: 'pluma', by, mac,
hash, createdAt, revokedAt }`, the secret only as its hash, compared in constant time (the same helpers as linked-app
keys, `src/server/keys.ts`). A key acts only while it is not revoked and its member is still one of the app's people
(`host.people`, when the app has it). A request that carries a `cwp1_` key that does not act is 401; the app's own
`member` check runs only for a request that carries no pluma key.

**A paired Mac's pictures.** A Pluma post's pictures go up on the app's own tickets first. With `plumaPosts` on, the
agent ticket door (`<api>/agent/ticket`) takes a pluma key too, for `photo` and `video` tickets only, issued to the key's
member from `host.agent.photoTicket` and `host.agent.videoTicket`; a `voice` ticket on a pluma key is 401, and an app with
no `host.agent` answers it 404. The agent `file` and `snap` doors refuse a `cwp1_` key (401) unless the app sets
`agent.pairedKeys` (see "The Mac posts a snap"), so a key can file a person's ordinary moment, or read back one they
shared, only where the app says so.

**Connected Macs.** The member's live keys, `[{ id, mac, createdAt }]`. On the session: `handlers.pluma.macs.GET` lists
them, `.DELETE` with `{ id }` revokes one (only the member's own; any other id is 404). On a pluma key: `GET
<api>/agent/pluma/macs` lists that key's member's Macs, and `DELETE <api>/agent/pluma/macs` revokes the key that made the
request. `createPlumaKeys` is internal; an app reaches pairing only through these doors.

**Mounting.** Mount `handlers.pluma.settings` (GET, POST), `handlers.pluma.pair` (GET) and `handlers.pluma.macs` (GET,
DELETE) on their own session routes, for example `<api>/pluma/settings/route.ts`, `<api>/pluma/pair/route.ts` and
`<api>/pluma/macs/route.ts`. The Mac's doors sit in the agent
catch-all, `<api>/agent/[[...part]]/route.ts`, beside `agent.ticket`, `agent.file` and `agent.snap`:

| Method and path under `<api>/agent` | `handlers.agent` |
|---|---|
| `POST pluma` | `.pluma.file.POST` |
| `POST pluma/check` | `.pluma.check.POST` |
| `POST pluma/pair/start` | `.pluma.pair.start.POST` |
| `POST pluma/pair/claim` | `.pluma.pair.claim.POST` |
| `GET pluma/macs` | `.pluma.macs.GET` |
| `DELETE pluma/macs` | `.pluma.macs.DELETE` |

```ts
// <api>/agent/[[...part]]/route.ts
const route = (p: string[]) => p.join('/')
export async function POST(req: Request, ctx: Ctx) {
  const p = route(await segments(ctx))
  if (p === 'ticket') return handlers.agent.ticket.POST(req)
  if (p === '') return handlers.agent.file.POST(req)
  if (p === 'pluma') return handlers.agent.pluma.file.POST(req)
  if (p === 'pluma/check') return handlers.agent.pluma.check.POST(req)
  if (p === 'pluma/pair/start') return handlers.agent.pluma.pair.start.POST(req)
  if (p === 'pluma/pair/claim') return handlers.agent.pluma.pair.claim.POST(req)
  return Response.json({ error: 'not found' }, { status: 404 })
}
export async function GET(req: Request, ctx: Ctx) {
  const parts = await segments(ctx)
  if (route(parts) === 'pluma/macs') return handlers.agent.pluma.macs.GET(req)
  if (parts.length === 1) return handlers.agent.snap.GET(req, { params: Promise.resolve({ id: parts[0] }) })
  return Response.json({ error: 'not found' }, { status: 404 })
}
export async function DELETE(req: Request, ctx: Ctx) {
  if (route(await segments(ctx)) === 'pluma/macs') return handlers.agent.pluma.macs.DELETE(req)
  return Response.json({ error: 'not found' }, { status: 404 })
}
```

A pluma moment's caption may run to 1,000 characters (`PLUMA_CAPTION_MAX`); a person's snap stays at 500.

**The door's own check (proof of work).** After `host.pluma.check` (when set) passes a post, the door runs its own, from
`@supersuit/cowitness/pluma` (`plumaPostRefusal`): first the do-not-contact list over every word it would store (the
caption, every string and key of `extra`, every link URL), then the proof rule over `extra.proofs`. The app keeps no
names: the owners set `PLUMA_DNC_HASHES` (`PLUMABOOK_DNC_HASHES` is still read), a comma list of the sha256 of each
name as `normalizeName` writes it (`dncHash(name)`). With the list unset or empty nothing is posted (503). A company
that has marked no one do-not-contact sets `PLUMA_DNC_HASHES=none` (any case, spaces trimmed), and posts are checked
against an empty list; never invent a hash to stand for "nobody". The proof rule: every
record name in `extra.named`, every commit hash and every issue number in the caption sits inside a caption link whose
URL is one of the post's pinned proofs (a commit, blob, issue, pull or release URL on GitHub); superscript marks are
refused; a finished post carries at least one proof and links its words to one; a `note` carries none. The fields read
from `extra` are `kind`, `proofs` (`{ url, repo, ref }`, at most nine), `named`, `repos` and `caption`. `env` is read
from `host.pluma.env`, else process.env. `host.pluma.proof: 'picture'` swaps the proof rule for the picture rule (the post needs an item, and its words carry no commit or issue number, though linked words are allowed; `extra.proofs` may be absent). The do-not-contact check runs under both and cannot be turned off. A Pluma's reply can be
checked by the app with `plumaReplyRefusal(text)`.

A pluma moment waits in the witness queue and its count, like any post, for each person who sees it (never its own
member's). Witnessing it, in a session or by opening its page, stamps it and tells its member as for any post, and it
moves from the home to the witnessed shelf. It never counts toward a streak, announces nothing when filed, and is never
shared to a linked app (403). `host.pluma.viewers` names who
sees pluma moments; left out, everyone who sees the app does.

On screen, a pluma tile has a navy ring and a feather, with "<member>'s pluma" under it, and the streak
strip has a note beside it. The moment's page has a `renderPluma` slot. The
theme has two new tokens, `pluma` and `onPluma`.

## Member keys

With `features.memberKeys` on, a member connects one computer once and its key (`cwp1_...`) opens a list of doors: the
app's own names for what the computer may do as them (`'sessions'`, `'bio'`, `'read'`...). The package keeps the key
store and the check; it knows nothing about what a door means. The app names its doors in `host.keys` and asks the
check in its own routes. Pluma posting stays its own switch in settings.

```ts
keys: {
  collection: 'pluma',                               // a copy with Pluma posts passes pluma.collection: keys stay put
  doors: ['sessions', 'bio', 'replies', 'read'],     // what one connect yes grants, before 'pluma'
  pairUrl: (code) => `${site}/app/connect?pair=${code}`,
  pairText: 'Your Pluma wants to connect this computer to the app. Open the link, check the code, and tap Connect.',
}
```

- **Pairing** is the same device grant as Pluma posts (`agent/pluma/pair/start` and `claim`), open when `plumaPosts` or
  `memberKeys` is on. With member keys on, start answers `url: keys.pairUrl(code)` and `words: keys.pairText`.
- **The yes** is the app's connect sheet, session only: `handlers.keys.pair.GET` (`?code=` answers `{ mac, doors }`) and
  `handlers.keys.connect.POST` (`{ pair }` answers `{ mac, doors }`). It grants `keys.doors`, with `'pluma'` first when
  Pluma posts are on and the member may post (`pluma.members`). Any member in `host.people()` may connect.
- **The member's computers**: `handlers.keys.macs.GET` lists their live keys (`{ id, mac, createdAt, doors }`); DELETE
  `{ id }` revokes one of their own. A key can also list and revoke itself at `agent/pluma/macs`.
- **The check**, from `@supersuit/cowitness/server`:

```ts
const m = await memberFromKey(host, req, 'sessions')
// null: no cwp1_ bearer (run the app's own check). 401 'agent key required': a key that does not act (malformed,
// unknown, revoked, its member no longer one of the people), or door 'pluma' with Pluma posts off.
// 403 'this key does not open that door': a live key without that door. 403 'this app has not opened Pluma posts
// to you': door 'pluma' for a member who may not post.
await grantDoors(host, m, keyId, ['read'])           // adds doors to the member's own live key; 404 otherwise
await connectedMembers(host)                         // [{ member, mac, createdAt, doors }] for every live key
await memberKeyIds(host, m)                          // ids of m's live keys, oldest first, for grantDoors; no session
```

A key paired before 0.8.0 carries no doors and reads as `['pluma']`, so it keeps posting Pluma moments. The Pluma
settings yes with a `pair` code still works and grants `['pluma']`. A member key files an ordinary
moment through `handlers.agent`, or reads one back, only in an app that sets `agent.pairedKeys` (401 elsewhere). Mount the three session routes, for example `<api>/keys/pair/route.ts`,
`<api>/keys/connect/route.ts` and `<api>/keys/macs/route.ts`.

## Mounting the handlers

| `createCowitnessHandlers(host)` | Route file (segment config stays in the file) |
|---|---|
| `.snaps.GET` | `<api>/route.ts` |
| `.photo.POST`, `.video.POST` | `<api>/photo/route.ts`, `<api>/video/route.ts` |
| `.snap.GET`, `.snap.PATCH` | `<api>/[id]/route.ts` |
| `.reactions.POST` | `<api>/[id]/reactions/route.ts`, with `export const maxDuration = 300` |
| `.reactionUploadUrl.POST` | `<api>/[id]/reactions/upload-url/route.ts` |
| `.reactionAudio.GET` | `<api>/[id]/reactions/[commentId]/audio/route.ts` |
| `.reactionTranscribe.POST` | `<api>/[id]/reactions/[commentId]/transcribe/route.ts`, with `maxDuration = 300` |
| `.voiceUploadUrl.POST` | `<api>/voice/upload-url/route.ts` |
| `.voice.POST` | `<api>/voice/route.ts`, with `export const maxDuration = 300` |
| `.voiceTranscribe.POST` | `<api>/[id]/voice/transcribe/route.ts`, with `maxDuration = 300` |
| `.prompts.GET`, `.prompts.PATCH` | `<api>/prompts/route.ts` |
| `.notices.GET`, `.notices.PATCH` | `<api>/notices/route.ts` |

Each file is `export const runtime = 'nodejs'` and one line such as `export const { GET, PATCH } = handlers.snap`.
`photo`, `video`, `voice`, `prompts` and `notices` are static segments beside `[id]`, which Next.js matches
first. The option routes answer 404 while their option is off.

The voice upload ticket (`voiceUploadUrl`) answers `{ snapId, url, requiredHeaders }`, or
`{ snapId, uploaded: true }` when the bytes are already there. The PUT must send `requiredHeaders`
exactly as issued: they are signed, and they include `x-goog-meta-cowitness-by`, which stamps the
bytes with who the ticket was issued to. Filing refuses bytes stamped for someone else, or not
stamped at all, with 403, so nobody can file another person's recording by naming its id. The
package's own phone code (`sendVoiceSnap`) does this already.

A voice snap's words can be asked for again (`voiceTranscribe`): by the person who shared it at any
time except during a live run, and by anyone else who can see it only when the run failed or has
stalled for five minutes. A spoken reaction's words, as before, can be asked for again by anyone
who can see the snap, except during a live run.

## Linked apps: "Also share to"

A person can share a moment of their own from one app built on Cowitness into another, under their
own name, once they have linked their two accounts. No code is written per pair of apps: each app
names the others in its options.

```ts
// In the sharing app (moments go TO the family app):
links: { self: 'couple', apps: [{ id: 'family', name: 'Family', api: 'https://family.example/api/moments', page: 'https://family.example/app/links', shareTo: true }] }
// In the receiving app (moments come FROM the couple app):
links: { self: 'family', apps: [{ id: 'couple', name: 'Couple', api: 'https://couple.example/api/snaps', page: 'https://couple.example/links', shareFrom: true }] }
```

`api` is where the other app mounted its handlers; `page` is the page there that draws
`LinkAccounts`. An app can do both ways with one entry (`shareTo: true, shareFrom: true`). Each `id`
is a lowercase slug and never changes: it is stored on every moment shared and every key issued.
The `api` is https (plain http only to localhost), because a key travels to it.

And the host part:

```ts
links: {
  collection: 'cowitness_links',                  // keys issued (hashed), keys held, moments received
  isMember: async (m) => isStillInTheApp(m),      // a key acts only while its person is still here
  photoTicket: (m) => photoTicketFor(m),          // to receive: the app's own tickets, as for the agent door
  videoTicket: (m, input) => videoTicketFor(m, input),
},
```

Mount two more files (each `export const runtime = 'nodejs'`):

| `handlers` | Route file |
|---|---|
| `.links.GET`, `.links.POST`, `.links.DELETE` | `<api>/links/[[...part]]/route.ts`, with `maxDuration = 300` (a voice note received is transcribed) |
| `.share.POST` | `<api>/[id]/share/route.ts`, with `maxDuration = 300` (a video is carried across) |

**What a person does, once.** In the receiving app, on the page that draws `LinkAccounts`, they tap
"Link my <app> account". The app issues a key that can file moments as that person and nothing
else, keeps only its SHA-256 hash, and shows the key once, with "Open <app> to finish": a link to
the other app's `page` carrying the key after `#`, which never reaches a server. That page (also
`LinkAccounts`) takes it, wipes it from the address, checks it with the receiving app, and keeps it
on its server. A paste field does the same when the two apps are not open in one browser. Either
side unlinks: the receiving app revokes the key; the sharing app forgets it and revokes it there too.

**What it does every time.** With the app linked, the share sheet shows "Also share to <app>",
unticked every time it opens and hidden when "just us" is on; ticked, the filing body carries
`alsoShareTo: ['<app>']` and the server shares the moment after the response has gone. On a moment
of their own, `SnapDetail` offers "Share to <app>" and then shows "Also in <app>" to everyone. With
the option off a filing's `alsoShareTo` is ignored and the link routes answer 404.

**The rules, each one tested** (`src/server/links.test.ts`):

- Only the person's own moment, and never a "just us" or hidden one. Once per app: a second share
  answers 409, and the snap records `sharedTo: { <app>: { at, id } }`.
- The door (`<api>/links/door`) acts on a key, never a session, and files as the key's person
  whatever the body says. Who it files as and which app it came from are read from the key. It takes
  a photo, a video or a voice note and nothing else, with no "just us" and no tags, and answers a
  filing with the new moment's id only. It has no route that reads anything.
- A moment is filed once per (source app, source moment id), however many times it is sent, and
  announced once.
- A missing, malformed, wrong, revoked or replaced key, a key whose person has left, and a key for
  an app this one no longer receives from all answer the same 401.
- When the other app answers 401, the sharing app forgets its key and asks the person to link again.

The door's own steps, for another client: `GET door` answers `{ app, from }`; `POST door/ticket`
takes `{ kind, sourceId, contentType?, size?, durationSec? }` and answers a ticket (as the agent
door's) or `{ filed: true, id }`; `POST door` takes `{ kind, sourceId, photoId, caption?,
clientTakenAt?, contentType?, meta? }`; `DELETE door` revokes the key it is called with.
The key is `Authorization: Bearer cwl1_<20 characters>_<43 characters>`.

## The Mac posts a snap

A trusted agent (a Mac, not a phone) can file a snap as exactly one member through the app's own
upload pipeline. Add `agent` to the host:

```ts
agent: {
  member: async (req) => (req.headers.get('x-agent-key') === process.env.AGENT_KEY ? 'ana' : null),
  photoTicket: (m) => photoTicketFor(m),          // the app's own photo ticket, the one its phone uses
  videoTicket: (m, input) => videoTicketFor(m, input),
},
```

`member` is the only door: it names the one member the key acts as, or null. The session is never
read, and every agent route answers 401 `{ error: 'agent key required' }` when `member` answers
null or the host has no `agent` block. Mount three files beside the others, all under one agent
address `<api>/agent`:

| `handlers.agent` | Route file |
|---|---|
| `.file.POST` | `<api>/agent/route.ts` |
| `.ticket.POST` | `<api>/agent/ticket/route.ts` |
| `.snap.GET` | `<api>/agent/[id]/route.ts` |

Each is `export const runtime = 'nodejs'` and one line such as `export const { POST } = handlers.agent.file`
(`.snap` exports `GET`; give the voice file route `maxDuration = 300`, which transcribes).

1. `ticket` takes `{ kind: 'photo' | 'video' | 'voice', contentType, size, durationSec? }` and answers
   `{ photoId, url, headers }` for a photo or a voice note (the voice id is minted here, 24
   characters of `[A-Za-z0-9]`), or the video ticket (`photoId`, `videoUrl`, `posterUrl`,
   `requiredHeaders`). The caller PUTs the bytes to the ticket's URL with exactly those headers.
2. `file` takes `{ kind, photoId, contentType?, caption?, clientTakenAt?, meta?, justUs?, tags? }`, files the snap
   as that member and announces it exactly as a phone share is announced. A video's `meta` is
   `{ durationSec, width, height }`; a voice note's is `{ durationSec }`. A voice note in an app
   with voice snaps off answers the package's own refusal, so the caller can fall back to a text.
3. `snap` reads back only a snap that member posted, and only `{ id, witnessedAt, witnessedBy }`.
   It answers 404 when the snap is absent or someone else's; media URLs and comments never leave
   through the agent key. A photo's size and type limits are the app's own photo ticket's.

### A paired computer posts a moment (`pairedKeys`)

By default a paired computer's key (`cwp1_...`) cannot post an ordinary moment: it is refused (401) before `member` is
asked, at `ticket`, `file` and `snap`. One thing stays open without this setting: with `plumaPosts` on, a key with the
`'pluma'` door still gets photo and video tickets, for a Pluma post only. An app whose connect sheet promises posting
sets `pairedKeys: true`, and `member` decides:

```ts
agent: {
  pairedKeys: true,
  member: async (req) => (await memberFromKey(host, req, 'post')) ?? appKeyMember(req),   // a door in host.keys.doors
  photoTicket, videoTicket,
},
```

- `member` is then the whole check. It must name a member only for a key that opens the door they said yes to, while they
  are still one of the app's people. Null is 401. `memberFromKey` checks the door. It checks the current people only when
  `host.people` is set, so an app without `host.people` must check membership itself, or a person who left can still post.
- Set it only for a door the connect sheet showed the member. It adds no door to a key that was paired before.
- At `ticket` the app is asked first. A key it does not take (null, or a 401 or 403 refusal) is still a Pluma key: with
  `plumaPosts` on it gets its photo and video tickets for a Pluma post, under the member's own posting switch.
- `snap` reads back a moment the key's member shared, so their AI can look before it tries again. Someone else's
  is 404, and so is a post the member's Pluma filed.

### A post made by command goes up once (`once`, `as`, `namedPosts`)

A command can lose an answer, run twice at the same time, or give up on a filing that is still working. Only the app
knows whether the post landed, so the app keeps the record and the command keeps none. Two optional fields go with every
`ticket` and `file` call:

- `as`: the member this post is for. If the key belongs to someone else, the answer is 403 and nothing is written.
- `once`: a name the caller gives this post, 16 to 128 letters, digits, `-` or `_`. One member and one `once` make at most
  one moment, for a photo, a video and a voice note alike.

**The recipe for a client**

1. Make `once` from the post itself: the SHA-256, in hex, of the member, the caption and the bytes of every file, in order.
   The same post then has the same `once` on any computer, with nothing saved.
2. `POST <api>/agent/ticket` once for each file. PUT the bytes to the address in the answer, with its headers.
3. `POST <api>/agent` with the `photoId` from the ticket, sent back exactly as it came. It is a name for the upload, not the
   snap's id; the snap's `id` is in the answer.
4. **Send the same `once` again only when the outcome is uncertain or the answer says so**: no answer at all, a 5xx,
   `still-filing` or `ticket-again`. You can also read the post back first.
5. **Every other refusal stops.** Tell the person the `error` words. Do not make a new `once` to get past it, and do not
   post the moment another way, such as in the browser.
6. To post the same moment again on purpose, add a fresh word to what `once` is made from.

```jsonc
// A photo
POST /ticket { "kind": "photo", "contentType": "image/jpeg", "size": 812345, "as": "ana", "once": "<sha256>", "caption": "We did it" }
  // { photoId, url, headers }: PUT the bytes to url
POST /       { "kind": "photo", "photoId": "<from the ticket>", "caption": "We did it", "clientTakenAt": "2026-05-01T09:00:00", "as": "ana", "once": "<sha256>" }

// A carousel: each further file asks with the same once and "extra": true, then goes in more
POST /ticket { "kind": "photo", "contentType": "image/jpeg", "size": 654321, "as": "ana", "once": "<sha256>", "extra": true }
POST /       { "kind": "photo", "photoId": "<first>", "more": [{ "kind": "photo", "photoId": "<second>" }], "caption": "We did it", "as": "ana", "once": "<sha256>" }

// A video
POST /ticket { "kind": "video", "contentType": "video/mp4", "size": 9123456, "as": "ana", "once": "<sha256>", "caption": "We did it" }
  // { photoId, videoUrl, posterUrl, requiredHeaders: { video, poster } }: PUT the clip, then a JPEG poster
POST /       { "kind": "video", "photoId": "<from the ticket>", "caption": "We did it", "meta": { "durationSec": 12.5, "width": 1080, "height": 1920 }, "as": "ana", "once": "<sha256>" }

// A voice note
POST /ticket { "kind": "voice", "contentType": "audio/mp4", "size": 45678, "durationSec": 8, "as": "ana", "once": "<sha256>", "caption": "We did it" }
  // { photoId, url, headers }: PUT the recording to url
POST /       { "kind": "voice", "photoId": "<from the ticket>", "contentType": "audio/mp4", "meta": { "durationSec": 8 }, "caption": "We did it", "as": "ana", "once": "<sha256>" }
```

`justUs: true` and `tags` go beside the caption in the filing, for every kind, and are kept. An app without that option answers 400
and files nothing; an empty list of tags is no tags. Add both to what `once` is made from when you send them.

**What comes back**

| Answer | Meaning | What the client does |
|---|---|---|
| 200, the usual ticket | The post is open. This ticket replaces any earlier one. | Upload and file. |
| 200 `{ ...snap, already: false, link? }` | Filed now. | Done. |
| 200 `{ state: 'filed', already: true, removed, id, link? }` | It was there before. `removed: true`: its owner took it down. | Say so. Do not post again. |
| 409 `{ refused: 'still-filing', retryAfter, error }` | Another call is filing it. | Wait `retryAfter` seconds (also in `Retry-After`), then ask again. |
| 409 `{ refused: 'ticket-again', error }` | This upload can no longer file the post. | Wait a moment, then start at step 2 with the same `once`. |
| 409 `{ refused: 'different-post', error }` | The `once` belongs to another caption or kind, or to a post with another `justUs`. | Stop. |
| 409 `{ refused: 'app-not-ready', error }` | The app's media store cannot take a named photo or video. | Stop. |
| 403 `{ refused: 'wrong-member', error }` | The key is not the `as` member's. | Stop. |
| 400 `{ refused: 'update-plugin', error }` | The app needs both fields (`namedPosts`). | Stop. Tell the person to update the plugin. |
| Any other 4xx `{ error }` | The app refused the post in its own words. | Stop. |

One 4xx has a way on: when the app says the upload ran out, the post is still open, so step 2 with the same `once` is safe.
To be sure of any case, read the post back.

`GET <api>/agent/once?once=<name>&as=<member>` reads a post back, for its own member only: `{ state: 'open' }` (not posted;
start at step 2), `{ state: 'filing', retryAfter }`, or the `filed` answer above. It is the `snap` door, so it needs no new
route file. A 404 there, such as from a tile that is switched off, says nothing about the post.

**How it holds.** The package creates the snap in the one transaction that checks the record still names this filing, and it
never writes over a snap that is there. A filing is left alone for 300 seconds, the time its route is given
(`maxDuration = 300`). After that a new ticket takes the post over, and the first filing, if it wakes, creates nothing. The
first ticket fixes the kind. It also fixes the caption when it is given; **a ticket asked for without a caption fixes none,
and the first call that brings one does**, the filing at the latest. The first filing fixes `justUs`. An upload issued under
a `once` files nothing when the `once` is left off.
The mark in its `photoId` guards against a client's mistake. It is not a permission check.

**What an app must do**

- **Say how its media store files.** The package has to create the snap itself, so for a photo or a video with a `once` it needs
  one of two things: `media.fileMore`, which files an upload with no record; or `media.filesIntoRef: true`, which says that
  `filePhoto` and `fileVideo` create their record at the `into.ref` they are handed and make no snap record of their own. An
  app with neither answers `app-not-ready` before its store is touched. Never set the flag for a store that picks its own record.
  A voice note needs neither.
- With `fileMore`, return `takenAt` with each picture to keep the time in the photo itself. Without it the post has the client's
  `clientTakenAt`. With `filesIntoRef` alone, each upload is also noted in `<collection>-more`, as a carousel's extra is.
- Set `agent.namedPosts: true` when every client sends both fields. A call without them is then refused with
  `update-plugin`, and the host is refused where it is built if its media store has not said how it files. The signed-in
  doors do not change.
- With `namedPosts`, a computer asks for a Pluma post's picture with `purpose: 'pluma'` in place of `as` and `once`. Only the Pluma
  door files that upload. A computer that sends no purpose yet, as Supersuit does up to now, gets the same Pluma ticket when its key
  opens the Pluma door and posting is on. A voice note is never such a ticket.
- **Move work the app does when a snap is created.** For these posts the snap is not created in the media store, so a search index
  there never hears of it. Do the work in `announce.shared`. That call is best effort: if the server stops between the write and the
  call, or the work fails, it is not made again. An app that needs every snap in its index also runs a regular job that compares
  the newest snaps with the index and adds what is missing.
- An app that wraps the package's store passes every argument on; the claim is the last one.
- Set `agent.snapUrl: (id) => ...` to send `link`.

**What it costs.** One small document for each post, in `<collection>-once`. It holds the caption's hash and not the
caption. It is safe to delete 90 days after it was last written: `expiresAt` holds that time, so a Firestore TTL policy on
that field does it. Without a policy the documents stay. Once one is gone, the same `once` can post again. A call without
`once` keeps no record. With `namedPosts` off it reads nothing more than before. With it on, a ticket asked for with no `once` and no
purpose reads the key and the member's posting switch, as a Pluma post's ticket always has.

## The screens (client)

Render the screens inside `CowitnessProvider`, from one of the app's own `'use client'`
components, because `renderThread` is a function:

```tsx
<CowitnessProvider
  config={{ apiBase, pageBase, uploadUrls: { photo, video }, vaultName, renderThread: (p) => <MyThread {...p} /> }}
  theme={{ serif, bg, ink, muted, hairline, onInk, accent, accentTint, accentSoft, danger, placeholder }}
>
  <CowitnessHome rows={rows} streak={streak} witnessed={witnessed} queue={queue} me={me} names={names} />
</CowitnessProvider>
```

**An app that keeps its colours in the component library's theme passes `LIBRARY_THEME`**, and Co-witness then
follows the app between day and night with nothing drawn again:

```tsx
import { LIBRARY_THEME } from '@supersuit/cowitness' // also from '@supersuit/cowitness/client'

<CowitnessProvider config={config} theme={LIBRARY_THEME}>...</CowitnessProvider>
```

Every token in it is a variable that `appTheme` (`@supersuit/components/theme`) sets on the page, so it holds no colour
of its own. The root entry is plain, so a server layout can import it and hand it to the app's own client component.
An app with its own fixed colours passes them as before, and is drawn in those colours in both looks. The camera and
the witness walk are dark in both looks, whatever the theme.

**`names` is in the order people joined, the same on every screen.** A person is drawn as a face, in a colour worked
out from `names` in the order it is handed in. Handed in join order, a person who joins takes a free colour and nobody
already there changes theirs. Handed in another order on another screen, a person is one colour here and another there.

**Config: pass every value, because nothing defaults.** The package cannot guess where an app
mounted its routes or what it calls things, so a missing value is a wrong address, not a fallback.

| Config value | What it is |
|---|---|
| `apiBase` | Where the app mounted the snap handlers; a snap is `<apiBase>/<id>`. |
| `pageBase` | Where the Cowitness pages live: the shelf at `<pageBase>/witnessed`, a snap at `<pageBase>/<id>`. |
| `uploadUrls.photo`, `uploadUrls.video` | The app's own upload-ticket routes, which a snap's bytes travel through. |
| `vaultName` | The IndexedDB database spoken reactions wait in until the server has them. An app that held recordings before it used this package passes the name it always used. |
| `renderThread` | Draws the conversation under a snap, so messages look like every other conversation in the app. |
| `transcribeUrl` | Optional. An app route that turns raw audio into `{ text }` and keeps nothing. Given, a spoken reply's words fill in under the take in a moment's reply box (`SnapReplyField`) and go with the recording, so it is filed written down. |
| `ai` | Optional. `{ appName, postingSkill?, onCopied? }`. Given, the home draws "Share via your AI" for a person who may share. See below. |
| `features` | Optional. The options, the same value the host has. Absent: none, and the screens are the plain ones (as 0.10.0 draws them). A screen given different options from the server offers what the server refuses. |

`renderThread` is given `ThreadSlotProps`:

| Prop | What it is |
|---|---|
| `snapId` | The snap the conversation belongs to. |
| `me` | The member key of the person looking. |
| `names` | Each member key's display name. |
| `comments` | The snap's conversation as the server last sent it, or `undefined` when it has none. |
| `onSent(next)` | Call with the server's conversation after a send lands, so the snap shows it. |
| `audioSrc(c)` | Where a message's recording plays from, or `null` when it has none. |
| `onRetranscribe(commentId)` | Call to transcribe a message's recording again, with no re-recording. |
| `reactions`, `onReact(emoji, value)` | Render shared `EmojiReactions` and forward its toggle. The patch is saved transactionally; retries and removals are quiet. |
| `onDiscard(commentId)` | Offer when `canDiscardReaction(comment, me)` is true. Removes an author's wordless recording from the visible conversation, retaining its record and bytes. |

**Every reply box and every voice reply comes from the package (0.9.13).** A thread slot draws its own messages, but
its reply box is `<SnapReplyField snapId me onSent />`: the component library's voice field with "Send the recording
too" ticked by default, the take filed with its waveform (`peaks`) and, with `transcribeUrl`, the words read over in the
box; unticked or typed only, the words go as a typed reply. Its draft and takes belong to `me`. Pass `value` and
`onChange` to fill the box another way (a Paste button). A message with a recording is drawn with
`commentVoice(c, { name, me, src, onRetry })` (or `<VoiceReplyBubble>`): the one bubble, at most 400 px, words inside.
`forgetDiscussionDrafts(me, vaultName)` at sign-out clears these drafts too. No app keeps a recorder of its own.

### Shared discussions and optional voice

`<Discussion>`'s reply bar is the component library's voice field (`@supersuit/components/voice-field`, a peer
dependency, ^0.7.15, its styles imported by the package) with `attachRecording: 'ask'` on: a take waits in the box
with play and remove, above the words, with a "Send the recording too" check that starts ticked. Ticked, Send files it
as a kept voice reply (`sendDiscussionVoice`: ticket, bytes, filing), and the take leaves the phone only once the
filing answered. Unticked, the take stays faded in the box and Send posts only the words; the take then leaves the
phone. The field keeps its drafts and takes in the browser database `<vaultName>-voice-field`, per member: the box is
keyed by `me`, so the next member signed in on the same device opens an empty box (cowitness#12). A reply kept before
members were named is shown to nobody and dropped, and so is a reply an earlier version's recorder left in the vault: it
is never sent under whoever is signed in. At sign-out, call `forgetDiscussionDrafts(me, vaultName?)` to forget that
member's unsent replies on the device; other members' stay. With `voice="none"` the
field draws no microphone. The box takes the provider's look through `--vf-*` variables, and its words give way in a
narrow column (cowitness#11).

`transcribeUrl` (optional) names an app route that takes the raw audio (`content-type: audio/*`) and answers
`{ text }` (`transcriberAt(url)` is the same transcriber for any voice field). Given, a take's words fill in under it in
the box, and a ticked Send files the note with those words as its transcript (`text` on the filing), so the server
never transcribes it again. Without it, typed words go as a typed reply and the server writes the note's words.

`startAfterFirst` (optional) is for an item whose own words are the conversation's first message, drawn by the app
above (a question): the conversation starts after it, and the compact count leaves it out. `pinned` (optional,
`{ id, label }`) draws one message first under `label` (an answer marked This helped) and not again in its place; it
keeps its address (`#m-<id>`) and its reactions. `mark` (`{ by, emoji }`, optional) names the reaction that pinned it,
which is then not drawn again beside a label that says the same. A pinned id no longer in the conversation pins nothing. A message with
no id is still addressed by its place in the whole conversation, so neither option points a reaction at another
message. An app never hides a row with a selector over this markup or draws a message twice (family-template#33).

On any screen the discussion is a reading column at most 640 px wide, from the page's own edge. A posted voice reply is one bubble
(`VoiceBubble`, at most 400 px wide): a round play button, the recording's waveform filling in the accent as it plays,
and the time left, with its transcript, "Writing down what was said…" or the failure and Try again inside the same
bubble. The waveform is the recording's own shape: the phone reads 32 levels from the decoded take and sends them as
`peaks` with the filing (kept on the recording, at most 64, each 0 to 1); a note filed before that has its shape read
from its audio where the browser can decode it, and is drawn flat until then.

**Pictures in a reply** are off until the app gives both halves, and then a message carries up to four
(`COMMENT_IMAGES_MAX`), with words or without. The screen: `sendImage(file)` on `<Discussion>`, or in `config.discussion`
for a moment, uploads one picked picture to the app's own storage, start to finish, and answers `{ id, width, height }`.
The server: `commentImages` on the host of `createDiscussions`. `claim(tile, member, images)` runs before the message is
written: refuse a picture that is not this member's own, not finished or already sent, and answer each with the size the
app measured. `attach(tile, member, { itemId, messageId, images })` runs after, so whoever sees the item can open them;
it must be safe to repeat, because a resend runs it again. A resend under the same id is filed once and never claimed twice. A picture that
does not go up keeps the words and the pictures in the box, and one already up is not uploaded again. With a kept take
in the box, the voice reply goes first and the pictures follow as their own message. Without `commentImages` a message
with a picture is refused in plain words; without `sendImage` no reply offers one. `imageSrc(image)` is where a
message's pictures are read. `imageViewer(image, onClose)` draws the app's own full-screen view of one; with it a tap on a
picture opens it, and without it a picture is only drawn.

`DiscussionInput` and `DiscussionSend` are controlled client components for the host's own
composer. The input keeps a 17px font and both preserve a 44px minimum touch target. Hosts keep
their authorization, send transport and attachments. `readDiscussionDraft`, `writeDiscussionDraft`
and `clearDiscussionDraft(key, sentText)` preserve existing session-storage keys and avoid
clearing newer words after a slower send. Scope draft keys to the person and content item.

`EmojiReactions({me, names, marks, onToggle, busy?, existingOnly?, anyEmoji?, quiet?, picksShown?, onMedia?, label?, reactLabel?, accent?})`
is the component library's `Reactions` with the six quick picks every host shares. At rest it shows only what people gave,
as small chips, and one smiley; a tap on the smiley opens the picks in a tray that floats over the page. Use `quiet` under a
message (the smiley alone), `picksShown` on a screen that is there to react, and `onMedia` over a picture or a video. `anyEmoji`
ends the tray in a **+** that opens the phone's
own emoji keyboard and sends one emoji. It is opt-in because the host's server has to accept the
pick: validate a reaction with `isSingleEmoji(value)` from the root entry (one emoji grapheme, a
flag, a keycap, skin tones and ZWJ sequences included; words and two emoji refused) rather than
membership in `DISCUSSION_EMOJIS`, which stays as the quick-pick list. `readEmoji(typed)`, beside it, returns the one emoji in what
somebody typed, for a host that draws the library's `Reactions` itself. Cowitness's own snap rules
already do. A standalone screen may pass its own accent without configuring Cowitness. Pure `appendCommentOnce` and
`setEmojiReaction` in the root entry provide retry-id and toggle rules; hosts supply any passage
anchor comparison and persist inside their own transaction.

**A moment's conversation as the shared discussion.** `snapDiscussion(snap)` (root entry, pure) reads a snap's
`comments` into a `Discussion`: ids, words, voice notes, `quote` and `images` kept (a `Message` may carry the
last two), each comment's old `hearts` read as ❤️ marks beside its emoji `reactions`, the snap's own `reactions` as
marks on the item, discarded voice notes left out, `lastBy` and `updatedAt` set from what is there. It returns
null for a moment with nothing to carry. `snapDiscussionSeed({ db, collection, tile })` (server entry) is a ready
`seed` for `createDiscussions`: list a moments tile (`tiles: { moments: { collection: 'snap_discussions' } }`),
pass `seed: snapDiscussionSeed({ db, collection: <your snaps collection>, tile: 'moments' })`, and each moment's
old conversation moves into its discussion on its first read, in that read's transaction, once. The snap record
is read and never written, so this is the migration: every app copy runs it lazily, with no post-merge step,
and turning it off leaves the old comments where they were.

#### One conversation under a moment

`features.sharedDiscussion` makes that discussion the moment's only conversation, all at once, so nothing is ever said in
two places. Set the tile up as above with `voice: 'kept'` and `storage`, mount its handlers for a moment, then:

```ts
// the host: `of` is called on use, so the two may name each other
features: { sharedDiscussion: true },
discussion: { tile: 'moments', of: () => discussions },
// the screens
features: { sharedDiscussion: true },
discussion: { apiBase: (id) => `/api/moments/${id}/discussion`, imageSrc: (image) => `/api/pictures/${image.id}` },
```

- `SnapDetail` draws `<Discussion>` and no longer asks `renderThread`. The message draws the `quote` and `images` an old
  comment carried; without `imageSrc` it says how many pictures there are. New pictures need `sendImage` here and
  `commentImages` on the discussions host (above); the snap host's own `commentImages` is for the old comments only.
- Words typed while witnessing, spoken reactions and emoji on the moment are written to the discussion, through the
  addresses the witness session already uses. The stamp and the words are saved together or not at all.
- The old patches (`comment`, `comment-heart`, `comment-reaction`, `discard-reaction`) are refused with a 409 and a plain
  sentence, so a page left open from before cannot write where nobody reads.
- Tile counts, the new dot, the receipts and every `Snap` the store hands out carry the discussion's messages as
  `comments` and its marks as `reactions`.
- Replies and reactions are told by the DISCUSSIONS host's `announce`, so `announce.message`, `heart`, `reacted`,
  `commentReacted` and `spoken` here go quiet: word those there before turning this on. Witnessing with words is still one
  `announce.witnessed` to the author, who is not told twice.
- What the discussion allows is the discussion's rule: only the person who said a voice note can try its words again.
- Turning it off again shows the old comments as they were; what was said in the discussion meanwhile stays there.

`ReplyAction({icon, label, onClick, pressed?, onMouseDown?, disabled?, accent?, hairline?, color?, worded?})` draws one of
the small actions under a reply (`icon`: `'heart'`, `'discard'` or `'paste'`) as a 48 x 44 chip in the reaction
chips' look and size: a hairline ring, an inline icon, a keyboard focus ring, and `label` kept as the button's accessible name and hover title.
Heart and the bin have no visible words. Paste draws its word beside the icon, in a pill as tall as the chip, because it
sits alone under the reply box; `worded` turns the word on for any action, and `worded={false}` takes it off paste.
`pressed` makes it a toggle (a heart fills in the accent); leave it out for a one-shot action. A thread
slot draws "Heart", "Discard recording" and "Paste" with it, never as plain words.

Cowitness opens with emojis and typing. It asks for the microphone only on **Add voice**;
after that one tap the session keeps hands-free speech recording. Configure the host's
`transcription` adapter to write words automatically after upload. Its optional
`settled(snap)` hook runs after a committed transcript or failure, including voice snaps and
retries, so search can index the words when they arrive. Hook failures are logged without
losing saved words. Index only visible, non-discarded comments and enforce access again at read time.

`CompactAudio({src, label, durationSec?, tone?})` supplies labeled play/pause, seeking, time and
playback errors. `tone` is `light` (default) or `dark`. `VoiceMedia` puts automatically refreshed
words above this player. Hosts render it under reply transcripts instead of native audio bars.
Discard never deletes storage: actively transcribing recordings, text/image replies and another
person's recordings are refused. Audio and retranscription routes refuse discarded replies.

New witness recordings are held under `reactionKey(snapId, member)` and retried with
`sendHeld(vault, undefined, member)`. `sendReaction(..., member)` checks the signed-in identity
on upload and filing, including account changes mid-send. Scoped retry leaves legacy unowned
recordings held for recovery rather than attributing them to whoever next signs in. The optional
member parameter preserves the legacy helper API for existing hosts; new callers should pass it.

**Theme: every token.** A token left out keeps a neutral default (`DEFAULT_THEME`).

The look travels by React context, so it reaches only the parts drawn inside the provider's tree.
A Cowitness part drawn outside any provider (a `DiscussionInput` on a page of the app's own, say)
draws the defaults, on the server and in the browser alike, so the page hydrates cleanly and one
request's look never reaches another. To give such a part the app's look, wrap it in the provider,
or pass its colours as props where it takes them (`EmojiReactions` `accent`, `EmojiFreePick`, `style`). An
app's own component can read the look in force with `useCowitnessTheme()`.

`setTheme()` is deprecated. It used to be how the provider set the look, in module variables a
server shares across every request. It now only sets, in a browser, the look parts draw outside a
provider; on a server it is ignored with a warning. Pass `theme` to `CowitnessProvider` instead.

| Token | What it colours |
|---|---|
| `serif` | The font stack for headings and captions. |
| `bg` | The page background, and the background a double-camera snap is drawn on. |
| `ink` | Text. `#rrggbb` or a CSS variable. |
| `muted` | Secondary text. |
| `hairline` | Dividers and borders. |
| `onInk` | Text drawn on top of ink. |
| `accent` | The unseen dot, the streak and the primary actions. |
| `accentTint` | The accent's pale background. |
| `accentSoft` | The softer accent a failed-save note is written in. |
| `danger` | Destructive actions and errors. |
| `placeholder` | The hint text inside an empty field. |
| `field` | Optional. The fill of a box a person writes in. An app whose page is a CSS variable names it (`LIBRARY_THEME` does). |

One colour is not in the theme, because it is the same in both looks: the ground behind white marks where there is no
picture (a video with no poster frame, a picture that did not load). It is `var(--media-ground, #26211e)`. An app that
sets `--media-ground` in its CSS must keep it dark: the play mark, the length and the name on it are white.

`rows`, `streak`, `witnessed` and `queue` come from `store.listCowitness(me)` in a server
component. `names` maps each member key to a display name and is passed from the server, so names
never ship to a signed-out visitor.

**Make the store per request, with `askPeopleOnce`:**

```ts
const store = createCowitnessStore(askPeopleOnce(host))
const [can, tagChoices, home] = await Promise.all([store.whoAmI(me), store.tagChoices(), store.listCowitness(me)])
```

A page drawn from several store calls would otherwise ask the app who its people are once per call;
a store made from `askPeopleOnce(host)` asks once for the whole request. Make it inside the request,
never at module scope: a store made once per process keeps the people it first read until a
redeploy, so a person moved from sharing to only witnessing would go on seeing "just us" snaps, and a
failed first read would fail every request after it. A host with no `people()` is handed back as
it is.

### Share via your AI

With `config.ai`, `CowitnessHome` draws one row under the ways to share: "Share via your AI". A tap opens a sheet with a
short instruction and a Copy button. The person pastes it into the AI they use. The AI asks what happened and for a
photo, a screenshot or a short video, writes the post, shows it and waits for a yes, and it goes up as the person's own moment.

```tsx
config={{ ...config, ai: { appName: 'Example', postingSkill: 'post-a-moment', onCopied: () => count('ai_copied') } }}
```

- `appName` is the app's name, as its people know it. The address in the words is the page's own origin and `pageBase`.
- `postingSkill` is the skill in the app's own plugin that posts a moment as the person. Give it only when that plugin can
  post. The words then name the plugin first, stop when the plugin refuses, and name the browser only for a person who
  does not have the plugin. Without it the words name the browser the person is signed in to.
- `onCopied` is called when the words are on the clipboard. A copy does not prove a post.
- The words name the buttons on the screen (Photos, or Photo and Video with `carousels` off, and Send) and the caption limit
  (`SNAP_CAPTION_MAX`), from the same constants. `aiInstruction({ appName, url, postingSkill?, photosLabel? })` in the
  root entry answers them, and `<ShareViaAi />` is the row, for an app that draws its own home.
- It gives no computer a permission and makes no key. The yes is given in the person's own chat, so the server cannot see it.
- With Pluma posts on, the line under the streak says which posts count: a moment shared this way does, and a post marked
  as the person's Pluma's does not.

### The screens with options

- `CowitnessHome` draws two columns from 1024 px: what waits and the pictures, and beside them the ways to share, the
  streak, the shelf and `aside`, the app's own part (its reminders, what the screen is for), which a phone draws under it
  all. `underShare` is one more way to share, under the row of ways and "Share via your AI". Give the page the shell's `wide`.
- `CowitnessHome` takes `list` (default true). `list={false}` draws what waits, the ways to share and the shelf row, with
  no list of snaps under them, for a page that draws its own list. With nothing waiting it then says so itself.
- `CowitnessHome` takes `can` (`{ share, witness }`, from `store.whoAmI(me)`; default both), so a
  person who only witnesses is never offered the share sheet and is shown no household streak, and a
  person who only shares is not told what is waiting. `tagChoices` (from `store.tagChoices()`) is the
  list the share sheet tags from, and `languages` the languages a voice note's speaker may name.
- **`CowitnessHome` and `StreakStrip` take `timeZone`: the zone the streak is counted in.** Pass it
  whenever the day the streak is kept in is not the phone's own, which is every app whose people can
  be in two zones. One named zone for everyone (`'America/Chicago'`), or the zone each of them keeps
  (`{ ana: 'America/Chicago', ben: 'America/New_York' }`), and a day then counts in **every** zone in
  play rather than only its owner's: a member's days are the union of those keys and a together day
  is the intersection of the members' unions, so neither of them loses an evening they shared to a
  line on a map. Left out, the strip counts the phone's own calendar day, as it always did. A phone
  an hour east of the zone the streak is kept in then files an 11pm snap on the next day, opens a
  gap on every day its owner shared only late, and shows that owner's streak and the together
  streak as broken when neither is. The household streak (`streak: { kind: 'household' }`) has
  always counted in its rule's own zone and ignores this prop.
- `SnapDetail` takes `foot`, the app's own control under the reply box (a Paste button, say).
- `SnapDetail` and `SnapsArchive` take `tagLabels` (each tag id's label), and show a snap's tags
  only when it is given.
- `AddSnap` takes `shares`: "just us" is offered only when it is true, because the server refuses
  it from anyone else. It defaults to false; `CowitnessHome` passes `can.share`.
- `VoiceMedia` shows a voice snap's words above its compact player. Pass `me`, the person looking, so "Try
  again" is offered exactly where the server allows it (see the voice transcription rule above);
  without `me` it is offered only for a failed or stalled run. `SnapDetail` and `WitnessSession`
  use it already.
- `VoiceNote` is the record button for a voice snap: tap to record, tap to stop, every second kept in the phone's
  vault as it is made. The recording is the component library's (`openMic`, `heldMicTake`). Deprecated for a reply:
  use `SnapReplyField`. `onRecorded({ blob, durationSec, id })` is handed the note; `onCancel` is
  optional, and Cancel is drawn only when it is given. `vaultKey` names what the note is held as (a
  voice snap by default). `maxSec` sets its automatic stop in seconds (20 minutes by default).
  A spoken reply uses `maxSec={REACTION_MAX_SEC}` so its recording fits the reaction endpoint's
  three-minute limit.
- `sendVoiceSnap` sends a held voice note as a snap, under its own id, so a retry files the same
  snap. `sendHeldVoiceSnaps(vault, send?, onDropped?)` resends what is still held; a note the server
  refuses for good (a 4xx other than 408 or 429) is let go and `onDropped({ id, caption, status })`
  is told once, so the app can say so in a line rather than retry it every visit.
- `LinkAccounts` is the page where a person links their accounts in other apps, one row per app in
  `links.apps`. Mount it on the page each linked app names as `page`. `useLinkedApps()` answers the
  person's apps, for an app that draws its own.
- `<Discussion onChange={(d) => ...}>` is handed the conversation as drawn, at the start and after every change.
- `SnapDetail`, with `receipts` on, draws "Witnessed" (each witness and when, for the person who
  shared it only) and "Reactions" (each emoji with who gave it, and who left a voice reaction).
- `NoticeSettings` is a person's Settings: the notice switches, the app's extras and Sign out. See
  [Notice settings](#notice-settings-and-the-picture-on-a-notice).
- `PlumaSettings({ api, pairApi, macsApi, initial, pair?, kindLabels? })` is the member's Pluma posts screen: the
  "Pluma posts" switch, one switch for each kind (named by `kindLabels`, else by its key), "Connected Macs" with Remove, and the yes sheet. `initial` is the answer
  of `GET <api>` (`handlers.pluma.settings.GET`), drawn on the server; `pairApi` and `macsApi` are the pair read and the
  Macs door. Pass `pair` from `?pair=` and the sheet opens on load with the code to check and the Mac's name; the yes
  sends `{ posting: true, consent, pair }`. It draws nothing when `initial.allowed` is false.
- `CaptureReminders` edits a person's own reminder times and "not today" against `<api>/prompts`.
  Its `initial` is `store.promptSettings(me)`, and its children are drawn inside it: put the app's
  own notification switch there, since a reminder is only as good as the permission to show it.
- `sendReaction(snapId, blob, durationSec, commentId, member?, { peaks?, text? })` files a spoken reply under a snap.
  `peaks` is its waveform (at most 64 levels, 0 to 1); `text` the words read over on the phone, which file it written
  down so the transcriber is not asked. `SnapReplyField` calls it; an app rarely does.

### A video is made small on the phone before it goes up

An iPhone films 4K HEVC at about 22 Mbps (170 MB a minute), and a cellular uplink moves a few Mbps, so
the phone's own file took minutes per clip. `sendVideoBytes` (every snap and carousel video) now
re-encodes it on the phone first with WebCodecs (through [Mediabunny](https://mediabunny.dev), loaded
only when a video is sent): at most 1920 on the long edge, H.264 at 3.5 Mbps, at most 30 frames a
second, the sound copied as it was, as an MP4. That is about 27 MB a minute, a fifth of a 4K original,
and it plays on every phone and browser, which HEVC does not. The phone's rotation is baked into the
pixels, and each frame passes through a drawing pass that turns HDR (HLG) into standard colour.

The original goes up unchanged whenever the copy is not clearly better or certainly right: no
WebCodecs, a track the browser cannot decode or encode, a copy that would drop a track, a copy whose
length differs from the original by more than 0.75 s, or one that saves less than 40%. A clip that is
already small (`planShrink`) is never re-encoded. The poster frame is still taken from the original.
The shrinking is the first 30% of the progress bar (`SHRINK_SHARE`). The server sees an ordinary
`video/mp4` ticket, so no app's pipeline changes. `shrinkVideo(file, meta)` is exported from
`@supersuit/cowitness/client` for an app's own video uploads.

### Why an iPhone asks for permission every time

In an app added to the home screen, iOS does not remember camera, microphone or motion
permission between launches, and Safari's per-site "Allow" setting does not reach it. So each
launch asks again: motion and camera on the first share (motion is how a landscape snap taken
with rotation lock on comes out landscape), and microphone on Add voice. The microphone is
optional; after choosing it, spoken reactions remain hands-free for the session.

## Releasing

A release is a version tag. Bump `version` (`npm version <x.y.z> --no-git-tag-version`), add the
CHANGELOG entry, commit `package.json` and `package-lock.json` together, push, then
`git tag v<x.y.z> && git push origin v<x.y.z>`. GitHub Actions tests, builds and publishes through
npm trusted publishing. Nothing is ever published from a laptop.

### Which apps are behind

`npm run check:apps` lists every app on this machine built on the package, the version each pins, and
which have drifted: more than one release behind, or with no `template` remote to bring it updates.
It finds them in the living-template registry (`~/.living-template/repos.json`) and in the folders
beside those repositories, so an app the nightly does not update is still seen. `--root <dir>` adds
a folder, and `--json` prints the survey. Exit 1 means something drifted. Run it after a release.
