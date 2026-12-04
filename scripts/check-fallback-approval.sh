#!/usr/bin/env bash
# 模型兜底审批 · 链路自检
#
# 作用：不跑真实 agent，只验证「开关 → 判定 → 审计」三段的接线是否完整。
# 适合改完代码后快速确认没把哪一段写漏。
#
# 用法：./scripts/check-fallback-approval.sh [任务ID]
set -uo pipefail

PGIP=$(docker inspect demo-pg --format '{{with index .NetworkSettings.Networks "artex-ld_default"}}{{.IPAddress}}{{end}}')
DBPW=$(cat /root/.rt/dbpass)
PSQL="docker exec demo-pg psql -U pgowner -d svcdata -tAc"

echo "═══ 1. 任务级开关字段 ═══"
$PSQL "SELECT column_name, data_type, column_default
         FROM information_schema.columns
        WHERE table_name='tasks' AND column_name='model_fallback_approval';" \
  | sed 's/^/  /'

echo
echo "═══ 2. 各任务开关状态 ═══"
$PSQL "SELECT id, COALESCE(NULLIF(name,''), LEFT(description,20)) AS task,
              model_fallback_approval, review_enabled
         FROM tasks WHERE deleted_at IS NULL
        ORDER BY id LIMIT 10;" | sed 's/^/  /'

echo
echo "═══ 3. 兜底判定是否需要模型判定已启用 ═══"
$PSQL "SELECT key, value FROM settings
        WHERE key IN ('llm_judge_enabled','llm_judge_profile_id');" | sed 's/^/  /'
echo "  ↑ 若 llm_judge_enabled 非 true，兜底会直接回落人工（这是设计行为）"

echo
echo "═══ 4. 已产生的「模型兜底放行」审计记录 ═══"
$PSQL "SELECT id, task_id, tool_name, status, LEFT(reason,60)
         FROM intercept_pending
        WHERE reason LIKE '[模型兜底]%'
        ORDER BY id DESC LIMIT 5;" | sed 's/^/  /'
echo "  ↑ 空表示还没触发过（需真实运行任务并命中 ask 规则）"

echo
echo "═══ 5. 保留期配置 ═══"
$PSQL "SELECT key, value FROM settings WHERE key='intercept_retention_days';" | sed 's/^/  /'
echo "  ↑ 空/0 = 不自动清理；只清已决策行，pending 永不删"
