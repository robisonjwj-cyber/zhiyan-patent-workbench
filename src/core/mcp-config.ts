import type { McpClient, McpStatus } from '../shared/types'

export function buildMcpClientConfig(status: McpStatus, client: McpClient): string {
  if (!status.enabled || !status.endpoint) throw new Error('请先启用本机MCP服务')
  if (!status.token?.trim()) throw new Error('本机MCP凭证不可用，请重新开启服务')
  const endpoint = new URL(status.endpoint)
  if (endpoint.protocol !== 'http:' || endpoint.hostname !== '127.0.0.1' || endpoint.username || endpoint.password) throw new Error('只能生成本机MCP配置')
  const authorization = 'Bearer ' + status.token
  if (client === 'codex') return `[mcp_servers.patent-workbench-local]\nurl = ${JSON.stringify(status.endpoint)}\nhttp_headers = { Authorization = ${JSON.stringify(authorization)} }\n`
  if (client === 'workbuddy') return JSON.stringify({ mcpServers: { 'patent-workbench-local': { type: 'streamableHttp', url: status.endpoint, headers: { Authorization: authorization } } } }, null, 2)
  throw new Error('不支持的MCP客户端')
}

export const mcpClientGuides = {
  codex: { name: 'Codex', path: '%USERPROFILE%\\.codex\\config.toml', format: 'TOML', docs: 'https://learn.chatgpt.com/docs/extend/mcp?surface=cli', steps: ['保持专利软件运行并启用本机MCP。', '打开Codex设置中的MCP服务器配置，或编辑下方用户级config.toml。', '把本段TOML合并到已有文件；保留其他服务器，不要粘贴JSON。', '重新加载MCP或重启Codex，另开对话并发送下方测试指令。'] },
  workbuddy: { name: 'WorkBuddy', path: '%USERPROFILE%\\.workbuddy\\mcp.json', format: 'JSON', docs: 'https://www.codebuddy.cn/docs/workbuddy/From-Beginner-to-Expert-Guide/Function-Description/MCP-Guide', steps: ['保持专利软件运行并启用本机MCP。', '打开WorkBuddy的MCP服务器/配置MCP入口，或编辑下方用户级mcp.json。', '将JSON中的patent-workbench-local条目合并进已有mcpServers，保留其他条目。', '保存后在MCP/连接器列表启用并按需信任此服务，连接成功后发送下方测试指令。'] }
} as const
