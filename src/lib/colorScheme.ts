import { useEffect, useState } from 'react'

export type ColorMode = 'system' | 'light' | 'dark'

const query = () => window.matchMedia('(prefers-color-scheme: dark)')

/** Devuelve si toca modo oscuro, siguiendo al sistema en vivo cuando mode = 'system'. */
export function useIsDark(mode: ColorMode): boolean {
  const [systemDark, setSystemDark] = useState(() => query().matches)
  useEffect(() => {
    const mq = query()
    const on = (e: MediaQueryListEvent) => setSystemDark(e.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])
  return mode === 'system' ? systemDark : mode === 'dark'
}
