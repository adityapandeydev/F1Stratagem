import type { ReactNode } from 'react'
import { CardKit, type Offer } from '../share/Tools'

/** The page's card: an optional eyebrow and title, then the body, then its share and download buttons. */
export function Card({ eyebrow, title, actions, children, className = '', share, table }:
  { eyebrow?: ReactNode; title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string } & Offer) {
  return <CardKit share={share} table={table}>{tools =>
    <section className={'card ' + className}>
      {(eyebrow || title || actions) && (
        <header className="card-head">
          <div>{eyebrow && <p className="eyebrow">{eyebrow}</p>}{title && <h2>{title}</h2>}</div>
          {actions && <div className="card-actions">{actions}</div>}
        </header>
      )}
      {children}
      {tools}
    </section>}
  </CardKit>
}
