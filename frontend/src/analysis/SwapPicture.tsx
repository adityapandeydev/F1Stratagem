import { colour } from '../championship/standings'
import { Frame, by, type Picture } from '../share/Picture'

type Side = { team: string; season: number; name: string; chances: number[]; rank: number }

/** A driver in another car: how often their pace would be in each place, in that car (solid) and in their own (dashed). */
export function swapPicture({ who, car, own, when, pace, over }: {
  who: string; car: Side; own?: Side; when: string[]; pace: 'race' | 'qualifying'; over: string }): Picture {
  const seen = (xs: number[]) => xs.reduce((n, v, i) => v >= .01 ? i + 1 : n, 0)
  const n = Math.max(5, seen(car.chances), own ? seen(own.chances) : 0), top = Math.max(...car.chances, ...(own?.chances ?? []))
  const gain = own ? own.rank - car.rank : 0, title = `${who} in the ${car.name}`
  return { title, draw: shape => {
    const W = by(shape, 590, 968, 936), H = by(shape, 290, 470, 600), fs = Math.min(by(shape, 16, 20, 28), W / n / 1.9), w = W / n, base = H - fs * 2
    const tall = (v: number) => v / top * (H - fs * 3)
    const key = 'inline-block size-[.85em] rounded-[4px] mr-[.5em] align-[-.05em]'
    const head = <div><span className="sp-tag">What if</span><div className="sp-title mt-[.26em]">{who} in<br/>the {car.name}</div></div>
    const place = <div className="flex items-end" style={{ gap: by(shape, 28, 28, 44) }}><div className="sp-thin" style={{ fontSize: by(shape, 168, 200, 330) }}>P{car.rank}</div>
      <div className="sp-sub [&&]:m-0 [&&]:mb-1">{pace === 'race' ? 'race pace place,' : 'qualifying pace place,'}<br/>{over}
        {own && <><br/>{gain ? <b className={gain > 0 ? 'text-better' : 'text-worse'}>{gain > 0 ? '▲' : '▼'} {Math.abs(gain)} place{Math.abs(gain) === 1 ? '' : 's'}</b> : 'the same place'}{gain ? ' on' : ' as'} P{own.rank}</>}</div></div>
    const chart = <div className="grid content-end gap-4">
      <div className="flex flex-wrap gap-x-6.5 text-muted" style={{ fontSize: by(shape, 18, 22, 31) }}><span className="tint" style={colour(car.team, car.season)}><i className={`${key} bg-(color:--series)`}/>in the {car.name}</span>
        {own && <span className="tint" style={colour(own.team, own.season)}><i className={`${key} border-2 border-dashed border-(color:--series)`}/>in the {own.name}</span>}</div>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: W, height: H }}>{Array.from({ length: n }, (_, i) => { const a = tall(car.chances[i] ?? 0), b = tall(own?.chances[i] ?? 0), at = { x: i * w + w * .17, width: w * .66, rx: Math.min(6, w / 8) }
        return <g key={i}>
          {a > 1 && <rect {...at} y={base - a} height={a} className="tint" style={{ ...colour(car.team, car.season), fill: 'var(--series)' }}/>}
          {b > 1 && <rect {...at} y={base - b} height={b} className="tint" style={{ ...colour(own!.team, own!.season), fill: 'none', stroke: 'var(--series)' }} strokeWidth={fs / 8} strokeDasharray={`${fs / 2.6} ${fs / 3.4}`}/>}
          <text x={i * w + w / 2} y={H - fs * .5} textAnchor="middle" style={{ fontSize: fs, fontWeight: 650, fill: 'var(--text)' }}>P{i + 1}</text></g> })}
        <line x1="0" x2={W} y1={base} y2={base} stroke="var(--line)"/></svg></div>
    return <Frame shape={shape} team={colour(car.team, car.season)} when={when} line="Pace only, an estimate: how often in each place."
      mid={by(shape, 'grid-cols-[minmax(0,1fr)_590px]', 'grid-rows-[auto_minmax(0,1fr)]', 'grid-rows-[auto_auto_minmax(0,1fr)]')}>
      {shape === 'Wide' ? <div className="grid content-between">{head}{place}</div> : shape === 'Square' ? <div className="grid grid-cols-[1fr_auto] items-end">{head}{place}</div> : <>{head}{place}</>}
      {chart}
    </Frame>
  } }
}
