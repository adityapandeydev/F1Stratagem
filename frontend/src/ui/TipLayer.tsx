import { useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { useLeave } from '../motion/leave'
import { Tyre } from '../analysis/Tyre'
import { passClick, tipStore, type Open, type Tip, type TipParts } from './tip'

const HATCH = 'bg-[repeating-linear-gradient(135deg,var(--surface-hover)_0_3px,transparent_3px_7px)]'
const TONE = '[--c:var(--team-dark)] light:[--c:var(--team-light)]'
const cap = (s: string) => s[0].toUpperCase() + s.slice(1)

/** The range as a bar, its figure as a dot, nought as a line. */
function Range({ at, lo, hi }: NonNullable<TipParts['range']>) {
  const a = Math.min(lo, hi, at, 0), b = Math.max(lo, hi, at, 0), pad = (b - a || 1) * .12
  const X = (v: number) => (v - a + pad) / (b - a + 2 * pad) * 100
  return <span aria-hidden="true" className="relative block h-3.5 mt-3 mb-0.5 before:absolute before:inset-x-0 before:top-1.5 before:h-0.5 before:rounded-sm before:bg-surface-hover">
    <i className="absolute top-0 w-[1.5px] h-3.5 bg-quiet" style={{ left: X(0) + '%' }}/>
    <i className="absolute top-1 h-1.5 rounded-[3px] bg-(--c) opacity-45" style={{ left: X(Math.min(lo, hi)) + '%', width: X(Math.max(lo, hi)) - X(Math.min(lo, hi)) + '%' }}/>
    <i className="absolute top-px size-3 -ml-1.5 rounded-full bg-(--c) border-2 border-dialog" style={{ left: X(at) + '%' }}/>
  </span>
}

function Duel({ a, b, to, tones = [] }: NonNullable<TipParts['duel']>) {
  const side = (name: string, k: 0 | 1, on: boolean) => <span className={`${TONE} flex items-center gap-2.25 ${k ? 'flex-row-reverse' : ''}`} style={tones[k]}>
    {tones[k] && <i className="w-1 h-4.5 rounded-[3px] bg-(--c)"/>}<b className={on ? 'text-ink font-[680] text-[14px]' : 'font-[550] text-[14px]'}>{name}</b></span>
  const ahead = to >= 0 ? 0 : 1
  return <span className="block">
    <span className="flex justify-between gap-6">{side(a, 0, to >= 0)}{side(b, 1, to <= 0)}</span>
    <span aria-hidden="true" className="relative block h-2 my-2.25 rounded-sm bg-surface-hover">
      {to !== 0 && <i className={`${TONE} absolute top-0 h-2 bg-(--c,var(--muted)) ${ahead ? 'left-1/2 rounded-r-sm' : 'right-1/2 rounded-l-sm'}`} style={{ ...tones[ahead], width: Math.max(4, Math.min(1, Math.abs(to)) * 50) + '%' }}/>}
      <i className="absolute left-1/2 -top-0.75 w-0.5 h-3.5 -ml-px bg-ink"/></span>
  </span>
}

function Body({ t, bar, sheet, el }: { t: Tip; bar: boolean; sheet: boolean; el: Element }) {
  if (typeof t === 'string') return <b className="text-ink font-[600]">{t}</b>
  const figures = t.big != null || t.range || t.steps || t.tyre || t.rows
  const head = t.why ? t.who ?? 'Not measured' : t.who
  return <>
    {t.duel && (head || t.side) ? <span className="block mb-1.5 text-quiet text-[12px]">{[head, t.side].filter(Boolean).join(' · ')}</span>
      : (head || t.side) && <span className="flex items-center gap-2.25">
        {t.why ? <i aria-hidden="true" className={`size-4.5 flex-none rounded-[5px] border border-dashed border-quiet ${HATCH}`}/>
          : bar && figures && <i aria-hidden="true" className="w-1 h-4.5 flex-none rounded-[3px] bg-(--c)"/>}
        {head && <b className="text-ink font-[680] text-[14px] leading-[1.35]">{head}</b>}
        {t.side && <small className={`text-quiet text-[12px] ${head ? 'ml-auto pl-4 text-right' : ''}`}>{t.side}</small>}</span>}
    {t.why && <span className="block mt-1.5">{cap(t.why)}</span>}
    {t.duel && <Duel {...t.duel}/>}
    {t.big != null && <b className={`block text-ink font-[740] tracking-[-.035em] leading-[1.1] tabular-nums ${t.duel ? 'text-[17px]' : 'text-[28px] mt-2'}`}>{t.big}</b>}
    {t.say && <span className={`block ${t.duel && t.big == null ? 'text-ink font-[650] text-[14.5px]' : 'mt-0.5'}`}>{t.say}</span>}
    {t.steps && <span className="mt-2 flex items-start gap-3">{t.steps.map(([v, l], i) => <span key={i} className="contents">
      {i > 0 && <i aria-hidden="true" className="not-italic text-quiet mt-1">→</i>}
      <span className="text-center"><b className="block text-ink text-[22px] font-[740] tracking-[-.03em] leading-[1.15] tabular-nums">{v}</b><small className="text-quiet text-[11.5px]">{l}</small></span></span>)}</span>}
    {t.tyre && <span className="mt-2.5 flex items-center gap-2"><Tyre compound={t.tyre.compound} used={t.tyre.used}/>{t.tyre.text && <span>{t.tyre.text}</span>}</span>}
    {t.flag && <span className="mt-2.25 inline-flex items-center gap-1.5 px-2.25 py-0.75 rounded-pill bg-surface text-ink text-[12px] font-semibold"><i aria-hidden="true" className="size-2 rounded-[2px] bg-[#e8b400]"/>{t.flag}</span>}
    {t.rows && <span className={`grid grid-cols-[auto_auto] gap-x-5.5 gap-y-1 ${head || t.side ? 'mt-2' : ''}`}>{t.rows.map(([l, v, tone], i) => <span key={i} className="contents">
      <span className={`flex items-center gap-2 ${v == null ? 'col-span-2' : ''}`}>{tone && <i aria-hidden="true" className="size-2 flex-none rounded-[3px]" style={{ background: tone }}/>}{l}</span>
      {v != null && <b className="text-ink font-[650] text-right tabular-nums">{v}</b>}</span>)}</span>}
    {t.text && <span className={`block ${head ? 'mt-0.5' : ''}`}>{t.text}</span>}
    {t.range && <Range {...t.range}/>}
    {t.foot && <span className={`block text-quiet text-[12px] ${t.range ? '' : 'mt-1.5'}`}>{t.foot}</span>}
    {t.go && (sheet ? <button type="button" className="mt-4 w-full rounded-pill bg-ink text-canvas py-2.75 text-[14px] font-[680]" onClick={() => passClick(el)}>{cap(t.go)}</button>
      : <span className="flex justify-between gap-4 mt-2.75 -mx-4 -mb-3 px-4 py-2 border-t border-line text-ink text-[12.5px] font-semibold"><span>Click to {t.go}</span><span aria-hidden="true">→</span></span>)}
  </>
}

/** The mark that gets the ring: a small dot, bar or cell (the dot of a group), never a heading, a name or a long line. */
function ringOf(o: Open): CSSProperties | null {
  if (typeof o.tip === 'string' || o.tip.text || o.el.matches('th, small, p, li, tr')) return null
  const svg = o.el instanceof SVGElement, dot = svg && !(o.el instanceof SVGCircleElement) ? o.el.querySelector('circle') ?? o.el : o.el
  const b = dot.getBoundingClientRect(), round = dot instanceof SVGCircleElement
  if (b.width > 90 || b.height > 60 || !b.width || !b.height || dot instanceof SVGPathElement || dot instanceof SVGTextElement || dot instanceof SVGLineElement) return null
  const g = round ? 4 : 2
  return { left: b.left - g, top: b.top - g, width: b.width + 2 * g, height: b.height + 2 * g, borderRadius: round ? '50%' : `calc(${svg ? '3px' : getComputedStyle(dot).borderTopLeftRadius} + ${g}px)` }
}

function Box({ o }: { o: Open }) {
  const layer = useRef<HTMLDivElement>(null), box = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState<CSSProperties>({ visibility: 'hidden' })
  const [born] = useState(() => performance.now()) // the tap that opened the sheet must not close it
  const css = getComputedStyle(o.el), dark = css.getPropertyValue('--team-dark'), light = css.getPropertyValue('--team-light')
  const tone = typeof o.tip === 'object' ? o.tip.tone : undefined
  // the top layer: above an open dialog too
  useLayoutEffect(() => { document.querySelectorAll('.tip-layer[data-leaving]').forEach(x => x.remove()); layer.current?.showPopover() }, [])
  useLeave(layer, o.sheet ? 'sheet' : 'tip')
  useLayoutEffect(() => {
    if (o.sheet) return
    const place = (px: number, py: number) => {
      const p = box.current; if (!p) return
      const b = o.el.getBoundingClientRect(), w = p.offsetWidth, h = p.offsetHeight
      const x = b.width <= 160 ? b.left + b.width / 2 : px, tall = b.height > 90
      const top = tall ? py - 10 : b.top, bottom = tall ? py + 20 : b.bottom
      const above = top - h - 10 >= 8
      setAt({ left: Math.max(10, Math.min(x - w / 2, document.documentElement.clientWidth - w - 10)), top: above ? top - h - 10 : Math.min(bottom + 10, innerHeight - h - 8) })
    }
    place(o.x, o.y)
    const b = o.el.getBoundingClientRect()
    if (b.width <= 160 && b.height <= 90) return
    const move = (e: PointerEvent) => place(e.clientX, e.clientY) // a long line or bar: the box goes with the pointer
    addEventListener('pointermove', move); return () => removeEventListener('pointermove', move)
  }, [o])
  const name = typeof o.tip === 'string'
  const look = `${TONE} border border-dialog-line bg-dialog text-muted text-left text-[13px] leading-[1.5] font-normal`
  const style = { '--team-dark': tone ?? (dark || 'var(--muted)'), '--team-light': tone ?? (light || 'var(--muted)') } as CSSProperties
  const body = <Body t={o.tip} bar={!!(tone || dark)} sheet={o.sheet} el={o.el}/>
  const ring = o.sheet ? null : ringOf(o)
  return <div ref={layer} popover="manual" className={`tip-layer fixed inset-0 m-0 p-0 border-0 size-full max-w-none max-h-none overflow-hidden ${o.sheet ? 'bg-[rgb(0_0_0/.45)] animate-[info-fade_.18s_ease-out]' : 'bg-transparent pointer-events-none'}`}
    onClick={o.sheet ? e => { if (performance.now() - born > 350 && !box.current?.contains(e.target as Node)) tipStore.hide() } : undefined}>
    {ring && <i aria-hidden="true" className={`${TONE} absolute border-2 border-[color-mix(in_srgb,var(--text)_62%,transparent)]`} style={ring}/>}
    {o.sheet ? <div ref={box} role="dialog" aria-label={name ? o.tip as string : 'Details'} style={style}
      className={`${look} absolute inset-x-2 bottom-2 max-h-[70vh] overflow-y-auto px-5 pt-5 pb-4.5 rounded-[24px] shadow-[0_30px_70px_rgb(0_0_0/.38)] animate-[acct-in_.24s_cubic-bezier(.2,.9,.25,1.05)] motion-reduce:animate-none`}>{body}</div>
      : <div ref={box} role="tooltip" style={{ ...style, ...at }}
        className={`${look} absolute w-max max-w-[min(320px,calc(100vw_-_20px))] shadow-[0_14px_34px_rgb(0_0_0/.32)] animate-[info-fade_.12s_ease-out] motion-reduce:animate-none ${name ? 'px-3 py-1.5 rounded-[10px]' : 'px-4 py-3 rounded-[14px]'}`}>{body}</div>}
  </div>
}

/** The one tooltip of the site: whatever mark carries `tip(...)` is shown here. */
export function TipLayer() {
  const o = useSyncExternalStore(tipStore.subscribe, tipStore.get)
  return o && createPortal(<Box key={o.sheet ? 'sheet' : 'tip'} o={o}/>, document.body)
}
