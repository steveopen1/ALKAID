// reproducer_prompt_migration.go：一次性迁移——把 reproducer（漏洞复现）提示词里已下线的
// 「等价靶场 / replica」描述刷掉。
//
// 背景：ALKAID 里 generic（从漏洞资产与报告推导真实目标、做通用复现）才是唯一有价值的复现方式；
// replica 只是早期演示漏洞的本地 harness 兜底，写进提示词只会误导复现 Agent 去选其它模式。
// 提示词正文在 prompts/reproducer.md（首次播种写进 agent_prompts），已播种的库里
// agents.current_prompt_id 仍指向旧正文，因此这里按迁移标记刷新一次：只替换仍含旧措辞的行，
// 管理员自行改写过的提示词保持不动。
package server

import (
	"artex/agent"
	db "artex/db"
)

const reproducerPromptMigrationKey = "reproducer_prompt_generic_only_v1"

// reproducerToolDescMigrationKey 对应 start_finding_repro_run 工具说明的刷新（SeedTool 首插后不覆盖存量行）。
const reproducerToolDescMigrationKey = "reproducer_tool_desc_generic_only_v1"

// upgradeReproducerPromptGenericOnly 幂等升级 reproducer 当前提示词（去掉等价靶场/replica 条款）。
func upgradeReproducerPromptGenericOnly(pg *db.DB) error {
	if _, ok, err := pg.GetSetting(reproducerPromptMigrationKey); err != nil || ok {
		return err
	}
	if _, err := pg.Exec(`UPDATE agent_prompts p SET template_text=$1, updated_by='system'
		FROM agents a
		WHERE p.agent_id=a.id AND a.current_prompt_id=p.id AND a.key=$2
		  AND (p.template_text LIKE '%等价靶场%' OR p.template_text LIKE '%mode=replica%'
		       OR p.template_text LIKE '%generic 推不出目标%')`,
		agent.ReproducerDefaultPrompt, db.FindingReproAgentKey); err != nil {
		return err
	}
	return pg.SetSetting(reproducerPromptMigrationKey, "done")
}

// upgradeReproducerToolDescGenericOnly 幂等刷新 start_finding_repro_run 的工具说明。
func upgradeReproducerToolDescGenericOnly(pg *db.DB) error {
	if _, ok, err := pg.GetSetting(reproducerToolDescMigrationKey); err != nil || ok {
		return err
	}
	if _, err := pg.Exec(`UPDATE tools SET description=$1, updated_at=now()
		WHERE key=$2 AND (description LIKE '%等价靶场%' OR description LIKE '%replica%')`,
		findingReproStartDesc, "start_finding_repro_run"); err != nil {
		return err
	}
	return pg.SetSetting(reproducerToolDescMigrationKey, "done")
}
