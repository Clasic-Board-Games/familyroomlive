/** Read a pack: one line per entry, parts split by "|", blank lines and "# headings" skipped. */
export const rows = (pack: string): string[][] => pack.split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#')).map(l => l.split('|').map(x => x.trim()));
