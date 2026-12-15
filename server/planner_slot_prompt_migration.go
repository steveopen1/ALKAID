// planner_slot_prompt_migration.go：一次性迁移——把「空槽优先」的 planner 提示词
// 刷入存量库（内置 planner 模板 + 当前提示词 + 任务级默认快照）。
//
// 背景：planner 此前看不到 worker 槽位水位，于是 running=1 / worker=4 时按硬底线
// 判定「无需强派」，剩余空槽空转到任务结束（实测 task55 三轮规划 0 意图，
// work#1/2/3 工具调用为 0）。提示词新增 work_slots 指引后，光改代码默认不够：
// planner 实际吃的是「任务级快照（①）」→「库里的默认模板（③）」这条链，所以必须
// 把库里那两份也刷掉，否则存量任务仍然按旧文案规划。
//
// 只刷「等于旧内置默认」的行：用户自定义过的模板/快照不能动——那是人的配置，
// 不是我们的默认值。任务快照存的是模板原文（含 {{.Goal}} 占位符），可直接比对。
package server

import (
	"fmt"

	"artex/agent"
	db "artex/db"
)

const plannerSlotPromptMigrationKey = "planner_work_slots_prompt_v1"

func upgradePlannerSlotPrompt(pg *db.DB) error {
	if v, ok, err := pg.GetSetting(plannerSlotPromptMigrationKey); err != nil || (ok && v == "done") {
		return err
	}
	seed := agent.BuiltinPromptSeeds()["planner"]
	if seed == "" {
		return nil
	}

	// ① 先取当前内置默认正文（= 旧默认），后面用来识别「还是旧默认」的任务快照。
	//    必须在 UPDATE 之前读，否则改完就再也分不清用户自定义和我们的旧默认了。
	oldDefault, err := pg.DefaultPlannerTemplateBody()
	if err != nil {
		return fmt.Errorf("read old planner default: %w", err)
	}

	// ② 库里的内置默认模板（外网渗透等 builtin 行）。只改与 seed 不同的，幂等。
	// 只刷「默认模板」那一行：planner_templates 里还有 5 个领域模板（内网渗透/
	// 权限提升/漏洞利用/漏洞挖掘/代码审计），它们正文各不相同，绝不能一律覆盖成
	// 外网默认（曾误用 WHERE builtin AND body<>$1，把 5 个领域模板全刷成了默认）。
	if _, err := pg.Exec(
		`UPDATE planner_templates SET body=$1, updated_at=now()
		  WHERE nkey=$2 AND body<>$1`, seed, db.ExternalPentestTemplateName); err != nil {
		return fmt.Errorf("upgrade planner_templates: %w", err)
	}

	// ③ planner agent 的当前提示词（PromptOverride 读它）。
	if a, err := pg.GetAgentByKey("planner"); err == nil && a != nil {
		if cur, cerr := pg.CurrentPrompt(a.ID); cerr == nil && cur != seed {
			if _, rerr := pg.ResetPromptToDefault(a.ID, seed); rerr != nil {
				return fmt.Errorf("upgrade planner current prompt: %w", rerr)
			}
		}
	}

	// ④ 任务级快照：只刷「内容恰好等于旧默认正文」的任务。自定义过的不动。
	if oldDefault != "" && oldDefault != seed {
		if _, err := pg.Exec(
			`UPDATE tasks SET planner_prompt_override=$1
			  WHERE deleted_at IS NULL AND planner_prompt_override=$2`, seed, oldDefault); err != nil {
			return fmt.Errorf("upgrade planner task snapshots: %w", err)
		}
	}

	return pg.SetSetting(plannerSlotPromptMigrationKey, "done")
}
