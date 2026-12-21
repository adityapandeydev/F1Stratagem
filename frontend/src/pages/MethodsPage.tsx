import { useTitle } from '../ui/title'
import { useEffect } from 'react'
import { Link, useLocation } from 'react-router'
import { Card } from '../ui/Card'
import { BY_AREA } from '../methods'
import { GLOSSARY } from '../methods/glossary'

const EYEBROW: Record<string, string> = { Car: 'Analysis · Car', Race: 'Analysis · Race', Drivers: 'Analysis · Drivers', History: 'History tab', Ratings: 'Ratings tab', 'Lap explorer': 'Lap explorer tab', Calendar: 'Calendar tab' }

/** How we measure: the glossary, then every card's method, folded, by where it is on the site. The ? on a card opens the same text. */
export function MethodsPage() {
  const { hash } = useLocation()
  useTitle('How we measure')
  useEffect(() => {  // a card's link opens its method and brings it into view
    const el = hash && document.getElementById(decodeURIComponent(hash.slice(1)))
    if (el instanceof HTMLDetailsElement) { el.open = true; requestAnimationFrame(() => el.scrollIntoView({ block: 'center' })) }
  }, [hash])
  return <main className="championship" aria-labelledby="methods-title">
    <header className="champ-heading">
      <div><p className="eyebrow">F1 Stratagem</p><h1 id="methods-title" className="tracking-[-.045em]">How we measure</h1>
        <p className="mt-2.5 max-w-[680px] text-[15px] leading-normal text-muted">Every method behind the figures on this site, in one place, and the words we use
          for them. The ? on a card opens the same text.</p></div>
    </header>
    <div className="grid gap-(--section-gap)">
      <Card eyebrow="Start here" title="Glossary">
        <dl className="grid grid-cols-3 gap-2.5 upto-1000:grid-cols-2 upto-640:grid-cols-1">{Object.entries(GLOSSARY).map(([k, [term, meaning]]) =>
          <div key={k} className="px-4.25 py-3.75 rounded-2xl border border-line bg-surface-2"><dt className="mb-1 text-[14.5px] font-bold">{term}</dt>
            <dd className="text-muted text-[13px] leading-normal">{meaning}</dd></div>)}</dl>
      </Card>
      {BY_AREA.filter(a => a.methods.length).map(({ area, methods }) => <Card key={area} eyebrow={EYEBROW[area] ?? 'Methods'} title={area}>
        <div className="grid">{methods.map(m => <details key={m.id} id={m.id} className="group border-t border-line first:border-t-0">
          <summary className="py-3.5 flex items-center justify-between gap-4 cursor-pointer list-none text-[14.5px] font-[650] hover:text-ink [&::-webkit-details-marker]:hidden">
            {m.card}<svg aria-hidden="true" viewBox="0 0 24 24" className="size-4 shrink-0 fill-none stroke-current stroke-2 text-muted transition-transform duration-200 group-open:rotate-180"><path d="m6 9 6 6 6-6"/></svg></summary>
          <div className="pb-4.5 grid gap-2.5">
            {m.parts({}).map(([label, text]) => <div key={label} className="grid grid-cols-[200px_minmax(0,1fr)] gap-5.5 upto-640:grid-cols-1 upto-640:gap-1">
              <b className="text-[13.5px] font-[650]">{label}</b><p className="text-muted text-[13.5px] leading-[1.6]">{text}</p></div>)}
            <Link to={m.at} className="justify-self-start mt-1 text-[12.5px] font-semibold text-muted hover:text-ink">Open the card →</Link>
          </div>
        </details>)}</div>
      </Card>)}
    </div>
  </main>
}
