import { ArrowDown, ArrowUp, Lightbulb, Minus } from 'lucide-react'
import { Term, useExperience } from './Experience'
import { formatMeasure } from '../simple'

// The Simple view's building blocks: a plain-language summary card and up to 5 big key numbers, each with a
// one-line "What this means". They render nothing in the Detailed view (which shows the full tables instead).

export function SummaryCard({ data, title = 'In plain words', sourcesHref, className = '' }) {
  const { detailed } = useExperience()
  if (detailed || !data?.summary?.length) return null
  return (
    <div className={`rounded-xl border border-orange-500/20 bg-orange-500/[0.05] px-4 py-3 ${className}`} data-simple-summary>
      <p className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-orange-300"><Lightbulb size={13} aria-hidden />{title}</p>
      <p className="text-sm leading-relaxed text-beige-100">{data.summary.join(' ')}</p>
      {sourcesHref && <a href={sourcesHref} className="mt-1 inline-block text-xs text-orange-300 hover:underline">sources</a>}
    </div>
  )
}

const toneCls = { up: 'text-emerald-300', down: 'text-rose-300', warn: 'text-amber-200' }

export function KeyTiles({ tiles, max = 5, className = '' }) {
  const { detailed } = useExperience()
  if (detailed || !tiles?.length) return null
  const shown = tiles.slice(0, max)
  return (
    <dl className={`grid gap-3 sm:grid-cols-2 ${shown.length >= 4 ? 'xl:grid-cols-4' : 'lg:grid-cols-3'} ${className}`} data-key-tiles>
      {shown.map((t) => (
        <div key={t.label} className="rounded-xl bg-white/[0.025] px-4 py-3 ring-1 ring-white/[0.06]">
          <dt className="text-xs uppercase tracking-[0.1em] text-beige-500">{t.term ? <Term k={t.term}>{t.label}</Term> : t.label}</dt>
          <dd className={`tnum mt-1 text-2xl font-semibold capitalize ${toneCls[t.tone] || 'text-beige-50'}`}>{t.value}</dd>
          {t.means && <dd className="mt-1 text-xs leading-snug text-beige-400"><span className="text-beige-300">What this means:</span> {t.means}</dd>}
        </div>
      ))}
    </dl>
  )
}

// Comparison, Simple view: verdict-free bullets + 5 measures with up/down arrows (no winner, no advice)
export function CompareQuick({ data, tickers }) {
  if (!data) return null
  const arrow = (v, all) => {
    const nums = all.filter((x) => typeof x === 'number')
    if (typeof v !== 'number' || nums.length < 2) return <Minus size={13} className="text-beige-500" aria-hidden />
    if (v === Math.max(...nums)) return <ArrowUp size={13} className="text-beige-200" aria-label="highest" />
    if (v === Math.min(...nums)) return <ArrowDown size={13} className="text-beige-400" aria-label="lowest" />
    return <Minus size={13} className="text-beige-500" aria-hidden />
  }
  return (
    <div className="space-y-4" data-compare-quick>
      <div>
        <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-orange-300">Quick verdict-free summary</p>
        <ul className="list-disc space-y-1 pl-5 text-sm text-beige-100">{data.bullets.map((b) => <li key={b}>{b}</li>)}</ul>
      </div>
      <div className="overflow-x-auto">
        <table className="tnum w-full text-sm">
          <thead className="text-left text-[11px] uppercase tracking-[0.08em] text-beige-500">
            <tr><th className="py-1.5 pr-3 font-medium">Measure</th>{tickers.map((t) => <th key={t} className="px-3 py-1.5 text-right font-medium">{t}</th>)}</tr>
          </thead>
          <tbody>
            {data.measures.map((m) => {
              const all = tickers.map((t) => m.values[t])
              return (
                <tr key={m.key} className="border-t border-white/[0.05]">
                  <td className="py-1.5 pr-3 text-beige-300">{m.label}<span className="block text-[11px] text-beige-500">{m.hint}</span></td>
                  {tickers.map((t) => <td key={t} className="px-3 py-1.5 text-right text-beige-50"><span className="inline-flex items-center gap-1">{formatMeasure(m.values[t], m.fmt)} {arrow(m.values[t], all)}</span></td>)}
                </tr>
              )
            })}
          </tbody>
        </table>
        <p className="mt-1.5 text-[11px] text-beige-500">Arrows mark the highest and lowest value of each row; they are not a ranking or a recommendation.</p>
      </div>
    </div>
  )
}
