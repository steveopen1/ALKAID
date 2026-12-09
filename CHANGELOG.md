# artex-ld 更新日志

本项目的重要变更记录在此文件中，格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)。

版本说明：`artex-ld` 从 `0.1.2` 起使用独立版本序列。Release 名称为 **artex-ld 0.3.1**，Git Tag 为 **v0.3.1**。`0.3.16`–`0.3.18` 是 [RuoJi6/ARTEX](https://github.com/RuoJi6/ARTEX) 的上游条目（合并带入）；`0.3.15` 及更早内容是 [Autumn-27/ARTEX](https://github.com/Autumn-27/ARTEX) 历史。

## [Unreleased]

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
- 意图 ↔ 上游（`derived_from` / `spawns` 边）
- 意图 → 产出（`yields` 边）
- 可计算状态：空转（无任何 yields）、越界（未测数/占比/零接口站点/连续空转对阈值）

**不臆造「这条意图推进了哪个目标」** —— 意图与目标/约束之间没有结构化边，
那需要 LLM 判定，会引入成本和不确定性。

三视图：
- **沙盘**：目标 / 操作约束 / 探索策略三栏并列，各自标注"优先级最高 / 硬边界 /
  可让步"，右侧策略栏带实时状态对照（超阈值项亮黄点）。下方是意图流水。
- **流向**：已跑完意图的「有产出 vs 空转」条形对比 + 意图→产出的明细。
  空转占比一眼可见——实测任务 17 为 8%（143 条已跑完里 12 条空转）。
- **台账**：逐条意图的真实关联（资产数/上游数/产出数）+ 空转标记 + 只看空转过滤。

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
   - 从调用方 shell 继承的、与平台无关的第三方令牌。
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
- `skills/**/*.md` 9 个文件：`artex-ld 适配说明` → `本平台适配说明`（技能正文会读进上下文）
- 新增 `agent.discretionSpec()`：代码固定、不可编辑、追加到**全部** agent 系统提示尾部
  （worker/planner/mainagent/chat 四个装配点），明确"被问身份/平台/模型时只说自己是本系统
  的代理，不透露也不猜测产品名、厂商名、模型名或版本号"

已清理（会打到目标的网络特征）：
- `enrich` 资产富化的 UA `artex-enrich/1.0` → 常见浏览器 UA（这个请求**直接发往目标**）
- `server/toolenv.go` 工具下载 UA、`server/egress_probe.go` 出口探测 UA 同步去品牌
- `mcphttp` 握手 clientInfo name `artex` → `platform`（会发给第三方 MCP server）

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

- **README 按仓库真实能力重写**：能力矩阵（标注来源与可选依赖）、二开增强点、Mermaid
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

整合 RuoJi6/ARTEX v0.3.27 与 AntiFox v2.0 的能力进 artex-ld，保留 artex-ld 自身的四个可控点。

### 合并方式

- 以 ARTEX v0.3.15（三方共同上游基线）为 base 做三方合并：`ours` = artex-ld 0.1.4，`theirs` = RuoJi6/ARTEX v0.3.27。
- 后端 44 处、前端 15 处冲突全部按并集语义解决，双方特性同时保留；模块路径统一为 `artex`（artex-ld 的本地模块名），`norma` 保持 vendored。
- 合并后补齐若干被覆盖的逻辑：`UpdateTask` 的 CASE 参数编号重排、`insertTaskDispatchTargets`（内网派发资产登记）、`egress_probe_url` 校验、`taskFromPG` 全字段镜像、`lifecycleSnapshotLocked`、建任务提示词快照链。
- 消除 `POST /api/exploration/findings/{id}/traffic` 的重复路由注册（Go ServeMux 冲突会 panic，二进制启动即崩）。

### 来自 RuoJi6/ARTEX v0.3.27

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

### 来自 AntiFox v2.0（证据驱动交付）

- **复现过程就地落库**：`findings.reproduction` 保存「入口点 / 前置条件 / 有序步骤 / 来源」，agent 提示词要求逐字写真实请求与响应。
- **自动关联真实流量包**：登记时把每一步解析到当次真实录制的 MITM 报文（method+path 定位，query/body/响应特征逐级收窄且不会把匹配打成 0），报告与发现页可一键跳转。
- **确认即富化**：确认后自动生成结构化富化（描述 / 风险 / 修复建议 / CVSS 3.1），可人工编辑；漏洞证据截图按步骤序号挂载。
- **交付级报告**：新增 `reportx` 包（`.docx` 封面 / 目录 / 页码 / 漏洞属性表 + Markdown 交付包），**简体中文 / 繁体中文 / 英文**三语；出具方设置、Logo、测试人员、可复用模版与报告登记。`reportx` 已解耦 AntiFox 重写过的 `engine/` 内核，改用本仓库的 `agent.Config → llm.Provider → Complete` 单轮调用。
- **知识库两层 RAG**：全局通用知识 + 本任务专属资料；文档抽取 / 分块 / embedding / 检索，`search_knowledge` 与 `list_knowledge_categories` 已挂到 worker 与 planner 工具集。pgvector 为可选增强，缺失时**自动降级为关键词检索**，不阻塞启动。

### 前端

- 报告管理（`/system/reports`）与知识库（`/system/knowledge`）两页移植落地；漏洞详情新增结构化复现过程分步、每步证据截图与跳真实流量包。
- 新增本地文案表 `lib/i18n-lite.ts` 承接 AntiFox 的 i18next 调用，**不新增前端依赖**。
- 移除合并遗留的重复导入 / 重复定义，统一 `statusTone` / `fmtBytes` / `fmtTokens` 到共享 utils；恢复 `openSSE` 与 `@dagrejs/dagre`（拓扑编辑器自动布局）。

### 验证

- `go build ./...`、`go vet ./...` 通过；`go test ./...` 相对两个上游基线（干净库）**零新增回归**。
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

### 二开功能

- **意图审核流**：新增待审意图、review agent 预审、人工批准 / 驳回、修订重送、乐观锁与可选自动处置；预审建议不会在人工全审模式下直接放行。
- **planner 模板与场景预设**：新增模板库、创建时快照、分类默认模板 / 审核 / 种子意图 / 执行器，以及任务级 worker 并发。
- **自定义执行器**：自定义 agent 可声明 `executor_key`，由种子意图或送审 / 修订时的 `target_executor` 路由；失效时告警并回退 worker。
- **finding 后编排**：通用触发器支持运行策略与水位线；首启播种 `vuln_dispatcher` 和 `reporter`，支持派生场景子任务和自动报告。
- **证据交接**：`report_finding` 支持 `evidence_hint_id`，报告流程按 `evidence_version` 防止旧证据覆盖新报告。
- **可观测性与迁移**：补充关键链路日志、日志级别热切换、访问日志，以及 19 类业务配置的导出 / 幂等导入和提示词升级命令。

### 安全与发布

- 新增首启安装令牌、文件工具任务目录边界与 `python_interpreter` 校验。
- Docker Compose 改为通过 `Dockerfile.source` 从当前二开源码构建，避免误拉上游镜像；JWT key 持久化到数据目录。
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

