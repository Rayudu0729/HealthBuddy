export const LOW_BATTERY = 15

/** Battery percent with a warning badge below LOW_BATTERY %. */
export function Battery({ percent }: { percent: number | null }) {
  if (percent == null) return <span className="muted">Battery: unknown</span>
  const low = percent < LOW_BATTERY
  return (
    <span className="battery">
      Battery {percent}%{low && <span className="badge battery-low"> low battery</span>}
    </span>
  )
}
