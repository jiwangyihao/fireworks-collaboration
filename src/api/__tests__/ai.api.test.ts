import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

import { invoke } from "@tauri-apps/api/core";
import {
  generateAiCommitMessage,
  generateAiPrDescription,
  getSharedAiStatus,
} from "@/api/ai";

describe("api/ai", () => {
  beforeEach(() => {
    (invoke as any).mockReset();
  });

  it("getSharedAiStatus 调用 get_shared_ai_status 命令", async () => {
    const result = { available: true, reason: null };
    (invoke as any).mockResolvedValueOnce(result);

    await expect(getSharedAiStatus()).resolves.toEqual(result);
    expect(invoke).toHaveBeenCalledWith("get_shared_ai_status", undefined);
  });

  it("generateAiCommitMessage 调用 generate_commit_message 命令", async () => {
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

    await expect(generateAiCommitMessage({ diff })).resolves.toEqual(result);
    expect(invoke).toHaveBeenCalledWith("generate_commit_message", {
      input: { diff },
    });
  });

  it("generateAiPrDescription 调用 generate_pr_description 命令", async () => {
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
      generateAiPrDescription({ commits, context }),
    ).resolves.toEqual(result);
    expect(invoke).toHaveBeenCalledWith("generate_pr_description", {
      input: { commits, context },
    });
  });
});
