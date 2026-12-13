package agent

import (
	"encoding/json"
	"strings"

	"artex/db"
)

type findingReproStep struct {
	Request string `json:"request"`
}

type findingRepro struct {
	Steps []findingReproStep `json:"steps"`
}

func reproductionHasHTTPStep(raw json.RawMessage) bool {
	if len(raw) < 3 {
		return false
	}
	var r findingRepro
	if json.Unmarshal(raw, &r) != nil {
		return false
	}
	for _, st := range r.Steps {
		req := strings.TrimSpace(st.Request)
		if req == "" {
			continue
		}
		upper := strings.ToUpper(req)
		for _, m := range []string{"GET ", "POST ", "PUT ", "DELETE ", "PATCH ", "HEAD ", "OPTIONS "} {
			if strings.HasPrefix(upper, m) || strings.HasPrefix(upper, m[:len(m)-1]+"\t") {
				return true
			}
		}
	}
	return false
}

func missingTrafficRefsReason(raw json.RawMessage, refs []db.TrafficRef, noTrafficReason string) string {
	if len(refs) > 0 || strings.TrimSpace(noTrafficReason) != "" {
		return ""
	}
	if !reproductionHasHTTPStep(raw) {
		return ""
	}
	return "本次上报被拒绝：该漏洞的复现步骤是 HTTP 请求，但 traffic_refs 为空。请先用 traffic_search 检索、traffic_get 核对，把逐条核实的真实 traffic_id 按复现顺序填进 traffic_refs 重新上报。若确实无法绑定（非 HTTP / 目标未过捕获代理 / 有候选但不足以支持结论），重新调用时带上 no_traffic_reason 说明属于哪一种，并在 evidence 写清依据。不要为了补包重复探测，也不要猜 ID。"
}
