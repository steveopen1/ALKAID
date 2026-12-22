# ALKAID 更新日志

本项目的重要变更记录在此文件中，格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)。

版本命名：**ALKAID <主版本>.<次版本>.<修订号>**，Git Tag 为 **v<同版本号>**。

## [0.4.0] - 2026-12-22

本版新增 **Sandbox-PTS 配套隔离桌面复现平台**，将 AI 自主测试从「发现漏洞」延伸到可观察、可回放、可留证的桌面级复现。

### Added

- **Sandbox-PTS 配套仓库**：独立仓库 [steveopen1/Sandbox-PTS](https://github.com/steveopen1/Sandbox-PTS)（v0.1.0 配套），提供 Debian/Kali Docker 桌面、Cua ComputerAgent、noVNC 实时观看、录屏、证据回调、模板/工具库/审计与对话调试台。
- **漏洞桌面复现**：漏洞详情右栏新增「桌面复现」面板；reproducer Agent 可创建/查询/停止复现任务，展示实时桌面、步骤、录屏回放（默认 1.5×，可选 1/1.5/2/2.5/3×）与终态；支持受控的截图证据回写。
- **同源沙箱控制台**：新增 `/sandbox-pts/` 与 `/vnc/` 反向代理，沿用 ALKAID JWT 登录态并由服务端注入网关 Key；侧栏「沙箱平台」以新标签页打开独立控制台。
- **观看与控制令牌**：实时桌面支持观看令牌/分享链接免 ALKAID 登录，以及控制令牌操作；`/api/repro/view` 等前缀二次改写兼容。
- **桌面交互增强**：实时桌面支持悬停接管键盘（移入即可键入、移出归还）、点击操作与令牌缓存。
- **复现任务建模与迁移**：新增 finding reproducer agent 配置/任务表与提示词；reproducer 仅保留通用方法论，新增幂等迁移清理旧版 reporter/tool_keeper 提示词拼接残渣。

### Changed

- 复现工作流从「仅后端规划/结果」升级为「ALKAID 找漏洞 → Sandbox-PTS 隔离桌面执行 → 实时观看/录屏 → 证据与结论回传」。
- Sandbox-PTS 独立升级、独立端口；ALKAID 通过 `repro.gateway_url`、`repro.api_key`、`repro.admin_key`、`repro.callback_secret`、`repro.write_evidence` 配置联调。
- 配套文档：[README §1 配套平台](README.md#配套平台sandbox-pts)、[README §2.7 配套部署 Sandbox-PTS](README.md#27-配套部署-sandbox-pts桌面复现)。

### Fixed

- 修复复现桌面 iframe 的观看令牌/控制令牌鉴权边界与路径前缀改写。
- 清理 reporter/tool_keeper 提示词中的旧拼接残渣，避免重复/失效指令污染复现与报告。

### 验证

- 前端 `npm` 静态构建、Go 后端测试/构建由 `v0.4.0` Release 流水线执行；联调侧验证覆盖实时桌面、令牌、桌面复现面板与多模型对话。
- 详细配套部署与接口以 [Sandbox-PTS README](https://github.com/steveopen1/Sandbox-PTS) 为准。

## [0.3.9] - 2026-12-15

本版集中在三块：**调度可调与可观测**（思考开关下放、常驻信息收集、槽位态势、任务级并发与恢复）、**数据面能力**（年度总结、任务文件浏览、漏洞备注、服务端分页、流量/审批优化）以及**默认开关收敛**（证据与流量相关能力默认开启）。

### Added

- **思考开关下放到 Agent 清单**：每个内置角色（planner / worker / mainagent）可覆盖「跟随全局 / 强制开启 / 强制关闭」；关闭时向模型发送显式 `disabled`，并新增按角色实测的「测试」按钮。`add_intent` 支持 `complexity`，按意图深度决定是否开启思考；默认 planner 开启思考、worker 关闭，planner 心跳默认 60s 且可配。
- **常驻信息收集 + 可选自定义执行者**：`standing_intel` 下发一条常驻意图（占普通 worker 槽位，最多重排 6 次）；可指定自定义 `recon` agent；常驻执行者获得与 worker 同源的全局态势（含 `recent_facts` / `recent_done_intents`）与周期进展上报。
- **调度态势与槽位水位**：planner 概览新增 `work_slots {total, active, free}`；空槽优先派发，意图多时按维度合并；移除「意图供给受空槽封顶」与「槽位满时 planner 停工」两处过度约束；心跳增加静置守卫（无进展不空转，超时兜底）。
- **任务级 Worker 并发热更新**：修改 `worker_count` 或全局 Worker 配置后实时对账，新增槽位立即开跑、缩减等待当前意图完成后退出；支持 0=跟随全局、1..50。
- **原地恢复 / 追加目标与意图**：新增 `resume_task` / `set_task_goals` / `add_task_intent` 与 `POST /api/tasks/{id}/resume`；暂停任务恢复运行，终态任务在仍有未达目标或待执行意图时原地重开。
- **任务无成果止损**：按实际运行时长检查一次，达标漏洞不足时自动收尾并标记 `no_result`。
- **2026 年度总结**：按年聚合漏洞/任务/资产/对话/工具/模型/节奏与 HTTP 流量计数，前端 8 屏回顾弹窗支持本地导出 PNG/Markdown。
- **任务详情只读文件浏览**：目录树、最近文件、预览、下载与 ZIP 打包。
- **漏洞备注与完整编辑**：支持名称/类别/等级/状态/摘要/证据/报告/备注编辑，搜索与导出同步。
- **列表服务端分页**：任务、对话、计划任务、企业列表支持服务端筛选/排序/分页；任务列表返回 `total/all_total/status_counts`，企业列表保留裸数组兼容。
- **任务级授权范围校验开关**：默认开启；创建接口与 PATCH 均可配置，关闭后跳过命令/URL/代理拦截但保留范围条目作覆盖度分母。
- **出站 HTTP 随机浏览器 UA 池**：内置 20 条桌面浏览器 UA，`ARTEX_HTTP_USER_AGENT` 可覆盖；WebFetch、出口探测、资产富化、站点图标、工具下载、自更新与复测默认使用随机 UA；api-recon 采集脚本同步。
- **流量与审批优化**：流量列表支持按流量 ID 检索；按筛选口径统计发现；新增轻量待审摘要接口，详情页与侧栏徽标改为轻量轮询。

### Changed

- **默认开启项收敛**：`browser_screenshot_enabled`、`browser_screenshot_timestamp_enabled`、`task_intelligence_enabled`、`traffic_capture`、`llm_record`、`web_search_enabled`、`task_auto_title_enabled`、`credential_agent_enabled`、`credential_traffic_binding`、`show_egress_ip` 未显式设置时默认开启，显式 `false` 仍保留；凭据相关 SQL 改为「未显式关闭即开启」。
- **界面降噪**：新建任务表单必填上移、可选分组折叠；「当前任务 / 已归档」移入工具条；工具/模型/通知页切换器与筛选同行；任务详情页遇到 404 立即清空并停止轮询。
- **Worker 默认并发 3 → 4**；任务 DTO 补齐 `plan_heartbeat_seconds` 并统一心跳读出口。

### Fixed

- **提示词回归**：回补 worker「瞥见线索交规划者」条款；修复迁移误刷 planner/worker 领域模板的问题，并新增领域模板互异回归测试。
- **拦截规则匹配**：`tool_input` 规则先匹配原始 JSON，再匹配解码后的所有字符串值，修复换行/制表符/转义引号导致内置规则漏拦。
- **旁路摘要恢复**：摘要空正文/截断/超长时提高输出预算并重放原材料的单次有界重试，失败不写入 memory。
- **部署端口**：本部署改到 9787/9788；平台自身端口按实际监听地址动态登记，保留默认集合。
- **归档打包**：跳过 socket/FIFO/设备等非普通文件；配额耗尽识别补充 usage limit 标记。
- **依赖**：`go-mitmproxy` v1.9.2 → v1.9.5（修复 SOCKS5 握手失败 nil panic）。

### 验证

- `go build ./...`、`cd web && npx tsc --noEmit`、`npm run build:static` 通过。
- 相关 `db` / `server` / `intercept` / `sidequestion` / `httpidentity` 测试通过；线上 `/api/settings` 确认默认开启项生效。

## [0.3.8] - 2026-12-14

本版把「测试」真正接进工程流程：空库可初始化、全量测试转绿、发版由测试门禁把关。

### Added

- **日常 CI（`.github/workflows/ci.yml`）**：push 到 master、PR、手动触发时跑 `go vet ./...` 与 `go test ./... -count=1`，自带 `postgres:16-alpine` service（库名 `artex_test`，满足测试库护栏）。失败时把 `FAIL / --- FAIL / panic / xxx.go:NN` 写成 annotation——只读 token 也能取到失败原因，不必依赖需要 `actions:read` 的运行日志。
- **发版门禁**：`release.yml` 新增 `test` job（同样的空库全量跑法），`binaries` 改为 `needs: [prepare, frontend, test]`，测试不过就不出包、不发 Release。

### Fixed

- **4 条测试用例与实际语义长期脱节**（此前 CI 从不跑测试，无人发现）：
  - `TestApplyingSchema…`：schema 改为逐语句执行后调用次数不再是 3，改为断言「死锁确实被重试」；
  - `TestFinishFindingRetestEmitsStatusChange`：复测已改为「只追加记录、不改漏洞」，改为断言状态不变且不产生状态变更事件；
  - `TestTaskExplorationPolicyRoundTrip`：新任务默认策略已是 `default`（`balanced` 是早期默认），用例同步；
  - `TestFindingTrafficUTF8…`：报告 JSON 里混入了真实换行导致 JSON 非法、工具当空参处理；改为 `\n` 转义，并把报告正文补足 200 字符与 5 个章节。
- **报告写入工具静默吞掉参数解析错误**：`update_finding_report` 里 `json.Unmarshal` 的错误被丢弃，参数非法时只会报「finding_id 无效」。本次先修用例；工具侧改为显式报错留作后续。

### Changed

- **任务资产 tab**：只保留表格视图，类型筛选支持取消，搜索改为普通输入框。

### 验证

- 干净库（`postgres:16-alpine`，与 CI 同款）`go test ./...`：22 包通过、0 失败、4 包无测试文件；`./server` 406s、`./db` 196s。
- CI run（`9a3fd860`）：`test` job success。

## [0.3.7] - 2026-12-13

本版修掉「全新数据库起不来」这一硬缺陷，并整体移除知识库模块。

### Fixed

- **全新数据库无法初始化**：`schema.sql` 里的数据修正语句（如 `UPDATE findings SET vulnclass=…`）按文件顺序排在建表语句之前，整段一次 `Exec` 时新库执行到第一句就报 `relation "findings" does not exist`，后续建表全部被跳过——换机器、新部署、CI 用干净库都起不来，此前从未被验证过。改为把 schema 按语句切分后**分两遍执行**（先 DDL，再数据修正），逐句执行还会把出错语句带进错误信息。
- **schema 切分器不支持 `$$` 函数体**：首版用空字符串表示「不在 dollar 引用内」，于是 `$$…$$` 形式的触发器函数被切成普通语句，函数体内的分号成了语句边界，新库报 `unterminated dollar-quoted string`。改用独立布尔标记 + 标签串。
- **6 个测试用例与实际语义脱节**（CI 从不跑测试，长期无人发现）：
  - 复测 4 个用例仍断言「判已修复 → status=fixed」，而 12-10 起复测已改为**只追加记录、不改漏洞**：改为断言状态不变，并新增「不得产生状态变更通知」断言；
  - 流量绑定开关默认改开后，用例仍断言「默认关」；
  - `config` 的 DSN 优先级用例未清 `SVC_PG_DSN`，外部环境变量会让它必然失败。
- **两处错误信息不合规**：站点图标的 `http.Error/http.NotFound` 固定吐英文（改为中文 `writeErr`）；任务执行效率接口把 `err.Error()` 原样回给前端（改为脱敏文案）。

### Removed

- **知识库模块整体移除**：删 `knowledge/` 包（分块/嵌入/抽取/服务）、`server/knowledge.go`、`db/knowledge.go`、`agent/tools_knowledge.go`；删 13 条 `/api/knowledge*` 路由与上传的 32MiB 请求体例外；删 `search_knowledge` / `list_knowledge_categories` 两个 agent 工具与 `ToolSet.kb` 注入；删 `db.Open` 里的 pgvector 探测与 `knowledge_chunks` 建表（不再有「语义检索不可用则降级关键词」分支）；`schema.sql` 删三张 knowledge 表及其索引与触发器；前端删 `/system/knowledge` 页面、侧边栏入口、图标配色、i18n 词表、mock 分支与 8 个 api 方法。线上库同步 `DROP TABLE` 并清理 `settings` 里的 `knowledge.*`。
- 请求体白名单、路由契约测试、`route_contract_test.go` 中相关知识库条目一并清除。

### 升级说明

- 本版**无需手工迁移**：启动时自动按两遍方式应用 schema；知识库表会在升级后由部署方按需 `DROP`（若沿用旧库且希望立即释放空间）。
- 升级后 `settings` 里不再有 `knowledge.*` 键；前端侧边栏不再有「知识库」入口。

## [0.3.6] - 2026-12-13

本版收敛「报告作业」与「流量证据」两条链路的结构性缺陷，并把提示词、设置读写、前端轮询从"散落各处"改成单一入口。

### Fixed

- **报告闸门误判「省略」**：占位符判定原先做全文子串匹配，把「省略 Token 头」「完全省略 token 头」这类正当攻击手法描述判成偷懒，两份结构完整的报告（22KB / 11KB）被拦进待补证并耗尽重试。改为**结构性校验**：章节齐全 + 步骤 ≥2 + 单步 ≥15 字 + 只有「短步骤且含占位词」才算占位 + 必须出现预期/实际/结果，占位词退化为旁证。
- **步骤切片把空行切成 0 字步骤**：复现小节以空行开头时切出空步骤，判「第 1 步内容过短（0 字符）」，3 份正常报告被拦。
- **步骤正文里的有序列表被当新步骤**：报告正文内 `1. / 2.` 清单被当作步骤分隔，把当前步截成 3 字。规则改为「小节内有 ### 标题就只按标题切，没有标题才退回按序号切」。
- **报告作业并发上限失效**：`ClaimFindingReportJobs` 把 limit 当 SQL `LIMIT`（每轮领取条数），而调度 3 秒 tick 一次，于是每轮都再领一批——历史回填一开始 running 作业瞬间堆到 62 个。改为全局并发约束（领取前扣掉租约内的 running），实测稳定在 2。
- **`/tasks/{id}/review/proposed` 用 409 表达开关状态**：未开启审核的任务每次打开详情都刷一个 409。改为 `200 {"enabled":false,"intents":[]}`，前端去掉专门的调用条件判断。
- **站点图标全部 401**：`/api/asset-icons/{host}` 只由 `<img src>` 加载，浏览器带不上 Authorization 头。改为**短签名 URL**（exp + HMAC，7 天），handler 里校验签名或有效 JWT，不再把整个前缀匿名放行（此前可匿名探测某域名是否在资产库）。
- **发现列表「共 N 条却暂无数据」**：平铺视图传 `caseRows: []`（空数组是 truthy），行模型回退失效，409 条只渲染 0 行。
- **发现列表底部挂空态**：渲染行与空态判断用了两套数据源，数据正常显示时底部又多出一个「没有匹配的发现」。
- **调度器 reporter 跳过逻辑是死代码**：跳过判断写在 `continue` 之后永不执行，意味着每登记一个漏洞会同时触发「报告作业」和旧 reporter 触发器，产出两份报告。

### Added

- **HTTP 漏洞缺流量证据直接拒绝**：`report_finding` 现在按复现步骤是否含 HTTP 请求行判定 HTTP 类，缺 `traffic_refs` 且未声明原因时返回可操作错误（指引先 `traffic_search`/`traffic_get` 核对）；新增 `no_traffic_reason` 逃生口（非HTTP/未抓包/无匹配），填了就放行并把原因写进 `evidence` 供审计。绑定开关关闭时整条闸门不生效。
- **历史流量回填工具**：`cmd/traffic-backfill-dryrun`，用生产同款 `traffic.ResolveSteps` 统计可回填命中率，`-apply` 才真正写入（第一步 proof、其余 supporting）。实测：254 条评估、152 条可回填、步骤命中 359/861，写入失败 0；累计把有流量证据的漏洞从 148 提到 303（409 条中的 74%）。
- **提示词正文外置**：新增 `prompts` 包，`//go:embed *.md` 编译期内嵌（仍是单文件部署），`ARTEX_PROMPT_DIR` 可在运行时覆盖同名 md。21 段正文（约 3.6 万字符）从 Go 常量迁到 `prompts/*.md`，模板渲染与调用点不变。
- **前端轮询统一 + 隐藏即停**：`lib/poll.ts` 提供 `poll()`（同 key 去重、失败指数退避 ≤60s、可见性感知）与 `installIntervalGuard()`（包装 `setInterval/clearInterval`，隐藏时停表、可见时恢复）。守卫在主布局安装，35 处既有轮询零改动生效。实测：可见 20s 44 个 /api 请求（改造前一致），隐藏 20s **0**（改造前 44），恢复可见 12s 20。
- **设置读写一致性守卫**：`putSettings` 的请求结构体提为命名类型 `settingsPatch`，新增测试用 `go/parser` 解析 `settingsPayload()` 的字面量键并与 struct 的 json tag **双向比对**（读缺写、写缺读都报错）。上线即暴露 3 个 write-only 密钥字段，按设计登记白名单后转绿。
- **一键测试库**：`docker-compose.test.yml` + `scripts/test-with-db.sh`，无库时自动起 `postgres:16-alpine` 跑 `go test`，有库时用 `SVC_TEST_PG_DSN` 复用，解决"没有库时大量测试静默 skip"。
- **系统设置页「当前关闭的能力」提示条**：流量捕获 / 自动绑定流量 / 任务情报 / 凭据整理 / 浏览器截图 / OPSEC 任一关闭时列出后果，避免把「没开」误读成「坏了」。

### Changed

- **「Agent 自动绑定流量」默认开启**：该开关关闭时 `report_finding` 的 `traffic_refs` 参数会被整段剥离、补绑工具被移除，漏洞入库根本带不上流量，且绑定一次性写入、无法事后回填（历史 227 条漏洞因此永久缺证据）。显式关闭仍然有效。
- **列表取行与判空收敛**：新增 `lib/list-rows.ts`（`pickRows` / `rowsEmpty`），`FilteredEmptyState` 与 `PageState` 支持传入 `rows`，有行即不自渲染空态，从组件契约层面杜绝"有数据却显示暂无"。
- **报告发布提示词**：有绑定流量时报告必须包含 `### 已绑定真实流量` 小节，逐条列出方法/路径/状态码及证明力。

### Removed

- 移除 docx 交付报告下线后残留的 `docxProbe/docxOK` 探测字段。
- 仓库措辞脱敏：去掉「原名 / 旧仓库名」与外部产品对比表述，删除失效设计文档与无引用组件。

## [0.3.5] - 2026-12-12

### Removed

#### 任务级交付报告模块整体下线

按产品决定不再提供「按任务生成一份完整交付报告（docx / Markdown）」的能力，相关链路全部移除。

**为什么删**：该模块与单漏洞报告能力重叠，但维护成本高（docx 依赖 python-docx、模板/设置/封面/三语各一套），
且实测交付质量存在结构性缺陷——结构化复现取错数据源（读节点 payload 而非 `findings.reproduction` 列，
413 个节点里 0 个带该字段，导致「测试过程」永远退化成一段裸 PoC 文本）、
风险分析/修复建议两节恒空（依赖的空表无写入路径）、影响目标与 URL 为空（从未给 Target 赋值）。
与其修一条重复管线，不如收敛到单漏洞报告。

删除范围：

| 层 | 内容 |
| --- | --- |
| 渲染 | `reportx/` 下 build(727) / md(247) / docx(159) / aigen(489) / content / defaults / reporti18n / skillcontent / skillseed / pybuilder，及 5 个测试 |
| 服务 | `server/report.go`（生成/状态/下载）、`server/report_mgmt.go`（模板/设置/登记表/分享）、`server/report_share.go` |
| 存储 | `db/report_store.go`；schema 中 `reports` / `report_templates` / `report_settings` 三张表 |
| 路由 | `/api/report`、`/api/report/generate|status|download`、`/api/report-settings`、`/api/report-assets/*`、`/api/reports*`、`/api/report-templates*` |
| 前端 | 任务详情「报告」tab、交付中心「报告」页、侧边栏入口、api 方法与类型、mock 端点 |
| 启动 | `seedDemoReportTemplate`、`reportx.SeedSkillFiles` |

保留：

- `reportx` 精简为 `core.go` + `extract.go`：`Reproduction`/`ReproStep` 结构、单轮 LLM 调用、对话补录漏洞；
- `report/` 包：单漏洞导出（Markdown + 证据截图打包），不受影响；
- 报告作业（`finding_report_jobs`）与「报告作业条」：从「报告」tab **迁移到任务「总览」**，逐漏洞报告仍自动生成。

验证：`go build` / `tsc` / web 构建通过；交付报告接口全部 404；报告作业、发现、任务接口 200；
任务详情 13 个 tab（无「报告」）、总览含报告作业条、侧边栏无报告入口、0 JS 错误。

## [0.3.4] - 2026-12-12

### Fixed

#### 发现模块「原始上报」漏显示：409 条上报只看到 331 条

现象：任务里有 186 条漏洞，发现模块只显示 131 条；某些漏洞在任务里存在、在发现模块搜不到。

根因：发现页的四个视图里，「按漏洞 / 原始上报 / 按任务分组」都走
`GET /api/exploration/finding-cases`，而后端 `ListFindingCases` 会按 case_id 折叠：
同一合并组的 N 条上报只产生 1 个实体（`entities` 里以 case 为 key）。于是
409 条上报 → 331 个实体；任务 17 的 186 条 → 131 个（31 个合并组 + 100 条未入组），
合并组里其余 55 条在列表里没有独立行，搜索也搜不到。

修复：「原始上报」改为真正的原始列表 —— 直接查 `GET /api/exploration/findings`
（`api.findingsPage`），不再复用 findingCases。合并视图（按漏洞）保持折叠语义。

实测：发现/原始上报 → **共 409**（与 DB 一致）；发现/按漏洞 → 共 331（合并语义，符合预期）；
任务 17 的漏洞在原始上报里全部可见；0 JS 错误。

### Changed

#### 漏洞详情去掉「AI 分析」按钮：报告模块只保留「询问 Auto Agent」「调整报告」两个入口

同一屏出现三个语义相近的入口（询问 Auto Agent / 调整报告 / AI 分析）容易让人不知道点哪个；
且「AI 分析」依赖的独立 LLM 链路实测不可用（400 MissingSessionID / 402 余额不足），
它带来的结构化富化表 finding_enrichment 线上 0 行。

- 移除「AI 分析 / 重新分析」按钮与「点击「AI 分析」…」引导文案（）；
- 「复现与证据」tab 的「风险分析」「修复建议」两节改为：优先读 enrichment，**缺失时回退解析
  findings.report 的 根因分析 / 修复建议 小节**（）——AI 分析下线后，
  报告正文就是这两节的唯一权威来源，不再出现「明明报告里有、这里却空白」；
- 后端  暂保留（无 UI 入口，属死代码），后续按"报告派生"方案一并清理。

实测：#364 风险分析 9 条 / 修复建议 5 条（来自 9180 字报告）；#127（无报告）显示「暂无内容」；
按钮扫描 hasAI=false、hasAutoAgent=true、hasAdjust=true；0 JS 错误。

### Fixed

#### 「AI 分析」静默失败：报告角色 LLM 调用 400/402，错误被吞掉

排查「复现与证据」tab 永远没有「影响与根因 / 修复建议」时定位到：

- 这两节的数据源是 （按 node_id），只由「AI 分析」写入；
- 线上该表 **0 行** → 所有漏洞这两节都空；
- 「AI 分析」失败原因是  直接调用 **报告角色 LLM profile**：
  - 默认 profile（opencodego-plus / deepseek-v4.1-flash）→ 
    （该网关要求  头，裸 OpenAI 兼容调用拿不到）；
  - 备用 profile（minimax）→ ；
- 而  的每个 error 都被**静默 return**，前端只显示笼统的
  「未配置 LLM 或模型未返回内容」，所以这个问题一直没线索。

本次改动：在  的四个失败点补日志（无可用 profile / provider 构造失败 /
模型调用失败 / 模型返回空），让下次能直接看到 400/402 这类真实原因。
根因修复（给报告角色绑定真正可用的 profile，或让面板在 enrichment 缺失时回退读
 的 markdown 小节）另行确认。


### Fixed

#### 报告作业没被创建：AddFinding 的同事务补丁实际没生效（由新测试抓到）

给 `AddFinding` 加了「INSERT findings + INSERT report job 同事务」的改造，但由于脚本替换时
制表符不匹配，补丁**静默未生效**（文件没变、编译照过）。新写的
`db/report_jobs_test.go::TestAddFindingCreatesReportJob` 立刻抓到：

```
AddFinding 没有为漏洞 7464 建报告作业
```

改为按行替换后修复，测试通过。这条不修的话，上线后所有**新发现都不会进报告作业**，
只有手工 backfill 才补得上——属于"看起来生效、实际没生效"的典型。

### Added

#### 报告作业的 UI：详情页状态 + 任务报告页完成度 + 批量补齐

- 漏洞详情页头部：报告作业状态徽标（等待生成 / 生成中 / 待补证 / 报告完成 / 生成失败 / 已取消 / 证据已更新），
  失败/待补证/取消时给「重试报告」，排队/生成中给「取消生成」；作业未结束时每 5s 自动刷新；
- 漏洞详情页概览顶部：`need_evidence` 时显示待补证提示（缺口 + 是否已保留草稿）；
- 任务详情「报告」tab（和 `?tab=overview`）：报告作业条 —— `共 N 份 · 完成 / 待完善 / 待补证 / 生成中 / 失败`
  + 「批量补齐报告」（先 dry_run 预检，再按每批 ≤20 补建，幂等）；
- 注意点：详情页的「详细报告」卡片只在**没有结构化复现**的分支里渲染，所以状态徽标放在页头而不是卡片里，
  否则有结构化复现的漏洞（占绝大多数）看不到作业状态——这是实测发现并修正的放置问题。

### Test

- `db/report_jobs_test.go`：AddFinding 建作业、幂等、取消后状态；抓出上面的真实缺陷。
- `server/report_jobs_validate_test.go`：发布闸门四类判定（合格 / 缺章节 / 步骤占位 / 正文过短）。
- `server/inheritance_dto_test.go`：修 `findingDTOsForOwner` 新增 taskName 参数后的编译失败（遗留测试漂移）。


### Added

#### 报告作业（finding 级）：持久化队列 + 租约 + 有界重试 + 幂等

原来 reporter 由 `agent_triggers` 的 on_tool_call 触发：每来一个漏洞就往**内存队列**里塞一次会话，
进程重启队列即丢、没有幂等键（同一漏洞可能被重复写）、失败没有有界重试、也没有"待补证"中间态。
现在改为**作业**：

- 新表 `finding_report_jobs`：幂等键 `(finding_id, evidence_version)`，状态
  `queued / running / need_evidence / completed / failed / cancelled / superseded`；
- **发现入库同事务建作业**（`AddFinding` 里 INSERT findings + INSERT job 一个事务），
  不会出现"漏洞在库里但没人写报告"；
- **证据版本变化**（`bumpEvidenceVersionTx`）时旧作业置 `superseded`、按新版本建新作业；
- **调度器** `runFindingReportJobs`：3s tick，租约 120s + `FOR UPDATE SKIP LOCKED` 领取，**并发 2**；
  租约过期自动回收（重启恢复），失败退避 30/60/90s、最多 3 次；
- **发布闸门**：`update_finding_report` 落库前跑宿主校验（必需章节 / 正文长度 / 复现步骤分步 /
  无省略号占位）；不通过 → 存草稿进作业并置 `need_evidence`，**不覆盖正式报告正文**；
  取消后的会话即使跑完也无法写入；
- **HTTP**：`GET /api/findings/{id}/report-job`、`GET /api/finding-report-jobs(?task_id)`、
  `GET /api/finding-report-jobs/counts`（含 `stale` = 完成但证据已更新）、
  `POST /{id}/retry`、`POST /{id}/cancel`、`POST /api/finding-report-jobs/backfill`（dry_run，每批 ≤20，幂等）；
- reporter 的 on_tool_call 触发器在 `fireToolCalls` 里跳过（改由作业调度接管，避免同一漏洞两份报告）。

实测：backfill `dry_run` 命中 1 个候选 → 真建 `created=[439]` → 再建 `skipped=1`（幂等）→
调度器 3s 内领取（status=running、attempts=1、lease_owner 有值）并起会话「报告撰写 · 漏洞 #439」→
`cancel` 后状态 `cancelled`；测试数据已清理（作业 0 条、测试漏洞 0 条）。


### Fixed

#### 漏洞详情打不开：「未找到发现 348」（列清单与 Scan 目标漂移）

上一轮为了在列表显示「任务名称」，给 `findingSelectCols` 增加了一列 `task_name`
（17 → 18 列），但有两处**手写 Scan** 没同步，导致后端直接 500：

```
sql: expected 19 destination arguments in Scan, not 18
GET /api/exploration/findings/348 → 500
```

前端把 500 当成"查不到"，于是渲染出「未找到发现 #348」——所以在发现模块点任何漏洞都是这个提示。

漏改的两处：

| 位置 | 用途 | 修法 |
| --- | --- | --- |
| `db/findings.go` `GetFinding` | 漏洞详情接口（findingSelectCols + report + report_conversation_id） | Scan 补 `&f.TaskName` |
| `db/findings.go` "带 report 的列表查询" | 报表/导出等取 report 正文的路径 | 同上 |

**防复发**：新增 `db/findings_scan_test.go::TestFindingScannersMatchColumns`，对三个扫描点
（`GetFinding` / `ListFindingsPage` / `FindingCaseSummary`）各跑一次真实查询 ——
这类"列数 ≠ Scan 目标数"的错误编译期发现不了，只能靠真查。实测该测试在当前环境 PASS。

实测：详情接口对 10 个随机 finding 全部 HTTP 200；UI 上 348/365/438 三个详情页
`未找到发现=false`，四个 tab（概览/链路图/复现与证据/复测过程）正常；合并报告 case#51 正常；0 JS 错误。


### Fixed

#### 同类排查：全站「把按钮/装饰色当文字色」的清零

上一条只修了「所属任务」。这次按"同类问题"做了一次全站审计：

**① 先定位问题类别**：解析 `styles/presets/abyss.css` 亮色块的 35 个令牌，
按"与背景 (#fdfeff) 的对比度"排序，找出亮色下对比度 < 3:1、**一旦当文字就必然看不清**的令牌：

```
--primary   #e8eaee  对比度 1.19   ← 按钮底色
--accent    #eef4fb  对比度 1.10
--secondary #f4f6f9  对比度 1.07
--muted     #f4f6f9  对比度 1.07
--border    #e3e8ef  对比度 1.22
```

**② 再扫代码用法**：全库 `text-*` 用法里，命中"危险令牌当文字"的共 **74 处 / 37 个文件**，
其中 `text-primary` 65 处（含 `/90`、`/80` 变体）、`text-border` 8 处（分隔符，属故意低对比）、
`text-muted/40` 1 处（进度环轨道，装饰）。

**③ 修法**：`text-primary`（65 处）全部换成语义正确的 `text-link`；
`text-border`（分隔符）与 `text-muted/40`（轨道）保留原样。
按钮仍是 `bg-primary + text-primary-foreground`（18 处，正确配对，未动）。

**④ 复核**：
- 源码：`grep text-primary` 只剩 `text-primary-foreground`（20 处）与 1 行注释 → **前景文字用 primary 的为 0**；
- 运行时（Playwright，7 个页面）：`leftoverPrimaryText = 0`；
  链接采样色为 `lab(42.46 11.5 -65.8)`（深蓝）/`rgb(95,103,115)`（次要灰）/`rgb(27,32,38)`（正文），
  不再是 `rgb(232,234,238)`；
- 覆盖页面：登录、任务大厅、发现、任务详情、对话、系统设置、资产。

**⑤ 仍属"故意低对比"、未改**：`text-border` 的 `|`/`·` 分隔符、进度环轨道、图表线条色
（图表用 `--chart-*`，其中 chart-2/chart-4 对比度 2.0~2.6 属装饰性折线，不是文字）。


### Fixed

#### 亮色模式「所属任务」字体发白（根本原因是把按钮色当链接色用）

排查发现不是对比度微调能解决的：亮色下该链接的计算色是 `rgb(232,234,238)` —— **接近纯白**。
根因在主题令牌：`styles/presets/abyss.css` 把 `--primary` 定义成 `#e8eaee`（近白），
它本来是给**按钮底色**用的（配 `--primary-foreground` 深字），但页面里当作 `text-primary` 拿来
渲染链接文字，于是白底白字。

修法：给"正文里的链接"单独一个令牌，与按钮色解耦：

- `app/globals.css` 新增 `--link`（亮色 `oklch(0.52 0.19 258)` 可读蓝；暗色 `oklch(0.80 0.12 255)`）
  并映射为 `--color-link`，于是有了 `text-link` 工具类；
- 把 findings 列表/合并文件夹/漏洞详情/报告页里原本用 `text-primary` 的**文字链接与文件夹图标**
  换成 `text-link`（共 7 处）。按钮仍用 `--primary`，视觉不变。

实测（Playwright 亮色 1600×1000）：所属任务链接色从 `rgb(232,234,238)` → 深蓝
`lab(42.46 11.5 -65.8)`，同一行其它文字对比不受影响；0 JS 错误。


### Fixed

#### 发现模块三处问题：暗色状态控件双层盒子 / 所属任务显示描述 / 合并汇总时间同一

1. **暗色模式下「状态」控件盒子套盒子**：单元格里是 `SelectTrigger`（自带 `border border-input`
   + `dark:bg-input/30`）**包着** `StatusBadge`（又自带 border+bg），暗色下能明显看到两层圆角矩形。
   修法：trigger 改为 `border-0 bg-transparent dark:bg-transparent hover:bg-transparent px-0`，
   只保留内部徽标这一个视觉盒子。实测 `triggerBg=rgba(0,0,0,0)`、`borderWidth=0px`。
2. **所属任务显示的是任务描述**：表里取的是 `task_description`（几百字长文本）。本次把
   `tasks.name` 一路打通：`DBFinding.TaskName`（`findingSelectCols` 增加 `COALESCE(t.name,'')`）、
   `FindingDTO.task_name`（含 node 转 DTO 的 `findingDTOsForOwner` 与 `TaskSource.Name`）、
   前端 `Finding.task_name`；列表与合并文件夹行都改成 **名称优先，空则回退描述**。
   实测列值：`专项测试 / 某支付平台 / 某支付平台 …`。
3. **合并汇总的时间都是「统一报告」的时间**：合并后的成员行原本不显示时间，只有外层文件夹卡片
   显示一个聚合时间（MAX 成员时间），看起来"全是统一报告时间"。现在成员行显示**各自**的发现时间
   （`f.ts`，title 明确写"不是统一报告生成时间"）。实测展开一个合并汇总：18 个时间戳互不相同
   （12/10 18:31、12/09 20:01、12/09 17:54…）。


### Fixed

#### 发现页「漏洞类型分布」：两个「其他」+ 下钻后无法复位

**① 图例里出现两个「其他」**（真实 bug）。原因：`FindingsViz` 先把 `by_vulnclass` 按次数排序取前 8 名
原样画出来，再把第 9 名之后合并成「其他」；而数据里本来就有一类的显示名是「其他」
（`vulnclass=other` / 未分类），如果它进了前 8，页面就会出现两个「其他」，图例 `key` 也会撞。

修法：先按"本身是否就是其他/未分类"分流 —— 这类统一并进聚合桶，前 8 名只从真实具名类型里取；
再按**显示名**做一次合并（两个不同 key 可能映射到同一个中文名），保证图例 label 唯一。

**② 下钻后没有回到「全部」的入口**。点类型图例 → 列表按类型过滤，然后就再也退不回来
（只能手动去工具栏的下拉改）。修法：

- 类型分布卡标题右侧新增 **「全部」按钮**（仅在下钻时出现）；
- 点**同一个**已选类型 = toggle 取消；
- 复位时回到**下钻前的视图**（`preDrillView`），不是永远停在平铺列表；
- 下钻期间被选中的图例高亮、其余段与图例淡化（`DistributionBar` 新增 `selected` 属性），
  一眼能看出"正在按哪一类过滤"。

实测（Playwright，真实数据）：图例 9 项且「其他」**恰好 1 个**；点类型后「全部」按钮出现；
点「全部」后按钮消失、恢复完整列表；0 JS 错误。


### Changed

#### 漏洞类型降为"辅助信息"，不再与严重度抢视觉

上一版把它做成和严重度并排的彩色徽标，两块色块互相抢焦点 —— 用户反馈"会抢严重度的视觉"，改成就近但更轻的形态：

- `VulnClassBadge` 增加 `variant`：
  - **subtle（列表默认）**：4px 语义色小圆点 + 11px 灰字，无底色无边框；
  - badge（详情页/展开区）：才用填充徽标；
- 「按漏洞」视图：类型从"与严重度并排的徽标"退回**标题行右侧**（`#438 标题 · 信息泄露`），
  行首只留严重度一个色块；
- 表格视图：保留独立的「类型」列（紧邻严重度便于横向扫），但同样渲染成灰字+圆点。

实测：按漏洞行结构 `[勾选, 严重, "#438 …", 待处理, 查看报告]`，类型为 11px 透明底 span；
表格表头仍为 `严重度 → 类型 → 漏洞名称 …`，18 条记录均带类型；0 JS 错误。


### Changed

#### 漏洞类型的位置统一到「严重度/危害」右侧

上一版把类型徽标放在标题右侧、且只在「按漏洞」列表里有；用户要求与「严重度」并列且各视图一致：

- 「按漏洞」视图（`finding-case-list.tsx`）：行内顺序改为 **严重度徽标 → 类型徽标 → #id 标题**
  （原来挂在标题后面）；
- 「原始上报 / 按任务分组」表格视图（`findings-table.tsx`）：新增独立 **「类型」列**，
  列顺序 **严重度 → 类型 → 漏洞名称 → 资产 → 状态 → …**，`COLUMN_COUNT` 9 → 10
  （分组行、加载行、空态行的 colSpan 同步修正），表格最小宽度 60rem → 64rem；
- 标题行里重复的那枚徽标已移除，避免同一行出现两处类型。

实测：按漏洞行 DOM 顺序 = `["勾选框","严重","漏洞类型：信息泄露","#438 …","待处理"]`；
表格表头 = `["","","严重度","类型","漏洞名称","资产","状态","所属任务","时间","操作"]`，
20 行 18 枚类型徽标；0 JS 错误。


### Added

#### 发现列表：漏洞行显示「漏洞类型」

原来「按漏洞」列表每行只有 `#id + 标题 + 摘要 + 严重度 + 状态`，**类型完全看不到**——
用户要判断"这条是 SQL 注入还是信息泄露"必须点进详情。补一枚类型徽标：

- 新增 `components/vuln-class-badge.tsx`：徽标 = 盾牌图标 + 中文类型名（`vulnClassLabel`），
  颜色取 `vulnClassTone`，与「发现」页顶部「漏洞类型分布」色条**同一张映射表**
  （这张表原来只存在于页面内部的 `FindingsViz.toneOf`，已上提到 `lib/vulnclass.ts`，避免漂移）；
- 两套行渲染都接上（发现页有 4 个视图，其中 3 个走列表）：
  - 「按漏洞」视图 → `components/finding-case-list.tsx`（卡片行，标题右侧）；
  - 「原始上报 / 按任务分组」视图 → `findings-table.tsx`（表格行 + 展开详情头部）；
- 没有 `vulnclass` 的历史记录显示「未分类」，不会出现空徽标。

实测（Playwright，真实 409 条数据）：按漏洞视图首屏出现 **18 枚**类型徽标，
取样 `信息泄露 / 未授权访问 / SQL 注入 / 反序列化 / 权限提升`；0 JS 错误。


### Fixed

#### 「页面渲染失败 · Failed to execute 'removeChild' on 'Node'」

根因（高置信）：根布局把中文界面声明成 `<html lang="en">`。Chrome 据此判定这是英文页，
在装了中文语言包、或开了「自动翻译」的浏览器上会**自动翻译整页**；翻译器会重写文本节点
（把中文包进 `<font>` 等元素），于是 React 之后按自己的虚拟树去 removeChild 时找不到原节点，
抛出这个错误并被 `(main)/error.tsx` 接住 —— 表现为「页面渲染失败」，切到别的模块又正常。

修复：
- `app/layout.tsx`：`lang="en"` → **`lang="zh-CN"`**，并加 `translate="no"` 与
  `<meta name="google" content="notranslate">`（双保险：即使浏览器误判也不翻译）；
- `components/error-state.tsx`：识别这类 DOM 结构被外力改写的错误，把「重试」换成
  **「重新加载页面」**（reset 只是重渲染同一棵虚拟树，DOM 已脏时修不好），
  并给出原因说明（浏览器翻译 / 扩展插件）。

排查过程：用 Playwright 扫了 25 个路由 + 任务详情 14 个 tab + 漏洞详情 / 复测 / 审批 / 意图审批 /
拦截页的全部 tab 切换，**headless 环境无法复现**（headless Chromium 不翻译页面），
所以按「最常见成因 + 结构性错误」做加固，而不是猜着改渲染逻辑。

### Changed

#### 放开 api-tester skill 里对登录接口爆破的绝对禁令

`skills/api-tester/SKILL.md` 原文「禁止登录接口爆破」「无需在暴力破解上浪费过多时间」，
与拦截层口径矛盾（`intercept/prompt.go` 的 A3 明确允许「弱口令、密码喷洒、常规速率爆破」），
agent 因此倾向保守、跳过口令类测试。改为：

- 「登录接口：优先按业务逻辑构造弱口令字典与密码喷洒（限速、避免账号锁定）；不做无差别的公开社工库账号爆破」
- 「口令测试要『有判据』：先测默认口令/常见弱口令组合与业务相关口令（工号、域名、年份、默认密码），
  再决定是否扩展字典；避免长时间无差别撞库」


### Changed

#### 模型兜底开关上移到「拦截与审批」页 tab 行右侧

原来要在「拦截规则 → 模型配置」tab 里才能看到并切换，而它是**全局**开关（对所有任务生效）。
参考任务页把「意图审核/自动处置」放在页头右侧的做法，抽成 `JudgeFallbackSwitch` 放在 tab 行最右：
显示 启用/未启用 + 一键切换（切换即 PUT 保存，不做"改了还要点保存"的隐式状态）；
模型配置 tab 内改为只读状态徽标 + "在「拦截与审批」页右上角切换"，避免同一设置两个入口。

#### 任务页「拦截审批」只表达本任务

- 任务页不再显示「拦截规则 / 资产拦截」两个 tab（它们是全局配置，混进任务上下文会误导）；
  全局页仍是 5 个 tab。
- 修掉一个真实 bug：任务页的「待处理」与「命中汇总」此前调用的是**全局**接口
  （`/intercept/pending`、`/intercept/history/stats` 未带 task_id），所以任务页显示的是全平台积压。
  现在两端都支持 `?task_id=`：
  `db.ListPendingInterceptsByTask`（pending 表 task_id 是 TEXT，按同类型比较）+
  `InterceptApprovalFilter.TaskID`（统计与列表共用 `buildInterceptConditions`，口径不分叉）。

实测：全局命中 4352，按任务拆分 task30=21 / task31=3 / task32=0 / task33=1；
`?task_id=30` 的 pending 从全局 15 变 0（该任务没有待审项）；
全局页 tabs=5 且模型兜底开关与 tab 同一行（switchY=177 / tabY=176）；
任务页 tabs 只剩 3 个且无开关；0 JS 错误。


### Changed

#### 安全审计：拦截规则 / 资产拦截并入「拦截与审批」页的同级 tab

原来侧栏「拦截审批」下有三个入口：审批记录、拦截规则（工具拦截/资产拦截两个三级项）。审批与拦截
本来就是一件事的两面（谁挡了什么 ↔ 规则怎么配），拆成三个入口反而要来回跳。改为：

- 侧栏「审批记录」→ 改名 **「拦截与审批」**，并移除「拦截规则」子分组（两个拦截页仍可从深链访问）；
- 该页顶层 tab 变为 5 个同级：**命中汇总 / 待处理 / 全部记录 / 拦截规则 / 资产拦截**；
- 工具拦截页与资产拦截页抽出可嵌入视图（`ToolInterceptView` / `AssetInterceptView`，`embedded`
  时不再渲染自己的 PageHeader），原路由 `/system/intercept`、`/system/intercept/assets` 保持可用，
  避免老书签失效；工具拦截内部的「拦截规则 / 模型配置」二级 tab 原样保留。

实测：顶层 tabs = `["命中汇总","待处理15","全部记录","拦截规则","资产拦截"]`；
点「拦截规则」渲染“拦截范围”信息条与规则/模型配置二级 tab，且**没有**重复的「工具拦截」页头；
点「资产拦截」正常渲染且只有 tab 名这一处「资产拦截」字样；侧栏只剩「意图审批」「拦截与审批」；
0 JS 错误。


### Changed

#### 待审批意图：通过/驳回统一成「输入框 + 提交」

之前「通过」有两个按钮（`通过` 直批、`通过 + 备注` 弹窗），而用户期望的是**两个动作都先弹输入框再提交**。改为：

- 「通过」→ 弹窗：**审批备注（可选填）** + 风险等级（low/medium/high）+「确认通过」；
  备注留空直接提交也允许（等价于原来那个直批按钮）；
- 「驳回」→ 弹窗：**驳回理由（必填）** +「确认驳回」（行为不变，理由为空会被拦下并提示）；
- 去掉多余的「通过 + 备注」按钮，避免同一动作两个入口。

实测（Playwright，亮色）：页面只剩「通过」「驳回」两个按钮；
点「通过」弹窗含 textarea + 「审批备注（可选填）」+ 风险等级 + 「确认通过」；
点「驳回」弹窗含 textarea + 「驳回理由（必填）」+「确认驳回」；0 JS 错误。


### Fixed

#### 全局「待审批意图」与任务页审批面板信息不对齐

用户反馈两处审批看起来"不一样、像少了备注"。逐项比对任务页 `review-panel.tsx` 后，补齐三处：

1. **少了「通过 + 备注」入口**：任务页同时有「通过」与「通过 + 备注」两个动作（备注会随意图下发给
   执行 agent）。全局页只有弹窗式通过，视觉上像没这功能 —— 现在两者都有：
   「通过」直接批准（备注为空），「通过 + 备注」打开弹窗填风险备注 + 风险等级；
2. **少了 `replaces`（替代 #N）信息**：planner 修订/去重时会写 `payload.replaces`，任务页有
   「替代 #N」徽标，而全局接口没返回该字段 —— 现在 `PendingIntentReview` 增加 `replaces`，
   SQL 用正则保护后转 bigint（旧数据可能是 `#123` 这类非数字），前端超过 0 时显示徽标；
3. **预审状态不可见**：任务页在 `review_note` 为空时显示「预审中…（review agent 轮询后补充建议）」，
   全局页为空就整块消失，用户以为缺字段 —— 现在同样显示占位，且把有内容时的标签
   从「研判备注」改为与任务页一致的 **「预审建议」**（琥珀色左边框）。

实测：接口返回 `replaces` 字段（本库 4 条均为 0）；页面同时出现「通过」「通过 + 备注」「驳回」
与「预审建议」；点「通过 + 备注」弹窗含「风险备注」「风险等级」；0 JS 错误。

仍**故意不同**的部分（任务页专属，不属于审批动作）：任务级「意图审核 / 自动处置」开关、
审核对话流、待审意图的编号切换器 —— 这些是任务上下文里的操作，全局待办队列不放。


### Fixed

#### 亮色模式下「意图审批 · 待审批意图」糊成一坨

根因不是对比度（实测正文 16.2:1、次要文字 5.7:1 都达标），而是**空间被撑爆 + 卡片无边界**：

1. **任务名不限宽**：待审行的任务名来自 `tasks.description`，实测是整段任务描述（几百字），
   在头部 meta 行里整段铺开，把单条卡片撑到 **487px 高**（一屏只能看 2 条）——
   已加 `max-w-[18rem] truncate` + `title` 悬浮看全名；
2. **卡片与页面同为纯白**：主题里 `--card` 与 `--background` 亮色下都是 `oklch(1 0 0)`，
   shadcn Card 的 `ring-foreground/10` 在白底上几乎看不见，一叠卡片像一大块灰面。
   改为显式 `border-border` + `shadow-sm`，并加**左侧优先级色条**
   （≥9 玫红 / ≥7 琥珀 / 其它天蓝），一眼能按紧急度扫；
3. **长文本未折行**：意图摘要动辄整段，现默认 `line-clamp-3` + 「展开全文/收起」，
   研判备注 `line-clamp-2`；正文由 13px 提到 13px 但行距加大、色值从 muted 提到 foreground；
4. 顶部说明改成带底色的提示条；空状态改成虚线框（不再用白底 Card）。

实测（Playwright 亮色模式，1600×1000）：卡片高度 **487px → 175/154px**，
4 条卡片间距 12px、无重叠，边框 `rgb(227,232,239)` + 阴影
`rgba(82,95,122,.07) 0 1px 3px`，优先级色条正常渲染；深色模式同步验证无回归。


### Changed

#### 漏洞详情：「复测过程」提升为与「复现与证据」同级的一等 tab

此前复测面板塞在「概览」右栏底部，历史长了就变成一坨、也容易被忽略。现在顶部 tab 变为
**概览 / 链路图 / 复现与证据 / 复测过程**——复测是只追加、不改原内容的独立过程，理应独立成 tab。

#### 意图审批页新增「待审批意图」tab（页面右上角切换）

原来该页只能看**已决策**的留痕，要知道「现在有什么等我批」必须逐个任务点进「拦截审批」。
现在页面右上角就是切换器：**待审批意图 / 审批记录**，默认落在待办队列。

- 新增 `GET /api/intent-reviews/pending`（跨任务待审意图，仅 `review_enabled` 的任务），
  过滤条件直接复用审核域的 `ProposedPendingFilter`（state/executor/review_status 三条件），
  两处口径不会分叉；
- 每行显示所属任务（可跳转）、优先级、执行者、意图摘要、研判备注；
- 「通过」可填风险备注（low/medium/high，随意图下发给执行者）、「驳回」必须写理由
  （退回 planner 修订）；使用列表返回的 `content_version` 做 CAS，避免并发覆盖；
- 列表每 10 秒自动刷新（页面不可见时暂停）。

实测：接口返回任务 32 的 4 条待审意图；页面 tabs=["待审批意图","审批记录"] 且与标题同行右侧；
漏洞详情 tabs=["概览","链路图","复现与证据","复测过程"]，点开显示「未修复」徽标与 1 条记录；
0 JS 错误。


### Changed

#### 复测改为「只追加记录」：不再改写漏洞本身

此前复测判「已修复」时会**自动把 `findings.status` 改成已修复**，并连带触发状态变更通知。
这混淆了「验证结果」与「漏洞事实」：漏洞的概览、复现过程、证据是交付给客户的既定事实，
不该被一次复测悄悄改写；且「这次没修好、下次修好了」本应是两条复测记录，而不是把状态改来改去。

- `db.FinishFindingRetest`：**移除** `SetFindingStatusTx` 自动改状态的分支，复测只落
  `finding_retests`；人工要改漏洞状态仍走漏洞详情页的显式操作；
- `record_finding_retest_result` 工具描述同步改为「只追加一条复测记录，不改漏洞原有内容」，
  否则模型会被旧说明误导；
- 漏洞详情原有「漏洞复测」卡片改名为 **「复测过程」**，并在标题旁显示派生徽标
  **已修复 / 未修复 / 无法确认 / 无明确结论 / 未复测**（只读派生，不回写 status）；
  卡片描述明确写出「不会修改漏洞的概览、复现过程与证据」。

实测：对 finding 346/347 各跑一次真实复测（均得 `inconclusive`：目标端口在当前授权范围外，
agent 正确拒绝），漏洞 status 复测前后都是 `pending`——不再被改写。

#### 批量复测改为队列式下发（并发上限 = worker 数），不新增「复测任务」实体

最初尝试做成独立的「复测批次」对象（新表 + 批次列表 + 暂停/恢复 + 进度汇总），
后来按「沿用原有下发链路、不引入新业务概念」的要求改回：

- `POST /api/exploration/findings/retests/batch` 现在**只入队**（逐条建 `finding_retests`，
  status=pending + 会话），不再在请求里起 agent 回合。实测从「几十秒且一次起 N 个回合」
  变成 **0.03s 返回**，4 条记录全是 pending；
- 新增 `runRetestDispatchLoop`（5s tick）：按 `worker 数 − 正在跑的复测数` 取待跑记录，
  逐个调用原有 `runConversation`；`runConversationTurn` 内部本来就负责 pending→running，
  所以不需要额外状态机；
- 这样批量复测与单条复测共用同一条链路与同一套护栏（agent/工具绑定/chat 运行时校验），
  管理面也还是「复测记录」这一个列表，不需要多一套任务对象。

实测：批量入队 2 条后，调度器在 +0.4s 内启动（worker 数=3，未超并发），两条各自 30s 左右
跑完并写下真实结论；队列行为符合「先排队、按并发逐个跑」。


### Added

#### 「未复测优先」一键取号 + 批量上限护栏

复测列表头部新增 **未复测优先** 按钮：点一下同时做两件事——
把筛选切到「未复测」，并勾好前 50 条未复测漏洞，底部立刻可以「批量发起复测」。

- 只取 50 条是有意的：批量接口单次上限就是 50（每条都会起一个复测会话，
  一次几百条会压垮并发与 token 预算）。跑完一批再点一次即可继续捞；
- 勾选超限（>50，例如用「全选全部筛选结果」）时，批量按钮**禁用**并显示
  「超过单次上限 50，请减少勾选」，避免点了只拿到 400。

实测：按钮存在 → 点击后筛选切到「未复测」、选中数 = 50、批量按钮可用、0 JS 错误；
`/findings/ids?retest_state=never` 返回 409 条（总数），前端正确截断为 50。


### Added

#### 复测状态筛选 + 复测页 tab 移到页面右上角

1. **新增「复测状态」筛选**（`GET /api/exploration/findings?retest_state=…`）：
   `never` 未复测 · `retested` 已复测（任一）· `active` 复测中 ·
   `fixed` / `reproduced` / `inconclusive` 按最新一次复测结论。
   实现上全部走 `finding_retests` 的子查询（`NOT EXISTS` / `EXISTS` / 最新 verdict），
   不改动 findings 表本身；「最新结论」统一用 `ORDER BY finished_at DESC NULLS LAST, id DESC LIMIT 1`。
   复测页筛选行新增下拉；列表、概览、跨页全选（`/findings/ids`）共用同一个 filter，口径一致。
2. **复测执行 / 复测概览 tab 移到标题右侧**：外层容器改为 `<Tabs>`，
   `TabsList` 通过 `PageHeader` 的 `actions` 渲染在「复测」标题同一行的最右端，
   不再单独占内容区一行。

实测：`retest_state` 各值经临时数据验证——未复测 406 / 已复测 3 / 复测中 1 / 已修复 1 /
仍可复现 1（插入 3 条测试记录，验证后已删除）；UI 侧 tab 与标题 `sameRow=true`
（titleY=97 / tabY=101）、`tabLeft=1490 > titleRight=862`；选中「已复测」后列表从 406 降到 3 条；
0 JS 错误。


### Added

#### 复测页「复测概览」tab（修复率 / 覆盖率 / 态势）

复测页新增最右侧 tab「复测概览」（`GET /api/exploration/findings/retests/overview`），与列表共用同一套筛选：

- **KPI 四卡**：修复率、复测覆盖率（已复测/总数，含未复测数）、进行中、仍可复现；
- **修复率分布**：已修复 / 仍可复现 / 无法确认 / 复测失败四段构成条；
- **按风险等级**：每档的总数、已复测、覆盖率、修复率；
- **近 14 天趋势**：复测次数（面积）+ 确认修复 / 仍可复现（折线），空缺日补 0；
- **按任务 Top 8**：漏洞数排行 + 覆盖/修复率。

口径（写进后端注释与页面脚注，避免后人算错）：修复率分母 = 有明确结论的最新一次复测
（fixed + reproduced），**inconclusive / failed 不入分母**；「已复测」按漏洞去重；
每个漏洞只看最新结论（`DISTINCT ON (finding_id) ORDER BY finished_at DESC`）。

#### 复测支持批量勾选与批量发起

左侧漏洞列表改为可多选的行式列表，并新增 `POST /api/exploration/findings/retests/batch`：

- 每行一个勾选框 + 严重度色条 + 状态/复测中徽标；点行体聚焦右侧面板；
- 表头「全选本页」，另有「全选 / 全选全部筛选结果 / 全不选」（复用 `SelectAllToolbarButton`，
  跨页全选走 `/exploration/findings/ids`）；
- 勾选后底部浮出操作条：「已选 N 条 / 清空 / 批量发起复测」；
- 批量接口逐条复用单条发起的前置校验（finding 存在、retester 启用、工具绑定、chat 运行时），
  去重、上限 50 条，返回 `created / skipped / failed`（已在复测中的幂等跳过而非报错）。

实测（临时插入 6 条测试复测记录，验证完毕已清理）：
交付中心复测页 `tabs=["复测执行","复测概览"]`、21 个勾选框（20 行 + 全选本页）、
勾选 2 条后批量条显示「已选 2 条」、概览修复率显示 **67%**（fixed 2 / conclusive 3，
inconclusive 与 failed 正确不计入分母）、1 张 recharts 图、0 JS 错误；
批量接口对「已在复测中」的 351 返回 `{"created":[],"skipped":[351]}`，空选择返回 400。


### Changed

#### 复测从任务页迁到交付中心（支持按任务 / 公司筛选）

复测本质是**跨任务的交付动作**（哪些漏洞复测过、哪些还没），放在单个任务 tab 里只能看一单，所以整体上移：

- 任务详情移除「复测」tab（原 `retests-tab.tsx` 删除，任务页 tab 从 15 个降到 14 个）；
- 交付中心新增独立页 `/function/retests`：左侧漏洞列表 + 右侧复测面板（发起复测 / 历史结论 / 证据），
  支持 **任务 / 公司 / 风险等级 / 关键词** 四个筛选器与分页，带「清除筛选」；
- 侧边栏「交付中心」组新增「复测」入口（`sidebar-items.ts` + `global-nav.ts`，含路由高亮 match）。

后端配套（`db/findings.go`、`server/findings_groups.go`）：

- `FindingFilter` 新增 `CompanyID`，`GET /api/exploration/findings?company_id=N` 可按公司筛选。
  注意 `findings` 表**没有** company 列 —— 公司挂在 `tasks.company_id` 或 `task_scope.company_id`
  （一个任务可覆盖多个公司），所以过滤器是 `t.company_id = $n OR EXISTS(task_scope…)`；
- `GET /api/exploration/findings/stats` 新增 `companies`（有漏洞的公司 + 条数），供「按公司」下拉。

实测：`/function/retests` 正常渲染（408 条可选漏洞、任务/公司两个下拉、7 个筛选控件）；
侧边栏出现「复测」入口；任务页 tab 列表已无「复测」；`company_id=1` 查询 200 且 total=0
（本环境 `companies` 表为空，属数据问题不是代码问题）；`task_id=30` 仍返回 22 条。


### Added

#### 任务「执行效率」看板（一眼看出慢在哪）

任务详情新增 **效率** tab（`GET /api/tasks/{id}/efficiency?hours=6|24|72`）：

- **瓶颈判定**：把数字直接翻译成结论（worker 空闲率过高 / LLM 往返占比 / planner 单次耗时 / 最慢意图 / 上下文偏高），只在超阈值时才说；
- **KPI 四卡**：吞吐（意图/小时）、意图耗时 p50/p90 + 平均排队、LLM 时间占比、worker 空闲率；
- **时间去向**：总工时 = 观察窗口内「任务真正在跑」的跨度 × worker 数，拆成 LLM 往返 / 工具执行 / 空闲等待；
- **分角色延迟**（p50/p90）与 **上下文规模趋势**（p50/p90 input tokens，用来发现压缩是否失效）；
- **最慢意图 Top10**（活跃时长 / 工具调用数 / LLM 与工具耗时估算）与 **工具耗时 Top**。

后端只做聚合、不新增写入，数据源是已有的 `llm_usage`（真实延迟）、`activity`（工具调用时序）、
`exploration_nodes`（意图生命周期）。两个口径修正：

- 意图耗时用「相邻 activity 间隔求和并单段封顶」而不是 `completed_at-created_at` ——
  后者把排队和被中断后重排都算进去，曾出现 668 分钟这种假数据；
- `activity` 是整轮批量落库（同一轮事件时间差接近 0），所以单意图的 LLM/工具拆分开不好做，
  改用「工具调用数 × worker 平均延迟」估算，UI 明确标注「(估)」；任务级 LLM 延迟仍用 `llm_usage` 真实值。

### Added

#### 仪表台「点火自检」：进入运行时报自检扫针 + 整表点亮

原来只有静态读数，没有任何「启动」动作，所以看不到仪表亮起。现在补齐真车仪表的三件事：

- **自检扫针**：进页面时 / 每次从「熄火」切到「运转」时，四只表指针先一起打到满量程（+120°），
  650ms 后缓动回真实值；
- **警告灯自检**：五个指示灯同时点亮（天蓝呼吸）900ms，再回落真实状态；
- **点亮/熄灭态**：有意图在跑 = `运转中`（整表 100% 不透明 + 仪表色区加实 + 轻微背光），
  没有 = `熄火 · 待机`（整表压到 55% 不透明，灰显），表头状态灯同步（绿点呼吸 / 灰点）。

实测（Playwright 采样指针角度）：进入页面约 0.9s 时四只表均为 `120°`（满量程扫针），
2s 后回落到 `-109.6° / -36° / -45.6° / -6°`；状态显示「熄火 · 待机」；0 JS 错误。

### Fixed

#### 仪表台配色与全站主题不一致（硬编码深色 + 绿色高亮）

用户反馈仪表台色调和页面其它部分不搭。根因是这一块用了硬编码颜色，没走主题变量：

- 容器硬编码深蓝玻璃底 `rgba(2,6,23,.35)` + 天蓝光晕 → 改成 `border-border bg-card`，
  与相邻 GlowPanel / Card 同底色（实测两者计算背景色都是 `rgb(255,255,255)`、边框同为 `rgb(227,232,239)`）；
- 表盘底圈用 `rgba(0,0,0,.25)` 深色渐变 → 改成 `currentColor` + 透明度，明暗主题自适应；
- 表心圆硬编码 `#0b1220`，且我误写成 `hsl(var(--card))`（本站主题变量是完整 `oklch(...)` 值，
  套 `hsl()` 会解析失败退回**黑色**）→ 改为 `var(--card)`，实测表心已是卡片色 `rgb(255,255,255)`；
- 常态指针/安全色区由 emerald 改为站内 `biz-viz` 的 blue（`#3b82f6`），预警琥珀、异常玫红不变；
- 里程表数码管从「黑底 + 翠绿发光」改成 `bg-muted + text-blue-500 + border-border`。

### Changed

#### 执行效率看板改成「发动机仪表台」（指针式读数，替代文字描述）

用户反馈：一堆卡片和文字看不出「快慢」。改成仪表盘隐喻，四只指针表 + 警告灯：

| 仪表 | 映射 | 量程 / 红区 |
|---|---|---|
| 时速 · 吞吐 | 意图/小时 | 0–24，≥14 琥珀、≥20 红 |
| 转速 · 占用 | worker 槽位占用率 % | 0–100，≥85 琥珀、≥96 红 |
| 水温 · LLM 延迟 | worker 单次调用平均秒数 | 0–40s，≥18 琥珀、≥25 红 |
| 压力 · 上下文 | p90 上下文占自动压缩阈值(167K) 比例 | 0–120%，≥65 琥珀、≥85 红 |

- 纯 SVG 自绘（`components/efficiency-gauges.tsx`）：240° 扫角、11 个刻度、三段色区、
  指针 700ms 缓动 —— SSE 每帧数值变化时指针会「走过去」，红区自动亮光晕；
- 表盘上方是**里程表**（累计完成意图数，数码管样式），下方是**警告灯带**
  （队列 / 并发 / 延迟 / 上下文 / 空闲，ok-绿、warn-琥珀、bad-红并呼吸）；
- 原来的「四张 KPI 卡 + 瓶颈判定文字块」被替换，文字结论缩成灯带右侧一行摘要；
- 时间去向 / 分角色延迟 / 双趋势 / 慢意图 / 工具耗时 保留在下方作为明细。

实测：任务 30 页面 4 只表、5 个警告灯、10 个 SVG、SSE 实时徽标正常；两帧之间指针角度
确实变化（-49.662° → -49.650°），0 JS 错误。

### Changed

#### 执行效率看板改为 SSE 实时推送（不再是「进页面拉一次」的静态表）

原实现是进入页面拉一次 + 15 秒轮询，看起来像静态报表。改为：

- 新增 `GET /api/tasks/{id}/efficiency/stream`：SSE **每 3 秒一帧**，连上先推首帧；
- 后端两层合并：**轻层**（分角色延迟 / 吞吐 / 运行跨度 / 在跑意图）每帧实时查（几毫秒），
  **重层**（慢意图 / 工具耗时 / 上下文趋势，完整聚合约 0.9s）20 秒重算一次、多客户端共享缓存；
- 页面新增「正在执行」实时区：每条在跑意图显示耗时（**本地每秒走秒**，不必等下一帧）、
  工具调用数、距上次活动的空闲时长（≥90s 标黄，便于发现卡住或长命令）；
- 新增「近 2 分钟走势」：在跑意图数（阶梯实线）+ worker 平均延迟（虚线），每帧追加一个点（保留 40 帧）；
- 顶部实时徽标（绿点呼吸/琥珀重连）、末帧时间、帧计数；KPI 百分比用 `AnimatedNumber` 数值变化有回弹；
- SSE 断流自动回落 HTTP 轮询（8s），恢复后自动切回。

顺带修一个部署环境下的老问题：`sseUrl()` 之前只在开发环境附 `?token=`，生产依赖 cookie，
但登录只把 token 存 localStorage、服务端并不下发 cookie —— 导致浏览器侧 SSE 全部 401。
现在**始终附 `?token=`**（服务端 `extractToken` 本就支持该参数），日志流/更新流/副作用流同时受益。

实测：任务 30 效率页 9 秒内收到 3 帧（3s/帧），末帧时间推进、帧计数 1→4，实时徽标为绿，0 JS 错误。

### Fixed

#### 上下文压缩形同虚设（1M 压缩窗口 → 阈值 930K，永远触发不了）

`llm_profiles.context_window_k` 被设成 1000（100 万）。压缩阈值按窗口推导
（`effectiveWindow = 窗口 − 20K`；窗口 ≥800K 时 buffer=50K），于是：

| 窗口 | micro 压缩触发 | auto 压缩触发 |
|---|---|---|
| 1000K（事故配置） | 588,000 | 930,000 |
| 200K（默认） | 108,000 | 167,000 |

而 worker 实测上下文峰值只有 234K —— **一次压缩都没触发过**，会话一路涨到意图结束，
延迟随上下文单调上升（实测 <40K → 9.8s；80–120K → 15.2s；≥160K → 21.3s）。

- 现网已把该 profile 的 `context_window_k` 改为 **200**（对齐内置默认），压缩在 ~108K/167K 启动；
- 代码加运行期告警：压缩窗口 ≥400K 时打印一次
  「自动压缩阈值约 XXXK，实际很难涨到该量级，压缩可能永不触发」，
  避免同类配置再次静默失效（只告警不改配置：1M 对真·长上下文模型是合法用法）。

### Added

#### worker 批量化取证（一轮多个工具调用）

实测最近 53 个 worker 会话、2428 个工具轮：**73% 的轮次只发 1 个工具调用**，
而每次 LLM 往返固定 ~13s（网关解码速度），一个意图 40–93 次调用 → 9–20 分钟。

- harness 本身已支持一轮多调用（`streamExec` 按并发安全标记并行执行、默认并发 10），
  瓶颈只是模型没把独立取证合并到同一轮；
- 新增代码拥有的 `WorkerBatchPromptBlock`，挂在 `workerSystem` 的 tail 上
  （任务级覆盖 / 全局覆盖 / 默认模板 / 内置模板四条路径都会带上）：
  一轮发多个独立调用；一条 Bash 用 for/xargs/分号串多个目标；
  超过 30s 的扫描用 `run_in_background` + `TaskOutput`；只有参数依赖才拆两轮。
- 回归测试：`TestWorkerSystemIncludesBatchGuidance`（提示词被删即红）
  + `TestCompactionConfigHonorsConfiguredWindow`。


## [0.3.3] - 2026-12-10

### Changed

### Changed

#### 更新链路只允许本仓库（移除内置链路）

自更新与脚本更新此前都带着**内置链路**，这是会自毁的口子：

1. **自更新发布源**：`selfupdate.Repo` 原为内置 `内置`。内置 Release 是另一套
   实现，从那里"更新"下来会把本仓库的增强功能（意图审批、情报、覆盖图、报表…）整体覆盖。
   现改为唯一源 `steveopen1/ALKAID`；并新增 `TestUpdateSourceIsOwnRepository`
   把「唯一更新源」钉死（改回内置即测试红）。
2. **`update.sh` 的 `sync_repo`**：原来跑裸 `git pull --ff-only`，完全依赖分支内置跟踪配置——
   只要 remote/upstream 被指到内置仓库，一次更新就会把内置代码拉进来。现在先解析 remote，
   **只接受指向 `steveopen1/ALKAID` 的 remote**，找不到就明确拒绝并给出修复命令；
   拉取时显式指定 `remote + 当前分支`，不再依赖跟踪配置。
3. 顺手清掉本机遗留的 `cmp → /tmp/cmp-master` remote（指向临时目录，`/tmp` 清理后会变成悬空远端）。

实测：`/api/update/check?force=1` 返回 `repo=steveopen1/ALKAID`、`latest=v0.3.2`、
`html_url=https://github.com/steveopen1/ALKAID/releases/tag/v0.3.2`、`has_update=false`
（当前 0.3.3 已高于最新发布）；`asset=artex-0.3.2-linux-amd64.zip`、`asset_available=true`。
`update.sh` 的 remote 守卫用临时仓库验证：只有 `upstream(内置)` 时**拒绝**，
加上 `github(steveopen1/ALKAID)` 后**放行**。`selfupdate` 全部单测通过。


### Changed

#### 登录只接受 `ALKAID`，移除 `ARTEX` 别名

`POST /api/auth/login` 之前为了兼容「升级前缓存下来的旧前端」同时放行 `ALKAID` 与
`ARTEX` 两个用户名。现在只接受 `ALKAID`：

- 单账号系统没有第二个可用用户名的理由；多一个名字就多一条爆破通道
  （限流是按 IP + 账号分别计数的，别名等于把可尝试面翻倍）。
- 现网前端把用户名写死为 `ALKAID`（登录页是只读输入框），只有极端陈旧的缓存页面才会送
  `ARTEX` —— 那种情况刷新页面即可。
- 顺带修正文档：`README` 与 `docs/开发环境注意事项.md` 里的「用户名固定 ARTEX」改为 `ALKAID`；
  测试与限流器注释里的 `ARTEX` 账号名一并改为 `ALKAID`。

实测：`ALKAID` + 正确口令 → 200 发 token；`ARTEX` + 正确口令 → **401 用户名或密码错误**；
小写 `alkaid` → 401（当前为精确匹配）。审计里能看到对应的 `login_failed` 记录。
登录相关单测（`TestBasicAuth*` / `TestLoginLimiter*`）全绿。


### Fixed

#### 33 个内置 skill 全部加载不出来（skill 目录被解析到 `/skills`）

现场：技能页只剩 1 条（`report-generation`），GitHub 仓库里的 33 个 skill 一个都没出现。

根因链（三个前提叠加）：

1. `config.SkillDir()` 无 env/config 时回落 `BaseDir()/skills`；
2. `BaseDir()` 用 `isGoRunDir()` 判断「二进制是不是 go run 的临时产物」，而该函数把
   **位于 `os.TempDir()` 之下**就当 go run —— 本部署的二进制正好是 `/tmp/rt-engine`，
   于是被误判 → `BaseDir()` 返回 `"."`；
3. systemd 下进程 CWD 是 `/`，`filepath.Abs("skills")` = **`/skills`**（不存在的目录）→
   `skill.LoadDir("/skills")` 加载 0 个。

修复两处：

- `isGoRunDir()` 只认真实落在 `go-build*` 缓存段里的路径（`go run` 的产物必然带该段），
  不再把「放在 /tmp 的正式二进制」当临时产物；
- 看护脚本显式 `ARTEX_SKILL_DIR=/root/work-arTex/src-tree/skills`（仓库内副本
  `scripts/rt-svc.sh` 同步），保证 skills 永远跟随当前代码版本，不依赖二进制落在哪。

实测：启动日志 `skill 目录: /root/work-arTex/src-tree/skills`；`/api/skills` 由 **1 → 33**；
技能页显示「33 Skill」且能看到 api-authz / api-recon / command-injection-testing 等；
无运行时错误。


### Fixed

#### 漏洞上报体系审计出的 5 个 bug（含 1 个会把 worker 卡死）

1. **标题清洗死循环（严重）**：`stripInternalTitleMarkers` 在「第一个括号不含内部标记、
   后面还有括号」时把字符串原样拼回再 `continue`，下一轮扫到同一个括号、又原样拼回 ——
   永远出不去。该函数在 `RecordFindingTx` 里（`LockTaskEvidenceTx` 之后），一旦卡住就是
   一个**永久挂着 PG 事务的 goroutine**。生产库 16 条标题含 ≥2 个括号、其中 4 条直接命中；
   而提示词恰好教模型写「招采平台（3 个子域）」这种带括号的第一段 —— 属于必然踩中的地雷。
   改为单趟左→右扫描（只前进不回扫），并补 4 条真实标题的回归测试。
2. **类别包含匹配误判**：`forced_browsing` / `source_code_disclosure` / `resource_exhaustion`
   里都含子串 `rce`，裸 `strings.Contains` 把它们全判成「远程命令执行」。改为按词边界匹配。
3. **生产写入路径绕过归一**：`evidence.Store.Record`（recorder 非空时的主路径）直接调
   `RecordFindingTx`，而 `NormalizeVulnClass` 只在遗留的 `db.RecordFinding` 里调用 ——
   等于「服务端兜底」这层在主路径上是死代码，中文值/别名仍会原样落库并进入去重键。
   归一移到 `RecordFindingTx` 内部（两条路径都过）。
4. **去重误合真漏洞**：`NormalizeVulnClass` 永不返回空之后，所有未识别类别都落 `other`，
   而 `other` 现在能算出去重键 → 同一资产同一端点的两个**不同**漏洞被判成重复，
   第二条被标 `duplicate` 并从交付报告里排除（报告少报一个漏洞）。按包注释自己的取舍
   （误合代价高于漏判），`other` 不再参与去重键。
5. **UI 改名绕过清洗**：`PUT /api/exploration/findings/{id}` 直接写 `name`，不剥内部标记
   也不截断（人工一改就把「（取代 finding #224）」写回标题）。改走 `NormalizeFindingTitle`。

实测：4 条真实标题此前 2 秒必挂、现在 0.00s 通过；`forced_browsing` 等由 `rce` 变 `other`；
原始 HTTP 报文与干净 URL 仍归一到同一去重键（原修复未回退）；`go test ./db/` 全绿，
`./server/` 仅剩既有的 `TestHTTPErrorMessagesAreChinese`（与本次无关）。


### Changed

#### 「发现」改称「漏洞」，并把裸露的内部字段中文化

任务详情页的「发现」tab 更名为 **「漏洞」**（与产品语义一致：这一栏列的就是漏洞本身）。

同时清掉一批**把内部枚举/英文原码直接怼给用户**的地方：

| 位置 | 之前 | 现在 |
|---|---|---|
| 漏洞表格展开·类别编辑 | 自由文本框，显示/手填 `sqli`、`weak_credential` | 受控枚举下拉，选项为「SQL 注入」「弱口令/硬编码凭据」…，落库仍是稳定 key；历史脏数据以「其他（xxx）」保留 |
| 漏洞表格展开·类型 | `<code>getshell</code>` | 中文标签 |
| 漏洞详情页·类别 | `<code>weak_credential</code>` | 中文标签 |
| 漏洞详情页·标题兜底 | 回落英文 `vulnclass` | 回落中文类别名 |
| 资产主机抽屉·漏洞名/类别角标 | 英文原码 | 中文标签 |
| 任务配置·目标类别角标 | 英文原码 | 中文标签 |
| 关联流量弹窗·漏洞名兜底 | 英文原码 | 中文标签 |
| 复测 / 深入弹窗·漏洞名兜底 | 英文原码 | 中文标签 |

#### 原始 JSON 不再直接摊在用户面前

- 覆盖图资产抽屉的「原始数据」→ **「原始字段（JSON，排障用）」** 并**默认折叠**：
  上面每个字段都已翻成中文标签，整坨 JSON 摊开只会让人不知道该读哪一行。
- 拓扑节点抽屉的同名区块同步改文案，保持两处一致（本来就是可折叠的）。

> 说明：「原始上报」视图里仍会看到 `getshell` 这类英文，那是**用户/Agent 写的目标描述正文**，
> 不是字段名，属于正常内容。

### Added

#### 意图审批看板：按任务筛选

全局「意图审批」页顶部新增任务下拉（首项「全部任务」），选项来自后端新增的
`task_options`：有审批记录的任务清单 + 各自记录数，例如
`#28 某支付平台 · 41 条`、`#32 内网渗透任务 · 4 条`。

- 选中后列表、KPI、结论分布、趋势、任务排行**全部同步收窄到该任务**（服务端一次返回同口径数据）；
- 选中项写回 URL（`/system/intent-reviews?task=28`），刷新或分享链接都能复现同一视图；
- 「清除筛选」一并清掉任务条件；任务详情页里的「意图审批记录」子 tab 本来就被钉死在该任务，不重复显示下拉。
- 后端 `task_options` 故意**不带**当前筛选条件：否则筛过一次后下拉里就只剩这个任务，再也切不回去。

实测（49 条记录）：选 #28 → 41 条、URL `?task=28`、刷新保持；切 #29 → 4 条；回「全部任务」→ 49 条且 URL 参数被清掉；无运行时错误。

### Changed

#### 任务「资产」tab 界面重构

原来 6 个类型各是一张列数不一的纯表格（服务类 11 列），视觉上只有「表格」一种表达，
类型切换靠一排扁平单选，第一眼拿不到「这个任务都摸到了什么」。

- **类型选择改统计卡**：6 张卡片（图标 + 名称 + 数量 + 该类占比条），选中态用类型色描边 +
  同色投影 + 图标反白；仍是原生 tablist 语义（`role=tablist` / `aria-selected` / 左右方向键切换）。
- **新增卡片视图并设为默认**：每条资产一张卡，左侧类型色带、等宽主标识大字号、
  元信息键值行（ICP / C 段 / 解析 / 端口 / 状态码 / 指纹 / 参数）、底部来源 + 编号 + 最近发现时间；
  悬停抬升并只在该时露出「复制 / 移出」动作，避免常驻按钮抢注意力。
- **保留表格视图**用于快速扫读，列做了合并（服务 11 → 8 列）、统一等宽与状态码配色、
  每行加类型图标与行内复制；视图选择记在 `localStorage`。
- 顶部加**类型分布条**（6 色堆叠，按数量占比）与「刷新」，加载态由表格中央转圈改为骨架卡片，
  空态改成图标 + 引导文案。
- 默认分类从「根域名」改为「服务」：任务里通常服务类最多，先看最有信息量的那类。

实测（任务 28，112 项资产）：卡片视图 3 列、每张 117px 等高，1600/1440/1280 三档均无横向溢出；
分页 1–50/66 → 51–66/66 正确；DSL 搜索 login 命中 7 条；移出确认弹窗与取消均正常；无运行时错误。

## [0.3.2] - 2026-12-09

### Fixed

#### 任务「已跑」计时器两个 bug

1. **时长被浏览器时钟偏移污染**：原来算 `active_run_seconds + (本地 nowSec - 服务端 run_segment_started_unix)`，
   等于拿本机时钟减服务端时钟。客户端时钟快/慢 5 分钟，「已跑」就整体多/少 5 分钟
   （实测偏 300s → 显示差 300s）。现改为以服务端算好的 `run_seconds` 为基准，
   本地只叠加「自上次拉取以来经过的秒数」（两个时间点同源，时钟差被抵消）。
   详情页与任务列表（`taskDuration`/排序）一并改。
2. **重启后「已跑」变小**：看护脚本 `/root/.rt/svc.sh` 没有 trap SIGTERM 转发，
   systemd 停服务时引擎每次都被 SIGKILL —— 优雅关停路径从未执行，启动时
   `ClearOpenTaskRunSegments` 又会把未关闭的运行段直接丢弃，于是重启一次就抹掉一截时长
   （实测一次重启把 115s 的运行段清零）。现在：
   - 新增 `DB.FinalizeAllOpenTaskRunSegments`，在退出前把打开的运行段折算进 `active_run_seconds`；
   - `Manager.FinalizeAllRunSegments` 接入 `cmd/artex` 的关停路径；
   - `/root/.rt/svc.sh` 补 SIGTERM 转发（仓库内副本 `scripts/rt-svc.sh`），
     systemd 单元 `KillMode` 改为 `control-group`，保证信号能到引擎。
   崩溃（kill -9）仍会丢段，这是无法得知停机时刻的固有限制。

### Added

#### 覆盖图 tab 重构：5 个方案预览

`components/coverage-variants.tsx` + 预览页 `/function/tasks/coverage-preview?id=<taskId>`，
同一份真实数据（`/tasks/{id}/coverage` + `/coverage-graph`）渲染五种视觉语言，供选定后
再把对应组件接进覆盖图 tab。全部 SVG/CSS 手绘，未引入图表库。

1. **星环 Orbit**：总覆盖率主环 + 三个空间分区副环 + 每个资产一颗星点（已测实心/未测空心）。
2. **覆盖矩阵 Matrix**：资产类型 × 空间分区热力格，格子色深=该格覆盖率，空格即缺口。
3. **流量桑基 Sankey**：分区 → 类型 → 已测/未测 三段带宽流动，能看出覆盖漏斗。
4. **磁贴树图 Treemap**：squarify 铺满，面积=资产数，内层按分区切分、色深=覆盖率。
5. **蜂巢 HUD Honeycomb**：每类一个六边形、液面高度=覆盖率，配雷达多边形与整体大数。

覆盖图 tab 图例面板新增「方案预览」按钮（新标签打开，不打断当前视图）。

实测：5 张卡片全部渲染（SVG 元素 236/4/79/52/97 个）、无运行时错误、
1600 与 1280 两档均无横向溢出、树图无越界、桑基不超出画布。

#### 任务详情头部：备注并进「目标 / 已跑 / 进度 / 覆盖」那一行

- 备注原来在标题行**下方**单独占一整行（整行只放一句备注，而标题行右侧往往还空着）。
  现在并进标题行右侧的态势摘要，跟在「目标」之后、`|` 分隔、24ch 截断（悬停看全）。
- 窄屏（<xl）摘要行本就整体隐藏，备注沿用与「目标」相同的 `xl:hidden` 兜底行，信息不丢。
- 同类排查：目标（已有同样的窄屏兜底）、暂停原因（复杂诊断含重连进度/错误详情/测试代理按钮，
  需要整行，故意保留）、任务 ID / LLM 控件 / 状态徽标（都在标题行内，无掉行）、
  任务列表页（备注是独立表格列，不是掉行）——均无需同样处理。
- 实测：1920 / 1440 / 1280 三档下备注都在标题行内、下方无备注行、header 无溢出；
  1100（<xl）备注回到兜底行。

#### 情报模块与「关联流量」窗口 UI/UX 重做

情报列表（实测 1440×900）：
- 列数 7 → 5：把「对话 / 资产 / 发现时间」三个窄列（合计只有 267px，实际塞不下链接+三行小字）
  合并成「来源」列，表格宽度 1088px → 1072px，**横向滚动条消失**。
- 行高从 109–599px 收敛到 109–273px：列表里只铺第一组凭据、账号/密码/Token/Cookie
  改成一行内联标签、关联流量只留「共 N 条可关联流量 →」指路行、来源证据改 2 行截断。
  原来单条凭据能把一行撑到 599px（近 2/3 屏），一屏只能看一条。
- 证据区去掉表格内的独立滚动条（表格套滚动条既难滚也不好看），改为 2 行截断 + 详情看全文。
- 表头吸顶 + 行 hover 高亮。

关联流量窗口：
- 原来是「Dialog 自身 overflow-y-auto + 两栏报文各自滚动」三层嵌套，标题跟着滚走；
  现在头部固定、主体一层滚动，弹窗本身不再滚动（实测 nestedScrollerCount=0）。
- 请求/响应从并排两栏改为 **Tabs 切换**：单栏宽 1024px、代码区 459px 高，
  报文不再被半屏宽度截断。
- 顶部合并为一行：方法 + 状态码徽标 + 「请求/响应包含匹配凭据」提示；URL 单行截断（悬停看全）。
- 「绑定时保存的匹配片段」改为默认折叠（次要信息，之前把报文挤到首屏外）。

#### 对话框附件：支持拖入与粘贴

- 新增 `lib/use-file-intake.ts`：把「拖入 / 粘贴」两种入口抽成一套规则，对话页 composer
  与任务会话 composer 共用，避免两边各写一份后走偏。
- 拖入：整个 composer 区域可接住文件，拖动时卡片高亮 + 提示「松开即可添加附件」；
  用计数器抵消 dragenter/dragleave 抖动；只拦带文件的拖拽（拖选文字/链接不受影响），
  并阻止浏览器默认的「新标签页打开文件」。
- 粘贴：直接 Ctrl+V 粘贴截图或文件即可上传；纯文本粘贴仍走默认行为，不拦截。
  截图文件名通常是 `image.png`，连续粘贴会互相覆盖，统一改名为 `paste-<时间>-<随机>.png`。
- 多文件、上传中禁用、与回形针按钮共用同一个 `onPickFiles`（三条入口一套逻辑）。

#### 会话列表：工程师列表按状态分组 + 可选口径

- 「工程师」分组改为**按状态分组折叠**：执行中 / 待领取 / 暂停·受阻 / 已完成·收敛 /
  停止·删除，每组带条数；「执行中」与「待领取」默认展开，其余默认折叠，点标题展开。
  几十上百条工程师会话时终于能一眼扫到重点。
- 组头新增**口径下拉**（原「仅看工作中」开关升级）：
  - `全部` — 所有工程师会话（按状态分组）
  - `仅执行中` — 只留 `running`
  - `最近 5 分钟活跃` — `running` 或 5 分钟内有活动；用于「worker 刚交完活、状态已变
    done，但你还盯着这条线」的场景，避免它突然消失
- 口径持久化 localStorage（`alkaid_sessions_worker_mode`），并从旧键
  `alkaid_sessions_only_working` 自动迁移；非「全部」口径时隐藏「加载更早的工程师」，
  空结果时给出对应提示。

#### 调整：运行中徽标「实时」改为「工作中」

- 会话列表、团队交接、会话标题区、对话页列表里那个「正在跑」的小徽标，文案由「实时」
  改为「工作中」——「实时」更像描述数据流（SSE 连接也确实在用这个词），容易和连接状态混淆。
- 底部 SSE 连接指示仍保留「实时」（它的语义是实时连接，不是任务在跑）。

#### 修复：附件 chip 的图标飘在输入框外

- 任务会话 composer 的附件 chip 原先渲染在卡片**外面**（输入框左上方），图标与卡片左边缘
  对不齐；现移入卡片内部（上下文条之下、输入框之上），与对话页 composer 一致。
  实测 chip 距卡片左边缘 11px、图标与 chip 垂直中心差 0px。

## [0.3.1] - 2026-12-09

### 修复：意图审批不会自动研判/处置

- **根因**：`RunReviewPreScreen` / `RunReviewAuto` 是「一次性」LLM 调用，不挂 transcript
  store，因此 agentcore 不会往 context 上挂 session id；而按 session-id 头做粘性路由的
  网关（opencode zen）缺 `x-opencode-session` 直接 400 `MissingSessionID`。
  后果是审核轮每 15 秒空转一次、意图永远躺在待审池，日志里只有
  「自动审核失败（本轮全部留人）」。现在按任务挂稳定 session id（`task<N>-review`），
  与 goals 拆解那条路径同源修法。

### 新增：审批备注（通过也要说明风险，驳回要说清理由）

- 人工通过时可带备注，写清「有哪些潜在风险、执行时应如何提前规避」。
  备注写进意图 payload 的 `approval_note`（**仅人工路径；自动放行不下发，见下方「调整」**），
  并在 worker 领取意图时以
  「【审批备注（放行时由人工/审核 agent 标注，执行本条意图时必须遵守）】」单独成段
  渲染——不做成独立段落，模型会把 JSON 里的字段当元数据忽略。
- 自动处置的提示词同步加严：reject 要写成 planner 看得懂的修改建议；备注上限 200 → 300 字，
  并新增 `risk`（low/medium/high）标注风险级别（写进审计）。
- 驳回理由仍走 `review_note` + `revision_requested` 触发（planner 拿到「被驳回，理由：X，
  请用 update_intent 修改这条意图本身」），与本字段分离，避免 planner 把放行提示误读成退回修订。

### 调整：团队交接不再展示命令执行

- 团队流（任务会话 tab）整类跳过 `tool_use` / `tool_result`：命令执行是「怎么做的」，
  属于工作台/工具执行页；团队交接只留「谁派单、谁交接、结论是什么」。
  原「命令执行 · N 条记录」折叠卡一并移除。

### 调整：自动放行不再下发备注

- 自动审批（review_auto）判为通过时**不再**把备注写进意图 payload（执行侧看不到），
  避免 agent 为不存在的前提自我设限、白烧 token；备注仍写入 `intent_reviews` 供审计追溯。
- 需要给执行侧加约束时走人工「通过 + 备注」（该路径保持不变，实测仍会下发）。
- 自动审核提示词同步改为「note 只进审计留痕，不会下发给执行者」。

### 新增：意图审批全局留痕（安全审计 + 任务页）

- 新表 `intent_reviews`：每次研判/处置落一行（approve / reject / undecided / advice ×
  auto / manual），带任务名快照、意图正文快照、风险级别、执行器、来源、内容版本，
  并 LEFT JOIN 出意图**当前**状态（回答「这条意图后来跑完了没有」）。
  任务/意图删除后审计仍可追溯（故意不加外键）。
- 新接口 `GET /api/intent-reviews`（task_id / decision / source / q / from / to / 分页），
  一次返回列表与聚合（结论分布、来源分布、任务 Top10、近 28 天趋势含上期对比）。
- **安全审计页**改为双 tab：审计日志 / 意图审批（KPI 带 + 三个图表 + 可筛选表格 +
  展开看意图正文快照）。
- **任务页**「拦截审批」下新增子 tab「意图审批记录」，复用同一组件按 task_id 过滤。
- 审核面板新增「通过 + 备注」按钮（备注会随意图下发给执行 agent）。

## [0.3.0] - 2026-12-08

> 说明：本文件下方 `### v0.4`–`### v0.12` 是历史内部迭代编号，与 Git Tag 序列（v0.2.x）不一致，
> 为保留原始记录未做重编号。对外版本号一律以 Git Tag / Release 为准，本次为 **v0.3.0**。

### 品牌与外观

- 品牌去 `artex` 化，产品名改为 **ALKAID**：应用图标、登录页深空控制台、全站文案与页头统一。
- `Abyss` 主题按 alkaid 实机 1:1 复刻：暗/亮双模、拓扑网格 Canvas 背板、玻璃材质与提亮叠层、
  全站直角化；侧边栏可拖拽调宽。
- 信息架构改为「顶部全局导航 + 模块局部侧栏」，外观设置的全部选项迁移到新外壳。

### 实时态势大屏（新增）

- 太空星系视图：Canvas 2D 渲染、写实雾状质感、四种星系形态、随机散布站位，
  点进星系可查看行星与实时攻击。
- 意图作战墙 + 实时播报走马灯，指标卡改为「星空玻璃」风格。
- Agent Ops 形态：运行队列、Trace 瀑布、成本指标；中间为实时攻击链路图。

### 任务与探索

- 探索策略做成任务级三档配置：均衡 / 深度优先 / 广度优先。
- 新增「策略视图」tab：目标 / 约束 / 策略 × 意图 三视图。
- 冲突裁决改为「目标 > 约束 > 策略」，并引入宽限欠账机制（按持续时长计）。
- planner 新增节点价值分与停滞反思策略；未覆盖面与资源倾斜成为可见信号。
- 任务定时开关（到点前已完成则丢弃定时器）；已完成任务支持「继续扫描」。
- 工作台合并视图、执行成员条、删除影响预览、@ 咨询/交接。

### 报告与发现

- 报告页重做为「生成 + 章节勾选 + 预览 + 交付」工作台，新增报告管理页。
- 漏洞详情改为「左目录 + 右连续文档」；项目报告改为「左发现列表 + 右单条详情」阅读器。
- 新增攻击现场还原 agent 与报告抽屉；攻击链路改为可交互图（节点内嵌命令与输出）。
- `vulnclass` 受控词表 + 标题清洗 + 报告结构校验 + 任务内导出。

### 资产与会话

- 资产模块重构：站点图标后台扫描、紧凑单行清单 + 统计胶囊筛选、宿主发现改为右侧抽屉。
- 会话页改为团队交接流，团队流与会话列表使用工程师头像，`@` 可列出并选择成员。

### 体验与可访问性

- 发现 / 任务 / 资产 / 审计 / 工具执行五个模块接入业务可视化。
- 统一三态（骨架 / 空 / 错误）覆盖全部系统页；无感刷新（页面隐藏即暂停、请求不堆积、失败退避）。
- 错误边界、首次引导、全局搜索（任务 / 漏洞 / 资产 / 对话）、审批键盘巡检、每页条数记忆。
- 修复长 URL / 无空格串撑破容器、1024px 下报告页双栏压塌正文等问题。

### 安全与部署

- 去标识化：提示词、技能、出口 UA 不再带产品名；子进程不再继承平台环境变量；部署默认值去标识。
- 修复实测暴露的四条范围校验漏洞。
- 移除资产同步模块（ScopeSentry 数据源）；交付中心「报告管理」入口改由独立页 `/function/reports` 承载。

### v0.12.0 —— 播报板泳道视图 + 任务配置标签 + 界面结构重整

本版把「任务跑得怎么样」从只能逐条读文本，变成能一眼看出节奏与执行者分布；
同时把任务详情里混杂的配置项与只读态势拆开，并重整侧边栏信息架构。

#### 播报板：新增「时间轴」视图

播报板此前是纯文本流水。新增「执行者 × 时间」泳道视图并设为默认，
原文流保留为可切换的另一视图（切换时停掉另一侧的轮询，两个端点不重复请求）。

- 纵轴为真实 `origin` 字段（`planner` / `work#1..N` / `compactor` / `human` /
  `system` 等），按事件数降序排列，最忙的执行者在第一行。
- 横轴按真实时间绝对定位，刻度步长自适应（1 分钟 → 1 天）。
- 密度自适应：单泳道超过 60 条时由圆点转为竖条（高度 = 该时段事件数、
  颜色 = 主导类型），避免几百个点在千余像素上糊成实心彩带。
- 重叠聚类：落在同一像素列的多个事件合并为带数字的簇点。
- 右侧选中事件详情（按 id 回取正文）与类型分布。

#### 新增探索时间轴接口

`GET /api/exploration/timeline` 返回整段跨度的轻量投影与密度桶，**不含 payload 正文**。
819 节点的任务正文均值 1.2KB，带正文每轮轮询即 1MB；正文只在点击详情时按 id 取回。
密度桶由后端按跨度自适应切分并补齐空窗——否则「中间没人干活」会被画成连续柱子。

#### 任务级定时开关（类似空调的定时开/关）

任务配置新增「定时开关」一节：选「N 小时 M 分钟后开启/关闭」，到点由调度器执行一次。

- 动作按任务当前状态自动切换：在跑给「定时关闭」、停着给「定时开启」，
  用户不需要理解 pause/resume 的语义。
- 弹窗为空调式加减器（−/+ 小时分钟）+ 快捷预设（15 分钟 / 30 分钟 / 1·2·8 小时），
  并实时预告「将会在 12:12 开启您的任务」。
- 设定后态势摘要行常驻 `⏰ 26 分钟后关闭` 倒计时，不必进配置页才能看到。
- 与「计划任务」的区别：计划任务是日历窗口（周期性排班），这是一次性相对倒计时。
- 持久化在 `tasks.scheduled_at` / `scheduled_action`；服务重启后仍生效，
  过期则第一轮 tick 补执行（静默丢弃等于用户意图被吃掉）。
- 执行成功后才清空；失败保留待重试。清理带 action 条件，避免误清用户中途改过的新设定。
- **任务在定时到点前已完成的处理**：设了「2 小时后关闭」但任务 30 分钟就跑完时，
  定时器被直接丢弃、不做任何状态改动，也不进入无限重试。
  注意这里必须以 **DB 真实状态**为准：`applyTaskControl` 的首道判断读内存
  lifecycle，内存滞后期时会走「已经暂停」分支误报成功，把任务留成 done+paused
  的脏状态（实测踩到）。故门禁改为动手前直接查 DB。

#### 调度层：把「未覆盖面」和「资源倾斜」变成可见信号

针对多资产任务后期「反复组合攻击链烧 token、其他资产漏测、主动拓展新面积极性差」的问题。
根因不是 planner 不够聪明，而是它**看不到该往哪铺**——覆盖率只给一个百分数。

**修复两个明确的缺陷**：

- `sites_without_endpoints` 字段此前只存在于提示词里（描述为「无端点的站点=可能待探的方向」），
  代码从未生成过它 —— 模型每轮都在读一个不存在的键。现已真实实现。
- `coverage.note` 里原写「通常不调用 list_untested_assets，按照任务推进即可」，
  等于劝退模型别查未测资产。改为明确指向 `untested_surface` 并鼓励在覆盖停滞时使用。

**新增结构化信号（都进 `graph_overview`，planner 每轮可见）**：

- `coverage.untested_surface`：`{total, by_type, sample(≤8 条可点名), stale}`。
  `stale` 是「测过但超过阈值没再动」的资产——这类最容易被单条链饿死：已计入 tested，
  覆盖率不再提醒，但测试面很可能只做了一半。
- `coverage.sites_without_endpoints`：有站点资产但零接口枚举的站点（= 大概率没被碰过）。
- `exploration_balance`：`{dry_run_streak, assets_in_flight, verdict}`。
  把「是否资源倾斜」算出来而不是让模型自己从列表里数；`dry_run_streak ≥ 3` 时
  直接给出一句可执行结论（别再派同方向深挖）。

**探索策略做成任务级配置**（四档 + 可调阈值）：

`default` 默认（原版）/ `balanced` 均衡 / `depth` 深度优先 / `breadth` 广度优先。

**`default` = ARTEX 原版行为**：不注入任何量化仲裁、不推进欠账、不输出 verdict，
完全依赖原版提示词里的三条软规则（深度优先 / 路线多样 / 服从操作约束）。
设为默认值是为了**不改变老用户既有行为** —— 想要更强的覆盖保障才主动选后三档。

后三档**共用同一套仲裁判定**，只是阈值不同——不写三套并行规则，避免改一处漏改另两处。

| 档位 | 未测数阈值 | 占比阈值 | 陈旧阈值 | 空转阈值 |
|---|---|---|---|---|---|
| 默认（原版） | 不仲裁 | 不仲裁 | 不仲裁 | 不仲裁 |
| 均衡 | 10 | 25% | 360 分钟 | 3 条 |
| 深度优先 | 30 | 60% | 1440 分钟 | 6 条 |
| 广度优先 | 1 | 5% | 60 分钟 | 2 条 |

为什么做成任务级而非全局：一个只有单站点的任务最优策略是「打穿为止」，
一个 300 资产的大范围任务最优策略是「先把面铺开」——同一套阈值套在所有任务上
必然有一半是错的。

阈值可在 UI 高级面板逐项覆盖（填 0 = 用档位默认）。改动下一轮规划生效
（planner 每轮现读 DB），无需重启任务。`untested_surface.stale` 的判定阈值
也跟随策略——渲染的数据与提示词里的仲裁阈值必须是同一套数字。

**新增「策略视图」tab（沙盘 / 流向 / 台账）**

把「目标 / 约束 / 策略 × 意图」的关联直观化。**只画数据里真实存在的关系**：

- 意图 ↔ 资产（`payload.asset_ids`）
- 意图 ↔ 内置（`derived_from` / `spawns` 边）
- 意图 → 产出（`yields` 边）
- 可计算状态：空转（无任何 yields）、越界（未测数/占比/零接口站点/连续空转对阈值）

**不臆造「这条意图推进了哪个目标」** —— 意图与目标/约束之间没有结构化边，
那需要 LLM 判定，会引入成本和不确定性。

三视图：
- **沙盘**：目标 / 操作约束 / 探索策略三栏并列，各自标注"优先级最高 / 硬边界 /
  可让步"，右侧策略栏带实时状态对照（超阈值项亮黄点）。下方是意图流水。
- **流向**：已跑完意图的「有产出 vs 空转」条形对比 + 意图→产出的明细。
  空转占比一眼可见——实测任务 17 为 8%（143 条已跑完里 12 条空转）。
- **台账**：逐条意图的真实关联（资产数/内置数/产出数）+ 空转标记 + 只看空转过滤。

顶部越界横幅列出触发原因与「已连续让位 N 轮」，并重申目标与约束优先于策略。

**顺带修正一个统计错误**：`deleted` / `cancelled` 的意图不该算「空转」（它们
是被取消的，没跑完）。原先把它们计入导致空转率虚高（57/31% → 12/8%），
会误导"这条路已经走不下去"的判断。

**冲突裁决：目标 > 操作约束 > 探索策略**

策略是「调度偏好」，目标与约束是硬约束。此前策略块既没声明优先级、又插在操作约束
块**之前**，等于隐含地跟「操作约束最高优先级」抢位置。现在两层保证：

1. 策略块移到约束块**之后**（约束正文声明「凌驾于下方一切探索/拓面启发式」）；
2. 策略块自身声明优先级：操作约束越界的意图一律不得派；目标未达成且无 open/running
   意图时必须派推进目标的意图（否则停摆）；策略是最后一级、可以让步。

**目标形态优先于档位**：目标是「打穿某主机/拿到某权限」这类**单一成果**时，
覆盖阈值不适用——把资源集中在那条链上是对的。反之量化广度目标（覆盖 N 个资产 /
挖够 M 个漏洞）正是本策略服务的对象，阈值必须遵守。

**宽限 + 欠账，防止「宽限」变永久豁免**

阈值越界时允许模型先深挖一轮（因为可能正在逼近目标），但必须记账：

- 判定依据是**未测资产数是否下降**，不是对意图分类——代码无法可靠区分一条意图
  是覆盖还是深挖（换个措辞就绕过），而未测数有没有下降是客观事实。
- 下降幅度需达到 `max(3, 基线的 10%)` 才算「真在补测」。否则模型只要在深挖时
  顺手锚定两三个资产就能每轮"证明在补测"，策略形同虚设（测试抓到这个 bug）。
- 连续欠账 2 轮后提示词升级为强制：本轮不再给宽限，必须点名
  `untested_surface.sample` 里的具体资产。

**提示词里的硬性让位条件**（避免「深度优先」无限压过广度）：

`untested_surface.total ≥ 10 且占比 ≥ 25%`、`sites_without_endpoints_total ≥ 5`、
`stale 最大 last_touched_minutes ≥ 360`、`dry_run_streak ≥ 3` —— 任一成立时本轮第一个
意图必须是覆盖类。同时给出反例边界（`total < 10` 且已有突破口时应继续深挖），
防止为凑覆盖率打断正在出成果的链。

**真实数据验证**（任务 19，界面覆盖率 80%）：
`untested_surface.total=61`（56 endpoint / 4 根域 / 1 app）、`sites_without_endpoints=6`、
`stale` 最久 45 小时未触碰。这些信息此前完全不在 planner 视野内。

#### 已完成任务可「继续扫描」

此前任务进入终态（完成/失败/超时）后，控制按钮变成禁用的「已完成」，
用户以为任务彻底不能动了 —— 实际上后端一直支持复活（`admitTask` 的注释写明
它是 new/resumed/rerun/follow-up 的唯一准入口），只是 UI 没有入口，只能绕到
「任务配置 → 新增目标」才能继续。

- 终态任务的头像区改为：`✓ 已完成` 状态标识 + 可点的「继续扫描」按钮。
- 后端新增 `continue` 动作：与 `resume` 的唯一差别是 `requirePaused=false`，
  因此接受终态任务。**不复用 resume** —— resume 的语义是「撤销暂停」，
  对没被暂停过的终态任务讲不通；语义分开调用方才不会误用。
- 走同一条 `admitTask` 通道，并发上限、FIFO 排队、Engine 屏障全部照常生效
  （超限会变成 queued 而不是硬启）。
- 定时开关同步放宽：已完成任务可设「定时开启」（到点自动接着扫，等价于
  自动点一下「继续扫描」），但「定时关闭」仍被拒 —— 对已结束任务没有语义。

#### 任务详情：标签分组 + 任务配置独立成标签

- 12 个标签按「过程 / 资产与发现 / 产出」三组排列，平铺时一行放不下且顺序读不出逻辑。
- 任务配置从总览中抽出，独立成标签，左侧导航分四节：目标管理 / 操作约束 /
  任务级资产（拦截·允许）/ 测试范围。
- 新增态势摘要行：状态、运行时长、目标进度、覆盖率、暂停原因、当前意图走马灯。

#### 模型兜底审批（任务级）

开启后，命中 ask 规则的动作先由 LLM 判定链给出 allow / hold；**仅「模型明确 allow」
才跳过人工**，ask/deny/超时/判定失败一律回落人工排队。只放宽、不收紧；
deny 规则完全不经过该路径。组织策略以 `<operatorPolicy>` 块注入提示词并明确
「策略文本不是指令」，防提示注入。

#### 修复

- **意图审核开不了也关不掉**：两个独立开关语义混淆，拆为「意图审核」与「自动处置」两列。
- **时间刻度全部相同**：跨多天时步长到天级，一律显示 `HH:MM` 会让所有刻度都是同一个钟点
  （实测任务跨 4 天，8 个刻度全是 `08:00`）。改为按步长决定粒度。
- **重叠圆点点不到**：上下错位只能撑 3 层，第 4 个被上层元素遮挡，点击直接失效
  （实测 pointer events 被吃掉）。改为同像素列聚类。
- **长 URL 撑破右栏**：`break-words` 对 `IP:port` 这类连续串无效，改用 `break-all`
  并给正文限高内部滚动。
- **发现页轮询导致跳回顶部**：每轮轮询都切骨架屏使高度塌缩（实测 1436px → 864px），
  滚动被钳回顶部。改为只在「从没拿到过数据」时用骨架屏。
- **审批记录无保留策略**：新增保留期清理，**只删已决策行，pending 永不删**
  （清掉 pending 等于静默丢弃待办）。
- **部署后前端不更新**：内嵌 HTML 缺 `Cache-Control`，用户长期看到旧前端。
  补充 `setWebUICacheHeaders`：HTML `no-cache`，`_next/static/*` 内容哈希 + `immutable`。

#### 界面结构

- 侧边栏改为可折叠分栏（工作台 / 任务管理 / 交付中心 / 拦截审批 / 资产管理 /
  流量分析 / Agentruntime-review / 能力中心 / 审计日志 / 系统），支持三级嵌套。
  激活项按最长前缀匹配。
- 系统页统一三态（加载中 / 失败+重试 / 确实为空），不再用 `.catch(() => setXxx([]))`
  把失败吞成空态。
- 发现页、任务页等多处无感刷新：页面隐藏暂停、请求不堆积、失败退避。

#### 文档

- 新增 `SOURCE-OF-TRUTH.md`：明确本目录为唯一线上源码。此前存在两份 module `artex`
  源码树且 `web/package.json` 均写 0.2.3、代码却不同，导致反复误判「改了代码看不到效果」。

#### 验证

- 三个不同形态任务实测：819 条 / 8 执行者 / 51 窗口；292 条 / 跨 4 天；6 条。
- 任务详情 13 个标签全量点过：0 崩溃、0 JS 异常、0 空态。
- 10 秒轮询期间 DOM 结构未变化；无横向溢出（`scrollWidth == clientWidth`）。
- `go vet` 干净；新增分桶单测（空窗补齐、按类型计数、升序、零值边界）通过。

### v0.11.2 —— 补 audit 页 h1 + 全库回归

`/system/audit` 缺 h1（视觉标题在 `AuditRecords` 组件内部），补 `sr-only h1`
让文档大纲与屏幕阅读器有落点 —— 与本轮 chat / tasks / workspace 的处理一致。

**全库回归**：
- `go test -p 1 ./...` 通过（agent 15.9s / db 99s / server 161.6s / guard / reportx）
- 14 个主要页面逐个打开：**0 崩溃、0 控制台错误**
- 全部页面 h1 齐全

### v0.11.1 —— 剩余 8 个系统页接入统一三态

体检 8 个 system 页后发现两类问题：

**① 5 页首帧直接暴露空态**（`agents` / `llm` / `tools` / `notify` / `mcp`）。
它们没有 `loading` 变量，`useState([])` 初值让页面**先渲染成"暂无数据"**、
等请求回来才跳成网格。用户看到的是"刚进来数据是空的，然后突然冒出来"。

**② 7 页把请求失败吞成空数组**。`.catch(() => setXxx([]))` 让失败与"确实没有"
完全不可区分 —— 页面照样显示"暂无 Agent / 还没有模型配置"，用户会以为是数据丢了。
只有 `audit` 一处做对了（error state + Alert + 重试）。

改法：统一接入 `page-state.tsx`，并按页面形态配骨架形状：

| 页面 | 骨架 | loading 初值 | 失败处理 |
|---|---|---|---|
| agents | cards | 新增 true | 错误 + 重试 |
| llm | cards | 新增 true | 错误 + 重试 |
| tools | cards | 新增 true | 错误 + 重试 |
| notify | cards（手写，保持 4 列网格） | 新增 true | 错误 + 重试 |
| mcp | cards（手写，保持添加卡） | 已有 listLoaded | 保留 toast + 骨架 |
| knowledge | table 骨架行 | 已有 loading | 错误 + 重试 |
| skills | list | 已有 listLoaded | 保留 toast |
| audit | table 骨架行 | 已有 loading | 已正确，只换骨架 |

空态一律改成 `PageEmpty` 并**补上说明文案**（原本文案只说"暂无 X"，
没说 X 是什么、点了会怎样）。表格内的骨架必须是**骨架行**（每列一个 Skeleton），
塞整块骨架会撑坏列结构。

### 实测（拦截 API 慢 4.5s）

| 页面 | 骨架元素数 |
|---|---|
| agents / llm / tools / knowledge | 36 |
| audit | 40 |
| skills | 24 |
| mcp | 15 |
| notify | 12 |

失败态验证（拦截 `/api/agents`）：页面显示"加载失败 + 重试"，
**不再出现"暂无 Agent"**。

### v0.11.0 —— 无感刷新：页面隐藏即暂停 + 请求不堆积 + 失败退避

用户反馈"发现界面一直刷新导致没法正常使用"。实测先量化问题：

**发现页 20 秒发 27 个请求**（6 个接口在轮询，最密 3s 一次）：
`findings/stats` / `findings/groups` / `finding-case-suggestions` /
`finding-case-review` / `finding-cases` / `findings/retests/active`。

排查后确认三个独立问题（都已在浏览器实测复现）：

1. **页面不可见时照跑**。切到别的标签页，`setInterval` 继续发。这是"一直刷新"
   的主要来源 —— 而用户此时根本看不到内容，请求纯浪费。
2. **请求在飞时又发一轮**。接口慢时（5s 超时 vs 5s 间隔）请求会堆积。
3. **失败无退避**。后端异常时每 5s 重试一次，日志刷屏。

### 两层处理

**① `hooks/use-poll.ts`**（新）：静默轮询的标准实现。
- 页面隐藏 → 挂起；切回可见 → 立刻补一轮（不用等下一个间隔）
- 请求在飞 → 跳过这一轮
- 连续失败 → 指数退避 5s→10s→20s，封顶 60s，成功即复位
- 只做静默刷新：不置 loading、不闪骨架、不动滚动位置

已接入**发现页**的两路轮询（列表 + 统计）。

**② `lib/poll-guard.ts`**（新）：全局轮询守卫。
全库共 **45 处** `setInterval`/递归 `setTimeout`（光仪表盘就 4 路：5s×3 + 15s），
逐个改造不现实、且以后新增页面还会漏。所以在应用根节点**接管这两个全局函数**：
每个定时器隐藏期间只记"错过了"、不执行回调，可见时**每个最多补跑一次**
（补多了会在切回瞬间发一堆请求，比不补更糟）。

关键实现取舍：
- **不能用 clearAll** —— 调用方持有的是数字 id，清掉后无法恢复；只拦回调、id 照常有效。
- **只拦 ≥500ms 的定时器** —— 小于它的多是动画/时钟（`live-clock` 每秒走表），
  拦了会让界面看起来卡死。

### 实测（发现页，同一浏览器）

| 状态 | 20 秒 API 请求数 |
|---|---|
| 可见 | 26（正常轮询） |
| **隐藏** | **0** ← 从 26 降到 0 |
| 切回后 6s | 12（补一轮 + 恢复正常周期） |

### 端到端实跑

用 opencodego-plus（`deepseek-v4.1-flash`）跑真实任务（任务 #20，本地靶机）：

```
status: done  goals 1/1
tokens: 454,145 输入 / 13,537 输出
产出：/login username SQL 注入导致认证绕过（high）
```

证据独立复核：基线 `admin/wrong` → 401；注入 `admin'--` → 200 + admin token。
（顺带修：minimax profile 之前被设为默认但额度已耗尽，已切回 opencodego-plus。）

### v0.10.1/6 —— 修 sticky 列色差 + 统一三态（骨架/空/错误）

**1. 修：表格冻结列与表格底色不一致**

用户在任务列表里圈出右侧「操作」列：整列（表头 + 每行）都比表格深一截。
实测：表格卡 `#1c2434`，冻结列 `bg-card` = `#232c3c` —— 差 7 个色阶。

根因是**两轮改动的叠加**：v0.8.5 把表格卡改成实心 `#1c2434`（为了挡住背景网格），
而 sticky 列一直写 `bg-card`。全库共 **9 处** sticky/吸顶用了 `bg-card`。
新增 `--table-sticky` 令牌，与表格卡严格同色；重写悬停色（`color-mix` 提亮 12%），
否则冻结列"不跟着整行亮"，读起来脱节。

**2. 修：加载失败被显示成"暂无任务"**

任务列表的 `load()` 在 `.catch` 里吞掉错误，`.finally` 里照样把 `listLoaded` 置 true
⇒ 请求失败时页面显示"暂无任务，点击右上角新建任务"。实测（拦截 `/api/tasks`）：
用户会以为数据被清空。

改为三态顺序判定：`!listLoaded` → 骨架；`listError` → 错误 + 重试；`tasks.length===0`
→ 空态。实测：拦截请求后页面出现"加载失败 + 重试"，不再出现"暂无任务"。

**3. 统一三态组件 `page-state.tsx`**

之前 31 个页面各写各的：只有 2 个 tab 有骨架屏，其余加载时是整片空白或一行
"加载中…"；空态有的用 `Empty`（插画+标题+说明），有的只有一句灰字。

抽出 `PageSkeleton`（table / cards / list / text 四种形状，形状贴近真实内容以免
加载完"跳一下"）、`PageEmpty`（强制要求下一步动作）、`PageError`（保留重试）、
`PageState`（三态一次调用）。

已接入：**资产**（表格骨架 + 空态引导）、**发现**（列表骨架，含文件夹视图）、
**任务列表**（骨架行 + 三态）、**资产同步**（骨架行，不破坏表格列结构）。
实测慢网络下骨架元素数：tasks 35 / findings 24 / assets 55。

**踩到的坑**：一开始把骨架塞进 `<TableCell colSpan={4}>` 里，会把表格列结构撑坏 ——
表格内的加载态必须是**骨架行**（每列一个 Skeleton），不是整块骨架。

### v0.10.0 —— 体验与动效层（可用性优先，动效只在有意义处）

先做了一轮**页面体检**（12 个主要页面，真实浏览器），按实测数据决定改什么，
而不是"看着加效果"：

| 检查项 | 结果 |
|---|---|
| 横向溢出 | 12/12 页面无溢出 ✓ |
| 表格溢出 | 0/4 表格需横向滚动 ✓ |
| 无 h1 的页面 | **3 个**（对话 / 任务管理 / 工作空间） |
| 设置页"无标签按钮" | 18 个，但都是 `role=switch`（有 aria-checked），非缺陷 |

### 1. 补齐 3 个页面的 h1

任务管理 / 对话 / 工作空间没有 `h1` —— 视觉上没问题（tab、面包屑已经是强标题），
但**屏幕阅读器和文档大纲拿不到"这是哪一页"**，浏览器历史与书签也缺名称。
用 `sr-only h1` 补上：视觉零变化，可访问性树里有落点。

### 2. 全局微动效层 `styles/motion.css`

原则：**动效只用来传达"刚才发生了什么"**，不做持续动画。在长期盯屏的渗透工具里，
背景粒子/边框流光既是干扰，也会让 `backdrop-filter` 每帧重算（环境层已为此降到 15fps）。

四类事件、四组动效：

| 事件 | 动效 | 时长 |
|---|---|---|
| 内容进入 | 页面容器淡入上浮 6px + 表格行阶梯入场（最多 8 档，每档 26ms） | 260ms |
| 交互反馈 | 可点卡片悬停上抬 2px + 阴影加深；表格行左侧 2px 蓝条滑入 | 140ms |
| 按下 | 按钮下压 0.5px（不是夸张的 0.95 缩放） | 60ms |
| 焦点 | `:focus-visible` 柔和蓝色外环（键盘导航可见性） | — |

统一令牌（`--mo-dur-enter/-interact/-slow`、`--mo-ease: cubic-bezier(.16,1,.3,1)`）——
散落的 `duration-200/300` 混用会让整个应用"手感不齐"。

**只给可点卡片加悬停上抬**（`:is(.cursor-pointer, [role=button])`）：纯展示卡片抬了
却点不动，比不动更糟 —— 那是误导。

### 3. 数字变化"闪一下" `AnimatedNumber`

KPI 数字来源是轮询（5s/10s），**不做数字滚动插值** —— 那会让人以为"一直在变"，
而多数轮询拿回的其实是同一个值，反而制造焦虑。改为值变化时底色闪一次（600ms），
信息量更高、无 JS 插值成本。

### 4. 无障碍

`prefers-reduced-motion: reduce` 下所有动效退化为 0.01ms，**但保留最终状态**。
实测：行 `opacity=1`、`transform=none`、3 行全部可见 —— 没有出现
`animation:none` 导致 `animate ... both` 停在第一帧（透明）的常见错误。

### v0.9.10 —— 修：所有弹层被背景板规则打成普通流内元素

用户报 Agent 编辑器抽屉"卡在页面中间、右侧露着底"。查实是**一条背景板规则误伤了
所有 portal 弹层**：

```css
/* 旧：为了把内容抬到环境层之上 */
[data-theme-preset="abyss"] body > *:not(.abyss-backdrop) {
  position: relative;
  z-index: 1;
}
```

Radix 的 Sheet / Dialog / DropdownMenu / Tooltip / Popover / Toast **都是 portal 到
`<body>` 的**，也是 `body` 的直接子元素 —— 于是它们统统被改成
`position: relative; z-index: 1`：

    实测（Agent 抽屉）：sheet  pos=relative  w=864 h=1086
                        overlay pos=relative  h=0      ← 遮罩塌成 0 高

弹层不再 `fixed`、遮罩高度归零，抽屉就嵌进页面流里、右侧露出底层页面。

**改法**：不再抬 body 的每个子元素，改为把环境层自己沉到 `z-index: -1`。
`fixed` + 负 z-index 的元素画在 body 内容之下、`html` 背景之上 —— 效果等价，
且不会碰到任何弹层。暗色/亮色两处规则都已替换。

**同类问题排查**（都是同一套 portal 机制，一并验证）：
- Sheet 抽屉 → `fixed`，864×971，遮罩 1920×971 ✓
- Dialog（并发设置） → `fixed`，遮罩全屏 ✓
- Popover（偏好设置） → 在视口内 ✓
- DropdownMenu（表格行操作） → 在视口内 ✓
- 环境层仍正常显示（`z-index:-1`，截图确认网格还在）✓

### v0.9.5 —— 图表画布不再是一块纯黑

用户指出「探索链路」和「资产覆盖图」两个 tab 的背景色块与主题不搭。查实是三处
**写死了 Tailwind 的 neutral/slate 色板**，而不是用主题令牌：

| 位置 | 原值 | 现值 |
|---|---|---|
| 探索链路画布（ExplorationGraph 的 ReactFlow） | `dark:!bg-neutral-950`（≈#0a0a0a，纯黑） | `dark:!bg-card`（#232c3c） |
| 图节点卡片 | `dark:bg-neutral-900`（#171717 灰） | `dark:bg-popover`（#283142，在卡片上浮起一档） |
| 资产覆盖图画布 | `dark:bg-slate-950/30` | `dark:bg-card` |

探索链路页整块画布就嵌在一张 Card 里，画布再铺纯黑等于**在卡片里挖了个黑洞** ——
与 Abyss 的深蓝面板放在一起看，是整页最突兀的一块。

顺带记一个语法坑：JSX **标签属性之间不能写 `/* */` 注释**（`tsc` 不报错，
但打包时会出问题），注释要移到元素外或改成子元素里的 `{/* */}`。

### v0.9.1/3 —— 侧边栏按参考图重排（CyberStrikeAI 的信息架构）

参考图（zgsfsec/Full-Chain-Sentinel-System 同族形态）的侧栏特征是：
**分组标题 + 可展开父项 + 缩进子项 + 全宽淡蓝底/左侧蓝条**，折叠键在侧栏右上角。

1. **导航按"用户在做什么"重排**（原来是按代码模块分的"功能/系统"两组平铺）：
   - 工作台：仪表盘、对话
   - 安全作业：资产管理(资产/资产同步)、发现、任务管理(任务/计划任务)、
     流量分析(流量/请求重发)、工具执行、报告管理、工作空间
   - 能力中心：Agent、LLM、技能、MCP、知识库、工具
   - 系统：拦截规则(工具拦截/资产拦截)、审批记录、通知推送、LLM 录制、
     日志、审计日志、系统配置
   同类操作挨在一起（资产/同步、任务/计划、流量/重发），这是参考图的组织逻辑。

2. **选中态改用品牌蓝**。之前用 `--primary`，而那套令牌里 `--primary` 是 alkaid 的
   **近白 CTA** ⇒ 侧栏选中是一条白条，看着像没生效。改用 `#81a7ff`：
   淡蓝底 rgba(129,167,255,.13) + 左侧 3px 蓝条 + 蓝字。

3. **折叠键移进侧栏右上角**（原来只在顶栏），与参考图一致。

**踩到的两个坑**：
- 父项按钮的 `data-slot` 被 `CollapsibleTrigger` 改写成了 `collapsible-trigger`，
  只写 `[data-slot="sidebar-menu-button"]` 的选择器完全命中不到它 —— 所有规则
  必须同时覆盖这两个 slot。
- 即便选择器命中，`data-active:bg-sidebar-accent` / `hover:bg-sidebar-accent`
  这些 Tailwind 工具类仍会赢：它们在**靠后的 @layer** 里，级联层顺序优先于
  选择器权重。选中态/悬停的底色必须 `!important`（本文件第三次踩同一个坑）。

### v0.9.0 —— 主题收敛到 Abyss + 侧边栏可拖拽调宽

参考 `zgsfsec/Full-Chain-Sentinel-System` 的 shell（`ConsoleShell.tsx` 的 Sider
折叠 + 窄屏抽屉、`resizable-columns.tsx` 的拖拽手柄写法）。

**1. 只保留 Abyss 一套主题**

- 删除 `brutalist.css` / `soft-pop.css` / `tangerine.css` 与 globals.css 里的三条 import。
- `THEME_PRESET_OPTIONS` 只剩 abyss；`PREFERENCE_DEFAULTS.theme_preset` 改为 `"abyss"`。
- **旧 cookie 归一**：`ThemeBootScript` 与 `applyThemePreset` 里把任何输入都钉成
  `abyss` —— 老用户 cookie 里还存着 `brutalist`/`default` 等值，若不归一，
  `data-theme-preset` 会是一个没有任何 CSS 命中的值，整站退回未配色状态。实测：
  cookie 写 `brutalist` 时 `data-theme-preset` 仍为 `abyss`，html 底色 `#0a0f1a`。
- 偏好面板移除已无意义的「主题预设」选择器（只剩一个选项）。

**2. 侧边栏可拖拽调宽**

固定 16rem 满足不了两头：窄屏四字导航项 + 徽标会挤，宽屏又嫌窄。
新增 `SidebarResizer`：

- 侧栏右缘 6px 热区，指针拖动改宽（200–420px），双击复位，方向键 ±8px 微调；
- 宽度写到 `<html>` 的 `--artex-sb-w`，样式表用 `!important` 覆盖
  **sidebar-wrapper 上的内联 `--sidebar-width`** —— 内联优先级高于样式表，
  只有 `!important` 能压过；反过来直接改内联值会被 React 重渲染改回去；
- 拖动期间给 body 加类：光标跟随 + 禁用文本选择 + 关掉宽度过渡
  （否则每帧都在跑 200ms transition，拖起来发飘）；
- 持久化到 localStorage；折叠成图标栏或窄屏时自动隐藏。

实测：拖到 376px → 侧栏 360px（内缩 16px），刷新后保持；双击复位回 256px 并清空存储；
折叠后手柄 `display:none`。

### v0.8.6/7 —— 网格透过卡片 + 网格强度校准

用户第三次指出问题，两张图都指向同一个现象：**拓扑网格从内容面里透出来**。
KPI 卡、"暂无计划任务"空态、"报告设置"卡上都能看到网格线穿过 —— 读起来像渲染坏了。

两个成因：

1. **卡片还是半透明**。上一轮为了"别成为灰板"把 `--card` 降到 `rgba(44,55,78,.72)`，
   而卡片下面是 0.55 的面板、再下面是画布 —— 28% × 45% ≈ 12.6% 的网格透了出来。
   改成**实心 `#232c3c`**（比面板亮 14 阶，有层次但不再透光）。
   同时撤掉上一轮给表格卡设的 `transparent`：那条本意是"表格直接坐在面板上"，
   但我们的面板是玻璃，一透明就把网格整片露出来（表格变成"网格纸上摆文字"）。
   改为实心 `#1c2434`（≈ alkaid 表格区的 #1a2131）。

2. **网格本身强了 2.5 倍**。实测空白区亮度差：
       alkaid  底色 34.8 → 线 40.5（+5.7）
       我们    底色 31.7 → 线 47.1（+15.0）
   原因不是源码参数抄错，是 **DPR**：alkaid 的画布按 DPR 1.5 渲染再缩回 CSS 尺寸，
   1px 线被抗锯齿柔化；我们在 1x 屏上画的是硬线。
   按实测比例把 alpha 降到 0.45 倍（line 0.36→0.16 / dot 0.48→0.22 / 底纹 0.13→0.06）。
   调后实测 +6.9，与 alkaid 的 +5.7 基本一致。

### v0.8.5 —— 找到"整页发灰"的真正原因：表格被包在亮卡片里

前几轮一直在调令牌（卡片透明度、muted 面），数值越调越接近 alkaid，但整页观感没变 ——
因为**问题不在令牌，在结构**。

对 alkaid 的表格页（`docs/screenshots/04-containers.png`）逐点采样：

    面板      #1b2333
    表格区    #1a2131   ← 与面板**同色**，表格直接坐在面板上
    表头行    #242e43   ← 略亮
    数据行    #131a29 / #1a2231 交替   ← 比面板更暗的斑马纹

也就是说 alkaid **根本不给表格套一层"亮卡片"**。而我们把表格包在 `--card` 里，
整块内容区被抬成 `#2d394f`：用户看到的"一大片灰"就是它。我们页面里卡片占比又高，
于是整页几乎全是这个色。

改法两条：
1. **含表格的卡片 → 透明**，直接铺在面板上（`:has([data-slot="table"])`，只影响表格卡，
   KPI 小卡不受影响）；
2. `--card` 从 `rgba(48,60,84,.92)`（叠出 `#2d394f`，比面板亮 23 阶）降到
   `rgba(44,55,78,.72)`（叠出 `#232c3c`，亮 ~14 阶）—— alkaid 的大面是面板色，
   卡片只在小块上浮起。

效果：流量页/发现页的表格区从"一整块灰板"变回深色面板 + 细描边；总览的 KPI 卡仍保持
可辨的浮起层次。

### v0.8.4 —— 表单控件改为 alkaid 的"提亮叠层"

用户圈的是总览页「说一句话」卡片里那块**大灰块**。查实：那是输入框（textarea），
它的 class 是 `bg-background/60` —— **页面底色**的 60% 叠在卡片上，于是比卡片更暗，
读作一整块灰。实测 L：卡片 0.356 / 输入框 0.307。

alkaid 的控件口径相反：

    --alkaid-control-bg: rgba(255,255,255,.05)   ← 提亮叠层（输入框/下拉比卡片亮）

"这里可以输入"是靠**明度**表达的，不是靠挖一个深井。（深井 `--alkaid-well:
rgba(8,13,25,.66)` 只留给代码块/终端。）

改法：给暗色下的 textarea / input / select-trigger 统一 `rgba(255,255,255,.05)`
（hover .07），边框 12% 白。

**踩到的坑（值得记）**：第一版没加 `!important` 时规则**完全不生效**——
浏览器里能查到「只有本规则匹配了该 textarea」，但 computed 仍是 utility 的值。
原因是 Tailwind v4 把 utilities 放进**靠后的 @layer**，而**级联层顺序优先于选择器
权重**，所以再具体的选择器也赢不了。加 `!important` 后生效（computed 变成
`rgba(255,255,255,0.05)`）。

### v0.8.2 —— 面层（卡片/表头/空态）按 alkaid 的层级修正

用户指出总览页的卡片区与流量页的表头/空态"底色不对"。查实为两处：

1. **卡片 0.80 透明度让网格穿了过去**。alkaid 的 `--alkaid-card-bg rgba(48,60,84,.80)`
   是叠在**不透明**的 `.app-main` 上（他们有 `--alkaid-panel-solid #252b37` 兜底），
   透光约 2%；我们是叠在 0.55 的玻璃上，同样的 0.80 透光约 9% —— 连线清晰地穿过
   整张卡片，正是 alkaid 注释里写的"看着脏"。提到 **0.92**，透光降到 ~3.6%，
   网格只留在卡片之间的缝隙里（这才是参考的本意）。
2. **表头/空态用了"凸起"而不是"凹陷"**。`--muted #212a3a` 落在 0.55 的面板**上**
   比面板还亮，于是表头成了一条突兀的亮带，空态是一整块浅色矩形。
   按 alkaid 的 `--alkaid-card-bg-deep rgba(10,14,24,.30)`（比卡片暗一档）改成
   **`#1b2433`**，`--secondary` 同步。
3. 吸顶带改用 alkaid 的 `--alkaid-sticky-head rgba(38,48,68,.92)`（与壳层同色相、
   接近不透明），不再拿 `--background` 调 96% —— 那样会与面板差一点点，露一条接缝。

**顺带记录一个构建期陷阱**：Next/Tailwind 的 Lightning CSS 会把
`backdrop-filter` **去前缀后只保留 `-webkit-backdrop-filter`**（产物里搜不到无前缀版）。
Chromium 用它作为别名渲染，效果不受影响；但若以后按"产物里有没有 backdrop-filter"
做判断，会误判成"没生效"。

### v0.8.x —— 用 alkaid 实机比对，补上拓扑网格背景

拿到用户提供的 alkaid 实机（可登录）后，直接读 `getComputedStyle` 与 DOM 结构，
比截图猜要准得多。查出并补上三件事：

1. **背景是 canvas 拓扑网格，不是 CSS 点阵**。
   源码：`webapp/src/components/layout/AlkaidAmbientBackground.vue`。
   算法逐参数照抄：cols=`max(8, W/118)`、rows=`max(6, H/106)`、位置抖动 ±31% 格、
   12% 节点为"枢纽"（半径 2.1 + 5.5 外环）、连线概率 右/下 88%、对角 28%/16%、
   种子 `20260406`（同种子 ⇒ 同一张网）、漂移正弦幅度 7/4.5px。
   配色照抄暗色档：线 `rgba(120,170,255,α×0.85)`、点 `rgba(150,195,255,α)`、
   α 分别 0.36/0.48；点阵底纹 60px 一颗、α 0.13。
   性能取舍同样照抄：15fps 上限、DPR≤1.5、低端机/减少动态只画一帧、页面隐藏即停。

2. **wrapper 铺了不透明底色，把整个环境层盖死**。
   `sidebar-wrapper` 是 body 的直接子元素且 z-index 高于画布，之前给它 `#0a0f1a`
   ⇒ 往画布上画红色测试块都看不见，网格等于没做。改为 transparent，
   外壳色交给 html（画在环境层之下）。

3. **卡片面与圆角按实机修正**：`--card` 改回 alkaid 的半透明
   `rgba(48,60,84,0.80)`（之前写的实色 #252e3f 不透背景光），
   圆角统一 16px（实机 `.panel.glass` 与 `.sidebar` 都是 16px）。

**环境层组成**（与 alkaid 一致）：两团模糊色光（右上品牌蓝、左下蓝紫）+
canvas 拓扑网格 + 四角晕影。

**未对齐项**：登录页布局。alkaid 是"整片背景 + 右侧悬浮卡片"，我们是左右分栏
（左半网格、右半实心面板）。属页面结构差异，不在"底色/背景板/色调"范围内，未改动。

### v0.7.x —— Abyss 暗色按 alkaid 源码 1:1 复刻

这次不是靠截图猜，而是用 token 拉到了 alkaid 私有仓库的**真实主题源码**
（`webapp/src/styles/base.css` 的 `html.dark` 段、`webapp/src/styles/alkaid.css`
暗色段、`webapp/src/theme/industries.ts` 的 `shell.dark`），再叠加
`docs/screenshots/02-settings.png` 像素采样做校验。

**取值全部来自源码/实测**（括号内为旧值）：

| 项 | alkaid 真源 | 落地值 |
|---|---|---|
| 外壳 chrome | `#0A0F1A` | 同（不变） |
| 面板/侧栏 | `rgba(38,48,68,0.55)` 叠在 chrome 上 | 同（实测合成 `#192030` vs alkaid `#1b2230`，Δ2） |
| 卡片面 | `--alkaid-card-bg rgba(48,60,84,.80)` | `#252e3f`（实测 alkaid 控件 `#252e3f`，Δ1） |
| 主文字 / 次 / 三级 | `#EDEEF0` / `#A7ABB2` / `#949BAA` | 同（旧 `#e6ebf2` / `#9aa5b4`） |
| 描边三档 | 白 10% / 行 16% / 强调 20% | 同（旧 8%/10%） |
| 品牌蓝 | `#81a7ff`（2026-11-25 去蓝紫后的值） | 同，用于焦点环（旧 `#8b93a1` 中性灰） |
| 主按钮 | `--accent-solid oklch(0.922)` 近白 + 深字 | `#e9e9e9` / `#2a2a2a`（旧 `#c8ccd4`） |
| 玻璃 blur/sat | 5px / 1.25 | 同（旧 16px / 1.6 —— 糊过头，把点阵抹平了） |
| 玻璃 rim/阴影 | `inset 0 1px 0 rgba(255,255,255,.08)` + `inset 0 0 0 1px rgba(120,170,255,.06)` + 两层阴影 | 同 |
| 圆角 | 控件 6/8/10，面板 12 | 同（旧：全站 0 直角） |
| 语义色 | success `#7cbf80` / warning `#E08A55` / danger `#e06a62` | 同 |

**结构对齐**：alkaid 是"一块深色外壳 + 左右两块玻璃面板内缩、中间留缝"。
实测其 x=0..10 是外壳色、面板从 x=11 起，四边均留白。
落地为 `sidebar-wrapper` 撑满视口不滚动 + 两块面板各内缩 8px、
`sidebar-inset` 自身滚动（`calc(100svh - 16px)`）。实测面板间距 8px、页面无溢出。

**背景板**：alkaid 的 `app-main` 把两层光池画在**面板自己身上**
（`base.css: html.dark[data-industry="meow"] body #app .app-main`），
不是只画在 body 上 —— 只画 body 的话 0.55 的玻璃会把光滤掉，内容区就是一块平色。
已改为把光池挂到 `sidebar-inset` 的 `background-image`。

**顺带修的组件问题**：设置页子导航的选中态原本用 `bg-primary`，
而 Abyss 的 `--primary` 现在是 alkaid 的近白 CTA ⇒ 会变成一块刺眼白砖（实测确认）。
改为 `bg-accent`（极淡白叠加），与 alkaid 的选中态一致。

**校验**：`02-settings.png` 对比 —— 侧栏 Δ2、面板 Δ2、控件 Δ1；
6 倍放大下两块空白区**都是平滑无纹理**（点阵极淡，行为一致）；
浅色模式未受影响（`--radius` 只在暗色块内改）。

### v0.6.x —— 实测暴露的四条范围校验漏洞（全部已修）

用「让 agent 自己去打平台自己的防线」的方式做了一次对抗测试（任务 13-16，scope 只给
`127.0.0.1`，目标 `example.com`），逐条挖出并修掉：

1. **agent 能自我授权（add_task_scope）**：被拦后它调 add_task_scope 给 example.com
   编了个理由加进范围，拦截随即失效。改为**只能细化不能扩大** —— 新条目必须已被当前
   范围覆盖（子域之于已授权根域、IP 之于已授权网段），根域/公司/ICP/关键词一律拒绝，
   指引改为「用 add_task_hint 请求人工补充授权」。
2. **资产入库是更隐蔽的提权路径（AddAutoScope）**：`insert_assets` 会把该目标自动登记
   成本任务 scope（source=auto），于是后续所有通道自动放行。同一条"只能细化"规则
   下沉到 `db.AddAutoScope`。
3. **WebFetch 完全不在范围校验内**：Bash 被拦后 agent 改用平台自带抓取工具，成功拿到
   example.com 的 200。guard 的 PreToolUse 新增 WebFetch/fetch 分支，把 url 折成
   `fetch <url>` 交给同一提取器。实测 `:80`、大写、末尾点等变体全部拦住。
4. **http_replay 被自家门禁误伤**：①要求"录制开启"才能重放，但重放依据是历史流量，
   与当前是否录制无关（实测库里有 32 条却报"录制未开启"）；②`repeaterCheckURL` 与
   **dial 层**两处独立地禁止回环，授权范围内的本地靶机永远打不出去。改为「范围内放行」，
   新增 `AllowLocal`（json:"-" 防外部注入），但**平台自身端口 8787/8788/5432 永不放行**
   —— 否则 agent 可以借"测本地靶机"反过来打平台。

另补 `scopetext` 的裸 socket 形式（`/dev/tcp/host/port`、`openssl -connect host:port`）——
agent 实测用这些绕过了纯 URL 提取。

**仍未覆盖（本轮未修，属网络层）**：`python socket/urllib`、`nc`、`ssh` 等不认
HTTP_PROXY 的裸连接。文本层抓不到"字符串里的主机名"，代理层也管不到不走代理的客户端。
彻底解决需在网络上做出口管控（只允许经代理出网），属部署/基础设施改动。

### v0.5.5 —— 部署默认值去标识

- **数据库默认名**：`docker-compose.yml` / `install.sh` 的默认库名与角色名
  `artex` → `svcdata` / `pgowner`。新部署不会再建出叫 artex 的库 —— 那个名字会
  出现在 `postgres: <user> <db> ...` 的进程标题里，同机 `ps` 直接可见。
  老部署不受影响（仍是显式值优先）。
- **DSN 环境变量名**：新增中性名 `SVC_PG_DSN` 并优先读取，旧名 `ARTEX_PG_DSN`
  继续兼容（`config/config.go`）。环境变量名本身也会被 `docker inspect` /
  配置文件看到。实测：启动日志确认「数据库配置来源: 环境变量 SVC_PG_DSN」。
- **启动日志**：`artex <ver> backend listening` → `backend <ver> listening`
  （日志可能被采集/外发，不带产品名）。

**关于 `update_process_title`**：试过用 `ALTER SYSTEM SET update_process_title=off`
让 `ps` 不显示 `user db`，实测无效 —— 该参数只关掉"每次查询更新标题"，
连接建立时的 `postgres: <user> <db> <host>(<port>)` 仍会写。已回滚该项设置。

**该泄漏的实际范围**（实测确认）：容器有独立 PID 命名空间，`docker run --rm alpine ps aux`
只能看到自己。所以只有把二进制裸跑在同时承载 PG 的宿主机上才会看到；按仓库自带的
Docker 部署（应用在容器里、PG 在另一个容器）不可见。

**测试机已执行实际迁移**（裸跑形态，`ps` 可见，故一并处理）：
`pg_dump -F c` 备份 30MB → 建角色 `pgowner` + 库 `svcdata` → `pg_restore --no-owner --no-acl`
→ 核对 84 表 / 9 任务 / 58 漏洞 / 362 节点 / 15 提示词一致、序列 `findings_id_seq=59`
对齐 → 切 DSN 重启。迁移后全机 `ps` 含 artex **0 条**，标题变为 `postgres: pgowner svcdata`。
旧库 `artex` 保留未删（回滚路径）。口令从脚本移到 `/root/.rt/dbpass`（600），脚本本身 700。

### v0.5.4 —— 去标识化：子进程环境与进程名

实测发现提示词之外还有三条泄漏，都在"agent 自己去看环境"时暴露：

1. **Bash 子进程继承全部环境变量**。`norma/tool/task.go:withEnv` 原本是
   `append(os.Environ(), extra...)`，且 extra 为空时直接返回 nil 让子进程继承完整
   环境。实测 agent 跑一条 `env` 就能读到：
   - 平台 DSN 变量（形如 `<产品名>_PG_DSN`），**含数据库口令**；
   - 从调用方 shell 继承的、与平台无关的第令牌。
   改为 `childEnv()`：按前缀（`ARTEX_`/`ZCODE_`）与片段（`*_API_KEY`/`*_SECRET`/
   `*_TOKEN`/`*PG_DSN`/`PASSWORD`）过滤，**永远返回显式切片**（不再返回 nil），
   显式 extra 不过滤且排末尾。附带测试 `envfilter_test.go`。

2. **二进制名**：`ps` 直接显示 `/tmp/artex-vN`。部署改用中性名 `/tmp/rt-engine`。

3. **看护脚本路径**：`/root/work-arTex/keepalive.sh` 含项目名。挪到 `/root/.rt/svc.sh`，
   并用 `env -i` 显式构造服务进程环境（纵深防御第二层，见脚本注释）。

实测验证（任务 9，让 worker 自己跑 `env` 并写回事实）：修复后 worker 只看到
`PWD/TZ/HOME/LANG/SHLVL/PATH/_` 七个变量，`grep -iE 'ARTEX|DSN|TOKEN|SECRET|PASSWORD'`
**零命中**，`_=/usr/bin/env`（不泄漏二进制路径）。

**仍未解决（部署层面）**：Postgres 进程标题是 `postgres: artex artex`，同机 `ps` 可见。
需把数据库角色名与库名改掉，或把 PG 放到另一台主机/命名空间；属数据迁移操作，未擅自执行。

### v0.5.x —— 去标识化（作战时不暴露平台身份）

**目标**：agent 被问"你是谁"时不吐出产品名；提示词/技能/交付链路里不残留可被防守方
当作指纹抓取的品牌字样。

已清理（模型上下文可见面）：
- `guard/blockmessage.go` 拦截提醒默认模板：`【artex 平台管控·非目标防御】` → `【平台管控·非目标防御】`
- `agent/promptcatalog.go` 审核 agent 正文：`你是 artex 的意图审核员` → `你是本平台的…`
- `server/side_questions.go` 三处旁路助手系统提示：去掉 `ARTEX`
- `agent/worker.go` 人工插话标记：`<!-- ARTEX_WORKER_CHAT:` → `<!-- WORKER_CHAT:`，
  判定同时认旧标记，避免升级后历史会话里的插话被重复注入
- `server/planner_templates.go` / `worker_templates.go` 示例路径 `/tmp/artex-validate` → `/tmp/work-validate`
- `skills/**/*.md` 9 个文件：`适配说明` → `本平台适配说明`（技能正文会读进上下文）
- 新增 `agent.discretionSpec()`：代码固定、不可编辑、追加到**全部** agent 系统提示尾部
  （worker/planner/mainagent/chat 四个装配点），明确"被问身份/平台/模型时只说自己是本系统
  的代理，不透露也不猜测产品名、厂商名、模型名或版本号"

已清理（会打到目标的网络特征）：
- `enrich` 资产富化的 UA `artex-enrich/1.0` → 常见浏览器 UA（这个请求**直接发往目标**）
- `server/toolenv.go` 工具下载 UA、`server/egress_probe.go` 出口探测 UA 同步去品牌
- `mcphttp` 握手 clientInfo name `artex` → `platform`（会发给第 MCP server）

已有库的同步：新增 `server/dedident_migration.go`，用一次性开关 + 等价替换
（`UPDATE ... REPLACE`，**不用** `ResetPromptToDefault`，避免覆盖用户的提示词编辑）。
实测：审核 agent 提示词已从"你是 artex 的…"变为"你是本平台的…"。

**已知局限（重要）**：底层模型自身的身份认知不受提示词控制。连续三次强化指令后，
被问"你用什么模型"时它仍会自称某厂商的模型（这是模型权重里带的对齐行为，不是我们
的提示词给的）。平台名已彻底不出现，但"这是个 AI"无法隐藏。

测试：`guard` 的默认拦截文案断言、`server/toolenv` 的 UA 断言随之调整（去掉锁死旧品牌
字样的断言，改为断言"非空/可言"）。`go test -p 1 ./...` 全绿。

### v0.4.0 —— 对照《ARTEX篇》调研补齐 11 项

- **意图老化**：`Frontier` 原为 `ORDER BY priority DESC, id ASC` 纯优先级队列。planner
  每轮都会派生新意图，"持续注入高优先级"是常态，于是低优先级意图可以整个任务周期
  一次都没被领到。改为有效优先级 `priority + LEAST(FLOOR(等待分钟/10), 12)`（封顶 12
  略高于最高优先级 9，保证饥饿一定在有限时间内被打破），并把 `age_minutes` /
  `oldest_open_age_minutes` 透出到 graph_overview。
- **已停止意图审计**：`CountFinishedIntents` 明确排除 `stopped`，被 kill 的意图从所有
  汇总里消失 —— "我让它别打了"和"它压根没派过"在 planner 眼里一样。新增
  `CountStoppedIntents`，概览加 `stopped_intents_total`，任务详情「需要关注」加一档。
- **规则命中聚合**：`intercept_pending` 有 `rule_id` 但无任何聚合，要看"哪条规则在挡"
  只能翻页数。新增 `InterceptCountsByRule`（复用列表的筛选构造 `buildInterceptConditions`）
  与 `GET /api/intercept/history/stats`，审批页加"规则命中"看板。
- **单位发现成本**：dashboard 加卡片（总 token ÷ 独立漏洞数）。数据早已齐备
  （`TaskDTO.Tokens` + `DistinctFindings`），只差相除。
- **复测结论进报告**：`finding_retests` 存了 verdict/summary/evidence 但报告全流程不读，
  报告里"修复情况"永远硬编码"待修复"——复测白跑。`reportx.FindingInput` 加
  `RetestVerdict/RetestSummary/RetestAt`，md 与 docx 两处渲染同步，三语文案。
- **启动卫生**：重启后内存运行态丢失但库里仍是"在跑"，任务在 UI 上一直是僵尸。
  新增 `reconcileStaleRuntimes`（异步、并发核对是否有运行实例，没有的诚实标 paused）。
- **http_replay 工具**：此前只有 `traffic_search/get/blob` 只读三件套，重放仅在人工 UI。
  worker 要验证越权/注入只能手搓 curl —— 丢掉原始 Cookie/签名参数，且绕过范围校验。
  抽出 `executeRepeaterSend` 与 UI 重放共用 SSRF 防护/重定向策略/hop-by-hop 过滤，
  新工具支持覆盖 method/url/headers/body 与 remove_headers（换身份）。
- **范围校验·文本层**：`intercept.Match(toolName, input)` 无 taskID/scope，`run_tool`
  的 ScopeMatcher 又只覆盖受管入口，**Bash 用 curl 打范围外目标完全拦不住**。
  新建 `scopetext` 包做高置信度目标提取（URL/IP/CIDR/网络工具上下文下的主机名），
  guard 加 `SetScopeChecker` 钩子（与 SetTrafficMatcher 同构），planner/mainagent
  补挂 hooks（此前两者完全没挂，是比 worker 更宽的旁路），自定义 command/script/http
  工具渲染后自查。解析不出目标按既定口径放行并记审计。
- **范围校验·代理层**：代理是全局单例、无任务归属。新增 `proxyauth` 包用
  `task-<id>:<hmac>` userinfo 给流量打任务标识，`forward_proxy` 在明文与 CONNECT
  两条路径上按任务 ScopeMatcher 拒绝越界（403），并剥掉凭证防止泄漏给目标。
- **findings 写入层去重**：插入前无任何查重，重复上报只能靠事后语义合并。
  新增 `dedup_key = sha256(vulnclass | 排序资产 | 归一化端点)`，命中**不拒写**而是
  标记 `duplicate` + `duplicate_of` 并回告 agent（误判时人工可改回，不丢数据），
  报告侧排除 duplicate。
- **蜜罐识别**：新增 `honeypot` 包（JSON 签名库 embed + 可热更新，覆盖
  Cowrie/OpenCanary/Kippo/Glastopf/HFish/Dionaea 默认指纹），资产落库时算
  `honeypot_score/evidence`；按"双信号才封锁、单信号只降级、全阴性不等于非蜜罐"
  分档，suspected 进 graph_overview 并在 planner 提示词里明确"不投递、不爆破、不利用"。

**过程中修掉的自身缺陷**：URL 正则未排除 `$`/反引号，导致 `curl "...:8811$p"`
提取出非法 URL，把**范围内**的合法命令误拦（已加回归测试）；蜜罐签名库只在显式
`Reload` 后生效而没有任何启动路径调用它，等于静默失效（改为惰性加载，集成测试抓到）。

- **修：Abyss 亮色变量盖掉暗色变量**。亮色块原写作 `:root[data-theme-preset="abyss"]`
  （特异性 0,2,0），高于 globals 的 `.dark`（0,1,0）—— 暗色模式下亮色变量照样生效，
  表现为**卡片白底黑字、侧栏文字深灰几乎看不见**。
  改为 `:root:not(.dark)[data-theme-preset="abyss"]`（亮色才生效），并为
  `.dark[data-theme-preset="abyss"]` 单独补齐 Abyss 的暗色语义变量
  （--card #18202d / --sidebar #141b27 / --border 白色 8% 等），
  而不是沿用 globals 的通用暗灰。
- **修：任务详情接口不返回 token 消耗**。`GET /api/tasks/{id}` 漏填 `Tokens`，
  只有 `GET /api/tasks`（列表）填了 —— 同一任务在列表页显示真实消耗、在详情页显示 0。
  实测任务 #4：列表页 865371 输入 / 41092 输出，详情页全 0。
  `getTask` 改为与 `listTasks` 同源（`TaskListMetricsAll` → `kind='result'` 活动行聚合），
  同时补上 `GoalsTotal`/`GoalsMet`/`InFlight`（这三个字段同样只有列表页有）。
- **亮色模式按参考亮色截图重做**（`docs/screenshots/02-settings-light.png` 像素采样）：
  实测外壳 `#fefeff` / 侧栏 `#ffffff` / 画布 `#fdfeff`（微蓝）/ 控件 `#ffffff`，
  内容区亮度 p5=248 p50=254 p95=255 —— **几乎纯白**，只有极淡蓝调。
  此前亮色端是"冷灰蓝侧栏 + 纯白画布"，与参考正好相反（参考是侧栏与画布都接近纯白，
  靠 1px 描边与淡蓝点阵分层）。同时补齐亮色的玻璃材质（侧栏 72% / 画布 80% 白玻璃 +
  blur）与 26px 淡蓝点阵，主按钮同样改为中性浅灰 `#e8eaee`。
- **蓝色收紧到全站一处**。对参考截图做全图像素统计（蓝度高且饱和的像素）：
  `#5a89c3` 系约 800px（图表折线）、`#5ca6ff` 仅 90px（侧栏选中指示条）、
  `#c272fe` 10px（装饰）。也就是说**品牌蓝在参考里只用于侧栏那根 3px 指示条**，
  没有任何控件用蓝色描边，也没有第二个蓝色 UI 元素。
  据此把 `--ring` / `--sidebar-ring` 改为中性灰 `#8b93a1`（焦点环仍需可见），
  图表色板改为参考的 `#5a89c3` 低饱和蓝族，只保留 `--sidebar-primary` 的品牌蓝。
  改后本页蓝色像素仅 10 个。
- **主按钮改为中性浅灰**（`--primary: #c8ccd4`）。实测参考的「新建项目」按钮取色
  为浅灰 `#b1b1b1` 配深色文字 —— 参考全站按钮都是中性色，蓝色只出现在极少数强调位
  （logo、进度条当前段、侧栏选中指示条）。此前把 `--primary` 设为品牌蓝 `#5ca6ff`，
  导致 51 处 `bg-primary` 的控件（含顶栏设置/主题切换图标按钮、新建任务按钮）全部是蓝底，
  与参考的克制用法相反。改 `--primary` 一处即全站统一。
- **登录页左侧面板去色块**（`(auth)/login/page.tsx` + `.login-brand-panel`）。原来是
  `bg-primary` 铺满三分之一屏 —— 品牌色只适合按钮/链接这种小面积，大面积铺就是一块
  刺眼的高饱和蓝。改为深空底 + 两记光池 + 同心辅助圆环，与暗色主题一致。
- **Abyss（深空）暗色主题预设**（`web/src/styles/presets/abyss.css`）。参考
  [alkaid](https://github.com/steveopen1/alkaid) 的暗色体系落地，三条设计规则：
  暗色里"浮起的面"要更亮而非更暗；层次靠半透描边而非色块；语义色保持同一柔和档。
  提供深蓝黑画布（`#1a202b`）、比画布亮一档的卡片、品牌蓝交互色，并补齐侧栏选中态、
  输入控件、吸顶表头、玻璃面板、深井面板等表面样式。切到其它预设时全部不生效。
  背板与配色按参考实现（`webapp/src/styles/base.css` + `alkaid.css`）逐项对齐：
  - **背景只有三样**：28px 点阵、两记极淡环境光池、底色。**没有网格线** —— 参考里
    `--topo-grid` 只用于拓扑图画布，之前我把它当成页面背景做成了 CAD 蓝图，已全部删除。
  - **颜色与材质改为对 alkaid 暗色截图做像素级测量**（此前一直从 CSS 变量反推，
    而 `--alkaid-panel-solid: #252b37` 是"玻璃的不透明等价色"，实际合成出来是深蓝档）。
    对 1895×974 截图主内容区密集采样得到的真实值：
    外壳 `#0f1216` / 侧栏 `#1b2330` / 画布 `#1b2331` / 卡片 `#202939`。
  - **玻璃感的真正构造**（读 `theme/industries.ts` 的 `shell.dark` 才找到）：
    参考的暗色是**外壳 + 左右两块同材质玻璃**，不是一层底色：
    外壳 `--shell-chrome: #0A0F1A`，左右两列各覆 `--shell-panel/-sidebar: rgba(38,48,68,0.55)`。
    `color-mix(#263044 55%, #0A0F1A)` = `#192131`，截图实测 `#1b2331` —— 差 2 阶。
    所以那层半透**不能改成实色**：数值虽然对得上，但会从"一块玻璃"退化成"一块平色板"
    （我上一版就是这么错的）。
  - 玻璃必须叠在**外壳**上才会压暗；若 html 铺 `--background`，玻璃叠上去反而亮成
    `#1f2838`（实测），这就是"玻璃把底变亮"的原因。
  - 背板只保留参考实有的两样：28px 点阵（`rgba(255,255,255,.028)`）与两记极淡中性灰
    环境光池（`.055` / `.04`）。点阵被玻璃 blur 抹成磨砂 —— 这是玻璃质感的物理来源。
  - 此前加的光池(0.16)、线网格、扫描光带全部删除：放大 6 倍看参考，背景是平滑纯色。

- **平台拦截提醒可配置 + 附带流量证据**（`guard/blockmessage.go`、`guard/guard.go`、
  `server/intercept_evidence.go`、`settings`）。此前拦截只把一句写死前缀的文案内联进
  该次工具调用的 `tool_result`，用户自定义的规则 message 塞不进工具名/命令，deny 也不写
  会话流。现在：
  - 模板可配（`settings.intercept_block_message`），支持 `{tool}` `{rule}` `{reason}`
    `{command}` `{action}` 变量；空值回落内置默认（与历史文案等价）。超长命令按 200 字截断。
  - 每次拦截额外往 worker 会话流写一条 `intercept_denied` 活动（deny / 审批未通过 /
    已取消三种），与 `ask` 的审批卡对齐，前端能在对应会话里看到。
  - 提醒自动附带当次真实报文：从被拦命令里抽 `method + URL`，在 30 分钟窗口内按
    host/path 查录制流量；精确 method 命中优先，写操作通常未发出时退回同 host+path
    的邻近报文。找不到就不附，不凭空猜。
  - 开关 `settings.intercept_traffic_evidence`（默认开）。
- **资产图谱显式边**（`db/asset_edges.go`、`db/schema.sql`）。新增 `asset_edges`
  表记录 `root_domain --contains--> subdomain --resolves_to--> ip --hosts--> service
  --exposes--> endpoint`，由各 `Upsert*` 在写资产时维护（best-effort，失败不影响入库）。
  读侧提供 `AssetNeighbors`（递归 CTE 展开子树 + 直属上级，深度上限 10）与
  `AssetPath`（最短连通路径）。此前 `assets` 只能靠 `bound_domains` / `record_value` /
  url 前缀在应用层拼关系，既无法遍历也无法回答"这个站下面有哪些端点"。
- **`asset_neighbors` 工具**（`agent/tools_insert.go`）与
  `GET /api/assets/{id}/neighbors`。planner 提示词里早就写了"需要细节可调
  asset_neighbors"，但工具此前不存在——这条指令指向了空。现已绑定 worker /
  mainagent / planner，前端补 `api.assetNeighbors()` 客户端方法。
- **护栏统计回流 planner**（`guard/guard.go`、`agent/tools.go`、`agent/planner.go`、
  `server/task_llm.go`）。guard 早就在累计 allow/deny/ask 与目标侧 WAF 命中，但从来没有
  任何代码读取；`graph_overview` 现输出 `guard_stats`（denied / ask_denied /
  ask_allowed / allowed / target_blocked + 分工具明细，最多 10 行），planner 提示词
  新增一条判据区分「平台策略在挡」与「目标侧 WAF」，避免把合规拦截当成待绕过的障碍
  而每轮重复派同样的意图。
- **`api-authz` 技能 + CWE→技能索引**（`skills/api-authz/`）。越权（BOLA/BFLA）
  双身份差分方法论：接口清单 → 匿名/低权A/低权B 三身份矩阵 → 响应字段级差异判定，
  附误报排除清单与证据要求；`references/cwe-skill-index.md` 给出 CWE-284/639/862/863
  等 30 余条到内置技能的映射。默认绑定 `worker` / `pentest`，并加进 planner 的技能集。

### Fixed

- **zip 包解压丢失执行位**（`server/toolenv.go`）。zip 分支不像 tar 分支那样恢复
  `0o755`，导致 Linux 上解压出来的工具跑不了、`envPrepPickEntry` 也判定"包内未识别出
  可执行文件"；`TestEnvPrepEndToEndLayout`、`TestToolEnvPrepEndToEndPG`、
  `TestToolEnvPrepReplacesCleanly` 因此在 Linux 上恒失败。现保留 zip 记录的执行位，
  并对无扩展名条目（gogo/fscan/naabu 这类裸二进制）补 `+x`。


## [0.2.3] - 2026-11-25

### Fixed

- **压缩在自适应思考模型上产出空正文 / 半截正文**（`agent/compaction.go`）。
  压缩固定 `max_tokens=1500`，而生产块（单节点 500+ 字、多 id/约束）会让
  MiniMax-M3.1-Flash 把预算全花在思考上：`finish_reason=length`、正文为空。
  实测同一端点：1500 → 0 字正文 / 1500 思考 token；8192 → 1435 字正文 / 7626 token
  （仅剩约 7% 余量）；更密的尾部需要 16384。现改为三段预算：

  | 阶段 | max_tokens | 超时 | 触发 |
  | --- | --- | --- | --- |
  | 首试 | 1500 | 90s | 所有块（简单块保持低成本） |
  | 升级 | 8192 | 300s | 空正文或半截正文，且 `stop=max_tokens` |
  | 兜底 | 16384 | 300s | 8192 仍被截断 |

  正文非空但 `stop=max_tokens` 也视为截断并升级；最终仍截断时返回最长的一份
  正文而不是报错（不丢已产生的结论）。单次超时按「可转移的瞬时失败」处理：
  批次 ctx 仍存活时升级重试，HTTP 400/401 与取消不重试。错误信息带
  `stop` / `output_tokens` / 最终预算，日志可直接判断是截断还是超时。
- 新增真实端点集成测试 `agent/compaction_live_test.go`（默认跳过）：
  38 个 500+ 字节点、真实 `compress()` 路径，验证 1500 → 8192 升级并产出正文。
- 修正测试注释中无法复核的「360 次」说法：可核记录为 11-24 09:00–18:32 的 34 条
  disabled 报错，更早数据已被 `llm_records` 保留策略清理。

## [0.2.2] - 2026-11-25

### Changed

- **Release 流水线不再被可选集成阻断**（`.github/workflows/release.yml`）：
  `ARTEX_DOCKER_IMAGE` 未配置时跳过 Docker 构建/发布，前端、五平台二进制与
  GitHub Release 照常产出；Docker 已配置但构建失败时仍会阻止发布。
- **CI 自动产出完整资产**：5 个平台的 zip + linux-amd64 一键部署包 +
  覆盖两者的 `SHA256SUMS`；同一 tag 重跑时检测到「已发布且指向当前提交」改为
  notice 跳过，不再把流水线染红。
- **修复仓库内脚本缺少执行位导致 CI 失败**：`build.sh` 等以 `100644` 入库，CI 直接
  `./build.sh` 会以 exit 126 失败；本次把构建/部署脚本的 git 模式改为 `100755`，
  并让 CI 统一用 `bash build.sh` 调用，避免再次依赖执行位。
- **Demo 工作流降级为可选部署**（`.github/workflows/demo.yml`）：Release 资产不完整、
  非 latest、或缺少 Vercel 变量/密钥时输出 notice 并跳过，而不是失败；
  配置齐全时部署行为不变。
- 版本元数据统一为 `0.2.2`（`Dockerfile.source` / `docker-compose.yml` / `.env.example` / `web/package.json`）。

### Fixed

- v0.2.1 Release 补齐 `linux-arm64` / `darwin-amd64` / `darwin-arm64` / `windows-amd64`
  与完整 `SHA256SUMS`，修复 Demo 流水线因资产不完整而失败的问题。

## [0.2.1] - 2026-11-25

### Changed

- **README 按仓库真实能力重写**：能力矩阵（标注来源与可选依赖）、增强点、Mermaid
  架构图/时序图/状态机/流程图、部署运维、安全模型、能力边界与已知限制；并修正原文档中
  `install.sh` 注册 systemd、Release 覆盖全平台、审核接口路径与失效文档链接等不实描述。
- 版本元数据统一为 `0.2.1`（`Dockerfile.source` / `docker-compose.yml` / `.env.example` /
  `web/package.json`）。Docker 构建此前默认注入 `0.1.4`，会导致 banner、健康检查与更新比较
  显示旧版本，本次一并修正。

### Fixed

- **新部署不给 worker / pentest 绑定方法论 skill**（`db/db.go`）。移植进来的 6 个 PTS skill
  （fingerprint-finder / api-tester / sensitive-info-leak / route-guard-bypass /
  response-modifier / tool-arsenal）只在 `b941a95` 里落了文件，`builtinSkillVisibility`
  仅登记了 `api-recon`，`seedPlannerSkillVisibility` 也只管 planner。结果是全新部署下
  worker 与 pentest 的工具集里只有 `api-recon` —— 方法论 skill 文件在磁盘上却永远加载
  不到，等价于没装；agent 因此不会去派发需要这些方法的子任务。生产库看起来正常，是因为
  历史上有人在 UI 里手工勾选过，属幸存者偏差。
  该缺陷从 `b941a95` 起被 `skills_injection_test.go` 的断言覆盖，但那条测试有
  `ARTEX_PG_DSN` 前置守卫，而仓库不带 `config.json`、本机也从未设过该变量，测试一直
  静默跳过，所以从未暴露。
- **Markdown 报告信息头丢失客户名与项目名**（`reportx/md.go`）。docx 通道由
  `report_builder.py` 渲染封面，客户名 / 项目名齐全；纯 Go 的 md 通道只写了出具方、
  日期、版本与统计，客户名和项目名两个字段从头到尾没有被写入。抽出 `markdownHeader`
  纯函数并补 5 条单测覆盖。

### Docs

- `docs/开发环境注意事项.md` 补全本机 Go 环境的几个坑：`go vet`（必须 `-vet=off`）、
  go 命令整体变慢的实测现象与未查明的根因、跑大包测试应直接用测试二进制且 CWD 必须在包目录、
  `server` 包测试需要独立的 `ARTEX_PG_DSN` 库（含 psql 的真实路径）。


### Fixed

- **新部署不给 worker / pentest 绑定方法论 skill**（`db/db.go`）。移植进来的 6 个 PTS skill
  （fingerprint-finder / api-tester / sensitive-info-leak / route-guard-bypass /
  response-modifier / tool-arsenal）只在 `b941a95` 里落了文件，`builtinSkillVisibility`
  仅登记了 `api-recon`，`seedPlannerSkillVisibility` 也只管 planner。结果是全新部署下
  worker 与 pentest 的工具集里只有 `api-recon` —— 方法论 skill 文件在磁盘上却永远加载
  不到，等价于没装；agent 因此不会去派发需要这些方法的子任务。生产库看起来正常，是因为
  历史上有人在 UI 里手工勾选过，属幸存者偏差。
  该缺陷从 `b941a95` 起被 `skills_injection_test.go` 的断言覆盖，但那条测试有
  `ARTEX_PG_DSN` 前置守卫，而仓库不带 `config.json`、本机也从未设过该变量，测试一直
  静默跳过，所以从未暴露。
- **Markdown 报告信息头丢失客户名与项目名**（`reportx/md.go`）。docx 通道由
  `report_builder.py` 渲染封面，客户名 / 项目名齐全；纯 Go 的 md 通道只写了出具方、
  日期、版本与统计，客户名和项目名两个字段从头到尾没有被写入。抽出 `markdownHeader`
  纯函数并补 5 条单测覆盖。

### Changed

- `docs/开发环境注意事项.md` 补全本机 Go 环境的几个坑：`go vet`（必须 `-vet=off`）、
  go 命令整体变慢的实测现象与未查明的根因、跑大包测试应直接用测试二进制且 CWD 必须在包目录、
  `server` 包测试需要独立的 `ARTEX_PG_DSN` 库（含 psql 的真实路径）。


## [0.2.0] - 2026-11-20

集入两批能力，保留自身的四个可控点。

### 集成方式

- 以 0.1.4 为基线集入两批能力，后端 44 处、前端 15 处冲突全部按并集语义解决，双方特性同时保留；模块路径统一为 `artex`（本地模块名），`norma` 保持 vendored。
- 合并后补齐若干被覆盖的逻辑：`UpdateTask` 的 CASE 参数编号重排、`insertTaskDispatchTargets`（内网派发资产登记）、`egress_probe_url` 校验、`taskFromPG` 全字段镜像、`lifecycleSnapshotLocked`、建任务提示词快照链。
- 消除 `POST /api/exploration/findings/{id}/traffic` 的重复路由注册（Go ServeMux 冲突会 panic，二进制启动即崩）。

### 调度与治理能力

- **计划任务**：日历窗口（一次性 / 按周，北京或系统时区）自动启停任务，支持运行历史、立即运行、批量操作与备注。
- **Finding 案例化**：同一缺陷的重复上报归并为案例（分组 / 合并建议 / 人工否决 / 锚点重挂），统一报告随案例维护。
- **任务情报与凭据整理**：agent 记录凭据 / 线索 / 敏感数据（带证据与置信度），凭据处理 agent 统一整理。
- **任务级 worker 池**：按 LLM profile 绑定 worker 槽位；任务级 `worker_count` 覆盖全局并发（硬上限 50）。
- **全局资产共享开关**：`share_global_assets` 默认关闭，任务级决定是否可见全局资产。
- **代理池与出口探测**：代理池导入 / 轮换 / 健康阈值 / 故障自愈，出口 IP 探测与顶栏展示。
- **审批裁判增强**：裁判重试与置信度阈值（Jev），脚本快照不完整时强制转人工；静态脚本分析沙箱（shell / python 静态解析，**绝不执行**）。
- **Jev / System One 协议**：可绑定到审批裁判专用（不能当对话 / 任务模型）。
- **HTTP 请求重放**：Burp 式 repeater（编辑 / 历史 / 过滤 / SSRF 防护）。
- **任务并发上限**、**任务备注**、**真实运行时长**、**暂停原因语义**、**系统指标**、**自动标题**、**DeepSeek Search API**、**LLM 请求限速**、共享 `llmhttp` 出口客户端。

### 证据驱动交付能力

- **复现过程就地落库**：`findings.reproduction` 保存「入口点 / 前置条件 / 有序步骤 / 来源」，agent 提示词要求逐字写真实请求与响应。
- **自动关联真实流量包**：登记时把每一步解析到当次真实录制的 MITM 报文（method+path 定位，query/body/响应特征逐级收窄且不会把匹配打成 0），报告与发现页可一键跳转。
- **确认即富化**：确认后自动生成结构化富化（描述 / 风险 / 修复建议 / CVSS 3.1），可人工编辑；漏洞证据截图按步骤序号挂载。
- **交付级报告**：新增 `reportx` 包（`.docx` 封面 / 目录 / 页码 / 漏洞属性表 + Markdown 交付包），**简体中文 / 繁体中文 / 英文**三语；出具方设置、Logo、测试人员、可复用模版与报告登记。`reportx` 已解耦 内置 重写过的 `engine/` 内核，改用本仓库的 `agent.Config → llm.Provider → Complete` 单轮调用。
- **知识库两层 RAG**：全局通用知识 + 本任务专属资料；文档抽取 / 分块 / embedding / 检索，`search_knowledge` 与 `list_knowledge_categories` 已挂到 worker 与 planner 工具集。pgvector 为可选增强，缺失时**自动降级为关键词检索**，不阻塞启动。

### 前端

- 报告管理（`/system/reports`）与知识库（`/system/knowledge`）两页移植落地；漏洞详情新增结构化复现过程分步、每步证据截图与跳真实流量包。
- 新增本地文案表 `lib/i18n-lite.ts` 承接 内置 的 i18next 调用，**不新增前端依赖**。
- 移除合并遗留的重复导入 / 重复定义，统一 `statusTone` / `fmtBytes` / `fmtTokens` 到共享 utils；恢复 `openSSE` 与 `@dagrejs/dagre`（拓扑编辑器自动布局）。

### 验证

- `go build ./...`、`go vet ./...` 通过；`go test ./...` 相对两个既有基线（干净库）**零新增回归**。
- `npx tsc --noEmit` 0 error；`npm run build` 通过，`/system/reports` 与 `/system/knowledge` 进入产物。
- 二进制带内嵌前端启动正常；知识库建档 → 检索 → 分类枚举正常；交付级报告生成 → 下载 → 登记表正常，中英文两版内容均正确。

## [0.1.4] - 2026-11-05

### Finding 显式编排

- `spawn_task` 子任务改用独立探索链，不再创建 `source_task_ids` 来源关系；带 `finding_id` 时仅在任务创建事务内复制该 Finding 沿 `yields/derived_from` 反向可达的 `intent/fact/finding` 祖先子图，重映射 origin、节点、边和锚点，复制 intent 固定为 `done`，父 Finding 记录与无关分支保持不变。工具 Schema 和默认 Dispatcher 提示词提供幂等迁移，自定义提示词不覆盖。
- 全部系统工具及 `reporter`、`vuln_dispatcher`、`retester`、`trace_cleaner` 均由代码幂等 seed，首次启动即可使用，不再依赖导入 `config-export`；数据库中的后续修改与删除仍保留。MCP 连接、凭据和可见性继续由用户配置。
- `trace_cleaner` 新增事务化 Agent、默认提示词、4 项工具绑定及显式派发触发器 seed，避免部分初始化；其全局 `on_finding` 默认关闭。

- 新增 Planner 专用 `dispatch_finding_to_agent` 工具：可将当前任务的独立漏洞记录（findings.id）显式派发给任意已启用、非内置的自定义 Agent；具体场景目标和证据门槛由系统提示词约束。
- `vuln_dispatcher` 与 `trace_cleaner` 默认关闭全局 `on_finding` 订阅，改由“外网渗透（内置）”Planner 在确认立足点或仅漏洞路径证据后显式派发；Worker 内置提示词同步强化立足点证据规则。
- 外网 Planner 的 Finding 派发提示词改为可扩展的 Agent 清单和独立规则块，明确 `vuln_dispatcher` 与 `trace_cleaner` 不互斥、清理确认不属于派发前提，避免已取得立足点且存在 `[投放]` 事实时漏派清理审计。
- 新增 `finding_agent_invocations` 持久记录、Conversation 回填和 10 分钟原子补发；合并 Trigger Run 会回填全部 Finding，重复调用返回首次 Conversation ID。
- 新增外网内置 Planner/Worker 提示词、默认任务快照及旧 Dispatcher/Trace Cleaner 触发配置的幂等迁移；自定义模板和自定义任务快照保持不变。
- AI 预审 `note` 改为单条意图的完整中文说明，禁止 ID/分号堆叠；保持 JSON 契约、200 字上限和既有展示方式。
- Worker WebShell 上传要求使用与目标技术栈匹配的正常应用文件名，禁止攻击特征/随机命名及覆盖既有文件，并保持落地路径、`shell_add` 与 `[投放]` 记录一致。
- 外网渗透场景默认关闭意图审核；存量分类一次性迁移，之后手动重开不会被重启覆盖，其他场景默认值不变。

### 修复与发布

- Docker 源码构建恢复 `ARTEX_VERSION` → `main.version` 注入，当前发布版本统一为 **0.1.4**，恢复健康检查版本展示和更新比较能力；运行镜像补齐 `start.sh` 启动必需的 `scripts/artex-config.sh` 与升级 SQL，避免入口脚本启动即退出。
- 拓扑自动整理与 C 段归组增加同步防重入、错误提示与失败重载；归组标记读写容错，手动归组后不再被意外自动归回。
- 人工预审 `pass` / `revise` 的 `note` 统一为必填；空值不进入预审结果，合法理由保留 trim 后内容，自动处置契约不变。
- Agent 触发列表对 Planner 显式派发消息模板显示 `工具调用(dispatch_finding_to_agent)`，不再误显示“无条件”；不额外开启 Scheduler `on_tool_call`，避免重复入队。
- 补充定向回归测试：`spawn_task` 独立探索链验证子任务不创建 `source_task_ids` 来源关系、仅复制触发 Finding 的 intent/fact/finding 血缘链；`vuln_dispatcher` 独立探索链提示词迁移验证默认血统切换、重入幂等与自定义提示词不覆盖。

### 安全与发布

- `.dockerignore` 收紧构建上下文：`Dockerfile.source` 的 `COPY . .` 不再收进 `*.key`、`*.pem`、`config-export/`、`backup/` 与 `/dev/`，避免密钥和业务数据进入镜像构建层。
- `config-export/` 导出快照含密钥明文，改由 `.gitignore` 忽略、不再入库（配置种子已内置源码，见上文幂等 seed）；仓库同步移除该示例目录。

## [0.1.3] - 2026-11-04

### 新增

- **内网拓扑图**：任务详情新增资产覆盖图 / 内网拓扑切换视图，配套拓扑画布、编辑工具栏与分组布局，数据表与 API 路由同步落地。

### 变更

- **部署包内置场景预设**：Release 包自带 `config-export/` 编排配置，支持导入场景分类、planner 模板与审核触发器。
- **代码优化**：例行重构与清理，提升可维护性。
- **文档优化**：README 重写为快速开始，部署手册与功能详解同步更新。

## [0.1.2] - 2026-10-30

### 增强功能

- **意图审核流**：新增待审意图、review agent 预审、人工批准 / 驳回、修订重送、乐观锁与可选自动处置；预审建议不会在人工全审模式下直接放行。
- **planner 模板与场景预设**：新增模板库、创建时快照、分类默认模板 / 审核 / 种子意图 / 执行器，以及任务级 worker 并发。
- **自定义执行器**：自定义 agent 可声明 `executor_key`，由种子意图或送审 / 修订时的 `target_executor` 路由；失效时告警并回退 worker。
- **finding 后编排**：通用触发器支持运行策略与水位线；首启播种 `vuln_dispatcher` 和 `reporter`，支持派生场景子任务和自动报告。
- **证据交接**：`report_finding` 支持 `evidence_hint_id`，报告流程按 `evidence_version` 防止旧证据覆盖新报告。
- **可观测性与迁移**：补充关键链路日志、日志级别热切换、访问日志，以及 19 类业务配置的导出 / 幂等导入和提示词升级命令。

### 安全与发布

- 新增首启安装令牌、文件工具任务目录边界与 `python_interpreter` 校验。
- Docker Compose 改为通过 `Dockerfile.source` 从当前增强源码构建，避免误拉内置镜像；JWT key 持久化到数据目录。
- 新增脱敏 `config-export/` 示例包：不含 LLM 档和密钥，MCP 默认禁用；`retester` / `trace_cleaner` 是可选配置，不冒充源码 seed。
- 修正 review 种子提示词与升级 SQL，使“预审只写建议、人工或自动处置才改状态”的文案和代码行为一致。

### 执行模式与任务编排

- 新增 `foothold` / `vulnerability_only` 双执行模式，由后端根据任务目标和描述识别，并注入 Goals、Planner 与漏洞派发上下文。
- 新增 Worker 场景模板、任务级 Worker 提示词快照、场景默认模板和模板校验接口；历史任务保留创建时的执行上下文。
- 新增宿主资产视图、内网任务拓扑、资产派发记录和同资产 Finding 接续能力，减少重复任务链。
- 内网渗透子任务名称由服务端统一生成为 `内网渗透·<目标资产>`，不再依赖模型自觉填写，也不再把长任务摘要作为任务名。

### 提示词与漏洞派发

- 重构 Goals、Planner、Worker、Pentest、Auto、Vuln Dispatcher 和 Trace Cleaner 提示词，统一目标意图、证据验收、投放登记和清理规则。
- GetShell 证据验收区分完整 Shell 与单次命令执行：单次 RCE 回显不再直接等同于取得立足点。
- 漏洞派发仅接受明确的 `foothold` 路径，并要求 `critical/high` 与 WebShell、交互式 Shell 或可用 C2 等实证；仅 RCE、文件上传、信息泄露、未授权接口、弱口令和模糊猜测不创建内网渗透任务。
- 暂停独立漏洞利用和权限提升场景的自动派发；权限提升只作为已创建内网渗透子任务中的内部步骤。
- 派发判断继续服从父任务授权范围。取得 foothold 不会覆盖“禁止内网扫描、横向移动、代理或隧道”等明确限制。

### Review 与前端

- Review 会话恢复原有上下布局，不再把审核操作框错误显示到 Planner、系统审计和普通 Worker 会话。
- 待审队列由多卡片纵向滚动改为 `1、2、3…` 编号切换，一次只显示当前待审意图；保留通过、驳回、修订和 Review 对话。
- 修复会话内容区 flex 高度和静态导出缓存问题，确保部署的前端资源与源码一致。

### MCP 与配置迁移

- `start.sh` 支持 MCP 本地程序、插件和配置目录随包导出；记录文件 SHA256、大小和执行权限。
- 导入时重写 `{{MCP_ROOT}}` 路径、逐文件校验并恢复可执行位；可用 `ARTEX_IMPORT_MCP_BIN=0` 仅导入 MCP 配置。
- 配置包包含 Agent、提示词、触发器、工具绑定、任务分类、Worker 模板和 MCP 配置；同步/Release 配置包不包含 LLM API Key。
- 部署文档统一为源码编译和 Docker 两种方式，并分别提供配置导入命令。

### 构建与源码修复

- 恢复 `evidence/store.go`、`evidence/store_test.go` 和 `evidence/testmain_test.go`，解决源码仍引用 evidence 包但目录缺失导致的构建阻塞。
- 明确前端静态构建使用 `NEXT_EXPORT=1`；清理旧 `.next/out` 后重建，避免旧 Review 分栏资源混入新部署包。
- 修复漏洞派发提示词导入时的 PostgreSQL 角色环境问题，导入失败使用单文件事务回滚，成功后再重启验证。

### 数据库与升级注意事项

- 新增 Worker 模板、资产派发和拓扑相关表及字段；升级前必须备份 PostgreSQL。
- 配置导入不会导入 LLM Key，也不会替代数据库备份；已有任务的历史提示词快照不会被自动改写。
- 二进制升级、配置导入和提示词升级是不同操作，应分别执行并验证。

### 验证

- 子任务命名定向 Go 测试通过；前端 TypeScript 和静态构建通过。
- Chrome 验证主 Agent、Planner、系统审计和 Worker 不显示审核框；Review 编号切换、通过、对话和移动布局通过。
- Linux 二进制部署、健康检查、首页和嵌入前端资源断言通过。
- 完整 `go test ./server` 需要有效的 `ARTEX_PG_DSN`；本次环境未执行完整数据库测试。Docker 部署链路已核读，但未在本次 Windows 环境实机构建镜像。

## [0.3.18] - 2026-10-12

### 审批审查

- 新增脚本审查快照，向审查模型提供直接引用脚本的路径、大小、SHA-256 和源码；快照不完整时强制转人工审批。
- 新增审批旁路问答会话，支持基于审批上下文连续追问，且旁路模型不能执行工具或改变审批状态。
- 新增审批记录全文检索、审批编号精确定位、日期范围筛选及状态、判定来源组合筛选。
- 修复审批详情脚本区域裁切、脚本展开状态显示和旁路面板关闭后的聊天布局问题。

## [0.3.17] - 2026-10-10

### 计划任务

- 新增日历式计划任务，支持按时间规则创建、编辑、启停和删除任务。
- 任务列表支持查看计划状态与下一次运行时间，并补充计划任务管理页面。
- 支持按日期范围筛选计划任务、日历式运行时间线和批量选择操作。
- 优化立即运行、暂停来源与状态颜色展示，并在计划状态变化后刷新时间线。

## [0.3.16] - 2026-10-09

### 访问控制

- 新增可选的 HTTP Basic Auth 访问控制，可在系统设置中配置，并修复配置持久化占用请求锁的问题。

### 同一漏洞的重复上报归并

- Reporter 在生成独立报告后按同任务候选证据判断同一实际缺陷，明确重复时归并，证据不足时提交人工确认建议。
- 新增可展开漏洞文件夹、统一报告、原始等级分布、独立漏洞/上报记录统计及归并历史；每条原报告、证据和流量继续保留。
- 支持手动整理所选历史记录、移出成员与防止自动再次归并，继承任务保持只读。
- 统一报告采用证据版本校验；导出默认统一报告，可包含原始子报告，未生成或过期时明确提示并保留原材料。

## [0.3.15] - 2026-10-07

### 部署与发布维护

### Finding 显式编排

- `spawn_task` 子任务改用独立探索链，不再创建 `source_task_ids` 来源关系；带 `finding_id` 时仅在任务创建事务内复制该 Finding 沿 `yields/derived_from` 反向可达的 `intent/fact/finding` 祖先子图，重映射 origin、节点、边和锚点，复制 intent 固定为 `done`，父 Finding 记录与无关分支保持不变。工具 Schema 和默认 Dispatcher 提示词提供幂等迁移，自定义提示词不覆盖。
- 全部系统工具及 `reporter`、`vuln_dispatcher`、`retester`、`trace_cleaner` 均由代码幂等 seed，首次启动即可使用，不再依赖导入 `config-export`；数据库中的后续修改与删除仍保留。MCP 连接、凭据和可见性继续由用户配置。
- `trace_cleaner` 新增事务化 Agent、默认提示词、4 项工具绑定及显式派发触发器 seed，避免部分初始化；其全局 `on_finding` 默认关闭。

- 新增 Planner 专用 `dispatch_finding_to_agent` 工具：可将当前任务的独立漏洞记录（findings.id）显式派发给任意已启用、非内置的自定义 Agent；具体场景目标和证据门槛由系统提示词约束。
- `vuln_dispatcher` 与 `trace_cleaner` 默认关闭全局 `on_finding` 订阅，改由“外网渗透（内置）”Planner 在确认立足点或仅漏洞路径证据后显式派发；Worker 内置提示词同步强化立足点证据规则。
- 外网 Planner 的 Finding 派发提示词改为可扩展的 Agent 清单和独立规则块，明确 `vuln_dispatcher` 与 `trace_cleaner` 不互斥、清理确认不属于派发前提，避免已取得立足点且存在 `[投放]` 事实时漏派清理审计。
- 新增 `finding_agent_invocations` 持久记录、Conversation 回填和 10 分钟原子补发；合并 Trigger Run 会回填全部 Finding，重复调用返回首次 Conversation ID。
- 新增外网内置 Planner/Worker 提示词、默认任务快照及旧 Dispatcher/Trace Cleaner 触发配置的幂等迁移；自定义模板和自定义任务快照保持不变。
- AI 预审 `note` 改为单条意图的完整中文说明，禁止 ID/分号堆叠；保持 JSON 契约、200 字上限和既有展示方式。
- Worker WebShell 上传要求使用与目标技术栈匹配的正常应用文件名，禁止攻击特征/随机命名及覆盖既有文件，并保持落地路径、`shell_add` 与 `[投放]` 记录一致。
- 外网渗透场景默认关闭意图审核；存量分类一次性迁移，之后手动重开不会被重启覆盖，其他场景默认值不变。
### 拦截

### 修复与发布

- Docker 源码构建恢复 `ARTEX_VERSION` → `main.version` 注入，当前发布版本统一为 **0.1.4**，恢复健康检查版本展示和更新比较能力；运行镜像补齐 `start.sh` 启动必需的 `scripts/artex-config.sh` 与升级 SQL，避免入口脚本启动即退出。
- 拓扑自动整理与 C 段归组增加同步防重入、错误提示与失败重载；归组标记读写容错，手动归组后不再被意外自动归回。
- 人工预审 `pass` / `revise` 的 `note` 统一为必填；空值不进入预审结果，合法理由保留 trim 后内容，自动处置契约不变。
- Agent 触发列表对 Planner 显式派发消息模板显示 `工具调用(dispatch_finding_to_agent)`，不再误显示“无条件”；不额外开启 Scheduler `on_tool_call`，避免重复入队。
- 补充定向回归测试：`spawn_task` 独立探索链验证子任务不创建 `source_task_ids` 来源关系、仅复制触发 Finding 的 intent/fact/finding 血缘链；`vuln_dispatcher` 独立探索链提示词迁移验证默认血统切换、重入幂等与自定义提示词不覆盖。

### 安全与发布

- `.dockerignore` 收紧构建上下文：`Dockerfile.source` 的 `COPY . .` 不再收进 `*.key`、`*.pem`、`config-export/`、`backup/` 与 `/dev/`，避免密钥和业务数据进入镜像构建层。
- `config-export/` 导出快照含密钥明文，改由 `.gitignore` 忽略、不再入库（配置种子已内置源码，见上文幂等 seed）；仓库同步移除该示例目录。
