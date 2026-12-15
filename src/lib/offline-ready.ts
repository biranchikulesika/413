import * as React from 'react'

interface SwStatusMessage {
  type?: string
  ready?: boolean
}

/**
 * Tracks network connectivity and whether the Service Worker has finished
 * precaching all assets so the app can operate completely offline.
 */
export function useOfflineReadiness(): {
  showOfflineOverlay: boolean
} {
  const [isOnline, setIsOnline] = React.useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  )
  const [isOfflineReady, setIsOfflineReady] = React.useState(false)
  const isOfflineReadyRef = React.useRef(false)
  const [checkSettled, setCheckSettled] = React.useState(
    () => !import.meta.env.PROD || typeof navigator === 'undefined' || !('serviceWorker' in navigator),
  )

  React.useEffect(() => {
    const handleOnline = () => setIsOnline(true)
    const handleOffline = () => setIsOnline(false)

    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)
    return () => {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
    }
  }, [])

  React.useEffect(() => {
    if (!import.meta.env.PROD || !('serviceWorker' in navigator)) {
      return
    }

    let cancelled = false
    let fallbackTimer: number | null = null

    const markReady = (ready: boolean) => {
      if (cancelled) return
      isOfflineReadyRef.current = ready
      setIsOfflineReady(ready)
      setCheckSettled(true)
      if (fallbackTimer !== null) {
        window.clearTimeout(fallbackTimer)
        fallbackTimer = null
      }
    }

    const handleMessage = (event: MessageEvent<SwStatusMessage>) => {
      if (event.data?.type === 'OFFLINE_STATUS') {
        markReady(Boolean(event.data.ready))
      }
    }

    navigator.serviceWorker.addEventListener('message', handleMessage)

    const queryController = () => {
      const controller = navigator.serviceWorker.controller
      if (controller) {
        controller.postMessage({ type: 'CHECK_OFFLINE_READY' })
      }
    }

    const watchWorker = (worker: ServiceWorker | null) => {
      if (!worker) return
      if (worker.state === 'activated') {
        queryController()
        return
      }
      worker.addEventListener('statechange', () => {
        if (worker.state === 'activated') {
          queryController()
        } else if (worker.state === 'redundant') {
          setCheckSettled(true)
        }
      })
    }

    const registerOrRefresh = () => {
      navigator.serviceWorker
        .register('/sw.js')
        .then((reg) => {
          if (cancelled) return
          if (reg.active) {
            // Active SW exists; ask it to confirm all precache URLs are stored
            reg.active.postMessage({ type: 'CHECK_OFFLINE_READY' })
          }
          watchWorker(reg.installing)
          watchWorker(reg.waiting)
          reg.addEventListener('updatefound', () => {
            watchWorker(reg.installing)
          })
        })
        .catch(() => {
          if (!cancelled) setCheckSettled(true)
        })
    }

    // Check immediately if an active controller is already present (prevents flicker on offline reload)
    if (navigator.serviceWorker.controller) {
      queryController()
    } else {
      fallbackTimer = window.setTimeout(() => {
        if (!cancelled) setCheckSettled(true)
      }, 150)
    }

    const startAfterLoad = () => {
      if (typeof window.requestIdleCallback === 'function') {
        window.requestIdleCallback(registerOrRefresh)
      } else {
        window.setTimeout(registerOrRefresh, 0)
      }
    }

    if (document.readyState === 'complete') {
      startAfterLoad()
    } else {
      window.addEventListener('load', startAfterLoad, { once: true })
    }

    // If precaching was interrupted by losing internet, retry as soon as connection returns
    const retryOnOnline = () => {
      if (!isOfflineReadyRef.current) {
        registerOrRefresh()
      }
    }
    window.addEventListener('online', retryOnOnline)

    return () => {
      cancelled = true
      if (fallbackTimer !== null) {
        window.clearTimeout(fallbackTimer)
      }
      navigator.serviceWorker.removeEventListener('message', handleMessage)
      window.removeEventListener('load', startAfterLoad)
      window.removeEventListener('online', retryOnOnline)
    }
  }, [])

  const showOfflineOverlay = checkSettled && !isOnline && !isOfflineReady
  return { showOfflineOverlay }
}
