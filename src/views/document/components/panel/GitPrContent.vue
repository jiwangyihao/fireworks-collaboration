<script setup lang="ts">
/**
 * GitPrContent.vue
 * E3.5: PR Tab 主内容区 - 支持多模式
 */
import { ref, computed, watch, type Ref } from "vue";
import { useGitStore } from "@/stores/git";
import { useProjectStore } from "@/stores/project";
import { useToastStore } from "@/stores/toast";
import { useWorkspaceStore } from "@/stores/workspace";
import { invoke } from "@tauri-apps/api/core";
import BaseIcon from "@/components/ui/BaseIcon.vue";
import BaseCard from "@/components/ui/BaseCard.vue";
import MarkdownRenderer from "@/components/common/MarkdownRenderer.vue";
import ReviewCommentRenderer from "@/components/git/ReviewCommentRenderer.vue";
import MdEditor from "@/components/common/MdEditor.vue";
import DropdownMenu from "@/components/menu/DropdownMenu.vue";
import MenuItem from "@/components/menu/MenuItem.vue";
import DiffViewer from "@/components/git/DiffViewer.vue";
import DiffSnippet from "@/components/git/diff/DiffSnippet.vue";
import { useAttachmentUpload } from "@/composables/useAttachmentUpload";
import { useExternalLink } from "@/composables/useExternalLink";
import {
  graphqlQuery,
  getFileContent as githubGetFileContent,
  createOrUpdateFile,
  resolveReviewThread,
  utf8ToBase64,
  base64ToUtf8,
} from "@/utils/github-api";

const SHARED_AI_REASON_MESSAGES: Record<string, string> = {
  disabled_no_embedded_seed: "当前构建未内置共享 AI 凭证",
  disabled_requires_non_interactive_store:
    "当前凭证存储需要交互解锁，无法使用共享通道",
  unavailable_sync_failed: "共享 AI 凭证同步失败，请稍后重试",
};

const formatSharedAiUnavailableReason = (reason: string | null) => {
  if (!reason) {
    return "请联系维护者检查共享 AI 配置";
  }

  return SHARED_AI_REASON_MESSAGES[reason] || reason;
};

const gitStore = useGitStore();
const projectStore = useProjectStore();
const toast = useToastStore();
const { uploadFiles, uploading } = useAttachmentUpload();
const { openExternal } = useExternalLink();

// Menu State Management
const activeMenuTarget = ref<HTMLElement | null>(null);
const activeMenuType = ref<"pr-desc" | "comment" | "review-comment" | null>(
  null,
);
const activeMenuId = ref<number | null>(null);

const isMenuOpen = computed(() => activeMenuTarget.value !== null);

const openMenu = (
  event: MouseEvent,
  type: "pr-desc" | "comment" | "review-comment",
  id: number = 0,
) => {
  activeMenuTarget.value = event.currentTarget as HTMLElement;
  activeMenuType.value = type;
  activeMenuId.value = id;
};

const closeMenu = () => {
  activeMenuTarget.value = null;
  activeMenuType.value = null;
  activeMenuId.value = null;
};

// Create Mode: 表单状态
const prTitle = ref("");
const prBody = ref("");
const isPreview = ref(false);

// Detail Mode: 选项卡
const activeDetailTab = ref<"conversation" | "files">("conversation");

// PR Files Tab State (Diff Viewer)
const selectedPrFile = ref<string | null>(null);
const prFileOriginal = ref("");
const prFileModified = ref("");
const loadingPrFileDiff = ref(false);

// File Comment State
const fileComment = ref("");
const fileCommentSending = ref(false);
const fileCommentVisible = ref(false);
const diffCommentLines = ref<{
  startLine: number;
  endLine: number;
  side?: "LEFT" | "RIGHT";
  startSide?: "LEFT" | "RIGHT";
} | null>(null);

// Computed
const prMode = computed(() => gitStore.prMode);
const linkedPr = computed(() => gitStore.linkedPr);
const prFiles = computed(() => gitStore.prFiles);
const prLoading = computed(() => gitStore.prLoading);
const currentBranch = computed(() => gitStore.currentBranch);
const prTimeline = computed(() => gitStore.prTimeline);
const sharedAiUnavailable = computed(() => gitStore.sharedAiAvailable === false);
const sharedAiUnavailableReason = computed(() =>
  formatSharedAiUnavailableReason(gitStore.sharedAiReason),
);
const formattedCommentLinesText = computed(() => {
  if (!diffCommentLines.value) return "评论文件";
  const startSide =
    diffCommentLines.value.startSide || diffCommentLines.value.side || "RIGHT";
  const endSide = diffCommentLines.value.side || "RIGHT";
  const startPrefix = startSide === "LEFT" ? "L" : "R";
  const endPrefix = endSide === "LEFT" ? "L" : "R";

  if (
    diffCommentLines.value.startLine === diffCommentLines.value.endLine &&
    startPrefix === endPrefix
  ) {
    return `评论代码行 ${startPrefix}${diffCommentLines.value.startLine}`;
  }

  return `评论代码行 ${startPrefix}${diffCommentLines.value.startLine}-${endPrefix}${diffCommentLines.value.endLine}`;
});

const formatCommentRange = (comment: any) => {
  if (!comment) return "";
  // Check if it's a file-level comment (subject_type or both lines are null)
  if (
    comment.subject_type === "file" ||
    (comment.original_line == null &&
      comment.line == null &&
      comment.original_start_line == null &&
      comment.start_line == null)
  ) {
    return "";
  }

  const endSide = comment.side || "RIGHT";
  const startSide = comment.start_side || endSide;
  const endPrefix = endSide === "LEFT" ? "L" : "R";
  const startPrefix = startSide === "LEFT" ? "L" : "R";
  const endLine = comment.original_line ?? comment.line;
  const startLine = comment.original_start_line ?? comment.start_line;

  if (startLine && startLine !== endLine) {
    return `${startPrefix}${startLine} - ${endPrefix}${endLine}`;
  }
  if (endLine !== undefined && endLine !== null) {
    return `${endPrefix}${endLine}`;
  }
  return "";
};

// Thread collapse state
const expandedThreads = ref(new Set<number>());

const toggleThread = (threadId: number) => {
  if (expandedThreads.value.has(threadId)) {
    expandedThreads.value.delete(threadId);
  } else {
    expandedThreads.value.add(threadId);
  }
};

// PR File Diff Loading
const handleSelectPrFile = async (file: any) => {
  selectedPrFile.value = file.filename;
  prFileOriginal.value = "";
  prFileModified.value = "";
  loadingPrFileDiff.value = true;
  // Reset comment state on file change
  fileCommentVisible.value = false;
  fileComment.value = "";
  diffCommentLines.value = null;

  if (!linkedPr.value) return;

  try {
    const baseSha = linkedPr.value.base.ref;
    const headSha = linkedPr.value.head.sha;

    const getFileContentWithFallback = async (
      path: string,
      revision: string,
    ) => {
      // 1. Try local git first
      let content = await gitStore.getFileContent(path, revision);
      if (content) return content;

      // 2. Fallback to GitHub API if local failed (likely commit not fetched)
      if (linkedPr.value && linkedPr.value.base?.repo) {
        try {
          const owner = linkedPr.value.base.repo.owner.login;
          const repo = linkedPr.value.base.repo.name;
          // Clean up the revision if it has refs/heads/ or just use the SHA
          const ref = revision;
          const data = await githubGetFileContent(owner, repo, path, ref);
          if (data && data.content) {
            // Remove any whitespace/newlines from base64 content
            const cleanContent = data.content.replace(/\s/g, "");
            return base64ToUtf8(cleanContent);
          }
        } catch (apiErr) {
          console.warn(
            `GitHub API fallback failed for ${path} at ${revision}:`,
            apiErr,
          );
        }
      }
      return "";
    };

    if (file.status === "removed") {
      // 删除的文件：只显示原始内容
      prFileOriginal.value = await getFileContentWithFallback(
        file.filename,
        baseSha,
      );
      prFileModified.value = "";
    } else if (file.status === "added") {
      // 新增的文件：只显示新内容
      prFileOriginal.value = "";
      prFileModified.value = await getFileContentWithFallback(
        file.filename,
        headSha,
      );
    } else {
      // 修改的文件：显示前后对比
      prFileOriginal.value = await getFileContentWithFallback(
        file.filename,
        baseSha,
      );
      prFileModified.value = await getFileContentWithFallback(
        file.filename,
        headSha,
      );
    }
  } catch (e) {
    console.error("Failed to load PR file diff:", e);
    toast.error("加载文件差异失败");
  } finally {
    loadingPrFileDiff.value = false;
  }
};

// 当切换到 Files Tab 时自动选中第一个文件
watch(activeDetailTab, (newTab) => {
  if (newTab === "files" && prFiles.value.length > 0 && !selectedPrFile.value) {
    handleSelectPrFile(prFiles.value[0]);
  }
});

// 当 prFiles 变化时重置选中状态
watch(prFiles, (newFiles) => {
  if (newFiles.length > 0 && activeDetailTab.value === "files") {
    if (
      !selectedPrFile.value ||
      !newFiles.find((f: any) => f.filename === selectedPrFile.value)
    ) {
      handleSelectPrFile(newFiles[0]);
    }
  } else {
    selectedPrFile.value = null;
  }
});

const getFileStatusIcon = (status: string) => {
  if (status === "added") return "ph--plus";
  if (status === "removed") return "ph--minus";
  return "ph--pencil-simple";
};

const copyPrFilename = async (filename: string) => {
  try {
    await navigator.clipboard.writeText(filename);
    toast.success("已复制文件名");
  } catch (e) {
    toast.error("复制失败");
  }
};

const handleAddFileComment = async () => {
  if (!fileComment.value.trim() || !selectedPrFile.value) return;

  fileCommentSending.value = true;
  try {
    // E3.6 Fix: 使用 Review Comment API 而不是 Issue Comment API
    if (diffCommentLines.value) {
      // Multi-line Comment
      await gitStore.createPrReviewCommentAction(
        selectedPrFile.value,
        fileComment.value,
        diffCommentLines.value.endLine, // line (end)
        diffCommentLines.value.startLine, // start_line
        diffCommentLines.value.side || "RIGHT",
        diffCommentLines.value.startSide, // start_side
      );
    } else {
      // File-level Comment (subject_type: file)
      await gitStore.createPrReviewCommentAction(
        selectedPrFile.value,
        fileComment.value,
      );
    }
    fileComment.value = "";
    fileCommentVisible.value = false; // Hide editor on success
    diffCommentLines.value = null;
    toast.success("文件评论已发表");
  } catch (e: any) {
    toast.error("评论失败: " + (e.message || e));
  } finally {
    fileCommentSending.value = false;
  }
};

const handleOpenFileComment = (file: any) => {
  if (selectedPrFile.value !== file.filename) {
    handleSelectPrFile(file);
  }
  diffCommentLines.value = null; // Reset line selection
  fileCommentVisible.value = true;
};

const handleDiffComment = (range: {
  startLine: number;
  endLine: number;
  side?: "LEFT" | "RIGHT";
  startSide?: "LEFT" | "RIGHT";
}) => {
  diffCommentLines.value = range;
  fileCommentVisible.value = true;
  fileComment.value = ""; // Reset content
};

// Watch: 当 PR 创建成功后清空表单
watch(
  () => gitStore.prMode,
  (newMode, oldMode) => {
    if (oldMode === "create" && newMode === "detail") {
      prTitle.value = "";
      prBody.value = "";
    }
  },
);

// Actions
// 监听 store 中的草稿元数据变化，同步到本地 title 和 body
watch(
  () => gitStore.draftPrMetadata,
  (newVal) => {
    if (newVal.title && !prTitle.value) prTitle.value = newVal.title;
    if (newVal.body && !prBody.value) prBody.value = newVal.body;
  },
  { deep: true },
);

const handleAiGenerate = async () => {
  if (sharedAiUnavailable.value || !gitStore.branchComparison) return;
  await gitStore.generateAiPrDescription();
  // Store updates draftPrMetadata, which we watch above, or update manually if needed
  if (gitStore.draftPrMetadata.title)
    prTitle.value = gitStore.draftPrMetadata.title;
  if (gitStore.draftPrMetadata.body)
    prBody.value = gitStore.draftPrMetadata.body;
};

const handleCreatePR = async () => {
  if (!prTitle.value.trim()) {
    toast.error("请输入 PR 标题");
    return;
  }

  try {
    await gitStore.createPR(
      prTitle.value,
      prBody.value,
      gitStore.draftPrMetadata,
    );
    toast.success("PR 创建成功！");
  } catch (e) {
    toast.error("创建失败: " + String(e));
  }
};

const handlePush = async () => {
  try {
    await gitStore.push();
    toast.success("推送成功！");
    // 推送后重新检测 PR 上下文
    await gitStore.detectPrContext();
  } catch (e) {
    toast.error("推送失败: " + String(e));
  }
};

// 图片上传处理
const handleUploadImg = async (
  files: File[],
  callback: (urls: string[]) => void,
) => {
  // 开始上传时显示提示（duration=0 表示不自动关闭）
  const toastId = toast.info(`正在上传 ${files.length} 个文件...`, 0);
  try {
    const urls = await uploadFiles(files);
    toast.remove(toastId);
    callback(urls);
    if (urls.length > 0) {
      toast.success(`成功上传 ${urls.length} 个文件`);
    }
  } catch (e) {
    toast.remove(toastId);
    toast.error("上传失败: " + String(e));
    callback([]);
  }
};

// 将 timeline 事件分组：评论单独显示为卡片，其他动态聚合为时间轴
type TimelineGroup =
  | { type: "comment"; event: (typeof prTimeline.value)[0] }
  | { type: "activities"; events: (typeof prTimeline.value)[0][] };

const groupedTimeline = computed((): TimelineGroup[] => {
  const groups: TimelineGroup[] = [];
  let currentActivities: (typeof prTimeline.value)[0][] = [];

  for (const event of prTimeline.value) {
    if (event.event === "commented" || event.event === "line-commented") {
      // 如果有累积的动态，先添加
      if (currentActivities.length > 0) {
        groups.push({ type: "activities", events: currentActivities });
        currentActivities = [];
      }
      // 添加评论卡片
      groups.push({ type: "comment", event });
    } else {
      // 累积动态事件
      currentActivities.push(event);
    }
  }

  // 处理末尾的动态
  if (currentActivities.length > 0) {
    groups.push({ type: "activities", events: currentActivities });
  }

  return groups;
});

// Comment logic
const newComment = ref("");
const commentSending = ref(false);
const deletingCommentId = ref<number | null>(null);

const handleAddComment = async () => {
  if (!newComment.value.trim()) return;
  commentSending.value = true;
  try {
    await gitStore.addPrComment(newComment.value);
    newComment.value = "";
    toast.success("Comment added");
  } catch (e) {
    toast.error("Failed to add comment: " + String(e));
  } finally {
    commentSending.value = false;
  }
};

const handleClosePr = async () => {
  if (!window.confirm("Are you sure you want to close this PR?")) return;
  try {
    await gitStore.closePullRequest();
    toast.success("PR Closed");
  } catch (e) {
    toast.error("Close failed: " + String(e));
  }
};

const getEventIcon = (event: string) => {
  switch (event) {
    case "committed":
      return "ph--git-commit";
    case "labeled":
    case "unlabeled":
      return "ph--tag";
    case "assigned":
    case "unassigned":
      return "ph--user";
    case "merged":
      return "ph--git-merge";
    case "closed":
      return "ph--x-circle";
    case "reopened":
      return "ph--arrow-counter-clockwise";
    case "reviewed":
      return "ph--eye";
    default:
      return "ph--dot";
  }
};

const getEventColor = (event: string) => {
  switch (event) {
    case "merged":
      return "text-purple-500 bg-purple-100 dark:bg-purple-900/30";
    case "closed":
      return "text-error bg-error/10";
    case "reopened":
      return "text-success bg-success/10";
    case "reviewed":
      return "text-info bg-info/10";
    case "committed":
      return "text-base-content/70 bg-base-200";
    default:
      return "text-base-content/70 bg-base-200";
  }
};

const getLabelTextColor = (hexColor: string): string => {
  if (!hexColor) return "#24292f";
  // 移除 # 前缀
  const hex = hexColor.replace("#", "");
  const r = parseInt(hex.substring(0, 2), 16);
  const g = parseInt(hex.substring(2, 4), 16);
  const b = parseInt(hex.substring(4, 6), 16);
  // 计算亮度 (YIQ formula)
  const luminance = (r * 299 + g * 587 + b * 114) / 1000;
  return luminance > 128 ? "#24292f" : "#ffffff";
};

const openPrOnGitHub = () => {
  if (linkedPr.value?.html_url) {
    openExternal(linkedPr.value.html_url);
  }
};

const getAuthorAssociationBadge = (association?: string) => {
  switch (association) {
    case "OWNER":
    case "MEMBER":
      return "Member";
    case "CONTRIBUTOR":
      return "Contributor";
    case "COLLABORATOR":
      return "Collaborator";
    case "FIRST_TIMER":
      return "First-time contributor";
    case "FIRST_TIME_CONTRIBUTOR":
      return "First-time contributor";
    case "MANNEQUIN":
      return "Mannequin";
    default:
      return null;
  }
};

const formatTimeAgo = (dateStr: string) => {
  const date = new Date(dateStr);
  const now = new Date();
  const seconds = Math.floor((now.getTime() - date.getTime()) / 1000);

  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} minute${minutes > 1 ? "s" : ""} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hour${hours > 1 ? "s" : ""} ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} day${days > 1 ? "s" : ""} ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months} month${months > 1 ? "s" : ""} ago`;
  return `${Math.floor(days / 365)} year${Math.floor(days / 365) > 1 ? "s" : ""} ago`;
};

const asAny = (val: any) => val;

const handleApplySuggestion = async (
  suggestionCode: string,
  comment: any,
  userCommitMessage?: string,
) => {
  const filePath = comment.path;
  const endLine = comment.line ?? comment.original_line;
  const startLine =
    comment.start_line ?? comment.original_start_line ?? endLine;

  if (!filePath || !endLine) {
    toast.error("无法应用代码建议：缺少文件路径或行号信息");
    return;
  }

  try {
    const owner =
      (gitStore.linkedPr?.base?.repo?.owner as any)?.login ||
      gitStore.linkedPr?.base?.repo?.owner;
    const repo = gitStore.linkedPr?.base?.repo?.name;
    const headBranch = gitStore.linkedPr?.head?.ref;
    const headOwner =
      (gitStore.linkedPr?.head?.repo?.owner as any)?.login ||
      gitStore.linkedPr?.head?.repo?.owner;
    // Current user mapping
    const projectStore = useProjectStore();
    const currentUserLogin = projectStore.currentUser;

    if (!owner || !repo || !headBranch || !headOwner) {
      throw new Error("无法获取 PR 分支信息以提交建议");
    }

    toast.info("正在获取最新文件内容...");

    // 1. 获取 Head分支的当前文件内容和 SHA
    const fileRes = await githubGetFileContent(
      headOwner,
      repo,
      filePath,
      headBranch,
    );
    const currentSha = fileRes.sha;
    const contentUtf8 = base64ToUtf8(fileRes.content);

    // 2. 替换文件内容
    const lines = contentUtf8.split("\n");
    const suggestionLines = suggestionCode.replace(/\r?\n$/, "").split(/\r?\n/);
    lines.splice(startLine - 1, endLine - startLine + 1, ...suggestionLines);
    const newContent = lines.join("\n");

    // 3. 准备 Commit 信息
    const authorUser = comment.user || comment.actor;
    // 如果建议提供者和当前用户不同，才添加 Co-authored-by
    const authorText =
      authorUser?.login && authorUser.login !== currentUserLogin
        ? `\n\nCo-authored-by: ${authorUser.login} <${authorUser.id}+${authorUser.login}@users.noreply.github.com>`
        : "";

    const defaultCommitMessage = `Update ${filePath}\n\nApply suggestion to ${filePath}${authorText}`;

    const finalCommitMessage = userCommitMessage || defaultCommitMessage;

    toast.info("正在提交建议到远程分支...");

    await createOrUpdateFile(headOwner, repo, filePath, {
      message: finalCommitMessage || defaultCommitMessage,
      content: utf8ToBase64(newContent),
      sha: currentSha,
      branch: headBranch,
    });

    // 4. 将对应的 PR Review Comment 标记为 Resolved (使用 GraphQL API)
    if (comment.threadId) {
      toast.info("正在标记会话为已解决...");
      try {
        await resolveReviewThread(comment.threadId);
      } catch (err: any) {
        toast.warning("代码已提交，但标记为 resolved 失败：" + err.message);
      }
    } else {
      console.warn("未找到该评论对应的 threadId，跳过标记为已解决", comment);
    }

    toast.success("应用代码建议成功！");

    // 刷新数据以反映变更
    gitStore.refreshPrDetail();
    gitStore.refreshPrTimeline();

    // 尝试更新本地远端分支索引（只更新索引，不进行 reset 防止冲突）
    try {
      const wsStore = useWorkspaceStore();
      const root = wsStore.activeRoot;
      if (root) {
        if (gitStore.currentBranch === headBranch) {
          toast.info("当前分支与 PR Head 分支一致，尝试自动拉取...");
          await invoke("git_pull", { dest: root, branch: headBranch });
        } else {
          toast.info("正在更新本地分支状态...");
          await invoke("git_fetch", { dest: root });
        }
        if (gitStore.currentBranch === headBranch) {
          await gitStore.refresh();
        }
      }
    } catch (e: any) {
      console.warn("同步远端失败", e);
    }
  } catch (error: any) {
    toast.error("应用代码建议失败：" + error.message);
  }
};

// Replying State
const replyingCommentId = ref<number | null>(null);
const replyingContent = ref("");
const replyingSending = ref(false);

const cancelReply = () => {
  replyingCommentId.value = null;
  replyingContent.value = "";
};

// 开始回复，自动引用原始内容
const startReply = (commentId: number, originalBody: string) => {
  replyingCommentId.value = commentId;
  // 去除 suggestion 块 (支持任意数量的反引号包裹)
  const strippedBody = originalBody.replace(
    /^ *(`{3,})suggestion\r?\n[\s\S]*?\r?\n *\1\r?\n?/gm,
    "",
  );
  // 自动引用原始内容
  const quoted = strippedBody
    .trim()
    .split("\n")
    .map((line) => (line.trim() ? `> ${line}` : ">"))
    .join("\n");
  replyingContent.value = quoted ? quoted + "\n\n" : "";
};

const extractOriginalCodeFromComment = (comment: any): string | null => {
  if (!comment || !comment.diff_hunk) return null;

  const diffHunk = comment.diff_hunk;
  const lines = diffHunk.replace(/\r\n/g, "\n").split("\n");
  let startLine = comment.start_line ?? comment.original_start_line;
  const endLine = comment.line ?? comment.original_line;

  if (startLine === undefined || startLine === null) {
    startLine = endLine;
  }

  let hunkStartLineMatch = diffHunk.match(/@@ -\d+,\d+ \+(\d+),\d+ @@/);
  let currentRightLine = hunkStartLineMatch
    ? parseInt(hunkStartLineMatch[1])
    : 1;
  const originLines: string[] = [];

  for (const line of lines) {
    if (line.startsWith("@@")) {
      const match = line.match(/@@ -\d+,\d+ \+(\d+),\d+ @@/);
      if (match) {
        currentRightLine = parseInt(match[1]);
      }
      continue;
    }

    const isAdded = line.startsWith("+");
    const isContext = line.startsWith(" ");

    if (isAdded || isContext) {
      if (currentRightLine >= startLine && currentRightLine <= endLine) {
        originLines.push(line.substring(1));
      }
      currentRightLine++;
    }
  }

  return originLines.join("\n");
};

const extractStartLineFromComment = (comment: any): number => {
  if (!comment) return 1;
  let startLine = comment.start_line ?? comment.original_start_line;
  const endLine = comment.line ?? comment.original_line;
  if (startLine === undefined || startLine === null) {
    startLine = endLine;
  }
  return startLine || 1;
};

const buildSuggestionBlock = (comment: any): string | null => {
  const suggestionCode = extractOriginalCodeFromComment(comment);
  if (!suggestionCode) return null;

  let maxBackticks = 2;
  const regex = /`{3,}/g;
  let match;
  while ((match = regex.exec(suggestionCode)) !== null) {
    if (match[0].length > maxBackticks) {
      maxBackticks = match[0].length;
    }
  }
  const backticks = "`".repeat(Math.max(3, maxBackticks + 1));
  return `${backticks}suggestion\n` + suggestionCode + `\n${backticks}\n`;
};

// 向指定的 ref 插入建议块
const insertSuggestionTo = (comment: any, target: Ref<string>) => {
  const block = buildSuggestionBlock(comment);
  if (!block) return;
  const suffix =
    target.value.endsWith("\n\n") || target.value === "" ? "" : "\n\n";
  target.value += suffix + block;
};

// 向回复编辑器插入建议块（保留原有调用兼容）
const insertSuggestionCode = (comment: any) => {
  insertSuggestionTo(comment, replyingContent);
};

// 向编辑评论编辑器插入建议块
const insertEditSuggestionCode = (comment: any) => {
  insertSuggestionTo(comment, editingContent);
};

const fileCommentOriginalCode = computed(() => {
  if (!diffCommentLines.value || !prFileModified.value) return null;
  const lines = prFileModified.value.replace(/\r\n/g, "\n").split("\n");
  const startLine = diffCommentLines.value.startLine;
  const endLine = diffCommentLines.value.endLine;
  const originLines = lines.slice(startLine - 1, endLine);
  return originLines.join("\n");
});

// 向文件评论编辑器插入建议块
const insertFileCommentSuggestion = () => {
  if (!diffCommentLines.value || !prFileModified.value) return;
  const suggestionCode = fileCommentOriginalCode.value;
  if (!suggestionCode) return;

  let maxBackticks = 2;
  const regex = /`{3,}/g;
  let match;
  while ((match = regex.exec(suggestionCode)) !== null) {
    if (match[0].length > maxBackticks) {
      maxBackticks = match[0].length;
    }
  }
  const backticks = "`".repeat(Math.max(3, maxBackticks + 1));
  const block =
    `${backticks}suggestion\n` + suggestionCode + `\n${backticks}\n`;
  const suffix =
    fileComment.value.endsWith("\n\n") || fileComment.value === ""
      ? ""
      : "\n\n";
  fileComment.value += suffix + block;
};

const sendReply = async (commentId: number) => {
  if (!replyingContent.value.trim()) return;

  try {
    replyingSending.value = true;
    await gitStore.replyReviewCommentAction(commentId, replyingContent.value);
    toast.success("回复成功");
    cancelReply();
    gitStore.refreshPrTimeline();
  } catch (error: any) {
    toast.error("回复失败：" + error.message);
  } finally {
    replyingSending.value = false;
  }
};

const resolvingThreads = ref<Set<number>>(new Set());
const handleResolveThread = async (comment: any) => {
  if (!comment.threadId) {
    toast.error("无法找到此会话所在的 Thread ID，刷新再试。");
    return;
  }

  try {
    resolvingThreads.value.add(comment.id);
    await resolveReviewThread(comment.threadId);
    toast.success("已标记此会话为解决");
    gitStore.refreshPrDetail();
    gitStore.refreshPrTimeline();
  } catch (err: any) {
    toast.error("标记已解决失败: " + err.message);
  } finally {
    resolvingThreads.value.delete(comment.id);
  }
};

// Editing State
const editingCommentId = ref<number | null>(null);
const editingCommentType = ref<"pr-desc" | "comment" | "review-comment" | null>(
  null,
);
const editingContent = ref("");

const cancelEdit = () => {
  editingCommentId.value = null;
  editingCommentType.value = null;
  editingContent.value = "";
};

const saveEdit = async () => {
  if (!editingCommentId.value) return;
  try {
    if (editingCommentId.value === -1) {
      await gitStore.updatePrDescription(editingContent.value);
    } else {
      if (editingCommentType.value === "review-comment") {
        await gitStore.updateReviewCommentAction(
          editingCommentId.value,
          editingContent.value,
        );
      } else {
        await gitStore.updatePrComment(
          editingCommentId.value,
          editingContent.value,
        );
      }
    }
    toast.success("更新成功");
    cancelEdit();
  } catch (e: any) {
    toast.error("更新失败: " + String(e));
  }
};

const handleMenuAction = async (
  action:
    | "copy-link"
    | "quote-reply"
    | "reference-new-issue"
    | "edit"
    | "delete",
) => {
  let content = "";
  let url = "";

  if (activeMenuType.value === "pr-desc") {
    content = linkedPr.value?.body || "";
    url = linkedPr.value?.html_url || "";
  } else if (activeMenuType.value === "comment") {
    const group = groupedTimeline.value.find(
      (g) => g.type === "comment" && g.event.id === activeMenuId.value,
    );
    if (group && group.type === "comment") {
      content = group.event.body || "";
      url = group.event.html_url || "";
    }
  } else if (activeMenuType.value === "review-comment") {
    // 查找 Review Comment (包括嵌套在其 Reviewed 事件中的和独立的以及 Line-commented 中的回复)
    for (const event of prTimeline.value) {
      // 1. Check if event itself is the comment (for line-commented root)
      if (event.event === "line-commented" && event.id === activeMenuId.value) {
        content = event.body || "";
        url = event.html_url || "";
        break;
      }
      // 2. Check if event has comments array (line-commented events can have replies)
      if (event.comments && event.comments.length > 0) {
        const comment = event.comments.find((c) => c.id === activeMenuId.value);
        if (comment) {
          content = comment.body || "";
          url = comment.html_url || "";
          break;
        }
      }
      // 3. E3.5 Refactor: Check if event has threads (reviewed events)
      if (asAny(event).threads && asAny(event).threads.length > 0) {
        let found = false;
        for (const thread of asAny(event).threads) {
          if (thread.root.id === activeMenuId.value) {
            content = thread.root.body || "";
            url = thread.root.html_url || "";
            found = true;
            break;
          }
          const reply = thread.replies.find(
            (r: any) => r.id === activeMenuId.value,
          );
          if (reply) {
            content = reply.body || "";
            url = reply.html_url || "";
            found = true;
            break;
          }
        }
        if (found) break;
      }
    }
  }

  if (action === "copy-link") {
    if (url) {
      navigator.clipboard.writeText(url);
      toast.success("链接已复制");
    } else {
      toast.error("无法获取链接");
    }
  } else if (action === "quote-reply") {
    const quote = content
      .split("\n")
      .map((line) => `> ${line}`)
      .join("\n");

    if (activeMenuType.value === "review-comment") {
      let threadId = activeMenuId.value;
      // Resolve thread root ID
      // We need to find the comment again to check in_reply_to_id
      // This is slightly inefficient but safe
      for (const event of prTimeline.value) {
        if (
          event.event === "line-commented" &&
          event.id === activeMenuId.value
        ) {
          threadId = event.id; // It is root
          break;
        }
        if (event.comments && event.comments.length > 0) {
          const comment = event.comments.find(
            (c) => c.id === activeMenuId.value,
          );
          if (comment) {
            // If it has in_reply_to_id, use that as root. If not, IT IS the root.
            threadId = asAny(comment).in_reply_to_id || comment.id;
            break;
          }
        }

        // Check if event has threads (reviewed events)
        if (asAny(event).threads && asAny(event).threads.length > 0) {
          for (const thread of asAny(event).threads) {
            if (thread.root.id === activeMenuId.value) {
              threadId = thread.root.id;
              break;
            }
            const reply = thread.replies.find(
              (r: any) => r.id === activeMenuId.value,
            );
            if (reply) {
              threadId = thread.root.id;
              break;
            }
          }
          if (threadId) break;
        }
      }
      if (threadId) {
        replyingCommentId.value = threadId;
        replyingContent.value =
          (replyingContent.value ? "\n\n" : "") + quote + "\n\n";
      }
    } else {
      newComment.value += (newComment.value ? "\n\n" : "") + quote + "\n\n";
    }
  } else if (action === "reference-new-issue") {
    const issueUrl = `https://github.com/${projectStore.upstreamOwner}/${projectStore.upstreamRepoName}/issues/new?body=${encodeURIComponent(
      "Reference:\n" + (url || content),
    )}`;
    openExternal(issueUrl);
  } else if (action === "edit") {
    if (activeMenuType.value === "pr-desc") {
      editingCommentId.value = -1;
      editingCommentType.value = "pr-desc";
      editingContent.value = content;
    } else {
      // Switch to inline edit mode
      editingCommentId.value = activeMenuId.value;
      editingCommentType.value = activeMenuType.value; // comment or review-comment
      editingContent.value = content;
    }
  } else if (action === "delete") {
    if (confirm("确定要删除这条评论吗？此操作无法撤销。")) {
      if (activeMenuType.value === "pr-desc") {
        toast.error("不能删除 PR 描述");
      } else {
        if (!activeMenuId.value) return;
        deletingCommentId.value = activeMenuId.value;
        try {
          if (activeMenuType.value === "review-comment") {
            await gitStore.deleteReviewCommentAction(activeMenuId.value);
          } else {
            await gitStore.deletePrComment(activeMenuId.value);
          }
          toast.success("评论已删除");
        } catch (e) {
          toast.error("删除失败: " + String(e));
        } finally {
          deletingCommentId.value = null;
        }
      }
    }
  }

  closeMenu();
};
</script>

<template>
  <div class="flex-1 flex flex-col overflow-hidden bg-base-100">
    <!-- Loading State -->
    <div
      v-if="prLoading && !linkedPr"
      class="flex-1 flex items-center justify-center"
    >
      <span class="loading loading-spinner loading-lg"></span>
    </div>

    <!-- Mode: None -->
    <div
      v-else-if="prMode === 'none'"
      class="flex-1 flex items-center justify-center text-base-content/50"
    >
      <div class="text-center">
        <BaseIcon
          icon="ph--git-branch"
          class="w-16 h-16 mx-auto mb-4 opacity-20"
        />
        <p class="text-lg mb-2">当前在主分支</p>
        <p class="text-sm">请切换到特性分支以创建或查看 PR</p>
      </div>
    </div>

    <!-- Mode: Unpushed -->
    <div
      v-else-if="prMode === 'unpushed'"
      class="flex-1 flex items-center justify-center"
    >
      <div class="text-center max-w-md">
        <BaseIcon
          icon="ph--cloud-arrow-up"
          class="w-16 h-16 mx-auto mb-4 text-warning opacity-60"
        />
        <h2 class="text-xl font-bold mb-2">分支未推送</h2>
        <p class="text-base-content/60 mb-6">
          当前分支
          <code class="font-mono px-1 rounded">{{ currentBranch }}</code>
          尚未推送到远端，请先推送后再创建 Pull Request。
        </p>
        <button
          class="btn btn-primary"
          :disabled="gitStore.loading"
          @click="handlePush"
        >
          <span
            v-if="gitStore.loading"
            class="loading loading-spinner loading-sm"
          ></span>
          <BaseIcon v-else icon="ph--cloud-arrow-up" class="w-5 h-5" />
          推送分支
        </button>
      </div>
    </div>

    <!-- Mode: Create -->
    <div
      v-else-if="prMode === 'create'"
      class="flex-1 flex flex-col p-4 overflow-y-auto"
    >
      <!-- Branch Selector Bar -->
      <div class="flex items-center gap-2 text-xs mb-3 p-2 rounded-lg">
        <span class="text-base-content/60">base:</span>
        <code class="badge badge-ghost badge-sm font-mono">main</code>
        <BaseIcon icon="ph--arrow-left" class="w-3 h-3 text-base-content/40" />
        <span class="text-base-content/60">compare:</span>
        <code class="badge badge-ghost badge-sm font-mono">{{
          currentBranch
        }}</code>
      </div>

      <!-- Merge Status -->
      <div class="flex items-center gap-2 text-xs text-success mb-3">
        <BaseIcon icon="ph--check-circle" class="w-4 h-4" />
        <span>可以合并。这些分支没有冲突。</span>
      </div>

      <!-- Title Input -->
      <input
        v-model="prTitle"
        type="text"
        class="input input-bordered input-sm w-full mb-3"
        placeholder="添加标题"
      />

      <!-- Body Input with MdEditor -->
      <div class="flex-1 flex flex-col min-h-0 mb-3">
        <MdEditor
          v-model="prBody"
          placeholder="添加描述..."
          editor-id="pr-create-editor"
          class="h-full"
          :enable-ai="true"
          :ai-disabled="sharedAiUnavailable"
          :ai-loading="gitStore.aiPrGenerating"
          :ai-status="gitStore.aiPrGeneratingStatus"
          @ai-generate="handleAiGenerate"
          @upload-img="handleUploadImg"
        />
        <p
          v-if="sharedAiUnavailable"
          class="mt-2 text-xs leading-5 text-warning"
        >
          共享通道暂不可用：{{ sharedAiUnavailableReason }}
        </p>
      </div>

      <!-- Footer -->
      <div
        class="flex items-center justify-between gap-3 pt-2 border-t border-base-300"
      >
        <div class="text-xs text-base-content/50 items-center flex gap-2">
          <BaseIcon icon="ph--markdown-logo" class="w-4 h-4" />
          支持 Markdown
        </div>
        <button
          class="btn btn-primary btn-xs"
          :disabled="!prTitle.trim() || gitStore.loading"
          @click="handleCreatePR"
        >
          <span
            v-if="gitStore.loading"
            class="loading loading-spinner loading-xs"
          ></span>
          <BaseIcon v-else icon="ph--git-pull-request" class="w-4 h-4" />
          创建 Pull Request
        </button>
      </div>
    </div>

    <!-- Mode: Detail -->
    <div
      v-else-if="prMode === 'detail'"
      class="flex-1 flex flex-col overflow-hidden"
    >
      <!-- PR Header -->
      <div class="p-4 border-b border-base-300">
        <!-- 第一行：标题 + GitHub 按钮 -->
        <div class="flex items-start gap-3 mb-1">
          <h2 class="text-lg font-bold mt-0 mb-0 flex-1">
            {{ linkedPr?.title }}
            <span class="text-base-content/50 font-normal">
              #{{ linkedPr?.number }}
            </span>
          </h2>
          <button class="btn btn-sm btn-ghost" @click="openPrOnGitHub">
            <BaseIcon icon="ph--arrow-square-out" class="w-4 h-4" />
            在 GitHub 上查看
          </button>
        </div>
        <!-- 第二行：用户信息 + 分支 + Tabs -->
        <div class="flex items-center gap-2 text-sm text-base-content/70">
          <img
            :src="linkedPr?.user.avatar_url"
            class="w-5 h-5 rounded-full m-0!"
            :alt="linkedPr?.user.login"
          />
          <span>{{ linkedPr?.user.login }}</span>
          <span>•</span>
          <span>{{ linkedPr?.head.ref }} → {{ linkedPr?.base.ref }}</span>
          <div class="flex-1"></div>
          <!-- Tabs (DaisyUI tabs-border 样式，与主面板一致) -->
          <div role="tablist" class="tabs tabs-border tabs-xs">
            <a
              role="tab"
              class="tab no-underline"
              :class="{ 'tab-active': activeDetailTab === 'conversation' }"
              @click="activeDetailTab = 'conversation'"
            >
              对话
            </a>
            <a
              role="tab"
              class="tab no-underline"
              :class="{ 'tab-active': activeDetailTab === 'files' }"
              @click="activeDetailTab = 'files'"
            >
              文件 ({{ prFiles.length }})
            </a>
          </div>
        </div>
      </div>

      <!-- Tab Content -->
      <div class="flex-1 flex overflow-y-auto">
        <!-- Conversation Tab -->
        <div v-if="activeDetailTab === 'conversation'" class="p-4 w-full">
          <div>
            <!-- PR Description Card -->
            <div
              v-if="linkedPr?.body"
              class="card bg-base-100 shadow-sm border border-base-300 mb-4"
            >
              <div class="card-body p-4">
                <div class="flex items-center gap-2">
                  <img
                    :src="linkedPr?.user.avatar_url"
                    class="w-6 h-6 rounded-full m-0!"
                  />
                  <span class="font-semibold text-sm">
                    {{ linkedPr?.user.login }}
                  </span>
                  <span class="text-xs text-base-content/50">
                    commented
                    {{
                      linkedPr?.created_at
                        ? formatTimeAgo(linkedPr.created_at)
                        : ""
                    }}
                  </span>
                  <div class="flex-1"></div>
                  <span
                    v-if="
                      getAuthorAssociationBadge(linkedPr?.author_association)
                    "
                    class="badge badge-sm badge-outline text-xs text-base-content/70"
                  >
                    {{
                      getAuthorAssociationBadge(linkedPr?.author_association)
                    }}
                  </span>
                  <button
                    class="btn btn-ghost btn-xs btn-circle"
                    @click="openMenu($event, 'pr-desc')"
                  >
                    <BaseIcon icon="ph--dots-three" class="w-4 h-4" />
                  </button>
                </div>
                <div
                  v-if="editingCommentId === -1"
                  class="mt-2 border border-base-300 rounded-md bg-base-100"
                >
                  <MdEditor
                    v-model="editingContent"
                    placeholder="Describe your changes..."
                    class="h-64 border-b border-base-200"
                    @uploadImg="uploadFiles"
                  />
                  <div class="flex justify-end gap-2 p-2 bg-base-200/50">
                    <button
                      class="btn btn-xs btn-outline border-base-content/30"
                      @click="cancelEdit"
                    >
                      取消
                    </button>
                    <button
                      class="btn btn-xs btn-primary"
                      @click="saveEdit"
                      :disabled="!editingContent.trim()"
                    >
                      更新描述
                    </button>
                  </div>
                </div>
                <MarkdownRenderer
                  v-else
                  :content="linkedPr?.body || ''"
                  class="text-sm"
                />
              </div>
            </div>

            <!-- Grouped Timeline: 评论卡片与动态时间轴交替显示 -->
            <template v-for="(group, gIdx) in groupedTimeline" :key="gIdx">
              <!-- 评论卡片 -->
              <BaseCard
                v-if="group.type === 'comment'"
                padding="sm"
                class="mb-4 relative"
              >
                <div>
                  <!-- 删除 Loading 覆盖层 -->
                  <div
                    v-if="deletingCommentId === group.event.id"
                    class="absolute inset-0 bg-base-100/80 flex items-center justify-center z-10 rounded-lg"
                  >
                    <span class="loading loading-spinner loading-md"></span>
                    <span class="ml-2 text-sm">删除中...</span>
                  </div>
                  <!-- Review Comment Context -->
                  <div
                    v-if="group.event.event === 'line-commented'"
                    class="rounded-md mb-3 border border-base-300 text-xs overflow-hidden bg-base-100"
                  >
                    <div
                      class="bg-base-200/50 px-3 py-2 border-b border-base-200 flex items-center justify-between"
                    >
                      <div
                        class="flex items-center gap-2 cursor-pointer hover:underline text-base-content/80 font-semibold"
                        @click="
                          activeDetailTab = 'files';
                          handleSelectPrFile({ filename: group.event.path });
                        "
                      >
                        <BaseIcon
                          icon="ph--file-code"
                          class="w-3.5 h-3.5 text-base-content/70"
                        />
                        <span class="font-mono">{{ group.event.path }}</span>
                      </div>
                      <span class="text-base-content/50">{{
                        formatCommentRange(group.event)
                      }}</span>
                    </div>
                    <DiffSnippet
                      v-if="group.event.diff_hunk"
                      :diff-hunk="group.event.diff_hunk"
                      :line="(group.event as any).line"
                      :start-line="(group.event as any).start_line"
                      :original-line="(group.event as any).original_line"
                      :original-start-line="
                        (group.event as any).original_start_line
                      "
                      :side="(group.event as any).side"
                      :start-side="(group.event as any).start_side"
                    />
                  </div>

                  <div class="flex items-center gap-2">
                    <img
                      :src="
                        group.event.user?.avatar_url ||
                        group.event.actor?.avatar_url
                      "
                      class="w-5 h-5 rounded-full m-0!"
                    />
                    <span class="font-semibold text-sm">
                      {{ group.event.user?.login || group.event.actor?.login }}
                    </span>
                    <span class="text-xs text-base-content/50">
                      commented
                      {{ formatTimeAgo(group.event.created_at) }}
                    </span>
                    <div class="flex-1"></div>
                    <span
                      v-if="
                        getAuthorAssociationBadge(
                          group.event.author_association,
                        )
                      "
                      class="badge badge-sm badge-outline text-xs text-base-content/70"
                    >
                      {{
                        getAuthorAssociationBadge(
                          group.event.author_association,
                        )
                      }}
                    </span>
                    <span
                      v-if="
                        (group.event.user?.login ||
                          group.event.actor?.login) === linkedPr?.user.login
                      "
                      class="badge badge-sm badge-outline text-xs text-base-content/70"
                    >
                      Author
                    </span>
                    <button
                      class="btn btn-ghost btn-xs btn-circle"
                      @click="
                        openMenu(
                          $event,
                          group.event.event === 'line-commented'
                            ? 'review-comment'
                            : 'comment',
                          group.event.id,
                        )
                      "
                    >
                      <BaseIcon icon="ph--dots-three" class="w-4 h-4" />
                    </button>
                  </div>
                  <div
                    v-if="editingCommentId === group.event.id"
                    class="mt-2 border border-base-300 rounded-md bg-base-100"
                  >
                    <MdEditor
                      v-model="editingContent"
                      placeholder="Leave a comment"
                      class="h-64 border-b border-base-200"
                      @uploadImg="uploadFiles"
                      :suggestion-original-text="
                        extractOriginalCodeFromComment(group.event) || ''
                      "
                      :suggestion-start-line="
                        extractStartLineFromComment(group.event)
                      "
                    />
                    <div class="flex justify-end gap-2 p-2 bg-base-200/50">
                      <button
                        class="btn btn-xs btn-outline border-base-content/30"
                        @click="cancelEdit"
                      >
                        取消
                      </button>
                      <button
                        class="btn btn-xs btn-primary"
                        @click="saveEdit"
                        :disabled="!editingContent.trim()"
                      >
                        更新评论
                      </button>
                    </div>
                  </div>
                  <template v-else>
                    <ReviewCommentRenderer
                      v-if="group.event.body"
                      :content="group.event.body"
                      :diff-hunk="group.event.diff_hunk"
                      :start-line="
                        (group.event as any).start_line ??
                        (group.event as any).original_start_line
                      "
                      :end-line="
                        (group.event as any).line ??
                        (group.event as any).original_line
                      "
                      class="text-sm"
                      @apply-suggestion="
                        (code, msg) =>
                          handleApplySuggestion(code, group.event, msg)
                      "
                    />
                    <div v-else class="text-sm text-base-content/50 italic">
                      （无内容）
                    </div>
                  </template>

                  <!-- Replies (Nested Comments for Threaded View) -->
                  <div
                    v-if="
                      group.event.comments && group.event.comments.length > 0
                    "
                    class="mt-3 pl-4 border-l-2 border-base-200 flex flex-col gap-3"
                  >
                    <div
                      v-for="reply in group.event.comments"
                      :key="reply.id"
                      class="relative"
                    >
                      <!-- File Path Context for Root Comments -->
                      <div
                        v-if="!asAny(reply).in_reply_to_id && asAny(reply).path"
                        class="text-[10px] font-mono text-base-content/50 mb-1 flex items-center gap-1"
                      >
                        <BaseIcon icon="ph--file-code" class="w-3 h-3" />
                        {{ asAny(reply).path }}
                      </div>

                      <!-- Reply Header -->
                      <div class="flex items-center gap-2 mb-1">
                        <img
                          :src="
                            reply.user?.avatar_url || reply.actor?.avatar_url
                          "
                          class="w-4 h-4 rounded-full"
                        />
                        <span
                          class="font-semibold text-xs text-base-content/80"
                        >
                          {{ reply.user?.login || reply.actor?.login }}
                        </span>
                        <span class="text-xs text-base-content/40">
                          {{ formatTimeAgo(reply.created_at) }}
                        </span>
                        <div class="flex-1"></div>
                        <div class="flex items-center gap-1">
                          <span
                            v-if="
                              getAuthorAssociationBadge(
                                reply.author_association,
                              )
                            "
                            class="badge badge-xs badge-outline text-[10px] text-base-content/60"
                          >
                            {{
                              getAuthorAssociationBadge(
                                reply.author_association,
                              )
                            }}
                          </span>
                          <span
                            v-if="
                              (reply.user?.login || reply.actor?.login) ===
                              linkedPr?.user.login
                            "
                            class="badge badge-xs badge-outline text-[10px] text-base-content/60"
                          >
                            Author
                          </span>
                          <button
                            class="btn btn-ghost btn-xs btn-circle h-5 w-5 min-h-0"
                            @click="
                              openMenu($event, 'review-comment', reply.id)
                            "
                          >
                            <BaseIcon
                              icon="ph--dots-three"
                              class="w-3.5 h-3.5 text-base-content/50"
                            />
                          </button>
                        </div>
                      </div>

                      <!-- Reply Body -->
                      <div
                        v-if="editingCommentId === reply.id"
                        class="mt-1 border border-base-300 rounded-md bg-base-100"
                      >
                        <MdEditor
                          v-model="editingContent"
                          placeholder="Edit reply..."
                          class="min-h-[80px] border-b border-base-200"
                          @uploadImg="handleUploadImg"
                          :suggestion-original-text="
                            extractOriginalCodeFromComment(group.event) || ''
                          "
                          :suggestion-start-line="
                            extractStartLineFromComment(group.event)
                          "
                        />
                        <div class="flex justify-end gap-2 p-2 bg-base-200/50">
                          <button
                            class="btn btn-xs btn-outline border-base-content/30"
                            @click="cancelEdit"
                          >
                            取消
                          </button>
                          <button
                            class="btn btn-xs btn-primary"
                            @click="saveEdit"
                            :disabled="!editingContent.trim()"
                          >
                            更新回复
                          </button>
                        </div>
                      </div>
                      <ReviewCommentRenderer
                        v-else
                        :content="reply.body || ''"
                        :diff-hunk="group.event.diff_hunk"
                        :start-line="
                          (group.event as any).start_line ??
                          (group.event as any).original_start_line
                        "
                        :end-line="
                          (group.event as any).line ??
                          (group.event as any).original_line
                        "
                        class="text-sm"
                        @apply-suggestion="
                          (code, msg) =>
                            handleApplySuggestion(
                              code,
                              {
                                ...reply,
                                path: (group.event as any).path,
                                line: (group.event as any).line,
                                original_line: (group.event as any)
                                  .original_line,
                                start_line: (group.event as any).start_line,
                                original_start_line: (group.event as any)
                                  .original_start_line,
                              },
                              msg,
                            )
                        "
                      />
                    </div>
                  </div>

                  <!-- Reply Input for Thread -->
                  <div class="mt-3 pl-4 border-l-2 border-base-200 not-prose">
                    <div
                      v-if="replyingCommentId === group.event.id"
                      class="border border-base-300 rounded-md bg-base-100"
                    >
                      <MdEditor
                        v-model="replyingContent"
                        placeholder="输入回复内容..."
                        class="min-h-[80px] border-b border-base-200"
                        @uploadImg="handleUploadImg"
                        :suggestion-original-text="
                          extractOriginalCodeFromComment(group.event) || ''
                        "
                        :suggestion-start-line="
                          extractStartLineFromComment(group.event)
                        "
                      />
                      <div class="flex justify-end gap-2 p-2 bg-base-200/50">
                        <button
                          class="btn btn-xs btn-outline border-base-content/30"
                          @click="cancelReply"
                          :disabled="replyingSending"
                        >
                          取消
                        </button>
                        <button
                          class="btn btn-xs btn-primary"
                          @click="sendReply(group.event.id)"
                          :disabled="!replyingContent.trim() || replyingSending"
                        >
                          <span
                            v-if="replyingSending"
                            class="loading loading-spinner loading-xs"
                          ></span>
                          {{ replyingSending ? "发送中..." : "发送回复" }}
                        </button>
                      </div>
                    </div>
                    <div
                      v-else
                      @click="
                        startReply(group.event.id, group.event.body || '')
                      "
                      class="cursor-text text-xs text-base-content/50 border-[1.5px] border-base-300 rounded-md px-2 py-1.5 hover:bg-base-200/50 transition-colors flex items-center gap-2"
                    >
                      <img
                        :src="projectStore.currentUserAvatar || ''"
                        class="w-4 h-4 rounded-full opacity-70"
                      />
                      <span>回复...</span>
                    </div>
                  </div>
                </div>
              </BaseCard>

              <!-- 动态时间轴 -->
              <ul
                v-else-if="group.type === 'activities'"
                class="timeline timeline-vertical timeline-compact timeline-snap-icon w-full mb-4 not-prose"
              >
                <li
                  v-for="(event, eIdx) in group.events"
                  :key="event.id"
                  :class="{ 'opacity-60': event.event === 'committed' }"
                >
                  <hr v-if="eIdx !== 0" class="bg-base-300" />

                  <div class="timeline-middle">
                    <div
                      class="w-6 h-6 rounded-full flex items-center justify-center ring-4 ring-base-100 z-10"
                      :class="getEventColor(event.event)"
                    >
                      <BaseIcon
                        :icon="getEventIcon(event.event)"
                        class="w-3.5 h-3.5"
                      />
                    </div>
                  </div>

                  <div class="timeline-end row-start-2! m-0 p-0 pl-2 w-full">
                    <div class="text-sm">
                      <!-- Commits -->
                      <div
                        v-if="event.event === 'committed'"
                        class="flex items-center gap-2"
                      >
                        <span class="font-mono text-xs text-base-content/70">{{
                          event.sha?.substring(0, 7)
                        }}</span>
                        <span class="break-all whitespace-pre-wrap flex-1">{{
                          event.message
                        }}</span>
                      </div>
                      <!-- Labeled -->
                      <div
                        v-else-if="event.event === 'labeled'"
                        class="flex items-center gap-1 flex-wrap"
                      >
                        <span class="font-semibold">{{
                          event.actor?.login
                        }}</span>
                        <span>添加了</span>
                        <span
                          class="px-2 py-0.5 rounded-full text-xs font-medium"
                          :style="{
                            backgroundColor: '#' + event.label?.color,
                            color: getLabelTextColor('#' + event.label?.color),
                          }"
                          >{{ event.label?.name }}</span
                        >
                        <span>标签</span>
                        <span class="text-xs text-base-content/50 ml-1">{{
                          new Date(event.created_at).toLocaleString()
                        }}</span>
                      </div>
                      <!-- Unlabeled -->
                      <div
                        v-else-if="event.event === 'unlabeled'"
                        class="flex items-center gap-1 flex-wrap"
                      >
                        <span class="font-semibold">{{
                          event.actor?.login
                        }}</span>
                        <span>移除了</span>
                        <span
                          class="px-2 py-0.5 rounded-full text-xs font-medium bg-base-200 text-base-content/70 line-through opacity-70"
                          >{{ event.label?.name }}</span
                        >
                        <span>标签</span>
                        <span class="text-xs text-base-content/50 ml-1">{{
                          new Date(event.created_at).toLocaleString()
                        }}</span>
                      </div>
                      <!-- Assigned -->
                      <div
                        v-else-if="event.event === 'assigned'"
                        class="flex items-center gap-1"
                      >
                        <span class="font-semibold">{{
                          event.actor?.login
                        }}</span>
                        <span>分配给</span>
                        <span class="font-semibold">{{
                          event.assignee?.login
                        }}</span>
                        <span class="text-xs text-base-content/50 ml-1">{{
                          new Date(event.created_at).toLocaleString()
                        }}</span>
                      </div>
                      <!-- Unassigned -->
                      <div
                        v-else-if="event.event === 'unassigned'"
                        class="flex items-center gap-1"
                      >
                        <span class="font-semibold">{{
                          event.actor?.login
                        }}</span>
                        <span>取消分配</span>
                        <span class="font-semibold">{{
                          event.assignee?.login
                        }}</span>
                        <span class="text-xs text-base-content/50 ml-1">{{
                          new Date(event.created_at).toLocaleString()
                        }}</span>
                      </div>
                      <!-- Merged -->
                      <div
                        v-else-if="event.event === 'merged'"
                        class="flex items-center gap-1"
                      >
                        <span class="font-semibold">{{
                          event.actor?.login
                        }}</span>
                        <span>合并了提交</span>
                        <span
                          class="font-mono text-xs bg-base-200 px-1 rounded"
                          >{{ event.commit_id?.substring(0, 7) }}</span
                        >
                        <span>到</span>
                        <span
                          class="font-mono text-xs bg-base-200 px-1 rounded"
                          >{{ linkedPr?.base.ref }}</span
                        >
                        <span class="text-xs text-base-content/50 ml-1">{{
                          new Date(event.created_at).toLocaleString()
                        }}</span>
                      </div>
                      <!-- Reviewed -->
                      <div
                        v-else-if="event.event === 'reviewed'"
                        class="flex flex-col gap-2"
                      >
                        <div class="flex items-center gap-1">
                          <span class="font-semibold">{{
                            event.actor?.login
                          }}</span>
                          <span>reviewed</span>
                          <span
                            class="badge badge-xs font-semibold uppercase"
                            :class="{
                              'badge-success text-success-content':
                                event.state === 'approved',
                              'badge-error text-error-content':
                                event.state === 'changes_requested',
                              'badge-ghost': event.state === 'commented',
                            }"
                          >
                            {{ event.state?.replace(/_/g, " ") }}
                          </span>
                          <span class="text-xs text-base-content/50 ml-1">{{
                            event.submitted_at
                              ? new Date(event.submitted_at).toLocaleString()
                              : event.created_at
                                ? new Date(event.created_at).toLocaleString()
                                : ""
                          }}</span>
                        </div>
                        <div
                          v-if="event.body"
                          class="p-3 bg-base-200/50 rounded-md text-sm border border-base-300"
                        >
                          <MarkdownRenderer :content="event.body" />
                        </div>

                        <!-- Nested Review Comments -->
                        <!-- Nested Review Comments -->
                        <div
                          v-if="event.threads && event.threads.length > 0"
                          class="flex flex-col gap-3 mt-2"
                        >
                          <div
                            v-for="thread in event.threads"
                            :key="thread.root.id"
                            class="bg-base-100 border border-base-300 rounded-lg overflow-hidden text-sm relative"
                          >
                            <!-- --- ROOT COMMENT --- -->
                            <!-- File Context Header -->
                            <div
                              class="bg-base-200/50 px-3 py-2 border-b border-base-200 flex items-center justify-between text-xs transition-colors"
                              :class="{
                                'cursor-pointer hover:bg-base-200': (
                                  thread as any
                                ).isResolved,
                              }"
                              @click="
                                (thread as any).isResolved &&
                                toggleThread(thread.root.id)
                              "
                            >
                              <div
                                class="flex items-center gap-1 cursor-pointer hover:underline text-base-content/80 truncate mr-2"
                                @click.stop="
                                  activeDetailTab = 'files';
                                  handleSelectPrFile({
                                    filename: thread.root.path,
                                  });
                                "
                              >
                                <BaseIcon
                                  icon="ph--file-code"
                                  size="xs"
                                  class="text-base-content/70 shrink-0"
                                />
                                <span
                                  class="font-mono font-semibold truncate"
                                  >{{ thread.root.path }}</span
                                >
                                <span
                                  v-if="(thread as any).isResolved"
                                  class="badge badge-xs badge-outline text-[10px] text-base-content/70 ml-2 gap-1"
                                >
                                  已解决
                                </span>
                              </div>
                              <div class="flex items-center gap-2 shrink-0">
                                <span class="text-base-content/50">{{
                                  formatCommentRange(thread.root)
                                }}</span>
                                <span
                                  v-if="
                                    getAuthorAssociationBadge(
                                      thread.root.author_association,
                                    )
                                  "
                                  class="badge badge-xs badge-outline text-[10px] text-base-content/70"
                                >
                                  {{
                                    getAuthorAssociationBadge(
                                      thread.root.author_association,
                                    )
                                  }}
                                </span>
                                <span
                                  v-if="
                                    (thread.root.user?.login ||
                                      thread.root.actor?.login) ===
                                    linkedPr?.user.login
                                  "
                                  class="badge badge-xs badge-outline text-[10px] text-base-content/70"
                                >
                                  Author
                                </span>
                                <button
                                  class="btn btn-ghost btn-xs px-1.5 h-6 min-h-0 text-base-content/50 hover:bg-base-200"
                                  @click.stop="
                                    openMenu(
                                      $event,
                                      'review-comment',
                                      thread.root.id,
                                    )
                                  "
                                >
                                  <BaseIcon
                                    icon="ph--dots-three"
                                    size="sm"
                                    class="text-base-content/50"
                                  />
                                </button>
                              </div>
                            </div>

                            <div
                              v-show="
                                !(thread as any).isResolved ||
                                expandedThreads.has(thread.root.id)
                              "
                            >
                              <div class="border-b border-base-200">
                                <DiffSnippet
                                  v-if="thread.root.diff_hunk"
                                  :diff-hunk="thread.root.diff_hunk"
                                  :line="(thread.root as any).line"
                                  :start-line="(thread.root as any).start_line"
                                  :original-line="
                                    (thread.root as any).original_line
                                  "
                                  :original-start-line="
                                    (thread.root as any).original_start_line
                                  "
                                  :side="(thread.root as any).side"
                                  :start-side="(thread.root as any).start_side"
                                />
                              </div>

                              <!-- Root Comment Body -->
                              <div
                                class="flex items-center gap-2 mb-2 px-3 pt-1"
                              >
                                <div class="flex items-center gap-2">
                                  <img
                                    :src="
                                      thread.root.user?.avatar_url ||
                                      thread.root.actor?.avatar_url
                                    "
                                    class="w-5 h-5 rounded-full"
                                  />
                                  <span class="font-semibold text-xs">
                                    {{
                                      thread.root.user?.login ||
                                      thread.root.actor?.login
                                    }}
                                  </span>
                                  <span class="text-xs text-base-content/50">
                                    {{ formatTimeAgo(thread.root.created_at) }}
                                  </span>
                                </div>
                              </div>

                              <div
                                v-if="editingCommentId === thread.root.id"
                                class="px-3"
                              >
                                <MdEditor
                                  v-model="editingContent"
                                  placeholder="编辑评论..."
                                  class="min-h-[100px] mb-2"
                                  :enable-suggestion="
                                    !!(
                                      thread.root.path &&
                                      (thread.root.line ||
                                        thread.root.original_line)
                                    )
                                  "
                                  :suggestion-original-text="
                                    extractOriginalCodeFromComment(
                                      thread.root,
                                    ) || ''
                                  "
                                  @insert-suggestion="
                                    insertEditSuggestionCode(thread.root)
                                  "
                                />
                                <div
                                  class="flex justify-end gap-2 p-2 bg-base-200/50"
                                >
                                  <button
                                    class="btn btn-xs btn-outline border-base-content/30"
                                    @click="cancelEdit"
                                  >
                                    取消
                                  </button>
                                  <button
                                    class="btn btn-xs btn-primary"
                                    @click="saveEdit"
                                    :disabled="!editingContent.trim()"
                                  >
                                    更新评论
                                  </button>
                                </div>
                              </div>
                              <div v-else class="px-3 pb-2">
                                <ReviewCommentRenderer
                                  :content="thread.root.body || ''"
                                  :diff-hunk="thread.root.diff_hunk"
                                  :start-line="
                                    thread.root.start_line ??
                                    thread.root.original_start_line
                                  "
                                  :end-line="
                                    thread.root.line ??
                                    thread.root.original_line
                                  "
                                  @apply-suggestion="
                                    (code, msg) =>
                                      handleApplySuggestion(
                                        code,
                                        thread.root,
                                        msg,
                                      )
                                  "
                                />
                              </div>

                              <!-- --- REPLIES --- -->
                              <div
                                v-if="
                                  thread.replies && thread.replies.length > 0
                                "
                                class="pl-4 border-l-2 border-base-200 flex flex-col gap-3 mx-3 mb-3 mt-1"
                              >
                                <div
                                  v-for="reply in thread.replies"
                                  :key="reply.id"
                                  class="relative"
                                >
                                  <div class="flex items-center gap-2 mb-1">
                                    <img
                                      :src="
                                        reply.user?.avatar_url ||
                                        reply.actor?.avatar_url
                                      "
                                      class="w-4 h-4 rounded-full"
                                    />
                                    <span
                                      class="font-semibold text-xs text-base-content/80"
                                    >
                                      {{
                                        reply.user?.login || reply.actor?.login
                                      }}
                                    </span>
                                    <span class="text-xs text-base-content/40">
                                      {{ formatTimeAgo(reply.created_at) }}
                                    </span>
                                    <div class="flex-1"></div>
                                    <div class="flex items-center gap-1">
                                      <span
                                        v-if="
                                          getAuthorAssociationBadge(
                                            reply.author_association,
                                          )
                                        "
                                        class="badge badge-xs badge-outline text-[10px] text-base-content/70"
                                      >
                                        {{
                                          getAuthorAssociationBadge(
                                            reply.author_association,
                                          )
                                        }}
                                      </span>
                                      <span
                                        v-if="
                                          (reply.user?.login ||
                                            reply.actor?.login) ===
                                          linkedPr?.user.login
                                        "
                                        class="badge badge-xs badge-outline text-[10px] text-base-content/60"
                                      >
                                        Author
                                      </span>
                                      <button
                                        class="btn btn-ghost btn-xs btn-circle h-5 w-5 min-h-0"
                                        @click="
                                          openMenu(
                                            $event,
                                            'review-comment',
                                            reply.id,
                                          )
                                        "
                                      >
                                        <BaseIcon
                                          icon="ph--dots-three"
                                          class="w-3.5 h-3.5 text-base-content/50"
                                        />
                                      </button>
                                    </div>
                                  </div>
                                  <div
                                    v-if="editingCommentId === reply.id"
                                    class="mt-1 border border-base-300 rounded-md bg-base-100"
                                  >
                                    <MdEditor
                                      v-model="editingContent"
                                      placeholder="编辑回复..."
                                      class="min-h-[80px] border-b border-base-200"
                                      @uploadImg="handleUploadImg"
                                      :enable-suggestion="
                                        !!(
                                          thread.root.path &&
                                          (thread.root.line ||
                                            thread.root.original_line)
                                        )
                                      "
                                      @insert-suggestion="
                                        insertEditSuggestionCode(thread.root)
                                      "
                                    />
                                    <div
                                      class="flex justify-end gap-2 p-2 bg-base-200/50"
                                    >
                                      <button
                                        class="btn btn-xs btn-outline border-base-content/30"
                                        @click="cancelEdit"
                                      >
                                        取消
                                      </button>
                                      <button
                                        class="btn btn-xs btn-primary"
                                        @click="saveEdit"
                                        :disabled="!editingContent.trim()"
                                      >
                                        更新回复
                                      </button>
                                    </div>
                                  </div>
                                  <ReviewCommentRenderer
                                    v-else
                                    :content="reply.body || ''"
                                    :diff-hunk="
                                      reply.diff_hunk || thread.root.diff_hunk
                                    "
                                    :start-line="
                                      reply.start_line ??
                                      reply.original_start_line ??
                                      thread.root.start_line ??
                                      thread.root.original_start_line
                                    "
                                    :end-line="
                                      reply.line ??
                                      reply.original_line ??
                                      thread.root.line ??
                                      thread.root.original_line
                                    "
                                    class="text-sm pb-2"
                                    @apply-suggestion="
                                      (code, msg) =>
                                        handleApplySuggestion(code, reply, msg)
                                    "
                                  />
                                </div>
                              </div>

                              <!-- --- REPLY ACTION --- -->
                              <div
                                class="mt-3 pl-4 border-l-2 border-base-200 mx-3 mb-3"
                              >
                                <div
                                  v-if="replyingCommentId === thread.root.id"
                                  class="border border-base-300 rounded-md bg-base-100"
                                >
                                  <MdEditor
                                    v-model="replyingContent"
                                    placeholder="输入回复内容..."
                                    class="min-h-[80px] border-b border-base-200"
                                    @uploadImg="handleUploadImg"
                                    :enable-suggestion="
                                      !!(
                                        thread.root.path &&
                                        (thread.root.line ||
                                          thread.root.original_line)
                                      )
                                    "
                                    :suggestion-original-text="
                                      extractOriginalCodeFromComment(
                                        thread.root,
                                      ) || ''
                                    "
                                    @insert-suggestion="
                                      insertSuggestionCode(thread.root)
                                    "
                                  />
                                  <div
                                    class="flex justify-end gap-2 p-2 bg-base-200/50"
                                  >
                                    <button
                                      class="btn btn-xs btn-outline border-base-content/30"
                                      @click="cancelReply"
                                      :disabled="replyingSending"
                                    >
                                      取消
                                    </button>
                                    <button
                                      class="btn btn-xs btn-primary"
                                      @click="sendReply(thread.root.id)"
                                      :disabled="
                                        !replyingContent.trim() ||
                                        replyingSending
                                      "
                                    >
                                      <span
                                        v-if="replyingSending"
                                        class="loading loading-spinner loading-xs"
                                      ></span>
                                      {{
                                        replyingSending
                                          ? "发送中..."
                                          : "发送回复"
                                      }}
                                    </button>
                                  </div>
                                </div>
                                <div v-else class="flex items-center gap-2">
                                  <div
                                    @click="
                                      startReply(
                                        thread.root.id,
                                        thread.root.body || '',
                                      )
                                    "
                                    class="flex-1 cursor-text text-xs text-base-content/50 border-[1.5px] border-base-300 rounded-md px-2 py-1.5 hover:bg-base-200/50 transition-colors flex items-center gap-2"
                                  >
                                    <img
                                      :src="
                                        projectStore.currentUserAvatar || ''
                                      "
                                      class="w-4 h-4 rounded-full opacity-70"
                                    />
                                    <span>回复...</span>
                                  </div>
                                  <button
                                    v-if="!(thread as any).isResolved"
                                    class="btn btn-xs btn-outline border-base-content/30 shrink-0"
                                    @click="handleResolveThread(thread.root)"
                                    :disabled="
                                      resolvingThreads.has(thread.root.id)
                                    "
                                  >
                                    <span
                                      v-if="
                                        resolvingThreads.has(thread.root.id)
                                      "
                                      class="loading loading-spinner w-3 h-3"
                                    ></span>
                                    <BaseIcon
                                      v-else
                                      size="sm"
                                      icon="ph--check-circle"
                                    />
                                    标记为已解决
                                  </button>
                                  <button
                                    v-else
                                    class="btn btn-xs btn-outline border-base-content/20 text-base-content/40 shrink-0 cursor-not-allowed"
                                    disabled
                                  >
                                    <BaseIcon
                                      size="sm"
                                      icon="ph--check-circle-fill"
                                    />
                                    已解决
                                  </button>
                                </div>
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>
                      <!-- Default -->
                      <div v-else class="flex items-center gap-1">
                        <span class="font-semibold">{{
                          event.actor?.login
                        }}</span>
                        <span>{{ event.event.replace("_", " ") }}</span>
                        <span class="text-xs text-base-content/50 ml-1">{{
                          new Date(event.created_at).toLocaleString()
                        }}</span>
                      </div>
                    </div>
                  </div>

                  <hr
                    v-if="eIdx !== group.events.length - 1"
                    class="bg-base-300"
                  />
                </li>
              </ul>
            </template>
          </div>

          <div
            v-if="!linkedPr?.body && prTimeline.length === 0"
            class="text-center text-base-content/50 py-8"
          >
            暂无评论或描述
          </div>

          <!-- Deployment Status -->
          <BaseCard v-if="linkedPr?.state === 'open'" padding="md" class="mb-4">
            <div class="flex flex-row items-center gap-3">
              <BaseIcon
                icon="ph--rocket-launch"
                class="w-5 h-5 text-base-content/50"
              />
              <div>
                <div class="font-medium">该分支尚未部署</div>
                <div class="text-xs text-base-content/50">暂无部署记录</div>
              </div>
            </div>
          </BaseCard>

          <!-- Merge Status (Read-only) -->
          <BaseCard v-if="linkedPr?.state === 'open'" padding="md" class="mb-4">
            <div class="flex items-center gap-3">
              <div
                v-if="linkedPr?.mergeable !== false"
                class="w-8 h-8 rounded-full bg-success/20 flex items-center justify-center text-success"
              >
                <BaseIcon icon="ph--check" class="w-5 h-5" />
              </div>
              <div
                v-else
                class="w-8 h-8 rounded-full bg-error/20 flex items-center justify-center text-error"
              >
                <BaseIcon icon="ph--x" class="w-5 h-5" />
              </div>
              <div>
                <div class="font-medium">
                  {{
                    linkedPr?.mergeable !== false
                      ? "与基础分支无冲突"
                      : "存在冲突，需要先解决"
                  }}
                </div>
                <div
                  v-if="linkedPr?.mergeable !== false"
                  class="text-xs text-base-content/50"
                >
                  请在 GitHub 上合并此 PR
                </div>
              </div>
            </div>
          </BaseCard>

          <!-- Merged/Closed State -->
          <div
            v-else
            class="card border mb-4"
            :class="{
              'border-purple-200 bg-purple-50': linkedPr?.merged,
              'border-error-200 bg-error-50': !linkedPr?.merged,
            }"
          >
            <div class="card-body p-4 flex flex-row items-center gap-3">
              <div
                class="w-8 h-8 rounded-full flex items-center justify-center text-white"
                :class="linkedPr?.merged ? 'bg-purple-500' : 'bg-error'"
              >
                <BaseIcon
                  :icon="linkedPr?.merged ? 'ph--git-merge' : 'ph--x-circle'"
                  class="w-5 h-5"
                />
              </div>
              <div>
                <div class="font-medium">
                  {{
                    linkedPr?.merged
                      ? "Pull Request 已成功合并并关闭"
                      : "Pull Request 已关闭（未合并）"
                  }}
                </div>
              </div>
            </div>
          </div>

          <!-- Comment Box (简化版) -->
          <div class="space-y-2 pb-8">
            <MdEditor
              class="h-64"
              v-model="newComment"
              placeholder="输入评论..."
              :toolbars="[
                'bold',
                'italic',
                'code',
                'link',
                'unordered-list',
                'ordered-list',
              ]"
            />
            <div class="flex gap-2 justify-end">
              <button
                class="btn btn-xs btn-outline border-base-content/30"
                v-if="linkedPr?.state === 'open'"
                @click="handleClosePr"
                :disabled="commentSending"
              >
                关闭 PR
              </button>
              <button
                class="btn btn-xs btn-primary"
                @click="handleAddComment"
                :disabled="!newComment.trim() || commentSending"
              >
                <span
                  v-if="commentSending"
                  class="loading loading-spinner loading-xs"
                ></span>
                {{ commentSending ? "发送中..." : "发表评论" }}
              </button>
            </div>
          </div>
        </div>

        <!-- Files Tab (Split Layout like History) -->
        <div
          v-else-if="activeDetailTab === 'files'"
          class="flex-1 flex flex-col overflow-hidden"
        >
          <!-- Top: File Comment Editor (Conditional) -->
          <div
            v-if="selectedPrFile && fileCommentVisible"
            class="border-b border-base-300 bg-base-100 p-3 flex-none"
          >
            <MdEditor
              v-model="fileComment"
              language="zh-CN"
              :preview="true"
              :toolbars="[
                'bold',
                'italic',
                'strikeThrough',
                '-',
                'title',
                'quote',
                'unorderedList',
                'orderedList',
                '-',
                'codeRow',
                'code',
                'link',
                'image',
              ]"
              :footers="[]"
              noUploadImg
              class="h-64 mb-2"
              :enable-suggestion="!!diffCommentLines"
              :suggestion-original-text="fileCommentOriginalCode || ''"
              :suggestion-start-line="diffCommentLines?.startLine || 1"
              @insert-suggestion="insertFileCommentSuggestion"
            />
            <div class="flex items-center justify-between">
              <!-- Title Info (Left) -->
              <div class="flex items-center gap-2 overflow-hidden">
                <span class="text-xs font-semibold whitespace-nowrap">
                  {{ formattedCommentLinesText }}
                </span>
                <span class="text-xs text-base-content/50 truncate">
                  {{ selectedPrFile }}
                </span>
              </div>

              <!-- Buttons (Right) -->
              <div class="flex gap-2 flex-none ml-2">
                <button
                  class="btn btn-xs btn-outline border-base-content/30"
                  @click="fileCommentVisible = false"
                >
                  取消
                </button>
                <button
                  class="btn btn-xs btn-primary"
                  @click="handleAddFileComment"
                  :disabled="!fileComment.trim() || fileCommentSending"
                >
                  <span
                    v-if="fileCommentSending"
                    class="loading loading-spinner loading-xs"
                  ></span>
                  {{ fileCommentSending ? "发送中..." : "发表评论" }}
                </button>
              </div>
            </div>
          </div>

          <!-- Bottom: File List + Diff Viewer (Split) -->
          <div class="flex-1 flex overflow-hidden">
            <!-- Left: File List -->
            <div
              class="w-64 border-r border-base-300 bg-base-100 flex flex-col overflow-hidden"
            >
              <div
                class="p-2 bg-base-200 text-xs font-bold border-b border-base-300"
              >
                Changed Files ({{ prFiles.length }})
              </div>
              <div class="flex-1 overflow-y-auto">
                <div
                  v-for="file in prFiles"
                  :key="file.filename"
                  class="group px-3 py-2 text-xs border-b border-base-200 cursor-pointer hover:bg-base-200 flex items-center gap-1"
                  :class="{
                    'bg-primary/10 border-l-2 border-l-primary':
                      selectedPrFile === file.filename,
                  }"
                  @click="handleSelectPrFile(file)"
                >
                  <BaseIcon
                    :icon="getFileStatusIcon(file.status)"
                    class="w-3 h-3 flex-none"
                    :class="{
                      'text-success': file.status === 'added',
                      'text-error': file.status === 'removed',
                      'text-warning': file.status === 'modified',
                    }"
                  />
                  <span class="truncate flex-1 ml-1" :title="file.filename">
                    {{ file.filename }}
                  </span>

                  <!-- Comment Button -->
                  <div class="tooltip tooltip-left" data-tip="评论文件">
                    <button
                      class="btn btn-square btn-ghost btn-xs w-5 h-5 min-h-0 opacity-0 group-hover:opacity-100 transition-opacity"
                      @click.stop="handleOpenFileComment(file)"
                    >
                      <BaseIcon icon="ph--chat-text" class="w-3 h-3" />
                    </button>
                  </div>

                  <!-- Copy Button -->
                  <div class="tooltip tooltip-left" data-tip="复制文件名">
                    <button
                      class="btn btn-square btn-ghost btn-xs w-5 h-5 min-h-0 opacity-0 group-hover:opacity-100 transition-opacity"
                      @click.stop="copyPrFilename(file.filename)"
                    >
                      <BaseIcon icon="ph--copy" class="w-3 h-3" />
                    </button>
                  </div>

                  <span class="text-[10px] text-base-content/50 ml-1 flex-none">
                    +{{ file.additions }} -{{ file.deletions }}
                  </span>
                </div>
                <p
                  v-if="prFiles.length === 0"
                  class="text-center text-base-content/50 py-8 text-xs"
                >
                  无文件变更
                </p>
              </div>
            </div>

            <!-- Right: Diff Viewer -->
            <div class="flex-1 overflow-hidden relative min-h-0 flex flex-col">
              <div
                v-if="loadingPrFileDiff"
                class="absolute inset-0 flex items-center justify-center bg-base-100/50 z-10"
              >
                <span class="loading loading-spinner loading-md"></span>
              </div>
              <DiffViewer
                v-if="selectedPrFile"
                :original="prFileOriginal"
                :modified="prFileModified"
                :show-comments="true"
                @comment-lines="handleDiffComment"
              />
              <div
                v-else
                class="absolute inset-0 flex items-center justify-center text-base-content/50"
              >
                选择文件查看变更
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- Mode: Archived -->
    <div
      v-else-if="prMode === 'archived'"
      class="flex-1 flex items-center justify-center"
    >
      <div class="text-center max-w-md">
        <BaseIcon
          icon="ph--check-circle"
          class="w-20 h-20 mx-auto mb-4 text-success opacity-60"
        />
        <h2 class="text-xl font-bold mb-2">PR 已合并</h2>
        <p class="text-base-content/60 mb-4">
          {{ linkedPr?.title }} (#{{ linkedPr?.number }})
        </p>
        <p class="text-sm text-base-content/50 mb-6">
          该分支的任务已完成。建议切换到主分支并删除此工作分支。
        </p>
        <button class="btn btn-outline btn-sm" @click="openPrOnGitHub">
          <BaseIcon icon="ph--arrow-square-out" class="w-4 h-4" />
          在 GitHub 上查看
        </button>
      </div>
    </div>
    <!-- Shared Dropdown Menu -->
    <DropdownMenu
      :is-open="isMenuOpen"
      :trigger-element="activeMenuTarget"
      :modal="true"
      position="bottom-right"
      @update:is-open="(val) => !val && closeMenu()"
    >
      <MenuItem
        label="复制链接"
        icon="ph--link"
        @click="handleMenuAction('copy-link')"
      />
      <MenuItem
        label="引用回复"
        icon="ph--quotes"
        @click="handleMenuAction('quote-reply')"
      />
      <MenuItem
        label="在新 Issue 中引用"
        icon="ph--plus-circle"
        @click="handleMenuAction('reference-new-issue')"
      />
      <MenuItem
        label="编辑"
        icon="ph--pencil-simple"
        @click="handleMenuAction('edit')"
      />
      <MenuItem
        label="删除"
        icon="ph--trash"
        class="text-error"
        @click="handleMenuAction('delete')"
      />
    </DropdownMenu>
  </div>
</template>
