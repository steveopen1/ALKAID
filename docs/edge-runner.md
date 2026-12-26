# ALKAID Edge Runner

ALKAID Edge Runner 是可在目标网络中部署的出站执行节点。它只执行工具，规划、模型调用、探索图、漏洞与证据仍由 ALKAID 中心负责。

```
ALKAID 中心（Planner/Worker/LLM/DB）
  └─ 工具调用 → execution_jobs 队列
                    ↑ HTTPS 出站（节点主动请求）
目标网络内 alkaid-node → Bash / Read / Write / Edit / LS / Glob / Grep / MultiEdit
```

节点不开放入站端口，不需要数据库连接，也不接触 LLM API Key。

## 启动

### Linux / Windows 二进制

生成跨平台二进制：

```bash
./build-edge-runner.sh
# 输出 dist/edge-runner/alkaid-node-linux-amd64、alkaid-node-windows-amd64.exe 等
```

在 ALKAID「系统 → 执行节点」中点击「添加节点」，复制生成的配对命令，然后在节点所在网络执行：

```bash
alkaid-node enroll --server https://alkaid.example --code <一次性配对码>
alkaid-node run
```

Windows 使用 `alkaid-node.exe`，命令参数相同。节点可执行文件默认读取 `%AppData%\alkaid-node\config.json`（Linux 为 `~/.config/alkaid-node/config.json`），工作区默认为用户目录下的 `.alkaid-node/workspace`。可用 `--config`、`--workdir`、`--concurrency` 覆盖。

节点需要能出站访问 ALKAID 的 URL；不需要 ALKAID 反向访问节点。ALKAID 前面若有反向代理，请允许长连接保持 30 秒以上，因为 `/api/node/jobs/next` 会做最长 20 秒的长轮询。

### Docker

```bash
docker build -f Dockerfile.node -t alkaid-node .
docker run --rm -it -v alkaid-node-data:/data alkaid-node \
  enroll --server https://alkaid.example --code <配对码> --config /data/config.json --workdir /data/workspace
docker run -d --name alkaid-node --restart unless-stopped -v alkaid-node-data:/data alkaid-node
```

容器内的 Bash、Read、Write、Edit 等工具运行在这个节点容器中。镜像只预装 Bash、curl、python3、jq 等基础工具；需要 nuclei、nmap 等工具时，基于该镜像扩展或使用自己的工具容器，并保持 `ENTRYPOINT`。

## 任务绑定

新建任务时在「运行参数 → 执行工具节点」选择节点；已有任务在任务详情头部「执行设置」中修改 Worker 并发和执行节点。默认「本地（中心执行）」保持原有行为。修改后下一轮工具调用生效，已经发出的单个工具调用不迁移。

- 中心 worker 发起的 Bash、Read、Write、Edit、MultiEdit、LS、Glob、Grep 会经过 `execution_jobs` 队列到节点。
- 领域工具（探索图、漏洞、资产、报告）、模型调用、WebSearch、MCP / Skill 工具仍在中心执行。
- 每个节点独立限制最大并发（默认 4，enroll 的 `--concurrency` 设置，最多 64）；每个节点可同时服务多个任务。
- 节点离线、被吊销或节点配置已被删除时，远程工具调用会失败，不会静默回退到中心本地执行。

## 状态与可靠性

- 节点每 5 秒心跳，并上报当前执行的 job id；中心在心跳时续租并返回取消列表。
- job 状态：`queued → running → succeeded / failed / cancelled`。运行中失联的 job 在 45 秒租约过期后标记失败（执行结果未知）。
- 结果不重复执行有副作用的工具：租约过期后不会自动重试。
- 节点进程重启后继续使用已保存的 node id + token；旧 job 的租约过期后由中心标记失败。
- 在「系统 → 执行节点」可以查看在线状态、平台、版本、并发、最近心跳，并吊销节点。吊销会使 token 立即失效并结束该节点的排队/运行中任务。

## 安全限制

- 当前远程 wrapper 只开放文件与 shell 工具；WebFetch、WebSearch、MCP、Skill 和领域工具不通过节点执行。
- 节点以运行它的操作系统用户身份执行 Bash/文件工具。默认工作区是节点下的 `~/.alkaid-node/workspace`；这不是强制沙箱，生产部署请使用受限系统账号或容器。
- ALKAID 的 Guard、审批和范围校验仍在中心执行。节点只接收已通过中心检查的 tool input；若需要更强的隔离或出口控制，请在节点侧增加防火墙/代理。
- 节点 token 存于本机 0600 配置文件，节点侧必须限制该文件访问权限；泄露后可在中心吊销。
- 中心如启用 HTTP Basic Auth，`/api/node/*` 不使用该浏览器登录门；节点协议只依赖节点自身的 Bearer token。请在 ALKAID 前置 HTTPS 反向代理并仅允许 TLS。
