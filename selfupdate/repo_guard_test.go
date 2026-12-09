package selfupdate

import "testing"

// 回归：更新链路只允许本仓库自己的 Release。
//
// 历史坑：Repo 曾指向上游 RuoJi6/ARTEX。上游 Release 是**另一套代码**，从那里
// "更新"下来会把本仓库的二开功能（意图审批、情报、覆盖图、报表…）整体覆盖掉，
// 等于自毁。这条测试把「唯一更新源」钉死，谁改回去就红。
func TestUpdateSourceIsOwnRepository(t *testing.T) {
	const want = "steveopen1/artex-ld"
	if Repo != want {
		t.Fatalf("更新源 = %q，只允许 %q（不允许上游链路）", Repo, want)
	}
	const wantURL = "https://api.github.com/repos/steveopen1/artex-ld/releases/latest"
	if latestURL != wantURL {
		t.Fatalf("更新查询地址 = %q，期望 %q", latestURL, wantURL)
	}
}
