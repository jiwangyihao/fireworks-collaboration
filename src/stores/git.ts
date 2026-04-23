import { defineStore } from "pinia";
import { invoke } from "@tauri-apps/api/core";
import {
  generateAiCommitMessage as requestAiCommitMessage,
  generateAiPrDescription as requestAiPrDescription,
  getSharedAiStatus,
  listenSharedAiProgress,
} from "@/api/ai";
import { recordTokenUsage } from "@/utils/token-tracker";
import type { StructuredCommitMessage } from "@/utils/git-types";

import { useWorkspaceStore } from "@/stores/workspace";
import {
  listCollaborators,
  listLabels,
  addReviewers,
  addAssignees,
  setLabels,
  createPullRequest,
  listPullRequests,
  checkIfForked,
  findPullRequest,
  listReviews,
  listCheckRuns,
  mergePullRequest,
  listPullRequestFiles,
  getPullRequest,
  compareBranches,
  listPullRequestTimeline,
  type PrTimelineEvent,
  type ReviewThread,
  createIssueComment,
  updatePullRequest,
  updateIssueComment,
  deleteIssueComment,
  listReviewComments,
  listPullRequestThreadsStatus,
  updateReviewComment,
  deleteReviewComment,
  createReviewComment,
  createReviewCommentReply,
} from "@/utils/github-api";
import { useProjectStore } from "@/stores/project";

function createAiRequestId(): string {
  return globalThis.crypto?.randomUUID?.() ??
    `ai-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

const AI_PROGRESS_DEBOUNCE_MS = 300;

type AiProgressRuntime = {
  unlisten: (() => void) | null;
  timeoutId: ReturnType<typeof setTimeout> | null;
  pendingStatus: string | null;
  hasVisibleStatus: boolean;
};

const aiProgressRuntimeByStore = new WeakMap<object, {
  commit: AiProgressRuntime;
  pr: AiProgressRuntime;
}>();

function createAiProgressRuntime(): AiProgressRuntime {
  return {
    unlisten: null,
    timeoutId: null,
    pendingStatus: null,
    hasVisibleStatus: false,
  };
}

function getAiProgressRuntimes(store: object) {
  let runtimes = aiProgressRuntimeByStore.get(store);

  if (!runtimes) {
    runtimes = {
      commit: createAiProgressRuntime(),
      pr: createAiProgressRuntime(),
    };
    aiProgressRuntimeByStore.set(store, runtimes);
  }

  return runtimes;
}

function clearAiProgressTimer(runtime: AiProgressRuntime) {
  if (runtime.timeoutId) {
    clearTimeout(runtime.timeoutId);
    runtime.timeoutId = null;
  }

  runtime.pendingStatus = null;
}

function cleanupAiProgressListener(runtime: AiProgressRuntime) {
  runtime.unlisten?.();
  runtime.unlisten = null;
}

function isTokenProgressStatus(status: string): boolean {
  return status.startsWith("思考中:") || status.startsWith("输出中:") ||
    status.includes("tokens");
}

function applyAiProgressStatus(args: {
  runtime: AiProgressRuntime;
  status: string;
  isActiveRequest: () => boolean;
  getCurrentStatus: () => string;
  setStatus: (status: string) => void;
}) {
  const { runtime, status, isActiveRequest, getCurrentStatus, setStatus } = args;

  if (!isActiveRequest()) {
    return;
  }

  const currentStatus = getCurrentStatus();

  if (status === currentStatus || status === runtime.pendingStatus) {
    return;
  }

  if (isTokenProgressStatus(status)) {
    clearAiProgressTimer(runtime);
    runtime.hasVisibleStatus = true;
    setStatus(status);
    return;
  }

  if (!runtime.hasVisibleStatus) {
    runtime.hasVisibleStatus = true;
    setStatus(status);
    return;
  }

  if (runtime.timeoutId) {
    clearTimeout(runtime.timeoutId);
  }

  runtime.pendingStatus = status;
  runtime.timeoutId = setTimeout(() => {
    runtime.timeoutId = null;

    if (!isActiveRequest()) {
      runtime.pendingStatus = null;
      return;
    }

    const nextStatus = runtime.pendingStatus;
    runtime.pendingStatus = null;

    if (!nextStatus) {
      return;
    }

    runtime.hasVisibleStatus = true;
    setStatus(nextStatus);
  }, AI_PROGRESS_DEBOUNCE_MS);
}

export interface BranchInfo {
  name: string;
  isCurrent: boolean;
  isRemote: boolean;
  upstream?: string;
  commit?: string;
}

export interface GitFileStatus {
  path: string;
  status:
    | "modified"
    | "staged"
    | "unstaged"
    | "untracked"
    | "conflicted"
    | "staged_modified";
}

export interface RepoStatus {
  currentBranch?: string;
  isDetached: boolean;
  isClean: boolean;
  staged: number;
  unstaged: number;
  untracked: number;
  ahead: number;
  behind: number;
  branches: BranchInfo[];
  trackingBranch?: string;
  files: GitFileStatus[];
}

export interface PrInfo {
  id: number;
  number: number;
  title: string;
  body: string;
  state: "open" | "closed";
  merged: boolean;
  merged_at: string | null;
  html_url: string;
  user: { login: string; avatar_url: string };
  head: {
    ref: string;
    sha: string;
    repo?: { name: string; owner: { login: string } };
  };
  base: { ref: string; repo?: { name: string; owner: { login: string } } };
  created_at: string;
  updated_at: string;
  // PR 元数据 (详情模式)
  assignees?: { login: string; avatar_url: string }[];
  labels?: { id: number; name: string; color: string }[];
  requested_reviewers?: { login: string; avatar_url: string }[];
  mergeable?: boolean | null;
  mergeable_state?: string;
  author_association?: string;
}

export interface ReviewInfo {
  id: number;
  user: { login: string; avatar_url: string };
  state:
    | "APPROVED"
    | "CHANGES_REQUESTED"
    | "COMMENTED"
    | "PENDING"
    | "DISMISSED";
  body: string;
  submitted_at: string;
}

export interface CheckRunInfo {
  id: number;
  name: string;
  status: "queued" | "in_progress" | "completed";
  conclusion:
    | "success"
    | "failure"
    | "neutral"
    | "cancelled"
    | "skipped"
    | "timed_out"
    | "action_required"
    | null;
  html_url: string;
}

export type PrMode = "none" | "unpushed" | "create" | "detail" | "archived";

export interface CommitInfo {
  hash: string;
  shortHash: string;
  message: string;
  author: string;
  email: string;
  date: string;
  parents: string[];
}

// Helper: Merge review comments into timeline
function mergeReviewCommentsIntoTimeline(
  timeline: any[],
  reviewComments: any[],
  threadStatusMap?: {
    [commentNodeId: string]: { threadId: string; isResolved: boolean };
  },
): any[] {
  const mergedTimeline = timeline.map((e) => ({ ...e }));

  if (!reviewComments || !Array.isArray(reviewComments)) return mergedTimeline;

  // 1. Index comments and partition into Roots and Replies
  const repliesByParentId = new Map<number, any[]>();
  const rootComments: any[] = [];

  for (const c of reviewComments) {
    if (c.in_reply_to_id) {
      if (!repliesByParentId.has(c.in_reply_to_id)) {
        repliesByParentId.set(c.in_reply_to_id, []);
      }
      repliesByParentId.get(c.in_reply_to_id)!.push(c);
    } else {
      rootComments.push(c);
    }
  }

  // Transform helper
  const transform = (c: any) => ({
    id: c.id,
    node_id: c.node_id,
    event: "line-commented",
    created_at: c.created_at,
    actor: c.user,
    user: c.user, // add user mapping
    body: c.body,
    path: c.path,
    diff_hunk: c.diff_hunk,
    line: c.line,
    original_line: c.original_line,
    start_line: c.start_line,
    original_start_line: c.original_start_line,
    side: c.side,
    start_side: c.start_side,
    html_url: c.html_url,
    author_association: c.author_association,
    in_reply_to_id: c.in_reply_to_id,
  });

  // Flatten thread helper
  const getThread = (rootComment: any): any[] => {
    const thread = [transform(rootComment)];
    const replies = repliesByParentId.get(rootComment.id) || [];
    // Sort replies by created_at
    replies.sort(
      (a: any, b: any) =>
        new Date(a.created_at).getTime() - new Date(b.created_at).getTime(),
    );

    for (const reply of replies) {
      thread.push(transform(reply));
    }
    return thread;
  };

  // 2. Group Root Comments by Review ID
  const rootsByReviewId = new Map<number, any[]>();
  const orphanRoots: any[] = [];

  for (const root of rootComments) {
    if (root.pull_request_review_id) {
      if (!rootsByReviewId.has(root.pull_request_review_id)) {
        rootsByReviewId.set(root.pull_request_review_id, []);
      }
      rootsByReviewId.get(root.pull_request_review_id)!.push(root);
    } else {
      orphanRoots.push(root);
    }
  }

  // 3. Attach Threads to Reviewed Events
  for (const event of mergedTimeline) {
    if (event.event === "reviewed" && rootsByReviewId.has(event.id)) {
      const roots = rootsByReviewId.get(event.id)!;
      // CHANGE: Structure as threads instead of flat comments
      event.threads = roots.map((root) => {
        const thread = getThread(root);
        const rootEvent = thread[0];
        return {
          root: rootEvent,
          replies: thread.slice(1),
          isResolved: threadStatusMap?.[rootEvent.node_id]?.isResolved || false,
          threadId: threadStatusMap?.[rootEvent.node_id]?.threadId,
        };
      });
      rootsByReviewId.delete(event.id);
    }
  }

  // 4. Handle Orphan Roots (and remaining roots whose review event was not found)
  let finalOrphans = [...orphanRoots];
  for (const roots of rootsByReviewId.values()) {
    finalOrphans = finalOrphans.concat(roots);
  }

  for (const root of finalOrphans) {
    const thread = getThread(root);
    const rootEvent = thread[0];
    rootEvent.isResolved =
      threadStatusMap?.[rootEvent.node_id]?.isResolved || false;
    rootEvent.threadId = threadStatusMap?.[rootEvent.node_id]?.threadId;
    // Attach replies to the root event so UI can render them together
    if (thread.length > 1) {
      rootEvent.comments = thread.slice(1);
    }
    mergedTimeline.push(rootEvent);
  }

  // Sort by created_at
  mergedTimeline.sort(
    (a: any, b: any) =>
      new Date(a.created_at).getTime() - new Date(b.created_at).getTime(),
  );

  return mergedTimeline;
}

export const useGitStore = defineStore("git", {
  state: () => ({
    status: null as RepoStatus | null,
    files: [] as GitFileStatus[],
    history: [] as CommitInfo[], // Added history
    diffContent: "",
    isPanelOpen: false,
    loading: false,
    error: null as string | null,
    aiGenerating: false,
    aiGeneratingStatus: "" as string,
    activeAiRequestId: null as string | null,
    // E3.2: PR & Sync State
    prStatus: null as PrInfo | null,
    syncStatus: { ahead: 0, behind: 0 },
    sharedAiAvailable: null as boolean | null,
    sharedAiReason: null as string | null,
    activeTab: "changes" as "changes" | "history" | "pr",

    // E3.2: Detailed History
    selectedCommit: null as CommitInfo | null,
    commitFiles: [] as GitFileStatus[],
    loadingCommitFiles: false,
    loadingCommitDiff: false,

    // E3.5: PR Collaboration Mode
    prMode: "none" as PrMode,
    linkedPr: null as PrInfo | null,
    prReviews: [] as ReviewInfo[],
    prChecks: [] as CheckRunInfo[],
    prFiles: [] as any[],
    prTimeline: [] as PrTimelineEvent[],
    prLoading: false,

    // E3.5: PR Metadata Options
    collaborators: [] as any[],
    labels: [] as any[],

    loadingMetadata: false,
    draftPrMetadata: {
      reviewers: [] as string[],
      assignees: [] as string[],
      labels: [] as string[],
      title: "",
      body: "",
    },
    aiPrGenerating: false,
    aiPrGeneratingStatus: "" as string,
    activeAiPrRequestId: null as string | null,

    // E3.5: Branch comparison for PR creation
    branchComparison: null as {
      ahead_by: number;
      behind_by: number;
      commits: any[];
      files: any[];
    } | null,
    loadingComparison: false,
  }),

  getters: {
    currentBranch: (state) => state.status?.currentBranch || "",
    hasChanges: (state) => !state.status?.isClean,
    summary: (state) => ({
      staged: state.status?.staged || 0,
      modified: (state.status?.unstaged || 0) + (state.status?.untracked || 0),
    }),
    stagedFiles: (state) =>
      state.status?.files.filter((f) =>
        ["staged", "staged_modified"].includes(f.status),
      ) || [],
    unstagedFiles: (state) =>
      state.status?.files.filter((f) =>
        ["modified", "staged_modified", "conflicted", "untracked"].includes(
          f.status,
        ),
      ) || [],
  },

  actions: {
    async refresh() {
      const wsStore = useWorkspaceStore();
      const root = wsStore.activeRoot;
      if (!root) {
        this.sharedAiAvailable = null;
        this.sharedAiReason = null;
        return;
      }

      this.loading = true;
      try {
        const [statusResult, sharedAiStatusResult] = await Promise.allSettled([
          invoke<RepoStatus>("git_repo_status", { dest: root }),
          getSharedAiStatus(),
        ]);

        if (statusResult.status === "rejected") {
          throw statusResult.reason;
        }

        const status = statusResult.value;
        this.status = status;
        this.syncStatus = {
          ahead: status.ahead,
          behind: status.behind,
        };

        if (sharedAiStatusResult.status === "fulfilled") {
          this.sharedAiAvailable = sharedAiStatusResult.value.available;
          this.sharedAiReason = sharedAiStatusResult.value.reason;
        } else {
          this.sharedAiAvailable = null;
          this.sharedAiReason = null;
        }
      } catch (e: any) {
        this.error = String(e);
        this.sharedAiAvailable = null;
        this.sharedAiReason = null;
      } finally {
        this.loading = false;
      }
    },

    async loadDiff(path: string, staged: boolean = false) {
      const wsStore = useWorkspaceStore();
      const root = wsStore.activeRoot;
      if (!root) return;

      try {
        this.diffContent = await invoke("git_diff", {
          dest: root,
          path,
          staged,
        });
      } catch (e: any) {
        this.error = String(e);
      }
    },

    async loadCommitFiles(hash: string) {
      const wsStore = useWorkspaceStore();
      const root = wsStore.activeRoot;
      if (!root) return;

      this.loadingCommitFiles = true;
      try {
        const files = await invoke<GitFileStatus[]>("git_get_commit_files", {
          dest: root,
          hash,
        });
        this.commitFiles = files;
      } catch (e: any) {
        this.error = String(e);
        this.commitFiles = [];
      } finally {
        this.loadingCommitFiles = false;
      }
    },

    async loadCommitDiff(hash: string, path: string) {
      const wsStore = useWorkspaceStore();
      const root = wsStore.activeRoot;
      if (!root) return;

      this.loadingCommitDiff = true;
      try {
        this.diffContent = await invoke("git_get_commit_diff", {
          dest: root,
          hash,
          path,
        });
      } catch (e: any) {
        this.error = String(e);
        this.diffContent = ""; // Clear diff on error
      } finally {
        this.loadingCommitDiff = false;
      }
    },

    async selectCommit(commit: CommitInfo | null) {
      this.selectedCommit = commit;
      this.commitFiles = [];
      this.diffContent = "";

      if (commit) {
        await this.loadCommitFiles(commit.hash);
        // Select first file by default if available
        if (this.commitFiles.length > 0) {
          await this.loadCommitDiff(commit.hash, this.commitFiles[0].path);
        }
      }
    },

    async getFileContent(
      path: string,
      revision: string = "HEAD",
    ): Promise<string> {
      const wsStore = useWorkspaceStore();
      const root = wsStore.activeRoot;
      if (!root) return "";

      try {
        return await invoke<string>("git_get_file_content", {
          dest: root,
          path,
          revision,
        });
      } catch (e) {
        console.warn(`Failed to fetch content for ${path} at ${revision}:`, e);
        return "";
      }
    },

    async stageFile(path: string) {
      const wsStore = useWorkspaceStore();
      const root = wsStore.activeRoot;
      if (!root) return;
      await invoke("git_add", { dest: root, paths: [path] });
      await this.refresh();
    },

    async unstageFile(path: string) {
      const wsStore = useWorkspaceStore();
      const root = wsStore.activeRoot;
      if (!root) return;
      await invoke("git_unstage", { dest: root, path });
      await this.refresh();
    },

    async applyPatch(patch: string) {
      const wsStore = useWorkspaceStore();
      const root = wsStore.activeRoot;
      if (!root) return;
      try {
        await invoke("git_apply_patch", { dest: root, patch });
        await this.refresh();
      } catch (e: any) {
        this.error = String(e);
        throw e;
      }
    },

    async discardHunk(patch: string) {
      const wsStore = useWorkspaceStore();
      const root = wsStore.activeRoot;
      if (!root) return;
      try {
        await invoke("git_discard_hunk", { dest: root, patch });
        await this.refresh();
      } catch (e: any) {
        this.error = String(e);
        throw e;
      }
    },

    async discardFile(path: string) {
      const wsStore = useWorkspaceStore();
      const root = wsStore.activeRoot;
      if (!root) return;
      try {
        await invoke("git_discard_file", { dest: root, path });
        await this.refresh();
      } catch (e: any) {
        this.error = String(e);
        throw e;
      }
    },

    async commit(message: string) {
      const wsStore = useWorkspaceStore();
      const root = wsStore.activeRoot;
      if (!root) return;

      try {
        await invoke("git_commit", { dest: root, message });
        await this.refresh();
      } catch (e: any) {
        this.error = String(e);
        throw e;
      }
    },

    async push() {
      const wsStore = useWorkspaceStore();
      const root = wsStore.activeRoot;
      if (!root) return;

      this.loading = true;
      try {
        // 使用存储的凭证进行推送（设置 upstream tracking）
        await invoke("git_push", {
          dest: root,
          useStoredCredential: true,
          setUpstream: true, // 设置 upstream 以便 trackingBranch 被正确设置
        });
        // 推送后 fetch 更新远程引用
        await invoke("git_fetch", {
          repo: "origin",
          dest: root,
        });
        await this.refresh();
      } catch (e: any) {
        this.error = String(e);
        throw e;
      } finally {
        this.loading = false;
      }
    },

    async fetch() {
      const wsStore = useWorkspaceStore();
      const root = wsStore.activeRoot;
      if (!root) return;

      this.loading = true;
      try {
        // 使用存储的凭证进行获取
        await invoke("git_fetch", {
          repo: "origin",
          dest: root,
        });
        await this.refresh();
      } catch (e: any) {
        this.error = String(e);
        throw e;
      } finally {
        this.loading = false;
      }
    },

    async pull() {
      const wsStore = useWorkspaceStore();
      const root = wsStore.activeRoot;
      if (!root) return;

      this.loading = true;
      try {
        // Fetch first, then reset to origin/branch
        await invoke("git_fetch", { dest: root });
        // Get current branch and reset to its tracking branch
        const branch = this.currentBranch || "main";
        await invoke("git_reset", {
          dest: root,
          reference: `origin/${branch}`,
          hard: true,
        });
        await this.refresh();
      } catch (e: any) {
        this.error = String(e);
        throw e;
      } finally {
        this.loading = false;
      }
    },

    /**
     * E3.5: 检测当前分支的 PR 上下文
     * 根据分支关联的 PR 状态设置 prMode
     */
    async detectPrContext() {
      this.prLoading = true;

      try {
        const projectStore = useProjectStore();
        const branch = this.currentBranch;

        if (!branch || branch === "main" || branch === "master") {
          this.prMode = "none";
          this.linkedPr = null;
          return;
        }

        // 需要 upstream 信息
        const upstreamOwner = projectStore.upstreamOwner;
        const upstreamRepo = projectStore.upstreamRepoName;
        let currentUser = projectStore.currentUser;

        // 如果 currentUser 未加载，尝试初始化
        if (!currentUser) {
          await projectStore.initCurrentUser();
          currentUser = projectStore.currentUser;
        }

        if (!upstreamOwner || !upstreamRepo || !currentUser) {
          this.prMode = "create"; // 无法检测，默认显示创建表单
          return;
        }

        // 检查分支是否已推送到远端
        const wsStore = useWorkspaceStore();
        const root = wsStore.activeRoot;
        if (!root) {
          this.prMode = "create";
          return;
        }

        // 应对同名分支重建坑：通过 localStorage 记录关联 PR，双重验证，锁定 "One-Shot Branch"
        const storageKey = `archived_branches_${upstreamOwner}_${upstreamRepo}`;
        try {
          const archivedDataStr = localStorage.getItem(storageKey);
          if (archivedDataStr) {
            const archivedData = JSON.parse(archivedDataStr);
            if (archivedData[branch]) {
              this.prMode = "archived";
              this.linkedPr = archivedData[branch];
              return;
            }
          }
        } catch (e) {
          console.warn(
            "Failed to parse archived branches from localStorage",
            e,
          );
        }

        // 方法1: 检查 trackingBranch 是否存在
        const hasTrackingBranch = !!this.status?.trackingBranch;

        // 方法2: 调用 git_remote_branches 检查远程分支是否存在
        let hasRemoteBranch = false;
        if (!hasTrackingBranch) {
          try {
            const remoteBranches = await invoke<string[]>(
              "git_remote_branches",
              {
                dest: root,
                remote: "origin",
              },
            );
            hasRemoteBranch = remoteBranches.some(
              (b) => b === `origin/${branch}` || b.endsWith(`/${branch}`),
            );
          } catch (e) {
            console.error("Failed to get remote branches:", e);
          }
        }

        if (!hasTrackingBranch && !hasRemoteBranch) {
          this.prMode = "unpushed";
          this.linkedPr = null;
          return;
        }

        // 查找当前分支关联的所有 PR（格式: username:branch）
        const headBranch = `${currentUser}:${branch}`;
        const result = await findPullRequest(
          upstreamOwner,
          upstreamRepo,
          headBranch,
          "all",
        );

        if (result.merged) {
          // Case 1: 存在已合并的 PR -> 归档模式 (One-Shot 机制生效)
          this.prMode = "archived";
          this.linkedPr = result.merged;

          // 写入缓存，永久锁定该同名分支
          try {
            const archivedDataStr = localStorage.getItem(storageKey);
            const archivedData: Record<string, any> = archivedDataStr
              ? JSON.parse(archivedDataStr)
              : {};
            if (!archivedData[branch]) {
              archivedData[branch] = result.merged;
              localStorage.setItem(storageKey, JSON.stringify(archivedData));
            }
          } catch (e) {
            console.warn(
              "Failed to write archived branches to localStorage",
              e,
            );
          }
        } else if (result.open) {
          // Case 2: 存在 Open PR -> 详情模式
          this.prMode = "detail";
          this.linkedPr = result.open;
          // 加载详情
          await this.refreshPrDetail();
        } else {
          // Case 3: 无 PR -> 创建模式
          this.prMode = "create";
          this.linkedPr = null;
        }
      } catch (e) {
        console.error("Failed to detect PR context:", e);
        this.prMode = "create"; // 出错时默认创建模式
      } finally {
        this.prLoading = false;
      }
    },

    /**
     * E3.5: 刷新 PR 详情（Reviews、Checks、Files）
     */
    async refreshPrDetail() {
      if (!this.linkedPr) return;

      const projectStore = useProjectStore();
      const upstreamOwner = projectStore.upstreamOwner;
      const upstreamRepo = projectStore.upstreamRepoName;

      if (!upstreamOwner || !upstreamRepo) return;

      const pullNumber = this.linkedPr.number;

      try {
        // 并行加载 Reviews、Checks、Files、Timeline、Review Comments
        const [
          reviews,
          checksResult,
          files,
          timeline,
          prDetail,
          reviewComments,
          threadStatusMap,
        ] = await Promise.all([
          listReviews(upstreamOwner, upstreamRepo, pullNumber),
          listCheckRuns(upstreamOwner, upstreamRepo, this.linkedPr.head.sha),
          listPullRequestFiles(upstreamOwner, upstreamRepo, pullNumber),
          listPullRequestTimeline(upstreamOwner, upstreamRepo, pullNumber),
          getPullRequest(upstreamOwner, upstreamRepo, pullNumber),
          listReviewComments(upstreamOwner, upstreamRepo, pullNumber),
          listPullRequestThreadsStatus(upstreamOwner, upstreamRepo, pullNumber),
        ]);

        this.prReviews = reviews;
        this.prChecks = checksResult.check_runs || [];
        this.prFiles = files;

        console.log("DEBUG: Detail - Raw Review Comments:", reviewComments);
        console.log("DEBUG: Detail - Raw Timeline:", timeline);

        this.prTimeline = mergeReviewCommentsIntoTimeline(
          timeline,
          reviewComments,
          threadStatusMap,
        );
        console.log("DEBUG: Detail - Merged Timeline:", this.prTimeline);
        // 更新 linkedPr 以获取最新状态
        this.linkedPr = prDetail;

        // 检查是否已合并（PR 可能在我们查看时被合并）
        if (prDetail.merged) {
          this.prMode = "archived";
        }
      } catch (e) {
        console.error("Failed to refresh PR detail:", e);
      }
    },

    /**
     * 轻量级刷新：只刷新 Timeline 和 PR 描述
     * 用于评论操作后的快速刷新，避免全量请求
     */
    async refreshPrTimeline() {
      if (!this.linkedPr) return;

      const projectStore = useProjectStore();
      const upstreamOwner = projectStore.upstreamOwner;
      const upstreamRepo = projectStore.upstreamRepoName;

      if (!upstreamOwner || !upstreamRepo) return;

      const pullNumber = this.linkedPr.number;

      try {
        // 只刷新 Timeline 和 PR 详情（用于更新 body）
        const [timeline, prDetail, reviewComments, threadStatusMap] =
          await Promise.all([
            listPullRequestTimeline(upstreamOwner, upstreamRepo, pullNumber),
            getPullRequest(upstreamOwner, upstreamRepo, pullNumber),
            listReviewComments(upstreamOwner, upstreamRepo, pullNumber),
            listPullRequestThreadsStatus(
              upstreamOwner,
              upstreamRepo,
              pullNumber,
            ),
          ]);

        console.log("DEBUG: Raw Review Comments:", reviewComments);
        console.log("DEBUG: Raw Timeline:", timeline);

        this.prTimeline = mergeReviewCommentsIntoTimeline(
          timeline,
          reviewComments,
          threadStatusMap,
        );
        console.log("DEBUG: Merged Timeline:", this.prTimeline);
        this.linkedPr = prDetail;

        // 检查是否已合并
        if (prDetail.merged) {
          this.prMode = "archived";
        }
      } catch (e) {
        console.error("Failed to refresh PR timeline:", e);
      }
    },

    /**
     * E3.5: 合并 PR
     */
    async mergePr(
      method: "merge" | "squash" | "rebase" = "squash",
      commitTitle?: string,
      commitMessage?: string,
    ) {
      if (!this.linkedPr) return;

      const projectStore = useProjectStore();
      const upstreamOwner = projectStore.upstreamOwner;
      const upstreamRepo = projectStore.upstreamRepoName;

      if (!upstreamOwner || !upstreamRepo) {
        throw new Error("无法获取仓库信息");
      }

      this.prLoading = true;
      try {
        await mergePullRequest(
          upstreamOwner,
          upstreamRepo,
          this.linkedPr.number,
          method,
          commitTitle,
          commitMessage,
        );
        // 合并成功后切换到归档模式
        this.prMode = "archived";
        await this.refreshPrDetail();
      } finally {
        this.prLoading = false;
      }
    },

    /**
     * E3.5: 创建 PR
     */
    async createPR(
      title: string,
      body: string,
      options?: {
        reviewers?: string[];
        assignees?: string[];
        labels?: string[];
      },
    ) {
      const wsStore = useWorkspaceStore();
      const projectStore = useProjectStore();
      const root = wsStore.activeRoot;
      if (!root) return;

      const upstreamOwner = projectStore.upstreamOwner;
      const upstreamRepo = projectStore.upstreamRepoName;
      let currentUser = projectStore.currentUser;
      const branch = this.currentBranch;

      // 如果 currentUser 未加载，尝试初始化
      if (!currentUser) {
        await projectStore.initCurrentUser();
        currentUser = projectStore.currentUser;
      }

      if (!upstreamOwner || !upstreamRepo || !currentUser || !branch) {
        throw new Error("无法获取仓库或用户信息，请确保已登录 GitHub");
      }

      this.loading = true;
      try {
        // 1. 先 Push
        await this.push();

        // 2. 创建 PR
        const pr = await createPullRequest(upstreamOwner, upstreamRepo, {
          title,
          body,
          head: `${currentUser}:${branch}`,
          base: "main",
        });

        // 3. 应用 metadata (如果有)
        if (options) {
          try {
            const promises = [];
            if (options.reviewers?.length) {
              // 过滤掉 PR 作者（不能自己审查自己的 PR）
              const filteredReviewers = options.reviewers.filter(
                (r) => r !== currentUser,
              );
              if (filteredReviewers.length) {
                promises.push(
                  addReviewers(
                    upstreamOwner,
                    upstreamRepo,
                    pr.number,
                    filteredReviewers,
                  ),
                );
              }
            }
            if (options.assignees?.length) {
              promises.push(
                addAssignees(
                  upstreamOwner,
                  upstreamRepo,
                  pr.number,
                  options.assignees,
                ),
              );
            }
            if (options.labels?.length) {
              promises.push(
                setLabels(
                  upstreamOwner,
                  upstreamRepo,
                  pr.number,
                  options.labels,
                ),
              );
            }
            await Promise.all(promises);
          } catch (metaErr) {
            console.error("创建 PR 成功，但设置元数据失败:", metaErr);
            // 不抛出错误，因为 PR 已经创建成功
          }
        }

        // 4. 更新状态
        this.linkedPr = pr;
        this.prMode = "detail";

        // 重置草稿元数据
        this.draftPrMetadata = {
          reviewers: [],
          assignees: [],
          labels: [],
          title: "",
          body: "",
        };

        await this.refreshPrDetail();

        return pr;
      } catch (e: any) {
        this.error = String(e);
        throw e;
      } finally {
        this.loading = false;
      }
    },

    /**
     * E3.5: 获取仓库元数据 (Collaborators, Labels)
     */
    async fetchRepoMetadata() {
      const projectStore = useProjectStore();
      const upstreamOwner = projectStore.upstreamOwner;
      const upstreamRepo = projectStore.upstreamRepoName;

      if (!upstreamOwner || !upstreamRepo) return;

      this.loadingMetadata = true;
      try {
        const [collaborators, labels] = await Promise.all([
          listCollaborators(upstreamOwner, upstreamRepo),
          listLabels(upstreamOwner, upstreamRepo),
        ]);
        this.collaborators = collaborators;
        this.labels = labels;
      } catch (e) {
        console.warn("Failed to fetch repo metadata:", e);
      } finally {
        this.loadingMetadata = false;
      }
    },

    setDraftPrMetadata(metadata: {
      reviewers?: string[];
      assignees?: string[];
      labels?: string[];
    }) {
      this.draftPrMetadata = {
        ...this.draftPrMetadata,
        ...metadata,
      };
    },

    /**
     * 更新已存在 PR 的元数据 (Reviewers, Assignees, Labels)
     */
    async updatePrMetadata(metadata: {
      reviewers?: string[];
      assignees?: string[];
      labels?: string[];
    }) {
      if (!this.linkedPr) return;

      const projectStore = useProjectStore();
      const upstreamOwner = projectStore.upstreamOwner;
      const upstreamRepo = projectStore.upstreamRepoName;
      const currentUser = projectStore.currentUser;

      if (!upstreamOwner || !upstreamRepo) return;

      try {
        const promises = [];

        if (metadata.reviewers !== undefined) {
          // 过滤掉 PR 作者
          const filteredReviewers = metadata.reviewers.filter(
            (r) => r !== currentUser,
          );
          if (filteredReviewers.length > 0) {
            promises.push(
              addReviewers(
                upstreamOwner,
                upstreamRepo,
                this.linkedPr.number,
                filteredReviewers,
              ),
            );
          }
        }

        if (metadata.assignees !== undefined) {
          promises.push(
            addAssignees(
              upstreamOwner,
              upstreamRepo,
              this.linkedPr.number,
              metadata.assignees,
            ),
          );
        }

        if (metadata.labels !== undefined) {
          promises.push(
            setLabels(
              upstreamOwner,
              upstreamRepo,
              this.linkedPr.number,
              metadata.labels,
            ),
          );
        }

        await Promise.all(promises);
        await this.refreshPrDetail();
      } catch (error) {
        console.error("Failed to update PR metadata:", error);
        throw error;
      }
    },

    /**
     * 发表 PR 评论
     */
    async addPrComment(body: string) {
      if (!this.linkedPr) return;
      const projectStore = useProjectStore();
      const upstreamOwner = projectStore.upstreamOwner;
      const upstreamRepo = projectStore.upstreamRepoName;

      if (!upstreamOwner || !upstreamRepo) return;

      try {
        await createIssueComment(
          upstreamOwner,
          upstreamRepo,
          this.linkedPr.number,
          body,
        );
        await this.refreshPrTimeline();
      } catch (error) {
        console.error("Failed to add comment:", error);
        throw error;
      }
    },

    /**
     * 关闭 PR
     */
    async closePullRequest() {
      if (!this.linkedPr) return;
      const projectStore = useProjectStore();
      const upstreamOwner = projectStore.upstreamOwner;
      const upstreamRepo = projectStore.upstreamRepoName;

      if (!upstreamOwner || !upstreamRepo) return;

      try {
        await updatePullRequest(
          upstreamOwner,
          upstreamRepo,
          this.linkedPr.number,
          { state: "closed" },
        );
        await this.refreshPrDetail();
      } catch (error) {
        console.error("Failed to close PR:", error);
        throw error;
      }
    },

    /**
     * E3.5: 获取分支比较（用于 PR 创建时显示提交差异）
     */
    async fetchBranchComparison() {
      const projectStore = useProjectStore();
      const upstreamOwner = projectStore.upstreamOwner;
      const upstreamRepo = projectStore.upstreamRepoName;
      const currentUser = projectStore.currentUser;
      const branch = this.status?.currentBranch;

      if (!upstreamOwner || !upstreamRepo || !currentUser || !branch) {
        this.branchComparison = null;
        return;
      }

      this.loadingComparison = true;
      try {
        const result = await compareBranches(
          upstreamOwner,
          upstreamRepo,
          "main", // base branch
          `${currentUser}:${branch}`, // head branch
        );
        this.branchComparison = result;
      } catch (e) {
        console.warn("Failed to fetch branch comparison:", e);
        this.branchComparison = null;
      } finally {
        this.loadingComparison = false;
      }
    },

    async generateAiPrDescription(context?: string) {
      if (!this.branchComparison?.commits.length) return;

      const wsStore = useWorkspaceStore();
      const root = wsStore.activeRoot;
      const branch = this.status?.currentBranch ?? "unknown";
      const requestId = createAiRequestId();
      const progressRuntime = getAiProgressRuntimes(this).pr;

      clearAiProgressTimer(progressRuntime);
      cleanupAiProgressListener(progressRuntime);
      progressRuntime.hasVisibleStatus = false;

      this.activeAiPrRequestId = requestId;
      this.aiPrGenerating = true;
      this.aiPrGeneratingStatus = "准备提交记录...";
      progressRuntime.hasVisibleStatus = true;

      try {
        try {
          const unlisten = await listenSharedAiProgress(
            requestId,
            "pr_description",
            (status) => {
              applyAiProgressStatus({
                runtime: progressRuntime,
                status,
                isActiveRequest: () => this.activeAiPrRequestId === requestId,
                getCurrentStatus: () => this.aiPrGeneratingStatus,
                setStatus: (nextStatus) => {
                  this.aiPrGeneratingStatus = nextStatus;
                },
              });
            },
          );

          if (this.activeAiPrRequestId === requestId) {
            progressRuntime.unlisten = unlisten;
          } else {
            unlisten();
          }
        } catch (error) {
          console.warn("Failed to subscribe shared AI progress:", error);
        }

        const commits = this.branchComparison.commits
          .map((commit) => commit?.commit?.message || commit?.message || "")
          .filter((message): message is string => Boolean(message.trim()));

        if (commits.length === 0) return;

        const result = await requestAiPrDescription({
          requestId,
          commits,
          context,
        });
        const { usage, title, body } = result;

        if (this.activeAiPrRequestId === requestId) {
          this.draftPrMetadata.title = title;
          this.draftPrMetadata.body = body;
        }

        if (root) {
          recordTokenUsage(
            root,
            branch,
            usage.promptTokens,
            usage.completionTokens,
            usage.model,
            "pr_description",
          );
        }
      } catch (e) {
        console.error("Failed to generate AI PR description:", e);
        if (this.activeAiPrRequestId === requestId) {
          this.error = "AI 生成失败，请重试";
        }
      } finally {
        if (this.activeAiPrRequestId === requestId) {
          clearAiProgressTimer(progressRuntime);
          cleanupAiProgressListener(progressRuntime);
          progressRuntime.hasVisibleStatus = false;
          this.activeAiPrRequestId = null;
          this.aiPrGenerating = false;
          this.aiPrGeneratingStatus = "";
        }
      }
    },

    async generateAiCommitMessage(
      customRepoPath?: string,
      customDiff?: string,
    ): Promise<StructuredCommitMessage | undefined> {
      const wsStore = useWorkspaceStore();
      const root = customRepoPath || wsStore.activeRoot; // Use custom path if provided
      const branch = this.status?.currentBranch ?? "unknown";
      if (!root && !customDiff) return;

      const requestId = createAiRequestId();
      const progressRuntime = getAiProgressRuntimes(this).commit;

      clearAiProgressTimer(progressRuntime);
      cleanupAiProgressListener(progressRuntime);
      progressRuntime.hasVisibleStatus = false;

      this.activeAiRequestId = requestId;
      this.aiGenerating = true;
      this.aiGeneratingStatus = "解析 Diff 结构...";
      progressRuntime.hasVisibleStatus = true;

      try {
        try {
          const unlisten = await listenSharedAiProgress(
            requestId,
            "commit_message",
            (status) => {
              applyAiProgressStatus({
                runtime: progressRuntime,
                status,
                isActiveRequest: () => this.activeAiRequestId === requestId,
                getCurrentStatus: () => this.aiGeneratingStatus,
                setStatus: (nextStatus) => {
                  this.aiGeneratingStatus = nextStatus;
                },
              });
            },
          );

          if (this.activeAiRequestId === requestId) {
            progressRuntime.unlisten = unlisten;
          } else {
            unlisten();
          }
        } catch (error) {
          console.warn("Failed to subscribe shared AI progress:", error);
        }

        let diff = customDiff;

        if (!diff) {
          // If no custom diff text provided, try to fetch from repo (current or custom path)
          if (!root) throw new Error("No repository path available");

          diff = await invoke<string>("git_diff", {
            dest: root,
            staged: true,
          });
        }

        if (!diff || diff.trim().length === 0) {
          throw new Error("No staged changes to generate commit message for.");
        }

        const result = await requestAiCommitMessage({ requestId, diff });
        const { usage, ...message } = result;

        if (root) {
          recordTokenUsage(
            root,
            branch,
            usage.promptTokens,
            usage.completionTokens,
            usage.model,
            "commit_message",
          );
        }

        return message;
      } catch (e: any) {
        if (this.activeAiRequestId === requestId) {
          this.error = String(e);
        }
        throw e;
      } finally {
        if (this.activeAiRequestId === requestId) {
          clearAiProgressTimer(progressRuntime);
          cleanupAiProgressListener(progressRuntime);
          progressRuntime.hasVisibleStatus = false;
          this.activeAiRequestId = null;
          this.aiGenerating = false;
          this.aiGeneratingStatus = "";
        }
      }
    },

    async loadHistory(rev: string = "HEAD", maxCount: number = 50) {
      const wsStore = useWorkspaceStore();
      const root = wsStore.activeRoot;
      if (!root) return;

      this.loading = true;
      try {
        this.history = await invoke<CommitInfo[]>("git_log", {
          dest: root,
          rev,
          maxCount,
        });
      } catch (e: any) {
        this.error = String(e);
      } finally {
        this.loading = false;
      }
    },

    openPanel(tab: "changes" | "history" | "pr" = "changes") {
      this.activeTab = tab;
      this.isPanelOpen = true; // Use setter logic if needed, but direct assign works on state
      // If we used a setter in component that calls closePanel on false, here we just set true.

      this.refresh();
      if (tab === "pr") {
        this.detectPrContext();
      } else if (tab === "history") {
        this.loadHistory();
      }
    },

    closePanel() {
      this.isPanelOpen = false;
    },

    async updatePrComment(commentId: number, body: string) {
      const projectStore = useProjectStore();
      const owner = projectStore.upstreamOwner;
      const repo = projectStore.upstreamRepoName;
      if (!owner || !repo) throw new Error("GitHub repository not configured");

      this.loading = true;
      try {
        await updateIssueComment(owner, repo, commentId, body);
        await this.refreshPrTimeline(); // 轻量级刷新
      } catch (e: any) {
        throw e;
      } finally {
        this.loading = false;
      }
    },

    async deletePrComment(commentId: number) {
      const projectStore = useProjectStore();
      const owner = projectStore.upstreamOwner;
      const repo = projectStore.upstreamRepoName;
      if (!owner || !repo) throw new Error("GitHub repository not configured");

      this.loading = true;
      try {
        await deleteIssueComment(owner, repo, commentId);
        await this.refreshPrTimeline(); // 轻量级刷新
      } catch (e: any) {
        throw e;
      } finally {
        this.loading = false;
      }
    },

    async updateReviewCommentAction(commentId: number, body: string) {
      const projectStore = useProjectStore();
      const owner = projectStore.upstreamOwner;
      const repo = projectStore.upstreamRepoName;
      if (!owner || !repo) throw new Error("GitHub repository not configured");

      this.loading = true;
      try {
        await updateReviewComment(owner, repo, commentId, body);
        await this.refreshPrTimeline(); // 轻量级刷新
      } catch (e: any) {
        throw e;
      } finally {
        this.loading = false;
      }
    },

    async deleteReviewCommentAction(commentId: number) {
      const projectStore = useProjectStore();
      const owner = projectStore.upstreamOwner;
      const repo = projectStore.upstreamRepoName;
      if (!owner || !repo) throw new Error("GitHub repository not configured");

      this.loading = true;
      try {
        await deleteReviewComment(owner, repo, commentId);
        await this.refreshPrTimeline(); // 轻量级刷新
      } catch (e: any) {
        throw e;
      } finally {
        this.loading = false;
      }
    },

    async createPrReviewCommentAction(
      path: string,
      body: string,
      line?: number,
      startLine?: number,
      side: "LEFT" | "RIGHT" = "RIGHT",
      startSide?: "LEFT" | "RIGHT",
    ) {
      const projectStore = useProjectStore();
      const owner = projectStore.upstreamOwner;
      const repo = projectStore.upstreamRepoName;
      if (!owner || !repo || !this.linkedPr?.number)
        throw new Error("GitHub repository or PR not found");

      if (!this.linkedPr.head?.sha) {
        throw new Error("Cannot determine PR head commit SHA");
      }

      this.loading = true;
      try {
        await createReviewComment(
          owner,
          repo,
          this.linkedPr.number,
          body,
          path,
          this.linkedPr.head.sha,
          line,
          startLine,
          side,
          startSide,
        );
        await this.refreshPrTimeline(); // 轻量级刷新
      } catch (e: any) {
        throw e;
      } finally {
        this.loading = false;
      }
    },

    async replyReviewCommentAction(inReplyTo: number, body: string) {
      const projectStore = useProjectStore();
      const owner = projectStore.upstreamOwner;
      const repo = projectStore.upstreamRepoName;
      if (!owner || !repo || !this.linkedPr?.number)
        throw new Error("GitHub repository or PR not found");

      this.loading = true;
      try {
        await createReviewCommentReply(
          owner,
          repo,
          this.linkedPr.number,
          body,
          inReplyTo,
        );
        await this.refreshPrTimeline(); // 轻量级刷新
      } catch (e: any) {
        throw e;
      } finally {
        this.loading = false;
      }
    },

    async updatePrDescription(body: string) {
      const projectStore = useProjectStore();
      const owner = projectStore.upstreamOwner;
      const repo = projectStore.upstreamRepoName;
      if (!owner || !repo || !this.linkedPr?.number)
        throw new Error("GitHub repository or PR not found");

      this.loading = true;
      try {
        await updatePullRequest(owner, repo, this.linkedPr.number, { body });
        await this.refreshPrTimeline(); // 轻量级刷新
      } catch (e: any) {
        throw e;
      } finally {
        this.loading = false;
      }
    },
  },
});
