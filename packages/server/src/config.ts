import path from 'node:path';

const env = process.env;
const list = (v: string | undefined) => (v ? v.split(',').map(s => s.trim()).filter(Boolean) : []);

export const config = {
  port: Number(env.PORT ?? 2567),
  /** Browser origins allowed to call the HTTP API. Empty means allow any (fine for local dev only). */
  clientOrigins: list(env.CLIENT_ORIGINS),
  dataDir: path.resolve(env.DATA_DIR ?? './data'),
  /** Built client to serve at / (one container for game server and client). Empty: API and WebSocket only. */
  clientDir: env.CLIENT_DIR ? path.resolve(env.CLIENT_DIR) : '',
  /** Accept unsigned "dev:<name>" tokens. Never enable in production. */
  devAuth: env.DEV_AUTH === '1',
  gameId: env.GAME_ID ?? 'living-room-live',
  /** Multiplies every show timer (tests set this low). 1 = normal. */
  pace: Number(env.TABLE_PACE ?? 1),
  launcher: {
    /** Base URL of the launcher API, e.g. https://launcher.example.com/api. Empty: results are kept on disk only (dev). */
    apiUrl: env.LAUNCHER_API_URL ?? '',
    jwksUrl: env.LAUNCHER_JWKS_URL ?? '',
    jwtSecret: env.LAUNCHER_JWT_SECRET ?? '',
    issuer: env.LAUNCHER_ISSUER || undefined,
    audience: env.LAUNCHER_AUDIENCE ?? 'living-room-live',
    /** Shared secret that signs match results and reports sent to the launcher. */
    resultSecret: env.LAUNCHER_RESULT_SECRET ?? '',
  },
  livekit: {
    url: env.LIVEKIT_URL ?? '',
    apiKey: env.LIVEKIT_API_KEY ?? '',
    apiSecret: env.LIVEKIT_API_SECRET ?? '',
  },
};

export type Config = typeof config;
