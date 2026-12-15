type Dir = 'TD' | 'LR' | 'BT' | 'RL'

const ARROWS: Record<Dir, string> = { TD: '↓', LR: '→', BT: '↑', RL: '←' }

/** Selector de dirección (↓ → ↑ ←) para los diagramas con disposición automática. */
export function DirectionControl<D extends Dir>({
  value,
  onChange,
  disabled,
  title,
  options = ['TD', 'LR', 'BT', 'RL'] as D[],
}: {
  value: D | undefined
  onChange: (d: D) => void
  disabled?: boolean
  title: string
  options?: D[]
}) {
  return (
    <div className="seg" title={title}>
      {options.map((d) => (
        <button key={d} className={value === d ? 'on' : ''} disabled={disabled} onClick={() => onChange(d)}>
          {ARROWS[d]} {d}
        </button>
      ))}
    </div>
  )
}
