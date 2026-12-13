package agent

import (
	"encoding/json"
	"strings"
	"testing"

	"artex/db"
	"artex/evidence"
)

const httpRepro = `{"entry_point":"POST /api/x","steps":[{"request":"POST /api/x HTTP/1.1\r\nHost: a\r\n\r\n{}","response":"HTTP/1.1 200 OK"}]}`
const tcpRepro = `{"steps":[{"request":"非HTTP：mysql -h 1.2.3.4 -u root","response":"mysql> show databases"}]}`

func TestMissingTrafficRefsReason(t *testing.T) {
	cases := []struct {
		name   string
		repro  string
		refs   []db.TrafficRef
		reason string
		want   bool
	}{
		{"HTTP 无引用无原因", httpRepro, nil, "", true},
		{"HTTP 有引用", httpRepro, []db.TrafficRef{{TrafficID: "1"}}, "", false},
		{"HTTP 声明了原因", httpRepro, nil, "未抓包", false},
		{"非 HTTP 步骤", tcpRepro, nil, "", false},
		{"没写复现", "", nil, "", false},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got := missingTrafficRefsReason(json.RawMessage(c.repro), c.refs, c.reason)
			if (got != "") != c.want {
				t.Fatalf("want blocked=%v, got %q", c.want, got)
			}
		})
	}
}

func TestReportFindingRequiresTrafficForHTTP(t *testing.T) {
	old := FindingTrafficBindingEnabled
	FindingTrafficBindingEnabled = func() bool { return true }
	t.Cleanup(func() { FindingTrafficBindingEnabled = old })
	d := testDB(t)
	defer d.Close()
	task, err := d.CreateTask("traffic gate", "fixture", nil, 0, 0)
	if err != nil {
		t.Fatal(err)
	}
	defer d.DeleteTask(task.ID)
	ts := NewToolSet(nil, "")
	ts.ts, ts.taskID = d.Exploration(task.ExplorationID), task.ID
	ts.SetFindingRecorder(evidence.New(d, nil, t.TempDir()))

	body := func(extra string) json.RawMessage {
		return json.RawMessage(`{"vulnclass":"other","severity":"low","summary":"gate fixture","evidence":"cmd output","reproduction":` + httpRepro + extra + `}`)
	}
	if res, err := ts.addFinding().Call(t.Context(), body(""), nil); err != nil || !strings.Contains(res.Flatten(), "traffic_refs 为空") {
		t.Fatalf("HTTP 漏洞无引用应被拒绝，got=%q err=%v", res.Flatten(), err)
	}
	res, err := ts.addFinding().Call(t.Context(), body(`,"no_traffic_reason":"未抓包"`), nil)
	if err != nil || !strings.HasPrefix(res.Flatten(), "finding recorded: ") {
		t.Fatalf("声明原因后应放行，got=%q err=%v", res.Flatten(), err)
	}
	var out db.RecordedFinding
	_ = json.Unmarshal([]byte(strings.SplitN(res.Flatten(), "\n", 2)[1]), &out)
	f, err := d.GetFinding(out.FindingID)
	if err != nil || f == nil || !strings.Contains(f.Evidence, "未绑定真实流量原因") {
		t.Fatalf("原因没有落进 evidence: %+v %v", f, err)
	}
}

func TestAddFindingSchemaAdvertisesNoTrafficReason(t *testing.T) {
	ts := NewToolSet(nil, "")
	raw, err := json.Marshal(ts.addFinding().InputSchema())
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(raw), "no_traffic_reason") {
		t.Fatalf("schema 缺少 no_traffic_reason 逃生口: %s", raw)
	}
}

func TestReportFindingGateOffWhenBindingDisabled(t *testing.T) {
	old := FindingTrafficBindingEnabled
	FindingTrafficBindingEnabled = func() bool { return false }
	t.Cleanup(func() { FindingTrafficBindingEnabled = old })
	d := testDB(t)
	defer d.Close()
	task, err := d.CreateTask("gate off", "fixture", nil, 0, 0)
	if err != nil {
		t.Fatal(err)
	}
	defer d.DeleteTask(task.ID)
	ts := NewToolSet(nil, "")
	ts.ts, ts.taskID = d.Exploration(task.ExplorationID), task.ID
	ts.SetFindingRecorder(evidence.New(d, nil, t.TempDir()))
	res, callErr := ts.addFinding().Call(t.Context(), json.RawMessage(`{"vulnclass":"other","severity":"low","summary":"off fixture","evidence":"cmd output","reproduction":`+httpRepro+`}`), nil)
	if callErr != nil || !strings.HasPrefix(res.Flatten(), "finding recorded: ") {
		t.Fatalf("关闭自动绑定时不应拦截，got=%q err=%v", res.Flatten(), callErr)
	}
}
