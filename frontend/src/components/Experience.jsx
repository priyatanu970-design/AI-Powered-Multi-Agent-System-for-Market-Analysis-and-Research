import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Preferences } from '../api'
import { useAuth } from '../auth'

// One source of truth for "new trader vs professional": Simple (plain-language summaries, a few key numbers, simplified charts)
// or Detailed (every table, method, citation and timing). The default is the saved experience level (beginner -> Simple,
// professional -> Detailed); the toggle changes the whole app, is remembered in this browser, and "Set as my default" saves it.

const Ctx = createContext(null)
const storeKey = (userId) => `stockit.view.${userId ?? 'anon'}`
const readStored = (userId) => {
  try {
    const v = localStorage.getItem(storeKey(userId))
    return v === 'simple' || v === 'detailed' ? v : null
  } catch {
    return null // storage unavailable (private mode): the choice lasts for this page only
  }
}
const writeStored = (userId, v) => {
  try {
    localStorage.setItem(storeKey(userId), v)
  } catch {
    /* storage unavailable */
  }
}

export const prefersReducedMotion = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

const TOAST = { simple: 'Simple view: plain-language summary', detailed: 'Detailed view: all numbers and methods' }

export function ExperienceProvider({ children }) {
  const { user } = useAuth()
  const uid = user?.user_id
  const [prefs, setPrefs] = useState(null) // the saved preferences (null until loaded)
  const [choice, setChoice] = useState(null) // 'simple' | 'detailed' chosen in this browser
  const [toast, setToast] = useState(null)

  useEffect(() => {
    setChoice(readStored(uid))
    setPrefs(null)
    if (!uid) return
    let live = true
    Preferences.get().then((p) => live && setPrefs(p)).catch(() => live && setPrefs({ experience_level: 'beginner', failed: true }))
    return () => { live = false }
  }, [uid])

  useEffect(() => {
    if (!toast) return undefined
    const t = setTimeout(() => setToast(null), 2600)
    return () => clearTimeout(t)
  }, [toast])

  const savedMode = prefs ? (prefs.experience_level === 'professional' ? 'detailed' : 'simple') : null
  const mode = choice || savedMode || 'simple'
  const setMode = useCallback((m) => {
    setChoice(m)
    writeStored(uid, m)
    setToast({ text: TOAST[m], at: Date.now() })
  }, [uid])
  const saveDefault = useCallback(async () => {
    if (!prefs || prefs.failed) throw new Error('Preferences are not loaded')
    const next = await Preferences.update({ market: prefs.market, analysis_period: prefs.analysis_period, experience_level: mode === 'detailed' ? 'professional' : 'beginner' })
    setPrefs(next)
    setToast({ text: `Saved: ${mode === 'detailed' ? 'Detailed' : 'Simple'} is now your default view`, at: Date.now() })
    return next
  }, [prefs, mode])

  const value = useMemo(() => ({ mode, detailed: mode === 'detailed', setMode, savedMode, isDefault: savedMode === mode, saveDefault, ready: !uid || !!prefs }),
    [mode, setMode, savedMode, saveDefault, uid, prefs])
  return (
    <Ctx.Provider value={value}>
      {children}
      {toast && (
        <div role="status" aria-live="polite" className="toast pointer-events-none fixed bottom-5 left-1/2 z-[60] -translate-x-1/2 rounded-full border border-orange-500/30 bg-ink-900/95 px-4 py-2 text-sm text-beige-50 shadow-[0_8px_30px_rgb(0_0_0/0.5)] backdrop-blur" key={toast.at}>
          <span className="mr-2 inline-block h-2 w-2 rounded-full bg-orange-500 align-middle" />{toast.text}
        </div>
      )}
    </Ctx.Provider>
  )
}

const FALLBACK = { mode: 'simple', detailed: false, setMode: () => {}, savedMode: null, isDefault: true, saveDefault: async () => {}, ready: true }
export const useExperience = () => useContext(Ctx) || FALLBACK

// The old per-page hook, now backed by the shared context: [detailed, setDetailed]
export function useDetailed() {
  const { detailed, setMode } = useExperience()
  return [detailed, (d) => setMode(d ? 'detailed' : 'simple')]
}

// Simple | Detailed. `onChange` is optional (the context is updated either way); "Set as my default" saves the choice.
export function ViewToggle({ onChange, showDefault = true, compact = false }) {
  const { detailed, setMode, isDefault, saveDefault, savedMode } = useExperience()
  const [saving, setSaving] = useState(false)
  const pick = (d) => {
    setMode(d ? 'detailed' : 'simple')
    onChange?.(d)
  }
  const btn = (on) => `glass rounded-md px-3 py-1 text-xs font-medium ${on ? 'glass-orange' : 'glass-ghost'}`
  return (
    <div className="inline-flex flex-wrap items-center gap-2">
      <div className="inline-flex gap-1 rounded-lg border border-white/10 bg-white/[0.03] p-1 backdrop-blur" role="group" aria-label="Detail level"
        title="Simple: plain-language summaries and key numbers. Detailed: every table, method and citation. Downloads always contain the full detailed report.">
        <button type="button" className={btn(!detailed)} aria-pressed={!detailed} onClick={() => pick(false)}>Simple</button>
        <button type="button" className={btn(detailed)} aria-pressed={detailed} onClick={() => pick(true)}>Detailed</button>
      </div>
      {showDefault && !compact && savedMode && !isDefault && (
        <button type="button" disabled={saving} onClick={async () => { setSaving(true); try { await saveDefault() } catch { /* the toast stays silent; the page keeps working */ } setSaving(false) }}
          className="text-xs text-orange-300 underline-offset-2 hover:underline disabled:opacity-50">
          {saving ? 'Saving…' : 'Set as my default'}
        </button>
      )}
    </div>
  )
}

// The current mode in the top bar: a small pill that switches the whole app
export function ModePill() {
  const { detailed, setMode } = useExperience()
  return (
    <button type="button" onClick={() => setMode(detailed ? 'simple' : 'detailed')} data-testid="mode-pill"
      title={detailed ? 'Detailed view: all numbers and methods. Click for the Simple view.' : 'Simple view: plain-language summary. Click for the Detailed view.'}
      className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.03] px-2.5 py-1 text-xs text-beige-300 hover:border-orange-500/30 hover:text-beige-50">
      <span className={`h-1.5 w-1.5 rounded-full ${detailed ? 'bg-beige-200' : 'bg-orange-500'}`} />
      <span className="hidden sm:inline text-beige-500">View:</span> {detailed ? 'Detailed' : 'Simple'}
    </button>
  )
}

// Wrap content whose height changes with the mode: the height animates from the old to the new size (no animation when
// the user prefers reduced motion). Only a mode switch animates; loading and other changes resize instantly.
export function ModeHeight({ children, className = '' }) {
  const { mode } = useExperience()
  const el = useRef(null)
  const lastH = useRef(null)
  const lastMode = useRef(mode)
  useEffect(() => {
    const node = el.current
    if (!node || typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver(() => { if (!node.dataset.animating) lastH.current = node.offsetHeight })
    ro.observe(node)
    lastH.current = node.offsetHeight
    return () => ro.disconnect()
  }, [])
  useLayoutEffect(() => {
    const node = el.current
    const from = lastH.current
    if (!node || lastMode.current === mode) return
    lastMode.current = mode
    if (from == null || prefersReducedMotion()) return
    const to = node.scrollHeight
    if (Math.abs(to - from) < 8) return
    node.dataset.animating = '1'
    node.style.height = `${from}px`
    node.style.overflow = 'hidden'
    node.getBoundingClientRect() // apply the start height before transitioning
    node.style.transition = 'height 320ms cubic-bezier(0.2, 0.7, 0.2, 1)'
    node.style.height = `${to}px`
    const done = () => {
      node.style.height = ''
      node.style.overflow = ''
      node.style.transition = ''
      delete node.dataset.animating
      lastH.current = node.offsetHeight
      node.removeEventListener('transitionend', done)
    }
    node.addEventListener('transitionend', done)
    const t = setTimeout(done, 450)
    return () => clearTimeout(t)
  }, [mode])
  return <div ref={el} className={className}>{children}</div>
}

// Show children only in one mode
export const SimpleOnly = ({ children }) => (useExperience().detailed ? null : children)
export const DetailedOnly = ({ children }) => (useExperience().detailed ? children : null)

export const TERMS = {
  trend: ['Rising / Stable / Dropping', 'Our trained model looks at the last 20 trading days (about a month) and says whether the price has been going up, staying flat, or going down.'],
  rsi: ['RSI', 'A 0-100 score of how strongly the price moved recently. Above 70: rose fast (may cool off). Below 30: fell fast (may bounce).'],
  macd: ['MACD', 'Compares a fast and a slow average of the price. Above its signal line means momentum is pointing up; below means down.'],
  ema: ['Moving averages (SMA / EMA)', 'The average price over the last N days. A price above its average usually means the trend is up.'],
  sma: ['Simple moving average (SMA)', 'The plain average of the last N closing prices. SMA 50 and SMA 200 are the most watched.'],
  volatility: ['Volatility', 'How much the price swings. Higher volatility means bigger ups and downs - more risk.'],
  drawdown: ['Drawdown', 'How far the price fell from a previous high before recovering. A 30% drawdown means it lost 30% of its value from the peak.'],
  var: ['Value at Risk (VaR 95%)', 'On 95 of 100 past days the stock did not lose more than this in one day; on the other 5 it lost more. A history-based yardstick, not a limit.'],
  beta: ['Beta', 'How much the stock has moved when the market index moved. 1.5 means about 50% bigger swings than the market; below 1 means smaller.'],
  pe: ['P/E ratio', 'Share price divided by yearly earnings per share: how many years of current profit you pay for. Higher can mean more expensive.'],
  pb: ['P/B ratio', 'Share price divided by the book value (assets minus debts) per share.'],
  roe: ['ROE', 'Profit as a % of the shareholders’ money in the company. Higher means the company uses its money well.'],
  margin: ['Net margin', 'How much of each unit of sales is left as profit after all costs.'],
  debt: ['Debt-to-equity', 'How much the company has borrowed compared with what its owners put in. High numbers mean more financial risk.'],
  current: ['Current ratio', 'Short-term assets divided by short-term debts. Above 1 means it can pay its bills due within a year.'],
  stability: ['Financial stability model', 'A trained model that compares the balance sheet with companies that later went bankrupt. It is a warning light, not a rating.'],
  sentiment: ['Sentiment', 'Whether a headline reads as good, bad or neutral news for the company, read automatically by a trained model.'],
  correlation: ['Correlation', 'How closely two stocks move together day to day: 1 = always together, 0 = unrelated, -1 = opposite.'],
  rebased: ['Rebased to 100', 'Every line starts at 100, so you compare the % change, not the price.'],
  scenario: ['Scenario range', 'The spread of this stock’s past returns over the same length of time. History, not a forecast.'],
  dupont: ['DuPont breakdown', 'ROE split into three parts: profit per sale (net margin) x sales per unit of assets (asset turnover) x assets per unit of equity (leverage).'],
}

// An inline term with a plain-language tooltip (hover or keyboard focus)
export function Term({ k, children }) {
  const t = TERMS[k]
  const [open, setOpen] = useState(false)
  if (!t) return children
  return (
    <span className="relative inline-block">
      <button type="button" className="cursor-help border-b border-dotted border-beige-500/70 text-inherit" aria-describedby={open ? `term-${k}` : undefined}
        onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}
        onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}>
        {children ?? t[0]}
      </button>
      {open && (
        <span role="tooltip" id={`term-${k}`} className="absolute bottom-full left-0 z-50 mb-1.5 w-64 rounded-lg border border-white/10 bg-ink-900 px-3 py-2 text-left text-xs font-normal normal-case tracking-normal text-beige-200 shadow-xl">
          <b className="text-orange-300">{t[0]}.</b> {t[1]}
        </span>
      )}
    </span>
  )
}

export function Glossary({ keys = Object.keys(TERMS) }) {
  return (
    <dl className="grid gap-3 sm:grid-cols-2">
      {keys.filter((k) => TERMS[k]).map((k) => (
        <div key={k} className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-3 py-2">
          <dt className="text-sm font-semibold text-orange-300">{TERMS[k][0]}</dt>
          <dd className="mt-0.5 text-sm text-beige-300">{TERMS[k][1]}</dd>
        </div>
      ))}
    </dl>
  )
}

// Fact / Calculated / Automated interpretation: a small dot in Simple, a full chip in Detailed
const LABELS = {
  fact: ['Fact', 'Retrieved from the data provider', 'bg-beige-200', 'bg-white/[0.05] text-beige-200 ring-white/12'],
  calculated: ['Calculated', 'Computed by code from retrieved data', 'bg-orange-400', 'bg-orange-500/12 text-orange-200 ring-orange-500/35'],
  interpretation: ['Automated interpretation', 'A level, signal or explanation produced by fixed rules or a trained model', 'bg-beige-500', 'bg-white/[0.03] text-beige-400 ring-white/10'],
}
export function LabelMark({ kind, force }) {
  const { detailed } = useExperience()
  const k = String(kind || '').toLowerCase().startsWith('automated') ? 'interpretation' : String(kind || '').toLowerCase()
  const l = LABELS[k]
  if (!l) return null
  if ((force || (detailed ? 'chip' : 'dot')) === 'dot') {
    return <span className="inline-flex h-2 w-2 shrink-0 rounded-full align-middle" title={`${l[0]}: ${l[1]}`} aria-label={l[0]} role="img" data-label={k} ><span className={`h-2 w-2 rounded-full ${l[2]}`} /></span>
  }
  return <span title={l[1]} data-label={k} className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-1.5 py-px text-[10px] font-medium ring-1 ${l[3]}`}>{l[0]}</span>
}
