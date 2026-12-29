import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, Network } from 'lucide-react'
import { Evaluation, Research } from '../api'
import { AGENT_ORDER, AGENTS } from '../agents'
import AgentMap from '../components/AgentMap'
import { useExperience } from '../components/Experience'
import { RouteChip } from '../components/Badge'
import { Skeleton } from '../components/Skeleton'
import useTaskSteps from '../hooks/useTaskSteps'
import { Alert, Card } from '../components/ui'

// The logged-in "Agents" page: who does what (same names and roles as the map, the report badges and the landing page),
// each agent's real success rate and median time over your research (Evaluation service), and the agent map of your latest run.
const HIGHLIGHT = ['fundamental_analysis', 'risk_analysis']
const pctText = (v) => (v == null ? 'n/a' : `${Math.round(v * 100)}%`)
const msText = (v) => (v == null ? 'n/a' : v >= 1000 ? `${(v / 1000).toFixed(1)} s` : `${Math.round(v)} ms`)

function LatestMap({ id }) {
  const [live, setLive] = useState(true) // poll only while the task is still running
  const { data, error } = useTaskSteps(id, live)
  const [sel, setSel] = useState(null)
  const status = data?.status
  useEffect(() => {
    if (status && !['Pending', 'Processing'].includes(status)) setLive(false)
  }, [status])
  if (error) return <Alert>{error}</Alert>
  if (!data) return <Skeleton className="h-60 w-full rounded-xl" />
  return (
    <>
      {data.request?.text && <p className="mb-2 text-sm text-beige-200"><span className="text-beige-500">Request:</span> “{data.request.text}”</p>}
      {data.mode && <p className="mb-3 flex flex-wrap items-center gap-2 text-xs text-beige-400"><RouteChip mode={data.mode} scope={data.scope} />{data.plan_note}</p>}
      <AgentMap data={data} selected={sel} onSelect={setSel} onShowTimeline={() => {}} reportSections={[]} />
      <Link to={`/research/${id}#agent-map`} className="mt-3 inline-flex items-center gap-1 text-sm text-orange-300 hover:underline">Open this research <ArrowRight size={14} /></Link>
    </>
  )
}

export default function AgentsPage() {
  const { detailed } = useExperience()
  const [latest, setLatest] = useState({ loading: true })
  const [ev, setEv] = useState(null)
  const [evError, setEvError] = useState('')

  useEffect(() => {
    Research.history({ limit: 1, sort: 'newest' }).then((d) => setLatest({ id: d.items?.[0]?.task_id ?? null })).catch((e) => setLatest({ error: e.message }))
    Evaluation.summary().then(setEv).catch((e) => setEvError(e.message))
  }, [])

  const stat = (key) => {
    if (!ev || ev.empty) return null
    if (key === 'supervisor') return { rate: ev.completion?.completion_rate, ran: ev.completion?.finished, timeMs: ev.timing?.per_report_seconds?.median != null ? ev.timing.per_report_seconds.median * 1000 : null, rateLabel: 'tasks finished with a report', timeLabel: 'median per report' }
    const a = (ev.agents || []).find((x) => x.agent === key)
    const t = (ev.timing?.per_agent_ms || []).find((x) => x.agent === key)
    return { rate: a?.success_rate, ran: a?.ran, timeMs: t?.median, p90: t?.p90, rateLabel: 'of the steps it ran succeeded', timeLabel: 'median time per step' }
  }

  return (
    <div className="enter space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-beige-50 sm:text-3xl">Agents</h1>
        <p className="mt-1 max-w-2xl text-sm text-beige-400">The Supervisor plans each request and hands the steps to specialised agents; the Report generation agent writes one cited report. Success rates and times below come from your own research tasks.</p>
      </div>
      {evError && <Alert kind="warning">Agent statistics are unavailable: {evError}</Alert>}

      <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" data-agent-cards>
        {AGENT_ORDER.map((key) => {
          const a = AGENTS[key]
          const Icon = a.icon
          const s = stat(key)
          const hi = HIGHLIGHT.includes(key)
          return (
            <li key={key} className={`panel flex flex-col p-5 ${hi ? 'ring-1 ring-orange-500/40' : ''}`}>
              <div className="flex items-center justify-between gap-2">
                <span className={`grid h-10 w-10 place-items-center rounded-xl ${hi ? 'bg-orange-500 text-ink-950' : 'bg-white/[0.05] text-orange-300 ring-1 ring-white/10'}`}><Icon size={18} aria-hidden /></span>
                <span className="rounded-full bg-orange-500/10 px-2.5 py-0.5 text-xs font-medium text-orange-200 ring-1 ring-orange-500/25">{a.role}</span>
              </div>
              <h2 className="mt-4 font-semibold text-beige-50">{a.name}</h2>
              <p className="mt-1 flex-1 text-sm text-beige-400">{a.does}</p>
              <dl className="tnum mt-4 grid grid-cols-2 gap-2 text-xs">
                {!ev && !evError ? <><Skeleton className="h-10" /><Skeleton className="h-10" /></> : s && s.ran ? (
                  <>
                    <div className="rounded-lg bg-white/[0.02] px-2.5 py-2 ring-1 ring-white/[0.05]" title={s.rateLabel}><dt className="text-beige-500">Success</dt><dd className="text-base font-semibold text-beige-50">{pctText(s.rate)}</dd>{detailed && <dd className="text-[10px] text-beige-500">{s.ran} run(s)</dd>}</div>
                    <div className="rounded-lg bg-white/[0.02] px-2.5 py-2 ring-1 ring-white/[0.05]" title={s.timeLabel}><dt className="text-beige-500">Median time</dt><dd className="text-base font-semibold text-beige-50">{msText(s.timeMs)}</dd>{detailed && s.p90 != null && <dd className="text-[10px] text-beige-500">p90 {msText(s.p90)}</dd>}</div>
                  </>
                ) : <p className="col-span-2 text-beige-500">{ev?.empty ? 'No research yet.' : 'Not run in your research yet.'}</p>}
              </dl>
              <Link to={a.see} className="mt-4 inline-flex items-center gap-1 self-start text-sm font-medium text-orange-300 hover:underline">See it in action <ArrowRight size={14} aria-hidden /><span className="sr-only"> - {a.name}</span></Link>
            </li>
          )
        })}
      </ul>

      <Card title="Agent map of your latest research" icon={Network}>
        {latest.loading ? <Skeleton className="h-60 w-full rounded-xl" /> : latest.error ? <Alert>{latest.error}</Alert> : latest.id ? <LatestMap id={latest.id} /> : (
          <p className="text-sm text-beige-300">You have not run any research yet. <Link to="/research" className="text-orange-300 hover:underline">Start one</Link> and the map shows each agent at work.</p>
        )}
      </Card>
      {detailed && ev && !ev.empty && <p className="text-xs text-beige-500">Statistics over your last {ev.tasks_evaluated} task(s), from the Evaluation service (success = completed or completed with gaps / steps that ran; not-needed steps are not counted).</p>}
    </div>
  )
}
