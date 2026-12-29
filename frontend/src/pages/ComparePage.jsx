import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { History, Market, Preferences } from '../api'
import { GitCompare, LineChart, ListOrdered } from 'lucide-react'
import { Badge } from '../components/Badges'
import RankedTable from '../components/RankedTable'
import CompareChart, { LINE_COLORS } from '../components/CompareChart'
import { CorrelationCard, RiskReturnCard } from '../components/CompareDetails'
import { Glossary, ModeHeight, ViewToggle, useDetailed } from '../components/Experience'
import ChartBlock from '../components/ChartBlock'
import { CompareQuick } from '../components/SimpleView'
import { RiskReturnScatter } from '../components/charts/MoreCharts'
import { RecentComparisons } from '../components/History'
import StockSearch from '../components/StockSearch'
import { Skeleton } from '../components/Skeleton'
import { Alert, Card, Select, Spinner } from '../components/ui'

const PERIODS = [
  { value: '1M', label: '1 Month' },
  { value: '3M', label: '3 Months' },
  { value: '6M', label: '6 Months' },
  { value: '1Y', label: '1 Year' },
  { value: '5Y', label: '5 Years' },
]
const MARKETS = ['NSE', 'BSE', 'NASDAQ', 'NYSE'].map((m) => ({ value: m, label: m }))
const MAX = 6

// Simple view: verdict-free bullets and 5 measures, all from the compare endpoint's numbers (no winner, no advice)
function quickCompare(ok, periodLabel) {
  const by = (k, dir) => ok.filter((s) => s[k] != null).reduce((a, b) => (!a ? b : (dir > 0 ? b[k] > a[k] : b[k] < a[k]) ? b : a), null)
  const p = (v) => `${v >= 0 ? '+' : ''}${(v * 100).toFixed(1)}%`
  const bullets = []
  const up = by('period_return', 1)
  const dn = by('period_return', -1)
  if (up && dn && up.ticker !== dn.ticker) bullets.push(`Over ${periodLabel}: ${ok.filter((s) => s.period_return != null).map((s) => `${s.ticker} ${p(s.period_return)}`).join(', ')}. ${up.period_return >= 0 ? `${up.ticker} rose the most` : `${up.ticker} fell the least`}; ${dn.period_return < 0 ? `${dn.ticker} fell the most` : `${dn.ticker} rose the least`}.`)
  const calm = by('period_volatility', -1)
  if (calm) bullets.push(`${calm.ticker} moved least day to day (${(calm.period_volatility * 100).toFixed(1)}% yearly swings).`)
  const deep = by('max_drawdown', -1)
  if (deep) bullets.push(`The deepest fall from a high was ${deep.ticker}'s (${(deep.max_drawdown * 100).toFixed(1)}%).`)
  bullets.push('Debt, profit margins and news tone are not part of this quick comparison; run a comparison research for those.')
  const vals = (k) => Object.fromEntries(ok.map((s) => [s.ticker, s[k]]))
  return {
    bullets,
    measures: [
      { key: 'period_return', label: 'Price change', hint: 'higher = rose more', fmt: 'pct', values: vals('period_return') },
      { key: 'period_volatility', label: 'Day-to-day swings', hint: 'higher = bumpier', fmt: 'pct', values: vals('period_volatility') },
      { key: 'max_drawdown', label: 'Worst fall', hint: 'more negative = deeper fall', fmt: 'pct', values: vals('max_drawdown') },
      { key: 'rsi_14', label: 'RSI (recent buying vs selling)', hint: 'above 70 rose fast, below 30 fell fast', fmt: 'num', values: vals('rsi_14') },
      { key: 'last_close', label: 'Last price', hint: 'in each stock\'s own currency', fmt: 'num', values: vals('last_close') },
    ],
  }
}

export default function ComparePage() {
  const [params, setParams] = useSearchParams()
  const [defaults, setDefaults] = useState(null)
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [detailed, setDetailed] = useDetailed()
  const [saved, setSaved] = useState(0)

  useEffect(() => {
    Preferences.get()
      .then(setDefaults)
      .catch(() => setDefaults({ market: 'NSE', analysis_period: '1Y' }))
  }, [])

  const market = params.get('market') || defaults?.market
  const period = params.get('period') || defaults?.analysis_period
  const tickers = useMemo(() => (params.get('tickers') || '').split(',').filter(Boolean), [params])

  const update = (patch) => {
    const next = { tickers: tickers.join(','), market, period, ...patch }
    setParams(Object.fromEntries(Object.entries(next).filter(([, v]) => v)))
  }

  useEffect(() => {
    if (!market || !period || tickers.length === 0) {
      setData(null)
      return
    }
    setLoading(true)
    setError('')
    Market.compare(tickers, market, period)
      .then((res) => {
        setData(res)
        const ok = res.stocks.filter((s) => s.status === 'ok')
        if (ok.length === 0) return
        // Save to the user's comparison history (same stocks + period updates the existing entry)
        History.recordComparison({
          tickers: ok.map((s) => s.ticker),
          market,
          period,
          results: ok.map((s) => ({ ticker: s.ticker, name: s.name, label: s.ml_trend?.label ?? null, period_return: s.period_return })),
        })
          .then(() => setSaved((n) => n + 1))
          .catch(() => {})
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false))
  }, [tickers, market, period])

  if (!defaults) return <Spinner className="mt-16" />
  const stocks = data?.stocks || []
  const ok = stocks.filter((s) => s.status === 'ok')
  const failed = stocks.filter((s) => s.status !== 'ok')
  const counts = ok.reduce((acc, s) => ({ ...acc, [s.ml_trend?.label]: (acc[s.ml_trend?.label] || 0) + 1 }), {})

  return (
    <div className="enter space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-beige-50">Compare stocks</h1>
          <p className="text-sm text-beige-400">
            See which stocks are rising, stable or dropping on one chart. Each line starts at 100, so it shows % change.
          </p>
        </div>
        <ViewToggle detailed={detailed} onChange={setDetailed} />
      </div>

      <Card title="Choose stocks" icon={GitCompare}>
        <div className="grid gap-4 md:grid-cols-[1fr_160px_160px]">
          <div>
            <StockSearch
              market={market}
              placeholder={tickers.length >= MAX ? `Up to ${MAX} stocks` : 'Add a company or ticker…'}
              onSelect={(r) => tickers.length < MAX && !tickers.includes(r.ticker) && update({ tickers: [...tickers, r.ticker].join(',') })}
            />
            <div className="mt-3 flex flex-wrap gap-2">
              {tickers.map((t, i) => (
                <span key={t} className="glass glass-dark inline-flex cursor-default items-center gap-2 rounded-full py-1 pl-3 pr-1.5 text-sm">
                  <span className="h-2 w-2 rounded-full" style={{ background: LINE_COLORS[i % LINE_COLORS.length] }} />
                  {t}
                  <button
                    onClick={() => update({ tickers: tickers.filter((x) => x !== t).join(',') })}
                    className="grid h-5 w-5 place-items-center rounded-full text-beige-400 hover:bg-white/10 hover:text-beige-50"
                    aria-label={`Remove ${t}`}
                  >
                    ×
                  </button>
                </span>
              ))}
              {tickers.length === 0 && <span className="text-sm text-beige-500">No stocks yet - search above, e.g. INFY, TCS, WIPRO.</span>}
            </div>
          </div>
          <Select label="Market" options={MARKETS} value={market} onChange={(e) => update({ market: e.target.value, tickers: '' })} />
          <Select label="Period" options={PERIODS} value={period} onChange={(e) => update({ period: e.target.value })} />
        </div>
      </Card>

      <Alert>{error}</Alert>
      {failed.length > 0 && (
        <Alert kind="warning">
          Not shown: {failed.map((s) => `${s.ticker} (${s.error})`).join('; ')}
        </Alert>
      )}

      {tickers.length === 0 ? (
        <RecentComparisons
          limit={10}
          refreshKey={saved}
          title="Previous comparisons"
          emptyText="Add two or more stocks above to compare them. Your comparisons are saved here."
        />
      ) : loading && !data ? (
        <Card><Skeleton className="h-[460px] w-full rounded-xl" /></Card>
      ) : (
        ok.length > 0 && (
          <>
            <Card
              title={`Performance · ${PERIODS.find((p) => p.value === period)?.label}`}
              icon={LineChart}
              actions={
                <div className="flex flex-wrap gap-1.5">
                  <Badge tone="up">Rising {counts.rising || 0}</Badge>
                  <Badge tone="warn">Stable {counts.stable || 0}</Badge>
                  <Badge tone="down">Dropping {counts.dropping || 0}</Badge>
                </div>
              }
            >
              <ModeHeight className="space-y-5">
                <ChartBlock title="Performance rebased to 100" label="calculated" means={quickCompare(ok, PERIODS.find((p) => p.value === period)?.label)?.bullets?.[0]}
                  values={ok.filter((s) => s.series?.length).map((s) => [s.ticker, `${s.series.at(-1).rebased.toFixed(1)} on ${s.series.at(-1).date}`])} method={data.note}>
                  <CompareChart stocks={stocks} height={detailed ? 460 : 340} />
                </ChartBlock>
                <RiskReturnScatter stocks={ok} period={PERIODS.find((p) => p.value === period)?.label} />
              </ModeHeight>
            </Card>

            {detailed ? (
              <Card title="Side by side" icon={ListOrdered} actions={<span className="text-xs text-beige-500">Click a column to order by it</span>}>
                <RankedTable stocks={ok} period={period} detailed={detailed} />
              </Card>
            ) : (
              <Card title="In plain words" icon={ListOrdered}>
                <CompareQuick data={quickCompare(ok, PERIODS.find((p) => p.value === period)?.label)} tickers={ok.map((s) => s.ticker)} />
              </Card>
            )}
            {ok[0]?.ml_trend && (
              <p className="-mt-3 text-xs text-beige-500">
                Ordering is by the number in that column only; it is not a ranking of which stock is better. Trend labels come from a {ok[0].ml_trend.model.algorithm} model trained on NIFTY-50 data ({(ok[0].ml_trend.model.test_accuracy * 100).toFixed(1)}% accuracy on 2017-2021 test data) and describe the last {ok[0].ml_trend.window_days} trading days, not the future.
              </p>
            )}

            {detailed && <RiskReturnCard stocks={ok} />}
            {detailed && <CorrelationCard stocks={ok} />}

            <RecentComparisons limit={5} refreshKey={saved} title="Previous comparisons" />

            {!detailed && (
              <Card title="What these terms mean">
                <Glossary keys={['trend', 'rsi', 'macd', 'volatility']} />
              </Card>
            )}
          </>
        )
      )}
    </div>
  )
}
