declare module 'plotly.js-basic-dist-min' {
  interface PlotlyApi {
    newPlot(element: HTMLElement, data: unknown[], layout: Record<string, unknown>, config?: Record<string, unknown>): Promise<HTMLElement>
    toImage(element: HTMLElement, options: { format: 'svg' | 'png'; width: number; height: number; scale?: number }): Promise<string>
    purge(element: HTMLElement): void
  }
  const Plotly: PlotlyApi
  export default Plotly
}
