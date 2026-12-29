'use client'

import '@supersuit/components/button/styles.css'
import '@supersuit/components/row/styles.css'
import { Button } from '@supersuit/components/button'
import { Row, RowList } from '@supersuit/components/row'
import { useRef, useState } from 'react'
import { aiInstruction } from '../ai-instruction.js'
import { PHOTO_LABEL, PHOTOS_LABEL, VIDEO_LABEL } from '../share-labels.js'
import { BottomSheet } from './bottom-sheet.js'
import { clientConfig, clientFeatures } from './config.js'
import { ChatIcon } from './icons.js'
import { fieldOn, useCowitnessTheme } from './theme.js'

// One more way to share: the person copies a short instruction and pastes it into the AI they use. The AI writes the
// post, shows it and waits for their yes, and it goes up as the person's own moment. Nothing is sent from here and no
// key is made. Drawn only when the app gives `config.ai`; the home draws it only for a person who may share.
export function ShareViaAi() {
  const [open, setOpen] = useState(false)
  if (!clientConfig().ai) return null
  return (
    <>
      <RowList look="card"><Row title="Share via your AI" second="It writes the post. You say yes." lead={{ icon: <ChatIcon /> }} end={{ chevron: true }} onClick={() => setOpen(true)} /></RowList>
      {open && <BottomSheet title="Share via your AI" onClose={() => setOpen(false)}><Instruction /></BottomSheet>}
    </>
  )
}

// Mounted only while the sheet is open, after a tap, so the page's own address is always there to read.
function Instruction() {
  const theme = useCowitnessTheme()
  const { ai, pageBase } = clientConfig()
  const text = useRef<HTMLParagraphElement>(null)
  const [state, setState] = useState<'idle' | 'copied' | 'refused'>('idle')
  if (!ai) return null
  const words = aiInstruction({
    appName: ai.appName, url: `${window.location.origin}${pageBase}`, postingSkill: ai.postingSkill,
    photosLabel: clientFeatures().carousels ? PHOTOS_LABEL : `${PHOTO_LABEL} or ${VIDEO_LABEL}`,
  })
  const copy = async () => {
    try {
      // Absent on a page not served over https; that throws here and is answered as a refusal is.
      await navigator.clipboard.writeText(words)
    } catch {
      if (text.current) window.getSelection()?.selectAllChildren(text.current)
      setState('refused')
      return
    }
    setState('copied')
    ai.onCopied?.()
  }
  return (
    <>
      <p className="mt-2 text-[16px] leading-snug" style={{ color: theme.muted }}>Paste this into the AI you use, such as Claude, Codex or Pluma. It shows you the post before it shares.</p>
      <div role="group" aria-label="The words to copy" className="my-4 rounded-2xl p-3.5" style={{ backgroundColor: fieldOn(theme), border: `1px solid ${theme.hairline}` }}>
        <p ref={text} className="whitespace-pre-wrap text-[17px] leading-snug [overflow-wrap:anywhere]" style={{ color: theme.ink, userSelect: 'text', WebkitUserSelect: 'text' }}>{words}</p>
      </div>
      <Button look="main" size="large" wide onClick={() => { void copy() }}>{state === 'copied' ? 'Copied' : 'Copy'}</Button>
      {/* In the page before the tap, so a screen reader hears it change. The button already shows "Copied" to the eye. */}
      <p role="status" className={state === 'refused' ? 'mt-3 text-center text-[15px]' : 'sr-only'} style={{ color: theme.ink }}>
        {state === 'copied' ? 'Copied' : state === 'refused' ? 'Could not copy. The words are selected, so you can copy them yourself.' : ''}
      </p>
    </>
  )
}
