import * as React from 'react'

const MOBILE_QUERY = '(max-width: 639px)'
const COARSE_POINTER_QUERY = '(pointer: coarse)'
const KEYBOARD_SHRINK_THRESHOLD_PX = 100

/**
 * Detects when the mobile on-screen keyboard is active alongside a focused
 * input so mobile layouts can reclaim vertical header space.
 */
export function useMobileKeyboardVisible(isInputFocused: boolean): boolean {
  const [isMobileWidth, setIsMobileWidth] = React.useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(MOBILE_QUERY).matches
      : false,
  )
  const [isCoarsePointer, setIsCoarsePointer] = React.useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(COARSE_POINTER_QUERY).matches
      : false,
  )
  const [viewportKeyboardState, setViewportKeyboardState] = React.useState<
    'unknown' | 'open' | 'closed'
  >('unknown')

  const baselineHeightRef = React.useRef<number>(
    typeof window !== 'undefined'
      ? (window.visualViewport?.height ?? window.innerHeight)
      : 0,
  )

  React.useEffect(() => {
    if (
      typeof window === 'undefined' ||
      typeof window.matchMedia !== 'function'
    ) {
      return
    }
    const mobileMq = window.matchMedia(MOBILE_QUERY)
    const coarseMq = window.matchMedia(COARSE_POINTER_QUERY)

    const syncMobile = () => setIsMobileWidth(mobileMq.matches)
    const syncCoarse = () => setIsCoarsePointer(coarseMq.matches)

    mobileMq.addEventListener('change', syncMobile)
    coarseMq.addEventListener('change', syncCoarse)
    return () => {
      mobileMq.removeEventListener('change', syncMobile)
      coarseMq.removeEventListener('change', syncCoarse)
    }
  }, [])

  React.useEffect(() => {
    if (typeof window === 'undefined') return

    const getHeight = () => window.visualViewport?.height ?? window.innerHeight

    const handleViewportResize = () => {
      const currentHeight = getHeight()
      if (!isInputFocused) {
        baselineHeightRef.current = currentHeight
        setViewportKeyboardState('unknown')
        return
      }

      if (currentHeight > baselineHeightRef.current) {
        baselineHeightRef.current = currentHeight
      }

      const shrank =
        baselineHeightRef.current - currentHeight > KEYBOARD_SHRINK_THRESHOLD_PX
      if (shrank) {
        setViewportKeyboardState('open')
      } else {
        setViewportKeyboardState((prev) =>
          prev === 'open' ? 'closed' : prev,
        )
      }
    }

    const vv = window.visualViewport
    vv?.addEventListener('resize', handleViewportResize)
    window.addEventListener('resize', handleViewportResize)
    return () => {
      vv?.removeEventListener('resize', handleViewportResize)
      window.removeEventListener('resize', handleViewportResize)
    }
  }, [isInputFocused])

  if (!isMobileWidth || !isInputFocused) {
    return false
  }

  if (viewportKeyboardState === 'open') return true
  if (viewportKeyboardState === 'closed') return false
  return isCoarsePointer
}
