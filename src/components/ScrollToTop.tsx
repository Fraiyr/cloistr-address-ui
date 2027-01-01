import { useLayoutEffect } from 'react'
import { useLocation, useNavigationType } from 'react-router-dom'

/**
 * Starts each newly opened page at the top, as a page load would. Back and
 * Forward are left to the browser, which returns to where the person was.
 */
export function ScrollToTop() {
  const { pathname } = useLocation()
  const how = useNavigationType()
  useLayoutEffect(() => {
    if (how !== 'POP') window.scrollTo(0, 0)
  }, [pathname, how])
  return null
}
