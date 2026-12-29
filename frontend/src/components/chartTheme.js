// The one chart style of the app: dark transparent background, beige text, a subtle grid, lime as the main series,
// unified hover tooltips with a crosshair, a PNG download button and no motion when the user prefers reduced motion.
// Every Plotly chart builds its layout with chartLayout() / axis() and its config with chartConfig().

export const FONT = 'Inter, ui-sans-serif, system-ui, sans-serif'

export const C = {
  bg: 'rgba(0,0,0,0)', // transparent: charts sit on the glass cards
  exportBg: '#0b0b0b', // the solid background a downloaded PNG gets
  grid: 'rgba(255,255,255,0.07)',
  axis: '#85857f',
  text: '#e0e0dc',
  muted: '#9a9a95',
  lime: '#d7f25a', // the main series
  limeSoft: 'rgba(215,242,90,0.16)',
  up: '#34d399',
  down: '#f43f5e',
  warn: '#fcd34d',
  na: '#5a5a56',
  volume: '#3d3d3d',
  close: '#f2f2f0',
  sma20: '#ECFA9E',
  sma50: '#D7F25A',
  sma200: '#8FA63A',
  ema12: '#c4c4bf',
  ema26: '#6f6f6b',
  rsi: '#E4F77E',
  macd: '#D7F25A',
  signal: '#e0e0dc',
  histUp: 'rgba(52, 211, 153, 0.6)',
  histDown: 'rgba(244, 63, 94, 0.6)',
  vol: '#ECFA9E',
  stock: '#d7f25a', // "this stock" in the risk charts
  neutral: '#8a8a85',
  slate: '#7c93a1', // negative end of the correlation scale (not a good/bad colour)
}

// Several companies on one chart: fixed order, never cycled past the last colour
export const SERIES = ['#D7F25A', '#F2F2F0', '#7C93A1', '#C9A27E', '#8FA63A', '#9a9a95']

export const reducedMotion = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

export function chartLayout(extra = {}) {
  return {
    paper_bgcolor: C.bg,
    plot_bgcolor: C.bg,
    font: { family: FONT, color: C.text, size: 11 },
    margin: { l: 56, r: 16, t: 16, b: 32 },
    hovermode: 'x unified',
    hoverlabel: { bgcolor: '#141414', bordercolor: '#3d3d3d', font: { family: FONT, color: C.text, size: 11 } },
    legend: { orientation: 'h', y: -0.18, x: 0, yanchor: 'top', font: { size: 11, color: C.text }, bgcolor: 'rgba(0,0,0,0)' },
    dragmode: false,
    transition: reducedMotion() ? { duration: 0 } : { duration: 250, easing: 'cubic-in-out' },
    ...extra,
  }
}

export const axis = (extra = {}) => ({
  gridcolor: C.grid,
  zerolinecolor: 'rgba(255,255,255,0.12)',
  linecolor: 'rgba(255,255,255,0.1)',
  tickfont: { color: C.axis, size: 10 },
  title: { font: { color: C.axis, size: 11 } },
  showspikes: true, // crosshair line on hover
  spikemode: 'across',
  spikesnap: 'cursor',
  spikethickness: 1,
  spikedash: 'dot',
  spikecolor: 'rgba(242,242,240,0.35)',
  automargin: true,
  ...extra,
})

// A modebar with one button: download the chart as a PNG on a solid dark background (a transparent PNG would be unreadable)
export function chartConfig(Plotly, filename = 'stockit-chart') {
  const name = String(filename).replace(/[^\w.-]+/g, '_').slice(0, 80) || 'stockit-chart'
  return {
    responsive: true,
    displaylogo: false,
    displayModeBar: 'hover',
    scrollZoom: false,
    modeBarButtons: [[{
      name: 'Download PNG',
      title: 'Download this chart as a PNG',
      icon: Plotly.Icons.camera,
      click: (gd) => {
        const layout = { ...gd.layout, paper_bgcolor: C.exportBg, plot_bgcolor: C.exportBg }
        Plotly.toImage({ data: gd.data, layout }, { format: 'png', width: gd.offsetWidth || 900, height: gd.offsetHeight || 400, scale: 2 }).then((url) => {
          const a = Object.assign(document.createElement('a'), { href: url, download: `${name}.png` })
          document.body.appendChild(a)
          a.click()
          a.remove()
        })
      },
    }]],
  }
}
