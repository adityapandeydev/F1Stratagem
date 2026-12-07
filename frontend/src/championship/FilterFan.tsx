import { useId, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent, RefObject } from 'react'

export type FilterChoice = { id: string; label: string; detail?: string; short?: string }
const point = (radius: number, angle: number) => [radius * Math.cos(angle), radius * Math.sin(angle)]

export function FilterFan({ options, value, label, team, anchor, onChange }: {
  options: FilterChoice[]; value?: string; anchor: RefObject<HTMLButtonElement | null>; label: string; team: boolean; onChange: (id: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [highlight, setHighlight] = useState<string>()
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const id = useId()
  const rings = Math.max(1, Math.ceil(options.length / 10))
  const perRing = Math.ceil(options.length / rings)
  useLayoutEffect(() => {
    const hub = root.current!
    const source = anchor.current!
    const header = source.closest('header')!
    let frame = 0
    function position() {
      frame = 0
      const distance = 48 - header.getBoundingClientRect().bottom
      const progress = Math.max(0, Math.min(1, distance / 200))
      if (progress === 1 || matchMedia('(prefers-reduced-motion: reduce)').matches) {
        hub.style.transform = ''
        return
      }
      const box = source.getBoundingClientRect()
      const remaining = (1 - progress) ** 2
      const x = box.left + box.width/2 - hub.offsetLeft - hub.offsetWidth/2
      const y = box.top + box.height/2 - hub.offsetTop - hub.offsetHeight/2
      hub.style.transform = 'translate('+x*remaining+'px,'+y*remaining+'px)'
    }
    function schedule() { if (!frame) frame = requestAnimationFrame(position) }
    position()
    window.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule)
    return () => {
      window.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
      cancelAnimationFrame(frame)
    }
  }, [anchor])
  function close() { setOpen(false); setHighlight(undefined) }
  function keys(e: KeyboardEvent) {
    if (e.key === 'Escape') { trigger.current?.focus(); close(); return }
    if (!['ArrowDown','ArrowUp','ArrowRight','ArrowLeft'].includes(e.key)) return
    e.preventDefault()
    setOpen(true)
    const items = Array.from(root.current!.querySelectorAll<SVGGElement>('[role=button]'))
    const index = items.indexOf(document.activeElement as unknown as SVGGElement)
    const next = index < 0 ? Math.max(0,options.findIndex(o=>o.id === value)) :
      (index + (['ArrowUp','ArrowLeft'].includes(e.key) ? -1 : 1) + items.length) % items.length
    requestAnimationFrame(()=>items[next]?.focus())
  }
  return <div className={'filter-fan' + (team ? ' team-fan' : '')} ref={root} data-open={open}
    onPointerEnter={e=>{if(e.pointerType !== 'touch') setOpen(true)}}
    onPointerLeave={e=>{if(e.pointerType !== 'touch') close()}}
    onBlur={e=>{if (!e.currentTarget.contains(e.relatedTarget)) close()}} onKeyDown={keys}>
    <button ref={trigger} className="fan-hub" type="button" aria-label={label} aria-expanded={open} aria-controls={id}
      onClick={()=>setOpen(true)}>{team ? 'Team' : 'As of'}</button>
    {open && <div className="fan-sweep" id={id}>
      <svg viewBox="-2 -178 180 356" role="group" aria-label={label}>
        {options.map((o,i)=>{
          const ring = Math.floor(i / perRing)
          const count = Math.min(perRing, options.length - ring * perRing)
          const step = Math.PI / count
          const a = -Math.PI/2 + (i % perRing) * step, b = a + step
          const inner = 25 + ring * 148/rings, outer = inner + 148/rings
          const mid = (a+b)/2, pos = point((inner+outer)/2,mid)
          const path = 'M'+point(inner,a)+' L'+point(outer,a)+' A'+[outer,outer,0,0,1, ...point(outer,b)]+' L'+point(inner,b)+' A'+[inner,inner,0,0,0,...point(inner,a)]+' Z'
          function choose() { onChange(o.id); trigger.current?.focus({preventScroll:true}); close() }
          return <g key={o.id} role="button" tabIndex={0} aria-label={o.label} aria-pressed={value===o.id}
            onPointerEnter={()=>setHighlight(o.id)} onFocus={()=>setHighlight(o.id)} onClick={choose}
            onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();choose()}}}>
            <title>{o.label}</title><path d={path}/>
            <text transform={'translate('+pos+') rotate('+mid*180/Math.PI+')'} textAnchor="middle" dominantBaseline="central">
              {o.short ?? o.label.split(' ')[0].slice(0,8)}
            </text>
          </g>
        })}
      </svg><span className="fan-caption">{options.find(o=>o.id === (highlight ?? value))?.label}</span>
    </div>}
  </div>
}
