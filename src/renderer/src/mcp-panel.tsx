import { useEffect, useRef, useState } from 'react'
import { Copy, Radio, TextSelect } from 'lucide-react'
import type { McpClient, McpStatus } from '../../shared/types'
import { buildMcpClientConfig, mcpClientGuides } from '../../core/mcp-config'
import { Modal } from './components'

export function McpPanel({ onClose }: { onClose: () => void }) {
  const [status, setStatus] = useState<McpStatus | null>(null)
  const [client, setClient] = useState<McpClient>('codex')
  const [pending, setPending] = useState(false); const [copying, setCopying] = useState(false)
  const [message, setMessage] = useState(''); const [error, setError] = useState('')
  const text = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { window.desktop.getMcpStatus().then(setStatus).catch(e => setError(String(e.message || e))) }, [])
  async function toggle(enabled: boolean) {
    setPending(true); setError(''); setMessage('')
    try { setStatus(await window.desktop.setMcpEnabled(enabled)) } catch (e: any) { setError(e.message || String(e)) } finally { setPending(false) }
  }
  let config = ''; let formatError = ''
  try { if (status?.enabled) config = buildMcpClientConfig(status, client) } catch (e: any) { formatError = e.message }
  const guide = mcpClientGuides[client]
  async function copy() {
    setCopying(true); setError(''); setMessage('')
    try { await window.desktop.copyMcpConfig(client); setMessage(guide.name + '配置已复制') }
    catch (e: any) { setError('复制失败：' + (e.message || String(e)) + '。可点击“选择全部”后按Ctrl+C。') }
    finally { setCopying(false) }
  }
  return <Modal title="本机 MCP 接入" subtitle="选择Agent后复制对应配置；同一台电脑上的客户端可调用此程序。" onClose={onClose}>
    <div className="settings-info"><Radio size={19} /><p>软件需保持运行。连接使用本机MCP凭证，供应商API Key不会写入接入配置。配置只在本机使用；云端Agent不能直接访问这里的127.0.0.1。</p></div>
    <label className="inline-checkbox mcp-toggle"><input type="checkbox" aria-label="启用本机MCP" disabled={!status || pending || copying} checked={status?.enabled || false} onChange={e => toggle(e.target.checked)} />启用本机MCP服务<span className={`tag ${status?.enabled ? 'green' : ''}`}>{pending ? '正在切换…' : status?.enabled ? '已启用' : '已关闭'}</span></label>
    <label className="auto-field">Agent客户端<select aria-label="MCP客户端类型" value={client} disabled={pending || copying} onChange={e => { setClient(e.target.value as McpClient); setError(''); setMessage('') }}><option value="codex">Codex（TOML）</option><option value="workbuddy">WorkBuddy（JSON）</option></select></label>
    {status?.enabled && <>
      <p className="muted">Streamable HTTP Endpoint</p><code className="mcp-endpoint">{status.endpoint}</code>
      <label className="auto-field">客户端配置 · {guide.format}<textarea ref={text} readOnly aria-label="MCP客户端配置" rows={9} value={config} /></label>
      <div className="button-row"><button className="button secondary" disabled={!config || pending || copying} onClick={copy}><Copy size={15} />{copying ? '正在复制…' : '复制接入配置'}</button><button className="button secondary" disabled={!config} onClick={() => { text.current?.focus(); text.current?.select(); setError(''); setMessage('已选择全部配置，可按Ctrl+C复制') }}><TextSelect size={15} />选择全部</button></div>
    </>}
    {(error || formatError) && <p className="form-error" role="alert">{error || formatError}</p>}{message && <p className="connection-result" role="status">{message}</p>}
    <details className="auto-details" open><summary>{guide.name}接入步骤</summary><p className="muted">用户级配置参考位置：<code>{guide.path}</code></p><ol className="mcp-guide">{guide.steps.map(step => <li key={step}>{step}</li>)}</ol><p className="muted">测试指令：请调用patent-workbench-local的list_projects，列出我的专利项目。</p><button className="text-button" onClick={() => window.desktop.openExternal(guide.docs).catch(e => setError(e.message))}>查看官方接入文档</button></details>
  </Modal>
}
