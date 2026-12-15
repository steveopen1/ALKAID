package server

import (
	"net/url"
	"testing"
)

// PortFromListenAddr 要从几种常见的监听地址写法里取出端口。
func TestPortFromListenAddr(t *testing.T) {
	cases := map[string]string{
		":9787":          "9787",
		"0.0.0.0:9787":   "9787",
		"127.0.0.1:9788": "9788",
		"[::]:9787":      "9787",
		"9787":           "9787",
		"":               "",
	}
	for in, want := range cases {
		if got := PortFromListenAddr(in); got != want {
			t.Errorf("PortFromListenAddr(%q)=%q, want %q", in, got, want)
		}
	}
}

// 登记后的端口必须被「平台自身端口」拒绝规则覆盖——改端口部署后若不登记，
// agent 就能借重放打平台自己的 API/录制代理。
func TestRegisterPlatformOwnPorts(t *testing.T) {
	RegisterPlatformOwnPorts("19787")
	t.Cleanup(func() { delete(platformOwnPorts, "19787") })
	if !platformOwnPorts["19787"] {
		t.Fatal("登记后端口应进入 platformOwnPorts")
	}
	// 空字符串不该污染集合
	RegisterPlatformOwnPorts("")
	if platformOwnPorts[""] {
		t.Error("空端口不应被登记")
	}
}

// 登记的新端口（如改端口部署后的 9787/9788）必须被重放校验拒绝。
func TestRegisteredPortsBlockedByRepeater(t *testing.T) {
	RegisterPlatformOwnPorts("9787", "9788")
	t.Cleanup(func() {
		delete(platformOwnPorts, "9787")
		delete(platformOwnPorts, "9788")
	})
	for _, raw := range []string{
		"http://127.0.0.1:9787/api/tasks",
		"http://127.0.0.1:9788/",
	} {
		u, err := url.Parse(raw)
		if err != nil {
			t.Fatal(err)
		}
		if err := repeaterCheckURLScoped(u, true); err == nil {
			t.Errorf("%s: 登记后仍被放行（应拒绝）", raw)
		}
	}
}
