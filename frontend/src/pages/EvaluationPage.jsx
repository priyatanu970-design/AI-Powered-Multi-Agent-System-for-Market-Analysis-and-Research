import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { BadgeCheck, Calculator, CheckCircle2, Clock, Coins, Gauge, Link2, ListChecks, RefreshCw, ShieldCheck, Target, XCircle } from 'lucide-react'
import { Evaluation } from '../api'
import { agentInfo } from '../agents'
import { Badge, RouteChip } from '../components/Badge'
import KpiTile from '../components/KpiTile'
import { useExperience } from '../components/Experience'
import { KeyTiles, SummaryCard } from '../components/SimpleView'
import Plot from '../components/Plot'
import { C, axis, baseLayout } from '../components/plotly'
import { SkeletonRows } from '../components/Skeleton'
import { Alert, Button, Card, Spinner } from '../components/ui'
import { dateTime } from '../format'

// Status colours (theme: green/red for good/bad, amber for warnings, grey for unavailable). Every chart also has a legend,
// hover labels and a table view, so no reading depends on colour alone.
const S = { ok: '#34d399', gaps: '#fcd34d', warn: '#f5b041', bad: '#f43f5e', grey: '#7a7a74', dim: '#3d3d3d', lime: '#d7f25a', olive: '#8fa63a' }
const SURFACE = '#141414'
const agentName = (a) => (a === 'report_builder' ? 'Report builder (pre-Module 8)' : agentInfo(a).name)
const shortName = (a) => agentName(a).replace(/ agent$/i, '') // chart labels: 'Market data', 'News & sentiment'...
// legend under the plot: a legend above or beside a horizontal bar chart squeezes the plot on phones
const BOTTOM_LEGEND = { orientation: 'h', x: 0, y: -0.14, yanchor: 'top', traceorder: 'normal', font: { size: 11 } }

export const pctText = (r, digits = 1) => (r == null ? '—' : `${(r * 100).toFixed(r === 1 || r === 0 ? 0 : digits)}%`)
export const secText = (s) => (s == null ? '—' : s >= 100 ? `${Math.round(s)} s` : `${s.toFixed(1)} s`)
const msText = (ms) => (ms == null ? '—' : secText(ms / 1000))
const bytes = (b) => (b == null ? '—' : b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.round(b / 1e3)} kB`)
const ROUTE_NAMES = { full: 'Full analysis', focus: 'Focus', comparison: 'Comparison', unknown: 'Before routing' }
const OUTCOME_TONE = { Completed: 'up', Partial: 'warn', Failed: 'down', Running: 'neutral' }

function Explain({ children }) {
  return <p className="text-xs leading-relaxed text-beige-500">{children}</p>
}

function TableView({ label = 'Show as a table', children }) {
  return (
    <details className="mt-3 text-sm">
      <summary className="cursor-pointer text-xs font-medium text-beige-400 hover:text-beige-200">{label}</summary>
      <div className="mt-2 overflow-x-auto">{children}</div>
    </details>
  )
}

function Th({ children, right }) {
  return <th className={`py-2 pr-3 text-xs font-medium uppercase tracking-wide text-beige-500 ${right ? 'text-right' : ''}`}>{children}</th>
}
function Td({ children, right, className = '' }) {
  return <td className={`py-2 pr-3 ${right ? 'tnum text-right' : ''} ${className}`}>{children}</td>
}

// ------------------------------------------------------------------------------------------------ charts
function donut(labels, values, colors, center, sub) {
  return {
    data: [{ type: 'pie', hole: 0.62, sort: false, direction: 'clockwise', labels, values, marker: { colors, line: { color: SURFACE, width: 2 } },
      textinfo: 'none', hovertemplate: '%{label}: %{value} (%{percent})<extra></extra>' }],
    layout: baseLayout({ margin: { l: 8, r: 8, t: 8, b: 8 }, showlegend: true, legend: { orientation: 'v', x: 1, y: 0.5, font: { size: 11 } },
      annotations: [{ text: `<b>${center}</b><br><span style="font-size:11px;color:${C.axis}">${sub}</span>`, showarrow: false, font: { size: 20, color: C.text }, x: 0.5, y: 0.5, xref: 'paper', yref: 'paper' }],
      hovermode: 'closest' }),
  }
}

function CompletionDonut({ c }) {
  const p = useMemo(() => donut(['Completed', 'Partial', 'Failed', 'Running'], [c.completed, c.partial, c.failed, c.running],
    [S.ok, S.warn, S.bad, S.grey], pctText(c.completion_rate), 'produced a report'), [c])
  return <Plot {...p} height={240} label={`Task outcomes: ${c.completed} completed, ${c.partial} partial, ${c.failed} failed, ${c.running} running`} />
}

const AGENT_STATUS = [
  ['completed', 'Completed', S.ok],
  ['completed_with_gaps', 'Completed with gaps', S.gaps],
  ['unavailable', 'Unavailable', S.grey],
  ['failed', 'Failed', S.bad],
  ['not_needed', 'Not needed', S.dim],
]

function AgentBars({ agents }) {
  const p = useMemo(() => {
    const names = agents.map((a) => shortName(a.agent))
    return {
      data: AGENT_STATUS.map(([k, name, color]) => ({ type: 'bar', orientation: 'h', name, y: names, x: agents.map((a) => a[k]),
        marker: { color, line: { color: SURFACE, width: 2 } }, hovertemplate: `%{y}: %{x} ${name.toLowerCase()}<extra></extra>` })),
      layout: baseLayout({ barmode: 'stack', legend: BOTTOM_LEGEND, margin: { l: 8, r: 12, t: 12, b: 96 }, hovermode: 'closest', bargap: 0.35,
        xaxis: axis({ title: { text: 'steps', font: { size: 11, color: C.axis }, standoff: 4 }, rangemode: 'tozero' }), yaxis: axis({ automargin: true, autorange: 'reversed' }) }),
    }
  }, [agents])
  return <Plot {...p} height={Math.max(260, 120 + agents.length * 34)} label="Steps per agent by final status" />
}

function AgentTimes({ rows }) {
  const p = useMemo(() => {
    const names = rows.map((a) => shortName(a.agent))
    const bar = (key, name, color) => ({ type: 'bar', orientation: 'h', name, y: names, x: rows.map((a) => (a[key] ?? 0) / 1000),
      marker: { color, line: { color: SURFACE, width: 2 } }, hovertemplate: `%{y} ${name}: %{x:.2f} s<extra></extra>` })
    return {
      data: [bar('median', 'Median', S.lime), bar('p90', '90th percentile', S.olive)],
      layout: baseLayout({ barmode: 'group', legend: BOTTOM_LEGEND, margin: { l: 8, r: 12, t: 12, b: 80 }, hovermode: 'closest', bargap: 0.3,
        xaxis: axis({ title: { text: 'seconds', font: { size: 11, color: C.axis } }, rangemode: 'tozero' }), yaxis: axis({ automargin: true, autorange: 'reversed' }) }),
    }
  }, [rows])
  return <Plot {...p} height={Math.max(260, 110 + rows.length * 40)} label="Response time per agent, median and 90th percentile" />
}

function TrendLine({ trend }) {
  const p = useMemo(() => ({
    data: [{ type: 'scatter', mode: 'lines+markers', name: 'Report time', x: trend.map((t) => t.created_at), y: trend.map((t) => t.seconds),
      text: trend.map((t) => `${t.ticker} #${t.task_id} · ${ROUTE_NAMES[t.mode || 'unknown']} · ${t.outcome}`),
      line: { color: S.lime, width: 2 }, marker: { size: 8, color: S.lime, line: { color: SURFACE, width: 2 } },
      hovertemplate: '%{text}<br>%{y:.1f} s<extra></extra>' }],
    layout: baseLayout({ showlegend: false, hovermode: 'closest', xaxis: axis({ type: 'date' }),
      yaxis: axis({ title: { text: 'seconds', font: { size: 11, color: C.axis } }, rangemode: 'tozero' }) }),
  }), [trend])
  return <Plot {...p} height={240} label="Response time of the last finished tasks" />
}

function CoverageBars({ reports }) {
  const p = useMemo(() => {
    const rows = reports.filter((r) => r.coverage != null).slice(0, 30).reverse()
    return {
      data: [{ type: 'bar', name: 'Citation coverage', width: rows.length < 4 ? 0.3 : undefined, x: rows.map((r) => `${r.ticker} #${r.task_id}`), y: rows.map((r) => r.coverage * 100),
        marker: { color: S.lime, line: { color: SURFACE, width: 2 } }, hovertemplate: '%{x}: %{y:.1f}% of fact / calculated blocks cited<extra></extra>' }],
      layout: baseLayout({ showlegend: false, hovermode: 'closest', bargap: 0.35, margin: { l: 48, r: 16, t: 16, b: 72 },
        xaxis: axis({ tickangle: -40, type: 'category' }), yaxis: axis({ range: [0, 105], ticksuffix: '%' }) }),
    }
  }, [reports])
  return <Plot {...p} height={260} label="Citation coverage per report" />
}

function LinkDonut({ l }) {
  const p = useMemo(() => donut(['Reachable', 'Redirected', 'Broken', 'Skipped', 'Not checked yet'],
    [l.reachable, l.redirected, l.broken, l.skipped, l.not_checked], [S.ok, S.lime, S.bad, S.grey, S.dim],
    l.healthy_rate == null ? '—' : pctText(l.healthy_rate), l.healthy_rate == null ? 'not checked' : 'healthy'), [l])
  return <Plot {...p} height={240} label={`Link check: ${l.reachable} reachable, ${l.redirected} redirected, ${l.broken} broken, ${l.skipped} skipped, ${l.not_checked} not checked`} />
}

// ------------------------------------------------------------------------------------------------ pieces
function checkValue(c, v) {
  if (v == null) return 'n/a'
  if (typeof v === 'string') return v
  if (c.kind === 'period_return' || (c.kind === 'ratio' && !c.label.startsWith('Debt-to-equity'))) return `${(v * 100).toFixed(2)}%`
  if (c.kind === 'ratio') return `${v.toFixed(3)}x`
  return v.toLocaleString(undefined, { maximumFractionDigits: 4 })
}
function tolText(c) {
  if (c.tolerance == null) return 'exact'
  if (c.kind === 'period_return' || (c.kind === 'ratio' && !c.label.startsWith('Debt-to-equity'))) return `±${(c.tolerance * 100).toFixed(3)} pp`
  return `±${c.tolerance}`
}

function ChecksTable({ items, showTask }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[720px] text-left text-sm">
        <thead><tr>{showTask && <Th>Report</Th>}<Th>Value</Th><Th right>Shown in report</Th><Th right>Re-derived</Th><Th right>Tolerance</Th><Th>From</Th><Th>Result</Th></tr></thead>
        <tbody className="divide-y divide-white/[0.05]">
          {items.map((c, i) => (
            <tr key={i}>
              {showTask && <Td><Link to={`/evaluation?task=${c.task_id}`} className="text-orange-400 hover:underline">{c.ticker} #{c.task_id}</Link></Td>}
              <Td className="max-w-[260px] truncate text-beige-200">{c.label}</Td>
              <Td right>{checkValue(c, c.shown)}</Td>
              <Td right>{checkValue(c, c.derived)}</Td>
              <Td right className="text-beige-500">{tolText(c)}</Td>
              <Td className="text-xs text-beige-500">{c.basis}</Td>
              <Td>{c.ok ? <Badge tone="up" icon={CheckCircle2}>match</Badge> : <Badge tone="down" icon={XCircle}>mismatch</Badge>}</Td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function ReportsTable({ reports }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[860px] text-left text-sm">
        <thead><tr><Th>Report</Th><Th>Routing</Th><Th>Status</Th><Th right>Time</Th><Th right>Sources</Th><Th right>Ext. requests</Th><Th right>Coverage</Th><Th right>Correctness</Th><Th /></tr></thead>
        <tbody className="divide-y divide-white/[0.05]">
          {reports.map((r) => (
            <tr key={r.task_id}>
              <Td>
                <div className="font-medium text-beige-100">{r.ticker} <span className="text-beige-500">#{r.task_id}</span></div>
                <div className="text-xs text-beige-500">{dateTime(r.created_at)}</div>
              </Td>
              <Td>{r.mode ? <RouteChip mode={r.mode} /> : <span className="text-xs text-beige-500">before routing</span>}</Td>
              <Td><Badge tone={OUTCOME_TONE[r.outcome]}>{r.outcome}</Badge></Td>
              <Td right>{secText(r.seconds)}</Td>
              <Td right>{r.sources}</Td>
              <Td right title={r.external_requests == null ? 'This task ran before requests were measured' : undefined}>{r.external_requests ?? 'not measured'}</Td>
              <Td right title={r.coverage == null && r.outcome !== 'Failed' ? 'Made before numbered citations existed' : undefined}>{r.coverage == null && r.outcome !== 'Failed' && r.outcome !== 'Running' ? <span className="text-xs text-beige-500">no citations</span> : pctText(r.coverage)}</Td>
              <Td right>{r.checks ? <span className={r.mismatches ? 'text-rose-300' : ''}>{r.checks - r.mismatches}/{r.checks}</span> : '—'}</Td>
              <Td>
                <div className="flex justify-end gap-3 whitespace-nowrap text-xs">
                  <Link to={`/evaluation?task=${r.task_id}`} className="text-orange-400 hover:underline">Details</Link>
                  <Link to={`/research/${r.task_id}`} className="text-orange-400 hover:underline">Open report</Link>
                </div>
              </Td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function CostCard({ cost, resources }) {
  return (
    <Card title="Cost and resources" icon={Coins}>
      <div className="flex flex-wrap items-baseline gap-3">
        <span className={`text-3xl font-semibold ${cost.verified ? 'text-beige-50' : 'text-amber-200'}`}>{cost.verified ? '₹0 / $0' : 'Not verified'}</span>
        <span className="text-sm text-beige-400">in API costs per report</span>
        {cost.verified && <Badge tone="up" icon={ShieldCheck}>verified</Badge>}
      </div>
      <ul className="mt-3 space-y-1.5 text-sm">
        {cost.checks.map((c) => (
          <li key={c.check} className="flex gap-2">
            {c.ok ? <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-emerald-300" aria-label="passed" /> : <XCircle size={15} className="mt-0.5 shrink-0 text-rose-300" aria-label="failed" />}
            <span><span className="text-beige-200">{c.check}</span> <span className="text-xs text-beige-500">({c.detail})</span></span>
          </li>
        ))}
      </ul>
      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          ['External data requests', resources.external_requests.median == null ? '—' : `${resources.external_requests.median}`, resources.measured_tasks ? `median per report, ${resources.measured_tasks} of ${resources.tasks} tasks measured` : `not measured yet: all ${resources.tasks} tasks ran before counting began`],
          ['Compute time', secText(resources.compute_seconds.median), 'median, sum of agent step times'],
          ['PDF size', bytes(resources.pdf_bytes.median), 'median per report'],
          ['Excel size', bytes(resources.xlsx_bytes.median), `median; Markdown ${bytes(resources.markdown_bytes.median)}`],
        ].map(([k, v, h]) => (
          <div key={k} className="rounded-xl bg-white/[0.03] p-3 ring-1 ring-white/[0.05]">
            <div className="text-[11px] uppercase tracking-wide text-beige-500">{k}</div>
            <div className="tnum mt-1 text-lg font-semibold text-beige-100">{v}</div>
            <div className="mt-0.5 text-[11px] text-beige-500">{h}</div>
          </div>
        ))}
      </div>
      <Explain>External requests count the calls that really went to Yahoo Finance (cached answers are not counted). Tasks run before this measurement existed show "not measured", never 0.</Explain>
    </Card>
  )
}

function CalculationCard() {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    Evaluation.calculations().then(setData).catch((e) => setError(e.message))
  }, [])
  const risk = data?.risk
  const models = data?.models
  return (
    <Card title="Calculation accuracy" icon={Calculator}>
      <Alert>{error}</Alert>
      {!data && !error && <SkeletonRows rows={4} />}
      {risk && !risk.available && <p className="text-sm text-amber-200">{risk.file}: {risk.reason}</p>}
      {risk?.available && (
        <div className="space-y-4 text-sm">
          <div>
            <div className="text-beige-200">Risk maths vs an independent pandas version</div>
            <div className="tnum text-2xl font-semibold text-beige-50">{risk.max_abs_difference === 0 ? '0' : risk.max_abs_difference.toExponential(1)}</div>
            <Explain>Largest absolute difference over {risk.measures_checked} measures (volatility, VaR, beta, drawdown...) for {risk.stocks_checked} NIFTY 50 stocks. See notebook 05.</Explain>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {risk.scenario_calibration.map((s) => (
              <div key={s.horizon} className="rounded-xl bg-white/[0.03] p-3 ring-1 ring-white/[0.05]">
                <div className="text-xs uppercase tracking-wide text-beige-500">Scenario band, {s.horizon}</div>
                <div className="tnum text-lg font-semibold text-beige-100">{pctText(s.inside_band)} inside</div>
                <Explain>Ideal 80% inside the 10-90% band; {pctText(s.below_bear)} fell below the bear case and {pctText(s.above_bull)} above the bull case (ideal 10% each), {s.test_points.toLocaleString()} test points.</Explain>
              </div>
            ))}
          </div>
          <div>
            <div className="text-beige-200">One-day VaR 95% breach rate</div>
            <div className="tnum text-lg font-semibold text-beige-100">{risk.var_breach.overall_pct?.toFixed(2)}% <span className="text-sm font-normal text-beige-500">(ideal 5.00%)</span></div>
            <Explain>Per stock {risk.var_breach.min_pct?.toFixed(2)}% to {risk.var_breach.max_pct?.toFixed(2)}% over {risk.var_breach.stocks} stocks. See notebook 05.</Explain>
          </div>
        </div>
      )}
      {models?.available && (
        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-1 2xl:grid-cols-2">
          {[['Trend model', models.trend, '03'], ['News sentiment model', models.sentiment, '04']].map(([title, m, nb]) => (
            <div key={title}>
              <div className="text-sm text-beige-200">{title} <span className="text-xs text-beige-500">(test set, see notebook {nb})</span></div>
              <div className="overflow-x-auto"><table className="mt-1 w-full text-left text-sm">
                <thead><tr><Th>Model</Th><Th right>Accuracy</Th><Th right>Macro F1</Th></tr></thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {m.models.map((r) => <tr key={r.model}><Td className="text-beige-300">{r.model}</Td><Td right>{pctText(r.test_accuracy)}</Td><Td right>{pctText(r.test_macro_f1)}</Td></tr>)}
                </tbody>
              </table></div>
            </div>
          ))}
        </div>
      )}
      {models && !models.available && <p className="mt-3 text-sm text-amber-200">{models.file}: {models.reason}</p>}
    </Card>
  )
}

function LinkCard({ links, taskId, onChecked }) {
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const run = async () => {
    setBusy(true)
    setMsg('')
    try {
      await Evaluation.checkLinks(taskId)
      onChecked()
    } catch (e) {
      setMsg(e.message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Card title="Link health" icon={Link2}
      actions={<Button variant="secondary" onClick={run} disabled={busy || !links.links} className="!px-3 !py-1.5 text-xs">
        <span className="flex items-center gap-1.5"><RefreshCw size={13} className={busy ? 'animate-spin' : ''} aria-hidden />{busy ? 'Checking links...' : 'Check links now'}</span></Button>}>
      {msg && <Alert kind="warning">{msg}</Alert>}
      {links.links === 0 ? <p className="text-sm text-beige-400">No source links yet.</p> : <LinkDonut l={links} />}
      <Explain>
        {links.checked ? `Checked at ${dateTime(links.checked_at)}` : 'Not checked yet'} · the newest {links.links} of {links.total_links} source links · HEAD then GET, 5 s timeout, results kept 24 h, at most one check every 10 minutes.
        Optional: never part of making a report. Sites that refuse automated checks (401, 403, 429) are shown as skipped, not broken.
      </Explain>
      {links.results?.length > 0 && (
        <TableView label={`Show broken, redirected and skipped links (${links.results.length})`}>
          <table className="w-full min-w-[560px] text-left text-sm">
            <thead><tr><Th>Link</Th><Th>Outcome</Th><Th>Detail</Th></tr></thead>
            <tbody className="divide-y divide-white/[0.05]">
              {links.results.map((r) => (
                <tr key={r.url}>
                  <Td className="max-w-[320px] truncate"><a href={r.url} target="_blank" rel="noreferrer" className="text-orange-400 hover:underline">{r.url}</a></Td>
                  <Td><Badge tone={r.outcome === 'broken' ? 'down' : r.outcome === 'redirected' ? 'accent' : 'neutral'}>{r.outcome}</Badge></Td>
                  <Td className="text-xs text-beige-500">{r.detail}</Td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableView>
      )}
    </Card>
  )
}

// ------------------------------------------------------------------------------------------------ one task
function TaskPanel({ id, onClose }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const load = useCallback(() => {
    Evaluation.task(id).then(setData).catch((e) => setError(e.message))
  }, [id])
  useEffect(() => {
    setData(null)
    setError('')
    load()
  }, [load])
  const t = data?.task
  const c = t?.citations
  return (
    <Card id="task-evaluation" title={t ? `Evaluation of ${t.ticker} #${t.task_id}` : `Evaluation of task #${id}`} icon={ListChecks}
      actions={<div className="flex gap-3 text-xs"><Link to={`/research/${id}`} className="text-orange-400 hover:underline">Open report</Link><button onClick={onClose} className="text-beige-400 hover:text-beige-100">Back to all tasks</button></div>}>
      <Alert>{error}</Alert>
      {!data && !error && <SkeletonRows rows={5} />}
      {t && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            {t.mode && <RouteChip mode={t.mode} />}
            <Badge tone={OUTCOME_TONE[t.outcome]}>{t.outcome}</Badge>
            {t.request_text && <span className="text-beige-400">“{t.request_text}”</span>}
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8">
            {[
              ['Time', secText(t.seconds)], ['Coverage', pctText(c?.coverage.rate)], ['Resolution', pctText(c?.resolution.rate)],
              ['Source completeness', pctText(c?.source_completeness.rate)],
              ['Correctness', c ? `${c.correctness.matches}/${c.correctness.checks}` : '—'],
              ['Ext. requests', t.resources.external_requests ?? 'not measured'], ['Compute', secText(t.resources.compute_seconds)], ['PDF', bytes(t.resources.pdf_bytes)],
            ].map(([k, v]) => (
              <div key={k} className="rounded-xl bg-white/[0.03] p-3 ring-1 ring-white/[0.05]">
                <div className="text-[11px] uppercase tracking-wide text-beige-500">{k}</div>
                <div className="tnum mt-1 font-semibold text-beige-100">{v}</div>
              </div>
            ))}
          </div>
          {!c && <p className="text-sm text-beige-400">This task has no report, so there is nothing to check for citations.</p>}
          {c && (
            <>
              <div>
                <h3 className="mb-2 text-sm font-medium text-beige-200">Correctness spot check ({c.correctness.checks} values re-derived from stored data)</h3>
                {c.correctness.items.length ? <ChecksTable items={c.correctness.items} /> : <p className="text-sm text-beige-400">No checkable values in this report.</p>}
                {c.correctness.not_checkable.length > 0 && <Explain>Not checkable (no stored value to compare): {c.correctness.not_checkable.join('; ')}</Explain>}
              </div>
              <div className="grid gap-3 text-sm md:grid-cols-3">
                <div><span className="text-beige-200">Uncited fact / calculated blocks:</span> {c.coverage.uncited.length ? c.coverage.uncited.map((u) => `${u.section}${u.heading ? ` / ${u.heading}` : ''}`).join(', ') : 'none'}</div>
                <div><span className="text-beige-200">Citations without a source:</span> {c.resolution.unresolved_ids.length ? c.resolution.unresolved_ids.join(', ') : 'none'}</div>
                <div><span className="text-beige-200">Interpretations without citations:</span> {c.uncited_interpretations.without_citation} of {c.uncited_interpretations.interpretations}</div>
              </div>
              {c.source_completeness.incomplete.length > 0 && <Explain>Sources missing details: {c.source_completeness.incomplete.map((s) => `${s.id} (${s.missing.join(', ')})`).join('; ')}</Explain>}
              <Explain>{c.source_completeness.internal_sources} internal source(s) (model files, run log) have no web link by design and are not counted in source completeness.</Explain>
            </>
          )}
          <div className="overflow-x-auto">
            <h3 className="mb-2 text-sm font-medium text-beige-200">Steps</h3>
            <table className="w-full min-w-[520px] text-left text-sm">
              <thead><tr><Th>Step</Th><Th>Agent</Th><Th>Status</Th><Th right>Attempts</Th><Th right>Time</Th></tr></thead>
              <tbody className="divide-y divide-white/[0.05]">
                {t.steps.map((s) => (
                  <tr key={s.step}><Td className="text-beige-300">{s.step}</Td><Td>{agentName(s.agent)}</Td><Td>{s.status.replace(/_/g, ' ')}</Td><Td right>{s.attempts}</Td><Td right>{msText(s.duration_ms)}</Td></tr>
                ))}
              </tbody>
            </table>
          </div>
          <LinkCard links={data.links} taskId={t.task_id} onChecked={load} />
        </div>
      )}
    </Card>
  )
}

// ------------------------------------------------------------------------------------------------ page
export default function EvaluationPage() {
  const [params, setParams] = useSearchParams()
  const taskId = params.get('task')
  const { detailed } = useExperience()
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const load = useCallback(() => {
    Evaluation.summary().then(setData).catch((e) => setError(e.message))
  }, [])
  useEffect(load, [load])
  useEffect(() => {
    if (taskId) document.getElementById('task-evaluation')?.scrollIntoView({ block: 'start' })
  }, [taskId, data])

  const head = (
    <div>
      <h1 className="flex items-center gap-2 text-2xl font-semibold text-beige-50"><Gauge size={22} className="text-orange-400" aria-hidden /> Evaluation</h1>
      <p className="mt-1 text-sm text-beige-400">
        How well the research system works, measured from your own stored research tasks{data && !data.empty ? ` (${data.tasks_evaluated} task${data.tasks_evaluated === 1 ? '' : 's'}, newest ${data.task_limit} at most)` : ''}. Nothing here is estimated.
      </p>
    </div>
  )
  if (error) return <div className="space-y-6">{head}<Alert>{error}</Alert></div>
  if (!data) return <div className="space-y-6">{head}<Spinner /></div>
  if (data.empty)
    return (
      <div className="space-y-6">
        {head}
        <Card>
          <div className="py-10 text-center">
            <Gauge size={28} className="mx-auto text-orange-400" aria-hidden />
            <p className="mt-3 text-beige-200">Run a research task to see evaluation results</p>
            <Link to="/research" className="mt-3 inline-block text-sm text-orange-400 hover:underline">Start a research task</Link>
          </div>
        </Card>
        <CalculationCard />
      </div>
    )

  const { completion: c, timing: t, citations: ci, links: l, cost, resources, retries } = data
  const corr = ci.correctness
  // reports made before numbered citations existed (Module 8) have no structured report to check
  const older = data.reports.filter((r) => (r.outcome === 'Completed' || r.outcome === 'Partial') && r.coverage == null).length
  const scopeNote = ` across ${ci.reports} report${ci.reports === 1 ? '' : 's'} with numbered citations${older ? ` (${older} older report${older === 1 ? '' : 's'} predate citations)` : ''}`
  const simpleSummary = {
    summary: [
      `${c.completed + c.partial} of ${c.finished} finished research tasks produced a report${c.partial ? ` (${c.partial} with a section missing)` : ''}.`,
      `A report took ${secText(t.per_report_seconds.median)} in the middle case.`,
      corr.checks ? `${corr.matches} of ${corr.checks} numbers in the reports matched the stored data when recomputed.` : 'No report with numbered citations can be checked yet.',
      cost.verified ? 'Each report cost nothing in paid services: no AI service and no API key were used.' : 'The zero-cost check did not pass; see the Detailed view.',
    ],
    tiles: [
      { label: 'Reports produced', value: pctText(c.completion_rate), means: 'Share of finished tasks that ended with a report.' },
      { label: 'Typical time', value: secText(t.per_report_seconds.median), means: 'From asking to getting the report, middle case.' },
      { label: 'Numbers correct', value: pctText(corr.rate), tone: corr.matches < corr.checks ? 'down' : null, means: 'Report numbers that match the stored data when recomputed.' },
      { label: 'Cost per report', value: cost.verified ? '₹0 / $0' : 'Not verified', means: 'No paid AI service or API key is used.' },
    ],
  }
  if (!detailed) {
    return (
      <div className="space-y-6">
        {head}
        {taskId && <TaskPanel id={taskId} onClose={() => setParams({})} />}
        <SummaryCard data={simpleSummary} />
        <KeyTiles tiles={simpleSummary.tiles} />
        <div className="grid gap-6 lg:grid-cols-2">
          <Card title="Task outcomes" icon={CheckCircle2}><CompletionDonut c={c} /></Card>
          <Card title="Agent success" icon={ListChecks}><AgentBars agents={data.agents} /></Card>
        </div>
        <p className="text-xs text-beige-500">Switch to Detailed for response times per agent, citation checks per report, link health, mismatches, resource use and the calculation-accuracy validation.</p>
      </div>
    )
  }
  return (
    <div className="space-y-6">
      {head}
      {taskId && <TaskPanel id={taskId} onClose={() => setParams({})} />}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-6">
        <KpiTile icon={CheckCircle2} label="Completion rate" text={pctText(c.completion_rate)}
          hint={`${c.completed + c.partial} of ${c.finished} finished tasks produced a report (${c.completed} complete, ${c.partial} partial)${c.running ? `; ${c.running} running` : ''}`} />
        <KpiTile icon={Clock} label="Median response time" text={secText(t.per_report_seconds.median)}
          hint={`Start to finished report, ${t.per_report_seconds.count} tasks; 90% within ${secText(t.per_report_seconds.p90)}`} />
        <KpiTile icon={Target} label="Citation coverage" text={pctText(ci.coverage.rate)}
          hint={`${ci.coverage.cited} of ${ci.coverage.blocks} fact and calculated blocks cite a source${scopeNote}`} />
        <KpiTile icon={BadgeCheck} label="Citation correctness" text={pctText(corr.rate)} tone={corr.matches < corr.checks ? 'text-rose-300' : undefined}
          hint={`${corr.matches} of ${corr.checks} cited values match when re-derived from stored data${scopeNote}`} />
        <KpiTile icon={Link2} label="Link health" text={l.healthy_rate == null ? 'Not checked' : pctText(l.healthy_rate)}
          hint={l.checked ? `${l.reachable + l.redirected} of ${l.reachable + l.redirected + l.broken} checked links answer · ${dateTime(l.checked_at)}` : 'Run the optional link check below'} />
        <KpiTile icon={Coins} label="API cost per report" text={cost.verified ? '₹0 / $0' : 'Not verified'} tone={cost.verified ? undefined : 'text-amber-200'}
          hint={cost.verified ? 'Verified: no LLM, no API key, free data provider' : 'A check failed: see Cost and resources'} />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Task outcomes" icon={CheckCircle2}>
          <CompletionDonut c={c} />
          <TableView>
            <table className="w-full min-w-[420px] text-left text-sm">
              <thead><tr><Th>Routing</Th><Th right>Tasks</Th><Th right>Completed</Th><Th right>Partial</Th><Th right>Failed</Th><Th right>Produced a report</Th></tr></thead>
              <tbody className="divide-y divide-white/[0.05]">
                {Object.entries(c.by_routing).map(([k, v]) => (
                  <tr key={k}><Td>{ROUTE_NAMES[k] || k}</Td><Td right>{v.total}</Td><Td right>{v.completed}</Td><Td right>{v.partial}</Td><Td right>{v.failed}</Td><Td right>{pctText(v.completion_rate)}</Td></tr>
                ))}
              </tbody>
            </table>
          </TableView>
          <Explain>Completed = every requested section; Partial = a report with a section unavailable; Failed = no report.
            Retries: {retries.retries_used} used on {retries.steps_retried} step(s); {retries.recovered} of them recovered a result.</Explain>
        </Card>
        <Card title="Agent success" icon={ListChecks}>
          <AgentBars agents={data.agents} />
          <TableView>
            <table className="w-full min-w-[560px] text-left text-sm">
              <thead><tr><Th>Agent</Th>{AGENT_STATUS.map(([k, n]) => <Th key={k} right>{n}</Th>)}<Th right>Success</Th></tr></thead>
              <tbody className="divide-y divide-white/[0.05]">
                {data.agents.map((a) => <tr key={a.agent}><Td>{agentName(a.agent)}</Td>{AGENT_STATUS.map(([k]) => <Td key={k} right>{a[k]}</Td>)}<Td right>{pctText(a.success_rate)}</Td></tr>)}
              </tbody>
            </table>
          </TableView>
          <Explain>Success = completed (with or without gaps) out of the steps that ran; "not needed" steps did not run.</Explain>
        </Card>
        <Card title="Response time per agent" icon={Clock}>
          {t.per_agent_ms.length ? <AgentTimes rows={t.per_agent_ms} /> : <p className="text-sm text-beige-400">No timed steps yet.</p>}
          <TableView>
            <table className="w-full min-w-[480px] text-left text-sm">
              <thead><tr><Th>Agent</Th><Th right>Steps</Th><Th right>Mean</Th><Th right>Median</Th><Th right>90th pct</Th><Th right>Max</Th></tr></thead>
              <tbody className="divide-y divide-white/[0.05]">
                {t.per_agent_ms.map((a) => <tr key={a.agent}><Td>{agentName(a.agent)}</Td><Td right>{a.count}</Td><Td right>{msText(a.mean)}</Td><Td right>{msText(a.median)}</Td><Td right>{msText(a.p90)}</Td><Td right>{msText(a.max)}</Td></tr>)}
              </tbody>
            </table>
          </TableView>
          {t.slowest_agent && <Explain>Slowest agent by median: {agentName(t.slowest_agent.agent)} ({msText(t.slowest_agent.median_ms)}). Times come from each step's recorded duration.</Explain>}
        </Card>
        <Card title={`Response time trend (last ${t.trend.length})`} icon={Clock}>
          {t.trend.length ? <TrendLine trend={t.trend} /> : <p className="text-sm text-beige-400">No finished tasks yet.</p>}
          <Explain>Seconds from the start of each task to its finished report. A manual retry of a step extends its task's time.</Explain>
        </Card>
        <Card title="Citation coverage per report" icon={Target}>
          {ci.reports ? <CoverageBars reports={data.reports} /> : <p className="text-sm text-beige-400">No reports yet.</p>}
          <Explain>
            {older > 0 && `${older} report${older === 1 ? ' was' : 's were'} made before numbered citations were added (Module 8), so only ${ci.reports} can be checked. `}
            Resolution: {ci.resolution.resolved} of {ci.resolution.citations} citations point to a listed source ({pctText(ci.resolution.rate)}).
            Source completeness: {ci.source_completeness.complete} of {ci.source_completeness.external_sources} external sources have a link and a retrieved time, and news a published date ({pctText(ci.source_completeness.rate)}).
            Interpretations without a citation: {ci.uncited_interpretations} of {ci.interpretations}.
          </Explain>
        </Card>
        <LinkCard links={l} onChecked={load} />
      </div>

      <Card title="Per-report evaluation" icon={ListChecks} bodyClass="p-0 sm:p-5">
        <div className="px-5 pt-4 sm:p-0"><Explain>Correctness = values re-derived from the stored data that match the report (last close, period return, five ratios per fiscal year, news dates).</Explain></div>
        <div className="p-3 sm:p-0"><ReportsTable reports={data.reports} /></div>
      </Card>

      <Card title={`Mismatches (${data.mismatches.length})`} icon={XCircle}>
        {data.mismatches.length === 0 ? (
          <p className="text-sm text-beige-300">No mismatches: all {corr.checks} checked values matched the stored data{corr.not_checkable ? ` (${corr.not_checkable} value(s) had no stored value to compare)` : ''}.</p>
        ) : <ChecksTable items={data.mismatches} showTask />}
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <CostCard cost={cost} resources={resources} />
        <CalculationCard />
      </div>
      <p className="text-xs text-beige-500">Computed {dateTime(data.generated_at)} from stored data; only link check results are saved.</p>
    </div>
  )
}
