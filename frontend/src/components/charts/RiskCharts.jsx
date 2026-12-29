import { useEffect, useMemo, useState } from 'react'
import { Market } from '../../api'
import ChartBlock from '../ChartBlock'
import Plot from '../Plot'
import { Skeleton } from '../Skeleton'
import { C, axis, chartLayout } from '../chartTheme'
import { num, pct } from '../../format'

// Module 6 charts, from the risk agent's output (points table, daily returns, drawdown, scenario bands) and, for the
// correlation heatmap, the peers' validated daily closes fetched live.

const RADAR_AXES = ['Volatility', 'Drawdown', 'Financial flags', 'Sector', 'Conflicting findings']

// Each factor's points as a share of its maximum (0 = no points, 100 = the maximum); data quality = the reliability penalty points.
// Mirrors backend/app/workflow/pdf_charts.radar_values so the web and the PDF show the same radar.
export function radarValues(risk) {
  const rows = Object.fromEntries((risk?.overall_risk?.rows || []).map((r) => [r.factor, r]))
  const out = RADAR_AXES.map((a) => rows[a]).filter((r) => r && r.max_points).map((r) => ({ axis: r.factor === 'Conflicting findings' ? 'Conflicts' : r.factor, score: (100 * r.points) / r.max_points, basis: `${r.points}/${r.max_points} points`, reason: r.reason }))
  const rel = risk?.reliability
  const mx = (rel?.rows || []).reduce((a, r) => a + (r.max_points || 0), 0)
  if (mx) out.push({ axis: 'Data quality', score: (100 * (rel.penalty || 0)) / mx, basis: `${rel.penalty || 0}/${mx} penalty points`, reason: (rel.reasons || []).join('; ') })
  return out
}

export function RiskRadar({ risk, ticker = '' }) {
  const vals = useMemo(() => radarValues(risk), [risk])
  if (vals.length < 3) return <ChartBlock title="Risk radar" unavailable="The risk points table has fewer than three factors." />
  const theta = [...vals.map((v) => v.axis), vals[0].axis]
  const r = [...vals.map((v) => v.score), vals[0].score]
  const data = [{ type: 'scatterpolar', r, theta, fill: 'toself', fillcolor: 'rgba(215,242,90,0.18)', line: { color: C.lime, width: 2 }, marker: { size: 6, color: C.lime },
    customdata: [...vals, vals[0]].map((v) => [v.basis, v.reason]), hovertemplate: '<b>%{theta}</b>: %{r:.0f}/100<br>%{customdata[0]}<br>%{customdata[1]}<extra></extra>' }]
  const layout = chartLayout({ hovermode: 'closest', showlegend: false, margin: { l: 50, r: 50, t: 24, b: 24 },
    polar: { bgcolor: 'rgba(0,0,0,0)', radialaxis: { range: [0, 100], tickvals: [25, 50, 75, 100], tickfont: { size: 9, color: C.axis }, gridcolor: C.grid, linecolor: C.grid, angle: 90 },
      angularaxis: { gridcolor: C.grid, linecolor: C.grid, tickfont: { color: C.text, size: 11 } } } })
  const top = [...vals].sort((a, b) => b.score - a.score)[0]
  return (
    <ChartBlock title="Risk radar" label="calculated"
      means={`The further a point is from the centre, the more that factor added to the risk level (${risk.overall_risk.level}). The biggest contributor is ${top.axis.toLowerCase()} (${top.basis}).`}
      values={vals.map((v) => [v.axis, `${Math.round(v.score)}/100 (${v.basis})`])}
      method="Scaling: each axis = the factor’s points / its maximum points in the risk agent’s points table x 100; data quality = reliability penalty points / their maximum x 100. 0 = no risk points, 100 = the maximum."
      actions={<span className="cursor-help text-[11px] text-beige-500 underline decoration-dotted" title="Each axis is the factor's points divided by its maximum in the risk agent's points table, times 100. Data quality uses the reliability penalty points. Hover a point for the reason.">How it is scaled</span>}>
      <Plot data={data} layout={layout} height={300} label={`${ticker} risk radar`} filename={`${ticker}_risk_radar`} />
    </ChartBlock>
  )
}

export function VarHistogram({ vol, currency, ticker = '' }) {
  const rets = vol?.var_returns || []
  if (rets.length < 20) {
    return <ChartBlock title="One-day Value at Risk (95%)" unavailable={rets.length ? `Only ${rets.length} daily returns.` : 'This report was made before the daily returns were stored with it. Run the research again (or open the stock page) to see this chart.'} />
  }
  const v = vol.var_95_1d
  const pcts = rets.map((x) => x * 100)
  const lo = Math.min(...pcts)
  const hi = Math.max(...pcts)
  const size = (hi - lo) / 40 || 0.25
  const bins = { start: lo - size / 2, end: hi + size / 2, size }
  const tail = pcts.filter((x) => x <= v * 100)
  const rest = pcts.filter((x) => x > v * 100)
  const data = [
    { type: 'histogram', x: rest, xbins: bins, name: 'Other days', marker: { color: 'rgba(215,242,90,0.55)', line: { color: '#0a0a0a', width: 1 } }, hovertemplate: '%{x}%: %{y} day(s)<extra></extra>' },
    { type: 'histogram', x: tail, xbins: bins, name: 'Worst 5% of days', marker: { color: 'rgba(244,63,94,0.75)', line: { color: '#0a0a0a', width: 1 } }, hovertemplate: '%{x}%: %{y} day(s)<extra></extra>' },
  ]
  const layout = chartLayout({ barmode: 'overlay', bargap: 0.02, hovermode: 'closest', margin: { l: 44, r: 12, t: 22, b: 36 },
    xaxis: axis({ ticksuffix: '%', title: { text: 'daily return' }, showspikes: false }), yaxis: axis({ title: { text: 'days' }, showspikes: false }),
    shapes: [{ type: 'line', x0: v * 100, x1: v * 100, yref: 'paper', y0: 0, y1: 1, line: { color: C.down, width: 2, dash: 'dash' } }],
    annotations: [{ x: v * 100, yref: 'paper', y: 1.04, text: `VaR 95% ${(v * 100).toFixed(2)}%`, showarrow: false, font: { color: '#fda4af', size: 11 }, xanchor: 'right' }] })
  return (
    <ChartBlock title="One-day Value at Risk (95%)" label="calculated"
      means={`On 95 of 100 days in the last year the stock fell less than ${Math.abs(v * 100).toFixed(1)}% in a day. The red bars are the ${tail.length} worst days, which fell further.`}
      values={[['VaR 95% (1 day)', pct(v, 2)], ['Days', String(rets.length)], ['Worst day', `${lo.toFixed(2)}%`], ['Best day', `${hi.toFixed(2)}%`], ['From', vol.var_dates?.[0] || 'n/a'], ['To', vol.var_dates?.at(-1) || 'n/a'], ['Currency', currency || 'n/a']]}
      method="Historical VaR: the 5th percentile of the last 252 simple daily returns (linear interpolation). Past days, not a limit on future losses.">
      <Plot data={data} layout={layout} height={240} label={`${ticker} daily returns with VaR`} filename={`${ticker}_var`} />
    </ChartBlock>
  )
}

function addTradingDays(iso, n) {
  const d = new Date(`${iso}T00:00:00Z`)
  let left = n
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + 1)
    const w = d.getUTCDay()
    if (w !== 0 && w !== 6) left--
  }
  return d.toISOString().slice(0, 10)
}

// Recent closes, then bull / base / bear bands for 1 and 3 months from the agent's real percentiles
export function ScenarioFanChart({ scenarios, series, ticker = '' }) {
  const sc = scenarios
  if (!sc?.available || !sc.bands?.length) return <ChartBlock title="Scenario fan (1 and 3 months)" unavailable={sc?.unavailable_reason || 'No scenario ranges were calculated.'} />
  const hist = (series || []).filter((p) => p.close != null && p.date <= sc.last_date).slice(-90)
  const bands = [...sc.bands].sort((a, b) => a.trading_days - b.trading_days)
  const x = [sc.last_date, ...bands.map((b) => addTradingDays(sc.last_date, b.trading_days))]
  const at = (k) => [sc.last_close, ...bands.map((b) => b[k])]
  const data = [
    ...(hist.length ? [{ type: 'scatter', mode: 'lines', x: hist.map((p) => p.date), y: hist.map((p) => p.close), name: 'Close', line: { color: C.close, width: 1.5 }, hovertemplate: 'Close %{y:,.2f}<extra></extra>' }] : []),
    { type: 'scatter', mode: 'lines', x, y: at('bull_price'), name: 'Bull (90th pct)', line: { color: C.up, width: 1.2, dash: 'dot' }, hovertemplate: 'Bull %{y:,.2f}<extra></extra>' },
    { type: 'scatter', mode: 'lines', x, y: at('bear_price'), name: 'Bear (10th pct)', line: { color: C.down, width: 1.2, dash: 'dot' }, fill: 'tonexty', fillcolor: 'rgba(215,242,90,0.12)', hovertemplate: 'Bear %{y:,.2f}<extra></extra>' },
    { type: 'scatter', mode: 'lines+markers', x, y: at('base_price'), name: 'Base (median)', line: { color: C.lime, width: 2 }, marker: { size: 6 }, hovertemplate: 'Base %{y:,.2f}<extra></extra>' },
  ]
  const layout = chartLayout({ margin: { l: 56, r: 12, t: 10, b: 30 }, xaxis: axis({ type: 'date' }), yaxis: axis({ title: { text: sc.currency || '' } }) })
  const b1 = bands[0]
  const b3 = bands.at(-1)
  const s = (r) => `${r >= 0 ? '+' : ''}${(r * 100).toFixed(1)}%`
  return (
    <ChartBlock title="Scenario fan (1 and 3 months)" label="calculated"
      means={`In 8 of 10 past ${b1.horizon} periods this stock moved between ${s(b1.bear_return)} and ${s(b1.bull_return)}; over ${b3.horizon} between ${s(b3.bear_return)} and ${s(b3.bull_return)}. This is history, not a forecast.`}
      values={bands.flatMap((b) => [[`${b.horizon} bear`, `${num(b.bear_price)} (${s(b.bear_return)})`], [`${b.horizon} base`, `${num(b.base_price)} (${s(b.base_return)})`], [`${b.horizon} bull`, `${num(b.bull_price)} (${s(b.bull_return)})`]])}
      method={`10th / 50th / 90th percentile of every rolling ${bands.map((b) => `${b.trading_days}-day`).join(' and ')} return (${bands.map((b) => `${b.samples} samples, ${b.sample_period}`).join('; ')}), applied to the last close ${num(sc.last_close)}. Future dates count weekdays only.`}>
      <Plot data={data} layout={layout} height={280} label={`${ticker} scenario fan`} filename={`${ticker}_scenarios`} />
    </ChartBlock>
  )
}

// Correlation of daily returns with the peers (fetched: GET /api/market/correlation)
export function CorrelationHeatmap({ tickers, market, period = '1Y', title = 'Correlation with peers (daily returns)' }) {
  const key = (tickers || []).join(',')
  const [state, setState] = useState({ loading: true })
  useEffect(() => {
    const list = key.split(',').filter(Boolean)
    if (list.length < 2) {
      setState({ error: 'No peers are known for this company, so there is nothing to correlate with.' })
      return undefined
    }
    let live = true
    setState({ loading: true })
    Market.correlation(list, market, period).then((d) => live && setState({ d })).catch((e) => live && setState({ error: e.message }))
    return () => { live = false }
  }, [key, market, period])
  if (state.loading) return <ChartBlock title={title} label="calculated"><Skeleton className="h-[260px] w-full rounded-xl" /></ChartBlock>
  if (state.error) return <ChartBlock title={title} unavailable={state.error} />
  const d = state.d
  const miss = d.unavailable?.length ? ` Unavailable: ${d.unavailable.map((u) => `${u.ticker} (${u.reason})`).join('; ')}.` : ''
  if ((d.labels || []).length < 2) return <ChartBlock title={title} unavailable={`Fewer than two stocks had prices.${miss}`} />
  const z = d.matrix
  const text = z.map((row) => row.map((v) => (v == null ? 'n/a' : v.toFixed(2))))
  const data = [{ type: 'heatmap', x: d.labels, y: d.labels, z, text, texttemplate: '%{text}', textfont: { color: '#0a0a0a', size: 12 }, zmin: -1, zmax: 1,
    colorscale: [[0, C.slate], [0.5, '#3a3a37'], [1, C.lime]], xgap: 2, ygap: 2, colorbar: { thickness: 10, tickfont: { color: C.axis, size: 9 }, outlinewidth: 0 },
    hovertemplate: '%{y} vs %{x}: %{text}<extra></extra>' }]
  const layout = chartLayout({ hovermode: 'closest', margin: { l: 70, r: 10, t: 8, b: 50 }, xaxis: axis({ showspikes: false, showgrid: false }), yaxis: axis({ showspikes: false, showgrid: false, autorange: 'reversed' }) })
  const me = d.labels[0]
  const pairs = d.labels.slice(1).map((l, i) => [l, z[0][i + 1]]).filter(([, v]) => v != null)
  const avg = pairs.length ? pairs.reduce((a, [, v]) => a + v, 0) / pairs.length : null
  const hiP = pairs.length ? pairs.reduce((a, b) => (b[1] > a[1] ? b : a)) : null
  return (
    <ChartBlock title={title} label="calculated"
      means={avg == null ? `Not enough shared trading days to compare ${me} with its peers.` : `${me} moves ${avg > 0.6 ? 'closely' : avg > 0.3 ? 'somewhat' : 'only loosely'} with its peers (average ${avg.toFixed(2)}); it is most in step with ${hiP[0]} (${hiP[1].toFixed(2)}). Stocks that move together give less protection when held together.${miss}`}
      values={pairs.map(([l, v]) => [`${me}–${l}`, v.toFixed(3)]).concat([['Shared days', `${d.common_start || 'n/a'} to ${d.common_end || 'n/a'}`]])}
      method={`${d.method} (${period}; at least ${d.min_days} shared days per pair).${miss}`}>
      <Plot data={data} layout={layout} height={Math.max(220, 70 + d.labels.length * 48)} label={`${me} correlation heatmap`} filename={`${me}_correlation`} />
    </ChartBlock>
  )
}
