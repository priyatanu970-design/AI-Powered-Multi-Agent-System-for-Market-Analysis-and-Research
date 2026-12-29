import { useMemo, useState } from 'react'
import ChartBlock from '../ChartBlock'
import { useExperience } from '../Experience'
import Plot from '../Plot'
import { C, axis, chartLayout } from '../chartTheme'
import { num } from '../../format'

// Module 4 charts. Everything is drawn from the technical agent's series (validated daily bars + indicators it computed).

const OVERLAYS = [
  ['sma_20', 'SMA 20', C.sma20, 'solid'],
  ['sma_50', 'SMA 50', C.sma50, 'solid'],
  ['sma_200', 'SMA 200', C.sma200, 'solid'],
  ['ema_12', 'EMA 12', C.ema12, 'dot'],
  ['ema_26', 'EMA 26', C.ema26, 'dot'],
]

// Days where a line crossed another (or a level): golden / death cross and RSI moving into or out of the 30 / 70 zones
export function crossings(series) {
  const out = []
  for (let i = 1; i < series.length; i++) {
    const a = series[i - 1]
    const b = series[i]
    if (a.sma_50 != null && a.sma_200 != null && b.sma_50 != null && b.sma_200 != null) {
      if (a.sma_50 <= a.sma_200 && b.sma_50 > b.sma_200) out.push({ date: b.date, kind: 'golden_cross', text: 'Golden cross: SMA 50 crossed above SMA 200', y: b.close })
      if (a.sma_50 >= a.sma_200 && b.sma_50 < b.sma_200) out.push({ date: b.date, kind: 'death_cross', text: 'Death cross: SMA 50 crossed below SMA 200', y: b.close })
    }
    if (a.rsi_14 != null && b.rsi_14 != null) {
      if (a.rsi_14 <= 70 && b.rsi_14 > 70) out.push({ date: b.date, kind: 'rsi_overbought', text: `RSI rose above 70 (${b.rsi_14.toFixed(1)})`, rsi: b.rsi_14 })
      if (a.rsi_14 >= 30 && b.rsi_14 < 30) out.push({ date: b.date, kind: 'rsi_oversold', text: `RSI fell below 30 (${b.rsi_14.toFixed(1)})`, rsi: b.rsi_14 })
    }
  }
  return out
}

export function rsiMeaning(v) {
  if (v == null) return null
  if (v > 70) return `RSI is ${v.toFixed(0)}: the price has risen quickly; above 70 is often called overbought.`
  if (v < 30) return `RSI is ${v.toFixed(0)}: the price has fallen quickly; below 30 is often called oversold.`
  if (v >= 60) return `RSI is ${v.toFixed(0)}: buying pressure has been stronger than selling lately, but not extreme (70+ is called overbought).`
  if (v <= 40) return `RSI is ${v.toFixed(0)}: selling pressure has been stronger than buying lately, but not extreme (under 30 is called oversold).`
  return `RSI is ${v.toFixed(0)}: neither strong buying nor strong selling lately (30-70 is the neutral zone).`
}

// One linked figure: candles + volume, RSI and MACD panels on one date axis with a crosshair; markers for crosses.
// Simple view: the close as a line with SMA 50 only, no secondary panels.
export function TechnicalFigure({ series, conditions = [], currency, ticker = '', height }) {
  const { detailed } = useExperience()
  const [on, setOn] = useState({ sma_20: false, sma_50: true, sma_200: true, ema_12: false, ema_26: false })
  const met = useMemo(() => Object.fromEntries(conditions.map((c) => [c.id, c.status])), [conditions])
  const marks = useMemo(() => crossings(series || []), [series])
  const hasOhlc = (series || []).every((p) => p.open != null && p.high != null && p.low != null)

  const fig = useMemo(() => {
    if (!series?.length) return null
    const x = series.map((p) => p.date)
    const col = (k) => series.map((p) => p[k])
    if (!detailed) {
      return {
        data: [
          { type: 'scatter', mode: 'lines', x, y: col('close'), name: 'Close', line: { color: C.close, width: 2 }, hovertemplate: `Close %{y:,.2f} ${currency || ''}<extra></extra>` },
          { type: 'scatter', mode: 'lines', x, y: col('sma_50'), name: '50-day average', line: { color: C.lime, width: 1.5 }, hovertemplate: '50-day average %{y:,.2f}<extra></extra>' },
        ],
        layout: chartLayout({ margin: { l: 56, r: 12, t: 8, b: 30 }, xaxis: axis({ type: 'date' }), yaxis: axis({ title: { text: currency || '' } }) }),
      }
    }
    const price = hasOhlc
      ? { type: 'candlestick', x, open: col('open'), high: col('high'), low: col('low'), close: col('close'), name: 'Price', showlegend: false,
          increasing: { line: { color: C.up, width: 1 }, fillcolor: C.up }, decreasing: { line: { color: C.down, width: 1 }, fillcolor: C.down } }
      : { type: 'scatter', mode: 'lines', x, y: col('close'), name: 'Close', line: { color: C.close, width: 1.5 } }
    const lines = OVERLAYS.filter(([k]) => on[k]).map(([k, name, color, dash]) => ({ type: 'scatter', mode: 'lines', x, y: col(k), name, line: { color, width: 1.3, dash }, hovertemplate: `${name} %{y:,.2f}<extra></extra>` }))
    const volColors = series.map((p, i) => (i && p.close >= series[i - 1].close ? 'rgba(52,211,153,0.4)' : 'rgba(244,63,94,0.4)'))
    const priceMarks = marks.filter((m) => m.y != null)
    const rsiMarks = marks.filter((m) => m.rsi != null)
    const status = (k) => (met[k] ? ` (agent condition: ${met[k].replace('_', ' ')})` : '')
    const data = [
      price, ...lines,
      { type: 'bar', x, y: col('volume'), name: 'Volume', yaxis: 'y2', marker: { color: volColors }, showlegend: false, hovertemplate: 'Volume %{y:,.0f}<extra></extra>' },
      { type: 'scatter', mode: 'lines', x, y: col('rsi_14'), name: 'RSI 14', yaxis: 'y3', line: { color: C.rsi, width: 1.4 }, showlegend: false, hovertemplate: 'RSI %{y:.1f}<extra></extra>' },
      { type: 'bar', x, y: col('macd_hist'), name: 'MACD histogram', yaxis: 'y4', showlegend: false, marker: { color: series.map((p) => ((p.macd_hist ?? 0) >= 0 ? C.histUp : C.histDown)) }, hovertemplate: 'Histogram %{y:.2f}<extra></extra>' },
      { type: 'scatter', mode: 'lines', x, y: col('macd'), name: 'MACD', yaxis: 'y4', line: { color: C.macd, width: 1.3 }, showlegend: false, hovertemplate: 'MACD %{y:.2f}<extra></extra>' },
      { type: 'scatter', mode: 'lines', x, y: col('macd_signal'), name: 'Signal', yaxis: 'y4', line: { color: C.signal, width: 1, dash: 'dot' }, showlegend: false, hovertemplate: 'Signal %{y:.2f}<extra></extra>' },
    ]
    if (priceMarks.length) {
      data.push({ type: 'scatter', mode: 'markers', x: priceMarks.map((m) => m.date), y: priceMarks.map((m) => m.y), name: 'SMA crosses',
        marker: { size: 11, symbol: priceMarks.map((m) => (m.kind === 'golden_cross' ? 'triangle-up' : 'triangle-down')), color: priceMarks.map((m) => (m.kind === 'golden_cross' ? C.up : C.down)), line: { color: '#000', width: 1 } },
        text: priceMarks.map((m) => m.text + status(m.kind)), hovertemplate: '%{text}<extra></extra>' })
    }
    if (rsiMarks.length) {
      data.push({ type: 'scatter', mode: 'markers', x: rsiMarks.map((m) => m.date), y: rsiMarks.map((m) => m.rsi), yaxis: 'y3', name: 'RSI crossings', showlegend: false,
        marker: { size: 8, symbol: 'circle', color: rsiMarks.map((m) => (m.kind === 'rsi_oversold' ? C.up : C.down)), line: { color: '#000', width: 1 } },
        text: rsiMarks.map((m) => m.text + status(m.kind)), hovertemplate: '%{text}<extra></extra>' })
    }
    const zone = (y0, y1, color) => ({ type: 'rect', xref: 'paper', x0: 0, x1: 1, yref: 'y3', y0, y1, fillcolor: color, line: { width: 0 }, layer: 'below' })
    const tag = (text, y) => ({ text, xref: 'paper', yref: 'paper', x: 0, y, xanchor: 'left', yanchor: 'bottom', showarrow: false, font: { size: 10, color: C.axis } })
    return {
      data,
      layout: chartLayout({
        margin: { l: 56, r: 12, t: 10, b: 30 },
        xaxis: axis({ type: 'date', rangeslider: { visible: false }, anchor: 'y4' }),
        yaxis: axis({ domain: [0.52, 1], title: { text: currency || '' } }),
        yaxis2: axis({ domain: [0.42, 0.5], showticklabels: false, showgrid: false }),
        yaxis3: axis({ domain: [0.22, 0.38], range: [0, 100], tickvals: [30, 50, 70] }),
        yaxis4: axis({ domain: [0, 0.18] }),
        shapes: [zone(70, 100, 'rgba(244,63,94,0.10)'), zone(0, 30, 'rgba(52,211,153,0.10)')],
        annotations: [tag('Volume', 0.5), tag('RSI (14) · shaded: above 70 / below 30', 0.38), tag('MACD (12, 26, 9) · histogram green above / red below zero', 0.18)],
        legend: { orientation: 'h', x: 0, y: 1.06, yanchor: 'bottom', font: { size: 10, color: C.text } },
      }),
    }
  }, [series, detailed, on, marks, met, hasOhlc, currency])

  if (!series?.length) return <ChartBlock title="Price and indicators" unavailable="No price series was returned for this period." />
  const last = series.at(-1)
  const crossText = marks.length ? `${marks.length} marked event(s): ${marks.slice(-3).map((m) => `${m.date} ${m.text}`).join('; ')}.` : 'No golden/death cross or RSI zone crossing in this window.'
  const means = `${rsiMeaning(last.rsi_14) || ''} The close is ${last.sma_50 == null ? 'shown without its 50-day average (not enough history)' : last.close >= last.sma_50 ? 'above its 50-day average, which usually goes with an upward trend' : 'below its 50-day average, which usually goes with a weaker trend'}.`
  return (
    <ChartBlock title={detailed ? 'Price, volume, RSI and MACD (linked)' : 'Price and its 50-day average'} label="calculated" means={means}
      values={[['Close', `${num(last.close)} ${currency || ''}`], ['RSI 14', last.rsi_14?.toFixed(1) ?? 'n/a'], ['MACD', last.macd?.toFixed(3) ?? 'n/a'], ['Signal', last.macd_signal?.toFixed(3) ?? 'n/a'], ['SMA 50', num(last.sma_50)], ['SMA 200', num(last.sma_200)], ['Markers', String(marks.length)]]}
      method={`RSI 14 (Wilder), MACD 12/26/9 on closes, SMA/EMA on closes; markers are the days the lines crossed in this window. ${crossText}`}
      actions={detailed && (
        <div className="flex flex-wrap gap-1" role="group" aria-label="Moving average overlays">
          {OVERLAYS.map(([k, name, color]) => (
            <button key={k} type="button" aria-pressed={!!on[k]} onClick={() => setOn((o) => ({ ...o, [k]: !o[k] }))}
              className={`flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] ring-1 transition-colors ${on[k] ? 'bg-white/[0.06] text-beige-50 ring-white/15' : 'text-beige-500 ring-white/[0.06] hover:text-beige-200'}`}>
              <span className="h-0.5 w-3 rounded" style={{ background: on[k] ? color : '#3d3d3d' }} />{name}
            </button>
          ))}
        </div>
      )}>
      <Plot data={fig.data} layout={fig.layout} height={height || (detailed ? 640 : 300)} label={`${ticker} price chart`} filename={`${ticker}_technical`} />
    </ChartBlock>
  )
}

// Histogram of daily % returns over the window
export function ReturnsHistogram({ series, ticker = '' }) {
  const rets = useMemo(() => {
    const out = []
    for (let i = 1; i < (series || []).length; i++) {
      const a = series[i - 1].close
      const b = series[i].close
      if (a > 0 && b != null) out.push({ date: series[i].date, r: b / a - 1 })
    }
    return out
  }, [series])
  if (rets.length < 10) return <ChartBlock title="Daily returns" unavailable={`Needs at least 10 daily returns; this window has ${rets.length}.`} />
  const vals = rets.map((x) => x.r * 100)
  const sorted = [...vals].sort((a, b) => a - b)
  const q = (p) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round((sorted.length - 1) * p)))]
  const mean = vals.reduce((a, b) => a + b, 0) / vals.length
  const sd = Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / (vals.length - 1))
  const worst = rets.reduce((a, b) => (b.r < a.r ? b : a))
  const best = rets.reduce((a, b) => (b.r > a.r ? b : a))
  const within = vals.filter((v) => Math.abs(v) <= 2).length
  const data = [{ type: 'histogram', x: vals, nbinsx: 30, marker: { color: C.lime, line: { color: '#0a0a0a', width: 1 } }, opacity: 0.85, name: 'Days', hovertemplate: '%{x}%: %{y} day(s)<extra></extra>' }]
  const layout = chartLayout({ hovermode: 'closest', bargap: 0.04, margin: { l: 44, r: 12, t: 8, b: 36 }, showlegend: false,
    xaxis: axis({ ticksuffix: '%', title: { text: 'daily change' }, showspikes: false }), yaxis: axis({ title: { text: 'days' }, showspikes: false }),
    shapes: [{ type: 'line', x0: 0, x1: 0, yref: 'paper', y0: 0, y1: 1, line: { color: C.muted, width: 1, dash: 'dot' } }] })
  return (
    <ChartBlock title="Daily returns" label="calculated"
      means={`On ${within} of ${vals.length} days the price moved less than 2% either way. The biggest one-day fall was ${(worst.r * 100).toFixed(1)}% (${worst.date}) and the biggest rise ${(best.r * 100).toFixed(1)}% (${best.date}).`}
      values={[['Days', String(vals.length)], ['Mean', `${mean.toFixed(2)}%`], ['Std dev', `${sd.toFixed(2)}%`], ['5th pct', `${q(0.05).toFixed(2)}%`], ['95th pct', `${q(0.95).toFixed(2)}%`], ['Worst', `${(worst.r * 100).toFixed(2)}% ${worst.date}`], ['Best', `${(best.r * 100).toFixed(2)}% ${best.date}`]]}
      method="Simple daily return = close / previous close - 1, over the analysis window; 30 bins.">
      <Plot data={data} layout={layout} height={220} label={`${ticker} daily returns histogram`} filename={`${ticker}_daily_returns`} />
    </ChartBlock>
  )
}
