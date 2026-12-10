// 任务「执行效率」看板的数据契约。
//
// 后端 GET /api/tasks/{id}/efficiency 把三张表（llm_usage / activity /
// exploration_nodes）聚合成「时间去哪了」，前端只负责画。

import { get } from "@/lib/api/http";

export interface EffRole {
  role: string;
  calls: number;
  avg_ms: number;
  p50_ms: number;
  p90_ms: number;
  max_ms: number;
  total_sec: number;
  avg_in: number;
  avg_out: number;
}

export interface EffHourly {
  hour: string;
  calls: number;
  p50_in: number;
  p90_in: number;
  done: number;
  llm_sec: number;
  tool_sec: number;
}

export interface EffIntent {
  id: number;
  title: string;
  state: string;
  sec: number;
  tool_calls: number;
  queue_sec: number;
  llm_sec: number;
  tool_sec: number;
}

export interface EffTool {
  tool: string;
  calls: number;
  avg_sec: number;
  max_sec: number;
  total_sec: number;
}

export interface EffRunning {
  id: number;
  title: string;
  elapsed_sec: number;
  tool_calls: number;
  idle_sec: number;
  owner: string;
}

export interface TaskEfficiency {
  window_hours: number;
  throughput: {
    done: number;
    running: number;
    pending: number;
    per_hour: number;
    avg_sec: number;
    p50_sec: number;
    p90_sec: number;
    avg_queue_sec: number;
  };
  time_split: {
    total_sec: number;
    llm_sec: number;
    tool_sec: number;
    idle_sec: number;
  };
  by_role: EffRole[];
  context_trend: EffHourly[];
  throughput_trend: EffHourly[];
  live: EffRunning[];
  slow_intents: EffIntent[];
  top_tools: EffTool[];
}

export interface TaskEfficiencyResponse {
  efficiency: TaskEfficiency;
  workers: number;
  diagnosis: string[];
  /** 服务端帧时间（ISO）：客户端据此判断「多久没收到新帧」。 */
  server_time?: string;
}

export function taskEfficiency(taskId: string, hours: number) {
  return get<TaskEfficiencyResponse>(`/tasks/${taskId}/efficiency?hours=${hours}`);
}
