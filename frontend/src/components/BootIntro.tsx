import { useEffect } from 'react'

const key = 'f1stratagem.intro.seen'
let seenInDocument = false

export function shouldShowIntro() {
  try { return !seenInDocument && !sessionStorage.getItem(key) }
  catch { return !seenInDocument }
}

export function BootIntro({ onFinish }: { onFinish: () => void }) {
  useEffect(() => {
    seenInDocument = true
    try { sessionStorage.setItem(key, '1') } catch { /* Fall back to this document. */ }
    const skip = (event: Event) => {
      event.preventDefault()
      event.stopPropagation()
      onFinish()
    }
    window.addEventListener('click', skip, true)
    window.addEventListener('keydown', skip, true)
    // Also release the overlay if CSS animation events are suppressed.
    const timeout = window.setTimeout(onFinish, 1030)
    return () => {
      window.clearTimeout(timeout)
      window.removeEventListener('click', skip, true)
      window.removeEventListener('keydown', skip, true)
    }
  }, [onFinish])

  return (
    <div className="boot-intro" aria-hidden="true" onAnimationEnd={event => {
      if (event.target === event.currentTarget) onFinish()
    }}>
      <div className="boot-road" />
      <svg className="boot-car" viewBox="0 0 280 145" fill="none" aria-hidden="true">
        <defs>
          <linearGradient id="bodywork" x2=".32" y2="1" gradientUnits="objectBoundingBox">
            <stop stopColor="#f1f2fa"/><stop offset=".43" stopColor="#a3a9be"/><stop offset="1" stopColor="#373c50"/>
          </linearGradient>
          <linearGradient id="rubber" x2="1" y2=".22" gradientUnits="objectBoundingBox">
            <stop stopColor="#191c25"/><stop offset=".45" stopColor="#434958"/><stop offset="1" stopColor="#11131b"/>
          </linearGradient>
          <g id="left-wheel">
            <path d="M32 56Q34 51 44 51h12q8 0 10 8l1 34q-1 7-8 7H35q-7 0-7-8z" fill="#1c202c"/>
            <path d="m55 81 61-15 3 5-56 18zm2 12 67-15 2 5-66 18z" fill="#747b92"/>
            <rect x="17" y="65" width="40" height="53" rx="11" fill="url(#rubber)" stroke="#555b70" strokeWidth="1.6"/>
            <path d="M24 71q9-3 23-1" stroke="#7f879b" strokeWidth="2"/>
          </g>
        </defs>
        <ellipse cx="140" cy="124" rx="130" ry="8" fill="#020307" opacity=".7"/>
        <path d="M60 46h160l-5 12H65z" fill="#51596e"/><path d="M60 45h160" stroke="#bec4d6" strokeWidth="2"/>
        <path d="M110 61q10-18 30-21 20 3 30 21l19 24-22 15h-54L90 85z" fill="#51596e"/>
        <use href="#left-wheel"/><use href="#left-wheel" transform="translate(280) scale(-1 1)"/>
        <path d="M75 78q13-13 37-15l28 8 28-8q24 2 37 15l-15 18-42 9h-16l-42-9z" fill="url(#bodywork)"/>
        <path d="m83 81 26-7 14 9-21 12zm114 0-26-7-14 9 21 12z" fill="#212536"/>
        <path d="M116 66q1-26 24-27 23 1 24 27l-14 12h-20z" fill="#10131c" stroke="#a2a9bc" strokeWidth="3"/>
        <path d="M131 60q0-12 9-13 9 1 9 13l-3 6h-12z" fill="#737b91"/>
        <path d="M133 55h14l-1 5h-12z" fill="#171a25"/>
        <path d="M117 65q3-15 23-15t23 15m-23-14v17" stroke="#cdd2e0" strokeWidth="3.5" strokeLinecap="round"/>
        <path d="M121 69q19-9 38 0l-10 40q-9 6-18 0z" fill="url(#bodywork)"/>
        <path d="m137 69 6-1-1 36h-4z" fill="#8995ff"/>
        <path d="m7 105 80 9 43-7 10 5 10-5 43 7 80-9-3 12-79 5-51-6-51 6-79-5z" fill="#2c3244" stroke="#7f879e" strokeWidth="1.6"/>
        <path d="m9 107 75 8m112 0 75-8" stroke="#a5afff" strokeWidth="3"/>
        <path d="M7 101v17m266-17v17" stroke="#c8cede" strokeWidth="4" strokeLinecap="round"/>
      </svg>
    </div>
  )
}
