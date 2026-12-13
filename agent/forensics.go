// forensics.go：攻击现场还原 agent 的默认提示词。
//
// 与「漏洞复测」的区别：复测回答"现在还能不能打"；还原回答"当初是怎么打到、
// 为什么会想到这么打"。后者面向学习与复盘，所以要求把意图演进、命令、响应、
// 以及代码层面的成因都讲清楚。
package agent

import "artex/prompts"

// ForensicsDefaultPrompt 作为可编辑 agent 的初始提示词。
var ForensicsDefaultPrompt = prompts.Text("forensics")

// ForensicsAgentName / Description 用于种子数据。
const (
	ForensicsAgentName        = "攻击现场还原"
	ForensicsAgentDescription = "从漏洞详情手动启动，复盘漏洞被发现与利用的完整链路、意图来源与代码成因。"
)
