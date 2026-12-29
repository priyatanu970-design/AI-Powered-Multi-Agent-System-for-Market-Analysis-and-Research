import { useMemo } from 'react'
import ChartBlock from '../ChartBlock'
import Plot from '../Plot'
import { C, axis, chartLayout } from '../chartTheme'
import { label as pretty } from '../../format'

// Module 5 charts, from the news agent's items (headline, publisher, date and link are facts; sentiment and events are
// automated interpretations) and, for the price line, the validated daily closes.

const NEU = '#8a8a85'
const day = (iso) => String(iso).slice(0, 10)
const lab = (i) => (['positive', 'negative'].includes(i.sentiment?.label) ? i.sentiment.label : 'neutral')

export function SentimentTimeline({ items, bars, currency, ticker = '' }) {
  const dated = (items || []).filter((i) => i.published_at && i.sentiment)
  const { data, layout, days, net } = useMemo(() => {
    const byDay = {}
    dated.forEach((i) => {
      const d = day(i.published_at)
      byDay[d] ||= { positive: 0, negative: 0, neutral: 0 }
      byDay[d][lab(i)] += 1
    })
    const ds = Object.keys(byDay).sort()
    const tr = (k, name, color) => ({ type: 'bar', x: ds, y: ds.map((d) => byDay[d][k]), name, marker: { color }, hovertemplate: `${name} %{y}<extra></extra>` })
    const traces = [tr('positive', 'Positive', C.up), tr('neutral', 'Neutral', NEU), tr('negative', 'Negative', C.down)]
    const closes = (bars || []).filter((b) => b.close != null && ds.length && b.date >= ds[0] && b.date <= ds.at(-1))
    if (closes.length >= 2) traces.push({ type: 'scatter', mode: 'lines', x: closes.map((b) => b.date), y: closes.map((b) => b.close), name: `Close (right scale${currency ? `, ${currency}` : ''})`, yaxis: 'y2', line: { color: C.close, width: 1.6 }, hovertemplate: 'Close %{y:,.2f}<extra></extra>' })
    return {
      data: traces, days: ds, net: dated.reduce((a, i) => a + (lab(i) === 'positive' ? 1 : lab(i) === 'negative' ? -1 : 0), 0),
      layout: chartLayout({ barmode: 'stack', bargap: 0.25, margin: { l: 36, r: 52, t: 8, b: 30 }, xaxis: axis({ type: 'date' }), yaxis: axis({ title: { text: 'items' }, dtick: 1, rangemode: 'tozero' }),
        yaxis2: axis({ overlaying: 'y', side: 'right', showgrid: false }) }),
    }
  }, [dated, bars, currency])
  if (!dated.length) return <ChartBlock title="Sentiment timeline" label="interpretation" unavailable="No dated news items with a sentiment reading." />
  const pos = dated.filter((i) => lab(i) === 'positive').length
  const neg = dated.filter((i) => lab(i) === 'negative').length
  return (
    <ChartBlock title="Sentiment timeline" label="interpretation"
      means={`${dated.length} headlines over ${days.length} day(s): ${pos} read positive, ${neg} negative and ${dated.length - pos - neg} neutral, so the news tone was ${net > 0 ? 'mostly positive' : net < 0 ? 'mostly negative' : 'balanced'}. The line shows how the price moved over the same days; it does not mean the news caused it.`}
      values={[['Items', String(dated.length)], ['Positive', String(pos)], ['Negative', String(neg)], ['Neutral', String(dated.length - pos - neg)], ['From', days[0]], ['To', days.at(-1)]]}
      method="Sentiment per headline from the news agent (trained model with a finance lexicon); bars count items per publication day (UTC). The close is on the right-hand scale.">
      <Plot data={data} layout={layout} height={260} label={`${ticker} news sentiment by day`} filename={`${ticker}_sentiment_timeline`} />
    </ChartBlock>
  )
}

export function EventTimeline({ news, ticker = '' }) {
  const pts = useMemo(() => {
    const names = Object.fromEntries((news?.event_summaries || []).map((e) => [e.event, e.label]))
    const out = []
    ;(news?.items || []).forEach((i) => (i.events || []).forEach((e) => i.published_at && out.push({ date: day(i.published_at), event: names[e] || pretty(e), title: i.title, publisher: i.publisher || 'Unknown publisher', url: i.url, s: lab(i) })))
    ;(news?.announcements || []).forEach((a) => a.event && a.item?.published_at && !out.some((p) => p.title === a.item.title) && out.push({ date: day(a.item.published_at), event: names[a.event] || pretty(a.event), title: a.item.title, publisher: a.item.publisher || 'Company', url: a.item.url, s: a.sentiment?.label || 'neutral' }))
    return out
  }, [news])
  if (!pts.length) return <ChartBlock title="Event timeline" label="interpretation" unavailable="None of the retrieved headlines were tagged with an event (earnings, deals, management changes, ...)." />
  const color = { positive: C.up, negative: C.down }
  const data = [{
    type: 'scatter', mode: 'markers', x: pts.map((p) => p.date), y: pts.map((p) => p.event),
    marker: { size: 13, symbol: 'diamond', color: pts.map((p) => color[p.s] || NEU), line: { color: '#0a0a0a', width: 1 } },
    customdata: pts.map((p) => [p.title.length > 90 ? `${p.title.slice(0, 88)}…` : p.title, p.publisher, p.url ? 'click to open the article' : 'no link given']),
    hovertemplate: '<b>%{customdata[0]}</b><br>%{customdata[1]} · %{x}<br><i>%{customdata[2]}</i><extra></extra>',
  }]
  const cats = [...new Set(pts.map((p) => p.event))]
  const layout = chartLayout({ hovermode: 'closest', showlegend: false, margin: { l: 10, r: 12, t: 8, b: 30 }, xaxis: axis({ type: 'date' }), yaxis: axis({ type: 'category', showspikes: false, automargin: true }) })
  const open = (ev) => {
    const p = pts[ev?.points?.[0]?.pointIndex]
    if (p?.url) window.open(p.url, '_blank', 'noopener,noreferrer')
  }
  return (
    <ChartBlock title="Event timeline" label="interpretation"
      means={`${pts.length} news item(s) were about specific events: ${cats.join(', ')}. Click a diamond to read the article.`}
      values={cats.map((c) => [c, `${pts.filter((p) => p.event === c).length} item(s)`])}
      method="Events are tagged by the news agent’s keyword rules; colour = the item’s sentiment (green positive, red negative, grey neutral). Click opens the source in a new tab.">
      <Plot data={data} layout={layout} height={Math.max(160, 60 + cats.length * 38)} label={`${ticker} event timeline`} filename={`${ticker}_events`} onClick={open} />
    </ChartBlock>
  )
}

export function PublisherSentiment({ items, ticker = '' }) {
  const rows = useMemo(() => {
    const by = {}
    ;(items || []).forEach((i) => {
      const p = i.publisher || 'Unknown publisher'
      by[p] ||= { positive: 0, negative: 0, neutral: 0 }
      by[p][lab(i)] += 1
    })
    return Object.entries(by).map(([p, c]) => ({ p, ...c, n: c.positive + c.negative + c.neutral })).sort((a, b) => a.n - b.n)
  }, [items])
  if (!rows.length) return <ChartBlock title="Sentiment by publisher" label="interpretation" unavailable="No news items to count." />
  const y = rows.map((r) => r.p)
  const tr = (k, name, color) => ({ type: 'bar', orientation: 'h', y, x: rows.map((r) => r[k]), name, marker: { color }, hovertemplate: `${name} %{x}<extra></extra>` })
  const layout = chartLayout({ barmode: 'stack', hovermode: 'y unified', margin: { l: 10, r: 12, t: 8, b: 30 }, xaxis: axis({ dtick: 1, showspikes: false, title: { text: 'items' } }), yaxis: axis({ automargin: true, showspikes: false }) })
  const top = rows.at(-1)
  return (
    <ChartBlock title="Sentiment by publisher" label="interpretation"
      means={`${rows.length} publisher(s); ${top.p} wrote the most (${top.n}). If one publisher dominates, the overall tone mostly reflects that outlet.`}
      values={rows.slice().reverse().map((r) => [r.p, `+${r.positive} / ${r.neutral} / -${r.negative}`])}
      method="Counts of the agent’s relevant items per publisher (Fact) split by the automated sentiment label.">
      <Plot data={[tr('positive', 'Positive', C.up), tr('neutral', 'Neutral', NEU), tr('negative', 'Negative', C.down)]} layout={layout} height={Math.max(150, 50 + rows.length * 26)} label={`${ticker} sentiment by publisher`} filename={`${ticker}_publishers`} />
    </ChartBlock>
  )
}
