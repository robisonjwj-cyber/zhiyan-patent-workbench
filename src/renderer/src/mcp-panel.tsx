import { useEffect, useState } from 'react'
import { Copy, Radio } from 'lucide-react'
import type { McpStatus } from '../../shared/types'
import { Modal } from './components'
export function McpPanel({ onClose }: { onClose: () => void }) {
  const [status, setStatus] = useState<McpStatus | null>(null)
  const [pending, setPending] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  useEffect(() => { window.desktop.getMcpStatus().then(setStatus).catch(e => setError(String(e.message || e))) }, [])
  async function toggle(enabled: boolean) { setPending(true); setError(''); setMessage(''); try { setStatus(await window.desktop.setMcpEnabled(enabled)) } catch (e: any) { setError(e.message || String(e)) } finally { setPending(false) } }
  const config = status?.clientConfig || (status?.endpoint ? JSON.stringify({ mcpServers: { zhiyan: { url: status.endpoint, headers: { Authorization: `Bearer ${status.token || ''}` } } } }, null, 2) : '')
  return <Modal title="本机 MCP 接入" subtitle="让本机智能体读取项目、导入材料并运行同一套专利任务。" onClose={onClose}><div className="settings-info"><Radio size={19} /><p>服务仅绑定 127.0.0.1，使用独立随机连接凭证。配置包含本机访问凭证，请只交给可信客户端。供应商 API Key 不会出现在接入配置中。</p></div><label className="inline-checkbox mcp-toggle"><input type="checkbox" aria-label="启用本机MCP" disabled={!status || pending} checked={status?.enabled || false} onChange={e => toggle(e.target.checked)} />启用本机 MCP 服务<span className={`tag ${status?.enabled ? 'green' : ''}`}>{pending ? '正在切换…' : status?.enabled ? '已启用' : '已关闭'}</span></label>{status?.enabled && <><p className="muted">Streamable HTTP Endpoint</p><code className="mcp-endpoint">{status.endpoint}</code><label className="auto-field">客户端配置<textarea readOnly aria-label="MCP客户端配置" rows={9} value={config} /></label><button className="button secondary" disabled={!config} onClick={async () => { try { await navigator.clipboard.writeText(config); setMessage('配置已复制') } catch { setError('无法写入剪贴板，请手动复制配置。') } }}><Copy size={15} />复制接入配置</button></>}{error && <p className="form-error" role="alert">{error}</p>}{message && <p className="connection-result" role="status">{message}</p>}</Modal>
}
