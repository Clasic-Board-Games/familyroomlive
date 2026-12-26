// Phones get their own table screens (phone.css): one slim bar with everyone in it, and the rest of the screen for the
// game. A phone held sideways or a fold phone opened up is wider than a small window, so width alone can't tell.
import { bridge } from './launcher-bridge.js';

const small = matchMedia('(max-width: 760px), (max-height: 520px), ((pointer: coarse) and (max-width: 1000px))');
let onSwitch: () => void = () => {};
let width = 0;

export const isPhone = () => small.matches && !bridge.isTv;
/** Held sideways: the bar moves to the left edge, and the buttons go beside the board. */
export const isSideways = () => document.body.classList.contains('land');

const typing = () => !!document.activeElement?.matches('input:not([type=range])');

/** Look again: the window, the launcher or the screen we're on changed. */
export function read() {
  const b = document.body.classList, was = `${b.contains('phone')}${b.contains('land')}`;
  // An on-screen keyboard can make an upright window wider than it is tall. That isn't the phone turning over.
  const keyboard = typing() && innerWidth === width;
  if (!keyboard) b.toggle('land', isPhone() && innerWidth > innerHeight * 1.1);
  width = innerWidth;
  b.toggle('phone', isPhone());
  bridge.setMenu(isPhone() && document.body.dataset.view === 'table');
  // The launcher floats its own buttons over the corners of small phones, unless it leaves them to our menu.
  b.toggle('corners', isPhone() && bridge.inLauncher && !bridge.ownMenu);
  b.toggle('corners-low', b.contains('corners') && Math.min(innerWidth, innerHeight) < 600);
  if (was !== `${b.contains('phone')}${b.contains('land')}`) onSwitch();
}

/** Keep the body's classes right, and say when the layout switches. */
export function watchPhone(fn: () => void) {
  onSwitch = fn;
  small.addEventListener('change', read);
  addEventListener('resize', read);
  bridge.onChange(read);
  read();
}
