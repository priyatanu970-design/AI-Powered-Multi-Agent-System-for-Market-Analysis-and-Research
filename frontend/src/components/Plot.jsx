import { useEffect, useRef, useState } from 'react'
import { chartConfig } from './chartTheme'
import { loadPlotly, purgeChart } from './plotly'
import { Skeleton } from './Skeleton'

// A Plotly chart with a fixed height (no layout shift) that loads Plotly on first use and uses the shared theme's config
// (PNG download, responsive). onClick receives Plotly's click event (e.g. open the article behind a point).
export default function Plot({ data, layout, height = 320, label, filename, onClick, className = '' }) {
  const el = useRef(null)
  const [ready, setReady] = useState(false)
  const click = useRef(onClick)
  click.current = onClick
  useEffect(() => {
    let cancelled = false
    loadPlotly().then((Plotly) => {
      if (cancelled || !el.current) return
      Plotly.react(el.current, data, { ...layout, height, autosize: true }, chartConfig(Plotly, filename || label))
      if (!el.current.dataset.clickBound) {
        el.current.on?.('plotly_click', (ev) => click.current?.(ev))
        el.current.dataset.clickBound = '1'
      }
      setReady(true)
    })
    return () => {
      cancelled = true
    }
  }, [data, layout, height, filename, label])
  useEffect(() => {
    const node = el.current
    return () => purgeChart(node)
  }, [])
  return (
    <div className={`relative ${className}`} style={{ height }} role="img" aria-label={label} data-chart={label}>
      {!ready && <Skeleton className="absolute inset-0 h-full w-full rounded-xl" />}
      <div ref={el} className="w-full" data-plot />
    </div>
  )
}
