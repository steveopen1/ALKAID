# 系统建模与四象限认知层（System Modeling & Epistemic Ledger）设计

> 状态：待实施（设计基线）
> 对象：ALKAID / ARTEX（`/root/work-arTex/src-tree`，rt-engine @ 9787）
> 目标：在 ALKAID 现有编排（planner 动态意图 + worker 执行 + 常驻信息收集 agent）之上，补齐「系统建模 + 知识账本」这一层，让常驻侦察与 planner 从“零散事实自由发挥”转为“按显式模型与缺口稳定推进”，同时以可计算的方式区分 已知的已知 / 已知的未知 / 未知的已知 / 未知的未知。
> 关联已有设计：`docs/sched-rework-2026-12-14.md`（调度基线）、`skills/fingerprint-finder/`（系统形态/策略判定标准）、`prompts/recon.md`、`prompts/planner.md`、`prompts/worker.md`。

---

## 1. 背景与问题

### 1.1 ALKAID 已有能力（现状代码基线）

| 能力 | 代码位置 | 现状 |
| --- | --- | --- |
| 动态意图编排 | `agent/planner.go`、`prompts/planner.md`、`agent/tools.go`（`add_intent` 等） | planner 随图变化被唤醒，读 `graph_overview` 后动态下发自由文本意图；worker 领意图执行并写回事实/资产/发现 |
| 常驻信息收集 | `server/server.go:seedStandingIntent`、`server/engine.go:settleStandingIntent`、`db/exploration.go:RequeueStandingIntent`、`standingMaxRuns=6` | `standing_intel=true` 时下发一条 `payload.standing=true` 意图（优先级 1），执行器 `recon`；跑完重排，有次数上限 |
| recon 执行器 | `server/recon_agent.go`（`ReconExecutorKey="recon"`、`reconToolKeys`）、`prompts/recon.md`、`agent/recon_report_hook.go` | 提示词让每轮从“登录入口与会话 / 接口与路径清单 / OSINT 与客户端线索”里自选一类；工具为 `insert_assets/list_assets/asset_neighbors/record_fact/record_intelligence/list_findings/node_detail/search_all_worker_traces/get_worker_trace`；每 12 次工具调用提醒写进展 fact |
| 资产与覆盖 | `db/assets.go`（`root_domain/ip/subdomain/app/service/endpoint`）、`db/task_scope.go`、`db/task_assets_context.go`（`UntestedSurfaceWithSources`、`SitesWithoutEndpoints`） | 覆盖度 = 范围内资产是否被 fact 锚定（粗布尔）；`untested_surface`/`sites_without_endpoints` 仅做样本提示 |
| 指纹/情报 | `db/intelligence.go`（`task_intelligence`: credential/lead/sensitive_data）、`assets.technologies[]`、`skills/fingerprint-finder/` | 指纹只在自由文本 fact 与 `technologies[]`；系统形态（自研/增强/通用）、A-E 策略只存在于 skill 提示词，不落结构化数据 |
| 图谱与前端 | `exploration_nodes/edges`、任务详情页 `web/src/app/(main)/function/tasks/detail/page.tsx`（`TAB_GROUPS`） | 探索图按 intent/fact/finding 展示；无“系统模型/四象限缺口”视图 |

### 1.2 核心问题

1. **没有“系统”一等实体**：资产的 `app/service/endpoint` 不等于“系统画像”。是否开源/二开、上游组件与版本、WAF、系统形态、测试策略类别只能散落在 fact 文本里，planner 每轮靠读 `recent_facts` 重新拼。
2. **“探完了没有”不可计算**：没有路由清单（来源/是否探测/认证态）、功能清单、JS 分析状态、账号与权限矩阵等可核对分母；覆盖度只是“资产被 fact 碰过”的粗指标。
3. **常驻侦察靠自由发挥**：`prompts/recon.md` 让模型自选「三类之一」，没有结构化的“已补齐/还缺什么/下一步补什么”投影；`recon_report_hook` 只是定时提醒写进展文本。
4. **认知状态混杂**：已证实结论、未验证推断、尚未回答的问题、已录到但没提炼的材料、还没命名的攻击面都堆在同一类 `fact` 里，planner 无法区分，容易基于未验证前提派意图，也容易把“没看到”当成“没有”。
5. **未知形态无处安放**：衍生站点、CNAME 派生域、同 IP 不同 Host 的 vhost、nginx 前缀/子应用映射、开放跳转目标、CSP/JS 中的第三方域、租户域等，写死的分类表装不下，或被迫错误归类。

### 1.3 设计约束

- 分类**开放**：实体 `kind` / 关系 `rel` / 谓词 `predicate` / 缺口 `kind` / 发现 `channel` 均运行时声明，代码不设业务白名单。内置项只做 seed，不是校验门槛。
- 制度**固定**：任何断言/关系/实体/未知的创建都必须带**证据引用**（fact / intelligence / traffic / finding / 人工确认 id）与 confidence（observed|inferred）；总有状态、可追溯、可被宿主投影与审计。
- 不重复造一套“覆盖矩阵引擎”：本设计不引入固定维度枚举/固定检查项模板，测试仍由 planner 自由下发意图；本层的职责是“系统建模 + 认知账本 + 缺口投影”，供 recon 与 planner 消费。
- 复用已有基础设施：`db/schema.sql` 启动幂等 DDL、`ToolSet` + `BuiltinToolSeeds` + `tools` 表按 agent 绑定、`prompts/*.md` 模板、`exploration_nodes` 事实/意图、`task_intelligence` 作为原始情报材料、前端现有 shadcn/ReactQuery 风格。

---

## 2. 总体架构

```
                    ┌──────────────────────── 证据源（Evidence Sources）────────────────────────┐
                    │ facts(exploration_nodes) · intelligence(task_intelligence) · traffic · 资产字段 │
                    │ findings · JS bundle · 证书/ DNS · 响应/错误页 · 人工输入/提示              │
                    └───────────────────────────────┬──────────────────────────────────────────┘
                                                    │ 引用（evidence_refs）
                                                    ▼
┌──────────────────────── 开放系统模型 + 认知账本（新层，PG 表）────────────────────────────────┐
│ 开放实体图：entity_kinds(运行时注册) / entities(label+attrs+scope) / entity_edges(自由 rel)     │
│ 原始观察：observations(pending/linked/new_entity/ignored/external)                             │
│ 知识账本：claims(谓词自由, 必须 evidence_refs, confidence, verification)                        │
│ 显式未知：unknowns(问题/目标/优先级/状态 open|answered|waived|blocked)                          │
│ 材料清单：evidence_sources(未处理/部分/已处理)                                                 │
│ 发现渠道：discovery_channels(每个对象的“从哪些角度看过/没看过”)                                  │
└───────────────────────────────┬───────────────────────────────┬────────────────────────────────┘
                                │ 确定性投影（宿主计算，不让模型自算）        │
                                ▼                               ▼
┌────────────── 四象限投影 EpistemicOverview ─────────────┐  ┌──────────── SystemOverview ────────────┐
│ KK: verified claims/entities/relations/findings          │  │ 按 kind 的实体子图（system 画像卡等）    │
│ KU: open/blocked unknowns（含宿主从结构缺口自动派生）      │  │ 系统卡片：形态/技术栈/开源二开/WAF/证据   │
│ UK: 未处理 evidence_sources、未对账实体、冲突 claim、假设   │  │ routes/features/js/accounts/permissions │
│ UU: pending observations、未尝试 channels、未知 kind、异常 │  │ 由已存在 kind 动态渲染；新 kind 走泛化视图 │
└──────────────────────────┬──────────────────────────────┘  └───────────────────┬───────────────────┘
                           │ 注入 graph_overview.epistemic / system_model         │ 读 API
                           ▼                                                      ▼
        recon（常驻信息收集 agent：缺口驱动循环）           planner（缺口审计 + 结构化锚点意图）      前端「系统建模」tab
        worker（执行测试意图，回执/事实作为证据原料）         worker / 目标判定（prove_goal 保留）      四象限 + 动态 kind 视图
```

数据流要点：

- **写入只走受校验工具**：模型通过新工具写入 entity/edge/claim/unknown/observation/channel/evidence_source；宿主校验 `evidence_refs` 存在且属本任务、`confidence` 合法、scope 不越界（外部目标只记录不探测）。
- **读取只看投影**：`graph_overview` 增加 `epistemic` 与 `system_model` 摘要（聚合+样本+top gaps，控制 token 体积）；详细数据由工具按需分页读（`system_overview`、`list_unknowns`、`list_observations`、`entity_subgraph`、`evidence_for` 等）。
- **四象限是投影不是表**：同一账本对象可在象限间流转（observation→处置为新实体/claim 或 KU；KU→answered 生成 KK claim；KK 证据冲突→降级为 KU/冲突项；UK 材料处理→产出 KK 或 KU 或 UU 边界记录）。

---

## 3. 数据模型（PostgreSQL，`db/schema.sql` 末尾追加幂等 DDL）

> 全部新表以 `task_id` 为隔离边界，随任务删除 `ON DELETE CASCADE`（证据引用用 `jsonb` 存 id+类型，不建跨表外键，避免删任务时被旧事实/流量表阻塞；宿主在写入时校验引用存在且属本任务）。
> 新表复用现有 `schema.sql` 启动时 `applySchemaWithRetry`（`db/db.go:82`、`db/db.go:196`）自动建表，无需单独 migration 脚本；索引全部 `CREATE INDEX IF NOT EXISTS`。

### 3.1 `task_entity_kinds`（开放类型注册表）

```sql
CREATE TABLE IF NOT EXISTS task_entity_kinds (
    task_id      BIGINT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    kind         TEXT NOT NULL,                    -- 运行时声明，无白名单；如 system / route / feature / js_artifact / account /
                                                   -- permission_grant / site / vhost_site / microfrontend_app / proxy_alias /
                                                   -- external_target / derived_domain / ...
    display      TEXT NOT NULL DEFAULT '',         -- 展示名（空则用 kind）
    parent_kind  TEXT NOT NULL DEFAULT '',         -- 可选层级提示（如 route.parent_kind=system），仅用于默认树/分组
    attr_hints   JSONB NOT NULL DEFAULT '{}'::jsonb, -- 建议字段说明（仅提示，不校验）
    declared_by  TEXT NOT NULL DEFAULT 'seed',     -- seed|recon|planner|worker|operator
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (task_id, kind)
);
```

内置 seed 行（首次使用任务时幂等写入，`INSERT ... ON CONFLICT DO NOTHING`；**不是校验白名单**）：

| kind | display | 说明 |
| --- | --- | --- |
| `system` | 系统 | 系统画像：形态/策略/技术栈/开源二开/WAF |
| `route` | 路由 | 路径/方法/参数/来源/是否探测 |
| `feature` | 功能 | 业务功能与关联路由 |
| `js_artifact` | JS 资源 | 脚本清点与分析状态 |
| `account` | 账号 | 已发现/已提供账号（引用凭据情报） |
| `permission_grant` | 权限项 | 账号 × 资源 → allowed/denied/unknown |
| `site` | 站点 | 域名级站点/子站 |
| `vhost_site` | 虚拟主机 | 同 IP 不同 Host 的不同站点 |
| `microfrontend_app` | 子应用 | 前缀挂载的微前端/子应用 |
| `proxy_alias` | 代理映射 | 路径/前缀重写映射 |
| `external_target` | 站外目标 | 跳转/引用到的站外地址（scope=external，不探测） |
| `derived_domain` | 派生域名 | CNAME/SAN/JS/CORS 中出现的关联域 |

### 3.2 `task_entities`（开放实体）

```sql
CREATE TABLE IF NOT EXISTS task_entities (
    id            BIGSERIAL PRIMARY KEY,
    task_id       BIGINT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    kind          TEXT NOT NULL,                   -- 不必先在 entity_kinds 声明；首次出现隐式注册该 kind
    label         TEXT NOT NULL,                   -- 人类可读名（URL/域名/系统名/功能名/路由模板…）
    canonical_key TEXT NOT NULL,                   -- 归一化去重键（由 db 层 helper 计算，见 §3.7）
    scope_status  TEXT NOT NULL DEFAULT 'in_scope'
                  CHECK (scope_status IN ('in_scope','adjacent','external','pending_scope')),
    status        TEXT NOT NULL DEFAULT 'open',    -- open|resolved|ignored|waived（生命周期，自由值由宿主约束最小集合）
    confidence    TEXT NOT NULL DEFAULT 'observed'
                  CHECK (confidence IN ('observed','inferred')),
    attrs         JSONB NOT NULL DEFAULT '{}'::jsonb,  -- 开放属性（form/strategy_class/stack/open_source_origin/waf/
                                                     -- method/path/params/source/auth_state/probed/role/...）
    evidence_refs JSONB NOT NULL DEFAULT '[]'::jsonb,  -- [{type:'fact'|'intelligence'|'traffic'|'finding'|'manual', id:...}]
    source        TEXT NOT NULL DEFAULT '',        -- 谁创建：recon|planner|worker|operator|host
    created_by_intent BIGINT NOT NULL DEFAULT 0,
    first_seen    TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_seen     TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (task_id, kind, canonical_key)
);
CREATE INDEX IF NOT EXISTS idx_task_entities_task_kind ON task_entities(task_id, kind);
CREATE INDEX IF NOT EXISTS idx_task_entities_scope ON task_entities(task_id, scope_status);
```

- `attrs` 不设业务列：系统形态、技术栈、路由参数、权限允许态等都在 `attrs` 里，投影按约定读取已知键，未知键照常展示。
- 实体合并：`upsert_entities` 以 `(task_id, kind, canonical_key)` 去重；attrs 做浅层合并（数组追加去重，对象键覆盖）；`scope_status` 只能收紧为 external（不允许把已 external 的目标自动变回 in_scope，除非操作员显式授权）。

### 3.3 `task_entity_edges`（开放关系）

```sql
CREATE TABLE IF NOT EXISTS task_entity_edges (
    id            BIGSERIAL PRIMARY KEY,
    task_id       BIGINT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    src_id        BIGINT NOT NULL REFERENCES task_entities(id) ON DELETE CASCADE,
    dst_id        BIGINT NOT NULL REFERENCES task_entities(id) ON DELETE CASCADE,
    rel           TEXT NOT NULL,                   -- 自由字符串：serves_prefix / maps_to / host_header_vhost_of /
                                                   -- resolves_to / redirects_to / references / feature_route / system_asset /
                                                   -- observed_in / grants / belongs_to ...
    attrs         JSONB NOT NULL DEFAULT '{}'::jsonb,
    confidence    TEXT NOT NULL DEFAULT 'observed'
                  CHECK (confidence IN ('observed','inferred')),
    evidence_refs JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (task_id, src_id, dst_id, rel)
);
CREATE INDEX IF NOT EXISTS idx_task_entity_edges_task ON task_entity_edges(task_id, rel);
CREATE INDEX IF NOT EXISTS idx_task_entity_edges_src ON task_entity_edges(src_id);
CREATE INDEX IF NOT EXISTS idx_task_entity_edges_dst ON task_entity_edges(dst_id);
```

内置 `rel` 约定仅用于投影与展示文案（如 `Plans`/`Finds` 无对应概念时不在此层），校验只要求非空、长度受限（≤64）。

### 3.4 `task_observations`（未归类原始观察 = 未知的未知入口）

```sql
CREATE TABLE IF NOT EXISTS task_observations (
    id             BIGSERIAL PRIMARY KEY,
    task_id        BIGINT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    kind_hint      TEXT NOT NULL DEFAULT '',       -- 可空提示；不要求归入任何枚举
    source         TEXT NOT NULL DEFAULT '',       -- traffic|http_probe|response|js|dns|cert|header|cookie|error_page|
                                                   -- redirect|agent|manual|host_rule（自由字符串）
    origin_ref     JSONB NOT NULL DEFAULT '{}'::jsonb, -- 原始位置：{traffic_id, url, method, header, path, ...}
    raw_summary    TEXT NOT NULL,                  -- 原始观察摘要（脱敏，≤500 字）
    payload        JSONB NOT NULL DEFAULT '{}'::jsonb,
    scope_status   TEXT NOT NULL DEFAULT 'in_scope'
                   CHECK (scope_status IN ('in_scope','adjacent','external','pending_scope')),
    disposition    TEXT NOT NULL DEFAULT 'pending'
                   CHECK (disposition IN ('pending','linked','new_entity','ignored','external')),
    disposition_reason TEXT NOT NULL DEFAULT '',
    target_entity_id BIGINT REFERENCES task_entities(id) ON DELETE SET NULL,
    evidence_refs  JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_by_intent BIGINT NOT NULL DEFAULT 0,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_task_observations_pending ON task_observations(task_id, disposition, id);
```

- 每条 `pending` 观察必须被处置为：`linked`（挂到已有实体，可选建 claim）、`new_entity`（注册新 kind/实体，返回 entity_id）、`ignored`（带理由）、`external`（记外部，不探测）。处置要求至少一个证据引用（可以是产生它的 fact/intelligence/traffic，或新建 claim 的 id）。
- 宿主提供 `observationCounts(taskID)` 给投影与判停；pending 不为 0 说明未知的未知前沿未清。

### 3.5 `task_claims`（知识账本：KK 的原子与推断假设）

```sql
CREATE TABLE IF NOT EXISTS task_claims (
    id            BIGSERIAL PRIMARY KEY,
    task_id       BIGINT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    subject_type  TEXT NOT NULL DEFAULT 'entity'
                  CHECK (subject_type IN ('entity','observation','intelligence','task')),
    subject_id    BIGINT NOT NULL DEFAULT 0,
    predicate     TEXT NOT NULL,                   -- 自由字符串：system_form / technology / open_source_origin / waf /
                                                   -- route_method / route_params / auth_state / access / allows / redirects_to /
                                                   -- session_cookie_attr / js_sensitive / ...
    object        JSONB NOT NULL DEFAULT '{}'::jsonb,  -- 值：字符串/数组/对象均可
    confidence    TEXT NOT NULL DEFAULT 'observed'
                  CHECK (confidence IN ('observed','inferred')),
    verification  TEXT NOT NULL DEFAULT 'verified'
                  CHECK (verification IN ('verified','unverified','refuted')),
    evidence_refs JSONB NOT NULL DEFAULT '[]'::jsonb,  -- 必填至少 1 条（db 层校验）
    source        TEXT NOT NULL DEFAULT '',
    created_by_intent BIGINT NOT NULL DEFAULT 0,
    conflict_group TEXT NOT NULL DEFAULT '',       -- 可选：同组谓词冲突时对账用
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_task_claims_subject ON task_claims(task_id, subject_type, subject_id, predicate);
CREATE INDEX IF NOT EXISTS idx_task_claims_verification ON task_claims(task_id, verification, confidence);
```

- **KK 投影** = `confidence='observed' AND verification='verified' AND evidence_refs 非空`。
- `verification='unverified'` 或 `confidence='inferred'` 的 claim 属于 UK（待核实假设）：投影里可见，planner 若要用作规划前提必须先生成/复用 KU。
- 同一 `(subject, predicate)` 多个 verified claim 且 object 不同 → 标 `conflict_group` 或由投影检测为冲突项（UK）。

### 3.6 `task_unknowns`（显式未知：KU）与 `task_evidence_sources`（UK 原料）、`task_discovery_channels`（UU 边界）

```sql
CREATE TABLE IF NOT EXISTS task_unknowns (
    id            BIGSERIAL PRIMARY KEY,
    task_id       BIGINT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    question      TEXT NOT NULL,                   -- 一句话问题：如“该系统是否基于开源/商业产品二开？”
    target_type   TEXT NOT NULL DEFAULT '',        -- entity|route|artifact|system|observation|task|scope
    target_id     BIGINT NOT NULL DEFAULT 0,
    kind          TEXT NOT NULL DEFAULT '',        -- 自由字符串：fingerprint|route_coverage|feature_coverage|js_analysis|
                                                   -- permission|account|auth_flow|route_probe|system_form|evidence_reconcile|...
    priority      INT NOT NULL DEFAULT 50,
    why_important TEXT NOT NULL DEFAULT '',
    needed_evidence TEXT NOT NULL DEFAULT '',      -- 回答问题需要的证据形态
    status        TEXT NOT NULL DEFAULT 'open'
                  CHECK (status IN ('open','answered','waived','blocked')),
    answer_claim_id BIGINT REFERENCES task_claims(id) ON DELETE SET NULL,
    resolution    TEXT NOT NULL DEFAULT '',
    evidence_refs JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_by    TEXT NOT NULL DEFAULT 'host',    -- host_rule|recon|planner|worker|operator
    owner_intent_id BIGINT NOT NULL DEFAULT 0,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    resolved_at   TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_task_unknowns_status ON task_unknowns(task_id, status, priority DESC, id);
CREATE INDEX IF NOT EXISTS idx_task_unknowns_target ON task_unknowns(task_id, target_type, target_id);

CREATE TABLE IF NOT EXISTS task_evidence_sources (
    id             BIGSERIAL PRIMARY KEY,
    task_id        BIGINT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    kind           TEXT NOT NULL,                  -- 自由字符串：traffic|response|js_bundle|dns|cert|asset_fields|fact|report|
                                                   -- user_input|intel|file|third_party
    uri_ref        JSONB NOT NULL DEFAULT '{}'::jsonb, -- 可定位引用：{traffic_id, url, path, fact_id, asset_id, ...}
    sha256         TEXT NOT NULL DEFAULT '',
    state          TEXT NOT NULL DEFAULT 'unprocessed'
                   CHECK (state IN ('unprocessed','partial','processed')),
    processed_stats JSONB NOT NULL DEFAULT '{}'::jsonb, -- 产出统计：{claims:n, entities:n, unknowns:n, observations:n}
    scope_status   TEXT NOT NULL DEFAULT 'in_scope'
                   CHECK (scope_status IN ('in_scope','adjacent','external','pending_scope')),
    discovered_by  TEXT NOT NULL DEFAULT '',
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_scanned   TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_task_evidence_sources_state ON task_evidence_sources(task_id, state);

CREATE TABLE IF NOT EXISTS task_discovery_channels (
    task_id          BIGINT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    target_entity_id BIGINT NOT NULL REFERENCES task_entities(id) ON DELETE CASCADE,
    channel          TEXT NOT NULL,                -- 自由字符串；内置 seed 见 §3.8
    state            TEXT NOT NULL DEFAULT 'not_attempted'
                     CHECK (state IN ('not_attempted','attempted_empty','partial','found')),
    findings_count   INT NOT NULL DEFAULT 0,
    evidence_refs    JSONB NOT NULL DEFAULT '[]'::jsonb,
    last_attempted_at TIMESTAMPTZ,
    updated_by       TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (task_id, target_entity_id, channel)
);
CREATE INDEX IF NOT EXISTS idx_task_discovery_channels_state ON task_discovery_channels(task_id, state);
```

- **宿主的自动 KU 派生规则**（`db/modeling_projection.go`，全部确定性、幂等 upsert，按 `(task_id, target_type, target_id, kind)` 唯一逻辑去重）：在投影/规划前计算，不依赖模型：
  1. `in_scope` 的 `system` 实体 `attrs` 缺 `system_form` 或 `open_source_origin` 或 `waf`（或仅有 inferred claim）→ KU `system_form`。
  2. `route` 实体 `attrs.probed != true` → KU `route_probe`。
  3. `in_scope` 的 `endpoint/service/subdomain/root_domain/app` 资产无任何 task 范围 fact 锚点（复用 `UntestedSurfaceWithSources` 思路）→ KU `route_coverage`（按资产聚合，不逐资产爆炸）。
  4. `feature` 无关联 `route` 或无 fact 锚点 → KU `feature_coverage`。
  5. `js_artifact` `attrs.state != analyzed` → KU `js_analysis`。
  6. `account` 存在但 `permission_grant` 对某 `in_scope` `feature`/`route` 缺失 → KU `permission`（按账号聚合）。
  7. `task_evidence_sources.state='unprocessed'` → KU `evidence_reconcile`（按 source 聚合）。
  8. 同 subject+predicate 多个 verified claim object 不一致 → KU `claim_conflict`。
  9. 若任务开启系统建模且尚无 `system` 实体但已有域名/站点资产 → KU `system_form`（引导 recon 建立首个系统画像）。
- KU 状态流转：recon/planner 用 `close_unknown(id, outcome=answered|waived|blocked, claim_id?, resolution, evidence_refs)`；answered 必须附 `answer_claim_id` 或 evidence_refs；waived 必须写理由；blocked 必须写缺什么。

### 3.7 归一化与去重 helper（`db/modeling_keys.go`）

- `ModelCanonicalKey(kind, label, attrs)`：
  - `system` / `site` / `derived_domain` / `external_target`：host 小写（URL 则取 host；去端口默认化），无 scheme 变化干扰。
  - `route`：`method + " " + normalizePathTemplate(path)`（复用 `db` 现有路径模板化思路：数字段→`{id}`、UUID→`{uuid}`、长 hex→`{hash}`；去 query/fragment；去重键含 host 或通过 `belongs_to` 边关联系统时在 attrs 存 `host`）。`route` 的 `label` 为 `METHOD path`。
  - `feature`：`lower(trim(name))`。
  - `js_artifact`：URL 去 query 后的绝对地址；`attrs.sha256` 可选。
  - `account`：`lower(trim(username||label))`（同系统内唯一；不同系统通过边 `belongs_to` 或 attrs.system_entity_id 区分——实际 canonical_key 前缀 `${system_id}:${account}`，由工具参数 `system_id` 计算）。
  - `permission_grant`：`${system_id}:${account_key}:${resource_type}:${resource_key}`。
  - 其他未知 kind：`lower(trim(label))`，并在 `attrs` 保留原始。
- 冲突行为：同 key 且 label 不同 → 保留先者 label，新 label 记 `attrs.aliases[]`；同 key 的 `evidence_refs` 取并集去重；scope 收紧规则见 §3.2。

### 3.8 内置发现渠道 seed（`task_discovery_channels` 初始化为 `not_attempted`）

在创建首个 `in_scope` 实体（通常是 system/site/service）时按 kind 幂等 seed 渠道行（**free strings，不设校验白名单**，模型/工具可用任意新 channel 名写入）：

| 适用 target kind | 渠道 seed |
| --- | --- |
| `system` / `site` / `service` | `html_links`、`js_enumerate`、`js_analyze`、`traffic_index`、`dns_cname`、`tls_san`、`headers_cookies`、`error_pages`、`method_options`、`robots_sitemap`、`prefix_diff`、`vhost_probe`、`redirect_targets`、`auth_entry_probe`、`fingerprint_verify`、`scope_expand` |

- `mark_channel(entity_id, channel, state, summary, evidence_refs)` upsert；新 channel 直接插入。
- 投影中 `unattempted_channels` = 这些 seed 渠道中仍为 `not_attempted` 的行 + 运行时新增但未尝试的行；这就是未知的未知的可操作边界指标（“哪些角度还没看过”）。

---

## 4. 四象限投影（确定性计算，`db/modeling_projection.go`）

新增 `ModelingProjection` 结构与 `BuildModelingProjection(taskID int64)`，供 `graph_overview`、HTTP API、前端共用。

### 4.1 四象限定义（投影规则）

| 象限 | 数据来源（投影规则） | 输出字段（`EpistemicOverview`） |
| --- | --- | --- |
| 已知的已知 KK | `task_claims`：`verification='verified' AND confidence='observed' AND evidence_refs 非空`；`task_entities` 有 verified claim 或直接有证据；`findings`；`task_intelligence` 中 status 已验证项（credential verified 等） | `known_knowns`: `{claims, entities_by_kind, verified_accounts, verified_permissions, findings, sample:[...]}` |
| 已知的未知 KU | `task_unknowns` 按状态聚合；宿主自动派生规则（§3.6）先执行幂等 upsert；`status IN (open, blocked)` 是缺口；`waived` 展示为已豁免 | `known_unknowns`: `{open, blocked, waived, by_kind, top:[{id,question,target_type,target_id,kind,priority,why_important,needs}] }`（top 按 priority DESC, id） |
| 未知的已知 UK | `task_evidence_sources` 中 `state != processed`（unprocessed/partial）；`task_claims` 中 `confidence='inferred'` 或 `verification='unverified'`；同 subject+predicate 冲突 claim；`task_entities` 有 `attrs` 但无任何 claim/证据引用的“只有标签的实体” | `unknown_knowns`: `{unprocessed_sources, unverified_claims, conflicts, bare_entities, by_source_kind, sample:[...]}` |
| 未知的未知 UU | `task_observations` 中 `disposition='pending'`；`task_discovery_channels` 中 `not_attempted`；新注册但无任何 claim/unknown 的 kind；`external` 观察数；异常信号（响应差异/新 host 由已有采集写入 observation，此处仅统计） | `unknown_unknowns`: `{pending_observations, unattempted_channels, unattempted_by_kind, unknown_kinds, external_refs, residual_statement}` |

`residual_statement` 是固定文案（由宿主生成）：“黑盒下无法证明绝对无遗漏；本视图仅表示：已声明发现渠道中对 in-scope 目标的尝试情况、未处置观察数量、未解决未知数量。增加渠道/预算可继续收敛。”

### 4.2 缺口清单 `gaps[]`（供 planner 与 recon 直接消费）

按优先级从四象限汇总 top-N（默认 12），每项 `{quadrant, kind, target_type, target_id, label, priority, why, suggested_owner: recon|planner}`：

- KU（priority 高）：自动派生的系统建模缺口、未回答高优先级 unknown。
- UU：`pending_observations > 0`（按 origin source 汇总样本）、`unattempted_channels` 中高价值渠道（如 `js_analyze`/`vhost_probe`/`prefix_diff`）。
- UK：`unprocessed_sources`（如 traffic 未索引、JS 未分析材料）、未核实的 inferred claim。
- KK 测试缺口（交 planner）：已建模 route/feature/endpoint 在现有 intent 中无对应探索意图（调用方传入 intent 摘要与对象锚点比对，或由 planner 自己在 prompt 里做——本投影只给对象计数与样本）。

### 4.3 `SystemOverview`（按 kind 的动态投影）

`BuildSystemOverview(taskID)`：以 `kind='system'` 实体为根（若不存在则回退到 `site`/`root_domain` 资产并标记 `system_missing=true`），沿 `task_entity_edges` 聚合子图：

- 系统卡片：`attrs` 直出常见键（`system_form`, `strategy_class`, `technologies`, `open_source_origin`, `waf`, `framework_versions`），其它 attrs 原样放在 `extra_attrs`；`confidence` + `evidence_refs` 计数；缺失项生成 KU。
- 路由汇总：`routes_total / from_js / from_html / from_traffic / confirmed(probed) / unprobed / auth_unknown`，附 `sample_unprobed`（≤8）与 `routes_without_endpoint`（若 endpoint 资产存在）。
- 功能汇总：`feature_total / without_route / without_fact / sample`。
- JS 汇总：`bundles_total / analyzed / pending / sensitive_by_kind`（`attrs` 上的 `sensitive_findings` 汇总）。
- 账号与权限：`accounts_total / verified / unverified`；权限矩阵单元格统计 `allowed / denied / unknown`，以及 `accounts_missing_matrix[]`（有账号但权限项缺失）与 `diff_examples[]`（同资源不同账号结论不同）。
- 通用：任意其它已注册 kind 都按 `kind -> {total, pending_unknowns, sample[]}` 输出 `other_kinds`，前端与 planner 不做白名单分支。

---

## 5. 工具设计（`agent/`，注册进 `BuiltinToolSeeds`，默认绑定到 recon/planner）

> 所有写工具都走 `ToolSet` 现有模式（`writeTool`/`actool.Build`），并统一做：`taskID` 必须存在；`evidence_refs` 校验（解析 `{type,id}` 查对应表确认属于本任务，`manual` 需带 `note`）；`scope_status` 对 `external` 自动约束（不得对 `external` 目标做主动探测，仅记录）；写入计数记入 `writes`。所有列表读工具支持分页（`limit`/`cursor` 或 `offset`）与过滤。

| 工具 | 参数（关键字段） | 行为 |
| --- | --- | --- |
| `register_entity_kind` | `kind, display, parent_kind?, attr_hints?` | upsert `task_entity_kinds`；返回 kind/display |
| `upsert_entities` | `entities:[{kind, label, attrs?, scope_status?, confidence?, evidence_refs, source?}]`（批量，单次 ≤20；每条必须有 ≥1 有效证据引用） | 规范化 canonical_key → upsert `task_entities`；隐式注册未声明 kind；新 system/service/site 首次出现时 seed discovery_channels；返回 `[{id, created, merged}]` |
| `link_entities` | `edges:[{src_id,dst_id,rel,attrs?,confidence?,evidence_refs}]` | upsert `task_entity_edges`（rel 自由，≤64 字符）；返回去重结果 |
| `entity_subgraph` | `entity_id, depth?(1-3), kinds?, rels?` | 读实体邻域（节点+边+evidence 计数），供 recon/planner 看系统结构与未知形态 |
| `record_claims` | `claims:[{subject_type, subject_id, predicate, object, confidence?, verification?, evidence_refs, conflict_group?}]`（批量 ≤20） | 必填证据引用校验；upsert/追加（同 subject+predicate+value 且来源相同视为幂等），写 `task_claims`；返回 ids + 冲突检测提示 |
| `list_claims` | `subject_type?, subject_id?, predicate?, verification?, limit, offset` | 分页读 claim（含 evidence 摘要） |
| `register_unknown` | `unknowns:[{question, target_type?, target_id?, kind?, priority?, why_important?, needed_evidence?, evidence_refs?}]` | 创建 `task_unknowns(status=open)`；去重键 `(target_type,target_id,kind,normalized question)`；返回 ids |
| `list_unknowns` | `status?, kind?, target_type?, limit, offset` | 分页读；返回 total/by_kind |
| `close_unknown` | `id, outcome(answered|waived|blocked), answer_claim_id?, resolution, evidence_refs` | answered 必须有 `answer_claim_id` 或 evidence_refs；waived 需 resolution 理由；blocked 需 resolution 说明缺什么；更新状态与 resolved_at |
| `record_observation` | `kind_hint?, source, origin_ref?, raw_summary, payload?, scope_status?, evidence_refs?` | 写 `task_observations(pending)`（脱敏截断 ≤500）；幂等键 `(task_id, source, origin_ref, raw_summary hash)` |
| `list_observations` | `disposition?(默认 pending), source?, limit, offset` | 分页读 observations + 总数 |
| `dispose_observation` | `id, disposition(linked|new_entity|ignored|external), target_entity_id?, entity?{kind,label,attrs,...}?, reason, evidence_refs` | 事务：`new_entity` 先 upsert entity 再挂 target；更新 disposition/reason；返回 entity_id |
| `register_evidence_source` | `kind, uri_ref, sha256?, scope_status?, discovered_by?` | 写 `task_evidence_sources`（去重按 task+kind+uri_ref+sha256），默认 unprocessed |
| `mark_evidence_source` | `id, state(processing|processed|partial), processed_stats?` / 或由 `upsert_entities/record_claims` 的 `consumes_source_ids[]` 自动累计 | 更新处理状态与统计（处理完才能计入 UK 清白） |
| `evidence_for` | `entity_id` 或 `query`（标签/域名/路由关键词）, `limit` | 聚合指定实体相关材料：已被引用的 claims、关联 facts（`recent_facts` 摘要）、`task_intelligence`、assets 字段、未处理 evidence_sources 中匹配的条目（返回引用与摘要，不吐原始大段） |
| `mark_channel` | `target_entity_id, channel, state(attempted_empty|partial|found|not_attempted), summary?, evidence_refs` | upsert `task_discovery_channels`（新 channel 自动插入）；`found` 建议附 evidence_refs |
| `system_overview` | `system_entity_id?`（缺省返回全部系统） | 返回 §4.3 投影（同为 `graph_overview.system_model` 的完整分页版本） |
| `epistemic_overview` | `limit?` | 返回 §4 四象限聚合与 `gaps[]`（供 recon/planner 按需拉取；planner 的 `graph_overview` 已内联摘要） |

工具归属与默认绑定（`agent/toolcatalog.go` `builtinToolsByAgent` 与 `server/recon_agent.go reconToolKeys`）：

- **recon**：`system_overview`、`epistemic_overview`、`entity_subgraph`、`upsert_entities`、`link_entities`、`register_entity_kind`、`record_claims`、`list_claims`、`register_unknown`、`list_unknowns`、`close_unknown`、`record_observation`、`list_observations`、`dispose_observation`、`register_evidence_source`、`mark_evidence_source`、`evidence_for`、`mark_channel`，以及现有 `insert_assets/list_assets/asset_neighbors/record_fact/record_intelligence/list_findings/node_detail/search_all_worker_traces/get_worker_trace`（保留）。
- **planner**：只读 `system_overview`、`epistemic_overview`、`entity_subgraph`、`list_unknowns`、`list_claims`、`list_observations`、`evidence_for`；写仅允许 `register_unknown`、`close_unknown`（waive 场景）/`mark_channel` 不需要（planner 不执行侦察），以及既有意图/目标工具。
- **worker**：保持既有工具；允许 `record_observation` 把执行中瞥见的新未知线索落进队列（不直接建 claim），`record_fact` 照旧。
- 工具表由 `BuiltinToolSeeds()` 自动播种；老库由既有启动迁移（`server/orchestration.go:1061` 附近的 seed 逻辑、或新增一次性 `ensureModelingToolBindings`）把新工具绑定到 `recon`（recon 是自定义 agent，需 `AddAgentToToolBinding` 幂等追加）。

---

## 6. 常驻信息收集 Agent（recon）改造

### 6.1 常驻意图与调度（`server/server.go`、`server/engine.go`、`db/exploration.go`）

- `seedStandingIntent`（`server/server.go:2751`）：summary 改为与“系统建模 + 缺口驱动侦察”一致；`payload` 可加 `standing_scope: "modeling"`（兼容旧字段）。
- 优先级：不再固定 `priority=1`。改为宿主计算 `standingPriority(taskID)`：存在高优先级 open KU / pending observation / 未尝试渠道时给 3–5，缺口清空后给 1。实现上在 `seedStandingIntent` 初始值与 `RequeueStandingIntent` 重排前读取投影的 gap 数设置 `payload.priority`（`Frontier` 取 priority 字段）——保持“与普通意图同池公平竞争”。
- 重排上限：`settleStandingIntent`/`RequeueStandingIntent` 当前 `standingMaxRuns=6` 固定；改为“硬上限 + 缺口条件”：硬上限保留（可由任务字段配置，默认 12），且当 `ModelingProjection` 显示无 open KU/无 pending observation/无 unattempted 渠道时，不再重排（自然结束）；反之在硬上限内继续重排。`RequeueStandingIntent` 增加可选 `shouldContinue func() bool` 参数或在调用处 `settleStandingIntent` 先查投影决定是否调用重排。
- 任务级开关：`tasks.standing_intel` 已存在；新增可选 `tasks.modeling_enabled BOOLEAN NOT NULL DEFAULT true`（默认开，旧任务兼容），关闭时 `system_overview/epistemic_overview` 空、自动 KU 派生与 standing 缺口条件停用，工具仍可显式写入。创建/更新任务 API（`server/server.go` 任务 DTO）透出此开关。

### 6.2 `prompts/recon.md` 重写（新正文，seed 版本递增）

新 SOP（每轮固定顺序，模型不再自选三类）：

1. **读投影**：先调 `system_overview` 与 `epistemic_overview`（或读启动消息注入的摘要）。输出里会给出 `gaps[]`、`pending_observations`、`unprocessed_sources`、`unattempted_channels`。
2. **优先消化 UK（不出新请求）**：对所有 `unprocessed_sources` / `unverified_claims` / `conflicts`，用 `evidence_for` 聚合已有材料，提炼为 `record_claims`（KK，必须有 fact/intelligence/traffic/asset 证据引用）或 `register_unknown`（KU）；处理完调 `mark_evidence_source`。发现互相矛盾或只有 inferred 的结论，登记为 unverified claim 并建 KU，禁止写进 verified。
3. **回答高优先级 KU**：从 `list_unknowns(status=open)` 里取 priority 最高的 1–2 条，执行低强度只读侦察后：写 `record_claims`（observed 才能 verified）→ `close_unknown(answered, answer_claim_id/evidence_refs)`；无法完成则 `close_unknown(blocked/waived, 理由)`。系统指纹/形态按 `skills/fingerprint-finder` 的标准落到 system 实体 attrs（`system_form`, `strategy_class`, `technologies`, `open_source_origin`, `waf`）并附证据引用。
4. **压缩 UU**：对 `unattempted_channels` 或 `pending_observations` 执行对应采集（低强度：页面/JS/robots/sitemap/响应头/DNS/CNAME/证书 SAN/vhost 探测/前缀差异/错误页/跳转目标），每完成一个渠道 `mark_channel(found|partial|attempted_empty, evidence)`。遇到未知形态（子站、CNAME 派生域、vhost、微前端/代理前缀、开放跳转外部目标、JS 中第三方 API、租户域）**不要硬塞进已有分类**：`upsert_entities` 注册/使用任意新 kind（如 `site/vhost_site/microfrontend_app/proxy_alias/external_target/derived_domain`）并用 `link_entities` 写明自由 `rel` 与 `attrs`（来源/证据）；外部目标 `scope_status=external` 仅记录不探测。对无法处理的原始线索写 `record_observation(pending)` 并保留来源原文摘要，不丢弃。
5. **上报**：`recon_report_hook` 提醒写一条结构化进展 fact：开盘引用本轮关闭的 unknown ids、新增/更新 claim 数、处理 source 数、观察处置数、剩余 top gaps 与下一步；不复述证据正文（编号引用即可）。提示词明确“fact 里不要塞结构化清单，清单用新工具写；fact 只写判断/线索与引用”。

### 6.3 `agent/recon_report_hook.go`

- 触发阈值保留（每 12 次工具调用、每 run 至多一次）。
- 文案改为：要求写“【信息收集进展#N】”fact，模板给出结构化 payload 建议字段（本轮 closed_unknowns / new_claims / processed_sources / disposed_observations / remaining_gaps_top / next_step），提示 `record_claims` 等工具已在进程内更新账本、fact 只做摘要引用。
- 可选：在触发时顺带调用一次投影（注入进提醒文本：“当前 open KU=x, pending obs=y, unattempted channels=z”，避免模型自己数）。

---

## 7. Planner 认知层改造

### 7.1 `graph_overview` 注入（`agent/tools.go:597 graphOverviewData()`）

在现有 `coverage/untested_surface/sites_without_endpoints/recent_facts/...` 之外新增两块（控制体积：聚合+样本+top gaps）：

```jsonc
"epistemic": {
  "known_knowns": {"claims": 12, "entities_by_kind": {...}, "verified_accounts": 1, "verified_permissions": 4, "findings": 2},
  "known_unknowns": {"open": 5, "blocked": 1, "waived": 0, "by_kind": {...},
                     "top": [{"id": 9, "question": "...", "target_type": "entity", "target_id": 3, "kind": "js_analysis", "priority": 80, "why_important": "..."}]},
  "unknown_knowns": {"unprocessed_sources": 2, "unverified_claims": 1, "conflicts": 0, "bare_entities": 3, "sample": [...]},
  "unknown_unknowns": {"pending_observations": 4, "unattempted_channels": 7, "unknown_kinds": ["vhost_site"], "external_refs": 2, "residual_statement": "..."},
  "gaps": [{"quadrant":"KU","kind":"js_analysis","target_type":"entity","target_id":3,"label":"...","priority":80,"why":"...","suggested_owner":"recon"}]
},
"system_model": {
  "system_missing": false,
  "systems": [{
    "entity_id": 1, "label": "example.com", "attrs": {"system_form":"enhanced","strategy_class":"C","technologies":["Spring Boot"],"waf":"..."},
    "checklist_gaps": ["js_analysis", "permission"],
    "routes": {"total": 12, "probed": 5, "unprobed": 7, "sample_unprobed": [...]},
    "features": {"total": 3, "without_routes": 1, "without_fact": 2},
    "js": {"bundles": 4, "analyzed": 1, "pending": 3, "sensitive": {"token": 1}},
    "accounts": 2, "permissions": {"allowed": 4, "denied": 1, "unknown": 6},
    "other_kinds": {"vhost_site": {"total": 1, "sample": [...]}}
  }]
}
```

实现：`graphOverviewData()` 在 `t.taskID > 0` 且 `t.modelingEnabled` 时调用 `db.BuildModelingProjection` / `db.BuildSystemOverview`（初始化一次投影计算？注意不要与 `graph_overview` 声明冲突——既有注释说态势已附在提示下方；实际由 `agent/tools.go:597` 在 `graph_overview` 工具与 planner prompt 的态势块两处共用 `graphOverviewData()`）。新增参数 `t.SetModelingEnabled(bool)` 由 server 按任务字段注入（与 `SetCoverageEnabled` 同范式）。

### 7.2 `prompts/planner.md` 增补（新章节「系统建模与四象限缺口审计」）

- planner 每轮读 `graph_overview.epistemic.gaps` 与 `system_model` 后，先做缺口归类：
  - **收集类缺口**（KU/UU/UK）：`suggested_owner=recon` 的由 recon 常驻意图补；recon 未开或缺口高价值/着急时 planner 也可直接派探索意图（summary 写清对应 unknown id/observation id/entity id）。
  - **测试类缺口**：对已建模的 `route/feature/endpoint/account`（KK）缺探索意图的，planner 正常下发意图，并在意图 payload 里带结构化锚点。
- 意图锚点（`add_intent`/`add_review_intent` payload 扩展，兼容旧字段）：`entity_ids`（目标/关联实体，0/1/多）、`unknown_ids`（本意图旨在回答的 KU）、`observation_ids`（处置目标）。去重逻辑：优先按 `target_executor` + 实体 id + unknown id 与 open/running 意图比对；summary 文本兜底。
- 缺口审计纪律：存在 `pending_observations>0`、`open KU`、`unattempted_channels` 且 worker 空槽 >0 时，本轮【必须】要么派对应意图（或确认 recon 常驻正在处理），要么调用 `waive_unknown`/说明理由；不能静默忽略。允许显式 `close_unknown(outcome=waived, reason)`（需理由）但高优先级 KU 默认不 waive。
- 未知前提纪律：若 planner 想基于 `unverified_claims`/`inferred` 结论派意图，必须先把该假设转为 open KU（`register_unknown`）或改为验证该假设的意图。
- 目标判定：`prove_goal` 语义保持；当目标是覆盖/巡检型或用户显式要求“建模/全面”时，prove 前必须核对 `epistemic` 的 KU/UU 前沿与 `system_model.checklist_gaps` 是否已清或已 waive（在 prompt 中给明确核对清单：open KU=0 或全 waived、pending_observations=0 或全部外部/忽略、unprocessed_sources=0、已声明渠道 attempted/waived 或明确标注预算边界）。**不改变现有普通渗透任务的目标达成型语义**。

### 7.3 意图执行侧（worker）

- worker 保持现有工具与提示词主线；补充一句：执行中观察到的新未知（新子域/vhost/前缀/外部跳转/异常响应）用 `record_observation` 入队，不要凭空建 claim；已有 `record_fact` 写结论时附 `asset_ids`（现有字段）并在需要时附 `entity_ids`（`record_fact` 新增可选字段透传到 fact payload/anchors）。
- 现有 `record_fact` 的 `factItem` 增 `entity_ids []int64`（可选，写入 payload.entities）；`insert_assets` 保持资产表写入不变，系统建模由 recon/planner 通过新工具做。

---

## 8. API 与前端

### 8.1 HTTP API（`server/server.go` 路由表新增，handler 新文件 `server/task_modeling.go`）

| 方法/路径 | 说明 |
| --- | --- |
| `GET /api/tasks/{id}/system-model` | 返回 `BuildSystemOverview(taskID)`（系统卡片 + 动态 kind 投影 + gaps） |
| `GET /api/tasks/{id}/epistemic` | 返回四象限聚合 `BuildModelingProjection`（含 `known_knowns/known_unknowns/unknown_knowns/unknown_unknowns/gaps`） |
| `GET /api/tasks/{id}/entities?kind=&q=&scope_status=&limit=&offset=` | 分页实体列表（支持任意 kind） |
| `POST /api/tasks/{id}/entities/upsert` | 操作员手建/修正实体（走同一 store 校验，需 `evidence_refs` 或 `manual` 备注） |
| `GET /api/tasks/{id}/entities/{entityID}/subgraph?depth=2` | 实体邻域（节点+边） |
| `GET /api/tasks/{id}/observations?disposition=pending&limit=&offset=` | 观察队列 |
| `POST /api/tasks/{id}/observations/{obsID}/dispose` | 操作员处置（linked/new_entity/ignored/external + reason） |
| `GET /api/tasks/{id}/unknowns?status=open&limit=&offset=` | KU 列表 + by_kind 统计 |
| `POST /api/tasks/{id}/unknowns/{unknownID}/close` | 操作员 waive/answer |
| `GET /api/tasks/{id}/claims?subject_type=&subject_id=&verification=` | claim 列表（含 evidence 引用摘要） |
| `GET /api/tasks/{id}/entity-kinds` | 动态 kind 列表（内置 + 运行时声明） |

- 所有 handler 复用现有 `s.m.Task(id)` 归属检查、`writeJSON`/`writeErr` 规范；任务不存在 404；参数校验 400；分页返回 `{items,total}`。
- DTO 与 store 层分离（`db/modeling*.go` 实现，server 只做映射），供 `graph_overview` 与 tool 复用同一函数。
- `taskCoverage`/`taskCoverageGraph` 保持不动；新 API 增量并存。

### 8.2 前端「系统建模」tab（`web/src/app/(main)/function/tasks/detail/`）

- `TAB_GROUPS` 的「产出」组新增 `{ value: "modeling", label: "系统建模" }`；`page.tsx` `TabsContent value="modeling"` 挂载 `SystemModelingTab`（新目录 `_tabs/system-modeling/`）。`web/src/lib/task-detail-tab.ts` 默认 tab 逻辑不变（可后续在无 finding 且任务开了 modeling 时选此页，Phase 4 可选）。
- 新组件（沿用现有 shadcn/ui + React Query/useEffect 拉取模式；API 封装加到 `web/src/lib/api/tasks.ts` + `web/src/lib/types.ts` 类型）：
  1. **四象限总览卡**（`epistemic` API）：KK/KU/UK/UU 四格计数与关键样本；`gaps[]` 列表（按 priority，显示 suggested_owner 与“为什么”）；点击条目跳转对应区域/实体抽屉。
  2. **系统卡片区**（`system-model`）：每个 system 显示形态/A-E 策略/技术栈/开源二开依据/WAF/置信度/证据数，缺失项用占位+对应 KU 提示；支持多系统切换。
  3. **动态实体浏览**：kind 下拉来自 `/entity-kinds`（运行时新 kind 自动出现），表格列按 kind 自适应（label/canonical_key/scope/status/confidence/证据数/attrs 通用键值展开）；点击行打开实体抽屉（`entity_subgraph`：attrs、rel 边列表、关联 claims、unknowns、observations、证据引用）；“其他实体”分组自动收纳未知 kind，无白名单分支。
  4. **路由/功能/JS/账号权限投影**：仅在对应 kind 存在时渲染——路由表（来源/是否探测/认证态/参数/关联 endpoint）、功能清单（关联路由/已测态）、JS 资产（分析状态/敏感项脱敏计数）、账号×资源权限矩阵（allowed/denied/unknown 着色 + 证据引用，账号间差异高亮）。未知 kind 不渲染专属投影，走通用实体卡片。
  5. **观察处置队列**（`observations`）：pending 列表（来源/原文摘要/关联/时间），操作：归类为已有实体、登记新实体（kind+label，支持新建 kind）、忽略（填理由）、标外部；操作后刷新四象限计数。
  6. **未知清单**（`unknowns`）：open/blocked/waived 分栏，显示问题/target/优先级/所需证据/创建者/关联意图；支持操作员 waive/close。
- 轮询：任务 `status=running` 时 4–5s 刷新 `epistemic` 与 `system-model`（与现有详情页刷新策略一致，复用已有 hooks/组件风格）。

---

## 9. 判停与验收语义（与现有目标达成型并行）

- **普通渗透任务**：保持现有目标达成型判停（planner `prove_goal` 等）；`epistemic` 作为规划输入，不强制阻断收官，但在任务结束摘要中给出四象限边界（避免“目标达成”被误读为“全覆盖”）。
- **覆盖/巡检型或显式开启建模验收的任务**（新增可选字段 `tasks.modeling_acceptance` 或复用任务策略配置，默认 false）：
  - 允许判“建模/覆盖收口”的条件（由宿主计算）：`open KU` 中非 waived 为 0 或全部 high-priority 已 answered/waived；`pending_observations=0`；`unprocessed_sources=0`；所有已声明渠道对 in-scope 主目标为 `attempted_empty|partial|found` 或 waive（可保留预算边界声明）；`system_missing=false`（已有系统画像）或显式 waive。
  - 验收结果必须同时输出 `residual_statement` 与未尝试渠道列表（不声称“无未知”）。
- 该语义不引入固定维度模板；只使用本层账本的通用状态。

---

## 10. 分阶段实施计划与文件清单

### Phase 0：DDL 与 Store 基础（后端地基）

- `db/schema.sql` 末尾追加 §EPISTEMIC-MODEL：`task_entity_kinds`、`task_entities`、`task_entity_edges`、`task_observations`、`task_claims`、`task_unknowns`、`task_evidence_sources`、`task_discovery_channels`；`tasks` 增列 `modeling_enabled BOOLEAN NOT NULL DEFAULT true`、`modeling_acceptance BOOLEAN NOT NULL DEFAULT false`（`ALTER TABLE ... ADD COLUMN IF NOT EXISTS`）。
- 新文件 `db/modeling.go`：实体/关系/观察/claim/unknown/source/channel 的 CRUD、证据引用校验（函数 `validateEvidenceRefs(taskID, refs)` 支持 `fact/intelligence/traffic/finding/manual/asset`）、scope 约束、幂等 key 与合并逻辑、内置 kind/渠道 seed (`EnsureModelingSeed(taskID)`)。
- 新文件 `db/modeling_keys.go`：`ModelCanonicalKey`、`normalizeRoutePath` 等纯函数（带单测）。
- 新文件 `db/modeling_projection.go`：`BuildModelingProjection`、`BuildSystemOverview`、`deriveUnknowns(taskID)`（自动 KU upsert，幂等）、`ModelingGaps`；`EpistemicOverview`/`SystemOverview` 类型（json tag 与 §4/§7.1 一致）。
- `db/db_test.go`/新 `db/modeling_test.go`：store 校验、去重、scope 收紧、投影四象限分类、自动 KU 派生、渠道 seed。

### Phase 1：工具与注入

- `agent/modeling_tools.go`：§5 全部工具（`ToolSet` 方法 + 参数 schema；写工具复用 `writeTool` 模式、证据校验错误信息清晰）；`agent/tools.go` 的 `PlannerTools()`/`WorkerTools()`/recon 使用处接入对应只读/写工具集合。
- `agent/toolcatalog.go`：`builtinToolsByAgent()` 加入新工具映射（planner 绑定只读 + register/close unknown；recon 通过 `server/recon_agent.go reconToolKeys` 追加）。
- `server/recon_agent.go`：`reconToolKeys` 增加新工具；新增老库幂等绑定迁移（类似 `ensureModelingToolBindings()` 在 server 启动/seed 阶段调用）。
- `agent/tools.go`：`graphOverviewData()` 增加 `epistemic` 与 `system_model` 摘要（受 `t.modelingEnabled` 控制；`SetModelingEnabled` 新 setter，由 server 装配任务时按 `tasks.modeling_enabled` 注入，参考 `SetCoverageEnabled`）；`add_intent`/`add_review_intent` schema 增可选 `entity_ids/unknown_ids/observation_ids`（落 payload）；`record_fact` 增可选 `entity_ids`。
- `server/task_modeling.go` + `server/server.go`：§8.1 路由注册；任务 DTO/创建/更新透出 `modeling_enabled`/`modeling_acceptance`。
- 测试：`agent/modeling_tools_test.go`（nil store 构造安全、schema 覆盖、工具调用写库与证据拒绝）、`server/task_modeling_test.go`（API 返回形状、权限/404）、`agent/tools_test` 扩展示例。

### Phase 2：常驻 recon 与 planner 改造

- `prompts/recon.md` 重写（§6.2）；`agent/promptcatalog.go` 的 `ReconDefaultPrompt` 引用自动更新；`server/recon_agent.go` 增 `reseedReconPrompt` 新版本 flag（沿用 v2 模式，如 `recon_modeling_v3`）。
- `server/server.go:seedStandingIntent` 调整 payload/summary、优先级按缺口；`server/engine.go:settleStandingIntent` 增加缺口条件与硬上限（保留默认值，新增任务级配置可选）；`db/exploration.go:RequeueStandingIntent` 支持调用方传入“是否继续”或保持 maxRuns 并在 server 侧先判断投影。
- `agent/recon_report_hook.go` 文案与（可选）投影注数。
- `prompts/planner.md` 增补 §7.2 章节（四象限缺口审计、结构化锚点、未知前提纪律、建模验收核对）；`agent/promptcatalog.go` 对应 prompt 变更走既有 `reseedPlannerPrompt` 版本 flag 机制。
- 测试：prompt 快照/关键片段断言（仓库已有 `planner_domain_templates_snapshot_test.go`/`recon_report_hook_test.go` 风格）；standing 重排条件单测；planner `graph_overview` 包含 `epistemic`/`system_model` 的结构测试。

### Phase 3：前端「系统建模」tab

- 新增 `web/src/app/(main)/function/tasks/detail/_tabs/system-modeling/`（`index.tsx` + 子组件：`epistemic-cards.tsx`、`system-cards.tsx`、`entity-browser.tsx`、`route-projection.tsx`、`permission-matrix.tsx`、`observation-queue.tsx`、`unknown-panel.tsx`）。
- `web/src/lib/types.ts` 加 `EpistemicOverview`/`SystemOverview`/`TaskEntity`/`TaskObservation`/`TaskUnknown`/`TaskClaim`/`TaskEntityKind` 等类型；`web/src/lib/api/tasks.ts` 加对应请求方法；`web/src/lib/api.ts` `API_KEYS` 追加键。
- `detail/page.tsx` `TAB_GROUPS`「产出」组加 `{value:"modeling",label:"系统建模"}` 与 `TabsContent`；`page.tsx` 相关状态/轮询接线（与既有 tab 一致）。
- `npx tsc --noEmit`、`npx biome check`、`npm run build:static` 通过；本地/线上用真实任务核对渲染。

### Phase 4：端到端验收与运维文档

- 真实任务端到端（见 §11）。
- 文档：本文件保留为实施基线；README 文档表加一行链接；`ARCHITECTURE.md` 增补文件职责；`CHANGELOG.md` 记录。
- 构建/部署（沿用现有流程）：`go test ./...` 相关包、`cd web && npm run build:static`、`rsync web/out -> server/webui/dist`、`go build -tags embedui -o /tmp/rt-engine ./cmd/artex`、重启 `artex.service` 并核对 `/api/health` 与页面 200。

---

## 11. 验收标准（端到端）

### 11.1 功能验收（按顺序可核对）

1. **系统画像**：对测试目标（含自研/二开类站点）跑任务后，`GET /api/tasks/{id}/system-model` 返回至少一个 `system` 实体，含 `system_form/strategy_class/technologies/open_source_origin/waf` 中可判定项与 `evidence_refs`；缺失项变为 `open` KU（`kind=system_form` 等）。
2. **路由/JS/功能/账号权限投影**：
   - recon 分析 JS 后，`route` 实体 `attrs.source` 含 `js`/`html`/`traffic` 且 `probed` 标识正确；`js_artifact` 状态从 `pending` 变 `analyzed`，其在账本中产生的敏感项（经 claim/attrs）可见；
   - `feature` 与 `route` 有 `feature_route` 边；`account` 与 `permission_grant` 形成账号×资源矩阵（allowed/denied/unknown + 证据），不同账号差异可在投影中看到；
   - 未建模前的自动 KU（如 `route_probe`、`js_analysis`、`permission`）在补测后变 `answered`，对应 claim 进入 KK。
3. **未知形态**：遇到子站/vhost/代理前缀/外部跳转目标等，账本中能以运行时新 `kind`（无需改代码/schema）存在，`link_entities` 的关系与 `attrs` 可查，前端「系统建模」tab 的 kind 下拉自动包含该新 kind，实体抽屉可见 attrs/边/证据；外部目标 `scope_status=external` 不会被主动探测，且计入 `unknown_unknowns.external_refs`。
4. **观测处置**：平台/worker 记录的 `pending` observation 经 `dispose_observation` 后计数归零（`epistemic.unknown_unknowns.pending_observations=0`），被处置项可在实体/claim/忽略/外部列表中回溯；
5. **四象限与缺口**：`GET /api/tasks/{id}/epistemic` 返回四象限非空结构，`gaps[]` 随任务推进逐步减少（可用两次快照对比：open KU、pending obs、unprocessed sources、unattempted channels 至少关键项单调下降或显式 waived）；
6. **自动 KU 幂等**：重复调用投影/任务重启不会重复创建同一 `(target, kind)` 的自动 unknown（唯一约束/去重断言）。

### 11.2 回归验收

- 既有任务流程（planner 动态意图、worker 执行、prove_goal 目标达成、审核流、常驻 standing 重排、`coverage`/`coverage-graph` API、前端任务详情所有既有 tab）全部保持行为不变；
- `graph_overview` 新增块控制在预算内（建议对单任务样本 JSON 大小断言上限，例如 `epistemic` ≤ 8KB、`system_model` 每系统样本 ≤ 4KB，超出截断为样本+计数）；
- `go test` 相关包（`db`、`agent`、`server`）与前端 `tsc`/`biome`/静态构建全绿；服务重启后 schema 幂等、旧库迁移无报错。

### 11.3 安全与边界验收

- 所有写工具拒绝无证据引用或引用不属于本任务的对象；
- `scope_status=external/pending_scope` 实体/观察永不进入主动探测目标（工具层校验 + recon prompt 双保险）；
- 敏感信息（JS 中的 token/密钥）在 claim/observation/前端中只存脱敏摘要与引用，不复述明文；凭据只在已有 `task_intelligence`/`assets.auth` 既有受控存储中。

---

## 12. 风险与应对

| 风险 | 应对 |
| --- | --- |
| 投影/自动 KU 太多把 planner 上下文撑爆 | 投影只输出聚合 + 每类 top-N 样本 + `gaps[]`（cap 12）；详细读走分页工具；自动 KU 按目标对象聚合而不是逐条爆 |
| 模型不按新工具写、继续往 fact 塞结构化内容 | recon/planner prompt 明确“清单/结构化写入专用工具，fact 只写判断与引用”；`recon_report_hook` 提醒；投影仍兼容从 fact 读旧数据（不破坏历史任务） |
| 新工具校验导致写入失败率高 | 证据引用支持 `fact/intelligence/traffic/finding/manual`；错误信息列出可用引用来源与查询工具（`record_fact` 返回 id、`list_findings`/`evidence_for`）；批量写入逐条返回结果与错误，不整批回滚 |
| 未知 kind 泛滥/重复近义 | `register_entity_kind` 返回已有 kind 列表供参考；`canonical_key` 归一化；前端按 kind 分组可读；允许操作员合并/忽略（Phase 0 可加 status/aliases，后续迭代） |
| 常驻 recon 重排无界或过早停 | 硬上限 + 缺口条件双约束；`standingPriority` 动态化；投影可见剩余缺口，停顿可被 planner 补派 |
| 性能：每次 `graph_overview` 都做全量投影计算 | 投影为几条聚合 SQL + 内存拼装；必要时按任务缓存（以 `updated_at`/账本写入计数失效）或在 Phase 1 控制查询条数（示例：单任务实体/claim 规模 < 数千） |

---

## 13. 明确不做（非目标）

- 不引入覆盖矩阵/固定维度枚举/固定检查项模板的“覆盖引擎”；测试意图仍由 planner 自由下发。
- 不改动 AIP 或任何外部系统；本设计完全在 ALKAID 自身 schema/工具/提示词/前端内实现。
- 不把 recon 常驻意图改成多路常驻 worker 通道；维持“占普通 worker 槽位、同池竞争、低优先级背景补齐”的现有调度语义。
- 不破坏现有探索图（`exploration_nodes/facts/findings`）、资产表、情报表、覆盖图；新层是增量投影与工具。
