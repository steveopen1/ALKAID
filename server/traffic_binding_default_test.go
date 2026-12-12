package server

import "testing"

// TestAgentTrafficBindingDefaultsOn 锁住「Agent 自动绑定流量」的默认值。
//
// 为什么必须默认开：开关关闭时 report_finding 的 traffic_refs 参数会被整段剥离、
// bind_finding_traffic 工具被移除，漏洞入库时根本没法带流量；而这些绑定是
// 一次性写入的，之后无法从历史文字回填（探测记录与报告步骤对不上就永远丢了）。
// 历史上该开关默认关闭，导致 227 条漏洞永久缺流量证据。
func TestAgentTrafficBindingDefaultsOn(t *testing.T) {
	if !defaultAgentTrafficBinding {
		t.Fatal("agent_traffic_binding 默认值必须是 true：关着时漏洞入库拿不到流量证据，且无法事后回填")
	}
}
