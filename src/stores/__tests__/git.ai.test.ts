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
  listenSharedAiProgress: vi.fn(),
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
  listenSharedAiProgress,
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

function setupProgressListeners() {
  const handlers = new Map<string, (status: string) => void>();
  const unlistens = new Map<string, ReturnType<typeof vi.fn>>();

  (listenSharedAiProgress as any).mockImplementation(
    async (
      requestId: string,
      _kind: string,
      onStatus: (status: string) => void,
    ) => {
      handlers.set(requestId, onStatus);
      const unlisten = vi.fn(() => {
        handlers.delete(requestId);
      });
      unlistens.set(requestId, unlisten);
      return unlisten;
    },
  );

  return { handlers, unlistens };
}

describe("stores/git AI integration", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    vi.useRealTimers();
    mockWorkspaceStore.activeRoot = "C:/repo";
    (listenSharedAiProgress as any).mockResolvedValue(vi.fn());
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
    expect(requestAiCommitMessage).toHaveBeenCalledWith({
      requestId: expect.any(String),
      diff,
    });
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
      requestId: expect.any(String),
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

  it("commit 链路会接收旧状态文本并应用去抖", async () => {
    vi.useFakeTimers();

    const { handlers } = setupProgressListeners();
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

    (requestAiCommitMessage as any).mockReturnValueOnce(deferred.promise);

    const store = useGitStore();
    store.status = repoStatus as any;

    const pending = store.generateAiCommitMessage(undefined, "diff --git a/a.ts b/a.ts");
    const [requestId, kind] = (listenSharedAiProgress as any).mock.calls[0];
    const onStatus = handlers.get(requestId)!;

    expect(kind).toBe("commit_message");
    expect(store.aiGeneratingStatus).toBe("解析 Diff 结构...");

    onStatus("解析 Diff 结构...");
    expect(store.aiGeneratingStatus).toBe("解析 Diff 结构...");

    onStatus("计算 Token 数量...");
    expect(store.aiGeneratingStatus).toBe("解析 Diff 结构...");

    await vi.advanceTimersByTimeAsync(299);
    expect(store.aiGeneratingStatus).toBe("解析 Diff 结构...");

    await vi.advanceTimersByTimeAsync(1);
    expect(store.aiGeneratingStatus).toBe("计算 Token 数量...");

    deferred.resolve({
      type: "feat",
      scope: "git",
      subject: "恢复 AI 进度订阅",
      details: ["恢复旧状态文案"],
      usage: {
        promptTokens: 100,
        completionTokens: 20,
        model: "deepseek-v3.2",
      },
    });

    await pending;

    expect(store.aiGenerating).toBe(false);
    expect(store.aiGeneratingStatus).toBe("");
  });

  it("pr 链路会接收 token 直通状态", async () => {
    const { handlers } = setupProgressListeners();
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
    const [requestId, kind] = (listenSharedAiProgress as any).mock.calls[0];
    const onStatus = handlers.get(requestId)!;

    expect(kind).toBe("pr_description");
    expect(store.aiPrGeneratingStatus).toBe("准备提交记录...");

    onStatus("思考中: 12 tokens");
    expect(store.aiPrGeneratingStatus).toBe("思考中: 12 tokens");

    onStatus("输出中: 24 tokens");
    expect(store.aiPrGeneratingStatus).toBe("输出中: 24 tokens");

    deferred.resolve({
      title: "切换 Git AI 到共享通道",
      body: "## Summary\n- 恢复旧状态文案",
      usage: {
        promptTokens: 256,
        completionTokens: 64,
        model: "deepseek-v3.2",
      },
    });

    await pending;

    expect(store.aiPrGenerating).toBe(false);
    expect(store.aiPrGeneratingStatus).toBe("");
  });

  it("同链路新请求会让旧 requestId 失效", async () => {
    const { handlers, unlistens } = setupProgressListeners();
    const firstDeferred = createDeferred<{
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
    const secondDeferred = createDeferred<{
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

    (requestAiCommitMessage as any)
      .mockReturnValueOnce(firstDeferred.promise)
      .mockReturnValueOnce(secondDeferred.promise);

    const store = useGitStore();
    store.status = repoStatus as any;

    const firstPending = store.generateAiCommitMessage(undefined, "diff --git a/1.ts b/1.ts");
    const [firstRequestId] = (listenSharedAiProgress as any).mock.calls[0];
    const firstOnStatus = handlers.get(firstRequestId)!;

    const secondPending = store.generateAiCommitMessage(undefined, "diff --git a/2.ts b/2.ts");
    const [secondRequestId] = (listenSharedAiProgress as any).mock.calls[1];
    const secondOnStatus = handlers.get(secondRequestId)!;

    await Promise.resolve();

    expect(unlistens.get(firstRequestId)).toHaveBeenCalledTimes(1);

    firstOnStatus("输出中: 99 tokens");
    expect(store.aiGeneratingStatus).toBe("解析 Diff 结构...");

    secondOnStatus("思考中: 9 tokens");
    expect(store.aiGeneratingStatus).toBe("思考中: 9 tokens");

    firstDeferred.resolve({
      type: "feat",
      scope: "git",
      subject: "旧请求完成",
      details: [],
      usage: {
        promptTokens: 10,
        completionTokens: 2,
        model: "deepseek-v3.2",
      },
    });

    await firstPending;

    expect(store.aiGenerating).toBe(true);
    expect(store.aiGeneratingStatus).toBe("思考中: 9 tokens");

    secondDeferred.resolve({
      type: "feat",
      scope: "git",
      subject: "新请求完成",
      details: [],
      usage: {
        promptTokens: 12,
        completionTokens: 3,
        model: "deepseek-v3.2",
      },
    });

    await secondPending;

    expect(store.aiGenerating).toBe(false);
    expect(store.aiGeneratingStatus).toBe("");
  });

  it("不会再显示收集 Diff 或生成 PR 描述这类新文本", async () => {
    const deferredCommit = createDeferred<{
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
    const deferredPr = createDeferred<{
      title: string;
      body: string;
      usage: {
        promptTokens: number;
        completionTokens: number;
        model: string;
      };
    }>();

    (requestAiCommitMessage as any).mockReturnValueOnce(deferredCommit.promise);
    (requestAiPrDescription as any).mockReturnValueOnce(deferredPr.promise);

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

    const commitPending = store.generateAiCommitMessage(undefined, "diff --git a/a.ts b/a.ts");
    expect(store.aiGeneratingStatus).toBe("解析 Diff 结构...");
    expect(store.aiGeneratingStatus).not.toBe("收集 Diff...");

    const prPending = store.generateAiPrDescription("补充共享通道切换背景");
    expect(store.aiPrGeneratingStatus).toBe("准备提交记录...");
    expect(store.aiPrGeneratingStatus).not.toBe("生成 PR 描述...");

    deferredCommit.resolve({
      type: "feat",
      scope: "git",
      subject: "恢复 AI 进度订阅",
      details: [],
      usage: {
        promptTokens: 100,
        completionTokens: 20,
        model: "deepseek-v3.2",
      },
    });
    deferredPr.resolve({
      title: "切换 Git AI 到共享通道",
      body: "## Summary\n- 恢复旧状态文案",
      usage: {
        promptTokens: 256,
        completionTokens: 64,
        model: "deepseek-v3.2",
      },
    });

    await Promise.all([commitPending, prPending]);
  });

  it("commit 链路在进度订阅失败时仍会继续请求并返回结果", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const result = {
      type: "feat",
      scope: "git",
      subject: "继续走主请求",
      details: ["订阅失败不阻断结果"],
      usage: {
        promptTokens: 88,
        completionTokens: 12,
        model: "deepseek-v3.2",
      },
    };

    (listenSharedAiProgress as any).mockRejectedValueOnce(new Error("listen failed"));
    (requestAiCommitMessage as any).mockResolvedValueOnce(result);

    const store = useGitStore();
    store.status = repoStatus as any;

    await expect(
      store.generateAiCommitMessage(undefined, "diff --git a/a.ts b/a.ts"),
    ).resolves.toEqual({
      type: "feat",
      scope: "git",
      subject: "继续走主请求",
      details: ["订阅失败不阻断结果"],
    });

    expect(requestAiCommitMessage).toHaveBeenCalledWith({
      requestId: expect.any(String),
      diff: "diff --git a/a.ts b/a.ts",
    });
    expect(warnSpy).toHaveBeenCalledWith(
      "Failed to subscribe shared AI progress:",
      expect.any(Error),
    );

    warnSpy.mockRestore();
  });

  it("pr 链路在进度订阅失败时仍会继续请求并更新草稿", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const result = {
      title: "切换 Git AI 到共享通道",
      body: "## Summary\n- 订阅失败不阻断主流程",
      usage: {
        promptTokens: 188,
        completionTokens: 44,
        model: "deepseek-v3.2",
      },
    };

    (listenSharedAiProgress as any).mockRejectedValueOnce(new Error("listen failed"));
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
      requestId: expect.any(String),
      commits: ["feat: add shared ai api", "test: cover git ai store"],
      context: "补充共享通道切换背景",
    });
    expect(store.draftPrMetadata.title).toBe("切换 Git AI 到共享通道");
    expect(store.draftPrMetadata.body).toBe("## Summary\n- 订阅失败不阻断主流程");
    expect(warnSpy).toHaveBeenCalledWith(
      "Failed to subscribe shared AI progress:",
      expect.any(Error),
    );

    warnSpy.mockRestore();
  });
});
