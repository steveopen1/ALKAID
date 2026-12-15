// prompt_restore_migration.go：一次性迁移——补回 fork 相对上游丢失的提示词条款。
//
// 背景：对比上游 inwpu/artex（v0.3.15）发现 fork 在历史重写中丢了几条硬性约束：
//   - worker：「只做你领到的这一条意图」后面的「**瞥见线索在 fact summary 里
//     点一句交给规划者**」整句被删——worker 看到别的线索不再上报，planner 就
//     无从据此派新意图。
//   - worker：「在授权范围内操作 / 【操作约束】是最高优先级红线」那条被替换掉，
//     只剩「禁止破坏性操作」。
//   - pentest：「只在授权范围内操作。范围外的目标一律不碰。」
//
// 这些是能力/安全边界条款，不是可选的措辞优化，已补回 prompts/*.md。
//
// 光改代码默认不够：worker/pentest 的提示词在库里各存三份——agent 当前提示词
// （PromptOverride 读它）、内置模板（新建任务会快照它）、以及存量任务的
// prompt 快照。所以这里按「三处都刷、只刷等于旧默认的行」处理。
package server

import (
	"log"

	"artex/agent"
	db "artex/db"
)

const promptRestoreMigrationKey = "prompt_restore_lost_clauses_v1"

// upgradePromptRestoreLostClauses 把三条补回的提示词条款刷新进存量库。
func upgradePromptRestoreLostClauses(pg *db.DB) error {
	if v, ok, err := pg.GetSetting(promptRestoreMigrationKey); err != nil || (ok && v == "done") {
		return err
	}
	seeds := agent.BuiltinPromptSeeds()

	// 先读旧默认正文（用于识别「还是旧默认」的任务快照），必须在改表之前。
	oldWorkerTmpl, _ := pg.DefaultWorkerTemplateBody()

	// ① agent 当前提示词（PromptOverride 读它）。
	for _, key := range []string{"worker"} {
		body := seeds[key]
		if body == "" {
			continue
		}
		a, err := pg.GetAgentByKey(key)
		if err != nil || a == nil {
			continue
		}
		cur, err := pg.CurrentPrompt(a.ID)
		if err != nil {
			log.Printf("[prompts] 读取 %s 当前提示词失败: %v", key, err)
			continue
		}
		if cur == body {
			continue
		}
		if _, err := pg.ResetPromptToDefault(a.ID, body); err != nil {
			log.Printf("[prompts] 刷新 %s 当前提示词失败: %v", key, err)
		}
	}

	// ② 内置默认模板（worker_templates 的 builtin 行；新建任务会快照它）。
	// 只刷「外网渗透」默认模板：worker_templates 里另有 5 个领域模板（内网渗透/
	// 权限提升/漏洞利用/漏洞挖掘/代码审计），正文各不相同，不能一律覆盖。
	// 曾误用 WHERE builtin AND body<>$1 把它们全刷成了默认模板（已修）。
	if body := seeds["worker"]; body != "" {
		if _, err := pg.Exec(
			`UPDATE worker_templates SET body=$1, updated_at=now()
			  WHERE builtin AND nkey=$2 AND body<>$1`, body, db.ExternalPentestTemplateName); err != nil {
			return err
		}
	}

	// ③ 存量任务快照：只刷「内容恰好等于旧默认」的任务，用户自定义过的不动。
	//    快照存的是模板原文（含 {{.Goal}} 占位符），所以可直接比对。
	if body := seeds["worker"]; body != "" && oldWorkerTmpl != "" && oldWorkerTmpl != body {
		if _, err := pg.Exec(
			`UPDATE tasks SET worker_prompt_override=$1
			  WHERE deleted_at IS NULL AND worker_prompt_override=$2`, body, oldWorkerTmpl); err != nil {
			return err
		}
	}
	// pentest 不落任务快照（它不在任务创建表单里），只需 agent 当前提示词。

	return pg.SetSetting(promptRestoreMigrationKey, "done")
}
