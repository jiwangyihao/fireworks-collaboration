import { invoke } from "@/api/tauri";
import { listen } from "@tauri-apps/api/event";
import { useTasksStore } from "@/stores/tasks";
import { useLogsStore } from "@/stores/logs";

export interface TaskStateEventPayload {
  taskId: string;
  kind: string;
  state: string;
  createdAt: number;
}
export interface TaskProgressEventPayload {
  taskId: string;
  kind: string;
  phase: string;
  percent: number;
  // P0.6 扩展：可选的 Git 进度指标（前端当前不消费，仅为兼容）
  objects?: number;
  bytes?: number;
  total_hint?: number;
}

let unsubs: (() => void)[] = [];

export async function initTaskEvents() {
  const store = useTasksStore();
  const logs = useLogsStore();
  // state events
  const un1 = await listen<TaskStateEventPayload>("task://state", (e) => {
    const p = e.payload;
    store.upsert({
      id: p.taskId,
      kind: (p.kind as any) ?? "Unknown",
      state: (p.state as any) ?? "pending",
      createdAt: p.createdAt ?? Date.now(),
    });
  });
  const un2 = await listen<TaskProgressEventPayload>("task://progress", (e) => {
    const p = e.payload;
    const totalHint = (p as any).total_hint ?? (p as any).totalHint;
    store.updateProgress({
      taskId: p.taskId,
      percent: p.percent ?? 0,
      phase: p.phase,
      objects: p.objects,
      bytes: p.bytes,
      total_hint: totalHint,
    });
  });
  // MP1.5: error events
  const un3 = await listen<{
    taskId: string;
    kind: string;
    category: string;
    code?: string;
    message: string;
    retried_times?: number;
  }>("task://error", (e) => {
    const p = e.payload;
    const rt = (p as any).retried_times ?? (p as any).retriedTimes;
    store.setLastError(p.taskId, {
      category: p.category,
      message: p.message,
      retried_times: rt,
      // 同时提供 camelCase 便于内部归一
      // @ts-ignore allow extra field for compatibility
      retriedTimes: rt,
      code: p.code,
    });
    // 也写入全局日志，便于提示
    const prefix = p.kind ? `${p.kind}` : "Task";
    logs.push("error", `${prefix} ${p.category}: ${p.message}`);
  });
  unsubs.push(un1, un2, un3);
}

export function disposeTaskEvents() {
  unsubs.forEach((u) => u());
  unsubs = [];
}

export async function listTasks() {
  return invoke<any[]>("task_list");
}

export async function startSleepTask(ms: number) {
  return invoke<string>("task_start_sleep", { ms });
}

export async function cancelTask(id: string) {
  return invoke<boolean>("task_cancel", { id });
}

// P0.6：启动 Git Clone 任务，返回 taskId
export interface StrategyOverride {
  http?: { followRedirects?: boolean; maxRedirects?: number };
  retry?: { max?: number; baseMs?: number; factor?: number; jitter?: boolean };
  // 未来可扩展其它子集（保持前端宽松，后端忽略未知并触发护栏事件）
}

export async function startGitClone(
  repo: string,
  dest: string,
  opts?: {
    depth?: number;
    filter?: string;
    strategyOverride?: StrategyOverride;
  }
) {
  const args: Record<string, unknown> = { repo, dest };
  if (opts) {
    if (opts.depth !== undefined) args.depth = opts.depth;
    if (opts.filter !== undefined) args.filter = opts.filter;
    if (opts.strategyOverride) args.strategyOverride = opts.strategyOverride; // camelCase for backend
  }
  return invoke<string>("git_clone", args);
}

// P1.1：启动 Git Fetch 任务，返回 taskId
export async function startGitFetch(
  repo: string,
  dest: string,
  options?:
    | {
        preset?: "remote" | "branches" | "branches+tags" | "tags";
        depth?: number;
        filter?: string;
        strategyOverride?: StrategyOverride;
      }
    | ("remote" | "branches" | "branches+tags" | "tags")
) {
  const args: Record<string, unknown> = { repo, dest };
  // 兼容旧签名：第三参数若是字符串则视为 preset
  if (typeof options === "string") {
    if (options !== "remote") args.preset = options;
  } else if (options) {
    const { preset, depth, filter, strategyOverride } = options;
    if (preset && preset !== "remote") args.preset = preset;
    if (depth !== undefined) args.depth = depth;
    if (filter !== undefined) args.filter = filter;
    if (strategyOverride) args.strategyOverride = strategyOverride;
  }
  return invoke<string>("git_fetch", args);
}

// MP1.1：启动 Git Push 任务，返回 taskId
// 参数：
// - dest: 本地仓库路径
// - remote: 远程名（默认 origin）
// - refspecs: 需要推送的 refspec 列表，例如 ["refs/heads/main:refs/heads/main"]；不传则使用默认
// - auth: 可选凭证；仅 token 时可使用 { username: "x-access-token", password: token }
// - useStoredCredential: 是否使用已存储的凭证（P6.4）
export async function startGitPush(params: {
  dest: string;
  remote?: string;
  refspecs?: string[];
  username?: string;
  password?: string;
  useStoredCredential?: boolean;
  strategyOverride?: StrategyOverride;
}) {
  const {
    dest,
    remote,
    refspecs,
    username,
    password,
    useStoredCredential,
    strategyOverride,
  } = params;
  const args: Record<string, unknown> = { dest };
  if (remote) args.remote = remote;
  if (refspecs && refspecs.length > 0) args.refspecs = refspecs;
  if (username) args.username = username;
  if (password) args.password = password;
  if (useStoredCredential !== undefined)
    args.useStoredCredential = useStoredCredential;
  if (strategyOverride) args.strategyOverride = strategyOverride;

  return invoke<string>("git_push", args);
}

// P2.1a: 启动 Git Init 任务
export async function startGitInit(dest: string) {
  return invoke<string>("git_init", { dest });
}

// P2.1a: 启动 Git Add 任务
export async function startGitAdd(dest: string, paths: string[]) {
  return invoke<string>("git_add", { dest, paths });
}

// P2.1b: 启动 Git Commit 任务
export async function startGitCommit(params: {
  dest: string;
  message: string;
  allowEmpty?: boolean;
  authorName?: string;
  authorEmail?: string;
}) {
  const { dest, message, allowEmpty, authorName, authorEmail } = params;
  const args: Record<string, unknown> = { dest, message };
  if (allowEmpty !== undefined) args.allowEmpty = allowEmpty;
  if (authorName) args.authorName = authorName;
  if (authorEmail) args.authorEmail = authorEmail;
  return invoke<string>("git_commit", args);
}

// P2.1c: 启动 Git Branch 任务
export async function startGitBranch(params: {
  dest: string;
  name: string;
  checkout?: boolean;
  force?: boolean;
}) {
  const { dest, name, checkout, force } = params;
  const args: Record<string, unknown> = { dest, name };
  if (checkout !== undefined) args.checkout = checkout;
  if (force !== undefined) args.force = force;
  return invoke<string>("git_branch", args);
}

// P2.1c: 启动 Git Checkout 任务
export async function startGitCheckout(params: {
  dest: string;
  reference: string;
  create?: boolean;
}) {
  const { dest, reference, create } = params;
  const args: Record<string, unknown> = { dest, reference };
  if (create !== undefined) args.create = create;
  return invoke<string>("git_checkout", args);
}

// P2.1d: 启动 Git Tag 任务
export async function startGitTag(params: {
  dest: string;
  name: string;
  message?: string;
  annotated?: boolean;
  force?: boolean;
}) {
  const { dest, name, message, annotated, force } = params;
  const args: Record<string, unknown> = { dest, name };
  if (message !== undefined) args.message = message;
  if (annotated !== undefined) args.annotated = annotated;
  if (force !== undefined) args.force = force;
  return invoke<string>("git_tag", args);
}

// P2.1d: 启动 Git Remote Set 任务
export async function startGitRemoteSet(params: {
  dest: string;
  name: string;
  url: string;
}) {
  const { dest, name, url } = params;
  return invoke<string>("git_remote_set", { dest, name, url });
}

// P2.1d: 启动 Git Remote Add 任务
export async function startGitRemoteAdd(params: {
  dest: string;
  name: string;
  url: string;
}) {
  const { dest, name, url } = params;
  return invoke<string>("git_remote_add", { dest, name, url });
}

// P2.1d: 启动 Git Remote Remove 任务
export async function startGitRemoteRemove(params: {
  dest: string;
  name: string;
}) {
  const { dest, name } = params;
  return invoke<string>("git_remote_remove", { dest, name });
}

// Git Reset: 重置当前分支到指定引用（用于 pull 操作）
export async function startGitReset(params: {
  dest: string;
  reference: string;
  hard?: boolean;
}) {
  const { dest, reference, hard } = params;
  const args: Record<string, unknown> = { dest, reference };
  if (hard !== undefined) args.hard = hard;
  return invoke<string>("git_reset", args);
}

// Git Revert: 撤销指定提交
export async function startGitRevert(params: {
  dest: string;
  commitHash: string;
  autoCommit?: boolean;
}) {
  const { dest, commitHash, autoCommit } = params;
  const args: Record<string, unknown> = { dest, commitHash };
  if (autoCommit !== undefined) args.autoCommit = autoCommit;
  else args.autoCommit = true; // default to true
  return invoke<string>("git_revert", args);
}

// ============================================================================
// Sync query APIs (no task creation)
// ============================================================================

// 分支信息
export interface BranchInfo {
  name: string;
  isCurrent: boolean;
  isRemote: boolean;
  upstream?: string;
  commit?: string;
}

// 仓库状态
export interface RepoStatus {
  currentBranch: string | null;
  isDetached: boolean;
  isClean: boolean;
  staged: number;
  unstaged: number;
  untracked: number;
  ahead: number;
  behind: number;
  branches: BranchInfo[];
  trackingBranch?: string | null;
}

// 获取分支列表
export async function getGitBranches(
  dest: string,
  includeRemote?: boolean
): Promise<BranchInfo[]> {
  return invoke<BranchInfo[]>("git_list_branches", {
    dest,
    includeRemote: includeRemote ?? false,
  });
}

// 获取仓库状态
export async function getGitRepoStatus(dest: string): Promise<RepoStatus> {
  return invoke<RepoStatus>("git_repo_status", { dest });
}

// 删除分支
export async function deleteGitBranch(
  dest: string,
  name: string,
  force?: boolean
): Promise<void> {
  return invoke<void>("git_delete_branch", {
    dest,
    name,
    force: force ?? false,
  });
}

// ============================================================================
// Git Worktree APIs
// ============================================================================

// Worktree信息
export interface WorktreeInfo {
  path: string;
  head?: string;
  branch?: string;
  isBare: boolean;
  isMain: boolean;
  isDetached: boolean;
  locked: boolean;
  prunable: boolean;
  trackingBranch?: string | null;
  ahead: number;
  behind: number;
}

// 获取所有worktree
export async function getWorktrees(dest: string): Promise<WorktreeInfo[]> {
  return invoke<WorktreeInfo[]>("git_worktree_list", { dest });
}

// 添加worktree
export async function addWorktree(
  dest: string,
  path: string,
  branch: string,
  createBranch?: boolean,
  fromRemote?: string // 新增：从远端分支创建，如 "origin/feature-x"
): Promise<void> {
  return invoke<void>("git_worktree_add", {
    dest,
    path,
    branch,
    createBranch: createBranch ?? true,
    fromRemote: fromRemote,
  });
}

// 删除worktree
export async function removeWorktree(
  dest: string,
  path: string,
  force?: boolean,
  deleteRemoteBranch?: boolean, // 新增：是否删除远端分支
  remote?: string, // 新增：远端名称，默认 "origin"
  useStoredCredential?: boolean // 新增：是否使用存储的凭据
): Promise<void> {
  return invoke<void>("git_worktree_remove", {
    dest,
    path,
    force: force ?? false,
    deleteRemoteBranch: deleteRemoteBranch,
    remote,
    useStoredCredential: useStoredCredential,
  });
}

// 获取远端分支列表
export async function getRemoteBranches(
  dest: string,
  remote?: string,
  fetchFirst?: boolean
): Promise<string[]> {
  return invoke<string[]>("git_remote_branches", {
    dest,
    remote: remote ?? "origin",
    fetchFirst: fetchFirst ?? false,
  });
}
