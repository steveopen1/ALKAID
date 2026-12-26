package agent

import (
	"context"
	"encoding/json"
	"path/filepath"
	"strings"

	actool "norma/tool"
)

type RemoteToolRequest struct {
	TaskID         int64
	IntentID       int64
	AgentKey       string
	ToolName       string
	ToolUseID      string
	Input          json.RawMessage
	WorkingDir     string
	MaxOutputChars int
}

type RemoteToolCaller func(ctx context.Context, req RemoteToolRequest) (actool.Result, error)

// RemoteToolRoute is installed by the server. Nil means local execution.
// It returns a caller only when the current task is bound to a remote node.
var RemoteToolRoute func(ctx context.Context, agentKey string) RemoteToolCaller

var remoteToolNames = map[string]bool{
	"Bash": true, "Read": true, "Write": true, "Edit": true, "MultiEdit": true,
	"LS": true, "Glob": true, "Grep": true,
}

type remoteTool struct {
	actool.CoreTool
	caller   RemoteToolCaller
	taskID   int64
	intentID int64
	agentKey string
}

func (r *remoteTool) Call(ctx context.Context, input json.RawMessage, tc *actool.ToolContext) (actool.Result, error) {
	req := RemoteToolRequest{
		TaskID: r.taskID, IntentID: r.intentID, AgentKey: r.agentKey,
		ToolName: r.CoreTool.Name(), Input: append(json.RawMessage(nil), input...),
	}
	if tc != nil {
		req.ToolUseID = tc.ToolUseID
		req.MaxOutputChars = tc.MaxOutputChars
		req.WorkingDir = relativeToolDir(tc.Root, tc.WorkingDir)
	}
	return r.caller(ctx, req)
}

func (r *remoteTool) AcceptsRawInput() bool {
	if raw, ok := r.CoreTool.(interface{ AcceptsRawInput() bool }); ok {
		return raw.AcceptsRawInput()
	}
	return false
}

func RemoteToolSupported(name string) bool { return remoteToolNames[name] }

func relativeToolDir(root, dir string) string {
	if root == "" || dir == "" {
		return ""
	}
	rel, err := filepath.Rel(root, dir)
	if err != nil {
		return ""
	}
	rel = filepath.ToSlash(rel)
	if rel == "." {
		return ""
	}
	if rel == ".." || strings.HasPrefix(rel, "../") || filepath.IsAbs(rel) {
		return ""
	}
	return rel
}

func wrapRemoteTools(ctx context.Context, agentKey string, tools []actool.CoreTool, caller RemoteToolCaller) []actool.CoreTool {
	ri := RunInfoFrom(ctx)
	out := make([]actool.CoreTool, len(tools))
	for i, t := range tools {
		if t != nil && remoteToolNames[t.Name()] {
			out[i] = &remoteTool{CoreTool: t, caller: caller, taskID: ri.TaskID, intentID: ri.IntentID, agentKey: agentKey}
		} else {
			out[i] = t
		}
	}
	return out
}
