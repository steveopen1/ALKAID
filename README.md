<div align="center">

# ALKAID

**AI 自主渗透测试平台**

以目标与事实驱动的 planner–worker 双图引擎为核心，叠加场景编排、意图审核、
自定义执行者、漏洞交付流水线与完整运维面。

当前版本 **0.4.0** · Git Tag **v0.4.0**

> **设计重点**：探索调度仲裁（治理「单点突破后资产漏测 + 反复组合烧 token」）、
> 策略视图三视图、漏洞上报规范化（受控词表 / 标题规范 / 去重修复）、任务级定时开关、
> **漏洞报告作业化**（持久化队列 / 租约 / 有界重试 / 待补证）与**复测闭环**。
> 详见 [4.2.1 探索调度](#421-探索调度解决单点突破后其他资产漏测) 与 [4.2.5 报告作业与复测闭环](#425-报告作业与复测闭环)。

[![Release](https://img.shields.io/github/v/release/steveopen1/ALKAID?display_name=tag&sort=semver)](https://github.com/steveopen1/ALKAID/releases)
[![Sandbox-PTS](https://img.shields.io/badge/companion-Sandbox--PTS-1f6feb)](https://github.com/steveopen1/Sandbox-PTS)
[![License](https://img.shields.io/badge/license-AGPL--3.0-blue)](LICENSE)
[![Go](https://img.shields.io/badge/Go-1.26.10%2B-00ADD8?logo=go)](go.mod)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-336791?logo=postgresql)](docker-compose.yml)
[![Next.js](https://img.shields.io/badge/Next.js-16-black?logo=nextdotjs)](web/package.json)

</div>

> [!WARNING]
> **仅限合法授权、自有系统与隔离靶场。**
> 意图审核、拦截规则、ask 确认卡与人工审批都只是**辅助控制**，不能替代授权边界、目标隔离、数据保护义务与操作者判断。
> 使用本项目即表示你确认已获得对目标的书面授权，并对全部操作负责。

---

## 最近更新（v0.4.0）

> 为保护测试数据，公开仓库**不包含任何界面截图**；本地运行时界面会展示你自己任务的数据。

| 变更 | 说明 |
| --- | --- |
| **Sandbox-PTS 配套平台** | 新增独立项目 [steveopen1/Sandbox-PTS](https://github.com/steveopen1/Sandbox-PTS)：隔离桌面沙箱、Cua ComputerAgent、实时观看、录屏、证据回传、对话调试台与多模型切换 |
| **漏洞桌面复现** | 漏洞详情新增「桌面复现」面板；reproducer Agent 可发起桌面复现、实时查看/停止、查看步骤与录屏回放；支持受控截图回写原生证据 |
| **同源沙箱控制台** | 导航新增「沙箱平台」，`/sandbox-pts/` 经 ALKAID 登录态同源反代；实时桌面支持控制令牌、悬停接管键盘、分享观看令牌；旧路由兼容重定向 |
| **复现证据体验** | 录屏默认 1.5×，可选 1/1.5/2/2.5/3×；“桌面复现”与原生漏洞证据、报告链路打通 |
| **提示词迁移加固** | reproducer 只讲通用方法；修复 reporter/tool_keeper 的旧拼接残渣；新增幂等迁移避免覆盖用户定制 |

> v0.3.9 的能力（探索调度、策略视图、任务并发、报告作业与复测闭环）继续保留，
> 详细历史见 [CHANGELOG.md](CHANGELOG.md)。

## 目录

- [1. 这是什么](#1-这是什么)
- [2. 快速开始](#2-快速开始)
- [3. 能力总览](#3-能力总览)
- [4. 设计要点](#4-设计要点)
  - [4.2.1 探索调度](#421-探索调度解决单点突破后其他资产漏测)
  - [4.2.2 策略视图](#422-策略视图三视图看清调度)
  - [4.2.3 漏洞上报规范化](#423-漏洞上报规范化)
  - [4.2.4 任务执行控制](#424-任务执行控制)
  - [4.2.5 报告作业与复测闭环](#425-报告作业与复测闭环)
- [5. 架构](#5-架构)
- [6. 核心流程](#6-核心流程)
- [7. 功能地图](#7-功能地图)
- [8. 部署与运维](#8-部署与运维)
- [9. 安全模型](#9-安全模型)
- [10. 项目结构](#10-项目结构)
- [11. 能力边界与已知限制](#11-能力边界与已知限制)
- [12. 文档](#12-文档)
- [13. 致谢与许可](#13-致谢与许可)

---

## 1. 这是什么

`ALKAID` 是一个**可自托管的 AI 自主渗透测试平台**：给一个目标，platform 自己拆目标、规划意图、
调用工具执行、记录事实、确认漏洞、沉淀证据，最后产出可交付的报告。它不是"一个聊天框套几个扫描器"，
而是一台带**全局资产图 + 任务探索图**双图状态机、可中断可审批可复盘的自主执行引擎。

`ALKAID` 从 0.1.x 迭代到 0.4.0，围绕「可自托管、可审批、可编排、可交付」持续演进：
以双图引擎为底座，补齐场景编排、意图审核、自定义执行者、证据驱动交付、报告作业化与复测闭环，
形成一条从目标输入到交付物产出的完整链路。

### 配套平台：Sandbox-PTS

[Sandbox-PTS](https://github.com/steveopen1/Sandbox-PTS) 是 ALKAID 的**隔离桌面复现平台**：
接收漏洞复现任务，在 Docker 桌面沙箱内用 Cua ComputerAgent 执行，通过 noVNC 实时观看、
保留截图与 MP4 录屏，并将结论与证据回传 ALKAID。它自带管理台（模板/镜像、工具库、会话、
运行、审计、对话调试与按会话模型切换），与 ALKAID 独立部署、独立升级。

- **ALKAID 侧**：本版本已内置「沙箱平台」入口 `/sandbox-pts/` 同源反代、漏洞详情「桌面复现」面板、
  reproducer Agent、受控证据回写与观看令牌。
- **Sandbox-PTS 侧**：按该仓库 README 启动网关/沙箱服务并挂载同一份 ALKAID `jwt.key`；
  在 ALKAID 的 settings 配置 `repro.gateway_url`、`repro.api_key`、`repro.admin_key`、
  `repro.callback_secret`（可选 `repro.write_evidence`）后即可联调。
- **版本配套**：ALKAID **v0.4.0+** 与 Sandbox-PTS **v0.1.0+** 配套。

#### 价值证明：漏洞页内的桌面复现证据链

桌面复现组件的价值不是“多一个沙箱”，而是把漏洞结论变成**客户或审核人可以直接核验的桌面证据**：

1. 在漏洞详情点击「桌面复现」，reproducer Agent 自动创建复现任务；
2. Sandbox-PTS 启动隔离 Kali 桌面，CUA ComputerAgent 的真实鼠标/键盘/终端动作被记录；
3. 执行结束后，ALKAID 漏洞页直接提供**录屏回放、已复现结论、耗时/体积、倍速、复现摘要与步骤截图画廊**，无需切到另一套系统找证据；
4. 关键截图可受控回写为漏洞原生证据，随报告一起交付，复测与审计可追溯。

<p align="center">
  <a href="docs/images/demo-repro-evidence.png"><img src="docs/images/demo-repro-evidence.png" alt="ALKAID 漏洞详情页：桌面复现面板提供录屏回放、已复现结论、倍速控制与复现截图" width="100%"></a>
</p>

同一次演示会话第9步回传的真实 Kali 桌面截图——不是简单文字日志，而是终端命令与 `SANDBOX-PTS DEMO READY` 回显同时可见的证据：

<p align="center">
  <a href="docs/images/demo-repro-step.png"><img src="docs/images/demo-repro-step.png" alt="真实临时 Kali 会话第9步回传截图：终端显示 SANDBOX-PTS DEMO READY" width="74%"></a>
</p>

> **演示数据说明**：漏洞名称、`demo.internal`、报告与数值均为 ALKAID `NEXT_PUBLIC_MOCK=1` 合成 finding，在隔离演示前端渲染，不连接生产 ALKAID、不含真实目标/客户数据。演示录屏由同一次真实 CUA 临时 Kali 会话的步骤截图合成，仅用于 README；正式部署使用沙箱内 ffmpeg 的真实录屏。临时会话已清理。

### 界面速览（暗色 Abyss 预设）

> **演示数据声明**：以下图片由仓库内置 `NEXT_PUBLIC_MOCK=1` 合成数据集渲染（虚构的 Acme 演示环境），
> 所有任务、域名、IP、漏洞、账号与统计数字均为虚构，不包含真实客户、目标、凭据或运行记录。

**总览：任务、发现、流量、Token 与容器资源**

<p align="center">
  <a href="docs/images/demo-dashboard.png"><img src="docs/images/demo-dashboard.png" alt="ALKAID 暗色总览（合成演示数据）" width="100%"></a>
</p>

**任务管理 / 漏洞发现与交付**

<p align="center">
  <a href="docs/images/demo-tasks.png"><img src="docs/images/demo-tasks.png" alt="ALKAID 任务管理（合成演示数据）" width="49%"></a>
  <a href="docs/images/demo-findings.png"><img src="docs/images/demo-findings.png" alt="ALKAID 漏洞发现（合成演示数据）" width="49%"></a>
</p>

**对话工作台 / Sandbox-PTS 配套桌面复现平台**

<p align="center">
  <a href="docs/images/demo-chat.png"><img src="docs/images/demo-chat.png" alt="ALKAID 对话工作台（合成演示数据）" width="49%"></a>
  <a href="docs/images/demo-sandbox-pts.png"><img src="docs/images/demo-sandbox-pts.png" alt="Sandbox-PTS 配套控制台（合成演示数据）" width="49%"></a>
</p>

> 右下图是配套 [Sandbox-PTS](https://github.com/steveopen1/Sandbox-PTS) 的合成演示截图。

---

## 2. 快速开始

### 2.1 方式一：Release 部署包（Linux amd64，含 PostgreSQL 初始化）

```bash
mkdir artex && cd artex
wget https://github.com/steveopen1/ALKAID/releases/download/v0.4.0/artex-0.4.0-linux-amd64.deploy.tar.gz
tar xzf artex-0.4.0-linux-amd64.deploy.tar.gz
sudo bash install.sh --server artex-0.4.0-linux-amd64.deploy.tar.gz
```

`install.sh --server` 会：安装 PostgreSQL 与运行依赖 → 幂等创建 `artex` 库/账号（密码随机生成，
只写入 `/opt/artex/config.json`）→ 升级前自动 `pg_dump` 备份 → 解包到 `/opt/artex` →
保留已有 `data/`、`config.json`、`skills/`。

> **注意**：该脚本**不注册 systemd 服务、不设置开机自启**。启动/停止由你自行负责
> （`/opt/artex/start.sh` 自带守护循环，或用你自己的 systemd unit / supervisor）。
> 仅支持 apt 系发行版；其他发行版请按[部署手册](docs/部署手册.md)分步安装。

### 2.2 方式二：Docker Compose（从当前源码构建）

```bash
git clone https://github.com/steveopen1/ALKAID.git
cd ALKAID
chmod +x deploy.sh && ./deploy.sh
# 已构建过、只需重启：./deploy.sh --no-build
```

首次运行自动生成权限 `0600` 的 `.env`（含随机 PostgreSQL 密码），已有 `.env` 不会被覆盖。
Compose 使用 `Dockerfile.source` 从本仓库源码构建，**不会**误拉外部镜像。
`data/` 绑定挂载（含 `jwt.key`），`skills/` 绑定挂载，容器重建不丢登录态与业务数据。

### 2.3 方式三：源码构建

```bash
git clone https://github.com/steveopen1/ALKAID.git
cd ALKAID
chmod +x build.sh
./build.sh                      # 需要 Go 1.26.10+、Node.js 20.9+（CI 使用 22）、npm
export ARTEX_PG_DSN='postgres://artex:密码@127.0.0.1:5432/artex?sslmode=disable'
./dist/artex-linux-amd64/artex   # → http://localhost:8787
```

单目标构建：`./build.sh --target linux/arm64`；全平台打包：`./build.sh --release`
（linux/darwin 的 amd64/arm64 + windows/amd64）。

### 2.4 方式四：预编译二进制

Releases 提供 5 个平台的 zip，以及 linux-amd64 一键部署包：

| 产物 | 平台 | 说明 |
| --- | --- | --- |
| `artex-0.4.0-linux-amd64.deploy.tar.gz` | linux/amd64 | 服务器一键部署包（含 `install.sh`、`start.sh`、`skills/`、`config.example.json`） |
| `artex-0.4.0-linux-amd64.zip` | linux/amd64 | 免安装压缩包（`artex` + `start.sh` + `skills/` + `config.example.json`） |
| `artex-0.4.0-linux-arm64.zip` | linux/arm64 | 免安装（ARM64 服务器 / ARM64 Kali） |
| `artex-0.4.0-darwin-amd64.zip` | macOS Intel | 免安装 |
| `artex-0.4.0-darwin-arm64.zip` | macOS Apple Silicon | 免安装 |
| `artex-0.4.0-windows-amd64.zip` | Windows x64 | 含 `start.bat` |
| `SHA256SUMS` | — | 覆盖全部 zip 与 linux-amd64 部署包 |

Linux / macOS 解压后：

```bash
cp config.example.json config.json   # 填 database 连接
./start.sh                           # → http://localhost:8787
```

Windows 解压后运行 `start.bat`。跨平台产物与 CI 同源；**仅 linux/amd64 在干净 PostgreSQL 上做过
启动冒烟**，其余平台为交叉编译产物，未实机验证。需要自定义构建时用 `./build.sh --release`。

### 2.5 首次使用

1. 浏览器访问 `http://<服务器IP>:8787/setup`，设置管理员密码（用户名固定 `ALKAID`）。
2. **系统 → LLM** 配置模型。支持 Anthropic、OpenAI Chat Completions、OpenAI Responses，
   以及任意兼容 OpenAI 的私有网关；审批裁判可单独绑定 Jev / System One 协议。
3. **任务 → 新建任务**：选择任务分类与 planner 模板，填写目标与授权范围后开跑。
4. 需要抓包取证时，把浏览器/工具代理指向 `http://<服务器IP>:8788`（默认仅监听 `127.0.0.1`，
   Docker 部署在宿主机映射为 `127.0.0.1:8788`）。

### 2.6 运行时依赖

| 依赖 | 必需性 | 用途 | 缺失时的行为 |
| --- | --- | --- | --- |
| PostgreSQL 16 | **必需** | 业务数据、探索图、持久队列、审计 | 无法启动 |
| pgvector 扩展 | 可选 | 知识库语义检索 | 自动降级为关键词检索，不阻塞启动（`knowledge.vector_available=false`） |
| MCP 服务 | 可选 | webshell 管理、浏览器取证、资产测绘同步 | 对应场景能力不可用，其余功能正常 |

启用 pgvector（需数据库超级用户执行一次）：

```sql
CREATE EXTENSION IF NOT EXISTS vector;
```

---

### 2.7 配套部署 Sandbox-PTS（桌面复现）

桌面复现由独立配套仓库 [steveopen1/Sandbox-PTS](https://github.com/steveopen1/Sandbox-PTS) 提供，
不随 ALKAID 主进程打包。需要漏洞详情中的隔离桌面执行、实时观看与录屏时：

1. 按 [Sandbox-PTS README](https://github.com/steveopen1/Sandbox-PTS#快速开始) 构建沙箱镜像并启动服务。
2. 将 ALKAID 实例的 `jwt.key` 提供给 Sandbox-PTS（`secrets/alkaid_jwt.key`），
   两边共享后即可在 ALKAID 内免二次登录打开 `/sandbox-pts/`。
3. 在 ALKAID settings 配置复现网关：

| 设置键 | 说明 |
| --- | --- |
| `repro.gateway_url` | Sandbox-PTS 网关地址（代码默认 `http://127.0.0.1:18080`） |
| `repro.api_key` | Sandbox-PTS `GATEWAY_API_KEY` |
| `repro.admin_key` | 建议填 Sandbox-PTS `ADMIN_API_KEY`；不填则回退 `repro.api_key` |
| `repro.callback_secret` | Sandbox-PTS `CALLBACK_SECRET` |
| `repro.write_evidence` | `1`/`true` 时复现截图回写为漏洞原生证据（默认关闭） |

启动后侧栏出现「沙箱平台」，漏洞详情右栏出现「桌面复现」。未配置网关 Key 时该面板保持不可用，
不影响 ALKAID 其它能力。

---

## 3. 能力总览

> 下表只列**代码中真实存在且已接线**的能力，并标注依赖类型。
> 标注 `可选` 的项需要额外安装 MCP / 扩展 / Python 包；标注 `外部` 的项需要你有对应外部系统。

### 3.1 能力矩阵

| 能力域 | 关键能力 | 落地位置 | 来源 |
| --- | --- | --- | --- |
| **自主引擎** | 全局资产图 + 任务探索图双图；goal / intent / fact / finding / hint 血缘；anchor 锚点 | `agent/`、`db/` | 内置 |
| | planner ×1 + worker ×N 事件驱动；去抖唤醒、门禁、冷热图压缩、预算与截止时间 | `server/engine.go`、`agent/planner.go`、`agent/worker.go` | 内置 + 增强 |
| | 目标拆解、执行模式识别（`foothold` / `vulnerability_only`） | `agent/goals.go`、`agent/execution_mode.go` | 增强 |
| | 主 Agent 对话、旁路问题（side questions）、中途转向（steer）/ 终止 | `agent/mainagent.go`、`server/side_questions.go` | 内置 + 增强 |
| **可控点** | 场景可配：任务分类、planner/worker 模板、种子意图、建任务快照 | `server/task_categories.go`、`server/planner_templates.go`、`db/task_templates.go` | **增强** |
| | 意图可审：LLM 预审 → 人工批准/驳回/修订，乐观锁 + 自动处置开关 | `server/review.go`、`agent/tools_review.go`、`db/exploration.go` | **增强** |
| | 执行者可指定：`executor_key` 路由到自定义 agent（内网/代码审计/提权等） | `agent/customexec.go`、`server/executor_catalog.go` | **增强** |
| | finding 可编排：触发器自动派生子任务、写报告、复测 | `server/scheduler.go`、`server/conversations.go`、`server/orchestration.go` | **增强** |
| **漏洞治理** | Finding 案例化：分组、合并建议、人工否决、锚点重挂 | `db/finding_cases.go`、`server/finding_cases.go` | 内置 |
| | 重复漏洞归并、统一报告随案例维护 | `db/findings_groups.go`、`server/findings_groups.go` | 内置 |
| | 漏洞复测：独立复测会话，结论与原处置状态分离 | `agent/retester.go`、`db/finding_retests.go` | 内置 + 增强 |
| | 任务情报与凭据整理（凭据/线索/敏感数据，带证据与置信度） | `db/intelligence.go`、`server/intelligence.go` | 内置 |
| **证据交付** | 复现过程就地落库：入口点/前置条件/有序步骤/来源 | `db/finding_evidence.go`、`server/finding_evidence.go` | 内置 |
| | 每步自动绑定当次真实 MITM 报文（method+path 定位，逐级收窄） | `server/finding_traffic.go`、`db/finding_traffic.go` | 内置 |
| | 漏洞桌面复现：隔离沙箱执行、实时观看、录屏回放、受控证据回写 | `server/finding_repro*.go`、`server/sandbox_pts_proxy.go`、`agent/reproducer.go` | 配套 Sandbox-PTS |
| | 确认即富化：描述/风险/修复建议/CVSS 3.1，可人工编辑 | `enrich/`、`server/findings_enrich.go`、`db/finding_enrichment.go` | 内置 |
| | 证据截图按步骤序号挂载；报告与发现页可跳原始流量 | `evidence/`、`server/finding_evidence.go` | 内置 |
| | 单漏洞交付包：Markdown + 证据截图打包；真实流量可回跳 | `report/`、`server/finding_traffic_export.go` | 内置 |
| | 两层 RAG 知识库：全局知识 + 任务专属资料 | `knowledge/`、`agent/tools_knowledge.go` | 内置 |
| **调度运行** | 计划任务：一次性/按周、日历窗口、运行历史、立即运行、批量操作 | `server/schedules.go`、`server/calendar_schedule.go` | 内置 |
| | 任务并发上限与排队、任务级 `worker_count`（≤50）、真实运行时长 | `server/manager.go`、`db/tasks.go` | 内置 |
| | 任务归档/恢复/打包（zstd tar + manifest + sha256 + 崩溃恢复） | `server/task_archive_package.go`、`db/task_archives.go` | 增强 + 内置 |
| | 内网拓扑画布、分组布局、资产派发记录 | `server/task_topology_editor.go`、`db/task_topology.go` | 增强 |
| **出口与代理** | 代理池：导入/轮换/健康阈值/故障自愈；出口 IP 探测与顶栏展示 | `server/proxy_pool.go`、`server/egress_probe.go` | 内置 |
| | 全局出口代理、共享 `llmhttp` 客户端 | `llmhttp/`、`server/proxy_autoresume.go` | 内置 |
| **人机控制** | 拦截规则 allow / deny / **ask** + LLM 兜底裁判；审批记录全文检索 | `intercept/`、`server/intercept.go`、`db/intercept.go` | 内置 + 内置 |
| | **拦截提醒可配置**：模板 `{tool}/{rule}/{reason}/{command}/{action}`，deny 也写会话流，自动附带当次真实报文 `traffic_id` | `guard/blockmessage.go`、`server/intercept_evidence.go` | 增强 |
| | 静态脚本沙箱：shell 语法树 / Python AST 静态解析，**绝不执行** | `intercept/shell_static.go`、`intercept/python_modules.go` | 内置 |
| | 请求重放（Burp Repeater 式）：编辑/历史/过滤/SSRF 防护 | `server/repeater.go`、`web/.../repeater` | 内置 |
| **LLM 运行时** | 多 profile、模型池、健康检查、重试/故障转移、配额识别、请求限速 | `llmpool/`、`llmrec/`、`server/llmpool.go`、`agent/provider.go` | 内置 + 内置 |
| | 全量 LLM 请求记录、token 用量统计、保留策略与清理 | `llmrec/`、`db/llm_usage.go`、`server/commands.go` | 增强 + 内置 |
| | DeepSeek Search API 接入 | `agent/deepseek_search.go` | 内置 |
| **可观测** | 实时日志流/历史、访问日志、系统审计、系统指标 | `server/logsink.go`、`server/accesslog.go`、`db/audit.go` | 增强 + 内置 |
| | 通知：钉钉/企微/飞书/Telegram/邮件/Webhook，模板、过滤、脱敏、令牌桶限流、SSRF 防护 | `notify/`、`server/notifier.go` | 增强 + 内置 |
| **扩展** | 32 个内置 Skill（含新增 `api-authz` 越权双身份差分 + CWE→技能索引）；上传/zip 导入；按 agent 可见性；使用账本 | `skills/`、`db/skill_usage.go`、`server/skills_*.go` | 内置 + 增强 |
| | MCP（Streamable HTTP / 旧版 SSE）、工具发现缓存、按 agent 授权 | `mcphttp/`、`db/mcp_servers.go`、`server/mcpdiscover.go` | 内置 + 增强 |
| | 自定义工具与工具环境预置；内置工具描述/schema 可由 DB 覆盖 | `db/tool_defaults.go`、`db/tool_env_preps.go`、`agent/toolcatalog.go` | 增强 |
| **运维面** | 页面一键更新：SHA256 校验 → 冒烟 → 原子换装 → 失败自动回滚 | `selfupdate/`、`server/server.go` `/api/update/*` | 增强 |
| | 配置导出/导入（19 类业务配置，含 MCP 二进制打包与 SHA256 校验） | `start.sh export-config` / `import-config` | 增强 |
| | 管理员密码重置、Basic Auth、登录限流、首启安装 | `reset-password.sh`、`server/loginlimiter.go`、`server/basic_auth.go` | 增强 |

### 3.2 内置 Agent 角色

| Agent | 职责 | 是否内置 |
| --- | --- | --- |
| `planner` | 读态势 → 生成/修订意图 → 判定目标完成 | 内置，可换模板 |
| `worker` | 执行单条意图：调工具/LLM，写事实与漏洞 | 内置，可换模板 |
| `mainagent` | 面向操作员的任务内对话与受限操作 | 内置 |
| `goals` | 目标拆解与约束抽取 | 内置 |
| `review` / 预审 / 自动处置 | 审核意图，产出 pass/revise 或自动批准/驳回 | 内置 |
| `reporter` | 漏洞报告撰写与证据核对 | 内置（trigger 预置） |
| `vuln_dispatcher` | 从父任务派生内网渗透子任务 | 内置（trigger 预置） |
| `retester` | 漏洞复测 | 内置（可选配置） |
| `trace_cleaner` | 立足点/痕迹清理审计 | 内置（可选配置，默认关闭全局订阅） |
| 自定义 agent | 任意 `executor_key`，可绑定独立模型、模板、工具 | 用户创建 |

---

## 4. 设计要点

### 4.1 设计取向

| 维度 | 做法 |
| --- | --- |
| 任务场景 | 分类 + planner/worker 模板 + 种子意图 + **建任务时快照**（改模板不影响在建任务） |
| 意图执行 | `review_enabled` 下强制送审；LLM 预审 → 人工/自动处置 → 三通道 CAS 落库 |
| 执行者 | `executor_key` 路由到自定义 agent；失效自动回退 worker 并告警 |
| 漏洞之后 | 触发器编排：派生子任务 / 复测 / 报告；案例化归并；证据链交付 |
| 交付物 | 单漏洞交付包 + 每步跳真实流量；合并报告（同根因归并） |
| 运营 | 计划任务、并发队列、worker 池、代理池、通知、指标、自更新 |
| 可迁移 | `export-config` / `import-config`（19 类配置 + MCP 二进制） |

### 4.2 四个可控点（本仓库的核心增强）

```mermaid
flowchart LR
    A["① 场景可配<br/>分类 / 模板 / 种子意图"] --> E["任务快照"]
    B["② 意图可审<br/>预审 + 人工 + 自动"] --> E
    C["③ 执行者可指定<br/>executor_key"] --> E
    E --> R["可复盘的探索图"]
    R --> D["④ finding 可编排<br/>派生子任务 / 报告 / 复测"]
    D --> R
```

**① 场景可配**
任务分类决定默认 planner 模板、worker 模板、审核开关、种子意图、默认执行器；
建任务时把这些与提示词一起快照进任务，历史任务永远按创建时的配置复现。

**② 意图可审**
`add_review_intent` 写出 `state=proposed`、`executor=review`、`review_status=pending` 的待审意图。
ReviewRunner 轮询（15s tick + 唤醒）做 LLM 预审，只写 `pass` / `revise` **建议**；
人工全审模式下预审**不会**自动放行。批准/驳回/修订全部收敛到两个 DB 函数，带 `expected_version` 乐观锁。

**③ 执行者可指定**
自定义 agent 在 `agents.executor_key` 声明身份；种子意图或送审/修订时的 `target_executor`
把意图路由给它。三层校验（存在、启用、非内置）失败时回退默认 worker，不失败整条任务。

**④ finding 可编排**
`agent_triggers` 支持 `interval` / `finding` / `goal` / `tool_call` / `task_timeout` / `task_create`
六类触发。finding 可派生子任务（带血缘子图复制）、交给报告 agent、发起复测；
`finding_agent_invocations` 保证重复触发幂等（10 分钟原子补发、返回首次会话 ID）。

### 4.2.1 探索调度：解决「单点突破后其他资产漏测」

**问题**：自主引擎在找到高价值入口后会持续深挖同一条攻击链（反复组合武器化烧 token），
其他测了一半的资产被晾着。提示词里的「深度优先于覆盖度」和「保持路线多样」是两条软规则，
优先级相同、冲突时无人裁决 —— 模型天然滑向深挖（即时正反馈更强）。

**做法**：把「该往哪铺」变成 planner 每轮可见的**结构化数据**，并给出可配的量化仲裁。

`graph_overview` 新增三个字段：

| 字段 | 内容 |
|---|---|
| `coverage.untested_surface` | `{total, by_type, sample(≤8条可点名), stale}` —— `stale` 是「测过但超过阈值没再动」的资产，最容易被单条链饿死 |
| `coverage.sites_without_endpoints` | 有站点资产但零接口枚举的站点（= 大概率没被碰过） |
| `exploration_balance` | `{dry_run_streak, assets_in_flight, verdict}` —— 把「是否资源倾斜」算出来，`streak ≥ 3` 直接给可执行结论 |

**四档探索策略**（任务配置 → 探索策略）：

| 档位 | 行为 | 未测数 | 占比 | 陈旧 | 空转 |
|---|---|---|---|---|---|
| **默认** | 不做量化仲裁，沿用软规则 | — | — | — | — |
| 均衡 | 越界时强制先补测 | 10 | 25% | 360m | 3 |
| 深度优先 | 只在明显失控时让位 | 30 | 60% | 1440m | 6 |
| 广度优先 | 先把资产铺满 | 1 | 5% | 60m | 2 |

阈值可逐项覆盖（填 0 = 用档位默认）。改动下一轮规划生效（planner 每轮现读 DB）。

**冲突裁决：目标 > 操作约束 > 策略。** 策略只是可让步的调度偏好：
- 操作约束越界的意图一律不得派；
- 目标未达成且无 open/running 意图时，必须派推进目标的意图（否则任务停摆）；
- 目标是「打穿某主机」这类单一成果时，覆盖阈值不适用。

**宽限 + 欠账**：越界时允许先深挖，但按「未测数是否真降」记账
（需降 `max(3, 基线10%)` 才算真补测），连续 120 分钟没改善才升级为强制。

### 4.2.2 策略视图：三视图看清调度

任务详情 → **策略视图**，只画数据里真实存在的关系：

- **沙盘**：目标 / 操作约束 / 探索策略三栏并列，各标优先级；策略栏带实时状态对照（超阈值亮黄点）
- **流向**：已跑完意图的「有产出 vs 空转」条形对比 + 意图→产出明细
- **台账**：逐条意图的真实关联（资产数/内置数/产出数）+ 空转标记 + 只看空转过滤

> **不臆造「这条意图推进了哪个目标」** —— 意图与目标/约束之间没有结构化边
> （payload 只有 `summary` / `asset_ids` / `source_finding_id`），那需要 LLM 判定。
> 能画的是：意图↔资产、意图↔内置（`derived_from`）、意图→产出（`yields`），
> 以及「空转 / 越界」这些可计算状态。

### 4.2.3 漏洞上报规范化

**vulnclass 受控词表**（17 类）：此前 `report_finding` 的 schema 是自由 string，
描述让模型「按系统提示词的词表填写」，但那个词表**从未存在** —— 真实数据里出现了
中文值「获取目标权限」。现在三层保障：

1. `report_finding` schema 加 `enum`（工具调用层面就填不错）
2. 提示词补上完整词表 + 选值纪律（worker 四条模板路径都注入）
3. 服务端 `NormalizeVulnClass` 兜底（别名 + 包含匹配 + **永不返回空**，
   因为空值会让去重键失效）

**标题规范化**：剥掉内部溯源标记（`（来源链完整版，取代 finding #224）` 这类）
并按标点截断；三段式 `{系统}-存在{漏洞}-可导致{后果}` 由提示词指导，服务端不做模板拼装
（没有影响面时强行留空段会很别扭）。

**去重**：键为 `sha256(vulnclass | 排序 asset_ids | 归一化目标)`。
修复了一个真实缺口 —— worker 的 evidence 常是**原始 HTTP 报文**（多行含 `Host:` 头），
而 target 提取不解析 Host 头，导致去重键为空、整条 finding 跳过判重。现已支持从
「请求行 + Host 头」提取，实测原始报文与干净 URL 生成同一去重键。

**报告结构校验**：`update_finding_report` 写入后校验五节（概述/影响/复现/证据/修复），
缺失时**返回警告但不拒绝写入** —— 拒绝会让 worker 卡在报告上丢掉已确认的漏洞。

### 4.2.4 任务执行控制

**任务级定时开关**（类似空调）：选「N 小时 M 分钟后开启/关闭」，到点由调度器执行一次。
动作按任务当前状态自动切换（在跑 → 定时关闭；停着 → 定时开启）。
存 `tasks.scheduled_at` / `scheduled_action`，重启后仍生效，过期则补执行。

**已完成任务可「继续扫描」**：终态任务不再是一个禁用的死按钮，可点「继续扫描」
重新 admit 回运行态（走与新建/重跑同一条 `admitTask` 通道，并发上限与排队照常生效）。

**播报板双视图**：`时间轴`（执行者 × 时间泳道，密处自动转竖条 + 同像素列聚类）
与 `播报流`（逐条原文）。时间轴用轻量投影端点 `GET /api/exploration/timeline`，
不含 payload 正文（819 节点的任务正文均值 1.2KB，带正文每轮轮询即 1MB）。

### 4.3 证据驱动交付

传统扫描器报告的通病是"复现步骤靠模型补写"。本版本把证据链做成**强制可追溯**：

1. agent 挖到漏洞时必须把「入口点 / 前置条件 / 有序步骤 / 来源」写进 `findings.reproduction`，
   每步请求与响应**逐字取自真实执行**。
2. 登记时按 `method + path` 把每一步解析到当次真实录制的 MITM 报文；
   query/body/响应特征逐级收窄，匹配不到不影响上报。
3. 确认后自动富化（描述 / 风险 / 修复建议 / CVSS 3.1），可人工编辑。
4. 证据截图按步骤序号挂载，图注可编辑。
5. 漏洞报告导出时可回跳原始报文；证据版本变化会拒绝旧内容覆盖。

### 4.4 工程化增强

- **单二进制**：前端 `NEXT_EXPORT=1` 静态产物以 `embedui` 标签内嵌，部署只需一个 `artex` + 一个 PostgreSQL。
- **零外部队列**：任务队列、触发器队列、审批队列都落在 PostgreSQL，进程重启可恢复。
- **优雅降级**：无 pgvector → 关键词检索；MCP 不可用 → 对应工具缺席而非启动失败。
- **幂等种子**：内置 agent、提示词、工具绑定、触发器、Skill 可见性在启动时幂等播种；UI 修改不会被重启覆盖。
- **崩溃恢复**：任务归档/恢复有阶段日志；自更新有暂存件、冒烟测试与三次启动回滚。
- **数据边界**：文件工具限制在任务目录；`.dockerignore` 排除密钥与导出包；导出配置默认不含 LLM Key。
- **提示词可外置**：内置 agent 的系统提示词正文在 `prompts/*.md`，`//go:embed` 编译进单二进制；把 `ARTEX_PROMPT_DIR` 指向目录即可用同名 md 覆盖（无需重新编译，重启生效）。
- **测试库一键起**：`scripts/test-with-db.sh` 在无库时自动拉起 `docker-compose.test.yml` 的 PostgreSQL 并跑 `go test ./...`，有库时用 `SVC_TEST_PG_DSN` 复用，避免"没库就整片 skip"。
- **设置读写守卫**：`settingsPayload()` 与 `settingsPatch` 的键做双向一致性测试，新增开关漏了读或写会直接测试失败。

---

### 4.2.5 报告作业与复测闭环

**报告作业**把「漏洞入库 → 详细报告」从事件触发的内存队列，改成可恢复的持久化作业：

- 作业与发现**同一事务**创建（`finding_report_jobs`，幂等键 `finding_id + evidence_version`）；
- 后台调度器 3s 取作业：租约 120s + `FOR UPDATE SKIP LOCKED`，**并发 2**，进程重启后租约过期自动回收；
- 失败退避 **30/60/90s**，最多 3 次；证据版本变化 → 旧作业 `superseded`、按新版本重建；
- 报告落库前跑**宿主校验**（必需章节 / 正文长度 / 复现步骤分步 / 无省略占位）；不达标只存草稿进
  `need_evidence`，**不覆盖**正式报告；取消后的会话也写不进去；
- 任务「报告」页与漏洞详情页均可见状态，支持重试 / 取消 / 批量补齐（dry_run 预检、每批 ≤20、幂等）。

**复测**是追加式闭环：复测只写 `finding_retests`，不修改原始概览/复现/证据；漏洞详情新增
「复测过程」同级 tab，派生 `已修复 / 未修复 / 无法确认` 徽标；批量复测按 worker 数队列调度。


## 5. 架构

### 5.1 运行时架构

```mermaid
flowchart TB
    subgraph U["操作端"]
        UI["浏览器<br/>Next.js 静态前端（内嵌二进制）"]
        PROXY["浏览器 / 工具代理"]
    end

    subgraph P["artex 单进程 :8787"]
        HTTP["HTTP 层<br/>JWT / BasicAuth / 访问日志 / 限流"]
        MGR["Manager<br/>任务生命周期 / 队列 / 归档"]
        ENG["Engine<br/>planner ×1 + worker ×N"]
        REV["ReviewRunner<br/>预审 / 自动处置"]
        SCH["Scheduler<br/>6 类触发器"]
        NOT["Notifier<br/>6 类通知渠道"]
        RT["Agent Runtime<br/>提示词 / 工具 / Skill / MCP / 拦截"]
        MITM["MITM 代理 :8788<br/>经代理流量全量留痕"]
        FS["本地数据目录<br/>流量 / 证据 / 附件 / 归档 / 更新"]
    end

    PG[("PostgreSQL 16<br/>业务数据 + 持久队列<br/>可选 pgvector")]
    LLM["LLM 网关<br/>Anthropic / OpenAI / Responses / Jev"]
    MCP["MCP 服务<br/>Streamable HTTP / SSE"]
    EXT["外部系统<br/>GodzillaSuper / Playwright"]

    UI -->|REST + SSE| HTTP
    PROXY --> MITM
    HTTP --> MGR
    HTTP --> REV
    HTTP --> SCH
    MGR --> ENG
    ENG --> RT
    REV --> RT
    SCH --> RT
    MGR --> NOT
    RT --> LLM
    RT --> MCP
    RT --> FS
    MITM --> FS
    MITM --> PG
    MGR --> PG
    ENG --> PG
    REV --> PG
    SCH --> PG
    NOT --> PG
    MCP --> EXT
```

**关键设计**：`artex` 是**无状态计算进程 + 有状态 PostgreSQL**。
除流量/证据/附件等大文件落本地目录外，所有运行态都在数据库里，因此可以随时重启恢复；
但也意味着当前版本**不内置多实例调度去重**，横向扩容需要额外的选主或分片设计（见[已知限制](#11-能力边界与已知限制)）。

### 5.2 模块职责

| 包 / 目录 | 职责 |
| --- | --- |
| `cmd/artex` | 进程入口：参数、自更新 bootstrap、HTTP + MITM 启动、优雅关闭 |
| `server` | HTTP 路由（当前 378 条）、认证、任务 Manager、Engine 调度、ReviewRunner、Scheduler、Notifier、归档、更新 |
| `agent` | planner / worker / mainagent / goals / 审核 / 自定义执行器；提示词、工具装配、模型 provider、上下文压缩 |
| `db` | PostgreSQL 领域模型、schema/迁移、探索图与资产图、finding/报告/知识库/调度持久化 |
| `intercept` | 拦截规则、ask 确认、LLM 裁判重试、shell/Python 静态解析沙箱、Jev 客户端 |
| `traffic` | MITM 录制、流量检索、导出、证据快照 |
| `evidence` | 证据文件落盘（fsync、原子写） |
| `report` / `reportx` | 单漏洞导出渲染 / 复现结构解析与对话补录 |
| `knowledge` | 文档抽取、分块、embedding、检索（pgvector / 关键词降级） |
| `llmpool` / `llmrec` / `llmhttp` | 模型池与健康、请求记录与用量、共享出口 HTTP 客户端 |
| `guard` / `enrich` / `sidequestion` | 工具守卫、语义富化、旁路问题 |
| `notify` | 6 类通知渠道、模板、脱敏、签名、SSRF 防护 |
| `mcphttp` | MCP Streamable HTTP / SSE 传输 |
| `selfupdate` | 下载、SHA256 校验、冒烟、原子换装、回滚 |
| `xlog` | 日志级别与 DEBUG 热切换 |
| `web` | Next.js 16 / React 19 前端（静态导出，33 个路由页面） |
| `skills` | 32 个内置方法论 Skill（含 `api-authz`；文件系统为权威源，DB 管可见性） |

### 5.3 数据与存储

- **PostgreSQL**：当前 **84 张表**（`schema.sql` 82 张 + 运行时创建的 `llm_records` / `llm_usage`，新增 `asset_edges`），覆盖任务/探索图/资产图、finding 与案例、证据与流量绑定、
  报告模板与登记、知识库、调度、通知、LLM 记录、审计、归档、拓扑、配置与工具目录。
- **本地目录**：`data/`（流量正文、证据、附件、归档包、更新暂存、JWT key）、`skills/`。
- **升级即迁移**：每次启动幂等重跑 `db/schema.sql`（`ADD COLUMN IF NOT EXISTS` / `CREATE INDEX IF NOT EXISTS`），
  不需要手动执行迁移；跨大版本仍建议先备份。

### 5.4 HTTP API

- 统一前缀 `/api`，JWT 认证（`/api/auth/*`、`/api/health` 等少数公开）。
- 主要分组：`tasks`（69）、`exploration`（50）、`llm`（19）、`agents`（19）、`intercept`（17）、
  `settings`（14）、`knowledge`（13）、`skills`（12）、`schedules`（10）、`conversations`（10）、
  `workspace` / `traffic` / `tools` / `tool-assets` / `notify` / `assets`（各 8）、
  `reports` / `report-templates` / `task-archives` / `planner-templates` / `companies` 等。
- 播报板相关：`GET /api/exploration/nodes`（分页文本流，含 payload）与
  `GET /api/exploration/timeline`（整段跨度的轻量投影 + 密度桶，不含 payload）。
  两条查询取舍相反，故分开而非加参数。
- 事件推送：`/api/logs/stream`、`/api/update/stream` 等 SSE 端点。

---

## 6. 核心流程

### 6.1 任务全流程

```mermaid
sequenceDiagram
    autonumber
    participant U as 操作员
    participant API as HTTP API
    participant DB as PostgreSQL
    participant G as Goals 拆解
    participant P as Planner
    participant W as Worker(s)
    participant R as ReviewRunner

    U->>API: POST /api/tasks（目标 / 分类 / 模板 / pre_agent）
    API->>DB: 单事务写 task + exploration + root + 提示词快照
    API->>G: LLM 拆解目标（失败回退单目标）
    G->>DB: 写 goal 节点
    API->>P: 启动 Engine（planner ×1 + worker ×N）

    loop 每一轮规划
        P->>DB: 读资产图 / 探索图 / 触发事件
        P->>DB: add_intent（open）
        DB-->>W: claimNext（CAS: open → running）
        W->>DB: 写 fact / finding / yields 边
        W-->>P: NotifyDone（边沿信号）
        opt 审核开启
            P->>DB: add_review_intent（proposed / pending）
            R->>DB: 预审 pass / revise（仅建议）
            U->>API: 批准 / 驳回 / 修订（乐观锁）
            API->>DB: CAS 状态迁移
        end
    end

    P->>DB: prove_goal / goal_met
    API-->>U: 任务 done + 报告 / 证据
```

**不变量**：

- 一次唤醒 ≠ 一次事件。事件本体在 `pendingTriggers`，`notify` channel 只是容量 1 的边沿信号。
- 意图状态迁移只走 `AddIntent` / `ClaimIntent` / `approveIntentAt` / `RequestRevisionAt` 等少数函数，
  不允许散落的 `UPDATE`。
- 任务终止有明确原因（完成 / 暂停 / 超时 / 取消 / 预算），并写回终态文本。

### 6.2 意图审核状态机

```mermaid
stateDiagram-v2
    state "开放（open）" as Open
    state "待审（proposed / pending）" as Pending
    state "已驳回（review_status=rejected）" as Rejected
    state "执行中（running）" as Running
    state "完成（done）" as Done

    [*] --> Open : add_intent（审核关闭）
    [*] --> Pending : add_review_intent（审核开启）
    Pending --> Pending : 预审 pass / revise（只写建议）
    Pending --> Open : 批准（人工 / 自动 / 审核对话）
    Pending --> Rejected : 驳回（content_version + 1）
    Rejected --> Pending : 修订后重送
    Open --> Running : claimNext CAS
    Running --> Done : 完成
    Running --> Open : 失败 / 取消回收
    Done --> [*]
```

审核有三条处置通道，但只有两个 DB 落点：

| 通道 | 入口 | 落点 |
| --- | --- | --- |
| 机器自动处置 | ReviewRunner（`review_auto=true`） | `approveIntentAt` / `RequestRevisionAt` |
| 人工面板 | `POST /api/tasks/{id}/review/{intentID}/approve`（或 `/reject`） | 同上（带 `expected_version`） |
| 审核对话 | `POST /api/tasks/{id}/review/chat`（LLM + 人） | 同上；写工具必须过 ask 确认卡 |

### 6.3 证据驱动交付

```mermaid
flowchart LR
    A["Worker 执行真实请求"] --> B["report_finding<br/>复现步骤就地落库"]
    A -.-> T["MITM :8788<br/>真实请求/响应留痕"]
    B --> C["reproduction<br/>入口点 / 前置条件 / 有序步骤 / 来源"]
    C --> D["按 method + path 解析<br/>绑定真实流量 exchange_id"]
    T --> D
    D --> E["确认即富化<br/>描述 / 风险 / 修复建议 / CVSS 3.1"]
    E --> F["证据截图<br/>按步骤序号挂载"]
    F --> G["单漏洞报告与复测闭环"]
    G --> H["简体中文 / 繁体中文 / 英文"]
    B --> I["Finding 案例化<br/>分组 / 合并 / 人工否决"]
    I --> G
    B --> J["触发器<br/>派生子任务 / 复测"]
    J --> G
```

**证据版本**：`get_finding_traffic` 返回 `version`；`update_finding_report` 必须带
`evidence_version`，生成期间证据变化会拒绝旧版本写入，避免"报告与证据对不上"。

### 6.4 触发器与调度

```mermaid
flowchart TB
    S["Scheduler 5s tick"] --> A["读 activity 表<br/>按水位增量取事件"]
    A --> K{"触发类型"}
    K -->|"interval / goal / task_timeout"| Q["triggerQ 入队"]
    K -->|"on_finding / on_tool_call"| Q
    K -->|"task_create"| Q
    Q --> M["按 agentKey 合并<br/>merge_mode / run_mode"]
    M --> C["新建 Conversation<br/>ChatAgent + 工具装配"]
    C --> W["写回<br/>报告 / 图 / 通知"]
```

- 触发器按 `agent_triggers` 配置，支持水位线、运行模式、合并模式、工具名过滤。
- 触发执行是**独立会话**，没有任务运行时上下文；任务上下文只通过消息文本与显式 `task_id` 传递。
- `finding_agent_invocations` 记录每次派发，重复调用返回首次 Conversation ID。

### 6.5 运行门禁

planner 轮的门禁顺序即语义：去抖 → 任务态检查 → 审核抑制 → 无目标抑制 → 触发队列消费；
worker 领取有五道前门（并发、任务态、Frontier、CAS、预算/截止时间）。
这些门禁在 [全流程代码链文档](docs/全流程代码链文档.md) 中有逐函数锚点与不变量说明。

---

## 7. 功能地图

### 7.1 自主推进

- 双图：全局资产图（跨任务共享）+ 每任务探索图；节点 `goal / intent / fact / finding / hint`，
  边 `derives / yields / proves / mentions` 等；anchor 把任务节点挂到全局资产。
- planner 读态势生成意图，worker 执行并写回事实/漏洞；图变化后再次规划。
- 上下文压缩：minor/major compaction、冷热图分块、`expand_digest` 按需展开。
- 执行模式：`foothold`（获取立足点后继续横向）与 `vulnerability_only`（只挖不发散）。
- **播报板双视图**：`时间轴`（默认）与 `播报流`。
  - 时间轴是「执行者 × 时间」泳道：纵轴为真实 `origin` 字段
    （`planner` / `work#1..N` / `compactor` / `human` / `system`），按事件数降序；
    横轴为时间，刻度按真实位置绝对定位。
  - **密度自适应**：单泳道超过 60 条时由圆点转为竖条（高度 = 该时段事件数、
    颜色 = 主导类型），避免几百个点在千余像素上糊成实心彩带。
  - **重叠聚类**：落在同一像素列的多个事件合并为带数字的簇点。
    此前的上下错位只能撑 3 层，第 4 个被上层元素遮挡，点击直接失效。
  - **刻度按步长决定粒度**：跨度超一天时步长到天级，一律显示 `HH:MM` 会让
    所有刻度都是同一个钟点，因此天级步长显示日期、小时级在 0 点标出日期。
  - 右侧为选中事件详情（按 id 回取正文）与类型分布；播报流保留完整原文，
    切换时停掉另一视图的轮询，两个端点不重复请求。
- **探索时间轴接口**：`GET /api/exploration/timeline` 返回轻量投影（不含 payload 正文）。
  819 节点的任务正文均值 1.2KB，带正文每轮轮询即 1MB；正文只在点击详情时按 id 取回。
  密度桶由后端按跨度自适应切分（一小时看 5 分钟、跨 4 天看 1 天），并补齐空窗——
  否则「中间没人干活」会被画成连续柱子。

### 7.2 人工介入

- 主 Agent 对话：问态势、加目标、加提示、暂停/继续、终止。
- 旁路问题：不打断主任务，单独问答并回写。
- 中途转向（steer）：给正在执行的 worker 注入纠偏消息，不必杀掉重跑。
- 拦截 ask 卡：写操作进入待确认队列，可人工批准或让 LLM 裁判给建议。
- **任务级模型兜底审批**：开启后，命中 ask 规则的动作先由同一条 LLM 判定链给出
  allow / hold；仅「模型明确 allow」才跳过人工，ask/deny/超时/判定失败一律回落人工排队
  （只放宽、不收紧，deny 规则完全不经过该路径）。开关在任务详情的拦截审批面板。
- **意图审核可关闭**：意图审核开关此前开了关不掉（两个独立开关语义混淆），
  现拆为「意图审核」与「自动处置」两列，各自独立生效。
- **意图走马灯**：当前意图默认折叠为一行，超宽时缓慢往复滚动（`MarqueeText`），
  不占一整块版面；展开才看全文。

### 7.3 任务与调度

- 任务分类、planner 模板、worker 模板、任务模板、种子意图、`pre_agent`。
- 计划任务：一次性/按周、时区（北京或系统）、运行历史、立即运行、暂停/恢复、批量操作、备注。
- 并发准入：全局上限 + 任务级 `worker_count`（≤50）；超限排队，空位自动启动。
- 任务备注、真实运行时长、暂停原因语义、自动标题。
- 任务归档/恢复/打包下载；工作区文件浏览与下载。
- **任务详情标签分组**：12 个标签按「过程 / 资产与发现 / 产出」三组排列
  （过程 = 怎么跑的，资产与发现 = 跑出了什么，产出 = 交付给谁），
  平铺时一行放不下且顺序读不出逻辑。
- **任务配置独立成标签**：目标管理 / 操作约束 / 任务级资产（拦截·允许）/ 测试范围
  四节，左侧导航、右侧内容，不再塞在总览里与只读态势混排。
- **态势摘要行**：标签下方常驻一行，显示当前状态、运行时长、目标进度、覆盖率、
  暂停原因（如「你手动暂停了任务」）与当前意图走马灯。
- **已完成任务可继续扫描**：任务进入终态后仍可点「继续扫描」重新 admit 回运行态
  （走与新建/重跑同一条 `admitTask` 通道，并发上限与排队照常生效）。
  此前该能力后端已存在，但 UI 只给了一个禁用的「已完成」死按钮，
  用户需绕到「任务配置 → 新增目标」才能触发。
  配套：已完成任务可设「定时开启」（到点自动接着扫），「定时关闭」则被拒。
- **任务级探索策略**：决定「深挖一条链」还是「先把资产铺满」。四档：
  `默认` / `均衡` / `深度优先` / `广度优先`。
  **默认档不注入量化仲裁、不推进欠账、不输出结论**，完全依赖软规则，不改变既有行为。
  后三档共用同一套仲裁判定，阈值不同且可逐项覆盖。
  未测资产数、占比、陈旧时长、连续空转次数任一越界时，本轮第一个意图必须是覆盖类。
  **冲突时优先级为 目标 > 操作约束 > 策略**：策略只是可让步的调度偏好，
  不能否决目标（否则任务停摆）、也不能否决约束。目标是「打穿某主机」这类
  单一成果时，覆盖阈值不适用。
  越界时允许一轮**宽限**（可先深挖），但按「未测数是否真降」记账，连续欠账
  2 轮后强制转——防止宽限变成永久豁免。
  配套 `graph_overview` 暴露 `untested_surface`（含 `stale`）与
  `sites_without_endpoints` 与 `exploration_balance`，让 planner 真的看得到该往哪铺。
- **策略视图**（任务详情 → 策略视图）：沙盘 / 流向 / 台账三视图，把目标、操作约束、
  探索策略与意图的真实关联（资产 `asset_ids`、内置 `derived_from`、产出 `yields`）
  和可计算状态（空转、越界）直观化。不臆造「意图推进了哪个目标」——
  那需要 LLM 判定。沙盘三栏分别标注优先级（目标最高 / 约束硬边界 / 策略可让步），
  越界时横幅列出具体原因与已让位轮数。
- **任务级定时开关**（类似空调的定时开/关）：在任务配置里选「N 小时 M 分钟后
  开启/关闭」，到点由调度器执行一次。动作按任务当前状态自动切换——在跑就给
  「定时关闭」，停着就给「定时开启」，用户不需要理解 pause/resume。
  设定后态势摘要行常驻「⏰ 26 分钟后关闭」倒计时。
  - 与「计划任务」的区别：计划任务是日历窗口（按周/按日重复、有起止时刻，适合
    周期性排班）；定时开关是一次性相对倒计时，适合「今晚 2 点前把它停了」这类临时意图。
  - 持久化在 `tasks.scheduled_at` / `tasks.scheduled_action`，服务重启后仍生效；
    若重启时已过期，第一轮 tick 立即补执行而不是静默丢弃。
  - 静默丢弃或重复触发都是错的：执行成功后才清空，失败保留待下一轮重试。
  - **任务在到点前已完成**：定时器直接丢弃、不改任何状态、不重试。
    判定必须以 DB 真实 status 为准（内存 lifecycle 可能滞后，用它会让
    `applyTaskControl` 走「已经暂停」分支误报成功，留下 done+paused 的脏状态）。

### 7.4 资产与流量

- 资产：域名/IP/站点/服务/应用，C 段归组、拓扑画布、分组布局、资产 DSL 查询、跨任务共享开关。
- **资产图谱边**：`root_domain → subdomain → ip → service → endpoint` 显式落库（`asset_edges`），
  支持递归查子树与最短路径；agent 用 `asset_neighbors(id, depth)`，前端用 `GET /api/assets/{id}/neighbors`。
- 授权范围：企业/公司 + 任务 scope，工具与资产写入受 scope 约束。
- MITM 流量：`:8788` 录制经代理的请求/响应，支持检索、回看、导出与证据快照。
- 请求重放：类 Burp Repeater，支持历史、过滤、SSRF 防护。

### 7.5 漏洞与报告

- Finding 列表/详情：严重度、类型、摘要、所属任务、关联流量、复现步骤、截图、富化。
- 案例化：同缺陷重复上报归并为案例；分组建议、合并、人工否决、锚点重挂。
- 复测：独立会话，结论与原处置状态分开保存。

- 富化：描述、风险、修复建议、CVSS 3.1，可人工编辑。

### 7.6 情报与知识

- 任务情报：凭据、线索、敏感数据，带证据与置信度；可由凭据处理 agent 统一整理。
- 知识库两层：全局通用知识（漏洞库/0day/技巧/方法论）+ 本任务专属资料（授权书/评分规则/范围/检查项）。
- 检索：语义（需 pgvector + embedder）或关键词降级；worker/planner 可在执行前主动检索。

### 7.7 扩展体系

- **Skill**：32 个内置方法论（API 侦察、**越权双身份差分 api-authz**、指纹、SQLi/XSS/SSRF/XXE/反序列化、云与容器、内网渗透、
  代码审计、事件响应等）；支持上传 zip、按 agent 可见性、使用账本。
- **工具**：内置领域工具由 DB 目录化（描述/schema 可在 UI 覆盖，handler 不可改）；
  自定义工具、工具环境预置、按 agent 绑定。
- **MCP**：本地 stdio 与远程 HTTP/SSE；发现时缓存工具清单；按 agent 授权可见。
- **Agent**：内置角色 + 自定义 agent（独立模板、模型、工具、`executor_key`）。

### 7.8 系统与运营

- LLM：多 profile、模型池、健康、重试/故障转移、配额识别、限速、请求记录、token 统计与保留策略。
- 通知：钉钉、企微、飞书、Telegram、邮件、Webhook；实时/摘要、模板、过滤、脱敏、签名、限流、SSRF 防护。
- 可观测：日志流/历史、访问日志、审计日志、系统指标、任务活动流。
- 自更新：检查 **本仓库** GitHub Release（`steveopen1/ALKAID`，不存在内置更新链路）→ 下载 → SHA256 → 冒烟 → 暂存 → 原子换装 → 失败回滚。
- 配置迁移：`start.sh export-config` / `import-config`，19 类配置 + MCP 二进制打包校验。
- 账户：首启安装、JWT、Basic Auth、登录限流、管理员密码重置。

### 7.9 界面结构

- **侧边栏为可折叠分栏**（不是静态分组标签）：工作台 / 任务管理 / 交付中心 / 拦截审批 /
  资产管理 / 流量分析 / Agentruntime-review / 能力中心 / 审计日志 / 系统，各自可收起展开，
  支持三级嵌套（如拦截规则 → 工具拦截 / 资产拦截）。激活项按最长前缀匹配，
  避免 `/function/tasks` 与 `/function/tasks/approvals` 同时高亮。
- **统一三态**：页面不只区分「有数据/无数据」，而是「加载中（骨架）/ 失败（错误+重试）/
  确实为空」。此前多处 `.catch(() => setXxx([]))` 让失败与空态无法区分。
- **无感刷新**：页面隐藏即暂停轮询、请求不堆积、失败退避；列表页只在「从没拿到过数据」
  时才用骨架屏——每轮轮询都切骨架会让高度塌缩、滚动被钳回顶部。
  改完代码后前端缓存由 `server/webui_embed.go` 的 `setWebUICacheHeaders` 控制：
  HTML `no-cache`，`_next/static/*` 内容哈希 + `immutable`。

---

## 8. 部署与运维

### 8.1 端口与进程

| 项 | 默认值 | 说明 |
| --- | --- | --- |
| Web / API | `:8787` | `-addr` 可改；静态前端与 API 同端口 |
| MITM 代理 | `127.0.0.1:8788` | `-proxy` 可改；空字符串禁用 |
| PostgreSQL | 外部依赖 | `ARTEX_PG_DSN` 或 `config.json` |
| 数据目录 | 可执行文件同级 `data/` | `-data` 可改 |

### 8.2 关键环境变量

| 变量 | 用途 |
| --- | --- |
| `ARTEX_PG_DSN` | PostgreSQL 连接串（`ARTEX_*` 为历史变量前缀，全部保持兼容） |
| `ARTEX_CONFIG` | 指定 `config.json` 路径 |
| `ARTEX_SKILL_DIR` | Skill 根目录 |
| `ARTEX_LOG_LEVEL` | `debug/info/warn/error`，UI 可热切换且优先级更高 |
| `ARTEX_DEBUG` | 等价 `ARTEX_LOG_LEVEL=debug`（兼容旧开关） |
| `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` | 首次启动的 LLM 凭据（也可只在 UI 配置） |
| `ARTEX_LLM_PROVIDER` / `ARTEX_LLM_MODEL` / `ARTEX_LLM_BASE_URL` | LLM 初始配置 |
| `ARTEX_LLM_PROXY` | LLM 出口代理 |

### 8.3 升级

| 部署方式 | 升级动作 | 数据影响 |
| --- | --- | --- |
| Docker Compose | `./update.sh`（或 `deploy.sh` 重建） | `pgdata` 卷、`./data`、`./skills` 不受影响 |
| 二进制 / 部署包 | 重跑 `install.sh --server <新包>` | 自动备份数据库与旧二进制；保留 `data/`、`config.json` |
| 页面一键更新 | 系统 → 系统配置 → 版本与更新 | SHA256 校验 / 原子换装 / 失败回滚 |
| 数据库 | 重启即迁移（幂等 schema） | 跨大版本仍建议先 `pg_dump` |

### 8.4 备份与恢复

```bash
# 数据库
pg_dump -Fc -d artex -f artex-$(date +%F).dump
# 本地数据（流量正文、证据、附件、JWT key）
tar czf artex-data-$(date +%F).tar.gz -C /opt/artex data
```

`install.sh --server` 在覆盖升级前会自动备份到 `/opt/artex-backups/<时间戳>/artex.dump`。
`reset-password.sh` 支持本地与 Docker 两种模式，直接改写 `settings.auth.password_hash`。

### 8.5 常见问题

| 现象 | 排查 |
| --- | --- |
| 启动即退出 | 检查 `ARTEX_PG_DSN`、PostgreSQL 可达性；`artex` 无参数时会打印 banner 后连库 |
| 知识库只有关键词结果 | 未装 pgvector 或未配置 embedder；见 `settings.knowledge.vector_available` |
| 9000/8787 端口冲突 | `./start.sh -addr :9000` |
| 更新后无法登录 | `./reset-password.sh` |
| 反向代理后 SSE 断流 | 关闭代理缓冲，保持长连接；Cookie/JWT 透传 |

---

## 9. 安全模型

本项目的安全控制是**分层辅助**，不是"开箱即安全"：

| 层 | 机制 | 边界 |
| --- | --- | --- |
| 身份 | JWT、Basic Auth、登录限流、首启安装 | 单管理员模型，无细粒度 RBAC |
| 授权 | 企业 + 任务 scope、资产写入约束 | scope 由操作员配置，不代替书面授权 |
| 执行前 | 拦截规则 allow/deny/ask、LLM 裁判、静态脚本沙箱 | 静态分析**绝不执行**脚本；ask 依赖规则覆盖度 |
| 执行中 | 人在环路审批、steer/终止、预算与截止时间 | 审批是建议性控制，LLM 可能误判 |
| 数据 | 证据 fsync 落盘、导出配置不含 LLM Key、`.dockerignore` 排除密钥 | 备份与 `data/` 仍需自行加密保护 |
| 网络 | 通知/重放等出站请求的 SSRF 防护、代理池 | 目标站点自身风险不在防护范围 |
| 审计 | 审计日志、访问日志、审批记录、LLM 请求记录 | 日志保留策略需按合规要求调整 |

**明确不做的事**：不提供"免授权扫描"、不绕过目标授权边界、不内置任何针对第的攻击目标。

---

## 10. 项目结构

```text
ALKAID/
├── cmd/artex/            # 进程入口
├── server/               # HTTP、Manager、Engine、Review、Scheduler、Notifier、归档、更新
├── agent/                # planner / worker / main / goals / 审核 / 自定义执行器 / 工具
├── db/                   # PostgreSQL 模型、schema、迁移、探索图/资产图、各领域持久化
├── intercept/            # 拦截规则、ask、LLM 裁判、静态沙箱、Jev
├── traffic/              # MITM 流量录制与检索
├── evidence/             # 证据文件存储
├── report/ reportx/      # 单漏洞导出渲染 / 复现结构解析
├── knowledge/            # 两层 RAG 知识库
├── llmpool/ llmrec/ llmhttp/  # 模型池、请求记录、出口客户端
├── notify/               # 6 类通知渠道
├── mcphttp/              # MCP HTTP/SSE 传输
├── selfupdate/           # 自更新
├── guard/ enrich/ sidequestion/ xlog/  # 守卫、富化、旁路问题、日志
├── web/                  # Next.js 16 前端（静态导出）
├── skills/               # 32 个内置方法论 Skill（含 api-authz）
├── docs/                 # 部署、代码链、安全、迁移、流量证据等文档
├── db/schema.sql         # 84 张表（含运行时表）+ 幂等迁移 DDL
├── ARCHITECTURE.md       # 逐文件职责树
└── CHANGELOG.md
```

---

## 11. 能力边界与已知限制

> 这一节是**有意保留**的：避免把平台能力误读为"全自动、无风险、可无人值守"。

1. **单机架构**：无 Redis / 消息队列 / 分布式锁。多实例部署会出现调度重复与任务抢占，
   当前只支持单实例；需要 HA 请自行加选主或分片。
2. **单管理员**：认证是单账号 `ALKAID` + JWT/Basic Auth，没有多租户与 RBAC。
   多人使用请用反向代理 + 独立实例隔离。
3. **LLM 依赖**：规划质量与模型能力强相关；长任务 token 消耗高，务必配置配额、限速和预算。
   上下文压缩是启发式的，极端情况下会丢失细节。
4. **审核不是安全边界**：预审/裁判都是 LLM，可能误判；`review_auto` 会放大误判影响。
   高敏目标建议保持人工全审。
5. **静态沙箱 ≠ 动态隔离**：脚本分析只做语法树/AST 静态解析，不执行；实际执行仍靠目标环境与操作者约束。
6. **可选依赖会降级**：无 pgvector → 关键词检索；无 MCP → 相关工具缺席。
   这些降级是有意设计，不是故障。
7. **跨平台产物只做过构建验证**：Release 提供 5 平台 zip；仅 linux/amd64 在干净 PostgreSQL 上
   做过启动冒烟，arm64 / macOS / Windows 为交叉编译产物，未实机运行。Docker 镜像发布需配置
   `ARTEX_DOCKER_IMAGE` 与 Docker Hub 凭据；未配置时流水线自动跳过 Docker 步骤，
   不影响二进制与 GitHub Release；Demo 部署同理（缺 Vercel 配置时跳过而非失败）。
8. **文档与实现可能漂移**：本 README 按当前 `master` 代码核对（84 表 / 379 路由 / 32 Skill / 33 页面）；
   具体函数级行为以代码和 [全流程代码链文档](docs/全流程代码链文档.md) 为准。
9. **前端为静态导出**：多语言是本地 `i18n-lite` 文案表，不是完整 i18n 框架；新增语言需改前端源码。
10. **合规责任在使用者**：工具的授权范围、数据保护、报告真实性由操作者与出具方负责。

---

## 12. 文档

| 内容 | 链接 |
| --- | --- |
| 架构树与逐文件职责 | [ARCHITECTURE.md](ARCHITECTURE.md) |
| 配套隔离桌面复现平台 | [Sandbox-PTS](https://github.com/steveopen1/Sandbox-PTS) |
| 全流程代码链（任务/审核/执行者/触发器/Skill/MCP） | [docs/全流程代码链文档.md](docs/全流程代码链文档.md) |
| 部署手册（依赖 / 离线构建 / 升级 / 反代） | [docs/部署手册.md](docs/部署手册.md) |
| 安全加固实施报告 | [docs/安全加固实施报告.md](docs/安全加固实施报告.md) |
| 漏洞多流量证据（绑定/版本/导出） | [docs/漏洞流量证据.md](docs/漏洞流量证据.md) |
| 换环境迁移方案 | [docs/换环境迁移方案.md](docs/换环境迁移方案.md) |
| 系统建模与四象限认知层设计（待实施） | [docs/system-modeling-epistemic-design.md](docs/system-modeling-epistemic-design.md) |
| 使用手册（截图） | [docs/使用手册/使用手册.md](docs/使用手册/使用手册.md) |
| 开发环境注意事项 | [docs/开发环境注意事项.md](docs/开发环境注意事项.md) |
| Jev 集成评审 | [docs/jev-integration-review.md](docs/jev-integration-review.md) |
| 更新日志 | [CHANGELOG.md](CHANGELOG.md) |

### 配套 MCP（可选）

| MCP | 用途 | 安装 |
| --- | --- | --- |
| [GodzillaSuper](https://github.com/Xaaaa-bip/GodzillaSuper) | webshell 管理 + 立足点实连验证（`shell_list` / `shell_test`），`trace_cleaner` 依赖 | Java 17+，从 Releases 下载 `gsl5.jar`：`java -jar gsl5.jar mcp 9123 127.0.0.1`，SSE `http://127.0.0.1:9123/sse` |
| [Playwright MCP](https://github.com/microsoft/playwright-mcp) | 浏览器操作、资产探测、截图取证 | `npx @playwright/mcp --headless` |

远程 MCP 支持 `http`（Streamable HTTP）与 `sse`（旧版）：旧版 SSE 用 `GET /sse` 建流，
再通过返回的 `/message?sessionId=...` 收发 JSON-RPC；URL 填 `/sse`，请求头按 `Authorization=Bearer <token>` 配置。

---

## 13. 许可

许可：[AGPL v3](LICENSE)。分发本项目或其衍生作品时，请保留版权声明与许可文本；
通过网络提供服务时，按 AGPL 要求向使用者提供对应源码。
