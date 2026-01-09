import { defineStore } from "pinia";
import { invoke } from "@tauri-apps/api/core";
import { generateCommitMessage } from "../utils/ai";
import { useWorkspaceStore } from "./workspace";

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

export const useGitStore = defineStore("git", {
  state: () => ({
    status: null as RepoStatus | null,
    files: [] as GitFileStatus[], // Placeholder if needed, but we rely on status.files
    diffContent: "",
    isPanelOpen: false,
    loading: false,
    error: null as string | null,
    aiGenerating: false,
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
        this.status = await invoke<RepoStatus>("git_repo_status", {
          dest: root,
        });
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
        // Parallel fetch for diff and original content (if needed for merge view)
        // For now just get diff, but we can also expose getFileContent
        this.diffContent = await invoke("git_diff", {
          dest: root,
          path,
          staged,
        });
      } catch (e: any) {
        this.error = String(e);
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
        return ""; // Return empty if new file or error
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

    async generateAiCommitMessage() {
      const wsStore = useWorkspaceStore();
      const root = wsStore.activeRoot;
      if (!root) return;

      this.aiGenerating = true;
      try {
        // Get Staged Diff
        const diff = await invoke<string>("git_diff", {
          dest: root,
          staged: true,
        });
        if (!diff || diff.trim().length === 0) {
          throw new Error("No staged changes to generate commit message for.");
        }

        // Get Env Config
        const endpoint = import.meta.env.VITE_AI_ENDPOINT;
        const model = import.meta.env.VITE_AI_MODEL;
        const apiKey = import.meta.env.VITE_AI_API_KEY;

        if (!endpoint || !model || !apiKey) {
          throw new Error(
            "AI Configuration missing in environment variables (VITE_AI_ENDPOINT, VITE_AI_MODEL, VITE_AI_API_KEY)"
          );
        }

        return await generateCommitMessage(diff, { endpoint, model, apiKey });
      } catch (e: any) {
        this.error = String(e);
        throw e;
      } finally {
        this.aiGenerating = false;
      }
    },

    openPanel() {
      this.isPanelOpen = true;
      this.refresh();
    },

    closePanel() {
      this.isPanelOpen = false;
    },
  },
});
