const env = import.meta.env;
const loc = window.location;
/** Where the game is served from, e.g. "/play/living-room-live/" behind the launcher, or "/" on its own. */
const BASE = env.BASE_URL.replace(/\/$/, '');
const wsOrigin = `${loc.protocol === 'https:' ? 'wss' : 'ws'}://${loc.host}`;

/**
 * Game server WebSocket URL. Default: in dev, the same host on port 2567; in a build, the page's own origin plus
 * the base path, because the game server also serves the client (one container behind the launcher's proxy).
 */
export const SERVER_WS: string = env.VITE_SERVER_URL || (env.DEV ? `${wsOrigin.replace(/:\d+$/, '')}:2567` : wsOrigin + BASE);
export const SERVER_HTTP: string = SERVER_WS.replace(/^ws/, 'http');
/** Launcher API base. Default: in dev, the dev launcher on port 4000; in a build, same-origin /api. */
export const LAUNCHER_API: string = env.VITE_LAUNCHER_API || (env.DEV ? `${loc.protocol}//${loc.hostname}:4000` : `${loc.origin}/api`);
/** Show a name box when there is no launcher token (dev launcher only). */
export const DEV_LOGIN: boolean = env.VITE_DEV_LOGIN === '1' || (env.DEV && env.VITE_DEV_LOGIN !== '0');
export const GAME_ID = 'living-room-live';
