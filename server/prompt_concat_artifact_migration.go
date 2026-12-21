// prompt_concat_artifact_migration.go：一次性迁移——修复「提示词正文外置到 prompts/*.md」
// 提交（3849a6c8）遗留在 Markdown 里的 Go 字符串拼接残渣。
//
// 背景：外置脚本把 Go 源里的 “ ` + "..." + ` “ 拼接语法原样留进了 prompts/reporter.md 与
// prompts/tool_keeper.md，模型读到的提示词成了 ` + "`## 概述`" + `、 + "scanner" + 、
// + "D:\\PTS\\tools\\gogo\\gogo.exe ..." + 这类坏文本。两份 Markdown 已改写干净；
// reporter 的库里正文是外置前播种的（本就干净，与新 Markdown 逐字节一致），tool_keeper
// 的当前提示词含残渣，按残渣特征刷新为修复后的默认正文（管理员手改过的行不动）。
package server

import (
	"artex/agent"
	db "artex/db"
)

const promptConcatArtifactMigrationKey = "prompt_concat_artifact_fix_v1"

// upgradePromptConcatArtifacts 幂等刷新含拼接残渣的内置提示词。
func upgradePromptConcatArtifacts(pg *db.DB) error {
	if _, ok, err := pg.GetSetting(promptConcatArtifactMigrationKey); err != nil || ok {
		return err
	}
	for _, p := range []struct{ key, body string }{
		{"reporter", agent.ReporterDefaultPrompt},
		{"tool_keeper", agent.ToolKeeperDefaultPrompt},
	} {
		if _, err := pg.Exec(`UPDATE agent_prompts p SET template_text=$1, updated_by='system'
			FROM agents a
			WHERE p.agent_id=a.id AND a.current_prompt_id=p.id AND a.key=$2
			  AND (p.template_text LIKE '% + "%' OR p.template_text LIKE '%PTS%gogo%')`,
			p.body, p.key); err != nil {
			return err
		}
	}
	return pg.SetSetting(promptConcatArtifactMigrationKey, "done")
}
