#!/bin/bash
# 看护进程的仓库内副本（线上实际路径 /root/.rt/svc.sh，由 systemd 单元 artex.service 拉起）。
# 关键点：必须转发 SIGTERM 给引擎，否则 systemd 停服务时引擎会被直接 SIGKILL ——
# 既没有优雅关停，也不会把当前运行段折算进 active_run_seconds（任务「已跑」会丢一截）。
# 安装：cp scripts/rt-svc.sh /root/.rt/svc.sh && chmod 700 /root/.rt/svc.sh
# artex 看护进程。
# 注意：这里**显式构造环境变量**而不是继承调用方 shell —— 服务进程的环境会被
# Bash 子进程原本全量继承，实测会让 agent 用 `env` 读到平台 DSN 与无关令牌。
# 现在子进程侧已按前缀过滤（norma/tool childEnv），这里是纵深防御的第二层。
PGIP=$(docker inspect demo-pg --format '{{with index .NetworkSettings.Networks "artex-ld_default"}}{{.IPAddress}}{{end}}')
DBPW=$(cat /root/.rt/dbpass)
# 内置 skill 目录：引擎默认按「可执行文件同目录/skills」解析，而本部署的二进制在 /tmp，
# 会被当成 go run 的临时产物、回落到 CWD/skills（= /skills，空目录），于是 33 个内置 skill 全丢。
# 显式指到源码树，skills 永远跟当前版本一致。
export ARTEX_SKILL_DIR=/root/work-arTex/src-tree/skills
export SVC_PG_DSN="postgres://pgowner:${DBPW}@$PGIP:5432/svcdata?sslmode=disable"
BIN=/tmp/rt-engine
LOG=/tmp/artex-run.log
# systemd 只把 SIGTERM 发给主进程（本脚本）。不转发的话引擎会被直接 SIGKILL：
# 既没有优雅关停日志，也没有把当前运行段折算进 active_run_seconds（任务「已跑」会丢一截）。
child=0
stopping=0
forward() {
  stopping=1
  if [ "$child" -ne 0 ]; then kill -TERM "$child" 2>/dev/null || true; fi
}
trap forward INT TERM

while true; do
  echo "[keepalive] $(date '+%F %T') 启动 $BIN" >> "$LOG"
  env -i \
    PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
    HOME=/root LANG=C.UTF-8 TZ=Asia/Shanghai \
    ARTEX_SKILL_DIR="$ARTEX_SKILL_DIR" \
    SVC_PG_DSN="$SVC_PG_DSN" \
    "$BIN" -addr 0.0.0.0:8787 -proxy 127.0.0.1:8788 -data /tmp/demo-data >> "$LOG" 2>&1 &
  child=$!
  wait "$child"
  code=$?
  if [ "$code" -gt 128 ]; then wait "$child"; code=$?; fi
  child=0
  if [ "$stopping" -eq 1 ]; then
    echo "[keepalive] $(date '+%F %T') 收到停止信号，已优雅退出（code=$code）" >> "$LOG"
    exit 0
  fi
  echo "[keepalive] $(date '+%F %T') 退出 code=$code，2s 后重启" >> "$LOG"
  sleep 2
done
