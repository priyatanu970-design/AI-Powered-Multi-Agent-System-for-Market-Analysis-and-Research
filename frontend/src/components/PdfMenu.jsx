import { useEffect, useRef, useState } from 'react'
import { ChevronDown, FileDown } from 'lucide-react'
import { Research } from '../api'

// PDF download: the full detailed report (default) or the simple summary (summaries, key numbers, charts, sources list)
export default function PdfMenu({ taskId, onError }) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(null)
  const box = useRef(null)
  useEffect(() => {
    if (!open) return undefined
    const close = (e) => box.current && !box.current.contains(e.target) && setOpen(false)
    const esc = (e) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc) }
  }, [open])
  const get = async (variant) => {
    setOpen(false)
    setBusy(variant || 'full')
    try {
      await Research.download(taskId, 'pdf', variant)
    } catch (e) {
      onError?.(e.message)
    }
    setBusy(null)
  }
  return (
    <div ref={box} className="relative inline-flex">
      <button type="button" onClick={() => get()} disabled={!!busy} title="Downloads always contain the full detailed report"
        className="glass glass-dark inline-flex items-center gap-2 rounded-l-xl px-3 py-1.5 text-sm font-medium disabled:opacity-60">
        <FileDown size={14} /> {busy === 'full' ? 'Preparing…' : 'PDF'}
      </button>
      <button type="button" onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open} aria-label="More PDF options"
        className="glass glass-dark rounded-r-xl border-l border-white/10 px-2 py-1.5"><ChevronDown size={14} /></button>
      {open && (
        <div role="menu" className="panel absolute right-0 top-full z-30 mt-1.5 w-64 p-1.5">
          <button role="menuitem" type="button" onClick={() => get()} className="block w-full rounded-lg px-3 py-2 text-left text-sm text-beige-100 hover:bg-white/[0.06]">
            PDF (full detailed report)<span className="block text-xs text-beige-500">Cover page, every section, table, chart and citation</span>
          </button>
          <button role="menuitem" type="button" onClick={() => get('simple')} className="block w-full rounded-lg px-3 py-2 text-left text-sm text-beige-100 hover:bg-white/[0.06]">
            {busy === 'simple' ? 'Preparing…' : 'PDF (simple summary)'}<span className="block text-xs text-beige-500">Plain-language summaries, key numbers, charts and the sources list</span>
          </button>
          <p className="px-3 pb-1 pt-1.5 text-[11px] text-beige-500">Markdown and Excel always contain the full detailed report.</p>
        </div>
      )}
    </div>
  )
}
