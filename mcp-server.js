// MCP Streamable HTTP 服务（运行在 Electron 主进程）
// 数据操作全部转发给渲染进程执行（内存数据是唯一数据源），本模块只做协议与鉴权。
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const { StreamableHTTPServerTransport } = require('@modelcontextprotocol/sdk/server/streamableHttp.js');
const { z } = require('zod');

const BASE_PORT = 47832;
const PORT_RANGE = 10;
const DISCOVERY_FILE = path.join(os.homedir(), '.note-mcp.json');

function textResult(data) {
  return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
}
function errorResult(e) {
  return { content: [{ type: 'text', text: '错误: ' + (e && e.message ? e.message : String(e)) }], isError: true };
}

// 工具清单：name → { description, schema(zod raw shape) }
// 实际执行在渲染进程（mcpExecute），这里只做声明与转发。
const TOOLS = [
  ['list_cycles', '列出所有周期计划及当前激活周期', {}],
  ['get_cycle_summary', '读取周期总工作计划文本与完成率统计', {
    cycleId: z.string().optional().describe('周期ID，缺省为当前激活周期'),
  }],
  ['list_tasks', '查询某周期/某天的任务列表', {
    cycleId: z.string().optional().describe('周期ID，缺省为当前激活周期'),
    date: z.string().optional().describe('日期 YYYY-MM-DD，缺省返回整个周期'),
    includeUnexpected: z.boolean().optional().describe('是否包含预期之外的工作，默认 false'),
  }],
  ['add_task', '向周期计划添加任务（默认加到今天）', {
    title: z.string().describe('任务标题（必填）'),
    date: z.string().optional().describe('目标日期 YYYY-MM-DD，缺省为今天'),
    priority: z.enum(['high', 'medium', 'low']).optional().describe('优先级，默认 medium'),
    description: z.string().optional().describe('详细说明'),
    cycleId: z.string().optional().describe('周期ID，缺省为当前激活周期'),
  }],
  ['add_unexpected_task', '添加"预期之外的工作"', {
    title: z.string().describe('工作内容（必填）'),
    date: z.string().optional().describe('日期 YYYY-MM-DD，缺省为今天'),
    description: z.string().optional().describe('为什么会出现这个额外工作'),
    cycleId: z.string().optional().describe('周期ID，缺省为当前激活周期'),
  }],
  ['complete_task', '把任务进度设为 100%（完成）', {
    taskId: z.string().describe('任务ID'),
  }],
  ['set_task_progress', '设置任务进度', {
    taskId: z.string().describe('任务ID'),
    progress: z.number().min(0).max(100).describe('进度 0-100'),
  }],
  ['delete_task', '删除任务', {
    taskId: z.string().describe('任务ID'),
  }],
  ['add_mistake', '新增挨骂记录（复盘用）', {
    description: z.string().describe('错误描述（必填）'),
    date: z.string().optional().describe('日期 YYYY-MM-DD，缺省为今天'),
    mood: z.string().optional().describe('心情 emoji，默认 😤'),
    category: z.enum(['沟通', '技术', '流程', '态度', '其他']).optional(),
    severity: z.enum(['轻微', '一般', '严重']).optional(),
    lesson: z.string().optional().describe('经验教训'),
    improvement: z.string().optional().describe('改进措施'),
  }],
  ['list_mistakes', '查询挨骂记录', {
    dateFrom: z.string().optional().describe('起始日期 YYYY-MM-DD'),
    dateTo: z.string().optional().describe('结束日期 YYYY-MM-DD'),
    category: z.string().optional().describe('类别筛选'),
  }],
  ['add_accident', '新增事故记录', {
    date: z.string().optional().describe('日期 YYYY-MM-DD，缺省为今天'),
    type: z.enum(['线上故障', '安全事件', '数据问题', '配置错误', '人为失误', '其他']).optional(),
    level: z.enum(['B', 'A', 'S', 'SS']).optional().describe('事故等级，默认 B'),
    cause: z.string().optional().describe('根本原因分析'),
    summary: z.string().optional().describe('事故影响、处理过程、经验教训'),
    followUp: z.string().optional().describe('后续跟进事项'),
    resolved: z.boolean().optional().describe('是否已解决，默认 false'),
  }],
  ['add_note', '新增随手记', {
    content: z.string().describe('内容（必填）'),
  }],
  ['get_stats', '获取统计面板数据（周期/今日完成率、事故数等）', {}],
];

function buildServer(callRenderer) {
  const server = new McpServer({ name: 'note-tool', version: '1.0.0' });
  for (const [name, description, schema] of TOOLS) {
    server.registerTool(name, { description, inputSchema: schema }, async (args) => {
      try {
        const data = await callRenderer(name, args || {});
        return textResult(data);
      } catch (e) {
        return errorResult(e);
      }
    });
  }
  return server;
}

async function listenOnFreePort(httpServer) {
  for (let port = BASE_PORT; port < BASE_PORT + PORT_RANGE; port++) {
    try {
      await new Promise((resolve, reject) => {
        const onError = (e) => { httpServer.removeListener('listening', onListening); reject(e); };
        const onListening = () => { httpServer.removeListener('error', onError); resolve(); };
        httpServer.once('error', onError);
        httpServer.once('listening', onListening);
        httpServer.listen(port, '127.0.0.1');
      });
      return port;
    } catch (e) {
      if (e.code !== 'EADDRINUSE' && e.code !== 'EACCES') throw e;
    }
  }
  throw new Error(`端口 ${BASE_PORT}-${BASE_PORT + PORT_RANGE - 1} 均被占用`);
}

async function startMcpServer({ callRenderer }) {
  const token = crypto.randomBytes(24).toString('hex');

  const httpServer = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (url.pathname !== '/mcp') {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'not found, MCP endpoint is /mcp' }));
        return;
      }
      if ((req.headers['authorization'] || '') !== 'Bearer ' + token) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'unauthorized: 缺少或错误的 Bearer token（见 ~/.note-mcp.json）' }));
        return;
      }
      if (req.method !== 'POST') {
        res.writeHead(405, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed（本服务为无状态模式，仅支持 POST）' }, id: null }));
        return;
      }
      // 无状态模式：每个请求独立的 server + transport
      const server = buildServer(callRenderer);
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      res.on('close', () => { transport.close().catch(() => {}); server.close().catch(() => {}); });
      await server.connect(transport);
      await transport.handleRequest(req, res);
    } catch (e) {
      console.error('MCP 请求处理失败:', e);
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: String(e && e.message || e) }));
      }
    }
  });

  const port = await listenOnFreePort(httpServer);

  const info = { port, token, pid: process.pid, endpoint: `http://127.0.0.1:${port}/mcp`, startedAt: new Date().toISOString() };
  fs.writeFileSync(DISCOVERY_FILE, JSON.stringify(info, null, 2), 'utf-8');
  console.log(`MCP 服务已启动: ${info.endpoint}（发现文件: ${DISCOVERY_FILE}）`);

  return {
    port, token,
    close() {
      try { fs.unlinkSync(DISCOVERY_FILE); } catch (e) {}
      try { httpServer.close(); } catch (e) {}
    },
  };
}

module.exports = { startMcpServer };
