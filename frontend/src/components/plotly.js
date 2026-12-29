// Plotly is large (~4.5 MB), so it's loaded only when a chart is first shown.
import { C, axis, chartLayout } from './chartTheme'

let plotlyPromise = null
export const loadPlotly = () => (plotlyPromise ??= import('plotly.js-dist-min').then((m) => m.default))
export const purgeChart = (node) => node && plotlyPromise && plotlyPromise.then((P) => P.purge(node))

// The shared theme (components/chartTheme.js); baseLayout is the older name of chartLayout
export { C, axis }
export const baseLayout = chartLayout
