import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";

const mockWorkspaceStore = {
  activeRoot: "C:/repo",
};

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

vi.mock("@/api/ai", () => ({
  getSharedAiStatus: vi.fn(),
  generateAiCommitMessage: vi.fn(),
  generateAiPrDescription: vi.fn(),
}));

vi.mock("@/utils/token-tracker", () => ({
  recordTokenUsage: vi.fn(),
}));

vi.mock("@/stores/workspace", () => ({
  useWorkspaceStore: vi.fn(() => mockWorkspaceStore),
}));

vi.mock("@/stores/project", () => ({
  useProjectStore: vi.fn(() => ({
    upstreamOwner: null,
    upstreamRepoName: null,
    currentUser: null,
  })),
}));

vi.mock("@/utils/github-api", () => ({
  listCollaborators: vi.fn(),
  listLabels: vi.fn(),
  addReviewers: vi.fn(),
  addAssignees: vi.fn(),
  setLabels: vi.fn(),
  createPullRequest: vi.fn(),
  listPullRequests: vi.fn(),
  checkIfForked: vi.fn(),
  findPullRequest: vi.fn(),
  listReviews: vi.fn(),
  listCheckRuns: vi.fn(),
  mergePullRequest: vi.fn(),
  listPullRequestFiles: vi.fn(),
  getPullRequest: vi.fn(),
  compareBranches: vi.fn(),
  listPullRequestTimeline: vi.fn(),
  createIssueComment: vi.fn(),
  updatePullRequest: vi.fn(),
  updateIssueComment: vi.fn(),
  deleteIssueComment: vi.fn(),
  listReviewComments: vi.fn(),
  listPullRequestThreadsStatus: vi.fn(),
  updateReviewComment: vi.fn(),
  deleteReviewComment: vi.fn(),
  createReviewComment: vi.fn(),
  createReviewCommentReply: vi.fn(),
}));

import { invoke } from "@tauri-apps/api/core";
import {
  generateAiCommitMessage as requestAiCommitMessage,
  generateAiPrDescription as requestAiPrDescription,
  getSharedAiStatus,
} from "@/api/ai";
import { useGitStore } from "@/stores/git";
import { recordTokenUsage } from "@/utils/token-tracker";

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });

  return { promise, resolve };
}

const repoStatus = {
  currentBranch: "feature/shared-ai",
  isDetached: false,
  isClean: false,
  staged: 1,
  unstaged: 2,
  untracked: 0,
  ahead: 3,
  behind: 1,
  branches: [],
  files: [],
};

describe("stores/git AI integration", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    mockWorkspaceStore.activeRoot = "C:/repo";
  });

  it("refresh 会同步 shared AI 状态并保留 repo status", async () => {
    (invoke as any).mockResolvedValueOnce(repoStatus);
    (getSharedAiStatus as any).mockResolvedValueOnce({
      available: true,
      reason: null,
    });

    const store = useGitStore();
    await store.refresh();

    expect(invoke).toHaveBeenCalledWith("git_repo_status", { dest: "C:/repo" });
    expect(getSharedAiStatus).toHaveBeenCalledWith();
    expect(store.status).toEqual(repoStatus);
    expect(store.syncStatus).toEqual({ ahead: 3, behind: 1 });
    expect((store as any).sharedAiAvailable).toBe(true);
    expect((store as any).sharedAiReason).toBeNull();
  });

  it("refresh 会保留 shared AI 不可用原因", async () => {
    (invoke as any).mockResolvedValueOnce(repoStatus);
    (getSharedAiStatus as any).mockResolvedValueOnce({
      available: false,
      reason: "disabled_no_embedded_seed",
    });

    const store = useGitStore();
    await store.refresh();

    expect(store.status).toEqual(repoStatus);
    expect((store as any).sharedAiAvailable).toBe(false);
    expect((store as any).sharedAiReason).toBe("disabled_no_embedded_seed");
  });

  it("refresh 在 shared AI 状态获取失败时仍更新 repo status", async () => {
    (invoke as any).mockResolvedValueOnce(repoStatus);
    (getSharedAiStatus as any).mockRejectedValueOnce(new Error("ai down"));

    const store = useGitStore();
    await store.refresh();

    expect(store.status).toEqual(repoStatus);
    expect(store.syncStatus).toEqual({ ahead: 3, behind: 1 });
    expect((store as any).sharedAiAvailable).toBeNull();
    expect((store as any).sharedAiReason).toBeNull();
  });

  it("generateAiCommitMessage 成功后记账 commit_message usage", async () => {
    const diff = "diff --git a/src/stores/git.ts b/src/stores/git.ts";
    const result = {
      type: "feat",
      scope: "git",
      subject: "切换共享 AI 调用",
      details: ["改为使用 Tauri 命令"],
      usage: {
        promptTokens: 128,
        completionTokens: 42,
        model: "deepseek-v3.2",
      },
    };
    (invoke as any).mockResolvedValueOnce(diff);
    (requestAiCommitMessage as any).mockResolvedValueOnce(result);

    const store = useGitStore();
    store.status = repoStatus as any;

    await expect(store.generateAiCommitMessage()).resolves.toEqual({
      type: "feat",
      scope: "git",
      subject: "切换共享 AI 调用",
      details: ["改为使用 Tauri 命令"],
    });

    expect(invoke).toHaveBeenCalledWith("git_diff", {
      dest: "C:/repo",
      staged: true,
    });
    expect(requestAiCommitMessage).toHaveBeenCalledWith({ diff });
    expect(recordTokenUsage).toHaveBeenCalledWith(
      "C:/repo",
      "feature/shared-ai",
      128,
      42,
      "deepseek-v3.2",
      "commit_message",
    );
  });

  it("generateAiCommitMessage 按请求前分支快照记账", async () => {
    const diff = "diff --git a/src/stores/git.ts b/src/stores/git.ts";
    const deferred = createDeferred<{
      type: string;
      scope: string;
      subject: string;
      details: string[];
      usage: {
        promptTokens: number;
        completionTokens: number;
        model: string;
      };
    }>();

    (invoke as any).mockResolvedValueOnce(diff);
    (requestAiCommitMessage as any).mockReturnValueOnce(deferred.promise);

    const store = useGitStore();
    store.status = repoStatus as any;

    const pending = store.generateAiCommitMessage();
    store.status = { ...repoStatus, currentBranch: "feature/changed-later" } as any;
    deferred.resolve({
      type: "feat",
      scope: "git",
      subject: "切换共享 AI 调用",
      details: ["改为使用 Tauri 命令"],
      usage: {
        promptTokens: 128,
        completionTokens: 42,
        model: "deepseek-v3.2",
      },
    });

    await pending;

    expect(recordTokenUsage).toHaveBeenCalledWith(
      "C:/repo",
      "feature/shared-ai",
      128,
      42,
      "deepseek-v3.2",
      "commit_message",
    );
  });

  it("generateAiPrDescription 成功后记账 pr_description 并更新草稿", async () => {
    const result = {
      title: "切换 Git AI 到共享通道",
      body: "## Summary\n- 改为调用后端 AI 命令",
      usage: {
        promptTokens: 256,
        completionTokens: 64,
        model: "deepseek-v3.2",
      },
    };
    (requestAiPrDescription as any).mockResolvedValueOnce(result);

    const store = useGitStore();
    store.status = repoStatus as any;
    store.branchComparison = {
      ahead_by: 2,
      behind_by: 0,
      commits: [
        { commit: { message: "feat: add shared ai api" } },
        { commit: { message: "test: cover git ai store" } },
      ],
      files: [],
    };

    await store.generateAiPrDescription("补充共享通道切换背景");

    expect(requestAiPrDescription).toHaveBeenCalledWith({
      commits: ["feat: add shared ai api", "test: cover git ai store"],
      context: "补充共享通道切换背景",
    });
    expect(recordTokenUsage).toHaveBeenCalledWith(
      "C:/repo",
      "feature/shared-ai",
      256,
      64,
      "deepseek-v3.2",
      "pr_description",
    );
    expect(store.draftPrMetadata.title).toBe("切换 Git AI 到共享通道");
    expect(store.draftPrMetadata.body).toBe(
      "## Summary\n- 改为调用后端 AI 命令",
    );
  });

  it("generateAiPrDescription 按请求前分支快照记账", async () => {
    const deferred = createDeferred<{
      title: string;
      body: string;
      usage: {
        promptTokens: number;
        completionTokens: number;
        model: string;
      };
    }>();

    (requestAiPrDescription as any).mockReturnValueOnce(deferred.promise);

    const store = useGitStore();
    store.status = repoStatus as any;
    store.branchComparison = {
      ahead_by: 2,
      behind_by: 0,
      commits: [
        { commit: { message: "feat: add shared ai api" } },
        { commit: { message: "test: cover git ai store" } },
      ],
      files: [],
    };

    const pending = store.generateAiPrDescription("补充共享通道切换背景");
    store.status = { ...repoStatus, currentBranch: "feature/changed-later" } as any;
    deferred.resolve({
      title: "切换 Git AI 到共享通道",
      body: "## Summary\n- 改为调用后端 AI 命令",
      usage: {
        promptTokens: 256,
        completionTokens: 64,
        model: "deepseek-v3.2",
      },
    });

    await pending;

    expect(recordTokenUsage).toHaveBeenCalledWith(
      "C:/repo",
      "feature/shared-ai",
      256,
      64,
      "deepseek-v3.2",
      "pr_description",
    );
  });
});
