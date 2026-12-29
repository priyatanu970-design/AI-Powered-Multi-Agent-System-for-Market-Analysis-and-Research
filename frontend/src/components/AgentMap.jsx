import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useExperience } from './Experience'
import { ArrowDownToLine, FileStack, ListOrdered, MessageSquareText, X } from 'lucide-react'
import { AGENTS, agentInfo, agentKey } from '../agents'

// Live map of the Supervisor's LangGraph flow for one research task, drawn from the real plan (GET /api/research/{id}/steps:
// steps, depends_on, role, status). Left to right: your request -> Supervisor -> the planned steps by dependency -> PDF / Markdown / Excel.

const W = { request: 100, supervisor: 116, step: 134, outputs: 114 }
const H = 74
const GAP_X = 28
const GAP_Y = 12
const PAD_X = 10
const PAD_Y = 26 // room above and below the nodes for the lanes of links that skip a column
const MIN_SCALE = 0.8 // narrower than this and the map scrolls sideways instead of shrinking further
// card title: the agent's name without the trailing "agent" (the full name is in the aria-label and the details panel)
const short = (name) => name.replace(/ agent$/, '')

const GOOD = ['completed', 'completed_with_gaps']
const STOPPED = ['failed', 'unavailable', 'skipped']
const isMarket = (step) => step === 'market_data' || step.startsWith('market_data:')
// which report section a step's output went into (the "Jump to its report section" button)
const SECTION_OF = { market_data: 'overview', technical: 'technical', fundamental: 'fundamental', news: 'news', risk: 'risk', comparison: 'comparison', report: 'summary', supervisor: 'process' }
export const sectionOfStep = (step) => SECTION_OF[isMarket(step) ? 'market_data' : step]

const secs = (ms) => (ms == null ? null : `${(ms / 1000).toFixed(1)} s`)
const failedAttempts = (s) => (s.attempt_log || []).filter((a) => ['error', 'invalid'].includes(a.outcome)).length

// Node state -> look, the letter in the corner and the words used on the card and in its aria-label
// Simple view: plain words and no timings
const PLAIN_PANEL = new Set(['Done', 'Done (some data missing)', "Couldn't get data", 'Not needed', 'Waiting', 'Working…', 'Trying again'])
const PLAIN = { not_needed: 'Not needed', retrying: 'Trying again', running: 'Working…', completed: 'Done', gaps: 'Done (some data missing)', unavailable: "Couldn't get data", failed: "Couldn't get data", waiting: 'Waiting' }
function stateOf(node, maxRetries, plain) {
  const st = stateDetail(node, maxRetries)
  return plain ? { ...st, text: PLAIN[st.key] || st.text, spoken: PLAIN[st.key] || st.spoken } : st
}

function stateDetail(node, maxRetries) {
  const s = node.status
  const retries = failedAttempts(node)
  if (s === 'not_needed') return { key: 'not_needed', text: 'not needed', spoken: 'not needed for this request' }
  if (s === 'retrying') return { key: 'retrying', text: `retry ${retries}/${maxRetries}`, spoken: `waiting to retry (retry ${retries} of ${maxRetries})` }
  if (s === 'running') {
    return node.attempts > 1
      ? { key: 'retrying', text: `retry ${node.attempts - 1}/${maxRetries} · running`, spoken: `running retry ${node.attempts - 1} of ${maxRetries}`, running: true }
      : { key: 'running', text: 'running…', spoken: 'running' }
  }
  if (s === 'completed') return { key: 'completed', letter: 'F', text: secs(node.duration_ms) ? `finished · ${secs(node.duration_ms)}` : 'finished', spoken: secs(node.duration_ms) ? `finished in ${secs(node.duration_ms)}` : 'finished' }
  if (s === 'completed_with_gaps') return { key: 'gaps', letter: 'F*', text: `finished with gaps${node.duration_ms != null ? ` · ${secs(node.duration_ms)}` : ''}`, spoken: `finished with gaps${node.duration_ms != null ? ` in ${secs(node.duration_ms)}` : ''}` }
  if (s === 'unavailable') return { key: 'unavailable', letter: 'N', text: 'not available', spoken: 'not available' }
  if (s === 'failed') return { key: 'failed', letter: '!', text: 'failed', spoken: 'failed' }
  if (s === 'skipped') return { key: 'unavailable', letter: 'S', text: 'skipped', spoken: 'skipped' }
  return { key: 'waiting', text: 'waiting', spoken: 'waiting' }
}

const tint = (rgb) => `[background-image:linear-gradient(rgb(${rgb}),rgb(${rgb}))]`
const LOOK = {
  waiting: 'border-white/10 bg-ink-900 text-beige-400',
  running: `border-orange-500/80 bg-ink-900 ${tint('215_242_90/0.07')} agent-running`,
  completed: `border-orange-500/50 bg-ink-900 ${tint('215_242_90/0.10')}`,
  gaps: `border-amber-400/60 bg-ink-900 ${tint('251_191_36/0.07')}`,
  retrying: `border-amber-400 bg-ink-900 ${tint('251_191_36/0.07')} ring-2 ring-amber-400/60`,
  unavailable: 'border-white/15 bg-ink-900 grayscale',
  failed: `border-rose-500/70 bg-ink-900 ${tint('244_63_94/0.08')}`,
  not_needed: 'border-dashed border-white/10 bg-ink-950 opacity-40',
  request: 'border-white/15 bg-ink-900',
}
const LETTER = {
  F: 'bg-orange-500 text-ink-950',
  'F*': 'bg-amber-400 text-ink-950',
  N: 'bg-beige-500/40 text-beige-100',
  S: 'bg-beige-500/40 text-beige-100',
  '!': 'bg-rose-500 text-white',
}

// columns from the real dependencies: market data first, each step one column after the last step it depends on;
// a step with no dependency that is not market data (the news agent) sits with the other analyses
function layoutColumns(steps) {
  const by = Object.fromEntries(steps.map((s) => [s.step, s]))
  const col = {}
  const get = (k, seen) => {
    if (col[k] != null) return col[k]
    if (seen.has(k)) return 0
    seen.add(k)
    const deps = (by[k].depends_on || []).filter((d) => by[d])
    col[k] = deps.length ? 1 + Math.max(...deps.map((d) => get(d, seen))) : isMarket(k) ? 0 : 1
    return col[k]
  }
  steps.forEach((s) => get(s.step, new Set()))
  return col
}

function edgeKind(src, tgt) {
  if (tgt.status === 'not_needed' || src.status === 'not_needed') return 'skip'
  if (STOPPED.includes(src.status) || STOPPED.includes(tgt.status)) return 'dead'
  if (tgt.status === 'running' && (GOOD.includes(src.status) || src.virtual)) return 'flow'
  if (tgt.status === 'retrying') return 'retry'
  if (GOOD.includes(tgt.status)) return 'done'
  return 'wait'
}
const EDGE = {
  flow: { stroke: 'var(--color-lime)', width: 2, cls: 'edge-flow', opacity: 1 },
  done: { stroke: 'var(--color-lime)', width: 1.6, cls: '', opacity: 0.75 },
  retry: { stroke: '#fbbf24', width: 1.6, cls: 'edge-flow', opacity: 0.9 },
  wait: { stroke: 'rgb(255 255 255 / 0.16)', width: 1.2, cls: '', opacity: 1 },
  dead: { stroke: 'rgb(255 255 255 / 0.14)', width: 1.2, cls: '', opacity: 1 },
  skip: { stroke: 'rgb(255 255 255 / 0.14)', width: 1.2, cls: '', opacity: 1, dash: '3 5' },
}

export default function AgentMap({ data, selected, onSelect, highlight, onShowTimeline, onJump, reportSections = [] }) {
  const outer = useRef(null)
  const [width, setWidth] = useState(0)
  const { detailed } = useExperience()
  const graph = useMemo(() => build(data, !detailed), [data, detailed])
  const ready = !!graph

  useLayoutEffect(() => {
    const el = outer.current
    if (!el) return undefined
    setWidth(el.clientWidth)
    if (!('ResizeObserver' in window)) return undefined
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [ready])

  // a "by ..." badge on the report highlights that agent's node ({ agent, at }): bring the map into view
  useEffect(() => {
    if (highlight && outer.current) outer.current.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }, [highlight])

  if (!graph) return null
  const { nodes, edges, totalW, totalH } = graph
  const fit = width ? width / totalW : 1
  const scale = fit >= 1 ? 1 : fit >= MIN_SCALE ? fit : 1
  const scrolls = fit < MIN_SCALE
  const sel = nodes.find((n) => n.id === selected)

  return (
    <div>
      <div ref={outer} className={scrolls ? 'overflow-x-auto pb-2' : 'overflow-hidden'} role="group" aria-label="Agent map: how the Supervisor routed this request">
        <div style={{ width: totalW * scale, height: totalH * scale }}>
          <div className="relative origin-top-left" style={{ width: totalW, height: totalH, transform: scale !== 1 ? `scale(${scale})` : undefined }}>
            <svg width={totalW} height={totalH} className="absolute inset-0" aria-hidden>
              {edges.map((e) => {
                const k = EDGE[e.kind]
                return <path key={e.id} d={e.d} fill="none" stroke={k.stroke} strokeWidth={k.width} strokeOpacity={k.opacity} strokeDasharray={k.dash} className={k.cls} />
              })}
            </svg>
            {nodes.map((n) => (
              <Node key={n.id} n={n} selected={selected === n.id} highlighted={!!highlight?.agent && n.agentKey === agentKey(highlight.agent)} onClick={() => onSelect?.(selected === n.id ? null : n.id)} />
            ))}
          </div>
        </div>
      </div>
      <Legend />
      {sel && <Panel n={sel} data={data} onClose={() => onSelect?.(null)} onShowTimeline={onShowTimeline} onJump={onJump} reportSections={reportSections} />}
    </div>
  )
}

function build(data, plain) {
  if (!data?.steps?.length) return null
  const steps = data.steps
  const maxRetries = data.max_retries ?? 2
  const col = layoutColumns(steps)
  const nCols = Math.max(...Object.values(col)) + 1
  const taskDone = data.status === 'Completed'
  const report = steps.find((s) => s.step === 'report')

  const request = { id: 'request', virtual: true, kind: 'request', status: 'request', name: 'Your request',
    role: data.request?.text ? `“${data.request.text}”` : 'chosen in the form', icon: MessageSquareText }
  const supervisor = { id: 'supervisor', virtual: true, kind: 'supervisor', agent: 'supervisor', agentKey: 'supervisor', ...AGENTS.supervisor,
    status: data.status === 'Failed' ? 'failed' : taskDone ? 'completed' : 'running' }
  const outputsReady = report && GOOD.includes(report.status) && taskDone
  const outputs = { id: 'outputs', virtual: true, kind: 'outputs', name: 'PDF / Markdown / Excel', role: 'Downloads', icon: FileStack,
    status: outputsReady ? 'completed' : report && STOPPED.includes(report.status) ? 'unavailable' : report?.status === 'not_needed' ? 'not_needed' : 'pending' }

  // the columns: request, Supervisor, the plan's columns, the downloads
  const columns = [[request], [supervisor], ...Array.from({ length: nCols }, () => []), [outputs]]
  steps.forEach((s) => {
    const info = agentInfo(s.agent)
    columns[2 + col[s.step]].push({ ...s, id: s.step, kind: 'step', agentKey: agentKey(s.agent), name: info.name, role: info.role, icon: info.icon })
  })
  const widthOf = (n) => W[n.kind] || W.step
  const colW = columns.map((c) => Math.max(...c.map(widthOf)))
  const heights = columns.map((c) => c.length * H + (c.length - 1) * GAP_Y)
  const totalH = Math.max(...heights) + PAD_Y * 2
  let x = PAD_X
  const nodes = []
  columns.forEach((c, ci) => {
    let y = PAD_Y + (totalH - PAD_Y * 2 - heights[ci]) / 2
    c.forEach((n) => {
      const w = widthOf(n)
      nodes.push({ ...n, col: ci, x: x + (colW[ci] - w) / 2, y, w, h: H, state: stateOf(n, maxRetries, plain) })
      y += H + GAP_Y
    })
    x += colW[ci] + GAP_X
  })
  const totalW = x - GAP_X + PAD_X
  const at = Object.fromEntries(nodes.map((n) => [n.id, n]))
  const mid = totalH / 2

  const edges = []
  const link = (a, b) => {
    const s = at[a]
    const t = at[b]
    if (!s || !t) return
    const x1 = s.x + s.w
    const y1 = s.y + s.h / 2
    const x2 = t.x
    const y2 = t.y + t.h / 2
    let d
    if (t.col - s.col > 1) {
      // a link that skips a column runs along a lane above (or below) the nodes, so it never seems to enter the node in between
      const lane = (y1 + y2) / 2 <= mid ? PAD_Y / 2 - 2 : totalH - PAD_Y / 2 + 2
      const g = GAP_X / 2
      d = `M ${x1} ${y1} C ${x1 + g} ${y1}, ${x1 + g} ${lane}, ${x1 + GAP_X - 4} ${lane} L ${x2 - GAP_X + 4} ${lane} C ${x2 - g} ${lane}, ${x2 - g} ${y2}, ${x2} ${y2}`
    } else {
      const dx = Math.max(12, (x2 - x1) / 2)
      d = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`
    }
    edges.push({ id: `${a}>${b}`, kind: edgeKind(s, t), d })
  }
  link('request', 'supervisor')
  steps.forEach((s) => {
    const deps = (s.depends_on || []).filter((d) => at[d])
    if (!deps.length) link('supervisor', s.step) // the Supervisor hands out every step that waits for no other step
    deps.forEach((d) => link(d, s.step))
  })
  if (report) link('report', 'outputs')
  // draw the quiet edges first, so live and finished ones lie on top
  const order = { skip: 0, dead: 0, wait: 1, done: 2, retry: 3, flow: 4 }
  edges.sort((a, b) => order[a.kind] - order[b.kind])
  return { nodes, edges, totalW, totalH }
}

function Node({ n, selected, highlighted, onClick }) {
  const st = n.state
  const Icon = n.icon
  const look = n.kind === 'request' ? LOOK.request : LOOK[st.key] || LOOK.waiting
  const spoken = n.kind === 'request' ? `Your request: ${n.role}` : `${n.name}${n.subject ? ` for ${n.subject}` : ''}: ${st.spoken}`
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={spoken}
      aria-pressed={selected}
      title={n.kind === 'step' ? `${n.label} - ${n.role}` : undefined}
      className={`absolute flex flex-col rounded-xl border px-2.5 py-2 text-left transition-colors hover:border-orange-400/70 focus-visible:outline-2 focus-visible:outline-orange-400 ${look} ${selected ? '!border-orange-300' : ''} ${highlighted ? 'agent-highlight' : ''}`}
      style={{ left: n.x, top: n.y, width: n.w, height: n.h }}
    >
      {n.kind !== 'request' && (st.letter ? (
        <span className={`absolute -right-2 -top-2 grid h-5 min-w-5 place-items-center rounded-full px-1 text-[10px] font-bold shadow ring-2 ring-ink-950 ${LETTER[st.letter]}`} aria-hidden>{st.letter}</span>
      ) : st.key === 'running' || st.running ? (
        <span className="absolute -right-1.5 -top-1.5 h-4 w-4 animate-spin rounded-full border-2 border-ink-700 border-t-orange-500 bg-ink-950" aria-hidden />
      ) : null)}
      <span className="flex items-start gap-1.5">
        {Icon && <Icon size={14} className={`mt-0.5 shrink-0 ${st.key === 'not_needed' || st.key === 'waiting' ? 'text-beige-500' : 'text-orange-400'}`} aria-hidden />}
        <span className="line-clamp-2 flex-1 text-[12px] font-semibold leading-[1.15] text-beige-50">
          {short(n.name)}{n.subject && isMarket(n.id) ? ` · ${n.subject}` : ''}
        </span>
      </span>
      <span className={`mt-0.5 ${n.kind === 'request' ? 'line-clamp-2 text-beige-300' : 'truncate text-beige-400'} text-[11px] leading-tight`}>{n.role}</span>
      {n.kind !== 'request' && (
        <span className={`mt-auto truncate text-[11px] font-medium ${st.key === 'retrying' || st.key === 'gaps' ? 'text-amber-300' : st.key === 'failed' ? 'text-rose-300' : st.key === 'completed' || st.key === 'running' ? 'text-orange-300' : 'text-beige-500'}`}>
          {st.text}
        </span>
      )}
    </button>
  )
}

function Legend() {
  const item = (badge, text) => <span className="inline-flex items-center gap-1.5">{badge}{text}</span>
  const dot = (cls, letter) => <span className={`grid h-4 min-w-4 place-items-center rounded-full px-1 text-[9px] font-bold ${cls}`}>{letter}</span>
  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-beige-400">
      {item(dot(LETTER.F, 'F'), 'finished')}
      {item(dot(LETTER['F*'], 'F*'), 'finished with gaps')}
      {item(dot(LETTER.N, 'N'), 'not available (nothing made up)')}
      {item(<span className="h-3.5 w-5 rounded border border-amber-400 ring-1 ring-amber-400/60" />, 'retrying')}
      {item(<span className="h-3.5 w-5 rounded border border-orange-500 shadow-[0_0_8px_rgb(215_242_90/0.4)]" />, 'running')}
      {item(<span className="h-3.5 w-5 rounded border border-dashed border-white/25 opacity-60" />, 'not needed for this request')}
      {item(<svg width="26" height="6" aria-hidden><line x1="0" y1="3" x2="26" y2="3" stroke="var(--color-lime)" strokeWidth="2" strokeDasharray="6 4" /></svg>, 'data flowing')}
    </div>
  )
}

function Panel({ n, data, onClose, onShowTimeline, onJump, reportSections }) {
  const Icon = n.icon
  const section = n.kind === 'step' ? sectionOfStep(n.id) : n.kind === 'supervisor' ? 'process' : n.kind === 'outputs' ? 'sources' : null
  const finished = n.kind === 'supervisor' ? data.status === 'Completed' : GOOD.includes(n.status)
  const canJump = finished && section && reportSections.includes(section)
  return (
    <div className="enter mt-3 rounded-xl border border-white/[0.08] bg-white/[0.02] p-3.5 text-sm" role="region" aria-label={`${n.name} details`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="flex items-center gap-2 font-semibold text-beige-50">
          {Icon && <Icon size={15} className="text-orange-400" aria-hidden />}
          {n.name}{n.subject ? ` · ${n.subject}` : ''}
          {n.role && n.kind !== 'request' && <span className="font-normal text-beige-400">· {n.role}</span>}
        </p>
        <button type="button" onClick={onClose} className="rounded p-1 text-beige-400 hover:bg-white/[0.06] hover:text-beige-100" aria-label="Close details"><X size={14} /></button>
      </div>
      {n.kind === 'step' && (
        <>
          <p className="mt-1 text-xs text-beige-400">{n.label} · {n.state.text}{n.attempts > 1 && !PLAIN_PANEL.has(n.state.text) ? ` · ${n.attempts} attempts` : ''}</p>
          <p className="mt-2 text-xs text-beige-300"><span className="text-beige-500">Why:</span> {n.reason}</p>
          {(n.output_summary || n.error_message) && <p className="mt-1 text-xs text-beige-300"><span className="text-beige-500">Result:</span> {n.output_summary || n.error_message}</p>}
        </>
      )}
      {n.kind === 'supervisor' && <p className="mt-2 text-xs text-beige-300">{data.plan_note || n.does}</p>}
      {n.kind === 'request' && <p className="mt-2 text-xs text-beige-300">{data.request?.text ? `“${data.request.text}”` : 'Chosen with the research form.'} {data.scope ? `Routed as: ${data.scope}.` : ''}</p>}
      {n.kind === 'outputs' && <p className="mt-2 text-xs text-beige-300">{finished ? 'The report is ready: download it as PDF, Markdown or Excel from the bar above.' : 'The downloads appear when the Report generation agent has finished.'}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        {n.kind === 'step' && onShowTimeline && (
          <button type="button" onClick={() => onShowTimeline(n.id)} className="glass glass-dark inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium">
            <ListOrdered size={13} aria-hidden /> Show in timeline
          </button>
        )}
        {canJump && (
          <button type="button" onClick={() => onJump?.(section)} className="glass glass-orange inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium">
            <ArrowDownToLine size={13} aria-hidden /> Jump to its report section
          </button>
        )}
      </div>
    </div>
  )
}
