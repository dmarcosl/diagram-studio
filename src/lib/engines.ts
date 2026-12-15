// Renderizadores de D2, nomnoml y WaveDrom, cargados bajo demanda (solo cuando se usan).

// ---------- D2 (WebAssembly en un worker) ----------
type D2Instance = InstanceType<typeof import('@terrastruct/d2').D2>
let d2Promise: Promise<D2Instance> | null = null

export async function renderD2(code: string, dark: boolean): Promise<string> {
  d2Promise ??= import('@terrastruct/d2').then((m) => new m.D2())
  const d2 = await d2Promise
  const result = await d2.compile(code, { layout: 'dagre' } as never)
  // Tema 0 (claro) / 200 (Dark Mauve)
  return d2.render(result.diagram, { ...(result.renderOptions ?? {}), themeID: dark ? 200 : 0, pad: 20, center: false } as never)
}

// ---------- nomnoml ----------
export async function renderNomnoml(code: string, dark: boolean): Promise<string> {
  const nomnoml = await import('nomnoml')
  // Directivas de estilo por defecto (las del propio código tienen prioridad, al ir después)
  const theme = dark
    ? '#stroke: #a9b1c7\n#fill: #262a36; #1f222c\n#background: transparent\n#font: Helvetica\n'
    : '#stroke: #33322E\n#fill: #eee8d5; #fdf6e3\n#background: transparent\n#font: Helvetica\n'
  return nomnoml.renderSvg(theme + code)
}

// ---------- WaveDrom ----------
export async function renderWaveDrom(source: Record<string, unknown>, dark: boolean): Promise<string> {
  const [wd, def, dk] = await Promise.all([import('wavedrom'), import('wavedrom/skins/default.js'), import('wavedrom/skins/dark.js')])
  const pick = (m: { default?: object }) => (m.default ?? m) as object
  const skins = { ...pick(def), ...pick(dk) }
  const config = (source.config ?? {}) as Record<string, unknown>
  const src = { ...source, config: { ...config, skin: config.skin ?? (dark ? 'dark' : 'default') } }
  const api = (wd.default ?? wd) as { renderAny: (i: number, s: unknown, skins: object) => unknown; onml: { stringify: (x: unknown) => string } }
  return api.onml.stringify(api.renderAny(0, src, skins))
}
