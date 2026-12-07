/**
 * worker-role.ts：执行者标识 → 统一的角色名 / 头像 seed。
 *
 * 同一个 planner / worker 在会话列表、团队交接、任务工作台、总览动态里必须
 * 是同一张脸、同一个称呼。之前每个组件各写一份 workerLabel（规划器 / 执行器 N /
 * 主控），结果同一个人在四个页面叫四个名字。集中到这里，新增页面直接复用。
 */
import type { EngineerRole } from "@/components/engineer-avatar";

export type WorkerRoleInfo = {
  role: EngineerRole;
  /** 人类可读名称：规划 Planner / 主 Agent / 审核 Review / 工程师 #N。 */
  label: string;
  /** 头像 seed：与 sessions/team feed 共用。 */
  seed: string;
  /** work#N 里的 N；planner/mainagent/review 为空。 */
  lane?: string;
};

export function workerRoleInfo(worker: string, intentId?: string | number | null): WorkerRoleInfo {
  if (worker === "planner") {
    return { role: "planner", label: "规划 Planner", seed: "agent-planner" };
  }
  if (worker === "mainagent") {
    return { role: "main", label: "主 Agent", seed: "agent-main" };
  }
  if (worker === "review") {
    return { role: "review", label: "审核 Review", seed: "agent-review" };
  }
  if (worker === "goals") {
    return { role: "planner", label: "规划 Planner", seed: "agent-planner" };
  }
  if (worker === "human") {
    return { role: "main", label: "人工", seed: "agent-human" };
  }
  if (worker === "compactor") {
    return { role: "system", label: "上下文压缩", seed: "agent-compactor" };
  }
  if (worker === "system" || worker === "guard") {
    return { role: "system", label: "系统", seed: "agent-system" };
  }
  const laneMatch = worker.match(/^(?:work#|worker#?)(\d+)$/);
  if (laneMatch) {
    const lane = laneMatch[1];
    // 有意图 id 时优先用它：与会话列表/团队交接里的「工程师 #2038」保持一致。
    if (intentId != null && intentId !== "") {
      return {
        role: "worker",
        label: `工程师 #${intentId}`,
        seed: `worker-${intentId}`,
        lane,
      };
    }
    return {
      role: "worker",
      label: `工程师 #${lane}`,
      seed: `worker-lane-${lane}`,
      lane,
    };
  }
  return { role: "worker", label: worker || "工程师", seed: `worker-${worker || "unknown"}` };
}
