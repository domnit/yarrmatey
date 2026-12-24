/** Android browsers a post can be sent to. A web page can't ask which one is
 *  the phone's default, and Chrome keeps a link that names none for itself. */
export const browsers = [
  ['Firefox', 'org.mozilla.firefox'],
  ['Brave', 'com.brave.browser'],
  ['DuckDuckGo', 'com.duckduckgo.mobile.android'],
  ['Edge', 'com.microsoft.emmx'],
  ['Opera', 'com.opera.browser'],
  ['Samsung Internet', 'com.sec.android.app.sbrowser'],
  ['Vivaldi', 'com.vivaldi.browser'],
] as const

/** The address that has Chrome hand a page to another app, or null if it isn't one. */
export function intentLink(link: string, app: string): string | null {
  const m = /^(https?):\/\/(.+)$/i.exec(link)
  if (!m) return null
  const rest = m[2].replace(/#Intent;/gi, '#Intent%3B') // ours is the only one
  return `intent://${rest}#Intent;scheme=${m[1].toLowerCase()};action=android.intent.action.VIEW;category=android.intent.category.BROWSABLE;` +
    `package=${app};S.browser_fallback_url=${encodeURIComponent(link)};end`
}
