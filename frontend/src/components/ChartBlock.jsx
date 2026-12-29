import { Info } from 'lucide-react'
import { LabelMark, useExperience } from './Experience'

// The frame every chart sits in: a title with its Fact / Calculated label, the chart, and under it
//  - Simple view: one "What this means" line built from the real values (`means`)
//  - Detailed view: the exact values (`values`: [label, value] pairs) and the method (`method`)
// `unavailable` (a reason) replaces the chart with a clear "not available" state; nothing is drawn in its place.
export default function ChartBlock({ title, label = 'calculated', means, values, method, unavailable, children, actions, id, className = '', height = 220 }) {
  const { detailed } = useExperience()
  return (
    <figure id={id} className={`min-w-0 scroll-mt-28 ${className}`} data-chart-block={title}>
      {(title || actions) && (
        <figcaption className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <span className="flex min-w-0 items-center gap-2 text-sm font-semibold text-beige-100">
            {title}
            <LabelMark kind={label} />
          </span>
          {actions}
        </figcaption>
      )}
      {unavailable ? (
        <div className="grid place-items-center rounded-xl border border-dashed border-white/10 bg-white/[0.015] px-4 text-center" style={{ minHeight: Math.min(height, 160) }} data-unavailable>
          <p className="text-sm text-beige-400"><span className="font-medium text-beige-300">Not available.</span> {unavailable}</p>
        </div>
      ) : children}
      {!unavailable && !detailed && means && (
        <p className="mt-2 flex items-start gap-1.5 text-sm text-beige-200" data-means>
          <Info size={14} className="mt-0.5 shrink-0 text-orange-400" aria-hidden />
          <span><b className="font-medium text-orange-200">What this means:</b> {means}</span>
        </p>
      )}
      {!unavailable && detailed && (values?.length > 0 || method) && (
        <div className="mt-2 space-y-1" data-exact>
          {values?.length > 0 && (
            <dl className="tnum flex flex-wrap gap-x-4 gap-y-1 text-xs">
              {values.map(([k, v]) => (
                <div key={k} className="flex gap-1"><dt className="text-beige-500">{k}</dt><dd className="font-medium text-beige-100">{v}</dd></div>
              ))}
            </dl>
          )}
          {method && <p className="text-[11px] text-beige-500">Method: {method}</p>}
        </div>
      )}
    </figure>
  )
}
