// The family word filter. Every typed answer, guess and fake goes through it on the server before anyone sees it.
// A blocked answer is quietly replaced with a safe answer from the prompt pack, so the round keeps moving.
// The lists are base64 so the words don't show up in searches of the code. Matching ignores case, accents,
// spacing tricks (letters with spaces between) and common look-alike characters (0 for o, 3 for e, @ for a, $ for s ...).

const decode = (b: string) => (typeof atob === 'function' ? atob(b) : Buffer.from(b, 'base64').toString('utf8')).split(',');
/** Whole words that are never allowed. */
const WORDS = new Set(decode('ZnVjayxzaGl0LGJpdGNoLGJhc3RhcmQsYXNzaG9sZSxkaWNrLGNvY2sscHVzc3ksY3VudCxzbHV0LHdob3JlLHBpc3MsY3JhcCxkYW1uLHByaWNrLHR3YXQsd2Fuayxib2xsb2NrcyxidWdnZXIsYXJzZSxkb3VjaGUsamFja2Fzcyxtb3RoZXJmdWNrZXIsZGlsZG8sYm9uZXIscG9ybixzZXgsc2V4eSxudWRlLG5ha2VkLGJvb2IsYm9vYnMsdGl0cyx0aXR0eSxwZW5pcyx2YWdpbmEsaG9ybnksb3JnYXNtLGN1bSxqaXp6LGJsb3dqb2IsaGFuZGpvYixyYXBlLHJhcGlzdCxtb2xlc3QsbmF6aSxoaXRsZXIsa3lzLHN1aWNpZGUscmV0YXJkLHJldGFyZGVkLGZhZyxmYWdnb3QsZHlrZSx0cmFubnksbmlnZ2VyLG5pZ2dhLGNoaW5rLHNwaWMsa2lrZSx3ZXRiYWNrLGdvb2ssY29vbixiZWFuZXIscGFraSxyYWdoZWFkLHRvd2VsaGVhZA=='));
/** Word starts that are never allowed anywhere inside a word. */
const STEMS = decode('ZnVjayxzaGl0LGJpdGNoLGN1bnQsbmlnZyxmYWdnLHdob3Isc2x1dCxhc3Nob2wsbW90aGVyZg==');
/** Mild words some families allow at a Teen table. */
const MILD = new Set(['crap', 'damn', 'arse', 'bugger', 'bollocks', 'piss', 'sexy']);

const LOOK: Record<string, string> = { '0': 'o', '1': 'i', '!': 'i', '3': 'e', '4': 'a', '@': 'a', '5': 's', '$': 's', '7': 't', '+': 't', '8': 'b', '9': 'g' };

function normal(text: string) {
  return text.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[0-9!@$+]/g, c => LOOK[c] ?? c);
}

/** True when the text holds a blocked word. `teen` lets the mild words through. */
export function blocked(text: string, opts: { teen?: boolean } = {}): boolean {
  const n = normal(text);
  const words = n.split(/[^a-z]+/).filter(Boolean);
  const bad = (w: string) => WORDS.has(w) && !(opts.teen && MILD.has(w));
  if (words.some(w => bad(w) || bad(w.replace(/(.)\1+/g, '$1')) || (w.endsWith('s') && bad(w.slice(0, -1))))) return true;
  const squashed = n.replace(/[^a-z]/g, '');
  if (STEMS.some(s => squashed.includes(s))) return true;
  // Spaced-out letters, one per "word"
  const singles = n.split(/[^a-z]+/).filter(w => w.length === 1).join('');
  return singles.length >= 3 && [...WORDS].some(w => w.length >= 3 && !(opts.teen && MILD.has(w)) && singles.includes(w));
}

/** Tidy a typed answer: no control characters, no runs of spaces, at most `max` characters. */
export function tidy(text: unknown, max: number): string {
  return String(text ?? '').replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}
