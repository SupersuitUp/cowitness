import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { CowitnessProvider } from './provider.js'
import { clientConfig } from './config.js'
import { DiscussionSend } from './discussion-controls.js'
import { DEFAULT_THEME, setTheme, useCowitnessTheme } from './theme.js'

function Show() {
  const t = useCowitnessTheme()
  return <p data-testid="t">{`${t.ink} ${t.accent} ${t.serif}`}</p>
}
const send = () => <DiscussionSend busy={false} canSend onSend={() => {}} />

describe('the look, carried by context', () => {
  afterEach(() => { setTheme(DEFAULT_THEME); vi.restoreAllMocks() })

  it('a provider lays its tokens over the defaults, never over another provider\'s', () => {
    render(<>
      <CowitnessProvider config={clientConfig()} theme={{ ink: '#111111', accent: '#222222' }}><Show /></CowitnessProvider>
      <CowitnessProvider config={clientConfig()} theme={{ accent: '#333333' }}><Show /></CowitnessProvider>
    </>)
    const [a, b] = screen.getAllByTestId('t').map((e) => e.textContent)
    expect(a).toBe(`#111111 #222222 ${DEFAULT_THEME.serif}`)
    expect(b).toBe(`${DEFAULT_THEME.ink} #333333 ${DEFAULT_THEME.serif}`)
  })

  it('a part outside any provider draws the defaults', () => {
    render(<>
      <CowitnessProvider config={clientConfig()} theme={{ ink: '#123456' }}><Show /></CowitnessProvider>
      {send()}
    </>)
    expect(screen.getByRole('button', { name: 'Send' })).toHaveStyle({ backgroundColor: 'rgb(26, 26, 26)' })
  })

  it('setTheme (deprecated) still sets, in a browser, the look parts draw outside a provider', () => {
    setTheme({ ink: '#0a0b0c' })
    render(send())
    expect(screen.getByRole('button', { name: 'Send' })).toHaveStyle({ backgroundColor: 'rgb(10, 11, 12)' })
  })

  it('a provider wins over setTheme inside its tree', () => {
    setTheme({ ink: '#0a0b0c' })
    render(<CowitnessProvider config={clientConfig()} theme={{ onInk: '#fefefe' }}>{send()}</CowitnessProvider>)
    expect(screen.getByRole('button', { name: 'Send' })).toHaveStyle({ backgroundColor: 'rgb(26, 26, 26)' })
  })
})
