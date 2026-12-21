const LETTERS: Record<string, string> = { ø: 'o', ł: 'l', æ: 'ae', œ: 'oe', ß: 'ss', đ: 'd', '’': '', "'": '' }
/** One letter as it is typed on a plain keyboard: Räikkönen is found by "raikkonen". */
const plain = (ch: string) => { const c = ch.toLowerCase(); return LETTERS[c] ?? c.normalize('NFD').replace(/\p{M}/gu, '') }
export const fold = (s: string) => Array.from(s, plain).join('')
export const wordsOf = (s: string) => fold(s).split(/[^a-z0-9]+/).filter(Boolean)

/** How well a typed word fits a word: 3 the whole word, 2 its beginning, 0 not at all. */
export const fit = (typed: string, word: string) => word === typed ? 3 : word.startsWith(typed) ? 2 : 0
export const best = (typed: string, words: string[]) => { let b = 0; for (const w of words) { const f = fit(typed, w); if (f > b) b = f; if (b === 3) break } return b }

/** A text in pieces, those that were typed marked. */
export function marked(text: string, typed: string[]): { s: string; on: boolean }[] {
  const out: { s: string; on: boolean }[] = []
  for (const part of text.split(/([\s\-–·,.()]+)/)) {
    const f = fold(part), hit = f ? typed.filter(t => f.startsWith(t)).sort((a, b) => b.length - a.length)[0] : undefined
    if (!hit) { out.push({ s: part, on: false }); continue }
    let n = 0, got = 0
    const letters = Array.from(part)
    while (n < letters.length && got < hit.length) got += plain(letters[n++]).length
    out.push({ s: letters.slice(0, n).join(''), on: true }, { s: letters.slice(n).join(''), on: false })
  }
  return out.filter(p => p.s)
}

/** Letters to change, add, drop or swap to get from one word to the other; stops counting past `most`. */
export function slips(a: string, b: string, most: number): number {
  if (Math.abs(a.length - b.length) > most) return most + 1
  let before: number[] = [], last = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], before[j - 2] + 1)
    }
    before = last; last = row
  }
  return last[b.length]
}
