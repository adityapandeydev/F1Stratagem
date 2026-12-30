import { useState } from 'react'
import type { Records } from '../api/types/records'
import { TEAM_TONE } from '../analysis/picked'
import { Segments } from '../championship/Segments'
import { fmt } from '../championship/standings'
import { recordQuickest } from '../methods/history'
import { sheet } from '../share/sheet'
import { Card } from '../ui/Card'
import { Method } from '../ui/Method'
import { tip } from '../ui/tip'
import { useWidth } from '../ui/width'
import { named, short, tint, type Kind } from './figures'

const WORDS: Record<string, string> = { wins: 'Wins', podiums: 'Podiums', poles: 'Poles', points: 'Points' }
const SAID: Record<number, string> = { 10: 'ten', 25: 'twenty-five', 50: 'fifty', 75: 'seventy-five', 100: 'a hundred', 150: 'a hundred and fifty', 200: 'two hundred', 300: 'three hundred' }

/** The quickest to every number of wins, podiums, poles or finishes in the points, counted in starts. */
export function Quickest({ kind, all }: { kind: Kind; all: Records['quickest'] }) {
  const options = all.map(q => WORDS[q.counted]), [want, set] = useState(options[0]), q = all.find(x => WORDS[x.counted] === want) ?? all[0]
  const [el, W] = useWidth<HTMLDivElement>(260, 1560, 2), phone = W < 560, H = phone ? 340 : 518, L = 38, of = kind === 'drivers' ? 'starts' : 'races'
  const what = q.counted === 'points' ? kind === 'drivers' ? 'finishes in the points' : 'cars in the points' : q.counted, n = q.best.length, far = Math.max(...q.careers.map(c => c.all))
  const X = (s: number) => L + s / far * (W - L - 6), Y = (v: number) => H - 26 - v / (n * 1.05) * (H - 46)
  const line = (c: Records['quickest'][number]['careers'][number]) => `M${X(0)} ${Y(0)}L${c.starts.map((s, i) => `${X(s).toFixed(1)} ${Y(i + 1).toFixed(1)}`).join('L')}L${X(c.all).toFixed(1)} ${Y(c.starts.length).toFixed(1)}`
  // the thick line, one piece for every career that was the quickest for a while
  const pieces: { of: number; pts: string[] }[] = []
  q.best.forEach((b, i) => { const p = `${X(q.careers[b].starts[i]).toFixed(1)} ${Y(i + 1).toFixed(1)}`, l = pieces[pieces.length - 1]
    if (l?.of === b) l.pts.push(p); else pieces.push({ of: b, pts: [l ? l.pts[l.pts.length - 1] : `${X(0)} ${Y(0)}`, p] }) })
  // the words of a mark stand where the thick line leaves most room, beside it or under it
  const thick = pieces.flatMap(p => p.pts.map(x => x.split(' ').map(Number))).flatMap(([x, y], i, l) => { const [a, b] = l[i - 1] ?? [x, y], k = Math.ceil(Math.hypot(x - a, y - b) / 5) || 1; return Array.from({ length: k }, (_, j) => [a + (x - a) * (j + 1) / k, b + (y - b) * (j + 1) / k]) })
  const taken: number[][] = [], room = (x: number, y: number, w: number) => ([[-18, -6, 'end'], [20, 14, 'start'], [-18, -30, 'end'], [-8, 26, 'start']] as const).map(([dx, dy, anchor]) => { const l = anchor === 'end' ? x + dx - w : x + dx
    return { dx, dy, anchor, bad: thick.filter(([a, b]) => a > l - 4 && a < l + w + 4 && b > y + dy - 14 && b < y + dy + 22).length + (l < L || l + w > W ? 1e3 : 0) } }).sort((a, b) => a.bad - b.bad)[0]
  /** Whether no words stand there yet; from then on these do. */
  const free = (l: number, t: number, w: number) => { const b = [l - 4, t - 14, l + w + 4, t + 22], ok = !taken.some(k => b[0] < k[2] && k[0] < b[2] && b[1] < k[3] && k[1] < b[3]); if (ok) taken.push(b); return ok }
  const top = q.marks[q.marks.length - 1], grid = q.marks.filter((m, i) => i > 0 || q.marks.length < 4), across = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000].find(s => far / s <= (phone ? 4 : 6))!
  return <Card eyebrow={kind === 'drivers' ? 'Fewest starts' : 'Fewest races'} title={top ? `The quickest way to ${SAID[top] ?? fmt(top)} ${what}` : `The quickest to every number of ${what}`} className="flex flex-col [&>[data-notes]]:mt-auto [&>[data-notes]]:pt-4 upto-700:[&>.card-head]:grid"
    actions={<Segments label="Count" options={options} value={WORDS[q.counted]} change={set}/>}
    table={sheet(q.best, { Number: (_, i) => i + 1, Counted: () => what, Quickest: b => named(kind, q.careers[b].person), [kind === 'drivers' ? 'Starts' : 'Races']: (b, i) => q.careers[b].starts[i] })}>
    <div ref={el} className="mb-2"><svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} className="block overflow-visible [&_text]:fill-muted [&_text]:text-[12px]" role="img" aria-label={`The fewest ${of} to every number of ${what}`}>
      {grid.map(v => <g key={v}><path d={`M${L} ${Y(v)}H${W}`} className="stroke-line"/><text x={L - 10} y={Y(v) + 4} textAnchor="end">{fmt(v)}</text></g>)}
      {Array.from({ length: Math.floor(far / across) + 1 }, (_, i) => i * across).map(v => <text key={v} x={X(v)} y={H - 4} textAnchor="middle">{fmt(v)}</text>)}
      {q.careers.map(c => <path key={c.person.id} d={line(c)} fill="none" className={`${TEAM_TONE} stroke-(--c)`} style={tint(kind, c.person)} strokeOpacity=".36" strokeWidth="1.6" strokeLinejoin="round"
        {...tip({ who: named(kind, c.person), rows: [[WORDS[q.counted] === 'Points' ? 'In the points' : WORDS[q.counted], fmt(c.starts.length)], [kind === 'drivers' ? 'Starts' : 'Races', fmt(c.all)]] })}/>)}
      {pieces.map((p, i) => { const c = q.careers[p.of]; return <g key={i} className={TEAM_TONE} style={tint(kind, c.person)} fill="none" strokeLinecap="round" strokeLinejoin="round" {...tip({ who: named(kind, c.person), text: `The quickest to ${numbers(q.best, p.of)} ${what}` })}>
        <path d={`M${p.pts.join('L')}`} className="stroke-(--c)" strokeWidth="9" strokeOpacity=".2"/><path d={`M${p.pts.join('L')}`} className="stroke-(--c)" strokeWidth="3.4"/></g> })}
      {[...q.marks].reverse().map(m => { const c = q.careers[q.best[m - 1]], s = c.starts[m - 1], x = X(s), y = Y(m), words = phone || q.counted === 'points' ? `${fmt(m)} in ${fmt(s)}` : `${fmt(m)} ${what} in ${fmt(s)} ${of}`, wide = Math.max(words.length * 6.4, short(kind, c.person).length * 8), { dx, dy, anchor } = room(x, y, wide), fits = free(anchor === 'end' ? x + dx - wide : x + dx, y + dy, wide)
        return <g key={m} className={TEAM_TONE} style={tint(kind, c.person)} {...tip({ who: named(kind, c.person), big: fmt(s), say: `${of} to ${fmt(m)} ${what}` })}>
          <circle cx={x} cy={y} r="12" className="fill-(--c)" fillOpacity=".28"/><circle cx={x} cy={y} r="6" fill="#fff" className="light:stroke-(--c) light:[stroke-width:1.5px]"/>
          {fits && <><text x={x + dx} y={y + dy} textAnchor={anchor} className="font-bold" style={{ fill: 'var(--text)', fontSize: phone ? 12.5 : 14.5 }}>{short(kind, c.person)}</text>
          <text x={x + dx} y={y + dy + 17} textAnchor={anchor} style={{ fontSize: 12.5 }}>{words}</text></>}</g> })}
    </svg></div>
    <Method m={recordQuickest} lead={`Thick: the quickest to that number of ${what}. Across: races started.`}/>
  </Card>
}

/** "1 to 13, 25" of the numbers somebody was the quickest to. */
function numbers(best: number[], who: number) {
  const out: [number, number][] = []
  best.forEach((b, i) => { if (b !== who) return; const l = out[out.length - 1]; if (l?.[1] === i) l[1] = i + 1; else out.push([i + 1, i + 1]) })
  return out.map(([a, b]) => a === b ? a : `${a} to ${b}`).join(', ')
}
