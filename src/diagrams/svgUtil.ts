// Utilidades para anotar el SVG renderizado y enlazarlo con el modelo.

export function mark(el: Element | null | undefined, kind: string, id: string) {
  if (!el) return
  el.setAttribute('data-ds-kind', kind)
  el.setAttribute('data-ds-id', id)
}

/** Clona una línea/trazado como zona de impacto ancha e invisible. */
export function addHit(el: Element, kind: string, id: string) {
  const hit = el.cloneNode() as SVGElement
  for (const a of ['id', 'marker-start', 'marker-end', 'style', 'class', 'data-id']) hit.removeAttribute(a)
  hit.setAttribute('class', 'ds-hit')
  mark(hit, kind, id)
  el.after(hit)
}

/** Número final de un id ("..._12" → 12). */
export function trailingNumber(s: string | null | undefined): number {
  const m = s?.match(/(\d+)$/)
  return m ? Number(m[1]) : 0
}

export function sortByTrailing<T extends Element>(els: T[], attr: 'id' | 'data-id' = 'data-id'): T[] {
  return [...els].sort((a, b) => trailingNumber(a.getAttribute(attr)) - trailingNumber(b.getAttribute(attr)))
}

/** Extrae el nombre de un id con forma "<prefijo>-<nombre>-<n>" (p. ej. "x1-classId-Animal-0"). */
export function nameFromId(id: string, marker: string): string | null {
  const i = id.indexOf(marker + '-')
  if (i < 0) return null
  const rest = id.slice(i + marker.length + 1)
  const m = rest.match(/^(.*)-\d+$/)
  return m ? m[1] : null
}
