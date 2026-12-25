import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react'

const refresh = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))
vi.mock('./snap-upload.js', () => ({ postSnap: vi.fn(), postSnapItems: vi.fn() }))
vi.mock('./voice-snap.js', () => ({ sendVoiceSnap: vi.fn() }))
vi.mock('./voice-note.js', () => ({
  VoiceNote: ({ onRecorded }: { onRecorded(r: { blob: Blob; durationSec: number; id: string }): void }) => (
    <button type="button" onClick={() => onRecorded({ blob: new Blob(['ab'], { type: 'audio/mp4' }), durationSec: 7, id: 'r-heldheld' })}>Done recording</button>
  ),
}))
vi.mock('./recording-vault.js', async (orig) => ({
  ...(await orig<typeof import('./recording-vault.js')>()),
  indexedDbVault: () => null, forget: vi.fn(async () => {}), keepMeta: vi.fn(async () => {}),
}))
vi.mock('./dual-camera.js', () => ({ openStream: vi.fn(async () => ({}) as MediaStream) }))
vi.mock('./snap-camera.js', () => ({
  SnapCamera: ({ onCapture, onPickInstead }: { onCapture(f: File): void; onPickInstead(): void }) => (
    <div>
      <button type="button" onClick={() => onCapture(new File(['c'], 'snap.jpg', { type: 'image/jpeg' }))}>Use it</button>
      <button type="button" onClick={onPickInstead}>Choose a photo instead</button>
    </div>
  ),
}))

import { AddSnap } from './add-snap.js'
import { postSnap, postSnapItems } from './snap-upload.js'
import { openStream } from './dual-camera.js'
import { clientConfig, configure } from './config.js'
import { sendVoiceSnap } from './voice-snap.js'
import { forget } from './recording-vault.js'

const LIBRARY = /^Choose (a photo|photos or videos)$/
const pick = (file: File) => fireEvent.change(screen.getByLabelText(LIBRARY), { target: { files: [file] } })

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => 'blob:preview')
  URL.revokeObjectURL = vi.fn()
})

describe('AddSnap, the ways to share', () => {
  const base = clientConfig()
  afterEach(() => configure(base))
  const ways = () => [...document.querySelectorAll('.ss-btn-row')].map((r) => [...r.querySelectorAll('button')].map((b) => `${b.textContent}|${b.getAttribute('aria-label') ?? ''}|${b.getAttribute('data-look')}`))

  it('as an app starts (the camera on, the rest off): Camera, Photo and Video on one line, the camera the one main button', () => {
    render(<AddSnap />)
    expect(ways()).toEqual([['Camera|Double camera photo|main', 'Photo||second', 'Video||second']])
  })
  it('without the camera: Photo and Video, side by side, neither the main button', () => {
    configure({ ...base, features: { doubleCamera: false } })
    render(<AddSnap />)
    expect(ways()).toEqual([['Photo||second', 'Video||second']])
  })
  it('with the camera, carousels and voice: three on one line, the camera leading as the one main button', () => {
    configure({ ...base, features: { doubleCamera: true, carousels: true, voiceSnaps: true } })
    render(<AddSnap />)
    expect(ways()).toEqual([['Camera|Double camera photo|main', 'Photos|Share one or more photos or videos|second', 'Voice|Voice note|second']])
  })
  it('four ways do not fit one line on a phone with their words whole, so they are two lines of two', () => {
    configure({ ...base, features: { doubleCamera: true, voiceSnaps: true } })
    render(<AddSnap />)
    expect(ways()).toEqual([['Camera|Double camera photo|main', 'Photo||second'], ['Video||second', 'Voice|Voice note|second']])
  })
  it('the caption box shows where the keyboard is', () => {
    render(<AddSnap />)
    pick(new File(['x'], 'a.jpg', { type: 'image/jpeg' }))
    const box = screen.getByLabelText('Caption')
    expect(box.className).toContain('focus-visible:outline-2')
    expect(box.className).not.toMatch(/(^| )outline-none( |$)/)
  })
})

describe('AddSnap', () => {
  it('opens the picker for one photo or video, then a sheet with a caption and Send', async () => {
    render(<AddSnap />)
    const input = screen.getByLabelText('Choose a photo') as HTMLInputElement
    expect(input.multiple).toBe(false)
    expect(screen.queryByLabelText('Add more photos or videos')).toBeNull()
    expect(input.accept).toBe('image/*')
    expect((screen.getByLabelText('Choose a video') as HTMLInputElement).accept).toBe('video/*')
    pick(new File(['x'], 'a.jpg', { type: 'image/jpeg' }))
    expect(screen.getByRole('dialog', { name: 'New moment' })).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Caption'), { target: { value: 'the view' } })
    vi.mocked(postSnap).mockResolvedValue()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send' })) })
    expect(postSnap).toHaveBeenCalledWith(expect.any(File), 'the view', expect.objectContaining({ composed: false }))
    expect(postSnapItems).not.toHaveBeenCalled()
    // One picture keeps today's large preview, and no strip.
    expect(screen.queryByRole('list', { name: 'Picked' })).toBeNull()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(refresh).toHaveBeenCalled()
  })

  describe('several picked at once, with the carousels option', () => {
    const base = clientConfig()
    beforeEach(() => configure({ ...base, features: { carousels: true } }))
    afterEach(() => configure(base))

    it('the pickers select several: iOS Safari\'s library picker selects many when the input says multiple', () => {
      render(<AddSnap />)
      expect((screen.getByLabelText('Choose photos or videos') as HTMLInputElement).multiple).toBe(true)
      expect((screen.getByLabelText('Choose photos or videos') as HTMLInputElement).accept).toBe('image/*,video/*')
    })

    // One door to the library, never a Photo button beside a Video button: two pickers read as two kinds of post,
    // and nobody could tell which one made a gallery.
    it('offers ONE library picker for photos and videos together, named for sharing one or more', () => {
      render(<AddSnap />)
      expect(screen.getByRole('button', { name: 'Share one or more photos or videos' })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Photo' })).toBeNull()
      expect(screen.queryByRole('button', { name: 'Video' })).toBeNull()
      expect(screen.queryByLabelText('Choose a video')).toBeNull()
    })

    // One line of short words (0.10.0). Before, "Share one or more photos or videos" needed the whole width, so the
    // picker and Voice note were stacked on a phone, and a flex-1 in that column had squashed Voice note to a sliver.
    // The long names stay, as what a screen reader hears.
    it('puts the picker and Voice note on one line, each with a short word and its full name', () => {
      configure({ ...base, features: { carousels: true, voiceSnaps: true } })
      render(<AddSnap />)
      const picker = screen.getByRole('button', { name: 'Share one or more photos or videos' })
      const voice = screen.getByRole('button', { name: 'Voice note' })
      expect(picker.parentElement).toBe(voice.parentElement)
      expect(voice.parentElement!.className).toBe('ss-btn-row mx-[var(--ss-gutter,1rem)]')
      expect([picker.textContent, voice.textContent]).toEqual(['Photos', 'Voice'])
      // The library's button: 48 px tall, so nothing here sets a height or a flex of its own.
      for (const b of [picker, voice]) expect(b.className).toBe('ss-btn')
    })

    // The narrow column of a desktop has room for two short words, not three (2026-12-25).
    it('in a narrow column three ways stand one under another, and two share a line', () => {
      const row = () => screen.getByRole('button', { name: 'Voice note' }).parentElement!.className
      configure({ ...base, features: { doubleCamera: true, carousels: true, voiceSnaps: true } })
      const three = render(<AddSnap stack />)
      expect(row()).toContain('lg:flex-col')
      three.unmount()
      configure({ ...base, features: { doubleCamera: false, carousels: true, voiceSnaps: true } })
      render(<AddSnap stack />)
      expect(row()).not.toContain('lg:flex-col')
    })

    it('takes photos and a video in one pick, as one gallery post', async () => {
      vi.mocked(postSnapItems).mockReset().mockResolvedValue()
      render(<AddSnap />)
      pickMany('Choose photos or videos', files('a.jpg', 'b.mov'))
      expect(screen.getByRole('list', { name: 'Picked' }).querySelectorAll('li')).toHaveLength(2)
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send' })) })
      expect(names()).toEqual(['a.jpg', 'b.mov'])
    })

    it('one picked still sends exactly as a single snap, with the large preview and no strip', async () => {
      vi.mocked(postSnap).mockReset().mockResolvedValue()
      vi.mocked(postSnapItems).mockReset()
      render(<AddSnap />)
      pick(new File(['x'], 'a.jpg', { type: 'image/jpeg' }))
      expect(screen.queryByRole('list', { name: 'Picked' })).toBeNull()
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send' })) })
      expect(postSnap).toHaveBeenCalledWith(expect.any(File), '', expect.objectContaining({ composed: false }))
      expect(postSnapItems).not.toHaveBeenCalled()
    })
    const files = (...names: string[]) => names.map((n) => new File(['x'], n, { type: n.endsWith('.mov') ? 'video/quicktime' : 'image/jpeg' }))
    const pickMany = (label: string, list: File[]) => fireEvent.change(screen.getByLabelText(label), { target: { files: list } })
    const names = () => (vi.mocked(postSnapItems).mock.calls.at(-1)![0] as File[]).map((f) => f.name)

    it('shows them as a strip and sends them as ONE snap, in the order picked', async () => {
      vi.mocked(postSnapItems).mockReset().mockResolvedValue()
      render(<AddSnap />)
      pickMany('Choose photos or videos', files('a.jpg', 'b.jpg', 'c.jpg'))
      const strip = screen.getByRole('list', { name: 'Picked' })
      expect(strip.querySelectorAll('li')).toHaveLength(3)
      expect(screen.getByText('3 in one post. The first one leads.')).toBeInTheDocument()
      fireEvent.change(screen.getByLabelText('Caption'), { target: { value: 'the walk' } })
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send' })) })
      expect(postSnap).not.toHaveBeenCalled()
      expect(postSnapItems).toHaveBeenCalledWith(expect.any(Array), 'the walk', expect.any(Object))
      expect(names()).toEqual(['a.jpg', 'b.jpg', 'c.jpg'])
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    })

    it('removes one and moves one earlier before sending', async () => {
      vi.mocked(postSnapItems).mockReset().mockResolvedValue()
      vi.mocked(postSnap).mockReset()
      render(<AddSnap />)
      pickMany('Choose photos or videos', files('a.jpg', 'b.jpg', 'c.jpg'))
      fireEvent.click(screen.getByRole('button', { name: 'Remove 1 of 3' }))
      fireEvent.click(screen.getByRole('button', { name: 'Move 2 of 2 earlier' }))
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send' })) })
      expect(names()).toEqual(['c.jpg', 'b.jpg'])
    })

    it('adds photos and videos to the open sheet, and keeps at most ten', async () => {
      vi.mocked(postSnapItems).mockReset().mockResolvedValue()
      render(<AddSnap />)
      pickMany('Choose photos or videos', files('a.mov'))
      expect((screen.getByLabelText('Add more photos or videos') as HTMLInputElement).accept).toBe('image/*,video/*')
      pickMany('Add more photos or videos', files(...Array.from({ length: 12 }, (_, i) => `p${i}.jpg`)))
      expect(screen.getByRole('list', { name: 'Picked' }).querySelectorAll('li')).toHaveLength(10)
      expect(screen.getByText('A post holds up to 10. The first 10 are kept.')).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Add more' })).toBeNull()
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send' })) })
      expect(names()[0]).toBe('a.mov')
      expect(names()).toHaveLength(10)
    })

    it('removing down to one goes back to the single picture, sent exactly as before', async () => {
      vi.mocked(postSnap).mockReset().mockResolvedValue()
      vi.mocked(postSnapItems).mockReset()
      render(<AddSnap />)
      pickMany('Choose photos or videos', files('a.jpg', 'b.jpg'))
      fireEvent.click(screen.getByRole('button', { name: 'Remove 2 of 2' }))
      expect(screen.queryByRole('list', { name: 'Picked' })).toBeNull()
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send' })) })
      expect(postSnap).toHaveBeenCalledWith(expect.objectContaining({ name: 'a.jpg' }), '', expect.objectContaining({ composed: false }))
      expect(postSnapItems).not.toHaveBeenCalled()
    })
  })

  it('keeps the sheet and the caption when a send fails, and says so', async () => {
    render(<AddSnap />)
    pick(new File(['x'], 'a.jpg', { type: 'image/jpeg' }))
    fireEvent.change(screen.getByLabelText('Caption'), { target: { value: 'keep me' } })
    vi.mocked(postSnap).mockRejectedValue(new Error('upload failed'))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send' })) })
    expect(screen.getByText('Not sent. Try again.')).toBeInTheDocument()
    expect(screen.getByLabelText('Caption')).toHaveValue('keep me')
  })

  it('Send again after a failed filing files what was already stored, instead of uploading it twice', async () => {
    render(<AddSnap />)
    pick(new File(['x'], 'a.jpg', { type: 'image/jpeg' }))
    vi.mocked(postSnap).mockReset()
    vi.mocked(postSnap).mockImplementationOnce(async (_f, _c, opts) => { opts?.onSent?.({ kind: 'photo', photoId: 'p1' }); throw new Error('filing lost') })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send' })) })
    vi.mocked(postSnap).mockResolvedValueOnce()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send' })) })
    expect(vi.mocked(postSnap).mock.calls[1][2]).toMatchObject({ sent: { kind: 'photo', photoId: 'p1' } })
  })

  it('a different pick starts clean, with nothing stored to reuse', async () => {
    render(<AddSnap />)
    pick(new File(['x'], 'a.jpg', { type: 'image/jpeg' }))
    vi.mocked(postSnap).mockReset()
    vi.mocked(postSnap).mockImplementationOnce(async (_f, _c, opts) => { opts?.onSent?.({ kind: 'photo', photoId: 'p1' }); throw new Error('filing lost') })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send' })) })
    pick(new File(['y'], 'b.jpg', { type: 'image/jpeg' }))
    vi.mocked(postSnap).mockResolvedValueOnce()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send' })) })
    expect(vi.mocked(postSnap).mock.calls[1][2]?.sent).toBeUndefined()
  })

  it('asks for the back camera inside the tap, and sends what the camera composed', async () => {
    render(<AddSnap />)
    expect(screen.queryByRole('button', { name: 'Use it' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Double camera photo' }))
    expect(openStream).toHaveBeenCalledWith('user')
    fireEvent.click(screen.getByRole('button', { name: 'Use it' }))
    expect(screen.getByRole('dialog', { name: 'New moment' })).toBeInTheDocument()
    vi.mocked(postSnap).mockResolvedValue()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send' })) })
    expect(postSnap).toHaveBeenCalledWith(expect.any(File), '', expect.objectContaining({ composed: true }))
  })

  it('falls back to the library when there is no camera to open', () => {
    const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {})
    render(<AddSnap />)
    fireEvent.click(screen.getByRole('button', { name: 'Double camera photo' }))
    fireEvent.click(screen.getByRole('button', { name: 'Choose a photo instead' }))
    expect(click).toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: 'Choose a photo instead' })).toBeNull()
    click.mockRestore()
  })
})

describe('AddSnap with options', () => {
  // The configuration every test starts from, restored after each so the options never leak.
  const base = clientConfig()
  const withOptions = (features: Parameters<typeof configure>[0]['features']) => configure({ ...base, features })
  afterEach(() => configure(base))

  it('with carousels off, a picker that hands over several keeps the first, and sends one picture', async () => {
    configure(base)
    vi.mocked(postSnap).mockReset().mockResolvedValue()
    vi.mocked(postSnapItems).mockReset()
    render(<AddSnap />)
    fireEvent.change(screen.getByLabelText(LIBRARY), { target: { files: [new File(['x'], 'a.jpg', { type: 'image/jpeg' }), new File(['y'], 'b.jpg', { type: 'image/jpeg' })] } })
    expect(screen.queryByRole('list', { name: 'Picked' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Add more' })).toBeNull()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send' })) })
    expect(postSnap).toHaveBeenCalledWith(expect.objectContaining({ name: 'a.jpg' }), '', expect.any(Object))
    expect(postSnapItems).not.toHaveBeenCalled()
  })

  it('offers exactly what 0.1.3 offered with the options off', () => {
    configure(base)
    render(<AddSnap />)
    expect(screen.getByRole('button', { name: 'Double camera photo' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Voice note' })).toBeNull()
    pick(new File(['x'], 'a.jpg', { type: 'image/jpeg' }))
    expect(screen.queryByRole('switch', { name: 'Just us' })).toBeNull()
    expect(screen.queryByLabelText('Tag')).toBeNull()
  })
  it('drops the double camera, offers a voice note, and shows "just us" and the tag picker on the sheet', () => {
    withOptions({ doubleCamera: false, voiceSnaps: true, justUs: true, tags: true })
    render(<AddSnap shares tagChoices={[{ id: 't-first', label: 'First' }]} />)
    expect(screen.queryByRole('button', { name: 'Double camera photo' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Voice note' })).toBeInTheDocument()
    pick(new File(['x'], 'a.jpg', { type: 'image/jpeg' }))
    expect(screen.getByRole('switch', { name: 'Just us' })).toHaveAttribute('aria-checked', 'false')
    expect(screen.getByLabelText('Tag')).toBeInTheDocument()
  })
  it('shows each switch only when its own option is on', () => {
    withOptions({ justUs: true })
    const { unmount } = render(<AddSnap shares tagChoices={[{ id: 't-first', label: 'First' }]} />)
    pick(new File(['x'], 'a.jpg', { type: 'image/jpeg' }))
    expect(screen.getByRole('switch', { name: 'Just us' })).toBeInTheDocument()
    expect(screen.queryByLabelText('Tag')).toBeNull()
    unmount()
    withOptions({ tags: true })
    render(<AddSnap tagChoices={[{ id: 't-first', label: 'First' }]} />)
    pick(new File(['x'], 'a.jpg', { type: 'image/jpeg' }))
    expect(screen.queryByRole('switch', { name: 'Just us' })).toBeNull()
    expect(screen.getByLabelText('Tag')).toBeInTheDocument()
  })
  it('files a photo with "just us" and its tag when they are chosen', async () => {
    withOptions({ justUs: true, tags: true })
    render(<AddSnap shares tagChoices={[{ id: 't-first', label: 'First' }]} />)
    pick(new File(['x'], 'a.jpg', { type: 'image/jpeg' }))
    fireEvent.click(screen.getByRole('switch', { name: 'Just us' }))
    fireEvent.change(screen.getByLabelText('Tag'), { target: { value: 't-first' } })
    vi.mocked(postSnap).mockResolvedValue()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send' })) })
    expect(postSnap).toHaveBeenCalledWith(expect.any(File), '', expect.objectContaining({ extra: { justUs: true, tags: ['t-first'] } }))
  })
  it('records a voice note, shows its length, and sends it as a snap with what was chosen', async () => {
    withOptions({ voiceSnaps: true, justUs: true })
    render(<AddSnap shares languages={['en', 'fr']} />)
    fireEvent.click(screen.getByRole('button', { name: 'Voice note' }))
    fireEvent.click(screen.getByRole('button', { name: 'Done recording' }))
    expect(screen.getByRole('dialog', { name: 'New moment' })).toBeInTheDocument()
    expect(screen.getByText('0:07')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Language'), { target: { value: 'fr' } })
    fireEvent.click(screen.getByRole('switch', { name: 'Just us' }))
    vi.mocked(sendVoiceSnap).mockResolvedValue({} as never)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send' })) })
    expect(sendVoiceSnap).toHaveBeenCalledWith(expect.any(Blob), 7, 'r-heldheld', { caption: '', language: 'fr', justUs: true }, expect.objectContaining({ onNewId: expect.any(Function) }))
    expect(screen.queryByRole('dialog', { name: 'New moment' })).toBeNull()
  })
  it('keeps the sheet and says so when a voice note does not send', async () => {
    withOptions({ voiceSnaps: true })
    render(<AddSnap />)
    fireEvent.click(screen.getByRole('button', { name: 'Voice note' }))
    fireEvent.click(screen.getByRole('button', { name: 'Done recording' }))
    vi.mocked(sendVoiceSnap).mockRejectedValue(new Error('offline'))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send' })) })
    expect(screen.getByText('Not sent. Try again.')).toBeInTheDocument()
  })
  it('offers "just us" only to a person who shares, since anyone else would be refused it', () => {
    withOptions({ justUs: true })
    render(<AddSnap />)
    pick(new File(['x'], 'a.jpg', { type: 'image/jpeg' }))
    expect(screen.queryByRole('switch', { name: 'Just us' })).toBeNull()
  })
  it('forgets a recorded voice note the person closes without sending, so nothing publishes it later', async () => {
    withOptions({ voiceSnaps: true })
    render(<AddSnap />)
    fireEvent.click(screen.getByRole('button', { name: 'Voice note' }))
    fireEvent.click(screen.getByRole('button', { name: 'Done recording' }))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Close' })) })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New moment' })).toBeNull())
    expect(forget).toHaveBeenCalledWith(expect.anything(), 'r-heldheld')
  })
  it('keeps a voice note whose send failed when the sheet is closed, so it is sent on the next visit', async () => {
    withOptions({ voiceSnaps: true })
    render(<AddSnap />)
    fireEvent.click(screen.getByRole('button', { name: 'Voice note' }))
    fireEvent.click(screen.getByRole('button', { name: 'Done recording' }))
    vi.mocked(sendVoiceSnap).mockRejectedValue(new Error('offline'))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send' })) })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Close' })) })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New moment' })).toBeNull())
    expect(forget).not.toHaveBeenCalled()
  })
})
