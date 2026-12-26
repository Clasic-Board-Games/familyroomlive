import './style.css';
import './phone.css';
import { devLogin, readLaunchToken, type Me } from './auth.js';
import { DEV_LOGIN } from './config.js';
import { av } from './launcher-av.js';
import { bridge } from './launcher-bridge.js';
import { loadLauncher } from './launcher.js';
import { lastTable, resume } from './net.js';
import { read } from './phone.js';
import { $, toast } from './ui.js';
import * as hub from './hub.js';
import * as table from './table.js';

export type View = 'signin' | 'hub' | 'table';
export function show(v: View) {
  for (const id of ['signin', 'hub', 'table']) $(`#${id}`).classList.toggle('on', id === v);
  document.body.dataset.view = v;
  read();
}

let me: Me | null = null;
export const getMe = () => me!;

/** Go to a table (seat if there's room, else the audience). */
export async function goTable(roomId: string, watch = false) {
  try {
    await table.enter(roomId, watch);
    hub.leave();
    show('table');
  } catch (e: any) {
    toast(e?.message || 'Could not join that table', { error: true });
    goHub();
  }
}

export function goHub() {
  show('hub');
  void hub.enter(me!);
}

async function start(m: Me) {
  me = m;
  av.useAccount(await loadLauncher());
  const join = bridge.takeJoin();
  // A friend's Watch button or a paired TV (Game-Launcher docs/COUCH.md): sit in the audience.
  const watch = bridge.takeWatch();
  // Scanned or invited to another table: go there, not back to the last one.
  if (join && lastTable()?.id !== join) return goTable(join);
  const watching = lastTable()?.watch ?? false;
  const back = await resume();
  if (back) {
    table.adopt(back, watching);
    show('table');
    return;
  }
  if (join) return goTable(join);
  if (watch) return goTable(watch, true);
  goHub();
}

window.addEventListener('auth-expired', () => toast('Your sign-in ran out. Open the game from the launcher again.', { error: true, ms: 8000 }));

const tok = readLaunchToken();
if (tok) void start(tok);
else {
  show('signin');
  if (DEV_LOGIN) {
    $('#signMsg').textContent = 'Dev sign-in: pick any name.';
    const f = $('#devForm'); f.hidden = false;
    const saved = localStorage.getItem('llr-dev-name');
    if (saved) ($('#devName') as HTMLInputElement).value = saved;
    f.addEventListener('submit', async e => {
      e.preventDefault();
      const name = ($('#devName') as HTMLInputElement).value.trim();
      if (!name) return;
      localStorage.setItem('llr-dev-name', name);
      try { await start(await devLogin(name)); } catch (err: any) { toast(err.message, { error: true }); }
    });
  }
}
