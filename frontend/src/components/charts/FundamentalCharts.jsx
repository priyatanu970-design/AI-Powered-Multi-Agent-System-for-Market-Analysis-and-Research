import { useMemo } from 'react'
import ChartBlock from '../ChartBlock'
import { useExperience } from '../Experience'
import Plot from '../Plot'
import { C, axis, chartLayout } from '../chartTheme'
import { big, mult, pct } from '../../format'

// Module 3 charts, from the fundamental agent's metrics (annual statements) and its peer snapshots.

const fy = (y) => `FY ${String(y.period_end).slice(0, 4)}`
const chg = (a, b) => (a != null && b != null && a !== 0 ? b / a - 1 : null)

export function RevenueIncomeChart({ years, currency, ticker = '' }) {
  const ys = (years || []).filter((y) => y.revenue != null || y.net_income != null)
  if (ys.length < 1) return <ChartBlock title="Revenue and net income" label="fact" unavailable="No annual revenue or net income was reported." />
  const x = ys.map(fy)
  const data = [
    { type: 'bar', x, y: ys.map((y) => y.revenue), name: 'Revenue', marker: { color: C.lime }, hovertemplate: 'Revenue %{y:.3s}<extra></extra>' },
    { type: 'bar', x, y: ys.map((y) => y.net_income), name: 'Net income', marker: { color: C.sma200 }, hovertemplate: 'Net income %{y:.3s}<extra></extra>' },
    { type: 'scatter', mode: 'lines+markers', x, y: ys.map((y) => (y.net_margin == null ? null : y.net_margin * 100)), name: 'Net margin (right scale)', yaxis: 'y2',
      line: { color: C.close, width: 2 }, marker: { size: 7 }, hovertemplate: 'Net margin %{y:.1f}%<extra></extra>' },
  ]
  const layout = chartLayout({ barmode: 'group', bargap: 0.3, margin: { l: 56, r: 48, t: 8, b: 30 },
    xaxis: axis({ type: 'category', showspikes: false }), yaxis: axis({ title: { text: currency || '' }, tickformat: '.2s', showspikes: false }),
    yaxis2: axis({ overlaying: 'y', side: 'right', ticksuffix: '%', showgrid: false, rangemode: 'tozero', showspikes: false }) })
  const a = ys[0]
  const b = ys.at(-1)
  const rg = chg(a.revenue, b.revenue)
  const means = ys.length > 1
    ? `Revenue went from ${big(a.revenue)} to ${big(b.revenue)} ${currency || ''} (${rg == null ? 'n/a' : `${rg >= 0 ? '+' : ''}${(rg * 100).toFixed(0)}%`}) between ${fy(a)} and ${fy(b)}; of each 100 of sales, ${b.net_margin == null ? 'an unknown share' : (b.net_margin * 100).toFixed(0)} was left as profit in ${fy(b)}${a.net_margin != null && b.net_margin != null ? ` (vs ${(a.net_margin * 100).toFixed(0)} in ${fy(a)})` : ''}.`
    : `Only one fiscal year was reported: revenue ${big(b.revenue)}, net income ${big(b.net_income)} ${currency || ''}.`
  return (
    <ChartBlock title="Revenue and net income by fiscal year" label="fact" means={means}
      values={ys.map((y) => [fy(y), `rev ${big(y.revenue)} · NI ${big(y.net_income)} · margin ${pct(y.net_margin)}`])}
      method="Bars: reported revenue and net income (Fact). Line: net margin = net income / revenue (Calculated), on the right-hand scale.">
      <Plot data={data} layout={layout} height={280} label={`${ticker} revenue, net income and net margin`} filename={`${ticker}_revenue_income`} />
    </ChartBlock>
  )
}

const RATIOS = [
  ['roe', 'ROE', (v) => v * 100, '%', 'higher = more profit on owners’ money'],
  ['net_margin', 'Net margin', (v) => v * 100, '%', 'profit per 100 of sales'],
  ['debt_to_equity', 'Debt / equity', (v) => v, 'x', 'higher = more borrowing'],
  ['current_ratio', 'Current ratio', (v) => v, 'x', 'above 1 = short-term bills covered'],
]

function Mini({ ys, k, name, f, unit, ticker }) {
  const pts = ys.filter((y) => y[k] != null)
  if (pts.length < 2) return <div className="rounded-xl bg-white/[0.02] p-3 ring-1 ring-white/[0.05]"><p className="text-xs font-medium text-beige-300">{name}</p><p className="mt-6 text-center text-xs text-beige-500">{pts.length ? 'Only one year reported' : 'Not reported'}</p></div>
  const data = [{ type: 'scatter', mode: 'lines+markers', x: pts.map(fy), y: pts.map((y) => f(y[k])), line: { color: C.lime, width: 2 }, marker: { size: 6 }, fill: 'tozeroy', fillcolor: C.limeSoft, name, hovertemplate: `${name} %{y:.2f}${unit}<extra></extra>` }]
  const layout = chartLayout({ margin: { l: 36, r: 8, t: 6, b: 22 }, showlegend: false, xaxis: axis({ type: 'category', showspikes: false, tickfont: { size: 9, color: C.axis } }), yaxis: axis({ ticksuffix: unit, showspikes: false, tickfont: { size: 9, color: C.axis }, rangemode: 'tozero' }) })
  const first = f(pts[0][k])
  const last = f(pts.at(-1)[k])
  return (
    <div className="rounded-xl bg-white/[0.02] p-2 ring-1 ring-white/[0.05]">
      <p className="flex justify-between px-1 text-xs"><span className="font-medium text-beige-300">{name}</span><span className={`tnum ${last >= first ? 'text-beige-100' : 'text-beige-300'}`}>{last.toFixed(unit === '%' ? 1 : 2)}{unit}</span></p>
      <Plot data={data} layout={layout} height={120} label={`${ticker} ${name} by year`} filename={`${ticker}_${k}`} />
    </div>
  )
}

export function RatioTrends({ years, ticker = '' }) {
  const ys = years || []
  if (!ys.length) return <ChartBlock title="Ratio trends" unavailable="No annual statements were returned." />
  const desc = RATIOS.map(([k, name, f, unit, hint]) => {
    const pts = ys.filter((y) => y[k] != null)
    if (pts.length < 2) return null
    const a = f(pts[0][k])
    const b = f(pts.at(-1)[k])
    return `${name} ${b > a ? 'rose' : b < a ? 'fell' : 'held'} from ${a.toFixed(unit === '%' ? 1 : 2)}${unit} to ${b.toFixed(unit === '%' ? 1 : 2)}${unit} (${hint})`
  }).filter(Boolean)
  return (
    <ChartBlock title="Ratio trends" label="calculated" means={desc.length ? `${desc.slice(0, 2).join('; ')}.` : 'Too few years to show a trend.'}
      values={RATIOS.map(([k, name]) => [name, ys.map((y) => (y[k] == null ? 'n/a' : k.includes('ratio') || k.includes('debt') ? mult(y[k]) : pct(y[k]))).join(' → ')])}
      method="Each ratio is computed by code from the reported line items of each fiscal year (ROE = net income / equity; net margin = net income / revenue; debt/equity = total debt / equity; current ratio = current assets / current liabilities).">
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {RATIOS.map(([k, name, f, unit]) => <Mini key={k} ys={ys} k={k} name={name} f={f} unit={unit} ticker={ticker} />)}
      </div>
    </ChartBlock>
  )
}

// x = debt/equity, y = ROE, bubble size = market cap; the company in lime
export function PeerBubble({ metrics, peers, ticker = '' }) {
  const { detailed } = useExperience()
  const y = metrics?.years?.at(-1) || {}
  const company = { ticker: metrics?.ticker || ticker, name: metrics?.company_name, roe: y.roe, debt_to_equity: y.debt_to_equity, market_cap: metrics?.valuation?.market_cap, currency: metrics?.valuation?.price_currency, me: true }
  const all = [company, ...((peers?.peers) || [])]
  const plotted = all.filter((p) => p.roe != null && p.debt_to_equity != null)
  const skipped = all.filter((p) => !plotted.includes(p))
  const { data, layout, sizeNote } = useMemo(() => {
    const caps = plotted.map((p) => p.market_cap).filter((v) => v != null && v > 0)
    const maxCap = caps.length ? Math.max(...caps) : null
    const size = (p) => (p.market_cap && maxCap ? 14 + 40 * Math.sqrt(p.market_cap / maxCap) : 14)
    const mixed = new Set(plotted.map((p) => p.currency).filter(Boolean)).size > 1
    return {
      data: [{
        type: 'scatter', mode: 'markers+text', x: plotted.map((p) => p.debt_to_equity), y: plotted.map((p) => p.roe * 100), text: plotted.map((p) => p.ticker), textposition: 'top center',
        textfont: { color: plotted.map((p) => (p.me ? C.lime : C.text)), size: 11 },
        marker: { size: plotted.map(size), color: plotted.map((p) => (p.me ? C.lime : 'rgba(154,154,149,0.45)')), line: { color: plotted.map((p) => (p.me ? '#0a0a0a' : C.muted)), width: 1.5 } },
        customdata: plotted.map((p) => [p.name || p.ticker, p.market_cap == null ? 'market cap n/a' : `market cap ${big(p.market_cap)} ${p.currency || ''}`]),
        hovertemplate: '<b>%{customdata[0]}</b><br>ROE %{y:.1f}%<br>Debt/equity %{x:.2f}x<br>%{customdata[1]}<extra></extra>',
      }],
      layout: chartLayout({ hovermode: 'closest', showlegend: false, margin: { l: 50, r: 16, t: 20, b: 40 },
        xaxis: axis({ title: { text: 'Debt / equity (x)' }, rangemode: 'tozero', showspikes: false }), yaxis: axis({ title: { text: 'ROE' }, ticksuffix: '%', showspikes: false }) }),
      sizeNote: caps.length < plotted.length ? 'Some market caps were not available, so those bubbles use the smallest size.' : mixed ? 'Market caps are in each company’s own quote currency, so sizes compare only roughly across currencies.' : 'Bubble area grows with market cap.',
    }
  }, [plotted])
  if (plotted.length < 2) return <ChartBlock title="Peers: return on equity vs debt" unavailable={`Needs the company and at least one peer with both ROE and debt/equity; ${plotted.length} had both.${skipped.length ? ` Missing: ${skipped.map((p) => p.ticker).join(', ')}.` : ''}`} />
  const peersOnly = plotted.filter((p) => !p.me)
  const higherRoe = peersOnly.filter((p) => p.roe > (company.roe ?? -Infinity)).length
  const moreDebt = peersOnly.filter((p) => p.debt_to_equity > (company.debt_to_equity ?? Infinity)).length
  const means = company.roe != null && company.debt_to_equity != null
    ? `${company.ticker} (lime) earns ${pct(company.roe, 0)} on its owners’ money with debt of ${mult(company.debt_to_equity)} its equity. ${higherRoe} of ${peersOnly.length} peers earn more and ${moreDebt} borrow more. Up and to the left is more return with less debt.`
    : `${company.ticker} is not plotted (ROE or debt/equity missing); the peers are shown for reference.`
  return (
    <ChartBlock title="Peers: return on equity vs debt" label="calculated" means={means}
      values={plotted.map((p) => [p.ticker, `ROE ${pct(p.roe)} · D/E ${mult(p.debt_to_equity)} · cap ${big(p.market_cap)}`])}
      method={`Latest fiscal year of each company. ${sizeNote}${skipped.length ? ` Not plotted (missing data): ${skipped.map((p) => p.ticker).join(', ')}.` : ''}`}>
      <Plot data={data} layout={layout} height={detailed ? 320 : 280} label={`${company.ticker} vs peers bubble chart`} filename={`${company.ticker}_peers`} />
    </ChartBlock>
  )
}

// ROE = net margin x asset turnover x equity multiplier, derived from the reported ROA, ROE and net margin of each year
export function dupontRows(years) {
  return (years || []).filter((y) => y.roe != null && y.roa && y.net_margin).map((y) => ({ label: fy(y), roe: y.roe, margin: y.net_margin, turnover: y.roa / y.net_margin, multiplier: y.roe / y.roa }))
}

export function DuPontChart({ years, ticker = '' }) {
  const rows = dupontRows(years)
  if (!rows.length) return <ChartBlock title="DuPont breakdown of ROE" unavailable="Needs ROE, ROA and net margin for at least one year (total assets are not reported for this company)." />
  const last = rows.at(-1)
  const panel = (key, name, f, suffix, domain) => ({ type: 'bar', x: rows.map((r) => r.label), y: rows.map((r) => f(r[key])), name, xaxis: domain.x, yaxis: domain.y, marker: { color: C.lime }, hovertemplate: `${name} %{y:.2f}${suffix}<extra></extra>` })
  const data = [
    panel('margin', 'Net margin', (v) => v * 100, '%', { x: 'x', y: 'y' }),
    panel('turnover', 'Asset turnover', (v) => v, 'x', { x: 'x2', y: 'y2' }),
    panel('multiplier', 'Equity multiplier', (v) => v, 'x', { x: 'x3', y: 'y3' }),
  ]
  const ax = (d) => axis({ type: 'category', domain: d, showspikes: false, tickfont: { size: 9, color: C.axis } })
  const layout = chartLayout({ showlegend: false, hovermode: 'closest', margin: { l: 36, r: 8, t: 24, b: 26 }, bargap: 0.35,
    xaxis: ax([0, 0.3]), xaxis2: ax([0.35, 0.65]), xaxis3: ax([0.7, 1]),
    yaxis: axis({ anchor: 'x', ticksuffix: '%', showspikes: false }), yaxis2: axis({ anchor: 'x2', showspikes: false }), yaxis3: axis({ anchor: 'x3', showspikes: false }),
    annotations: [['Net margin', 0.15], ['Asset turnover', 0.5], ['Equity multiplier', 0.85]].map(([t, x]) => ({ text: t, x, xref: 'paper', y: 1.08, yref: 'paper', showarrow: false, font: { size: 10, color: C.axis } })) })
  return (
    <ChartBlock title="DuPont breakdown of ROE" label="calculated"
      means={`In ${last.label}, ROE of ${pct(last.roe)} came from keeping ${pct(last.margin)} of sales as profit, making ${last.turnover.toFixed(2)} of sales per unit of assets, and using ${last.multiplier.toFixed(2)} of assets per unit of owners’ money (the borrowing part).`}
      values={rows.map((r) => [r.label, `${pct(r.margin)} × ${r.turnover.toFixed(2)}x × ${r.multiplier.toFixed(2)}x = ${pct(r.roe)}`])}
      method="Asset turnover = ROA / net margin and equity multiplier = ROE / ROA, from the reported ratios; the product equals ROE.">
      <div className="mb-2 flex flex-wrap items-center gap-1.5 text-sm" aria-label="DuPont equation">
        {[['Net margin', pct(last.margin)], ['Asset turnover', `${last.turnover.toFixed(2)}x`], ['Equity multiplier', `${last.multiplier.toFixed(2)}x`]].map(([k, v], i) => (
          <span key={k} className="flex items-center gap-1.5">{i > 0 && <span className="text-beige-500">×</span>}<span className="tnum rounded-lg bg-white/[0.03] px-2 py-1 ring-1 ring-white/[0.06]"><span className="text-[11px] text-beige-500">{k} </span><b className="text-beige-50">{v}</b></span></span>
        ))}
        <span className="text-beige-500">=</span><span className="tnum rounded-lg bg-orange-500/10 px-2 py-1 font-semibold text-orange-200 ring-1 ring-orange-500/30">ROE {pct(last.roe)}</span>
      </div>
      <Plot data={data} layout={layout} height={170} label={`${ticker} DuPont breakdown`} filename={`${ticker}_dupont`} />
    </ChartBlock>
  )
}
