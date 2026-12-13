package server

import (
	"go/ast"
	"go/parser"
	"go/token"
	"reflect"
	"sort"
	"strconv"
	"strings"
	"testing"

	"artex/db"
)

var dbSettingNames = map[string]string{
	"SettingTaskAutoTitle":     db.SettingTaskAutoTitle,
	"SettingChatAutoTitle":     db.SettingChatAutoTitle,
	"SettingCredentialAgent":   db.SettingCredentialAgent,
	"SettingCredentialTraffic": db.SettingCredentialTraffic,
}

var settingsWriteOnly = map[string]bool{
	"brave_search_api_key":    true,
	"tavily_search_api_key":   true,
	"deepseek_search_api_key": true,
}

var settingsReadOnly = map[string]bool{
	"brave_key_set":           true,
	"tavily_key_set":          true,
	"deepseek_search_key_set": true,
	"proxy_pool":              true,
	"proxy_pool_active_id":    true,
	"proxy_pool_switch_log":   true,
}

func payloadKeys(t *testing.T) []string {
	t.Helper()
	f, err := parser.ParseFile(token.NewFileSet(), "server.go", nil, 0)
	if err != nil {
		t.Fatalf("解析 server.go 失败: %v", err)
	}
	var keys []string
	ast.Inspect(f, func(n ast.Node) bool {
		fn, ok := n.(*ast.FuncDecl)
		if !ok || fn.Name.Name != "settingsPayload" {
			return true
		}
		ast.Inspect(fn.Body, func(inner ast.Node) bool {
			cl, ok := inner.(*ast.CompositeLit)
			if !ok || cl.Type == nil {
				return true
			}
			for _, el := range cl.Elts {
				kv, ok := el.(*ast.KeyValueExpr)
				if !ok {
					continue
				}
				switch k := kv.Key.(type) {
				case *ast.BasicLit:
					if k.Kind == token.STRING {
						if v, err := strconv.Unquote(k.Value); err == nil {
							keys = append(keys, v)
						}
					}
				case *ast.SelectorExpr:
					if v, ok := dbSettingNames[k.Sel.Name]; ok {
						keys = append(keys, v)
					} else {
						t.Fatalf("settingsPayload 里出现未登记的 db 常量 db.%s，请补进 dbSettingNames", k.Sel.Name)
					}
				}
			}
			return true
		})
		return false
	})
	sort.Strings(keys)
	return keys
}

func TestSettingsPayloadMatchesPatch(t *testing.T) {
	payload := payloadKeys(t)
	patch := map[string]bool{}
	typ := reflect.TypeOf(settingsPatch{})
	for i := 0; i < typ.NumField(); i++ {
		tag := typ.Field(i).Tag.Get("json")
		if tag == "" || tag == "-" {
			continue
		}
		patch[strings.Split(tag, ",")[0]] = true
	}
	payloadSet := map[string]bool{}
	for _, k := range payload {
		payloadSet[k] = true
	}
	var missingPatch, missingPayload []string
	for _, k := range payload {
		if !settingsReadOnly[k] && !patch[k] {
			missingPatch = append(missingPatch, k)
		}
	}
	for k := range patch {
		if !payloadSet[k] && !settingsWriteOnly[k] {
			missingPayload = append(missingPayload, k)
		}
	}
	sort.Strings(missingPatch)
	sort.Strings(missingPayload)
	if len(missingPatch) > 0 {
		t.Errorf("GET 能读到但 PUT 无法设置（补 settingsPatch 字段，或在 settingsReadOnly 登记为只读）: %v", missingPatch)
	}
	if len(missingPayload) > 0 {
		t.Errorf("PUT 能设置但 GET 不返回（前端读不到当前值）: %v", missingPayload)
	}
}
