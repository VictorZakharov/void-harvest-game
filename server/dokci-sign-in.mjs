// Sign-in through Dokci (its contract: dokci docs/operations/app-sign-in.md, ADR 0134), so the game has no Google
// client or secret of its own: the same check as marigold-mehndi's server/dokci-sign-in.mjs. /auth/signin sends the
// browser to Dokci with a random `state`, kept in the __Host-vh_signin cookie of the browser that started it; Dokci
// signs the visitor in with Google and comes back to /auth/dokci with a short-lived ES256 token (or an error code) and
// that state. The token is checked here, against Dokci's published keys: signature, issuer, audience (this site's
// exact origin, so a preview's token never works on production), its age, `nonce` = the state, and `jti` used once.
// Optional: without SIGN_IN_ORIGIN there is no sign-in, and the game keeps trophies in the browser alone.
import { createPublicKey, randomBytes, timingSafeEqual, verify } from 'node:crypto'

export const callbackPath = '/auth/dokci'
export const stateCookie = '__Host-vh_signin'
export const stateLifetimeSeconds = 600
const tokenType = 'dokci-sign-in+jwt'
const maxAgeSeconds = 120
const skewSeconds = 30
const keysLifetimeMs = 5 * 60_000
const errors = {
  access_denied: 'Sign-in was cancelled.',
  browser_mismatch: 'This sign-in was started in another browser. Please start again here.',
  busy: 'Sign-in is busy right now. Please try again in a minute.',
}

const same = (a, b) => {
  if (typeof a !== 'string' || typeof b !== 'string') return false
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y) // bytes, not characters: a non-ASCII state can't throw
}
const part = (text) => JSON.parse(Buffer.from(text, 'base64url').toString('utf8'))

export function createDokciSignIn(settings, fetcher = fetch) {
  const issuer = settings.SIGN_IN_ORIGIN
  if (!issuer) return null
  if (!/^https:\/\/[a-z0-9.-]+$/.test(issuer) && settings.SIGN_IN_ALLOW_HTTP !== '1')
    throw new Error('SIGN_IN_ORIGIN must be an https origin, such as https://dokci.wellscoped.dev')
  // An unknown kid fetches the keys again, at most this often (so made-up kids can't make us hammer Dokci)
  const keysRefetchMs = Number(settings.SIGN_IN_KEYS_REFETCH_MS || 30_000)
  const seen = new Map()
  let keys = new Map()
  let keysAt = 0
  let keysFailedAt = -Infinity
  let keysPending

  async function loadKeys() {
    const response = await fetcher(issuer + '/api/v1/app-sign-in/keys', { signal: AbortSignal.timeout(10_000) })
    if (!response.ok) throw new Error('Dokci keys answered ' + response.status)
    const set = await response.json()
    keys = new Map(
      (set.keys || [])
        .filter((jwk) => jwk.kty === 'EC' && jwk.crv === 'P-256' && typeof jwk.kid === 'string')
        .map((jwk) => [jwk.kid, createPublicKey({ key: { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y }, format: 'jwk' })]),
    )
    keysAt = Date.now()
  }

  /**
   * The key for `kid`: cached for 5 minutes, refetched for an unknown kid at most every 30 s. While Dokci's keys
   * don't answer, the last ones stay and the next try waits 30 s (no fetch for every request).
   */
  async function key(kid) {
    const age = Date.now() - keysAt
    if ((age > keysLifetimeMs || (!keys.has(kid) && age > keysRefetchMs)) && Date.now() - keysFailedAt > keysRefetchMs) {
      keysPending ??= loadKeys()
        .catch((error) => {
          console.error('Dokci keys unavailable:', error.message)
          keysFailedAt = Date.now()
        })
        .finally(() => (keysPending = undefined))
      await keysPending
    }
    return keys.get(kid)
  }

  /** The token's claims if Dokci signed it for this origin and this state, just now and only once; else null. */
  async function check(token, origin, state) {
    const pieces = String(token).split('.')
    if (pieces.length !== 3) return null
    let header, claims
    try {
      header = part(pieces[0])
      claims = part(pieces[1])
    } catch {
      return null
    }
    if (!header || typeof header !== 'object' || !claims || typeof claims !== 'object') return null
    if (header.alg !== 'ES256' || header.typ !== tokenType || typeof header.kid !== 'string') return null
    const publicKey = await key(header.kid)
    if (!publicKey) return null
    const signed = verify(
      'sha256',
      Buffer.from(pieces[0] + '.' + pieces[1]),
      { key: publicKey, dsaEncoding: 'ieee-p1363' },
      Buffer.from(pieces[2], 'base64url'),
    )
    const now = Date.now() / 1000
    for (const [id, expires] of seen) if (expires < now) seen.delete(id)
    if (
      !signed ||
      claims.iss !== issuer ||
      claims.aud !== origin ||
      claims.idp !== 'google' ||
      !same(claims.nonce, state) ||
      typeof claims.sub !== 'string' ||
      typeof claims.email !== 'string' ||
      claims.email_verified !== true ||
      !(claims.exp > now) ||
      !(claims.iat <= now + skewSeconds && now - claims.iat <= maxAgeSeconds + skewSeconds) ||
      typeof claims.jti !== 'string' ||
      seen.has(claims.jti)
    )
      return null
    seen.set(claims.jti, now + maxAgeSeconds + skewSeconds)
    return claims
  }

  return {
    /** Where to send the browser, and the state to keep in its cookie. `next` is the path to land on afterwards. */
    start(origin, next) {
      const state = randomBytes(32).toString('base64url')
      const back = new URL(callbackPath, origin)
      back.searchParams.set('next', next)
      const location = new URL(issuer + '/api/v1/app-sign-in/google')
      location.search = new URLSearchParams({ return_to: back.href, state }).toString()
      return { location: location.href, state }
    },
    /** -> { email, sub } for a checked sign-in, or { error } with a message fit to show. */
    async finish(origin, params, cookieState) {
      const state = params.get('state')
      if (!cookieState || !same(state, cookieState))
        return { error: 'This sign-in was started in another browser, or it has expired. Please start again.' }
      const failure = params.get('dokci_sign_in_error')
      if (failure) return { error: errors[failure] || 'Sign-in did not work. Please try again.' }
      let claims
      try {
        claims = await check(params.get('dokci_sign_in'), origin, state)
      } catch (error) {
        console.error('Dokci sign-in could not be checked:', error.message)
        return { error: 'Sign-in could not be confirmed. Please try again.' }
      }
      if (!claims) return { error: 'Sign-in could not be confirmed. Please start again.' }
      return { email: claims.email, sub: claims.sub }
    },
  }
}
