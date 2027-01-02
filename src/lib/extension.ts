import { useEffect, useState } from 'react'
import { useSharedSession } from '@cloistr/ui/components'

/** The page asked for a signature by itself, and the extension is only asked on a click. */
export const needsClick = (err: unknown) => (err as { code?: unknown } | null)?.code === 'NEEDS_CLICK'

/**
 * Whether a page waits for the extension to answer. `load` runs again once it
 * has, also when it was asked elsewhere on the page.
 */
export function useExtensionWait(load: () => void) {
  const { extensionAsleep } = useSharedSession()
  const [waiting, setWaiting] = useState(false)
  useEffect(() => {
    if (waiting && !extensionAsleep) load()
  }, [waiting, extensionAsleep])
  return { waiting, setWaiting }
}
