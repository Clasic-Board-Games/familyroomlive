import fs from 'node:fs/promises';
import path from 'node:path';
import type { Player } from './auth.js';
import { signBody } from './outbox.js';
import { config } from './config.js';

/** Store a player report and pass it to the launcher (signed, best effort). */
export async function report(from: Player, b: { about?: string; reason?: string; room?: string; recentChat?: unknown[] }) {
  const entry = { at: new Date().toISOString(), room: String(b.room ?? '').slice(0, 60), from: { id: from.id, name: from.name }, about: String(b.about ?? '').slice(0, 60), reason: String(b.reason ?? '').slice(0, 500), recentChat: Array.isArray(b.recentChat) ? b.recentChat.slice(-20) : [] };
  await fs.mkdir(config.dataDir, { recursive: true });
  await fs.appendFile(path.join(config.dataDir, 'reports.jsonl'), JSON.stringify(entry) + '\n');
  if (!config.launcher.apiUrl || !config.launcher.resultSecret) return;
  const body = JSON.stringify(entry);
  await fetch(`${config.launcher.apiUrl.replace(/\/+$/, '')}/v1/reports`, { method: 'POST', body, headers: { 'content-type': 'application/json', 'x-game-id': config.gameId, 'x-game-signature': signBody(body, config.launcher.resultSecret) }, signal: AbortSignal.timeout(8000) }).catch(() => {});
}
