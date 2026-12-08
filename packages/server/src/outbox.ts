import { createHmac } from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from './config.js';
import type { MatchResult } from './results.js';

/** Signature header value: "t=<unix seconds>,v1=<hex HMAC-SHA256 of `${t}.${body}`>". */
export function signBody(body: string, secret: string, t = Math.floor(Date.now() / 1000)) {
  const v1 = createHmac('sha256', secret).update(`${t}.${body}`).digest('hex');
  return `t=${t},v1=${v1}`;
}

interface Entry { result: MatchResult; attempts: number; nextAt: number; firstAt: number; lastError?: string }

export interface DeliveryReply {
  matchId: string;
  /** Rating changes the launcher computed, if it returned them. */
  ratings?: { playerId: string; ladder: string; before: number; after: number; overallBefore?: number; overallAfter?: number }[];
}

const MAX_AGE_MS = 7 * 24 * 3600 * 1000;
const backoff = (n: number) => Math.min(3600_000, 5000 * 2 ** n);

/**
 * Durable outbox for match results. Each result is written to disk before any network call, then posted to the
 * launcher until it answers 2xx (or 409, meaning it already has the match). Survives restarts.
 */
export class Outbox extends EventEmitter {
  private dir: string;
  private timer: NodeJS.Timeout | null = null;
  private busy = false;

  constructor(private opts = { dataDir: config.dataDir, apiUrl: config.launcher.apiUrl, secret: config.launcher.resultSecret }) {
    super();
    this.dir = path.join(opts.dataDir, 'outbox');
  }

  async start(intervalMs = 2000) {
    await fs.mkdir(this.dir, { recursive: true });
    await fs.mkdir(path.join(this.opts.dataDir, 'sent'), { recursive: true });
    await fs.mkdir(path.join(this.opts.dataDir, 'failed'), { recursive: true });
    this.timer = setInterval(() => void this.flush(), intervalMs);
    void this.flush();
  }

  stop() { if (this.timer) clearInterval(this.timer); }

  async enqueue(result: MatchResult) {
    const e: Entry = { result, attempts: 0, nextAt: 0, firstAt: Date.now() };
    const file = path.join(this.dir, `${result.matchId}.json`);
    await fs.writeFile(file + '.tmp', JSON.stringify(e));
    await fs.rename(file + '.tmp', file);
    void this.flush();
  }

  async pending(): Promise<number> {
    return (await fs.readdir(this.dir)).filter(f => f.endsWith('.json')).length;
  }

  async flush() {
    if (this.busy) return;
    this.busy = true;
    try {
      for (const f of (await fs.readdir(this.dir)).filter(f => f.endsWith('.json'))) {
        const file = path.join(this.dir, f);
        let e: Entry;
        try { e = JSON.parse(await fs.readFile(file, 'utf8')); } catch { continue; }
        if (e.nextAt > Date.now()) continue;
        await this.deliver(file, e);
      }
    } finally { this.busy = false; }
  }

  private async deliver(file: string, e: Entry) {
    const { apiUrl, secret, dataDir } = this.opts;
    const move = (to: 'sent' | 'failed') => fs.rename(file, path.join(dataDir, to, path.basename(file)));
    if (!apiUrl || !secret) {
      // No launcher configured (local play): keep the record and stop retrying.
      await move('sent');
      this.emit('delivered', { matchId: e.result.matchId } satisfies DeliveryReply);
      return;
    }
    const body = JSON.stringify(e.result);
    let retry = true;
    try {
      const res = await fetch(`${apiUrl.replace(/\/$/, '')}/v1/matches`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': e.result.matchId, 'x-game-signature': signBody(body, secret), 'x-game-id': e.result.game },
        body, signal: AbortSignal.timeout(15000),
      });
      if (res.ok || res.status === 409) {
        const reply = (await res.json().catch(() => ({}))) as DeliveryReply;
        await move('sent');
        this.emit('delivered', { ...reply, matchId: e.result.matchId });
        return;
      }
      e.lastError = `HTTP ${res.status}: ${(await res.text().catch(() => '')).slice(0, 300)}`;
      retry = res.status >= 500 || [408, 425, 429].includes(res.status);
    } catch (err) {
      e.lastError = String((err as Error).message ?? err);
    }
    e.attempts++;
    if (!retry || Date.now() - e.firstAt > MAX_AGE_MS) {
      console.error(`[outbox] giving up on ${e.result.matchId}: ${e.lastError}`);
      await fs.writeFile(file, JSON.stringify(e));
      await move('failed');
      this.emit('failed', e.result.matchId, e.lastError);
      return;
    }
    e.nextAt = Date.now() + backoff(e.attempts);
    console.warn(`[outbox] ${e.result.matchId} attempt ${e.attempts} failed (${e.lastError}); retrying in ${Math.round(backoff(e.attempts) / 1000)}s`);
    await fs.writeFile(file, JSON.stringify(e));
  }
}

export const outbox = new Outbox();
