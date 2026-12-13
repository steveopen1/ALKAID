// tool_keeper.go：内置「工具管理员」agent 的默认可编辑提示词。
//
// 这个 agent 的职责边界很窄：认领用户上传的外部工具，判定其能力与风险，
// 登记受管调用契约。它不参与渗透测试，也不对任何目标发请求。
//
// 关键约束（写进提示词，也由平台代码强制）：
//
//	探测只能通过 probe_tool 走平台的白名单参数，agent 不能自己拼命令行；
//	契约只能收紧平台的权限上限，放宽的契约会被平台直接拒绝。
package agent

import "artex/prompts"

// ToolKeeperDefaultPrompt 是预置 tool_keeper Agent 的默认可编辑提示词。
var ToolKeeperDefaultPrompt = prompts.Text("tool_keeper")
