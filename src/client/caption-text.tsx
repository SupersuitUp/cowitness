'use client'
import { Fragment, type CSSProperties } from 'react'
import { captionPieces, type CaptionLink } from '../caption-links.js'

/** A caption with its linked words. Every place the package draws a caption uses this, so no view shows the words unlinked. */
export function CaptionText({ caption, links, className, style }: { caption: string; links?: CaptionLink[]; className?: string; style?: CSSProperties }) {
  return (
    <p className={className} style={style}>
      {captionPieces(caption, links).map((p, i) => p.url
        ? <a key={i} href={p.url} target="_blank" rel="noreferrer noopener" style={{ textDecoration: 'underline', textUnderlineOffset: 3 }}>{p.text}</a>
        : <Fragment key={i}>{p.text}</Fragment>)}
    </p>
  )
}
