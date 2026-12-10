import type { ChartFigureSpec } from '../../shared/figure-types'

const linePatterns = ['solid', '8px,4px', '2px,3px', '12px,4px,2px,4px', '16px,5px', '2px,7px', '12px,3px,2px,3px,2px,3px', '20px,3px,6px,3px', '4px,4px,12px,4px', '24px,4px,2px,4px,6px,4px']
const text = (value: string) => value.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!)
export function buildPlotlyTraces(spec: ChartFigureSpec) {
  return spec.series.map((series, i) => ({ type: 'scatter', mode: series.points.length > 200 ? 'lines' : 'lines+markers', name: text(series.name), x: series.points.map(p => p.x), y: series.points.map(p => p.y), line: { color: '#111111', width: 2, simplify: false, dash: linePatterns[i % linePatterns.length] }, marker: { color: '#111111', size: 6, symbol: ['circle', 'square', 'diamond', 'cross', 'triangle-up'][i % 5] } }))
}

/** Export the same measured points shown in the editor, with no fitted or generated series. */
export async function renderPlotlyFigure(spec: ChartFigureSpec): Promise<{ svg: string; png: string; width: number; height: number }> {
  const Plotly = (await import('plotly.js-basic-dist-min')).default
  const host = document.createElement('div')
  host.style.cssText = 'position:fixed;left:-10000px;top:0;width:1200px;height:800px;pointer-events:none'
  document.body.append(host)
  const traces = buildPlotlyTraces(spec)
  try {
    await Plotly.newPlot(host, traces, { width: 1200, height: 800, paper_bgcolor: 'white', plot_bgcolor: 'white', title: { text: text(spec.title), font: { size: 24 } }, font: { family: 'Microsoft YaHei, Arial, sans-serif', size: 18, color: '#111111' }, margin: { l: 105, r: 70, b: 100, t: 90 }, xaxis: { title: { text: text(spec.xLabel) }, showline: true, mirror: true, linecolor: '#111', gridcolor: '#e6e6e6', zeroline: false, automargin: true }, yaxis: { title: { text: text(spec.yLabel) }, showline: true, mirror: true, linecolor: '#111', gridcolor: '#e6e6e6', zeroline: false, automargin: true }, legend: { x: 1, xanchor: 'right', y: 1, bgcolor: 'white', bordercolor: '#111', borderwidth: 1 } }, { staticPlot: true, displayModeBar: false })
    const svgUrl = await Plotly.toImage(host, { format: 'svg', width: 1200, height: 800 })
    const png = await Plotly.toImage(host, { format: 'png', width: 1200, height: 800, scale: 2 })
    const comma = svgUrl.indexOf(',')
    const svg = svgUrl.slice(0, comma).includes(';base64') ? new TextDecoder().decode(Uint8Array.from(atob(svgUrl.slice(comma + 1)), c => c.charCodeAt(0))) : decodeURIComponent(svgUrl.slice(comma + 1))
    return { svg, png, width: 2400, height: 1600 }
  } finally { Plotly.purge(host); host.remove() }
}
