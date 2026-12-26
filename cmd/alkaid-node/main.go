package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"syscall"
	"time"

	actool "norma/tool"
)

const nodeVersion = "0.1.0"

type nodeConfig struct {
	Server      string `json:"server"`
	NodeID      int64  `json:"node_id"`
	Token       string `json:"token"`
	Name        string `json:"name,omitempty"`
	Workdir     string `json:"workdir,omitempty"`
	Concurrency int    `json:"concurrency"`
}

type nodeJob struct {
	ID             int64           `json:"id"`
	TaskID         int64           `json:"task_id"`
	IntentID       int64           `json:"intent_id"`
	AgentKey       string          `json:"agent_key"`
	ToolName       string          `json:"tool_name"`
	ToolUseID      string          `json:"tool_use_id"`
	Input          json.RawMessage `json:"input"`
	WorkingDir     string          `json:"working_dir"`
	MaxOutputChars int             `json:"max_output_chars"`
	LeaseID        string          `json:"lease_id"`
}

type nodeClient struct {
	server string
	token  string
	http   *http.Client
}

type activeJob struct {
	cancel context.CancelFunc
}

func defaultConfigPath() string {
	dir, err := os.UserConfigDir()
	if err != nil || dir == "" {
		return "alkaid-node.json"
	}
	return filepath.Join(dir, "alkaid-node", "config.json")
}

func defaultWorkdir() string {
	dir, err := os.UserHomeDir()
	if err != nil || dir == "" {
		return filepath.Join(".", "alkaid-node-workspace")
	}
	return filepath.Join(dir, ".alkaid-node", "workspace")
}

func loadConfig(path string) (*nodeConfig, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	var cfg nodeConfig
	if err := json.Unmarshal(raw, &cfg); err != nil {
		return nil, err
	}
	if cfg.Server == "" || cfg.Token == "" || cfg.NodeID <= 0 {
		return nil, errors.New("配置不完整，请重新 enroll")
	}
	if cfg.Concurrency <= 0 {
		cfg.Concurrency = 4
	}
	if cfg.Workdir == "" {
		cfg.Workdir = defaultWorkdir()
	}
	cfg.Server = strings.TrimRight(cfg.Server, "/")
	return &cfg, nil
}

func saveConfig(path string, cfg *nodeConfig) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	raw, err := json.MarshalIndent(cfg, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(path, raw, 0o600)
}

func newClient(cfg *nodeConfig) *nodeClient {
	return &nodeClient{server: strings.TrimRight(cfg.Server, "/"), token: cfg.Token, http: &http.Client{}}
}

func (c *nodeClient) post(ctx context.Context, path string, body any, out any) (int, error) {
	raw, err := json.Marshal(body)
	if err != nil {
		return 0, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.server+path, bytes.NewReader(raw))
	if err != nil {
		return 0, err
	}
	req.Header.Set("Content-Type", "application/json")
	if c.token != "" {
		req.Header.Set("Authorization", "Bearer "+c.token)
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return 0, err
	}
	defer resp.Body.Close()
	data, err := io.ReadAll(io.LimitReader(resp.Body, 20<<20))
	if err != nil {
		return resp.StatusCode, err
	}
	if resp.StatusCode/100 != 2 {
		return resp.StatusCode, fmt.Errorf("server HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(data)))
	}
	if out != nil && len(data) > 0 {
		if err := json.Unmarshal(data, out); err != nil {
			return resp.StatusCode, err
		}
	}
	return resp.StatusCode, nil
}

func (c *nodeClient) next(ctx context.Context) (*nodeJob, error) {
	u := c.server + "/api/node/jobs/next?wait=20"
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+c.token)
	resp, err := c.http.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	data, err := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
	if err != nil {
		return nil, err
	}
	if resp.StatusCode/100 != 2 {
		return nil, fmt.Errorf("server HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(data)))
	}
	var out struct {
		Job *nodeJob `json:"job"`
	}
	if err := json.Unmarshal(data, &out); err != nil {
		return nil, err
	}
	return out.Job, nil
}

var nodeToolFactories = map[string]func() actool.CoreTool{
	"Bash": actool.NewBash, "Read": actool.NewRead, "Write": actool.NewWrite,
	"Edit": actool.NewEdit, "MultiEdit": actool.NewMultiEdit, "LS": actool.NewLS,
	"Glob": actool.NewGlob, "Grep": actool.NewGrep,
}

func toolCapabilities() []string {
	names := make([]string, 0, len(nodeToolFactories))
	for name := range nodeToolFactories {
		names = append(names, name)
	}
	return names
}

func safeWorkdir(root, rel string) (string, error) {
	absRoot, err := filepath.Abs(root)
	if err != nil {
		return "", err
	}
	rel = strings.TrimSpace(rel)
	if rel == "" {
		return absRoot, nil
	}
	clean := filepath.Clean(filepath.FromSlash(rel))
	if filepath.IsAbs(clean) || clean == ".." || strings.HasPrefix(clean, ".."+string(os.PathSeparator)) {
		return "", errors.New("invalid working directory")
	}
	joined := filepath.Join(absRoot, clean)
	back, err := filepath.Rel(absRoot, joined)
	if err != nil || back == ".." || strings.HasPrefix(back, ".."+string(os.PathSeparator)) {
		return "", errors.New("working directory escapes workspace")
	}
	return joined, nil
}

func executeJob(ctx context.Context, job *nodeJob, workdir string) (output string, isError bool) {
	factory, ok := nodeToolFactories[job.ToolName]
	if !ok {
		return "节点不支持工具 " + job.ToolName, true
	}
	wd, err := safeWorkdir(workdir, job.WorkingDir)
	if err != nil {
		return "远程工作目录无效: " + err.Error(), true
	}
	if err := os.MkdirAll(wd, 0o755); err != nil {
		return "创建远程工作目录失败: " + err.Error(), true
	}
	tc := &actool.ToolContext{
		WorkingDir: wd, Root: workdir, ToolUseID: job.ToolUseID,
		MaxOutputChars: job.MaxOutputChars, AgentID: "alkaid-node",
	}
	t := factory()
	res, err := t.Call(ctx, job.Input, tc)
	if err != nil {
		return "远程工具执行失败: " + err.Error(), true
	}
	return res.Flatten(), res.IsError
}

func postResult(ctx context.Context, c *nodeClient, job *nodeJob, output string, isError bool) error {
	return func() error {
		_, err := c.post(ctx, fmt.Sprintf("/api/node/jobs/%d/result", job.ID), map[string]any{
			"lease_id": job.LeaseID, "output": output, "is_error": isError,
		}, nil)
		return err
	}()
}

func runJob(ctx context.Context, c *nodeClient, job *nodeJob, workdir string) {
	jctx, cancel := context.WithCancel(ctx)
	defer cancel()
	output, isError := executeJob(jctx, job, workdir)
	// Retry the result upload while the lease is still alive. Heartbeats keep the
	// job active until this function returns, so a flaky link does not lose work.
	backoff := 500 * time.Millisecond
	for attempt := 0; attempt < 20; attempt++ {
		res, err := c.post(ctx, fmt.Sprintf("/api/node/jobs/%d/result", job.ID), map[string]any{
			"lease_id": job.LeaseID, "output": output, "is_error": isError,
		}, nil)
		if err == nil {
			return
		}
		if res == http.StatusConflict || res == http.StatusUnauthorized {
			fmt.Fprintf(os.Stderr, "[job %d] 结果提交被拒绝: %v\n", job.ID, err)
			return
		}
		if attempt < 19 {
			select {
			case <-ctx.Done():
				return
			case <-time.After(backoff):
			}
			if backoff < 5*time.Second {
				backoff *= 2
			}
		}
	}
	fmt.Fprintf(os.Stderr, "[job %d] 结果提交失败\n", job.ID)
}

func heartbeat(ctx context.Context, c *nodeClient, cfg *nodeConfig, active *sync.Map) {
	ticker := time.NewTicker(5 * time.Second)
	defer ticker.Stop()
	for {
		ids := []int64{}
		active.Range(func(k, _ any) bool {
			if id, ok := k.(int64); ok {
				ids = append(ids, id)
			}
			return true
		})
		hbCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
		var out struct {
			CancelJobIDs []int64 `json:"cancel_job_ids"`
		}
		_, err := c.post(hbCtx, "/api/node/heartbeat", map[string]any{
			"hostname": hostname(), "os": runtime.GOOS, "arch": runtime.GOARCH,
			"version": nodeVersion, "max_concurrency": cfg.Concurrency,
			"capabilities": toolCapabilities(), "active_job_ids": ids,
		}, &out)
		cancel()
		if err != nil {
			fmt.Fprintf(os.Stderr, "心跳失败: %v\n", err)
		} else {
			for _, id := range out.CancelJobIDs {
				if v, ok := active.Load(id); ok {
					if job, ok := v.(*activeJob); ok {
						job.cancel()
					}
				}
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func hostname() string {
	h, _ := os.Hostname()
	return h
}

func runNode(ctx context.Context, cfg *nodeConfig) error {
	root, err := filepath.Abs(cfg.Workdir)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(root, 0o755); err != nil {
		return err
	}
	c := newClient(cfg)
	var active sync.Map
	go heartbeat(ctx, c, cfg, &active)
	fmt.Printf("ALKAID 执行节点 #%d 已启动：%s，并发 %d，工作区 %s\n", cfg.NodeID, cfg.Server, cfg.Concurrency, root)
	var wg sync.WaitGroup
	worker := func() {
		defer wg.Done()
		for ctx.Err() == nil {
			job, err := c.next(ctx)
			if err != nil {
				if ctx.Err() != nil {
					return
				}
				fmt.Fprintf(os.Stderr, "领取任务失败: %v\n", err)
				select {
				case <-ctx.Done():
					return
				case <-time.After(time.Second):
				}
				continue
			}
			if job == nil {
				continue
			}
			jctx, cancel := context.WithCancel(ctx)
			active.Store(job.ID, &activeJob{cancel: cancel})
			fmt.Printf("执行 #%d task=%d intent=%d %s\n", job.ID, job.TaskID, job.IntentID, job.ToolName)
			runJob(jctx, c, job, root)
			cancel()
			active.Delete(job.ID)
		}
	}
	for i := 0; i < cfg.Concurrency; i++ {
		wg.Add(1)
		go worker()
	}
	wg.Wait()
	return nil
}

func usage() {
	fmt.Print(`用法:
  alkaid-node enroll --server <URL> --code <配对码> [--name <节点名>] [--config <路径>] [--concurrency 4] [--workdir <目录>]
  alkaid-node run [--config <路径>] [--concurrency N] [--workdir <目录>]

示例:
  alkaid-node enroll --server https://alkaid.example --code <code>
  alkaid-node run
`)
}

func main() {
	if len(os.Args) < 2 || os.Args[1] == "help" || os.Args[1] == "--help" || os.Args[1] == "-h" {
		usage()
		return
	}
	if os.Args[1] == "version" || os.Args[1] == "--version" {
		fmt.Println("alkaid-node " + nodeVersion)
		return
	}
	cmd := os.Args[1]
	fs := flag.NewFlagSet(cmd, flag.ContinueOnError)
	fs.SetOutput(os.Stderr)
	cfgPath := fs.String("config", defaultConfigPath(), "配置文件路径")
	switch cmd {
	case "enroll":
		server := fs.String("server", "", "ALKAID 服务地址")
		code := fs.String("code", "", "一次性配对码")
		name := fs.String("name", "", "节点显示名")
		concurrency := fs.Int("concurrency", 4, "最大并发任务数")
		workdir := fs.String("workdir", "", "工作区目录")
		if err := fs.Parse(os.Args[2:]); err != nil {
			os.Exit(2)
		}
		if *server == "" || *code == "" {
			fmt.Fprintln(os.Stderr, "--server 和 --code 必填")
			os.Exit(2)
		}
		if *concurrency < 1 || *concurrency > 64 {
			fmt.Fprintln(os.Stderr, "--concurrency 必须在 1 到 64 之间")
			os.Exit(2)
		}
		server = trimPtr(server)
		c := &nodeClient{server: strings.TrimRight(*server, "/"), http: &http.Client{}}
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		var out struct {
			NodeID int64  `json:"node_id"`
			Name   string `json:"name"`
			Token  string `json:"token"`
		}
		if _, err := c.post(ctx, "/api/node/enroll", map[string]any{
			"code": *code, "name": *name, "hostname": hostname(), "os": runtime.GOOS,
			"arch": runtime.GOARCH, "version": nodeVersion, "max_concurrency": *concurrency,
			"capabilities": toolCapabilities(),
		}, &out); err != nil {
			fmt.Fprintln(os.Stderr, "配对失败:", err)
			os.Exit(1)
		}
		wd := *workdir
		if wd == "" {
			wd = defaultWorkdir()
		}
		cfg := &nodeConfig{Server: *server, NodeID: out.NodeID, Token: out.Token, Name: out.Name, Workdir: wd, Concurrency: *concurrency}
		if err := saveConfig(*cfgPath, cfg); err != nil {
			fmt.Fprintln(os.Stderr, "保存配置失败:", err)
			os.Exit(1)
		}
		fmt.Printf("已登记执行节点 #%d (%s)，配置：%s\n使用 alkaid-node run 启动\n", out.NodeID, out.Name, *cfgPath)
	case "run":
		concurrency := fs.Int("concurrency", 0, "覆盖配置的并发数")
		workdir := fs.String("workdir", "", "覆盖配置的工作区目录")
		if err := fs.Parse(os.Args[2:]); err != nil {
			os.Exit(2)
		}
		cfg, err := loadConfig(*cfgPath)
		if err != nil {
			fmt.Fprintln(os.Stderr, "读取配置失败:", err)
			os.Exit(1)
		}
		if *concurrency > 0 {
			if *concurrency > 64 {
				fmt.Fprintln(os.Stderr, "--concurrency 必须在 1 到 64 之间")
				os.Exit(2)
			}
			cfg.Concurrency = *concurrency
		}
		if *workdir != "" {
			cfg.Workdir = *workdir
		}
		ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
		defer stop()
		if err := runNode(ctx, cfg); err != nil {
			fmt.Fprintln(os.Stderr, "执行节点失败:", err)
			os.Exit(1)
		}
	default:
		usage()
		os.Exit(2)
	}
}

func trimPtr(s *string) *string {
	v := strings.TrimSpace(*s)
	return &v
}
