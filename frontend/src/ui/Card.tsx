import type { ReactNode } from 'react'

/** The page's card: an optional eyebrow and title, then the body. */
export function Card({ eyebrow, title, actions, children, className = '' }:
  { eyebrow?: ReactNode; title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={'card ' + className}>
      {(eyebrow || title || actions) && (
        <header className="card-head">
          <div>{eyebrow && <p className="eyebrow">{eyebrow}</p>}{title && <h2>{title}</h2>}</div>
          {actions && <div className="card-actions">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  )
}
