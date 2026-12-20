// A fragment keeps the invitation out of HTTP request targets and referrers.
// Only the registration POST needs the code.
const prefix = '#signup?'
export function inviteLink(code: string, origin = location.origin) {
  return new URL('/' + prefix + new URLSearchParams({ invite: code }), origin).href
}
export function isSignupLink() {
  return location.hash.startsWith(prefix)
}
export function takeInvitation() {
  if (!isSignupLink()) return
  const hash = location.hash
  history.replaceState(history.state, '', location.pathname + location.search)
  const code = new URLSearchParams(hash.slice(prefix.length)).get('invite') ?? ''
  // Invalid fragments still open the form with a blank, editable field.
  return /^[a-f0-9]{8}(-[a-f0-9]{8}){3}$/i.test(code) ? code : ''
}
