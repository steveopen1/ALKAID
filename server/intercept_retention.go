// intercept_retention.go：审批记录的保留策略 —— 定时清理超期的「已决策」记录。
// 主要函数/类型：
//   - runInterceptRetention：后台循环，按保留天数定期清理。
//   - purgeInterceptsOlderThan：执行一次清理，返回删除行数。
//
// 与 llm_record_retention 同一套模式，但有一条硬约束：
// **只删已决策（allowed/denied/timeout），pending 永不删。**
// pending 是待用户处置的待办，清掉等于把请求静默丢弃 —— 那是数据丢失，
// 不是清理。
package server

import (
	"context"
	"log"
	"time"
)

// interceptRetentionInterval 清理循环间隔。审批记录增长慢于 LLM 录音，
// 一小时一次足够；与 LLM 保留循环错开启动也不必要（两者都很轻）。
const interceptRetentionInterval = time.Hour

// runInterceptRetention loops until ctx is done, purging decided approval rows
// that fell outside the configured retention window.
//
// 保留天数为 0 时不做任何清理（用户选择永久保留）。
func (s *Server) runInterceptRetention(ctx context.Context) {
	timer := time.NewTimer(interceptRetentionInterval)
	defer timer.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-timer.C:
		}
		n, err := s.purgeInterceptsOlderThan()
		if err != nil {
			log.Printf("[intercept-retention] 清理失败: %v", err)
		} else if n > 0 {
			log.Printf("[intercept-retention] 已清理 %d 条超期的审批记录（pending 未动）", n)
		}
		timer.Reset(interceptRetentionInterval)
	}
}

// purgeInterceptsOlderThan deletes decided rows older than the retention window
// and returns how many rows were removed. Returns 0 when retention is disabled.
func (s *Server) purgeInterceptsOlderThan() (int64, error) {
	days := s.m.InterceptRetentionDays()
	if days <= 0 {
		return 0, nil
	}
	cutoff := time.Now().Add(-time.Duration(days) * 24 * time.Hour)
	return s.m.pg.DeleteDecidedInterceptsOlderThan(cutoff)
}
