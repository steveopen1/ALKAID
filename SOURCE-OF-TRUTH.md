# 本目录是唯一的线上源码

> 写于 2026-12-03。之所以要专门写这个文件，是因为已经发生过两次同样的误判：
> 改了代码看不到效果，最后发现改的是另一份快照。

## 结论

**`/root/work-arTex/src-tree` 是唯一在运行、唯一应该修改的源码树。**
它编译出的二进制跑在 `0.0.0.0:8787`（内嵌前端），这就是你访问的
`http://172.100.1.206:8787`。

## 历史上的第二份快照（已归档）

| | 唯一源码（本文所在） | 已归档 |
|---|---|---|
| 路径 | `/root/work-arTex/src-tree` | `/root/AI-TOOLS/Other-Ai-Tools/artex-ld-OBSOLETE-20261203` |
| 用途 | 线上，唯一 | 历史参考，**不要修改** |
| git | 无 | 有（`master`，最后提交 `02f18533`） |
| 版本号 | 0.2.3 | 0.2.3（**同号但代码不同，这是最大的坑**） |

旧目录 2026-12-03 改名归档，`.git` 完整保留，需要查历史可以去那里 `git log`。

同机还有 `ARTEX` / `RuoJi6-ARTEX` / `CodeScan-Artex` 等**上游不同项目**，
它们的 `go.mod` module 是 `github.com/Autumn-27/artex`，与本项目
（module `artex`）无关，不要混用。它们的 docker 容器均已 Exited。

## 改完代码后怎么上线

```bash
cd /root/work-arTex/src-tree/web
NEXT_TELEMETRY_DISABLED=1 NEXT_EXPORT=1 npm run build

cd /root/work-arTex/src-tree
rsync -a --delete web/out/ server/webui/dist/
go build -tags embedui -trimpath -ldflags "-s -w -buildid= -X main.version=X.Y.Z" -o /tmp/rt-engine-new ./cmd/artex

mv -f /tmp/rt-engine-new /tmp/rt-engine
# /root/.rt/svc.sh 是看护进程，杀值守 + 杀引擎后它会自动拉起
pkill -f "bash /root/.rt/svc.sh"
pkill -f "^/tmp/rt-engine"
setsid nohup /root/.rt/svc.sh >/dev/null 2>&1 </dev/null &
curl -fsS http://127.0.0.1:8787/api/health   # 期望 {"ok":true}
```

## 缓存行为（改完看不到效果时先看这里）

- HTML / 无扩展名路由 → `Cache-Control: no-cache, must-revalidate`
- `_next/static/*` → `public, max-age=31536000, immutable`，文件名是内容哈希

所以只要 HTML 拿到了新的，chunk 一定会换。**若页面仍是旧样子，是浏览器端
HTML 缓存**，`Ctrl+Shift+R` 硬刷一次即可（没有 service worker）。

## 排查"到底跑的是哪份代码"

```bash
# 1. 二进制里有没有你刚写的字符串
python3 -c "print(open('/tmp/rt-engine','rb').read().count('你的新文案'.encode()))"

# 2. 服务端返回的 HTML 引用的是哪个 chunk
curl -s http://127.0.0.1:8787/function/tasks/detail/ | grep -o '_next/static/chunks/[a-z0-9-]*\.js' | head

# 3. dist 里哪个文件含你的新文案
grep -rl "你的新文案" server/webui/dist/_next/static/ | head
```

## 注意：本机 `cp` 被 alias 成 `cp -i`

非交互脚本里用 `cp` 会静默跳过覆盖（或被提示卡住）。脚本里请用
`cp -f` 或 `install -m 644`，否则会出现"以为同步了其实没写"。
