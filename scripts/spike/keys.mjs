// EXPERIMENTAL (A1.2b spike, never merged): per-run secrets, generated locally, never committed or reused.
import { randomBytes } from 'node:crypto'
import { exportJWK, generateKeyPair } from 'jose'

/** Fresh signing and cookie keys for one run: never committed, never reused. */
export async function freshKeys() {
  const { privateKey } = await generateKeyPair('RS256', { extractable: true })
  const jwk = { ...(await exportJWK(privateKey)), use: 'sig', alg: 'RS256', kid: randomBytes(8).toString('hex') }
  return { ORBIT_SPIKE_JWKS: JSON.stringify({ keys: [jwk] }), ORBIT_SPIKE_COOKIE_KEYS: randomBytes(32).toString('base64url') }
}

/** A one-run access code for the experimental login shortcut (192 bits), shown only to the operator. */
export const shortcutCode = () => randomBytes(24).toString('base64url')
