package httpidentity

import (
	"net/http"
	"slices"
	"testing"
)

func TestUserAgentDefaultsToBrowserSample(t *testing.T) {
	t.Setenv("ARTEX_HTTP_USER_AGENT", "")
	got := UserAgent()
	if !slices.Contains(userAgents[:], got) {
		t.Fatalf("default UA is not a browser sample: %q", got)
	}
}

func TestUserAgentHonorsConfiguredValue(t *testing.T) {
	t.Setenv("ARTEX_HTTP_USER_AGENT", " Captured-UA/1.0 ")
	if got := UserAgent(); got != "Captured-UA/1.0" {
		t.Fatalf("configured UA = %q", got)
	}
}

func TestUserAgentRejectsMalformedValue(t *testing.T) {
	for _, value := range []string{"ok\r\nX-Injected: yes", "客户端"} {
		t.Setenv("ARTEX_HTTP_USER_AGENT", value)
		got := UserAgent()
		if !slices.Contains(userAgents[:], got) {
			t.Fatalf("malformed UA %q produced %q", value, got)
		}
	}
}

func TestApplySetsHeader(t *testing.T) {
	t.Setenv("ARTEX_HTTP_USER_AGENT", "Captured-UA/1.0")
	req, _ := http.NewRequest(http.MethodGet, "http://example.com", nil)
	Apply(req)
	if got := req.Header.Get("User-Agent"); got != "Captured-UA/1.0" {
		t.Fatalf("User-Agent header = %q", got)
	}
}
