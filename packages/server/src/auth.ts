import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';
import { config } from './config.js';

/** A signed-in player, as vouched for by the launcher. */
export interface Player { id: string; name: string; fam: string | null; kid: boolean; /** A paired TV: it only shows the table. */ tv: boolean; /** On a one-night guest pass. */ guest: boolean }

let jwks: ReturnType<typeof createRemoteJWKSet> | null = null;

function clean(name: unknown, fallback: string) {
  const s = String(name ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 24);
  return s || fallback;
}

/**
 * Check a launcher-issued player token (JWT). Required claims: sub (stable player id), name, exp, aud.
 * See docs/launcher-sync.md, "Player tokens".
 */
export async function verifyPlayerToken(token: string | undefined): Promise<Player> {
  if (!token) throw new Error('Sign in through the launcher first');
  if (config.devAuth && token.startsWith('dev:')) {
    const name = clean(token.slice(4), 'Player');
    return { id: 'dev-' + name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name, fam: 'dev', kid: /kid/i.test(name), tv: /^tv\b/i.test(name), guest: /^guest\b/i.test(name) };
  }
  const opts = { audience: config.launcher.audience, issuer: config.launcher.issuer, clockTolerance: 30 };
  let payload: JWTPayload;
  if (config.launcher.jwksUrl) {
    jwks ??= createRemoteJWKSet(new URL(config.launcher.jwksUrl));
    ({ payload } = await jwtVerify(token, jwks, opts));
  } else if (config.launcher.jwtSecret) {
    ({ payload } = await jwtVerify(token, new TextEncoder().encode(config.launcher.jwtSecret), { ...opts, algorithms: ['HS256'] }));
  } else {
    throw new Error('Server has no launcher key configured (set LAUNCHER_JWKS_URL or LAUNCHER_JWT_SECRET)');
  }
  if (!payload.sub) throw new Error('Token has no player id');
  const fam = (payload as any).fam;
  return { id: payload.sub, name: clean(payload.name ?? (payload as any).preferred_username, 'Player'), fam: fam == null ? null : String(fam), kid: (payload as any).role === 'kid' || (payload as any).kid === true, tv: (payload as any).role === 'tv', guest: (payload as any).role === 'guest' };
}

export const bearer = (h: string | undefined) => (h?.startsWith('Bearer ') ? h.slice(7) : undefined);
