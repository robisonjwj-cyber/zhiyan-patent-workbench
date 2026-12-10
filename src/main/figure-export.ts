import { BrowserWindow } from 'electron'
import type { Figure } from '../shared/types'

export async function figurePdf(figure: Figure): Promise<Buffer> {
  // Image context plus disabled JS prevents imported SVG from executing code.
  const image = figure.svg ? 'data:image/svg+xml;base64,' + Buffer.from(figure.svg).toString('base64') : figure.png
  if (!/^data:image\/(?:svg\+xml|png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(image)) throw new Error('附图图片格式无效')
  const preview = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false } })
  preview.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  preview.webContents.on('will-navigate', event => event.preventDefault())
  try {
    const html = `<html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><style>@page{size:A4;margin:18mm}body{margin:0}img{display:block;width:174mm;height:253mm;object-fit:contain;object-position:center}</style></head><body><img src="${image}"></body></html>`
    await preview.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html))
    return await preview.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true, displayHeaderFooter: false })
  } finally { if (!preview.isDestroyed()) preview.destroy() }
}
