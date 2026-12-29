import { describe, expect, it } from 'vitest'
import { aiInstruction } from './ai-instruction.js'
import { SNAP_CAPTION_MAX } from './snap-rules.js'

const URL_ = 'https://app.example.com/cowitness'
const browser = aiInstruction({ appName: 'Example', url: URL_ })
const plugin = aiInstruction({ appName: 'Example', url: URL_, postingSkill: 'post-a-moment' })

describe('the words a person gives their AI', () => {
  it('the browser version, word for word', () => {
    expect(browser).toBe(
      'Help me share a moment in Example. Ask me what happened, and ask for a photo, a screenshot or a short video. Write it in my words, under 500 characters. '
      + 'Show me the post, whose name it goes up under, and that it goes to Example. Ask me before you name anyone outside this group. '
      + 'If you are Pluma, run your do-not-contact check before you show me the post. Share it only after I say yes.\n\n'
      + 'Open https://app.example.com/cowitness in the browser where I am signed in. Tap Photos, add the picture or video and the words, and tap Send. Never sign in for me. '
      + 'If you are not sure it posted, look before you try again. If you cannot do this, or the file is too large, give me the words to paste.')
  })
  it('the browser version says nothing about a plugin', () => {
    expect(browser).not.toMatch(/plugin|skill/i)
  })
  it('the plugin version names the skill, stops on a refusal, and gives the browser only when the plugin is missing', () => {
    expect(plugin).toContain('\n\nIf you have the Example plugin, share it with its post-a-moment skill. If the plugin refuses the post, tell me why and stop. If you do not have the plugin, open https://app.example.com/cowitness in the browser where I am signed in. Tap Photos,')
    expect(plugin.match(/browser/g)).toHaveLength(1)
  })
  it.each([['browser', browser], ['plugin', plugin]])('the %s version keeps every limit', (_name, words) => {
    expect(words).toContain(`under ${SNAP_CAPTION_MAX} characters`)
    expect(words).toContain('whose name it goes up under, and that it goes to Example')
    expect(words).toContain('Ask me before you name anyone outside this group.')
    expect(words).toContain('run your do-not-contact check before you show me the post')
    expect(words).toContain('Share it only after I say yes.')
    expect(words).toContain('Never sign in for me.')
    expect(words).toContain('If you are not sure it posted, look before you try again.')
    expect(words).toContain('If you cannot do this, or the file is too large, give me the words to paste.')
    expect(words).not.toMatch(/[\u2013\u2014]/)
  })
  it('names the photo button the screen draws', () => {
    expect(aiInstruction({ appName: 'Example', url: URL_, photosLabel: 'Photo or Video' })).toContain('Tap Photo or Video, add the picture or video')
  })
})
