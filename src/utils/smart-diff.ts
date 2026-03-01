/**
 * Smart Diff Processing Logic
 *
 * 处理超大 Diff 的智能压缩策略：
 * 1. 自动丢弃超大生成文件
 * 2. 基于目录结构的分组
 * 3. 递归总结机制
 */

import type { StructuredDiff, FileDiff } from "@/utils/git-types";
import { countTokensSmart, estimateTokens } from "@/utils/tokenizer";

// ============================================================================
// Types
// ============================================================================

export interface DiffGroup {
  files: FileDiff[];
  tokenCount: number;
  summary?: string; // AI 生成的总结（最终输出）
  sourceSummary?: string; // 用于递归：上一层合并来的总结内容，用于生成新的 summary
}

export type Summarizer = (content: string) => Promise<string>;

// ============================================================================
// Core Logic
// ============================================================================

export type ProgressCallback = (status: string) => void;

/**
 * 智能处理 Diff，使其适应上下文窗口限制。
 *
 * @param diff 结构化的 Diff 数据
 * @param contextWindow 模型上下文窗口大小
 * @param summarizer 总结函数（用于生成 AI 摘要）
 * @param onProgress 可选的进度回调
 * @returns 处理后的 Prompt 友好的 Diff 字符串
 */
export async function smartProcessDiff(
  diff: StructuredDiff,
  contextWindow: number,
  summarizer: Summarizer,
  onProgress?: ProgressCallback
): Promise<string> {
  const WARNING_LINE = Math.floor(contextWindow * 0.6);
  const MASSIVE_LIMIT = WARNING_LINE * 10;

  console.group("Smart Diff Processing");
  console.log(`Warning Line: ${WARNING_LINE}, Massive Limit: ${MASSIVE_LIMIT}`);

  onProgress?.("计算 Token 数量...");
  // 1. 计算所有文件的 Token 数
  let totalTokens = 0;
  console.log(`Input Files: ${diff.files.length}`);
  console.log(
    `Input File Paths:`,
    diff.files.map((f) => f.path)
  );
  for (const file of diff.files) {
    if (file.tokenCount === undefined) {
      // 快速估算用于排序，稍后会精确计算
      const fileContent = `### ${file.status} ${file.path}\n${file.hunks.join("\n")}`;
      const { count } = await countTokensSmart(fileContent);
      file.tokenCount = count;
    }
    totalTokens += file.tokenCount;
  }
  diff.tokenCount = totalTokens;
  console.log(`Total Tokens (Initial): ${totalTokens}`);

  // 如果总数未超过警戒线，直接返回格式化结果
  if (totalTokens <= WARNING_LINE) {
    console.log("Diff within limits, returning standard format.");
    console.groupEnd();
    return formatDiffGroupRaw(diff.files); // 使用标准格式
  }

  // 2. 处理超大 Diff (Massive Diff Handling)
  if (totalTokens > MASSIVE_LIMIT) {
    onProgress?.("压缩超大文件...");
    console.log("Tokens exceed massive limit, discarding data...");
    // 从大到小排序
    const sortedFiles = [...diff.files].sort(
      (a, b) => (b.tokenCount || 0) - (a.tokenCount || 0)
    );

    for (const file of sortedFiles) {
      if (totalTokens <= MASSIVE_LIMIT) break;

      // 丢弃该文件内容
      file.isDiscarded = true;
      const originalCount = file.tokenCount || 0;

      // 更新 Token 计数（只保留文件头和简要说明）
      const preservedContent = `### ${file.status} ${file.path} (+${file.additions}/-${file.deletions})\n(文件变更过大，已省略详细内容)\n`;
      const { count } = await countTokensSmart(preservedContent);
      file.tokenCount = count;

      totalTokens -= originalCount - count;
      console.log(
        `Discarded ${file.path}: ${originalCount} -> ${count} tokens`
      );
    }
  }

  // 3. 分组与递归总结 (Grouping & Recursive Summarization)
  onProgress?.("分组变更...");
  console.log("Starting recursive summarization...");

  // 初始分组：基于文件目录和 warning line
  let groups = groupFiles(diff.files, WARNING_LINE);
  console.log(`Initial groups: ${groups.length}`);

  // 递归处理直到总大小符合要求
  groups = await processGroupsRecursively(
    groups,
    WARNING_LINE,
    summarizer,
    onProgress
  );

  // 4. 生成最终结构化输出
  const finalOutput = formatFinalGroups(groups);
  console.log("Recursive summarization complete.");
  console.groupEnd();
  return finalOutput;
}

// ============================================================================
// Recursive Processing
// ============================================================================

/**
 * 递归处理分组，直到总 Token 数满足限制。
 */
async function processGroupsRecursively(
  groups: DiffGroup[],
  limit: number,
  summarizer: Summarizer,
  onProgress?: ProgressCallback
): Promise<DiffGroup[]> {
  // 1. 确保当前所有组都有 Summary (如果是新的或者合并后的)
  for (let i = 0; i < groups.length; i++) {
    const group = groups[i];
    if (!group.summary) {
      onProgress?.(`生成分组总结 (${i + 1}/${groups.length})...`);

      const contentToSummarize = group.files.every((f) => f.isDiscarded)
        ? "所有文件均因过大被忽略。"
        : group.sourceSummary || formatDiffGroupRaw(group.files);

      const prompt = `你是一位资深代码审查专家。请**详细**分析并描述以下代码变更组。

## 重要背景
这只是一个**大型变更集的一部分**。你看到的代码可能只是完整功能的一个片段。

## 任务要求
1. **详细描述**本组中的代码逻辑变化、架构调整和关键函数修改。不要惜字如金，请充分展开说明。
2. **绝对不要**罗列文件名或变更行数（这些信息已在别处提供）。
3. 如果变更主要涉及格式化（如 import 排序、缩进、空行）、拼写修正等**非功能性修改**，请明确将其标记为 "代码风格调整" 或 "维护性重构"，并简述其范围。
4. 如果你发现代码看起来是**不完整的实现**（例如只有接口定义没有实现、只有一半的组件逻辑、引用了未在本组中定义的函数等），请：
   - 明确指出哪些部分看起来不完整
   - 推测缺失部分可能在做什么（基于命名、上下文等）
   - 描述本组代码与可能存在的其他代码之间的依赖关系
4. 如果代码涉及**跨模块交互**，请描述这些交互模式。

## 变更内容
${contentToSummarize}`;

      const summary = await summarizer(prompt);
      group.summary = summary;

      // 更新该组的 Token 计数：Header + FileList + Summary
      group.tokenCount = (
        await countTokensSmart(formatGroupOutput(group))
      ).count;
    }
  }

  // 2. 检查总 Token 数
  const totalTokens = groups.reduce((sum, g) => sum + g.tokenCount, 0);
  console.log(`Current Total Tokens: ${totalTokens} (Target: ${limit})`);

  if (totalTokens <= limit) {
    return groups;
  }

  // 3. 如果仍超限，尝试智能合并分组
  onProgress?.("合并相关分组...");
  console.log("Total exceeds limit, attempting to merge groups...");

  // 尝试智能合并：只合并那些合并后 sourceSummary 不超限的组
  const mergedGroups = smartMergeGroups(groups, limit);

  if (mergedGroups.length === groups.length) {
    // 没有任何组可以合并（所有组都太大）
    // 对每个组单独执行压缩 summary 操作
    onProgress?.("压缩总结内容...");
    console.log("No groups can be merged. Compressing individual summaries...");
    for (const group of groups) {
      const currentSize = group.tokenCount;
      // 计算目标大小：按比例压缩
      const targetRatio = limit / totalTokens;
      const targetSize = Math.floor(currentSize * targetRatio * 0.9); // 留点余量

      const prompt = `你之前生成的总结需要进一步压缩。
当前长度约 ${currentSize} tokens，目标压缩到约 ${targetSize} tokens 以内。
请保留最核心的修改意图和架构变更，删除次要细节。

原总结：
${group.summary}`;

      group.summary = await summarizer(prompt);
      group.tokenCount = (
        await countTokensSmart(formatGroupOutput(group))
      ).count;
    }

    // 再次检查
    const newTotal = groups.reduce((sum, g) => sum + g.tokenCount, 0);
    console.log(`After compression: ${newTotal} tokens (was ${totalTokens})`);

    if (newTotal <= limit) {
      return groups;
    }

    // 如果还是超限，继续递归（可能现在可以合并了）
    return processGroupsRecursively(groups, limit, summarizer, onProgress);
  }

  // 成功合并了一些组，继续递归
  return processGroupsRecursively(mergedGroups, limit, summarizer, onProgress);
}

/**
 * 智能合并分组：只合并那些合并后 sourceSummary 不超限的组
 * 优先合并路径相似的组（基于文件目录）
 */
function smartMergeGroups(groups: DiffGroup[], limit: number): DiffGroup[] {
  if (groups.length <= 1) return groups;

  const newGroups: DiffGroup[] = [];
  const used = new Set<number>();

  // 计算两个组的"相关度"（基于共同目录前缀）
  function getRelatedness(a: DiffGroup, b: DiffGroup): number {
    const aDirs = new Set(
      a.files.map((f) => f.path.split("/").slice(0, -1).join("/"))
    );
    const bDirs = new Set(
      b.files.map((f) => f.path.split("/").slice(0, -1).join("/"))
    );
    let common = 0;
    for (const d of aDirs) if (bDirs.has(d)) common++;
    return common;
  }

  // 尝试为每个组找到最佳合并伙伴
  for (let i = 0; i < groups.length; i++) {
    if (used.has(i)) continue;

    let bestPartner = -1;
    let bestRelatedness = -1;

    for (let j = i + 1; j < groups.length; j++) {
      if (used.has(j)) continue;

      // 检查合并后的 sourceSummary 是否超限
      const combinedSummaryLength =
        (groups[i].summary?.length || 0) + (groups[j].summary?.length || 0);
      // 粗略估算 token 数（1 token ≈ 2-4 中文字符）
      const estimatedTokens = combinedSummaryLength / 2;

      if (estimatedTokens > limit * 0.8) {
        // 合并后会超限，跳过
        continue;
      }

      const relatedness = getRelatedness(groups[i], groups[j]);
      if (relatedness > bestRelatedness) {
        bestRelatedness = relatedness;
        bestPartner = j;
      }
    }

    if (bestPartner !== -1) {
      // 找到了可以合并的伙伴
      const a = groups[i];
      const b = groups[bestPartner];

      const combinedFiles = [...a.files, ...b.files];
      const combinedSummarySource = `### 子组 1 总结\n${a.summary}\n\n### 子组 2 总结\n${b.summary}`;

      newGroups.push({
        files: combinedFiles,
        tokenCount: 0, // 待重算
        sourceSummary: combinedSummarySource,
        summary: undefined, // 需要重新生成
      });

      used.add(i);
      used.add(bestPartner);
    } else {
      // 没有找到可以合并的伙伴，保留原组
      newGroups.push(groups[i]);
      used.add(i);
    }
  }

  return newGroups;
}

// ============================================================================
// Helpers & Formatting
// ============================================================================

/**
 * 格式化最终输出：结构化展示
 */
function formatFinalGroups(groups: DiffGroup[]): string {
  return groups.map((g, i) => formatGroupOutput(g, i + 1)).join("\n\n---\n\n");
}

/**
 * 格式化单个组的输出（给 LLM 看的最终格式）
 */
function formatGroupOutput(group: DiffGroup, index?: number): string {
  const header = index ? `## 变更组 ${index}` : `## 变更组`;

  // 1. 文件列表（路径 + 统计）
  const fileList = group.files
    .map((f) => {
      const stats = `(+${f.additions}/-${f.deletions})`;
      const tag = f.isDiscarded ? " [详细内容已忽略]" : "";
      return `- ${getFileStatusMarker(f.status)} ${f.path} ${stats}${tag}`;
    })
    .join("\n");

  // 2. 摘要
  const summary = group.summary || "(无摘要)";

  return `${header}\n\n### 包含文件：\n${fileList}\n\n### 变更摘要：\n${summary}`;
}

/**
 * 获取原始 Diff 格式（用于第一层总结）
 */
function formatDiffGroupRaw(files: FileDiff[]): string {
  return files
    .map((file) => {
      const header = `### ${getFileStatusMarker(file.status)} ${file.path} (+${file.additions}/-${file.deletions})`;
      if (file.isDiscarded) {
        return `${header}\n(文件变更过大，已省略详细内容)`;
      }
      return `${header}\n\`\`\`diff\n${file.hunks.join("\n")}\n\`\`\``;
    })
    .join("\n\n");
}

function getFileStatusMarker(status: string): string {
  switch (status) {
    case "added":
      return "[新增]";
    case "modified":
      return "[修改]";
    case "deleted":
      return "[删除]";
    case "renamed":
      return "[重命名]";
    default:
      return "[文件]";
  }
}

/**
 * 初始分组逻辑
 * 将文件分组，使得每组 Token 数尽量接近但不超过 limit。
 * 同时尽量保持同一目录下的文件在同一组。
 */
function groupFiles(files: FileDiff[], limit: number): DiffGroup[] {
  // 按目录排序
  files.sort((a, b) => a.path.localeCompare(b.path));

  const groups: DiffGroup[] = [];
  let currentFiles: FileDiff[] = [];
  let currentTokens = 0;

  for (const file of files) {
    const fileTokens = file.tokenCount || 0;

    // 如果单个文件就超过 limit (且未被 discarded)，独占一组
    if (fileTokens > limit) {
      if (currentFiles.length > 0) {
        groups.push({ files: currentFiles, tokenCount: currentTokens });
        currentFiles = [];
        currentTokens = 0;
      }
      groups.push({ files: [file], tokenCount: fileTokens });
      continue;
    }

    if (currentTokens + fileTokens > limit) {
      groups.push({ files: currentFiles, tokenCount: currentTokens });
      currentFiles = [file];
      currentTokens = fileTokens;
    } else {
      currentFiles.push(file);
      currentTokens += fileTokens;
    }
  }

  if (currentFiles.length > 0) {
    groups.push({ files: currentFiles, tokenCount: currentTokens });
  }

  return groups;
}
