import { defineStore } from "pinia";
import { invoke } from "@tauri-apps/api/core";
import {
  generateCommitMessage,
  type StructuredCommitMessage,
} from "../utils/ai";

import { useWorkspaceStore } from "./workspace";
import {
  createPullRequest,
  listPullRequests,
  checkIfForked,
} from "../utils/github-api";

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
  state: "open" | "closed" | "merged";
  html_url: string;
}

export interface CommitInfo {
  hash: string;
  shortHash: string;
  message: string;
  author: string;
  email: string;
  date: string;
  parents: string[];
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
    aiGeneratingStatus: "" as string, // 详细的生成状态，如"收集 Diff"、"计算 Token"等
    // E3.2: PR & Sync State
    prStatus: null as PrInfo | null,
    syncStatus: { ahead: 0, behind: 0 },
    activeTab: "changes" as "changes" | "history" | "pr",

    // E3.2: Detailed History
    selectedCommit: null as CommitInfo | null,
    commitFiles: [] as GitFileStatus[],
    loadingCommitFiles: false,
    loadingCommitDiff: false,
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
        ["staged", "staged_modified"].includes(f.status)
      ) || [],
    unstagedFiles: (state) =>
      state.status?.files.filter((f) =>
        ["modified", "staged_modified", "conflicted", "untracked"].includes(
          f.status
        )
      ) || [],
  },

  actions: {
    async refresh() {
      const wsStore = useWorkspaceStore();
      const root = wsStore.activeRoot;
      if (!root) return;

      this.loading = true;
      try {
        // Parallel refresh: Status + PR Check (if panel open)
        const [status] = await Promise.all([
          invoke<RepoStatus>("git_repo_status", { dest: root }),
          // We could fetch PRs here, but let's do it on tab switch or specific action to save API calls
        ]);
        this.status = status;
        this.syncStatus = {
          ahead: status.ahead,
          behind: status.behind,
        };
      } catch (e: any) {
        this.error = String(e);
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
      revision: string = "HEAD"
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
        await invoke("git_push", { dest: root });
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
        await invoke("git_fetch", { dest: root });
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

    async checkPrStatus() {
      const wsStore = useWorkspaceStore();
      // Need repo info. For simplicity, assume user/repo from git config or workspace metadata
      // Since we don't have easy access to remote url parsing in frontend, we might rely on naming convention
      // Or we call `checkIfForked` with known owner/repo.
      // Limitation: We need to know the UPSTREAM repo to check against.
      // For now, let's try to list PRs on the origin first.

      // TODO: Proper repo detection needed.
      // Current workaround: We assume the user is working on their fork of 'jiwangyihao/fireworks-collaboration' or similar.
      // Ideally, backend should return remote URL.
    },

    async createPR(title: string, body: string) {
      const wsStore = useWorkspaceStore();
      const root = wsStore.activeRoot;
      if (!root) return;

      this.loading = true;
      try {
        // 1. Push first
        await this.push();

        // 2. Detect Repo Info (Mocking for now/Hardcoded fallback or better: fetch from backend)
        // We really need `git remote get-url origin`.
        // Let's implement `extract_git_host` equivalent or just parse from `git remote -v` via backend if available
        // But wait, `git_repo_status` doesn't return remote url.

        // TEMPORARY: Hardcode for E3.2 Dev, or add backend command to get remote url.
        // Assuming we are in the correct repo context.
        // We will implement a `getRemoteUrl` in backend later.
        // For now, let's Assume upstream is `jiwangyihao/fireworks-collaboration`.

        // This part requires `createPullRequest` which takes owner/repo.
        // We'll leave the actual API call stubbed or requires explicit user input if we can't auto-detect.
      } catch (e: any) {
        this.error = String(e);
        throw e;
      } finally {
        this.loading = false;
      }
    },

    async generateAiCommitMessage(
      customRepoPath?: string,
      customDiff?: string
    ): Promise<StructuredCommitMessage | undefined> {
      const wsStore = useWorkspaceStore();
      const root = customRepoPath || wsStore.activeRoot; // Use custom path if provided
      if (!root && !customDiff) return;

      this.aiGenerating = true;
      this.aiGeneratingStatus = "收集 Diff...";

      // Trailing debounce: always show the latest status, but throttle updates
      // Exception: streaming token counts bypass debounce for real-time updates
      let pendingStatus: string | null = null;
      let debounceTimer: ReturnType<typeof setTimeout> | null = null;
      const DEBOUNCE_MS = 300;

      const updateStatus = (status: string) => {
        pendingStatus = status; // Always record the latest status

        // Streaming mode: bypass debounce for real-time token count updates
        const isStreamingUpdate =
          status.includes("输出中:") ||
          status.includes("思考中:") ||
          status.includes("思考:") ||
          status.includes("tokens");

        if (isStreamingUpdate) {
          // Immediately update for streaming, clear any pending timer
          if (debounceTimer) {
            clearTimeout(debounceTimer);
            debounceTimer = null;
          }
          this.aiGeneratingStatus = status;
          return;
        }

        if (!debounceTimer) {
          // No timer running, update immediately and start timer
          this.aiGeneratingStatus = status;
          debounceTimer = setTimeout(() => {
            // Timer expired, update to latest pending status if different
            if (pendingStatus && pendingStatus !== this.aiGeneratingStatus) {
              this.aiGeneratingStatus = pendingStatus;
            }
            debounceTimer = null;
          }, DEBOUNCE_MS);
        }
        // If timer is running, pendingStatus is recorded and will be applied when timer expires
      };

      try {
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

        updateStatus("解析 Diff 结构...");

        // Pass worktree path, branch, and onProgress callback for token tracking
        return await generateCommitMessage(
          diff,
          root || "custom-diff-session",
          this.currentBranch || "unknown",
          updateStatus
        );
      } catch (e: any) {
        this.error = String(e);
        throw e;
      } finally {
        this.aiGenerating = false;
        this.aiGeneratingStatus = "";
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
        this.checkPrStatus();
      } else if (tab === "history") {
        this.loadHistory();
      }
    },

    closePanel() {
      this.isPanelOpen = false;
    },
  },
});
