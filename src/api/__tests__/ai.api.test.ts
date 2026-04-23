import { beforeEach, describe, expect, expectTypeOf, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(),
}));

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  generateAiCommitMessage,
  generateAiPrDescription,
  getSharedAiStatus,
  listenSharedAiProgress,
} from "@/api/ai";

describe("api/ai", () => {
  beforeEach(() => {
    (invoke as any).mockReset();
    (listen as any).mockReset();
  });

  it("getSharedAiStatus 调用 get_shared_ai_status 命令", async () => {
    const result = { available: true, reason: null };
    (invoke as any).mockResolvedValueOnce(result);

    await expect(getSharedAiStatus()).resolves.toEqual(result);
    expect(invoke).toHaveBeenCalledWith("get_shared_ai_status", undefined);
  });

  it("generateAiCommitMessage 调用 generate_commit_message 命令", async () => {
    const requestId = "req-commit-1";
    const diff = "diff --git a/src/api.ts b/src/api.ts";
    const result = {
      type: "feat",
      scope: "git",
      subject: "切换共享 AI 调用",
      details: ["通过 Tauri 后端统一生成提交信息"],
      usage: {
        promptTokens: 120,
        completionTokens: 36,
        model: "deepseek-v3.2",
      },
    };
    (invoke as any).mockResolvedValueOnce(result);

    await expect(generateAiCommitMessage({ requestId, diff })).resolves.toEqual(result);
    expect(invoke).toHaveBeenCalledWith("generate_commit_message", {
      input: { requestId, diff },
    });
  });

  it("generateAiCommitMessage 类型签名要求 requestId", () => {
    type CommitInput = Parameters<typeof generateAiCommitMessage>[0];
    expectTypeOf<CommitInput>().toEqualTypeOf<{
      requestId: string;
      diff: string;
    }>();
  });

  it("generateAiPrDescription 调用 generate_pr_description 命令", async () => {
    const requestId = "req-pr-1";
    const commits = ["feat: add api", "test: add store coverage"];
    const context = "补充 Task 4 变更说明";
    const result = {
      title: "切换 Git AI 到共享通道",
      body: "## Summary\n- 调整前端 AI 调用路径",
      usage: {
        promptTokens: 240,
        completionTokens: 80,
        model: "deepseek-v3.2",
      },
    };
    (invoke as any).mockResolvedValueOnce(result);

    await expect(
      generateAiPrDescription({ requestId, commits, context }),
    ).resolves.toEqual(result);
    expect(invoke).toHaveBeenCalledWith("generate_pr_description", {
      input: { requestId, commits, context },
    });
  });

  it("generateAiPrDescription 类型签名要求 requestId", () => {
    type PrInput = Parameters<typeof generateAiPrDescription>[0];
    expectTypeOf<PrInput>().toEqualTypeOf<{
      requestId: string;
      commits: string[];
      context?: string;
    }>();
  });

  it("listenSharedAiProgress 只转发匹配 requestId 的事件并返回独立 unlisten", async () => {
    const handlers: Array<(event: { payload: any }) => void> = [];
    const firstUnlisten = vi.fn();
    const secondUnlisten = vi.fn();
    const onCommitStatus = vi.fn();
    const onPrStatus = vi.fn();

    (listen as any)
      .mockImplementationOnce(async (_event: string, handler: (event: { payload: any }) => void) => {
        handlers.push(handler);
        return firstUnlisten;
      })
      .mockImplementationOnce(async (_event: string, handler: (event: { payload: any }) => void) => {
        handlers.push(handler);
        return secondUnlisten;
      });

    const unlistenCommit = await listenSharedAiProgress(
      "req-commit-1",
      "commit_message",
      onCommitStatus,
    );
    const unlistenPr = await listenSharedAiProgress(
      "req-pr-1",
      "pr_description",
      onPrStatus,
    );

    expect(listen).toHaveBeenNthCalledWith(1, "ai://progress", expect.any(Function));
    expect(listen).toHaveBeenNthCalledWith(2, "ai://progress", expect.any(Function));
    expect(unlistenCommit).not.toBe(unlistenPr);

    handlers[0]({
      payload: {
        requestId: "req-pr-1",
        kind: "commit_message",
        status: "解析 Diff 结构...",
      },
    });
    handlers[0]({
      payload: {
        requestId: "req-commit-1",
        kind: "pr_description",
        status: "生成中...",
      },
    });
    handlers[0]({
      payload: {
        requestId: "req-commit-1",
        kind: "commit_message",
        status: "解析 Diff 结构...",
      },
    });
    handlers[1]({
      payload: {
        requestId: "req-pr-1",
        kind: "pr_description",
        status: "输出中: 12 tokens",
      },
    });

    expect(onCommitStatus).toHaveBeenCalledTimes(1);
    expect(onCommitStatus).toHaveBeenCalledWith("解析 Diff 结构...");
    expect(onPrStatus).toHaveBeenCalledTimes(1);
    expect(onPrStatus).toHaveBeenCalledWith("输出中: 12 tokens");

    await unlistenCommit();
    await unlistenPr();

    expect(firstUnlisten).toHaveBeenCalledTimes(1);
    expect(secondUnlisten).toHaveBeenCalledTimes(1);
  });
});
