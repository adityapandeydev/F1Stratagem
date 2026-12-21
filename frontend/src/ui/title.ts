import { useEffect } from 'react'
import { useIsPresent } from 'motion/react'
import { remember } from '../search/visited'

/** The browser tab's title: what the page shows, the closest thing first ("Belgian GP 2024 · Race story · F1 Stratagem"). Without
 *  a part to show the title stays as it is, and a page on its way out no longer sets it. */
export function useTitle(...parts: (string | null | undefined | false)[]) {
  const present = useIsPresent(), title = parts.filter(Boolean).join(' · ')
  useEffect(() => { if (present && title) { document.title = `${title} · F1 Stratagem`; remember(title) } }, [present, title])
}
