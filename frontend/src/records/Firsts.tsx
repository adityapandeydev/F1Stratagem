import type { Records } from '../api/types/records'
import { TEAM_TONE, surname } from '../analysis/picked'
import { recordAges } from '../methods/history'
import { sheet } from '../share/sheet'
import { Card } from '../ui/Card'
import { Method } from '../ui/Method'
import { tip } from '../ui/tip'
import { useWidth } from '../ui/width'
import { about, date, inWords, place, tint } from './figures'

type First = Records['firsts'][number]
/** Half of the room the dots of a row have above and below its line. */
const ROOM = 23

/** Every driver's age at each first of a career, one dot each, the youngest and the oldest named. */
export function Firsts({ firsts }: { firsts: First[] }) {
  const [el, W] = useWidth<HTMLDivElement>(260, 1200, 2), phone = W < 560
  const L = phone ? 10 : 128, step = phone ? 98 : 82, H = firsts.length * step + 26, to = Math.max(...firsts.map(f => f.oldest.value.value / 365.25)) + 1.6
  const X = (a: number) => L + (a - 16) / (to - 16) * (W - L)
  const by = new Map(firsts.map(f => [f.id, f])), title = by.get('first_title'), win = by.get('first_win')
  const rows = firsts.flatMap(f => [{ f, what: 'Youngest', p: f.youngest }, { f, what: 'Oldest', p: f.oldest }])
  return <Card eyebrow="Youngest and oldest" title={title && win ? `Champion at ${title.youngest.value.years}, a first win at ${win.oldest.value.years}` : 'How old they were'} className="flex flex-col [&>[data-notes]]:mt-auto [&>[data-notes]]:pt-4"
    table={sheet(rows, { First: r => r.f.title, Which: r => r.what, Driver: r => r.p.person.name, Age: r => inWords('age', r.p.value), Race: r => `${r.p.event.name} ${r.p.event.season}`, 'Drivers who did it': r => r.f.ages.length })}>
    <div ref={el} className="mb-2"><svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} className="block overflow-visible [&_text]:fill-muted [&_text]:text-[12px]" role="img" aria-label="The age of every driver at each first of a career">
      {[20, 25, 30, 35, 40, 45, 50, 55].filter(a => a < to).map(a => <g key={a}><path d={`M${X(a)} 0V${H - 22}`} className="stroke-line"/><text x={X(a)} y={H - 4} textAnchor="middle">{a}</text></g>)}
      {firsts.map((f, i) => { const y = i * step + 50, a = X(f.youngest.value.years! + f.youngest.value.days! / 365.25), b = X(f.oldest.value.years! + f.oldest.value.days! / 365.25), dots = swarm(f.ages.slice(1, -1).map(X), phone ? 3.4 : 5.2)
        return <g key={f.id}>
          <text x="0" y={phone ? y - 32 : y + 5} className="font-bold" style={{ fill: phone ? undefined : 'var(--text)', fontSize: phone ? 12 : 14.5 }}>{f.title}</text>
          <path d={`M${a} ${y}H${b}`} className="stroke-line"/>
          <g className="fill-muted" fillOpacity=".55" {...tip({ who: f.title, big: String(f.ages.length), say: 'drivers', rows: [['Half were younger than', `${Math.floor(f.ages[Math.floor(f.ages.length / 2)])}`]] })}>
            <rect x={a} y={y - ROOM} width={b - a} height={2 * ROOM} fill="transparent"/>{dots.at.map(([cx, off], k) => <circle key={k} cx={cx.toFixed(1)} cy={(y + off).toFixed(1)} r={dots.r}/>)}</g>
          {([[f.youngest, a, 'start'], [f.oldest, b, 'end']] as const).map(([p, x, anchor]) => <g key={anchor} className={TEAM_TONE} {...about('drivers', p.person)} style={tint('drivers', p.person)}
            {...tip({ who: p.person.name, side: anchor === 'start' ? 'the youngest' : 'the oldest', big: inWords('age', p.value), rows: [[place(p.event), date(p.event)]] })}>
            <circle cx={x} cy={y} r="12" className="fill-(--c)" fillOpacity=".26"/><circle cx={x} cy={y} r="6" className="fill-(--c)"/>
            <text x={anchor === 'start' ? x - 6 : x + 6} y={phone ? y + 38 : y - 28} textAnchor={anchor}><tspan className="font-bold" style={{ fill: 'var(--text)', fontSize: phone ? 12.5 : 13.5 }}>{phone ? surname(p.person.name) : p.person.name}</tspan>
              <tspan dx="5" style={{ fontSize: 12.5 }}>{phone ? p.value.years : anchor === 'start' ? inWords('age', p.value) : `${p.value.years} years`}</tspan></text></g>)}
        </g> })}
    </svg></div>
    <Method m={recordAges} lead="Every dot is a driver, at the age they did it for the first time."/>
  </Card>
}

/** Places dots beside and above each other, as large as they can be without leaving their row; every one of them is drawn. */
function swarm(xs: number[], widest: number) {
  for (let g = widest; ; g *= .94) {
    const bins = new Map<number, number>(), high = g * .86
    const at = xs.map(x => { const b = Math.round(x / g), j = (bins.get(b) ?? 0) + 1; bins.set(b, j); return [b * g, (j % 2 ? 1 : -1) * Math.floor(j / 2) * high] as const })
    if (g < 1.2 || Math.max(0, ...bins.values()) / 2 * high <= ROOM) return { at, r: +(g * .37).toFixed(2) }
  }
}
