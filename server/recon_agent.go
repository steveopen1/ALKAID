// recon_agent.go：种子内置的「信息收集」agent（recon）——信息收集常驻意图的默认执行者。
//
// 为什么是【自定义 agent】而不是内置 agent：内置 agent 不允许声明 executor_key
// （schema CHECK + resolveExecutor 三层校验），而常驻意图靠 payload.executor 路由；
// 与「漏洞复测」「报告撰写」同款做法。这同时带来用户要求的能力——任务可以把这个
// 常驻意图改指到任意其它声明了 executor_key 的 agent（任务级 standing_agent 覆盖）。
package server

import (
	"database/sql"
	"errors"
	"log"

	"artex/agent"
)

// ReconAgentKey 是信息收集 agent 的 agent key。
const ReconAgentKey = "recon"

// ReconExecutorKey 是它的 executor_key（意图 payload.executor 用它路由）。
const ReconExecutorKey = "recon"

// reconToolKeys 是 recon agent 默认绑定的工具：与 worker 同底座里最相关的一批。
// 刻意不含 add_intent / set_goals / set_constraints（侦察不参与规划），也不含
// Bash 之外的利用类工具——Bash 本身是 SDK 默认工具，不受 tools 表约束。
var reconToolKeys = []string{
	"insert_assets", "list_assets", "asset_neighbors",
	"record_fact", "record_intelligence",
	"list_findings", "node_detail",
	"search_all_worker_traces", "get_worker_trace",
}

// seedReconAgent 幂等地创建「信息收集」agent + 预置提示词 + executor_key + 工具绑定。
//
// 三件事的顺序有依赖：agent 行必须先存在（SetAgentExecutorKey 只改非内置行），
// 提示词要挂 current_prompt_id 才会被 renderSystem 读到，工具绑定决定 ToolResolve
// 是否把它放进该 agent 的工具集。全程 settings flag 守卫，只做一次；用户之后删掉
// 或改了它不会被重启复活（flag 已置位）。
func (s *Server) seedReconAgent() error {
	const flag = "recon_agent_seed_v1"
	if v, _, _ := s.m.pg.GetSetting(flag); v == "true" {
		return nil
	}
	tx, err := s.m.pg.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	// 与其他 seed 迁移共用同一把 advisory lock，防多实例并发初始化各插一份。
	if _, err = tx.Exec(`SELECT pg_advisory_xact_lock(7337741010)`); err != nil {
		return err
	}
	var done string
	err = tx.QueryRow(`SELECT value FROM settings WHERE key=$1`, flag).Scan(&done)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	if done == "true" {
		return tx.Commit()
	}
	var id int64
	err = tx.QueryRow(`INSERT INTO agents(key,name,description,role,builtin,enabled)
VALUES ($1,'信息收集','信息收集常驻意图的默认执行者：持续补齐攻击面基础信息（登录入口与会话机制 / 可用接口与路径清单 / 公开情报与客户端线索），只做被动低强度探测，结论写回知识图谱。','assistant',false,true)
ON CONFLICT (key) DO NOTHING RETURNING id`, ReconAgentKey).Scan(&id)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	if id > 0 {
		var pid int64
		if err = tx.QueryRow(`INSERT INTO agent_prompts(agent_id,version,template_text,note,updated_by)
VALUES ($1,1,$2,'内置默认','system') RETURNING id`, id, agent.ReconDefaultPrompt).Scan(&pid); err != nil {
			return err
		}
		if _, err = tx.Exec(`UPDATE agents SET current_prompt_id=$1, executor_key=$2 WHERE id=$3`, pid, ReconExecutorKey, id); err != nil {
			return err
		}
	}
	if _, err = tx.Exec(`INSERT INTO settings(key,value) VALUES ($1,'true') ON CONFLICT(key) DO UPDATE SET value='true'`, flag); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	// 工具绑定必须在事务外做：AddAgentToToolBinding 用的是 d.Exec（自己的连接），
	// 放进上面的 tx 里会走另一条连接、看不到未提交的 agent 行。
	if id > 0 {
		if err := s.m.pg.AddAgentToToolBinding(ReconAgentKey, reconToolKeys); err != nil {
			log.Printf("[recon] 工具默认绑定失败（可在 Agent 清单里手动勾选）: %v", err)
		}
		log.Printf("[recon] 已创建「信息收集」agent（executor_key=%s），绑定 %d 个工具", ReconExecutorKey, len(reconToolKeys))
	}
	return nil
}

// reseedReconPrompt 把 recon 的提示词刷成【当前代码默认】。
//
// seedReconAgent 是首插 only（settings flag 守卫），已有库里改了 prompts/recon.md
// 不会自动生效——而这版提示词新增了「先看态势再动手」与「周期上报」两段，不刷新的话
// 老库里这两条指引等于不存在。用版本管理追加一个新版本并切过去（旧版本留在历史里，
// 用户自定义过可从版本记录找回），settings flag 守卫只做一次。
// 与 reseedGoalsPrompt / reseedMainAgentPrompt 完全同构。
func (s *Server) reseedReconPrompt() {
	const flag = "recon_prompt_norepeat_v2"
	if v, _, _ := s.m.pg.GetSetting(flag); v == "true" {
		return
	}
	defer func() { _ = s.m.pg.SetSetting(flag, "true") }() // 无论成功与否只尝试一次
	a, err := s.m.pg.GetAgentByKey(ReconAgentKey)
	if err != nil || a == nil {
		return // 全新库由 seedReconAgent 直接写最新默认，无需迁移
	}
	tmpl := agent.ReconDefaultPrompt
	if tmpl == "" {
		return
	}
	if cur, err := s.m.pg.CurrentPrompt(a.ID); err == nil && cur == tmpl {
		return // 已是代码默认，不必追加重复版本
	}
	if _, err := s.m.pg.ResetPromptToDefault(a.ID, tmpl); err != nil {
		log.Printf("[recon] 提示词重刷失败: %v", err)
		return
	}
	log.Printf("[recon] 提示词已追加新默认版本（上报只留引用与缺口、不复述结论，一次性）")
}
