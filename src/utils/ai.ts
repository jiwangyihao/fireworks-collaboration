import OpenAI from "openai";
import { recordTokenUsage } from "@/utils/token-tracker";
import {
  countTokensSmart,
  estimateTokens,
  getTokenizer,
  isTokenizerLoaded,
} from "@/utils/tokenizer";
import { smartProcessDiff } from "@/utils/smart-diff";
import type {
  StructuredDiff,
  FileDiff,
  StructuredCommitMessage,
} from "@/utils/git-types";

// Re-export types
export type {
  StructuredDiff,
  FileDiff,
  StructuredCommitMessage,
} from "./git-types";

// ============================================================================
// Model Configuration Types
// ============================================================================

export type ModelCapability = "text" | "multimodal";

export interface ModelConfig {
  id: string;
  name: string;
  capability: ModelCapability;
  contextWindow: number; // Max tokens the model can handle
}

export interface AIServiceConfig {
  baseUrl: string;
  apiKey: string;
  enableThinking: boolean; // 启用思维链推理模式
  models: {
    text: ModelConfig;
    multimodal?: ModelConfig;
  };
}

// ============================================================================
// Default Model Configurations
// ============================================================================

const DEFAULT_TEXT_MODEL: ModelConfig = {
  id: "deepseek-ai/DeepSeek-V3",
  name: "DeepSeek V3",
  capability: "text",
  contextWindow: 160000,
};

// 预留多模态模型配置
const DEFAULT_MULTIMODAL_MODEL: ModelConfig = {
  id: "Pro/Qwen/Qwen2.5-VL-7B-Instruct", // Placeholder
  name: "Qwen2.5 VL",
  capability: "multimodal",
  contextWindow: 32000,
};

// ============================================================================
// AI Service Class
// ============================================================================

class AIService {
  private client: OpenAI | null = null;
  private config: AIServiceConfig | null = null;
  private currentContext: { worktreePath: string; branch: string } | null =
    null;

  /**
   * Set the current context for token tracking.
   * All AI calls will be recorded under this context until cleared.
   */
  setContext(worktreePath: string, branch: string): void {
    this.currentContext = { worktreePath, branch };
  }

  /**
   * Clear the current context.
   */
  clearContext(): void {
    this.currentContext = null;
  }

  /**
   * Get the current context.
   */
  getContext(): { worktreePath: string; branch: string } | null {
    return this.currentContext;
  }

  /**
   * Record token usage to the current context.
   */
  private recordUsage(
    promptTokens: number,
    completionTokens: number,
    modelId: string,
  ): void {
    if (this.currentContext) {
      recordTokenUsage(
        this.currentContext.worktreePath,
        this.currentContext.branch,
        promptTokens,
        completionTokens,
        modelId,
      );
      console.log(
        `[AIService] Token usage recorded: ${promptTokens} prompt, ${completionTokens} completion`,
      );
    }
  }

  /**
   * Initialize the AI service with configuration from environment.
   */
  initialize(): AIServiceConfig {
    if (this.config) return this.config;

    const baseUrl = import.meta.env.VITE_AI_ENDPOINT;
    const apiKey = import.meta.env.VITE_AI_API_KEY;

    if (!baseUrl || !apiKey) {
      throw new Error(
        "AI configuration missing. Please set VITE_AI_ENDPOINT and VITE_AI_API_KEY in your .env file.",
      );
    }

    // Read model configs from env or use defaults
    const textModelId = import.meta.env.VITE_AI_MODEL || DEFAULT_TEXT_MODEL.id;
    const textContextWindow = parseInt(
      import.meta.env.VITE_AI_MAX_CONTEXT ||
        String(DEFAULT_TEXT_MODEL.contextWindow),
      10,
    );

    const multimodalModelId = import.meta.env.VITE_AI_MULTIMODAL_MODEL;
    const multimodalContextWindow = parseInt(
      import.meta.env.VITE_AI_MULTIMODAL_MAX_CONTEXT ||
        String(DEFAULT_MULTIMODAL_MODEL.contextWindow),
      10,
    );

    // Read enableThinking from env (default: false)
    const enableThinking = import.meta.env.VITE_AI_ENABLE_THINKING === "true";

    this.config = {
      baseUrl,
      apiKey,
      enableThinking,
      models: {
        text: {
          id: textModelId,
          name: textModelId.split("/").pop() || textModelId,
          capability: "text",
          contextWindow: textContextWindow,
        },
        multimodal: multimodalModelId
          ? {
              id: multimodalModelId,
              name: multimodalModelId.split("/").pop() || multimodalModelId,
              capability: "multimodal",
              contextWindow: multimodalContextWindow,
            }
          : undefined,
      },
    };

    this.client = new OpenAI({
      baseURL: baseUrl,
      apiKey,
      dangerouslyAllowBrowser: true,
    });

    return this.config;
  }

  /**
   * Get the OpenAI client instance.
   */
  getClient(): OpenAI {
    if (!this.client) {
      this.initialize();
    }
    return this.client!;
  }

  /**
   * Get model configuration by capability.
   */
  getModel(capability: ModelCapability = "text"): ModelConfig {
    const config = this.initialize();
    const model = config.models[capability];
    if (!model) {
      throw new Error(`No ${capability} model configured`);
    }
    return model;
  }

  /**
   * Get the current service configuration.
   */
  getConfig(): AIServiceConfig {
    return this.initialize();
  }

  /**
   * Create a streaming chat completion with automatic token tracking.
   * Requires context to be set via setContext() before calling.
   * @throws Error if context is not set
   */
  async createStreamingCompletion(
    options: Omit<OpenAI.ChatCompletionCreateParamsStreaming, "stream">,
    onProgress?: (status: string) => void,
  ): Promise<{ content: string; reasoningContent: string }> {
    // Guard: require context for token tracking
    if (!this.currentContext) {
      throw new Error(
        "[AIService] Context not set. Call aiService.setContext(worktreePath, branch) before using AI features.",
      );
    }

    const client = this.getClient();
    const modelId = options.model;
    const config = this.getConfig();

    // Build request with optional enable_thinking
    const stream = await client.chat.completions.create({
      ...options,
      stream: true as const,
      stream_options: { include_usage: true },
      ...(config.enableThinking && { enable_thinking: true }),
    });

    let content = "";
    let reasoningContent = "";
    let usage: { prompt_tokens: number; completion_tokens: number } | null =
      null;

    for await (const chunk of stream) {
      const delta = chunk.choices[0]?.delta as any;

      // Handle reasoning content (for models like DeepSeek)
      if (delta?.reasoning_content) {
        reasoningContent += delta.reasoning_content;
        const reasoningTokens = Math.ceil(reasoningContent.length / 3);
        onProgress?.(`思考中: ${reasoningTokens} tokens`);
      }

      // Handle regular content output
      if (delta?.content) {
        content += delta.content;
        const outputTokens = Math.ceil(content.length / 3);
        onProgress?.(`输出中: ${outputTokens} tokens`);
      }

      // Capture usage from final chunk
      if (chunk.usage) {
        usage = {
          prompt_tokens: chunk.usage.prompt_tokens,
          completion_tokens: chunk.usage.completion_tokens,
        };
      }
    }

    // Auto-record usage if context is set
    if (usage) {
      this.recordUsage(usage.prompt_tokens, usage.completion_tokens, modelId);
    }

    return { content, reasoningContent };
  }

  /**
   * Reset the service (for testing or config changes).
   */
  reset(): void {
    this.client = null;
    this.config = null;
    this.currentContext = null;
  }
}

// Singleton instance
export const aiService = new AIService();

// ============================================================================
// Structured Diff Processing
// ============================================================================

// Types moved to ./git-types.ts

/**
 * Decode octal escape sequences in Git paths (e.g., \344\272\244 -> 交)
 * Git uses octal escapes for UTF-8 encoded non-ASCII characters.
 */
function decodeOctalEscapes(str: string): string {
  // First, collect all bytes (both escaped and normal ASCII)
  const bytes: number[] = [];
  let i = 0;

  while (i < str.length) {
    if (
      str[i] === "\\" &&
      i + 3 < str.length &&
      /[0-7]{3}/.test(str.slice(i + 1, i + 4))
    ) {
      // Octal escape sequence
      const octal = str.slice(i + 1, i + 4);
      bytes.push(parseInt(octal, 8));
      i += 4;
    } else if (str[i] === "\\" && str[i + 1] === "\\") {
      // Escaped backslash
      bytes.push(92); // ASCII code for '\'
      i += 2;
    } else {
      // Normal ASCII character
      bytes.push(str.charCodeAt(i));
      i++;
    }
  }

  // Decode UTF-8 bytes to string
  return new TextDecoder("utf-8").decode(new Uint8Array(bytes));
}

/**
 * Parse a raw git diff string into structured format.
 */
export function parseDiff(rawDiff: string): StructuredDiff {
  const files: FileDiff[] = [];
  let totalAdditions = 0;
  let totalDeletions = 0;

  // Split by file headers
  const fileDiffs = rawDiff.split(/^diff --git /m).filter(Boolean);

  for (const fileDiff of fileDiffs) {
    const lines = fileDiff.split("\n");
    if (lines.length === 0) continue;

    // Parse file paths from first line: a/path b/path
    // Handle both normal paths and quoted paths with octal escapes (for non-ASCII chars)
    // Examples:
    //   a/test.md b/test.md
    //   "a/\344\272\244.../index.md" "b/\344\272\244.../index.md"
    let oldPath: string | null = null;
    let newPath: string | null = null;

    // Try quoted format first (for paths with special chars)
    const quotedMatch = lines[0].match(/"a\/(.+?)"\s+"b\/(.+?)"/);
    if (quotedMatch) {
      oldPath = decodeOctalEscapes(quotedMatch[1]);
      newPath = decodeOctalEscapes(quotedMatch[2]);
    } else {
      // Try normal format
      const normalMatch = lines[0].match(/a\/(.+?)\s+b\/(.+)/);
      if (normalMatch) {
        oldPath = normalMatch[1];
        newPath = normalMatch[2];
      }
    }

    if (!oldPath || !newPath) continue;

    // Determine status
    let status: FileDiff["status"] = "modified";
    if (fileDiff.includes("new file mode")) {
      status = "added";
    } else if (fileDiff.includes("deleted file mode")) {
      status = "deleted";
    } else if (oldPath !== newPath) {
      status = "renamed";
    }

    // Count additions and deletions
    let additions = 0;
    let deletions = 0;
    const hunks: string[] = [];
    let currentHunk = "";

    // Track line numbers for enhanced diff output
    let oldLineNum = 0;
    let newLineNum = 0;

    for (const line of lines) {
      if (line.startsWith("@@")) {
        if (currentHunk) hunks.push(currentHunk.trim());
        currentHunk = line + "\n";

        // Parse hunk header to get starting line numbers
        // Format: @@ -oldStart[,oldCount] +newStart[,newCount] @@
        const hunkMatch = line.match(/@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
        if (hunkMatch) {
          oldLineNum = parseInt(hunkMatch[1], 10);
          newLineNum = parseInt(hunkMatch[2], 10);
        }
      } else if (line.startsWith("+") && !line.startsWith("+++")) {
        additions++;
        // Addition: show new line number, old is blank
        currentHunk += `[   , ${String(newLineNum).padStart(3)}] ${line}\n`;
        newLineNum++;
      } else if (line.startsWith("-") && !line.startsWith("---")) {
        deletions++;
        // Deletion: show old line number, new is blank
        currentHunk += `[${String(oldLineNum).padStart(3)},    ] ${line}\n`;
        oldLineNum++;
      } else if (currentHunk && !line.startsWith("\\")) {
        // Context line: show both line numbers
        currentHunk += `[${String(oldLineNum).padStart(3)}, ${String(newLineNum).padStart(3)}] ${line}\n`;
        oldLineNum++;
        newLineNum++;
      }
    }
    if (currentHunk) hunks.push(currentHunk.trim());

    files.push({
      path: newPath,
      oldPath: status === "renamed" ? oldPath : undefined,
      status,
      additions,
      deletions,
      hunks,
    });

    totalAdditions += additions;
    totalDeletions += deletions;
  }

  // Generate summary
  const summary = generateDiffSummary(files);

  return { files, totalAdditions, totalDeletions, summary };
}

/**
 * Generate a human-readable summary of the diff.
 */
function generateDiffSummary(files: FileDiff[]): string {
  const added = files.filter((f) => f.status === "added");
  const modified = files.filter((f) => f.status === "modified");
  const deleted = files.filter((f) => f.status === "deleted");
  const renamed = files.filter((f) => f.status === "renamed");

  const parts: string[] = [];
  if (added.length) parts.push(`新增 ${added.length} 个文件`);
  if (modified.length) parts.push(`修改 ${modified.length} 个文件`);
  if (deleted.length) parts.push(`删除 ${deleted.length} 个文件`);
  if (renamed.length) parts.push(`重命名 ${renamed.length} 个文件`);

  return parts.join("，") || "无变更";
}

/**
 * Format a structured diff into a prompt-friendly string.
 * This provides better context for the AI than raw git diff output.
 *
 * @param diff The structured diff to format
 * @param maxTokens Maximum tokens allowed (uses estimation for fast path)
 * @returns Formatted diff string
 */
export function formatDiffForPrompt(
  diff: StructuredDiff,
  maxTokens: number = 8000,
): string {
  // 使用估算值进行快速截断（1 token ≈ 4 chars for mixed content）
  const maxLength = maxTokens * 4;
  const lines: string[] = [];

  // Header summary
  lines.push(`## 变更概览`);
  lines.push(`${diff.summary}`);
  lines.push(`总计: +${diff.totalAdditions} / -${diff.totalDeletions}`);
  lines.push("");

  // File list with details
  lines.push(`## 文件变更详情`);

  let currentLength = lines.join("\n").length;

  for (const file of diff.files) {
    const statusEmoji = {
      added: "🆕",
      modified: "📝",
      deleted: "🗑️",
      renamed: "📋",
    }[file.status];

    const fileHeader = `### ${statusEmoji} ${file.path} (+${file.additions}/-${file.deletions})`;

    // Check if we have room for this file
    if (currentLength + fileHeader.length > maxLength * 0.8) {
      lines.push(`\n... 还有 ${diff.files.indexOf(file)} 个文件未显示`);
      break;
    }

    lines.push(fileHeader);

    // Add hunks if space allows
    for (const hunk of file.hunks) {
      const hunkText = "```diff\n" + hunk + "\n```";
      if (currentLength + hunkText.length > maxLength) {
        lines.push("(更多变更已省略)");
        break;
      }
      lines.push(hunkText);
      currentLength += hunkText.length;
    }

    lines.push("");
  }

  return lines.join("\n");
}

/**
 * Format diff with precise token counting (async version).
 * Uses the tokenizer service for accurate token limits.
 *
 * @param diff The structured diff to format
 * @param maxTokens Maximum tokens allowed
 * @returns Formatted diff string with accurate token limiting
 */
export async function formatDiffForPromptPrecise(
  diff: StructuredDiff,
  maxTokens: number = 8000,
): Promise<{ formatted: string; tokenCount: number; truncated: boolean }> {
  const lines: string[] = [];
  let truncated = false;

  // Header summary (always include)
  lines.push(`## 变更概览`);
  lines.push(`${diff.summary}`);
  lines.push(`总计: +${diff.totalAdditions} / -${diff.totalDeletions}`);
  lines.push("");

  // File list with details
  lines.push(`## 文件变更详情`);

  // Get current token count
  const { count: headerTokens } = await countTokensSmart(lines.join("\n"));
  let currentTokens = headerTokens;

  // Reserve tokens for truncation message
  const reservedTokens = 50;
  const availableTokens = maxTokens - reservedTokens;

  for (let i = 0; i < diff.files.length; i++) {
    const file = diff.files[i];
    const statusEmoji = {
      added: "🆕",
      modified: "📝",
      deleted: "🗑️",
      renamed: "📋",
    }[file.status];

    const fileHeader = `### ${statusEmoji} ${file.path} (+${file.additions}/-${file.deletions})`;

    // Check if we have room for this file header
    const { count: headerCount } = await countTokensSmart(fileHeader);
    if (currentTokens + headerCount > availableTokens * 0.9) {
      const remaining = diff.files.length - i;
      lines.push(`\n... 还有 ${remaining} 个文件未显示`);
      truncated = true;
      break;
    }

    lines.push(fileHeader);
    currentTokens += headerCount;

    // Add hunks if space allows
    for (const hunk of file.hunks) {
      const hunkText = "```diff\n" + hunk + "\n```";
      const { count: hunkCount } = await countTokensSmart(hunkText);

      if (currentTokens + hunkCount > availableTokens) {
        lines.push("(更多变更已省略)");
        truncated = true;
        break;
      }

      lines.push(hunkText);
      currentTokens += hunkCount;
    }

    lines.push("");
  }

  const formatted = lines.join("\n");
  const { count: finalCount } = await countTokensSmart(formatted);

  return {
    formatted,
    tokenCount: finalCount,
    truncated,
  };
}

// ============================================================================
// Structured Commit Message Types
// ============================================================================

// Types moved to ./git-types.ts

/**
 * Parse a conventional commit message string into structured parts.
 */
export function parseCommitMessage(text: string): StructuredCommitMessage {
  const lines = text.trim().split("\n");
  const headerLine = lines[0] || "";

  // Match: type(scope): subject  OR  type: subject
  const headerMatch = headerLine.match(/^(\w+)(?:\(([^)]*)\))?:\s*(.+)$/);

  // Extract bullet points from body
  const detailMatches = text.matchAll(/^-\s*(.+)$/gm);
  const details = [...detailMatches].map((m) => m[1].trim());

  return {
    type: headerMatch?.[1] || "feat",
    scope: headerMatch?.[2] || "",
    subject: headerMatch?.[3]?.trim() || "",
    details,
  };
}

/**
 * Format a structured commit message back to string.
 */
export function formatCommitMessage(msg: StructuredCommitMessage): string {
  const header = msg.scope
    ? `${msg.type}(${msg.scope}): ${msg.subject}`
    : `${msg.type}: ${msg.subject}`;

  if (msg.details.length === 0) {
    return header;
  }

  const body = msg.details.map((d) => `- ${d}`).join("\n");
  return `${header}\n\n${body}`;
}

// ============================================================================
// Commit Message Generation
// ============================================================================

const COMMIT_SYSTEM_PROMPT = `你是一位资深开发者，专门负责生成规范的 Git 提交信息。
请只输出提交信息本身，不要添加任何额外的解释或 Markdown 格式。
注意识别和忽略可以被视为"噪声"的纯格式化变更（如空白字符、换行、缩进调整等），除非这些变更是提交的主要目的（如 style 类型）。`;

const COMMIT_USER_PROMPT_TEMPLATE = `请根据以下 Git Diff 生成一条符合 Conventional Commits 规范的提交信息。

格式要求：
1. 结构：
   <type>(<scope>): <主题>
   
   - <详细说明 1>
   - <详细说明 2>

2. 约束：
   - <type> 必须是以下之一：feat, fix, docs, style, refactor, perf, test, build, ci, chore, revert
   - <scope> 必须是一个**简短小写英文单词**（如文件名或模块名），**禁止使用中文**，可不填
   - <主题> 使用中文，祈使语气，不加句号，50字符以内
   - 详细说明使用中文

3. 警告：
   - 如果发现大量仅涉及 import 排序、空白行调整或代码格式化的变更，请将其归类为 style 或 chore，并在详细说明中指出，不要将其误解为功能变更。
4. Scope 推断指南：
   - 优先使用变更文件所属的**子模块名**或**核心目录名**作为 scope。
   - 例如：\`src/components/git/DiffViewer.vue\` -> \`git\` 或 \`ui\`
   - 例如：\`src/utils/ai.ts\` -> \`utils\` 或 \`ai\`
   - 例如：\`src-tauri/src/main.rs\` -> \`tauri\` 或 \`backend\`
   - 如果变更跨越多个模块，可使用 \`core\` 或 \`global\`，或不填。

5. 变更文件列表：
{{FILE_LIST}}

6. Diff 内容：
{{DIFF}}`;

/**
 * Generate a commit message using AI based on the provided diff.
 * Token tracking is automatic when aiService.setContext() is called before invoking this function.
 *
 * @param diff The git diff content
 * @param onProgress Optional progress callback for UI updates
 * @returns The generated commit message as structured object
 */
export async function generateCommitMessage(
  diff: string,
  onProgress?: (status: string) => void,
): Promise<StructuredCommitMessage> {
  const model = aiService.getModel("text");

  onProgress?.("解析 Diff 结构...");
  // Parse and structure the diff for better AI understanding
  const structuredDiff = parseDiff(diff);

  console.group("AI Commit Message Generation Debug");
  console.log("Model:", model.id);
  console.log("Context Window:", model.contextWindow);
  console.log("Parsed Files:", structuredDiff.files.length);
  console.log(
    "File Paths:",
    structuredDiff.files.map((f) => f.path),
  );

  // Define summarizer for smart diff processing
  const summarizer = async (content: string) => {
    try {
      const completion = await aiService.getClient().chat.completions.create({
        model: model.id,
        messages: [
          {
            role: "system",
            content:
              "你是一个代码变更总结助手。请简明扼要地总结给定的代码变更。",
          },
          { role: "user", content: content },
        ],
        temperature: 0.2,
      });
      return completion.choices[0]?.message?.content || "";
    } catch (e) {
      console.error("Summarization failed:", e);
      return "总结生成失败";
    }
  };

  // Use Smart Diff Processing
  onProgress?.("计算 Token 数量...");
  const formattedDiff = await smartProcessDiff(
    structuredDiff,
    model.contextWindow,
    summarizer,
    onProgress,
  );

  // No need for separate diff calculation/truncation logic as smartProcessDiff handles it
  // However, we can log the length of the result
  const { count: finalDiffTokens } = await countTokensSmart(formattedDiff);
  console.log("Final Formatted Diff Tokens:", finalDiffTokens);

  // console.log("Diff Tokens (calculated):", diffTokens); // Handled in smartProcessDiff
  // console.log("Diff Truncated:", truncated);

  const fileList = structuredDiff.files.map((f) => `- ${f.path}`).join("\n");
  const prompt = COMMIT_USER_PROMPT_TEMPLATE.replace(
    "{{FILE_LIST}}",
    fileList,
  ).replace("{{DIFF}}", formattedDiff);

  // Estimate total prompt tokens
  const systemTokens = estimateTokens(COMMIT_SYSTEM_PROMPT);
  const promptTemplateTokens = estimateTokens(prompt) - finalDiffTokens; // rough estimate
  const totalEstimatedInput =
    systemTokens + finalDiffTokens + promptTemplateTokens;

  console.log("Estimated Total Input Tokens:", totalEstimatedInput);

  onProgress?.("生成提交信息...");
  const startTime = Date.now();

  // Use AIService's streaming method with automatic token tracking
  const { content } = await aiService.createStreamingCompletion(
    {
      model: model.id,
      messages: [
        { role: "system", content: COMMIT_SYSTEM_PROMPT },
        { role: "user", content: prompt },
      ],
      temperature: 0.2,
    },
    onProgress,
  );

  console.log("AI Response Time:", Date.now() - startTime, "ms");
  console.groupEnd();

  // Clean up markdown code blocks if present
  const cleaned = content
    .replace(/^```(git-commit|markdown)?\n?|\n?```$/g, "")
    .trim();

  return parseCommitMessage(cleaned);
}

// Generate PR title and body from commits (streaming with auto token tracking)
export async function generatePrDescription(
  commits: any[],
  context?: string,
  onProgress?: (status: string) => void,
): Promise<{ title: string; body: string }> {
  const model = aiService.getModel("text");

  onProgress?.("准备提交记录...");

  const commitMessages = commits
    .map((c) => {
      const msg = c.commit.message;
      const author = c.author?.login || c.commit.author.name;
      return `- ${author}: ${msg}`;
    })
    .join("\n");

  const prompt = `
你是一个协作编辑 VitePress 文档仓库的开发者，正在创建一个 Pull Request。
这个仓库通常用于存放大学课程的学习笔记、教程文档等内容。

请根据以下提交记录生成规范的 PR 标题和描述。

## 提交记录
${commitMessages}

${context ? `## 额外上下文\n${context}\n` : ""}

## 输出格式要求

### 标题格式
使用以下格式之一：
- \`docs(课程/章节): 简要描述\` - 文档内容变更
- \`feat(功能): 简要描述\` - 新功能/新章节
- \`fix(课程/章节): 简要描述\` - 修正错误
- \`style: 简要描述\` - 格式调整
- \`chore: 简要描述\` - 构建/配置相关

### 描述格式
使用以下 Markdown 结构：

## 变更概述
（一句话总结本次 PR 的主要目的）

## 变更内容
（按逻辑分组列出具体变更，使用无序列表）

## 相关章节
（如有，列出涉及的课程/章节路径）

---

### 注意事项
1. 第一行是 PR 标题，从第二行开始是描述正文
2. 使用中文撰写
3. 不要输出任何额外的解释性文字
4. 不要使用代码块包裹整个输出
`;

  try {
    onProgress?.("生成中...");

    // Use AIService's streaming method with automatic token tracking
    const { content } = await aiService.createStreamingCompletion(
      {
        model: model.id,
        messages: [{ role: "user", content: prompt }],
      },
      onProgress,
    );

    if (!content) throw new Error("No content generated");

    // Clean up potential markdown code blocks if the model still outputs them
    const cleaned = content.replace(/^```(markdown)?\n?|\n?```$/g, "").trim();

    // Split title and body
    const firstLineBreak = cleaned.indexOf("\n");
    if (firstLineBreak === -1) {
      return { title: cleaned, body: "" };
    }

    const title = cleaned.substring(0, firstLineBreak).trim();
    const body = cleaned.substring(firstLineBreak + 1).trim();

    return { title, body };
  } catch (error) {
    console.error("AI PR Generation Failed:", error);
    throw error;
  }
}

// ============================================================================
// Legacy Exports (Backward Compatibility)
// ============================================================================

/** @deprecated Use aiService.getClient() instead */
export function getAIClient(): OpenAI {
  return aiService.getClient();
}

/** @deprecated Use aiService.reset() instead */
export function resetAIClient(): void {
  aiService.reset();
}
