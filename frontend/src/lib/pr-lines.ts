/**
 * Where a diff's changes fall in a file as analysed. A pull request's line numbers belong to its own base, which may differ from
 * the analysed commit, so each hunk is looked up by its text: as it was before (not yet merged) or after (already merged).
 * A changed line is its number; lines inserted between n and n + 1 are n + 0.5, so only something spanning both contains them.
 * Returns null when no hunk is found.
 */
export function changedLines(patch: string, source: string): number[] | null {
  const hunks: { old: number; lines: string[] }[] = [];
  for (const line of patch.split("\n")) {
    const head = line.match(/^@@ -(\d+)/);
    if (head) hunks.push({ old: +head[1], lines: [] });
    else if (hunks.length && /^[ +-]/.test(line)) hunks[hunks.length - 1].lines.push(line.replace(/\r$/, ""));
  }
  const text = source.split("\n").map(l => l.replace(/\r$/, ""));
  const out: number[] = [];
  let found = false;
  for (const h of hunks) {
    for (const [keep, other] of [["-", "+"], ["+", "-"]]) {
      const block = h.lines.filter(l => l[0] !== other);
      if (!block.length) continue;
      let at = -1;
      for (let i = 0; i + block.length <= text.length; i++)
        if (block.every((l, k) => text[i + k] === l.slice(1)) && (at < 0 || Math.abs(i + 1 - h.old) < Math.abs(at + 1 - h.old))) at = i;
      if (at < 0) continue;
      found = true;
      let n = at;                                             // the number of the last line of the file passed so far
      for (const l of h.lines) {
        if (l[0] === other) out.push(n + 0.5);
        else { n++; if (l[0] === keep) out.push(n); }
      }
      break;
    }
  }
  return found ? out : null;
}
