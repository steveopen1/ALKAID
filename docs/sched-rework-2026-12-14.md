# 调度层改造记录：worker 4 路 + planner 空槽封顶

> 日期：2026-12-14
> 对象：ARTEX（`/root/work-arTex/src-tree`，rt-engine @ 8787）
> 参照：Gatyusha Desktop 0.1.8 调度内核（`pi-engine.js` supervise/workerCount/plan）
> 备份：git tag `backup-before-sched-rework`（345bd15e）+ bundle `backup-sched-1214-2002.bundle` + DB 快照

---

## 一、改造前的诊断（推翻了历史结论）

### 1.1 历史报告说「worker 饿死」，实测是反的

早期几份报告都判断「意图供给不足 → worker 饿死」（依据：exp30 平均 open 意图 0.58、
work#3 只有 34% 时间活跃）。**这个结论是把任务暂停期算进了分母。**

按活跃段重算（相邻 activity 事件间隔 >5min 视为中断，只看最长连续段）：

| 任务 | 活跃时长 | 平均 worker 并行 | 全空闲占比 | 排队意图 |
|---|---|---|---|---|
| 30 | 133min | 2.46 / 3 | 5% | — |
| 28 | 335min | **2.88 / 3** | **0%** | **19.3（最大30）** |
| 26 | 522min | 2.60 / 3 | 1% | 3.8 |
| 19 | 369min | 2.62 / 3 | 0% | **15.7（最大28）** |
| 17 | 760min | 2.66 / 3 | 0% | — |

最硬的指标：**worker LLM 调用间隔中位 5 秒**（3 worker 并发下，每 worker 约 15s 一轮）。

**结论：worker 几乎从不空闲（0–5%），而队列稳定积压 15–20 条意图。**

### 1.2 真正的瓶颈是 worker 数

| 项 | 实测 |
|---|---|
| 意图产出速率 | **12–25 条/小时** |
| 意图消费能力（3 worker × 约 34min/意图） | 约 **5.3 条/小时** |
| 结论 | 供给是消费的 **3–5 倍**，队列单调变深 |

旁证：task17 的 200 条意图只有 27 条 done（14%）——不是执行失败，是**排不上队**。

---

## 二、参照的喀秋莎机制（代码实证，0.1.8）

### 2.1 槽位驱动 planner（`pi-engine.js:1539` supervise）

```js
const slots = Math.max(0, MAX_WORKERS - st.active)
if (!slots) { await this.waitIntentSettled(run, HEARTBEAT_MS); continue }
run.plannerRound++
const r = await this.plan(...)      // 有空槽才规划
startWorkers()                       // 规划后按需扩 worker
```

**方向：槽位驱动 planner，而非 planner 驱动槽位。**

### 2.2 落库前双重封顶（`plan()`）

```js
const free  = MAX_WORKERS - intentStats(taskId).active
const cap   = round === 1 ? 7 : 8
const limit = Math.min(cap, free)
if (!limit) return { created: 0 }
for (const raw of items.slice(0, limit)) { ... }   // 物理截断
```

### 2.3 worker 数跟随活跃意图（`workerCount()`）

```js
return Math.min(MAX_WORKERS - reserve, Math.max(run.workers, st.active - reserve))
```

### 2.4 结算即唤醒（零 debounce）

```js
notifyIntentSettled(run) { run.settleWaiters?.shift()?.() }   // 直接 resolve supervise
```

### 2.5 常量

`MAX_WORKERS=8` / `MAX_INTENTS_PER_ROUND=8` / `MAX_FIRST_ROUND_INTENTS=7` /
`HEARTBEAT_MS=60s` / `FAST_HEARTBEAT_MS=15s` / `INTENT_STALL_MS=10min` / `INTENT_MAX_MS=30min`

---

## 三、实施的三项改动

### 3.1 worker 默认 3 → 4（`server/manager.go`）

```go
defaultWorkers = 4
```

用户仍可用 `settings.workers` 覆盖，任务级 `tasks.worker_count` 优先。
（喀秋莎 MAX_WORKERS=8 另加 4 路常驻层；4 是保守起点。）

### 3.2 planner 按空槽封顶（`db/exploration.go` + `agent/tools.go` + `agent/planner.go` + `server/task_llm.go`）

- 新增 `CountActiveIntents()`：`state IN ('open','running')` = 已占槽位
- `ToolSet.capIntentsToFreeSlots()`：落库前截断到 `workerCount - active`
- **只对 planner 生效**：worker/main 直投是人的明确意图，不该被槽位饿掉
- 槽位满时返回明确文案（"等它们收尾唤醒后再派"），避免模型误判失败重试
- 批量返回附 `skipped_by_slot_limit`
- 计数失败 / `workerCount=0` / 无任务上下文 → 一律放行（不因一次读库失败丢整轮）
- worker 数解析器与 `engine.Run` 展开槽位同口径（`workerCountForTask`）

### 3.3 槽位满时跳过 planner（`server/engine.go`）

**这项是测试中新发现的浪费**：task40 的 4 条意图全在跑时，planner 仍被唤醒跑了
**7 轮、9,879 output token，一条意图都派不出**（已被 3.2 截断为 0）。

对齐喀秋莎的 `if (!slots) continue`，在 plannerLoop 的 guard 链补同一道闸：

```go
if active >= workerCount { drainTriggers(); return }   // 不调模型
```

不丢唤醒：意图结算走 `NotifyDone`，槽位腾出后自然恢复；心跳兜底。

### 3.4 附带改动

- worker 槽位数日志 Debug → Info（吞吐/积压排障第一现场）

---

## 四、实测结果

### 4.1 开关型验证

| 项 | 证据 |
|---|---|
| worker = 4 | `[engine] task 40 worker 槽位：跟随全局 4（实际 4）`，`work#1/2/3/4` 同时领取 |
| 空槽封顶 | planner 一次提交正好 4 条 `{"created":true,"ids":[3310,3311,3312,3313]}`，队列深度 0 |
| 槽位守卫 | `[engine] task 28 planner 跳过：21 个意图已占满 4 个 worker 槽位，等结算唤醒` |
| 补位闭环 | #3313 done → NotifyDone 唤醒 planner → 补 1 条 → 回到 4 条满载 |

### 4.2 同量级任务对照（都是专项测试类）

| 指标 | task33（改前，3 worker） | task40（改后，4 worker） | 变化 |
|---|---|---|---|
| worker input 中位 | 52,031 | **31,422** | **−40%** |
| worker output 中位 | 651 | **426** | **−35%** |
| worker 延迟中位 | 9,749ms | **7,783ms** | **−20%** |
| planner 轮次 | 34 | **14** | **−59%** |
| worker LLM 调用数 | 254 | 113 | −56% |

> 计数为导出时刻快照；task40 仍在运行，最终数值会继续增长。

> 注：input/output 的下降主要来自此前已上线的「思考开关按角色/意图覆盖」，
> 本轮的贡献是 planner 轮次减半与 4 路并行。

### 4.3 全局口径（12-14 12:00 UTC 之后，含老任务）

| 指标 | 改造前基线(12-09~12-10) | 改造后 |
|---|---|---|
| worker 延迟中位 | 9,879ms | **6,151ms** |
| worker output 中位 | 611 | **295** |
| worker input 中位 | 63,891 | 80,693（老任务上下文大，非本改动导致） |

### 4.4 限流风险：不成立

- 历史 10 天内同时活跃任务数：**1 个 = 1,629 分钟 / 2 个 = 64 分钟 / 3 个 = 2 分钟**
- 实际并发压力：**1 任务 × 4 worker = 4 路**
- `llm_usage` 中无 429/402/quota 限流记录（日志里的 "402/429" 均为端口号与连接重置）
- 近 3 天调用错误率约 3%，非限流

---

## 五、与喀秋莎仍存在的差距

| # | 差距 | 喀秋莎 | ARTEX 现状 | 影响 |
|---|---|---|---|---|
| 1 | 意图级看门狗 | STALL 10min / MAX 30min | 只有任务级 deadline | 单意图可能长时间占槽 |
| 2 | 结算即唤醒 | 零 debounce，直接 resolve | debounce 800ms | 轻微，可接受 |
| 3 | 常驻层 | 3 需求层 + 1 深测，不占 planner | 任务级开关（1 条，占 worker 槽位）| 见 §七 |
| 4 | claim 退避 | 250ms→2s 指数 | 固定 800ms | 影响小 |
| 5 | worker 弹性 | min(8, max(base, active)) | 固定 4（用户可调） | 单任务场景够用 |

**当前单任务场景下，1 和 5 的收益有限；2/4 影响很小。3（常驻层）已改为任务级开关，见 §七。**

---

## 六、回滚方法

```bash
cd /root/work-arTex/src-tree
git reset --hard backup-before-sched-rework
# 或仅回滚 DB 侧配置：
python3 - <<'PY'
import psycopg2
c=psycopg2.connect("postgres://...")
c.autocommit=True; c.cursor().execute("delete from settings where key='workers'")  # 恢复默认
PY
```

二进制：`cp /tmp/rt-engine.bak-* /tmp/rt-engine && systemctl restart artex.service`

---

## 七、信息收集常驻（2026-12-14 追加）

### 7.1 与喀秋莎的差异取舍

喀秋莎的常驻层是 3 条需求 + 1 条深测、**不占 planner 的 worker**，代价是反复扫同样的面。
ARTEX 不做常驻常开，改成一个**任务级开关**：

| 项 | 实现 |
|---|---|
| 条数 | 1 条（登录入口 / 路径清单 / OSINT 三向合并，避免拆 3 条各扫一遍） |
| 槽位 | **占普通 worker 槽位**，与 planner 派发的意图同池竞争，不额外开通道 |
| 重排 | 意图结算为 `done` 时重排回 `open`；`blocked`/`exhausted` 不重排（重排只会重复失败） |
| 上限 | `standingMaxRuns = 6`（单条意图约 30min → 约 3 小时常驻） |
| 下限 | worker < 2 不生效（否则整个任务只剩信息收集在跑） |
| 开关 | 建任务勾选 + 任务配置页（探索策略分组下）运行中随时开关 |

### 7.2 关键代码

- `db/exploration.go`：`RequeueStandingIntent` / `HasActiveStandingIntent` / `StopOpenStandingIntents`
- `server/engine.go`：`settleStandingIntent(t, intentID, state)`，在 `NotifyDone` **之前**调用
  ——重排后它是 `open`，planner 的槽位守卫会把它算作已占槽，正好保持「常驻只吃自己那一格」
- `server/server.go`：`seedStandingIntent`（含 worker≥2 守卫）
- `server/task_metadata.go`：PATCH `standing_intel` 的运行中副作用（开→补发、关→撤排队项）

### 7.3 实测（task41，worker_count=2）

```
21:26:39 [engine] task 41 planner 跳过：2 个意图已占满 2 个 worker 槽位，等结算唤醒
21:27:17 [worker work#2] task 41 意图 #3345 结束: done
21:27:17 [standing] task 41 常驻意图 #3345 已重排回 open（占 worker 槽位，跑完继续）
21:27:17 [worker work#2] task 41 领取意图 #3345
```

| 场景 | 结果 |
|---|---|
| 默认建任务（不传 seed_first_intent） | 种子意图直接落库（`origin=seed`），无需等首轮 planner |
| 显式 `seed_first_intent=false` | 无种子意图，走先规划再执行（21:30:28 首轮 planner → 21:30:40 领到意图）|
| `standing_intel=true`, worker=2 | 常驻意图落库、跑完重排、占满 2 槽时 planner 被跳过 |
| `standing_intel=true`, worker=1 | `worker 槽位仅 1 个，跳过信息收集常驻（至少需要 2 个）` |
| 重复 PATCH true | 幂等，不重复下发 |
| PATCH false | 排队中的常驻意图 → `stopped`，在跑的那条跑完即止 |

单测：`db/standing_intent_test.go`（非常驻不重排 / 仅终态可重排 / 次数上限 / 活跃判定 / 撤销 / 列往返），全部通过。

### 7.4 第二轮：修三处口径 + 做成可选 agent（2026-12-14 晚）

第一轮实现里有三处问题，实测发现后修掉：

| 问题 | 原因 | 修法 |
|---|---|---|
| 不够「让位」 | 优先级给了 6，意图价值分 +12 处在中游；队列浅时排前面、深时排后面，行为不可预测 | 改 1（+2 分），明确排在队尾，只在槽位空闲时补位 |
| aging 一直满额 | 重排不刷 `created_at`，`priority + min(等待/600, 12)` 的兜底项永远 +12，永久钉在队首 | 重排时 `created_at=now()`，与新意图同起跑线 |
| UI 说 6 次实际 7 轮 | 常量是「重排次数 6」，加上初版 1 次 = 总 7 轮 | 文案统一写「最多重排 6 次（共 7 轮）」 |

**做成可选 agent**（用户要求「策略开关时可选指定这个信息收集 agent」）：

- 内置 agent 不能声明 `executor_key`（schema CHECK + `resolveExecutor` 三层校验），所以 `recon` 建成**自定义 agent**（与「漏洞复测」「报告撰写」同款），预置提示词 + `executor_key=recon` + 9 个工具绑定。
- 常驻意图通过 `payload.executor` 路由，与种子意图的 pre_agent 走同一条 `RunCustomExecutor` 链路。
- 任务级 `tasks.standing_agent` 覆盖：空=内置 recon；非空=该自定义 agent 的 executor_key（建任务与 PATCH 都校验，非法值 400）。
- 前端：建任务对话框 + 任务配置页都有下拉选择。

**连带修掉的两个真 bug**（都是「指定 agent」这条新路径暴露的）：

1. **自定义执行器不复用会话**：`RunCustomExecutor` 原来每轮 `captureRun` 建全新会话，常驻意图重排一次就从零推导一遍。改为可选传入 `Transcript`，session id 用 `exp{expID}-exec-{agentKey}-i{intentID}`（带 exec 前缀，与 worker 会话隔离），有历史时续跑。
2. **nil Provider 直接 panic**：recon 的 `llm_profile_id` 是 NULL → `providerForProfile(0)` 返回 nil → 传给 harness 后在 `streamAndExecute` 空指针 panic，整个 worker goroutine 挂掉（实测 task46 意图 #3366）。修法两层：
   - 引擎侧：agent 没绑 profile 时回退到**本任务的 worker provider**（用任务的模型跑是最合理的默认）；仍拿不到则判执行器不可用、回退默认 worker，而不是硬跑。
   - harness 侧：`CallModel`/`CallModelSync` 为 nil 时返回普通 error 而不是解引用（这类配置问题不该拖垮整个 goroutine）。

**实测（task47，worker_count=2）**：

```
23:08:19 executor 路由命中：意图 #3372 executor=recon
23:08:19 [executor] 自定义执行器启动：agent=信息收集（recon）
23:09:20 planner 跳过：2 个意图已占满 2 个 worker 槽位
23:11:08 [executor] 自定义执行器完成：写入=1 终止=completed
23:11:08 [standing] 常驻意图 #3372 已重排回 open
23:11:08 [executor] 自定义执行器启动：agent=信息收集（recon）   ← 同一意图续跑
```

transcript 分轮统计（同一意图 #3372）：

| 轮次 | 调用 | input | 命中缓存 | output |
|---|---|---|---|---|
| 1 | 8 | 101,521 | 82,944 | 2,416 |
| 2 | 7 | 155,587 | 129,920 | 3,569 |
| 3 | 3 | 82,094 | 52,992 | 2,170 |

第 2 轮 input 里有 130K 命中缓存，证实确实在续用上一轮上下文而不是从零开始。

### 7.5 心跳静置守卫（2026-12-14 深夜）

**问题**：planner 心跳是无条件按 `plan_heartbeat_seconds`（默认 60s）触发的。worker 正在长跑
（一次 nmap/大批量请求要几分钟）、没有任何边沿事件时，planner 仍每 60s 空转一轮——这一轮既派不出
意图（槽位没空或方向已覆盖），又平白烧掉一次模型调用。

**改法**：心跳加「静置守卫」，判据用 `lastAct`（任何 activity 都会 `e.touch` 刷新它）：

```go
func shouldSkipHeartbeat(lastActivity, lastRound int64, interval time.Duration, now time.Time) bool {
	if lastRound == 0 || now.Sub(time.Unix(lastRound, 0)) >= heartbeatReviewEvery*interval {
		return false // 兜底周期复查
	}
	if lastActivity == 0 {
		return false
	}
	return now.Sub(time.Unix(lastActivity, 0)) < interval
}
```

**为什么要 `lastRound` 兜底**：只看 `lastAct` 有个反向漏洞——worker 陷入「持续有活动但毫无进展」
的空转（反复重试同一个失败请求、循环打转）时，`lastAct` 永远新鲜，心跳因此永不触发，planner
再没机会去 `kill_work` 掉它。所以加一条硬兜底：距上次**真正跑过**的规划 ≥ `heartbeatReviewEvery`
（=10）个间隔时，无视活动新鲜度强制放行一轮。

`lastRound` 只在 `runRound` 真正跑完一轮后更新；提前 return 的守卫（暂停/终态/待审/槽位满/goalless）
都是纯 Go、不调模型，不算「跑过」，不更新是对的。

**实测（task48，`plan_heartbeat_seconds=15`，worker_count=2）**：

```
23:36:16 worker 领取意图 #3378        ← 开始干活
23:36:32 规划中…(heartbeat 触发)      ← 任务起 16s 的首次心跳，正常
23:37:26 规划完成
23:39:57 规划中…(heartbeat 触发)      ← 间隔 151s ≈ 10×15s 的周期复查兜底
23:40:23 规划完成
```

23:37:26 → 23:39:57 之间 **151 秒零规划轮**。改动前这里应该出现约 10 次心跳规划。
跳过本身是 Debug 级日志（`xlog.Debugf`），INFO 里看不到，所以日志里「跳过」计数为 0 属预期。

单测：`server/heartbeat_skip_test.go` 七条边界（含「恰好等于间隔」的 `<` vs `>=` 分界）+ 倍数合理性检查。
