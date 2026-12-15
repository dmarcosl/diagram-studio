// Piezas compartidas por los adaptadores.
import type { TFunc } from '../i18n'
import type { MenuItem } from './types'

export const COLORS = ['#ffffff', '#fde68a', '#fecaca', '#bbf7d0', '#bfdbfe', '#ddd6fe', '#fbcfe8', '#e5e7eb', '#f97316', '#ef4444', '#22c55e', '#3b82f6', '#8b5cf6', '#1f2937']

export function colorItems(t: TFunc, pick: (c: string | null) => void): MenuItem[] {
  return [...COLORS.map((c) => ({ label: c, swatch: c, onClick: () => pick(c) })), { label: t('node.noColor'), onClick: () => pick(null) }]
}

function hexToRgb(hex: string) {
  const h = hex.replace('#', '')
  const v = parseInt(h.length === 3 ? h.replace(/./g, '$&$&') : h, 16)
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255]
}

export function shade(hex: string) {
  const [r, g, b] = hexToRgb(hex).map((c) => Math.round(c * 0.7))
  return '#' + [r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('')
}

export function textColorFor(hex: string) {
  const [r, g, b] = hexToRgb(hex)
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '#1f2328' : '#ffffff'
}

/** Estilo CSS de Mermaid (fill/stroke/color) para un color de relleno, conservando el resto. */
export function withFill(css: string | undefined, fill: string | null): string | undefined {
  const rest = (css ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s && !/^(fill|stroke|color):/.test(s))
  if (fill) rest.unshift(`fill:${fill}`, `stroke:${shade(fill)}`, `color:${textColorFor(fill)}`)
  return rest.length ? rest.join(',') : undefined
}

/** Id libre con un prefijo dado. */
export function freshName(used: Iterable<string>, prefix: string): string {
  const set = new Set(used)
  let i = 1
  while (set.has(`${prefix}${i}`)) i++
  return `${prefix}${i}`
}

/** Convierte un texto en un identificador válido (sin espacios ni símbolos). */
export function toIdent(s: string, fallback: string): string {
  const id = s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
  return id && /^[A-Za-z_]/.test(id) ? id : fallback
}

/** Mueve el elemento i a i+d dentro de un array (devuelve el nuevo índice). */
export function moveItem<T>(arr: T[], i: number, d: number): number {
  const j = i + d
  if (i < 0 || j < 0 || j >= arr.length) return i
  ;[arr[i], arr[j]] = [arr[j], arr[i]]
  return j
}

/** Indentación de una línea (tabulador = 4 espacios). */
export const indentOf = (line: string) => (line.match(/^[ \t]*/)?.[0] ?? '').replace(/\t/g, '    ').length
