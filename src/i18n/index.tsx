import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { en, type MessageKey } from './en'
import { es } from './es'

export type Lang = 'en' | 'es'
export type { MessageKey }
// Las claves compuestas (`shape.${shape}`) se aceptan como string; si no existen se muestra la clave.
export type TFunc = (key: MessageKey | (string & {}), vars?: Record<string, string | number>) => string

export const LANGS: { id: Lang; label: string }[] = [
  { id: 'en', label: 'English' },
  { id: 'es', label: 'Español' },
]

const DICTS: Record<Lang, Record<MessageKey, string>> = { en, es }
const LANG_KEY = 'diagram-studio:lang'

/** Idioma guardado por el usuario o, si no hay, el preferido del navegador. */
export function detectLang(): Lang {
  const stored = localStorage.getItem(LANG_KEY)
  if (stored === 'en' || stored === 'es') return stored
  const prefs = navigator.languages?.length ? navigator.languages : [navigator.language]
  for (const p of prefs) {
    const base = p?.toLowerCase().split('-')[0]
    if (base === 'es' || base === 'en') return base
  }
  return 'en'
}

export function translate(lang: Lang, key: MessageKey | (string & {}), vars?: Record<string, string | number>): string {
  const k = key as MessageKey
  const msg = DICTS[lang][k] ?? en[k] ?? key
  return vars ? msg.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? `{${k}}`)) : msg
}

interface I18nValue {
  lang: Lang
  setLang: (l: Lang) => void
  t: TFunc
}

const I18nContext = createContext<I18nValue | null>(null)

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(detectLang)
  const setLang = useCallback((l: Lang) => {
    localStorage.setItem(LANG_KEY, l)
    setLangState(l)
  }, [])
  const t = useCallback<TFunc>((key, vars) => translate(lang, key, vars), [lang])

  useEffect(() => {
    document.documentElement.lang = lang
    document.title = translate(lang, 'app.title')
  }, [lang])

  const value = useMemo(() => ({ lang, setLang, t }), [lang, setLang, t])
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components
export function useI18n(): I18nValue {
  const v = useContext(I18nContext)
  if (!v) throw new Error('useI18n must be used inside <I18nProvider>')
  return v
}
