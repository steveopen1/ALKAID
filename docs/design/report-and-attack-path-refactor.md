# 报告模块重构设计：从「漏洞清单」到「攻击路径 + 成因叙事」

> 状态：设计提案（待评审）
> 背景：交付时"一堆洞、不知道谁是谁的上游、哪些能合并、每个洞怎么产生的"，需要人工二次整理。
> 目标：把报告从"并列罗列漏洞"升级为"讲清楚攻击怎么走过来的"，并让 agent 承担这部分梳理工作。

---

## 1. 现状盘点（基于当前代码与线上数据）

### 1.1 报告是怎么生成的

| 环节 | 现状 |
| --- | --- |
| 触发 | 任务详情「报告」tab，选 标题/客户/格式/模板 + 勾选 5 个固定章节 |
| 章节 | ch1 综述 / ch2 测试信息 / ch3 测试详情 / ch4 漏洞等级评定 / ch5 系统等级评定（`reportx/build.go`） |
| 漏洞呈现 | 按严重度排序，逐条：摘要 → 复现过程（结构化 reproduction + 逐步证据截图）→ 影响 → 修复建议 |
| 产物 | `reports` 表只存文件元信息（filename / path / size），正文不落库 |
| 合并 | `finding_cases`（"统一报告"）已存在，由 `agent/finding_cases.go` 的「整理 agent」产出 `merge_finding_records`（确定同根因直接并）/ `suggest_finding_merge`（疑似，人工确认） |

### 1.2 数据基础（比想象的好）

线上库实测：
- `exploration_nodes`：fact 1162 / intent 856 / digest 552 / **finding 413** / hint 50 / goal 29
- `exploration_edges`：`derived_from` 1596 / `yields` 1529 / `covers` 1311 / `spawns` 29 / `proves` 9

也就是说：**"意图 → 事实 → 漏洞"的图关系已经在库里**，单个漏洞详情页的「链路图」tab 已经在用它回溯祖先链。
缺的不是数据，而是 **跨漏洞的关系（finding ↔ finding）** 与 **报告层的投影**。

### 1.3 缺口（对应用户的 5 句话）

| 用户原话 | 现状 | 缺口 |
| --- | --- | --- |
| 不知道哪些洞的上游是哪些 | 单漏洞 lineage 可回溯到任务起点 | 只覆盖单条；没有"这条洞是踩着哪条洞/哪个凭据来的" |
| 哪些洞利用了什么东西 | finding 上有 asset_ids、traffic bindings、intelligence 里可能有凭据 | 没有把「利用的前置条件」结构化成边 |
| 哪些可以合并 | 已有 merge/suggest 机制 | 只在"同根因"维度，没有"同一攻击链"维度 |
| 让人明白这个洞是怎么产生的 | 复现过程（how）很完整 | 缺「为什么会有这个洞 / 什么条件下成立」的成因层（why） |
| 每次都要二次整理 | 纯人工 | 缺一个专门做梳理的 agent + 结构化产出 |

---

## 2. 外部参考：别人怎么解（GitHub 调研）

### 2.1 报告平台类（解决"渲染与模板"，不解决"链"）

| 项目 | 关键设计 | 对我们的启发 |
| --- | --- | --- |
| [SysReptor](https://github.com/Syslifters/sysreptor) | 报告用 HTML 设计、Markdown 撰写、渲染 PDF；**finding library** 可复用 | 报告 = 模板 + 数据投影；章节应可插拔（我们现在的 5 章是硬编码） |
| [Ghostwriter](https://github.com/GhostManager/Ghostwriter) (SpecterOps) | findings + oplog（操作日志）+ 模板；把"做了什么"和"发现了什么"分开存 | 我们的 `exploration_edges/facts` 就相当于 oplog，应作为报告的一等输入 |
| [PwnDoc](https://github.com/pwndoc-ng/pwndoc-ng) | 漏洞模板库 + 多语言 + 章节组件化 | 漏洞条目应有"标准表述模板 + 实例证据"两层 |
| [AuditForge](https://github.com/caverav/auditforge) | 纯前端 finding 编辑器 → 可定制报告 | 简单场景够用，但没有链与成因 |
| [Dradis](https://github.com/dradis/dradisframework) | issue library + methodology 流程 | "方法论/测试过程"应与"发现"交叉引用 |

**共同结论**：这些平台都把 **finding 当最小可复用单元**，报告是它的投影；但**都不做跨漏洞的攻击链**——这正是我们要补的差异点。

### 2.2 攻击路径 / 链关联类（解决"链"）

| 项目 | 关键设计 | 可直接借鉴的机制 |
| --- | --- | --- |
| [PathFinderAi](https://github.com/therookie404/PathFinderAi) | **规则式关联图**把单点 findings 关联成 chained attack paths；**每一跳都要有可观测证据**；按"路径"评分；给"断链修复建议"而不是 N 张补丁单 | 链的最小单位是「跳（hop）」+ 证据；风险要按路径算 |
| [Lattice](https://github.com/codingseeker/Lattice) | 确定性图分析、**evidence-traceable findings**、**bounded path discovery**（路径数量有上限）、快照对比、**transparent uncertainty**（区分 confirmed/inferred/assumed） | 关键：边要有置信度，不能把猜测当结论；路径枚举必须设上限防止爆炸 |
| [khalifa](https://github.com/therandomsecurityguy/khalifa) | 资源+findings 入图数据库（Neptune），risk & attack-path engine | 图存 DB、按路径评估，而不是在报告里现算 |
| [TraceShield-AI](https://github.com/umeshsatpathi/TraceShield-AI) | DAST/ZAP/侦察 findings → 知识图谱 → 跨微服务端到端路径 | 跨资产/跨服务的链路表达方式 |
| [AttackGraph](https://github.com/samartha-2601/AttackGraph) | SAST findings 关联 + 可利用性分析 + MITRE ATT&CK 映射 + 路径可视化 | ATT&CK/阶段标签让非技术读者也能读懂 |
| [code-atlas](https://github.com/galyoss/code-atlas) | 代码流图 → 追踪攻击路径 → 交叉校验 findings | 图先于结论，结论可从图上复核 |

### 2.3 artex 二开生态现状（是否已有人做好）

检索到的 ARTEX 系二开：[BaaRai/ARTEX](https://github.com/BaaRai/ARTEX)（社区延续版）、[jiwoochris/artex-global](https://github.com/jiwoochris/artex-global)（多语言）、[failsafe-security/artex](https://github.com/failsafe-security/artex)（审计加固版）、[ARTEX-CC](https://github.com/sresarehumantoo/ARTEX-CC)（MCP 化，71 工具，**exploration graph + findings + 可打印报告**）、[artex-ko-plus](https://github.com/bdg9412/artex-ko-plus)。

**结论：没有现成的"漏洞梳理/攻击路径"二开实现可抄。** ARTEX-CC 的 `prove_goal`（目标由 finding 证据证明）+ live printable report 是最接近的机制，但仍只是"目标-证据"，没有跨漏洞链路与成因。所以我们参考 2.1/2.2 的模式，自己在这套图上实现。

---

## 3. 目标架构：三层数据 + 一个梳理 agent + 可插拔章节

```
        ┌───────────────────────────── 报告层（投影） ─────────────────────────────┐
        │ ch1 综述  ch2 测试信息  ch3 攻击路径与链路  ch4 漏洞详情  ch5 成因与合并  │
        │ ch6 等级评定  ch7 修复优先级（断链点）        ← 章节注册表，可勾选/可插拔  │
        └───────────────────────────────▲──────────────────────────────────────────┘
                                        │ 只读投影
        ┌───────────────────────────────┴──────────────────────────────────────────┐
        │ 路径层：attack_paths（有界枚举 + 路径级评分 + 断链点）                     │
        └───────────────────────────────▲──────────────────────────────────────────┘
                                        │ 聚合
        ┌───────────────────────────────┴──────────────────────────────────────────┐
        │ 关系层：finding_links（finding ↔ finding，每条边必须带证据与置信度）        │
        └───────────────────────────────▲──────────────────────────────────────────┘
                                        │ 读取
        ┌───────────────────────────────┴──────────────────────────────────────────┐
        │ 事实层：findings / exploration_nodes+edges / assets / intelligence / traffic│
        └───────────────────────────────────────────────────────────────────────────┘
                     ▲ 产出                        ▲ 产出
               chain_analyst（漏洞梳理工程师）   finding_cases（合并组，已存在）
```

**分工原则**：
- `chain_analyst` **只做梳理**：产出 links + paths + 成因叙述，**不新增漏洞、不改状态**；
- `reporter` 只负责把结构化成稿（文案/排版），不做事实判断；
- `finding_cases` 继续负责"同根因合并"，`chain_analyst` 通过 `same_root_cause` 边给它提供跨链线索。

---

## 4. 数据模型（DDL 草案）

```sql
-- 4.1 关系层：一条边 = 一个"上游→下游"的可利用关系，必须带证据与置信度
CREATE TABLE IF NOT EXISTS finding_links (
    id            BIGSERIAL PRIMARY KEY,
    task_id       BIGINT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    src_finding   BIGINT NOT NULL REFERENCES findings(id) ON DELETE CASCADE,
    dst_finding   BIGINT NOT NULL REFERENCES findings(id) ON DELETE CASCADE,
    rel           TEXT NOT NULL CHECK (rel IN (
                    'enables',        -- A 为 B 提供了入口（如 SSRF 打通内网后才有 B）
                    'uses_credential',-- B 使用了 A 拿到的凭据
                    'reaches_host',   -- A 让攻击者到达了 B 所在主机/网段
                    'escalates_to',   -- A 的权限/身份被 B 进一步提升
                    'same_root_cause',-- 同根因（喂给合并组）
                    'depends_on'      -- B 的成立依赖 A 的环境前提
                  )),
    confidence    TEXT NOT NULL CHECK (confidence IN ('confirmed','inferred','assumed')),
    evidence      JSONB NOT NULL,   -- {refs:[{kind:finding|traffic|fact|text, id, quote}], rationale:"..."}
    created_by    TEXT NOT NULL,    -- 'chain_analyst' | 'human'
    reviewed      BOOL NOT NULL DEFAULT false,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (task_id, src_finding, dst_finding, rel)
);

-- 4.2 路径层：有界枚举（长度上限 6，条数上限 20/任务），带阶段与断链点
CREATE TABLE IF NOT EXISTS attack_paths (
    id          BIGSERIAL PRIMARY KEY,
    task_id     BIGINT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    title       TEXT NOT NULL,
    entry_asset BIGINT REFERENCES assets(id) ON DELETE SET NULL,
    impact      TEXT NOT NULL,        -- 最终影响：数据泄露 / 权限获取 / RCE ...
    stages      JSONB NOT NULL,       -- 每题一跳的阶段标注（recon/initial/foothold/lateral/impact）
    path_findings BIGINT[] NOT NULL,  -- 有序 finding id
    score       NUMERIC(4,1),         -- 路径级风险（最高危一跳 × 可达性 × 影响权重）
    narrative   TEXT NOT NULL,        -- 3~8 句人话：怎么进来的、踩了哪些洞、到哪一步
    break_links BIGINT[],             -- 建议优先修哪几条 link（断链点）
    status      TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','confirmed','rejected')),
    created_by  TEXT NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 4.3 成因层：挂在 finding 上的"为什么会有这个洞"
CREATE TABLE IF NOT EXISTS finding_root_causes (
    finding_id BIGINT PRIMARY KEY REFERENCES findings(id) ON DELETE CASCADE,
    category   TEXT NOT NULL,   -- missing_auth / insecure_default / input_validation / config_exposure ...
    narrative  TEXT NOT NULL,   -- 2~5 句：设计/配置/实现哪一层出的问题
    preconditions TEXT NOT NULL -- 成立前提（网络可达、默认口令、版本范围…）
);
```

> 为什么不开新图数据库：`exploration_edges` 已经证明"边表"够用（1000+ 边渲染正常）。新增两张边/路径表即可，避免引入 Neo4j 的部署与运维成本（khalifa/TraceShield 用图库是因为跨云资源量级，我们单任务几十~几百节点，PG 足够）。

---

## 5. `chain_analyst`（漏洞梳理工程师）agent 设计

### 5.1 定位

> 把"一堆证据化漏洞"整理成"攻击者视角的攻击路径 + 每条漏洞的成因"，产出结构化数据交给报告与人工复核。**只梳理，不创造**。

### 5.2 输入工具（读取，尽量复用现有）

| 工具 | 用途 | 现状 |
| --- | --- | --- |
| `list_task_findings` | 任务内全部漏洞（含 vulnclass/severity/summary/asset_ids） | 已有 |
| `get_finding_record` / `get_task_node_detail` | 单条漏洞细节与来源节点 | 已有 |
| `get_task_graph` | 探索图（intent/fact/finding 与 5 类边） | 已有 |
| `traffic_search` / `traffic_get` | 复现流量（用于给"跳"找证据） | 已有 |
| `search_finding_duplicates` | 同根因候选 | 已有 |
| **`get_finding_links`** | 已存在的 link 与路径（增量梳理） | **新增** |
| **`get_intelligence`** | 凭据 / 资产情报（凭据从哪来、能用在哪） | **新增（读 record_intelligence 的数据）** |

### 5.3 输出工具（结构化写入）

| 工具 | 语义 |
| --- | --- |
| `record_finding_link(task_id, src, dst, rel, confidence, evidence_refs[], rationale)` | 写一条边；`evidence_refs` 为空直接拒绝 |
| `record_attack_path(task_id, title, path_findings[], impact, narrative, break_links[])` | 写一条路径；路径长度与条数由后端硬限 |
| `record_finding_root_cause(finding_id, category, narrative, preconditions)` | 写成因 |
| `suggest_finding_merge`（复用） | 同根因分组建议 |

### 5.4 提示词硬约束（照 Lattice/PathFinderAi 的教训）

1. **每条边必须有证据**：引用 finding id / traffic id / fact id / 原文片段任一，否则不允许提交；
2. **区分置信度**：直接观测到（如用 A 的凭据登录成功）→ `confirmed`；图上有路径但未实证 → `inferred`；纯推测 → `assumed`，且报告里必须显式标注；
3. **禁止夸大**：`assumed` 边不得进入 `confirmed` 路径；
4. **路径有界**：单路径 ≤ 6 跳、单任务 ≤ 20 条路径，超过就只报"最该看的几条"；
5. **不新增漏洞、不改状态、不重新探测**；
6. 若某条漏洞无法归入任何路径 → 单独标注为"孤立发现"，不要硬凑。

### 5.5 触发时机

- 任务进入 `done` / 用户点「开始梳理」；
- 生成报告前：未梳理时提示"先梳理（约 1-3 分钟）或直接生成旧版报告"；
- 增量：任务继续产出新漏洞后，只梳理新增部分（`get_finding_links` 已知边跳过）。

---

## 6. 报告层重构：章节注册表 + 三个新章节

把 `report-tab.tsx` 的 5 个硬编码章节 + `reportx` 的 ch1..ch5 改成**注册表**：

```go
type Chapter struct {
    ID     string          // "summary" | "test_info" | "attack_paths" | "findings" | "root_cause" | "rating" | "remediation"
    Title  func(loc) string
    Need   ChapterNeeds    // 依赖哪些数据（无数据则自动跳过并提示）
    Render func(ctx, doc)
}
```

新增章节：

| 章节 | 内容 | 数据来源 |
| --- | --- | --- |
| **攻击路径与链路** | 每条路径：入口 → 各跳（含漏洞标题/类型/证据引用）→ 影响；附一张链路图（Mermaid/graphviz 渲染为 PNG 嵌入 docx） | `attack_paths` + `finding_links` |
| **漏洞成因与合并组** | 按 `finding_root_causes.category` 聚合的成因分布 + 每组合并理由（同根因证据） | `finding_root_causes` + `finding_cases` |
| **修复优先级（断链点）** | 按"修一条能断几条路径"排序的前 N 条建议（PathFinderAi 的 chain-breaking） | `attack_paths.break_links` |

**兼容**：旧 5 章仍是默认集合；新 3 章为 opt-in（不勾选则行为与今天完全一致），避免老客户报告格式突变。

---

## 7. UI 改动

1. **任务详情 → 报告 tab**
   - 生成参数上方加「梳理状态」条：`未梳理 / 梳理中(进度) / 已梳理：N 条路径 · M 条成因`
   - 按钮：`开始梳理` / `重新梳理`
   - 章节勾选列表增加 3 项（默认勾选"攻击路径与链路"）
2. **任务详情 → 新增「攻击链」tab**（或并入现有探索图视图）
   - 图：findings 为节点，links 为边，按 confidence 用实线/虚线/灰线区分
   - 左列表：路径卡片（标题 / 长度 / 影响 / 评分 / 断链建议）
3. **漏洞详情**
   - 「概览」加两行：`所属路径`（可跳转）、`上游/下游`（links）
   - 新增「成因」区块（category + narrative + preconditions）
4. **复测/报告联动**：路径上某条漏洞被复测为"已修复"时，路径标记「已断链（第 k 跳）」

---

## 8. 分期落地

| 期 | 内容 | 验收 |
| --- | --- | --- |
| **P0（2-3 天）** | 表结构 + `chain_analyst` agent + 3 个输出工具 + 任务页「开始梳理」+ 报告新章节（纯文字版链路，不含图） | 对一个 100+ 漏洞的真实任务跑通：产出 ≥5 条路径，每条每跳都有证据引用；人工抽检 10 跳全部成立 |
| **P1（2-3 天）** | `attack_paths` 独立表 + 路径图渲染（PNG 入 docx）+ 合并组自动化建议 + 漏洞详情反向引用 | 报告里能看图；合并建议与人工判断一致率 ≥70% |
| **P2（按需）** | 路径级评分模型（可达性×影响）、断链修复建议、跨任务/同客户汇总、章节模板可插拔 | 客户可自选章节；跨任务汇总一份"客户级攻击面" |

**风险与对策**

| 风险 | 对策 |
| --- | --- |
| LLM 编造链路 | 强制证据引用 + 后端校验（refs 必须存在）+ confidence 分级 + 报告里标注 assumed |
| 路径组合爆炸 | 硬上限（≤6 跳 / ≤20 条）+ 按"能否到达 impact 资产"剪枝 |
| 成本（413 条漏洞的输入过大） | 先按资产/凭据聚类再逐簇梳理；只把 finding 的 name/summary/severity/assets 喂给模型，证据按需取 |
| 与现有合并组重复 | `same_root_cause` 边作为 `suggest_finding_merge` 的输入，而不是另起一套 |

---

## 9. 明确复用（不重造）

- **探索图**（`exploration_nodes` + `exploration_edges`）：链路的"事实底座"，直接读，不复制；
- **finding_cases**：合并组的载体，不改语义；
- **forensics（攻击现场还原）**：负责单条漏洞的"怎么复现"，chain_analyst 负责"和别的关系"，互不越界；
- **reporter**：只写文案；
- **reportx 模板/客户/封面体系**：不动，只加章节。

---

## 10. 与"artex 上游"的差异点（对外可讲的卖点）

上游/各二开版本能给的：漏洞清单 + 单条复现 + 目标-证据链（ARTEX-CC 的 `prove_goal`）。
我们能给的：**跨漏洞攻击路径 + 成因归类 + 断链修复优先级 + 每条边可追溯到流量/事实证据**——这正是开源报告平台与 ARTEX 生态共同的空白。

---

## 11. 耦合度评估（是否与现有架构强耦合）

结论先给：**数据层是低耦合的（只增表、只读现有图），渲染层才是高耦合的**。
所以「攻击路径」要不要进主报告，决定了这次改造是"小步"还是"大动"。

### 11.1 接触面矩阵

| 接触面 | 耦合度 | 证据 | 风险/对策 |
| --- | --- | --- | --- |
| 探索图（nodes/edges） | **低** | findings 409 条 `node_id` **全部非空**；`task_relations` 当前为 0（无跨任务继承） | 只读；按 `task_id` 过滤即可。但代码支持继承（`inherited`/`source_task_id`），需显式防"跨任务串链" |
| findings 主表 | **低-中** | 新表用外键 `finding_id`，级联删除即可；`vulnclass/status` 可被人工改 | 链路只存 id + 证据快照，不复制漏洞正文（避免内容双写） |
| 合并组（finding_cases） | **中** | 已有独立评审 agent + `finding_case_suggestions`；线上已有 35 份 case 报告 | 两套"建议"来源会重叠：必须明确 `same_root_cause` 边只作为**输入**，最终仍走既有 suggest/merge 通道 |
| 报告渲染（reportx） | **高** | `build.go 727` + `md.go 247` + `docx.go 159` = **1253 行，md/docx 两套手写渲染**；章节开关只有 `ch1..ch5` | 加一章要动 **5 处契约**：前端 `CHAPTERS`（数字 id）→ `server/report.go parseReportSections`（数字→chN）→ `build.go`（取数）→ `md.go`（渲染）→ `docx.go`（渲染），且后两处各写一遍 |
| 报告设置/模板 | **低** | `report_settings` 只存 company/logo/personnel/cvss，与章节无关 | 不用动 |
| 凭据/情报 | **中-高（脆弱）** | 凭据以 intelligence **事实 payload（自由 JSON）** 存在，没有 `credentials` 表 | 链路要表达"B 使用了 A 拿到的凭据"，得解析 payload → 结构不稳定；建议 P0 只用"事实摘要 + 引用 id"，不解析字段 |
| 复测 | **低-中** | `finding_retests` 最新 verdict 是"是否已修复"的唯一口径，且**不回写 findings.status** | 路径"已断链"必须自己派生（= 该跳 verdict=fixed），不能等 status 变化 |
| 任务详情 UI | **低** | 任务详情已 14 个 tab | 新增「攻击链」tab 不挤主流程，但 tab 数量已偏多，建议并入探索图视图 |

### 11.2 三个真正的高耦合点

1. **reportx 双渲染器**：`BuildDoc` 产出中间模型，但 `md.go` / `docx.go` 各自手写整篇排版（不是通用 block AST）。
   所以"章节注册表"这个想法本身是有价值的，但落地成本 = 把 1253 行拆成"块模型 + 两个通用序列化器"，
   **不建议在 P0 阶段做**。
2. **三套报告管线并存**：
   - 任务报告：`reportx`（md/docx，5 章，`reports` 表仅 2 条产物）
   - 合并报告：`finding_cases.report`（agent 直接写 markdown，线上 **35** 条）
   - 单漏洞报告：`findings.report`（reporter agent 写，线上 **359** 条）

   "攻击路径"放哪条管线，直接决定要不要写渲染代码：
   - 放任务报告 → 必须动 reportx（高耦合）
   - 放合并报告 → **零渲染代码**（agent 写 markdown），但只覆盖"已合并"的漏洞
   - 放独立附录/独立文档 → 新写一个导出函数，不碰现有任何章节（推荐先走这条）
3. **凭据是自由 JSON**：链路的核心价值之一是"这条链用了哪条凭据"，但凭据没有结构化表。
   P0 只引用事实 id + 摘要文本；P2 再考虑把 `intelligence` 里的凭据抽成 `credential_assets` 表。

### 11.3 三种落点与耦合成本

| 方案 | 改动面 | 耦合成本 | 适用阶段 |
| --- | --- | --- | --- |
| **A. 外挂附录（推荐 P0）** | 新表 3 张 + 新 agent + 新 API + 任务页新 tab + `reportx/attack_path.go`（独立导出函数，把附录追加到 md/docx **末尾**，不改 5 章结构） | **低**：不动 `BuildDoc`/`md`/`docx` 的既有代码路径，只加一个"可选的附录拼装" | 先验证"梳理"到底有没有用 |
| B. 并进主报告（章节） | 上述 5 处契约 + md/docx 各加一段手写渲染 | **中**：改动集中在 reportx，但要人肉对齐两套渲染 | 验证有效后 |
| C. 走合并报告 | 只改 `finding_cases` 的 agent 输出模板 | **最低**：零渲染代码 | 只想要"合并组的链"时 |

**推荐路径**：P0 用 A（外挂附录），把"耦合"压到最低；确认价值后，再决定是否升级到 B。
这样即使链路质量不达标，也只是一张新表 + 一个 agent，可整体下线，不污染既有报告。

### 11.4 与"当前架构"的契合点（为什么不是硬塞）

- 图已经存在（`exploration_edges` 4475 条、`exploration_nodes` 3066 个），我们只是**补一层 finding↔finding 的边**；
- 已有"事实→证据"基础设施（traffic bindings、evidence、reproduction、forensics），链路可以直接引用而不重造；
- agent 框架的扩展是标准动作（`seedFindingRetester` / finding_cases 整理 agent 都是先例），新增 `chain_analyst` 属既有模式；
- 报告导出已有 md/docx 双通道，附录可以复用同一套图片/证据打包逻辑。

**唯一需要警惕的**：不要把"路径"做成又一棵事实树（那样会与探索图重复）。路径是**视图**，落在 `attack_paths` 里只是缓存 + 人工审核状态，删掉也能从 links 重算。
