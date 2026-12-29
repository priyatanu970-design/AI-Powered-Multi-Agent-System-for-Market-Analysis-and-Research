import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Gauge } from 'lucide-react'
import { Evaluation } from '../api'

const pct = (r) => (r == null ? '—' : `${Math.round(r * 100)}%`)

// Small "Evaluation" chip on a finished report: citation coverage, correctness and time, linking to the task's evaluation.
export default function EvaluationChip({ taskId, ready }) {
  const [ev, setEv] = useState(null)
  useEffect(() => {
    if (!ready) return
    let live = true
    Evaluation.task(taskId).then((r) => live && setEv(r)).catch(() => live && setEv(null))
    return () => {
      live = false
    }
  }, [taskId, ready])
  const t = ev?.task
  if (!t?.citations) return null
  const c = t.citations
  const bad = c.correctness.mismatches > 0
  return (
    <Link to={`/evaluation?task=${taskId}`} title="Evaluation of this report: citation coverage, values re-derived from stored data, time taken"
      className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs ring-1 transition hover:ring-orange-500/50 ${bad ? 'bg-rose-500/10 text-rose-200 ring-rose-500/30' : 'bg-white/[0.05] text-beige-200 ring-white/12'}`}>
      <Gauge size={12} className="text-orange-400" aria-hidden />
      <span>Evaluation</span>
      <span className="tnum text-beige-400">coverage {pct(c.coverage.rate)} · correct {c.correctness.checks ? `${c.correctness.matches}/${c.correctness.checks}` : '—'}{t.seconds != null ? ` · ${t.seconds.toFixed(1)} s` : ''}</span>
    </Link>
  )
}
