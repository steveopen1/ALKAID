package config

import (
	"path/filepath"
	"runtime"
	"testing"
)

// 回归：正式二进制放在 /tmp 时不能被当成 go run 的临时产物
// （否则 BaseDir 回落 "."，skills/config/data 全按 CWD 解析 —— 33 个内置 skill 丢失事故）。
func TestIsGoRunDirDistinguishesDeployBinaryFromGoRun(t *testing.T) {
	tmp := t.TempDir()
	cases := []struct {
		dir  string
		want bool
	}{
		{filepath.Join(tmp, "go-build1234567", "b001", "exe"), true}, // 缓存未命中的 go run
		{"/root/.cache/go-build/ab/cd", true},                        // 缓存命中的 go run
		{tmp, false},                                                 // 正式二进制放在临时目录
		{"/tmp", false},                                              // 同上（部署实际形态）
		{"/usr/local/bin", false},                                    // 常规安装
	}
	for _, c := range cases {
		if got := isGoRunDir(c.dir); got != c.want {
			t.Errorf("isGoRunDir(%q) = %v, want %v", c.dir, got, c.want)
		}
	}
	_ = runtime.GOOS
}
