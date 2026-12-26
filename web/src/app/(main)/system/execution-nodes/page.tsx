"use client";

import * as React from "react";

import { CheckIcon, CopyIcon, PlusIcon, RefreshCwIcon, ServerIcon, Trash2Icon } from "lucide-react";
import { toast } from "sonner";

import { PageHeader } from "@/components/page-header";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/lib/api";
import type { ExecutionNode, ExecutionNodeEnrollment } from "@/lib/types";

function lastSeenText(value: string | undefined) {
  if (!value) return "从未上线";
  return new Date(value).toLocaleString("zh-CN");
}

function platformLabel(node: ExecutionNode) {
  return [node.os, node.arch].filter(Boolean).join("/") || "未知平台";
}

export default function ExecutionNodesPage() {
  const [nodes, setNodes] = React.useState<ExecutionNode[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState("");
  const [addOpen, setAddOpen] = React.useState(false);
  const [addName, setAddName] = React.useState("");
  const [addLabels, setAddLabels] = React.useState("");
  const [creating, setCreating] = React.useState(false);
  const [enrollment, setEnrollment] = React.useState<ExecutionNodeEnrollment | null>(null);
  const [revoking, setRevoking] = React.useState<ExecutionNode | null>(null);
  const [revokeBusy, setRevokeBusy] = React.useState(false);
  const [copied, setCopied] = React.useState(false);

  const load = React.useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      setNodes(await api.executionNodes());
      setError("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      if (!quiet) setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(true), 5000);
    return () => window.clearInterval(timer);
  }, [load]);

  async function createEnrollment() {
    setCreating(true);
    try {
      const result = await api.createExecutionNodeEnrollment({
        name: addName.trim(),
        labels: addLabels.split(/[,，\s]+/).map((v) => v.trim()).filter(Boolean),
      });
      setEnrollment(result);
      setAddName("");
      setAddLabels("");
      setCopied(false);
      void load(true);
    } catch (e) {
      toast.error(`创建配对码失败：${(e as Error).message}`);
    } finally {
      setCreating(false);
    }
  }

  async function revokeNode() {
    if (!revoking) return;
    setRevokeBusy(true);
    try {
      await api.revokeExecutionNode(revoking.id);
      toast.success(`已吊销节点「${revoking.name}」`);
      setRevoking(null);
      void load(true);
    } catch (e) {
      toast.error(`吊销失败：${(e as Error).message}`);
    } finally {
      setRevokeBusy(false);
    }
  }

  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const command = enrollment ? `alkaid-node enroll --server ${origin} --code ${enrollment.code}` : "";

  async function copyCommand() {
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
      toast.success("已复制配对命令");
    } catch {
      toast.error("复制失败，请手动选择命令");
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <PageHeader
        icon={<ServerIcon />}
        title="执行节点"
        description="在目标网络内运行 ALKAID 远程工具执行器。节点主动出站连接，中心负责决策，工具在节点本地执行。"
        actions={
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
              {loading ? <Spinner data-icon="inline-start" /> : <RefreshCwIcon data-icon="inline-start" />}
              刷新
            </Button>
            <Button size="sm" onClick={() => { setEnrollment(null); setAddOpen(true); }}>
              <PlusIcon data-icon="inline-start" /> 添加节点
            </Button>
          </div>
        }
      />

      {error ? (
        <div className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-destructive text-sm">
          执行节点加载失败：{error}
        </div>
      ) : null}

      {!loading && nodes.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-md border border-dashed px-6 py-12 text-center">
          <ServerIcon className="text-muted-foreground size-6" />
          <p className="font-medium text-sm">还没有执行节点</p>
          <p className="text-muted-foreground max-w-md text-xs leading-relaxed">
            先点击「添加节点」生成一次性配对码，再在目标网络内运行 alkaid-node enroll 与 alkaid-node run。节点只需要能出站访问 ALKAID，不需要开放入站端口。
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {nodes.map((node) => (
            <div
              key={node.id}
              className="flex flex-wrap items-center gap-3 rounded-md border bg-card px-4 py-3"
            >
              <div className="flex min-w-0 flex-1 items-start gap-3">
                <span
                  className={`mt-1.5 size-2 shrink-0 rounded-full ${node.online ? "bg-emerald-500" : "bg-muted-foreground/40"}`}
                  title={node.online ? "在线" : "离线"}
                />
                <div className="flex min-w-0 flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-sm">{node.name || `节点 #${node.id}`}</span>
                    {node.online ? (
                      <Badge className="bg-emerald-500/12 text-emerald-700 dark:text-emerald-400">在线</Badge>
                    ) : (
                      <Badge variant="outline" className="text-muted-foreground">离线</Badge>
                    )}
                    {node.revoked ? <Badge variant="destructive">已吊销</Badge> : null}
                    {node.labels.map((label) => (
                      <Badge key={label} variant="secondary" className="font-normal">{label}</Badge>
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground text-xs">
                    <span>{platformLabel(node)} · v{node.version || "未知"}</span>
                    <span className="font-mono">{node.hostname || "未知主机"}</span>
                    <span>
                      并发 {node.active_jobs}/{node.max_concurrency}
                    </span>
                    <span>最近心跳：{lastSeenText(node.last_seen_at)}</span>
                  </div>
                  <div className="text-muted-foreground text-[11px]">
                    可用工具：{node.capabilities.length ? node.capabilities.join(" / ") : "未上报"}
                  </div>
                </div>
              </div>
              {!node.revoked ? (
                <Button variant="outline" size="sm" onClick={() => setRevoking(node)}>
                  <Trash2Icon data-icon="inline-start" /> 吊销
                </Button>
              ) : null}
            </div>
          ))}
        </div>
      )}

      <Dialog
        open={addOpen}
        onOpenChange={(open) => {
          setAddOpen(open);
          if (!open) setEnrollment(null);
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>添加执行节点</DialogTitle>
            <DialogDescription>
              生成一次性配对码。配对码 10 分钟内有效，只能登记一个节点。
            </DialogDescription>
          </DialogHeader>
          {enrollment ? (
            <div className="flex flex-col gap-3">
              <div className="text-sm">
                在目标网络的客户端上运行：
              </div>
              <div className="flex items-start gap-2 rounded-md border bg-muted/40 p-3">
                <code className="min-w-0 flex-1 break-all font-mono text-xs leading-5">{command}</code>
                <Button variant="outline" size="icon-sm" aria-label="复制配对命令" onClick={() => void copyCommand()}>
                  {copied ? <CheckIcon /> : <CopyIcon />}
                </Button>
              </div>
              <p className="text-muted-foreground text-xs leading-relaxed">
                配对成功后运行 <code className="font-mono">alkaid-node run</code>。Windows 与 Linux 使用同一命令；节点并发数默认 4，可在 enroll 时用 <code className="font-mono">--concurrency</code> 调整。Docker 部署见部署文档。
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <div className="grid gap-1.5">
                <Label htmlFor="execution-node-name">节点名称（可选）</Label>
                <Input
                  id="execution-node-name"
                  value={addName}
                  onChange={(e) => setAddName(e.target.value)}
                  placeholder="例如：客户内网-跳板机"
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="execution-node-labels">标签（可选，逗号分隔）</Label>
                <Input
                  id="execution-node-labels"
                  value={addLabels}
                  onChange={(e) => setAddLabels(e.target.value)}
                  placeholder="例如：office, zone-a"
                />
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setAddOpen(false)}>取消</Button>
                <Button onClick={() => void createEnrollment()} disabled={creating}>
                  {creating ? <Spinner data-icon="inline-start" /> : <PlusIcon data-icon="inline-start" />}
                  {creating ? "生成中…" : "生成配对码"}
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <AlertDialog open={revoking !== null} onOpenChange={(open) => { if (!open) setRevoking(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>吊销执行节点「{revoking?.name}」？</AlertDialogTitle>
            <AlertDialogDescription>
              吊销后节点凭证立即失效，正在执行与排队的远程工具任务会失败。任务随后会提示执行节点不可用；恢复后需重新添加节点。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={revokeBusy}>取消</AlertDialogCancel>
            <AlertDialogAction disabled={revokeBusy} onClick={() => void revokeNode()}>
              {revokeBusy ? "吊销中…" : "确认吊销"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
