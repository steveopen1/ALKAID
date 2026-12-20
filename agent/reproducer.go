// reproducer.go：漏洞复现 agent 的默认提示词——在独立会话中为已登记漏洞发起桌面复现并记录结论。
// 主要函数/类型：
//   - ReproducerDefaultPrompt：复现 agent 默认提示词（读上下文、启动 run、等待终态、回写结论）。

package agent

import "artex/prompts"

// ReproducerDefaultPrompt is seeded once as an editable conversation agent.
var ReproducerDefaultPrompt = prompts.Text("reproducer")
