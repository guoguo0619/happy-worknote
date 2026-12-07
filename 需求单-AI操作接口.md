# 需求单：让 AI（Kimi Work / Kimi Code）可以操作 note 应用

> 目标：应用暴露一个本地 AI 接口，让 Kimi Code / Kimi Work 能通过工具调用直接读写应用数据（任务、周期计划、挨骂记录、事故记录、随手记），且与应用界面实时一致、无数据冲突。

## 一、方案选择

采用「应用内置本地服务」方案（此前讨论的 B 方案）。**不要**采用"外部进程直接读写 noteDB.json"的方案——当前架构是渲染进程持有全量内存数据 + 300ms 防抖全量覆盖写盘，外部改文件会被应用下次保存整体覆盖，必然丢数据。

## 二、具体需求（交给 Kimi Code 实现）

### 1. 应用内置本地服务

- 应用启动时在 `127.0.0.1` 开启一个本地 HTTP 服务（推荐 MCP Streamable HTTP，路径如 `/mcp`；若 SDK 接入成本高，退而求其次用 REST JSON API 也可，接口契约一致即可）。
- 依赖：`@modelcontextprotocol/sdk`（MCP 方式）。
- 服务监听仅绑定 localhost，不对外网开放。

### 2. 数据读写必须走内存数据层（唯一数据源）

- 所有接口操作的是渲染进程当前持有的内存数据，**禁止直接读写 noteDB.json**。
- 写操作（add/complete/delete 等）执行后，通过 IPC 把变更推给渲染进程，并触发 `renderTab()` + `updateStatsBar()`，保证界面上能立刻看到 AI 加的任务。
- 数据落库仍走现有的防抖保存管道，不新增第二条写盘路径。
- （可选的彻底做法：把数据层下沉到 main 进程，renderer 只做展示。第一版不强制，用 IPC 推送即可，后续版本再重构。）

### 3. 端口与鉴权

- 端口不要写死：启动时从 `47832` 起探测空闲端口，把实际端口和 token 写入 `~/.note-mcp.json`（JSON，含 `port`、`token`、`pid`），方便 AI 端自动发现。
- 生成随机 token，所有请求校验（HTTP header：`Authorization: Bearer <token>`），防止本机其他程序随意调用。
- 应用退出时清理 `~/.note-mcp.json` 或标记失效。

### 4. 工具清单（覆盖全部五个模块，不只任务）

| 工具名 | 说明 | 关键参数 |
|---|---|---|
| `list_cycles` | 列出所有周期及当前激活周期 | — |
| `get_cycle_summary` | 读周期总工作计划文本 + 完成率统计 | cycleId |
| `list_tasks` | 查某天 / 整个周期的任务 | cycleId、date、includeUnexpected |
| `add_task` | 向某天添加任务（默认走周期计划，isUnexpected=false） | title、date、priority、description |
| `add_unexpected_task` | 添加预期之外的工作 | title、date、description |
| `complete_task` | 把任务进度设为 100 | taskId |
| `set_task_progress` | 设置任意进度 | taskId、progress |
| `delete_task` | 删除任务 | taskId |
| `add_mistake` | 新增挨骂记录 | content、mood、category、severity、date |
| `list_mistakes` | 查挨骂记录 | date 范围、category |
| `add_accident` | 新增事故记录 | title、description、date |
| `add_note` | 新增随手记 | content |
| `get_stats` | 返回统计面板数据（周期完成率、事故数等） | — |

参数与返回值尽量对齐现有数据结构（`cycle.tasks[]` 的字段：`id/title/description/targetDate/priority/progress/isUnexpected`）。

### 5. 验收标准

1. 应用启动后，外部通过 HTTP 调用 `add_task` 成功，且**应用界面上立即出现该任务**（无需手动刷新）。
2. AI 通过接口新增/修改的数据，重启应用后仍在（落库正常）。
3. 应用运行期间，AI 改动与应用内手动操作交替进行，双方都不丢数据。
4. 带错误 token 的请求被拒绝。
5. 应用未启动时，AI 端能得到明确错误信息（而不是超时无响应）。

## 三、Kimi Work 侧的接入（本需求落地后由 Kimi Work 完成，不属于本次 Kimi Code 改动）

- 用 plugin-builder 把上述接口包装成一个 Kimi 插件（读取 `~/.note-mcp.json` 获得端口和 token），之后即可在对话中直接说"帮我把明天上午加一条 review 数据表的任务"。
- Kimi Code 侧则通过 `~/.kimi-code/mcp.json` 指向同一接口（若实现为 REST，则改用 curl/HTTP 调用）。

## 四、不做的事（避免范围蔓延）

- 不做云同步、不做多设备。
- 不改现有 UI（iOS 主题另立需求单）。
- 不重构数据层到 main 进程（第一版）。

---

## 五、一期实测结果与二期补充（2026-12-04 Kimi Work 实测）

一期已上线（`~/.note-mcp.json`，端口 47832），实测通过：13 个工具全部可用，读（list_cycles / get_stats / list_tasks）、写（add_task）、删（delete_task）、中文 UTF-8 读写均正常。

### 实测发现的缺口（二期补充工具）

| 工具名 | 说明 | 优先级 |
|---|---|---|
| `list_notes` | 查询随手记（现在只能 add 不能读，AI 无法回顾） | 高 |
| `list_accidents` | 查询事故记录（同理只能写不能读） | 高 |
| `update_task` | 修改任务标题/描述/日期/优先级（现在只能删了重建，任务 id 会变） | 中 |
| `set_active_cycle` | 切换当前激活周期 | 中 |
| `delete_note` / `delete_mistake` / `delete_accident` | 对应模块的删除能力 | 低 |

### 注意事项

- 调用方必须声明 `Content-Type: application/json; charset=utf-8`，否则中文有乱码风险（服务端可考虑在缺少 charset 时默认按 UTF-8 解析，更宽容）。
- 建议服务端在写操作返回中附带当前数据版本号或时间戳，方便调用方做乐观校验。
