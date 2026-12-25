import { LIBRARY_THEME, streaksOf } from '@supersuit/cowitness'
import { Home } from './home'
import { Options } from './options'

export const dynamic = 'force-dynamic'

// A server component using the plain entry, rendering the client screens beneath it: the default
// screens, then the same screens with every option on, then the screens in the component library's look, which this
// server component takes from the plain entry and hands to the client (0.10.0).
export default function Page() {
  const s = streaksOf([], new Date(), ['a', 'b'])
  return <main><p>{s.together.count} days together</p><Home /><Options /><Home theme={LIBRARY_THEME} waiting /></main>
}
