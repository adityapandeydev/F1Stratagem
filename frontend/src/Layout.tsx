import { forwardRef, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { AnimatePresence, MotionConfig, motion, useIsPresent, useReducedMotion } from 'motion/react'
import { Link, useLocation, useNavigationType, useOutlet } from 'react-router'
import { BootIntro, shouldShowIntro } from './components/BootIntro'
import { Header } from './components/Header'
import { RequestLine } from './components/RequestLine'
import { headed, startMotion } from './motion/engine'
import { openLinked } from './share/link'
import { viewOf } from './analysis/views'

const RoutePanel = forwardRef<HTMLDivElement, { children: ReactNode; covered: boolean }>(
  function RoutePanel({ children, covered }, ref) {
    const reduced = useReducedMotion()
    const present = useIsPresent()
    const enter = { opacity: 0, y: reduced ? 0 : 10 }
    return (
      <motion.div ref={ref} className="route-panel" inert={!present} aria-hidden={!present || undefined}
        initial={enter} animate={covered ? enter : { opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: reduced ? 0 : -5, transition: { duration: reduced ? .09 : .16 } }}
        transition={{
          y: { type: 'spring', duration: .4, bounce: .14 },
          opacity: { duration: reduced ? .09 : .2, ease: 'easeOut' },
        }}>
        {children}
      </motion.div>
    )
  }
)

// The outgoing panel leaves normal flow. Ease the footer to the incoming
// panel's height, including when a user changes routes again mid-transition.
function useRouteHeight(pathname: string) {
  const stage = useRef<HTMLDivElement>(null)
  const lastHeight = useRef<number | null>(null)
  const reduced = useReducedMotion()
  useLayoutEffect(() => {
    const element = stage.current!
    const panel = element.querySelector<HTMLElement>('.route-panel:not([inert])')
    if (!panel) return
    let animation: Animation | undefined
    function measure() {
      const next = panel!.offsetHeight
      if (lastHeight.current === next) return
      const previous = animation?.playState === 'running' ? element.offsetHeight : lastHeight.current
      animation?.cancel()
      if (previous !== null && !reduced && element.querySelector('.route-panel[inert]')) {
        animation = element.animate([{ height: previous + 'px' }, { height: next + 'px' }], {
          duration: 360, easing: 'cubic-bezier(.22,.8,.26,1)',
        })
      }
      lastHeight.current = next
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(panel)
    return () => {
      observer.disconnect()
      if (animation?.playState === 'running') lastHeight.current = element.offsetHeight
      animation?.cancel()
    }
  }, [pathname, reduced])
  return stage
}

/** The page a path shows: its section and depth. Moving between pages of one level (one season to another, one race to the
 *  next) keeps the page and animates only the new data; changing section or level is a page transition. */
// one panel per page kind: History pages are a level deeper (/history/seasons/*)
const pageKey = (pathname: string) => {
  if (pathname.startsWith('/ratings')) return 'ratings' // the season and its races are one page with two pickers
  if (viewOf(pathname.split('/')[2])?.group === 'Compare') return 'compare' // the views of every season, as those of the analysis
  const depth = pathname.startsWith('/history/') ? 3 : 2
  return pathname.split('/').map((part, i) => i >= depth && part ? '*' : part).join('/')
}

export function Layout() {
  const { pathname, search, hash, key } = useLocation()
  const stage = useRouteHeight(pathname)
  const outlet = useOutlet()
  // the boot covers the page until it reveals it, and stays on top until it finishes
  const [intro, setIntro] = useState(shouldShowIntro)
  const [covered, setCovered] = useState(intro)
  const revealPage = useCallback(() => setCovered(false), [])
  const from = useRef(pathname + search), way = useNavigationType()
  useLayoutEffect(() => {
    if (from.current !== pathname + search) headed(from.current, pathname + search)
    // another page opens at its top; Back returns to where the reader was
    if (way === 'PUSH' && pageKey(from.current.split('?')[0]) !== pageKey(pathname)) scrollTo({ top: 0, behavior: 'instant' })
    from.current = pathname + search
  }, [pathname, search, way])
  useLayoutEffect(() => covered ? undefined : startMotion(stage.current!), [covered, stage])
  // a link can name a card: open it as it was shared (`key`: every way to an address, the same one again too)
  useEffect(() => { if (!covered) openLinked() }, [covered, key, hash])
  const finishIntro = useCallback(() => setIntro(false), [])
  return (
    <MotionConfig reducedMotion="user">
      <div className="page" inert={intro}>
        <RequestLine />
        <Header />
        <div className="route-stage" ref={stage}>
          <AnimatePresence mode="popLayout">
            <RoutePanel key={pageKey(pathname)} covered={covered}>{outlet}</RoutePanel>
          </AnimatePresence>
        </div>
        <footer>
          <span>F1 Stratagem</span>
          <span className="gap-x-6 gap-y-1 flex flex-wrap items-center">
            <Link to="/methods" className="hover:text-ink">How we measure · glossary</Link>
            <span>© 2026 Aditya Pandey</span>
          </span>
        </footer>
      </div>
      {intro && <BootIntro onReveal={revealPage} onFinish={finishIntro} />}
    </MotionConfig>
  )
}
