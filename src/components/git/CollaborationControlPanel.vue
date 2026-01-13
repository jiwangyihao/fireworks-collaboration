<script setup lang="ts">
import { ref, computed, onMounted, watch, nextTick } from "vue";
import { useGitStore } from "../../stores/git";
import { useToastStore } from "../../stores/toast";
import { join } from "@tauri-apps/api/path";
import BaseModal from "../BaseModal.vue";
import ConfirmModal from "../ConfirmModal.vue";
import BaseIcon from "../BaseIcon.vue";
import DiffViewer from "./DiffViewer.vue";

import { useWorkspaceStore } from "../../stores/workspace";
import { useProjectStore } from "../../stores/project";
import { open as shellOpen } from "@tauri-apps/plugin-shell";
import { invoke } from "@tauri-apps/api/core";
import ContextMenu from "../ContextMenu.vue";
import MenuItem from "../MenuItem.vue";
import SubMenu from "../SubMenu.vue";
import DropdownMenu from "../DropdownMenu.vue";
import { formatCommitMessage } from "../../utils/ai";

const gitStore = useGitStore();
const toast = useToastStore();

// Structured Commit Message
const COMMIT_TYPES = [
  "feat",
  "fix",
  "docs",
  "style",
  "refactor",
  "perf",
  "test",
  "build",
  "ci",
  "chore",
  "revert",
] as const;

const commitType = ref<string>("feat");
const commitScope = ref<string>("");
const commitSubject = ref<string>("");
const commitDetails = ref<string[]>([""]);
const commitTypeDropdownOpen = ref(false);
const commitTypeButtonRef = ref<HTMLElement | null>(null);
// UI State
const selectedFile = ref<string | null>(null);
const selectedFileStaged = ref<boolean>(false);
const originalContent = ref("");

// Discard confirmation modal state
const showDiscardConfirm = ref(false);
const discardFilePath = ref<string | null>(null);
const modifiedContent = ref("");
const syncing = ref(false);

// File context menu state
const fileContextMenuOpen = ref(false);
const fileContextMenuX = ref(0);
const fileContextMenuY = ref(0);
const contextMenuFile = ref<{ path: string; status: string } | null>(null);

// Commit context menu state
const commitContextMenuOpen = ref(false);
const commitContextMenuX = ref(0);
const commitContextMenuY = ref(0);
const contextMenuCommit = ref<any>(null);

// Changes file context menu state (for staged/unstaged files in Changes tab)
const changesContextMenuOpen = ref(false);
const changesContextMenuX = ref(0);
const changesContextMenuY = ref(0);
const changesContextMenuFile = ref<{
  path: string;
  status: string;
  _staged?: boolean;
} | null>(null);
const changesContextMenuFolders = ref<string[]>([]);

const openFileContextMenu = (
  event: MouseEvent,
  file: { path: string; status: string }
) => {
  event.preventDefault();
  contextMenuFile.value = file;
  fileContextMenuX.value = event.clientX;
  fileContextMenuY.value = event.clientY;
  fileContextMenuOpen.value = true;
  // Also select the file when right-clicking
  handleSelectCommitFile(file);
};

const showInExplorer = async () => {
  if (!contextMenuFile.value) return;
  fileContextMenuOpen.value = false;
  const wsStore = useWorkspaceStore();
  const root = wsStore.activeRoot;
  if (!root) return;

  try {
    if (!contextMenuFile.value.path) throw new Error("文件路径无效");
    const fullPath = await join(root, contextMenuFile.value.path);
    if (!fullPath) throw new Error("无法获取完整路径");

    // On Windows, use explorer.exe /select for reliable file selection
    // Normalize path separators to backslashes for Windows
    const winPath = fullPath.replace(/\//g, "\\");
    const { Command } = await import("@tauri-apps/plugin-shell");
    await Command.create("explorer", ["/select,", winPath]).execute();
  } catch (e: any) {
    console.error("Reveal Error:", e);
    toast.error(`打开失败: ${e.message || e}`);
  }
};

const copyFilePath = async () => {
  if (!contextMenuFile.value) return;
  fileContextMenuOpen.value = false;
  const wsStore = useWorkspaceStore();
  const root = wsStore.activeRoot;
  if (!root) return;

  try {
    const fullPath = await join(root, contextMenuFile.value.path);
    await navigator.clipboard.writeText(fullPath);
    toast.success("已复制完整路径");
  } catch (e) {
    toast.error("复制失败");
  }
};

const copyRelativeFilePath = async () => {
  if (!contextMenuFile.value) return;
  fileContextMenuOpen.value = false;
  try {
    await navigator.clipboard.writeText(contextMenuFile.value.path);
    toast.success("已复制相对路径");
  } catch (e) {
    toast.error("复制失败");
  }
};

const viewFileOnGitHub = async () => {
  if (!contextMenuFile.value || !gitStore.selectedCommit) return;
  fileContextMenuOpen.value = false;

  const sha = gitStore.selectedCommit.hash;
  const filePath = contextMenuFile.value.path;
  const projectStore = useProjectStore();

  // 1. Upstream
  if (projectStore.upstreamRepo?.html_url) {
    let url = projectStore.upstreamRepo.html_url;
    if (url.endsWith(".git")) url = url.slice(0, -4);
    // Simple joining for now, assuming standard github url
    const target = `${url}/blob/${sha}/${filePath}`;
    await shellOpen(target);
    return;
  }

  // 2. Fallback check origin or similar using existing utils if possible
  // For now simple alert if no upstream
  toast.error("未找到 GitHub 上游仓库配置 (Upstream)");
};

// Commit context menu handlers
const openCommitContextMenu = (event: MouseEvent, commit: any) => {
  event.preventDefault();
  contextMenuCommit.value = commit;
  commitContextMenuX.value = event.clientX;
  commitContextMenuY.value = event.clientY;
  commitContextMenuOpen.value = true;
  // Also select the commit when right-clicking
  gitStore.selectCommit(commit);
};

const copyCommitSha = async () => {
  if (!contextMenuCommit.value) return;
  commitContextMenuOpen.value = false;
  await navigator.clipboard.writeText(contextMenuCommit.value.hash);
  toast.success("已复制 SHA");
};

const copyShortSha = async () => {
  if (!contextMenuCommit.value) return;
  commitContextMenuOpen.value = false;
  await navigator.clipboard.writeText(
    contextMenuCommit.value.shortHash ||
      contextMenuCommit.value.hash.slice(0, 7)
  );
  toast.success("已复制短 SHA");
};

const checkoutCommit = async () => {
  if (!contextMenuCommit.value) return;
  commitContextMenuOpen.value = false;
  try {
    const { startGitCheckout } = await import("../../api/tasks");
    const wsStore = useWorkspaceStore();
    const root = wsStore.activeRoot;
    if (!root) throw new Error("未找到仓库路径");
    await startGitCheckout({
      dest: root,
      reference: contextMenuCommit.value.hash,
    });
    toast.success(
      `已检出到 ${contextMenuCommit.value.shortHash || contextMenuCommit.value.hash.slice(0, 7)}`
    );
    await gitStore.refresh();
  } catch (e: any) {
    toast.error(`检出失败: ${e.message || e}`);
  }
};

const resetToCommit = async () => {
  if (!contextMenuCommit.value) return;
  commitContextMenuOpen.value = false;
  const sha = contextMenuCommit.value.hash;
  const shortSha = contextMenuCommit.value.shortHash || sha.slice(0, 7);

  if (
    !confirm(
      `确定要将当前分支重置到 ${shortSha} 吗？\n警告：这将丢失所有未提交的更改 (Hard Reset)。`
    )
  ) {
    return;
  }

  try {
    const { startGitReset } = await import("../../api/tasks");
    const wsStore = useWorkspaceStore();
    const root = wsStore.activeRoot;
    if (!root) throw new Error("未找到仓库路径");
    await startGitReset({ dest: root, reference: sha, hard: true });
    toast.success(`已重置到 ${shortSha}`);
    await gitStore.refresh();
    await gitStore.loadHistory();
  } catch (e: any) {
    toast.error(`重置失败: ${e.message || e}`);
  }
};

const revertCommit = async () => {
  if (!contextMenuCommit.value) return;
  commitContextMenuOpen.value = false;
  const sha = contextMenuCommit.value.hash;
  const shortSha = contextMenuCommit.value.shortHash || sha.slice(0, 7);

  if (
    !confirm(
      `确定要撤销提交 ${shortSha} 吗？\n这将创建一个新的提交来撤销此更改。`
    )
  ) {
    return;
  }

  try {
    const { startGitRevert } = await import("../../api/tasks");
    const wsStore = useWorkspaceStore();
    const root = wsStore.activeRoot;
    if (!root) throw new Error("未找到仓库路径");
    await startGitRevert({ dest: root, commitHash: sha, autoCommit: true });
    toast.success(`已撤销提交 ${shortSha}`);
    await gitStore.refresh();
    await gitStore.loadHistory();
  } catch (e: any) {
    toast.error(`撤销失败: ${e.message || e}`);
  }
};

const viewCommitOnGitHub = async () => {
  if (!contextMenuCommit.value) return;
  commitContextMenuOpen.value = false;

  const projectStore = useProjectStore();
  const sha = contextMenuCommit.value.hash;

  if (projectStore.upstreamRepo?.html_url) {
    let url = projectStore.upstreamRepo.html_url;
    if (url.endsWith(".git")) url = url.slice(0, -4);
    const target = `${url}/commit/${sha}`;
    await shellOpen(target);
    return;
  }

  toast.error("未找到 GitHub 上游仓库配置");
};

// Changes file context menu handlers
const openChangesContextMenu = (
  event: MouseEvent,
  file: { path: string; status: string; _staged?: boolean }
) => {
  event.preventDefault();
  changesContextMenuFile.value = file;
  changesContextMenuX.value = event.clientX;
  changesContextMenuY.value = event.clientY;
  changesContextMenuOpen.value = true;

  // Calculate parent folders for "Ignore folder" submenu
  const parts = file.path.split("/");
  const folders: string[] = [];
  for (let i = parts.length - 1; i > 0; i--) {
    folders.push(parts.slice(0, i).join("/"));
  }
  changesContextMenuFolders.value = folders;

  // Select the file
  selectFile(file.path, file._staged ?? false);
};

const discardChangesFile = () => {
  if (!changesContextMenuFile.value) return;
  changesContextMenuOpen.value = false;
  confirmDiscardFile(changesContextMenuFile.value.path);
};

const ignoreFile = async () => {
  if (!changesContextMenuFile.value) return;
  changesContextMenuOpen.value = false;

  try {
    const wsStore = useWorkspaceStore();
    const root = wsStore.activeRoot;
    if (!root) throw new Error("未找到仓库路径");

    const entry = "/" + changesContextMenuFile.value.path;
    const result = await invoke<string>("add_to_gitignore", {
      repoPath: root,
      entry,
    });
    toast.success(result);
    await gitStore.refresh();
  } catch (e: any) {
    toast.error(`添加到 .gitignore 失败: ${e.message || e}`);
  }
};

const ignoreFolderPath = async (folderPath: string) => {
  changesContextMenuOpen.value = false;

  try {
    const wsStore = useWorkspaceStore();
    const root = wsStore.activeRoot;
    if (!root) throw new Error("未找到仓库路径");

    const entry = "/" + folderPath + "/";
    const result = await invoke<string>("add_to_gitignore", {
      repoPath: root,
      entry,
    });
    toast.success(result);
    await gitStore.refresh();
  } catch (e: any) {
    toast.error(`添加到 .gitignore 失败: ${e.message || e}`);
  }
};

const ignoreFileExtension = async () => {
  if (!changesContextMenuFile.value) return;
  changesContextMenuOpen.value = false;

  const path = changesContextMenuFile.value.path;
  const ext = path.split(".").pop();
  if (!ext) {
    toast.error("无法确定文件扩展名");
    return;
  }

  try {
    const wsStore = useWorkspaceStore();
    const root = wsStore.activeRoot;
    if (!root) throw new Error("未找到仓库路径");

    const entry = "*." + ext;
    const result = await invoke<string>("add_to_gitignore", {
      repoPath: root,
      entry,
    });
    toast.success(result);
    await gitStore.refresh();
  } catch (e: any) {
    toast.error(`添加到 .gitignore 失败: ${e.message || e}`);
  }
};

const copyChangesFilePath = async () => {
  if (!changesContextMenuFile.value) return;
  changesContextMenuOpen.value = false;

  const wsStore = useWorkspaceStore();
  const root = wsStore.activeRoot;
  if (!root) return;

  try {
    const fullPath = await join(root, changesContextMenuFile.value.path);
    await navigator.clipboard.writeText(fullPath);
    toast.success("已复制完整路径");
  } catch (e) {
    toast.error("复制失败");
  }
};

const copyChangesRelativePath = async () => {
  if (!changesContextMenuFile.value) return;
  changesContextMenuOpen.value = false;

  try {
    await navigator.clipboard.writeText(changesContextMenuFile.value.path);
    toast.success("已复制相对路径");
  } catch (e) {
    toast.error("复制失败");
  }
};

const showChangesFileInExplorer = async () => {
  if (!changesContextMenuFile.value) return;
  changesContextMenuOpen.value = false;

  const wsStore = useWorkspaceStore();
  const root = wsStore.activeRoot;
  if (!root) return;

  try {
    const fullPath = await join(root, changesContextMenuFile.value.path);
    const winPath = fullPath.replace(/\//g, "\\");
    const { Command } = await import("@tauri-apps/plugin-shell");
    await Command.create("explorer", ["/select,", winPath]).execute();
  } catch (e: any) {
    console.error("Reveal Error:", e);
    toast.error(`打开失败: ${e.message || e}`);
  }
};

// Sync handlers
const handleFetch = async () => {
  syncing.value = true;
  try {
    await gitStore.fetch();
    toast.success("Fetch 完成");
  } catch (e: any) {
    toast.error("Fetch 失败: " + e);
  } finally {
    syncing.value = false;
  }
};

const handlePull = async () => {
  syncing.value = true;
  try {
    await gitStore.pull();
    toast.success("Pull 完成");
  } catch (e: any) {
    toast.error("Pull 失败: " + e);
  } finally {
    syncing.value = false;
  }
};

const handlePush = async () => {
  syncing.value = true;
  try {
    await gitStore.push();
    toast.success("Push 完成");
  } catch (e: any) {
    toast.error("Push 失败: " + e);
  } finally {
    syncing.value = false;
  }
};

// Handler for when a hunk is discarded - refresh the diff content
const handleDiscarded = async () => {
  if (selectedFile.value) {
    // Wait a tick for the store's refresh to complete and Vue to react
    await nextTick();

    // Check if the file still exists in the changes list
    const fileStillExists = allFiles.value.some(
      (f) => f.path === selectedFile.value
    );

    if (fileStillExists) {
      // Re-select the same file to refresh content
      await selectFile(selectedFile.value, selectedFileStaged.value);
    } else {
      // File no longer has changes, clear selection
      selectedFile.value = null;
      originalContent.value = "";
      modifiedContent.value = "";
    }
  }
};

// Computed Staged+Unstaged combined for simple listing
// Note: We are NOT implementing interactive Checkbox Staging logic purely for UI demo as requested.
// We just list all files.
const allFiles = computed(() => {
  const staged = gitStore.stagedFiles.map((f) => ({ ...f, _staged: true }));
  const unstaged = gitStore.unstagedFiles.map((f) => ({
    ...f,
    _staged: false,
  }));
  return [...staged, ...unstaged];
});

const currentDiff = computed(() => gitStore.diffContent);
const isAiGenerating = computed(() => gitStore.aiGenerating);
const aiGeneratingStatus = computed(
  () => gitStore.aiGeneratingStatus || "生成中..."
);

const isOpen = computed({
  get: () => gitStore.isPanelOpen,
  set: (val) => {
    if (!val) gitStore.closePanel();
  },
});

onMounted(() => {
  if (allFiles.value.length > 0) {
    selectFile(allFiles.value[0].path, allFiles.value[0]._staged);
  }
});

const selectFile = async (path: string, staged: boolean) => {
  selectedFile.value = path;
  selectedFileStaged.value = staged;

  // Reset
  originalContent.value = "";
  modifiedContent.value = "";

  // For staged files: show HEAD vs INDEX (what's staged)
  // For unstaged files: show INDEX vs WORKTREE (what's not yet staged)

  if (staged) {
    // Staged: HEAD -> INDEX
    try {
      originalContent.value = await gitStore.getFileContent(path, "HEAD");
    } catch (e) {
      console.log("New file or error fetching HEAD", e);
      originalContent.value = "";
    }
    try {
      modifiedContent.value = await gitStore.getFileContent(path, "INDEX");
    } catch (e) {
      console.error("Failed to read index", e);
      modifiedContent.value = "";
    }
  } else {
    // Unstaged: INDEX -> WORKTREE
    try {
      // Try INDEX first, fallback to HEAD if file is new
      modifiedContent.value = await gitStore.getFileContent(path, "WORKTREE");
    } catch (e) {
      console.error("Failed to read worktree file", e);
      modifiedContent.value = "";
    }
    try {
      // For untracked files, INDEX won't have content, use empty
      originalContent.value = await gitStore.getFileContent(path, "INDEX");
    } catch (e) {
      // Fallback to HEAD for files not in index
      try {
        originalContent.value = await gitStore.getFileContent(path, "HEAD");
      } catch (e2) {
        console.log("New/untracked file", e2);
        originalContent.value = "";
      }
    }
  }
};

const handleCommit = async () => {
  if (!commitSubject.value.trim()) return;

  // Build structured message and format it
  const fullMsg = formatCommitMessage({
    type: commitType.value,
    scope: commitScope.value,
    subject: commitSubject.value,
    details: commitDetails.value.filter((d) => d.trim()),
  });

  await gitStore.commit(fullMsg);

  // Reset form
  commitType.value = "feat";
  commitScope.value = "";
  commitSubject.value = "";
  commitDetails.value = [""];

  toast.success("Commit created");
};

const generateAiMessage = async () => {
  try {
    const msg = await gitStore.generateAiCommitMessage();
    if (msg) {
      // AI now returns StructuredCommitMessage directly
      commitType.value = msg.type;
      commitScope.value = msg.scope;
      commitSubject.value = msg.subject;
      commitDetails.value = msg.details.length > 0 ? msg.details : [""];
    }
  } catch (e) {
    console.error(e);
    toast.error("AI 生成失败");
  }
};

// Helper functions for details list
const addDetail = () => {
  commitDetails.value.push("");
};

const removeDetail = (index: number) => {
  if (commitDetails.value.length > 1) {
    commitDetails.value.splice(index, 1);
  }
};

const confirmDiscardFile = (path: string) => {
  if (!path) return;
  discardFilePath.value = path;
  showDiscardConfirm.value = true;
};

const executeDiscardFile = async () => {
  if (!discardFilePath.value) return;
  const discardedPath = discardFilePath.value;
  try {
    await gitStore.discardFile(discardedPath);
    toast.success("已丢弃更改");

    // Clear selection if the discarded file was selected
    if (selectedFile.value === discardedPath) {
      selectedFile.value = null;
      originalContent.value = "";
      modifiedContent.value = "";
    }
  } catch (e: any) {
    toast.error("丢弃失败: " + String(e));
  } finally {
    discardFilePath.value = null;
  }
};

const getStatusIcon = (status: string) => {
  if (status.includes("modified")) return "ph--pencil-simple";
  if (status.includes("untracked") || status === "added") return "ph--plus";
  if (status === "deleted") return "ph--trash";
  if (status.includes("staged")) return "ph--check";
  return "ph--file"; // default
};

// E3.2: PR Logic
const activeTab = computed({
  get: () => gitStore.activeTab,
  set: (val) => gitStore.openPanel(val),
});

const prTitle = ref("");
const prBody = ref("");

const handleCreatePR = async () => {
  try {
    await gitStore.createPR(prTitle.value, prBody.value);
    toast.success("PR Created Successfully");
    // Clear form
    prTitle.value = "";
    prBody.value = "";
  } catch (e) {
    toast.error("Failed to create PR: " + String(e));
  }
};

// E3.2: History Logic

const selectedCommitFile = ref<string | null>(null);
const historyOriginalContent = ref("");
const historyModifiedContent = ref("");

// Reset selection when commit changes or close panel
watch(
  () => gitStore.selectedCommit,
  async (newCommit) => {
    selectedCommitFile.value = null;
    historyOriginalContent.value = "";
    historyModifiedContent.value = "";

    // Auto-select first file if available (GitHub Desktop behavior)
    // We need to wait for files to load.
    // Actually gitStore.selectCommit awaits loadCommitFiles.
    // So by the time this watcher triggers, if we rely on store state properly...
    // Wait, selectCommit updates selectedCommit THEN loads files.
    // So committing file list might be empty here properly?
    // Let's watch commitFiles instead?
  }
);

watch(
  () => gitStore.commitFiles,
  (files) => {
    // Auto select first file if none selected or current selection not in new list
    if (files.length > 0) {
      if (
        !selectedCommitFile.value ||
        !files.find((f) => f.path === selectedCommitFile.value)
      ) {
        handleSelectCommitFile(files[0]);
      }
    } else {
      selectedCommitFile.value = null;
    }
  }
);

const handleSelectCommitFile = async (file: any) => {
  selectedCommitFile.value = file.path;
  historyOriginalContent.value = "";
  historyModifiedContent.value = "";

  if (!gitStore.selectedCommit) return;

  // Logic:
  // If added: Original is empty. Modified is at commit.
  // If deleted: Original is at parent. Modified is empty.
  // If modified: Original at parent. Modified at commit.

  const commitHash = gitStore.selectedCommit.hash;
  const parentHash = gitStore.selectedCommit.parents[0] || ""; // Handle initial commit

  try {
    if (file.status === "deleted") {
      if (parentHash) {
        historyOriginalContent.value = await gitStore.getFileContent(
          file.path,
          parentHash
        );
      }
      historyModifiedContent.value = "";
    } else if (file.status === "added") {
      historyOriginalContent.value = "";
      historyModifiedContent.value = await gitStore.getFileContent(
        file.path,
        commitHash
      );
    } else {
      // Modified / Renamed (handle rename later, strict path match for now)
      if (parentHash) {
        historyOriginalContent.value = await gitStore.getFileContent(
          file.path,
          parentHash
        );
      }
      historyModifiedContent.value = await gitStore.getFileContent(
        file.path,
        commitHash
      );
    }
  } catch (e) {
    console.error("Failed to load history content", e);
  }
};
</script>

<template>
  <BaseModal
    v-model="isOpen"
    title=""
    :hide-actions="true"
    modal-box-class="!max-w-[90vw] !w-250 !p-0 !rounded-lg overflow-hidden !bg-transparent shadow-2xl"
    :hide-header="true"
    class="github-desktop-modal"
  >
    <!-- Custom Header imitating Window Chrome if needed, or just container -->
    <div
      class="flex h-[80vh] w-full bg-base-100 border border-base-300 rounded-lg overflow-hidden relative"
    >
      <!-- Error Banner -->
      <div
        v-if="gitStore.error"
        class="absolute top-0 left-0 right-0 z-50 alert alert-error rounded-none py-2 text-xs"
      >
        <BaseIcon icon="ph--warning-circle" class="w-4 h-4" />
        <span>{{ gitStore.error }}</span>
        <button class="btn btn-xs btn-ghost" @click="gitStore.error = null">
          Dismiss
        </button>
      </div>
      <!-- LEFT SIDEBAR -->
      <div class="w-64 flex flex-col border-r border-base-300 bg-base-200">
        <!-- Sidebar Header / Tabs -->
        <div
          role="tablist"
          class="tabs tabs-border tabs-sm justify-center w-full bg-base-200 mb-1"
        >
          <a
            role="tab"
            class="tab no-underline"
            :class="{ 'tab-active': activeTab === 'changes' }"
            @click="activeTab = 'changes'"
          >
            变更 ({{ allFiles.length }})
          </a>
          <a
            role="tab"
            class="tab no-underline"
            :class="{ 'tab-active': activeTab === 'history' }"
            @click="activeTab = 'history'"
          >
            历史
          </a>
          <a
            role="tab"
            class="tab no-underline"
            :class="{ 'tab-active': activeTab === 'pr' }"
            @click="activeTab = 'pr'"
          >
            PR
          </a>
        </div>

        <!-- TAB CONTENT: CHANGES -->
        <div v-if="activeTab === 'changes'" class="flex-1 flex flex-col">
          <!-- File List -->
          <div class="flex-1 overflow-y-auto custom-scrollbar">
            <!-- STAGED CHANGES -->
            <div v-if="gitStore.stagedFiles.length > 0" class="group">
              <div
                class="px-2 py-1 text-[10px] font-bold text-base-content/50 bg-base-200/50 flex justify-between items-center cursor-pointer hover:text-base-content"
              >
                <span>暂存的更改</span>
                <span class="badge badge-xs badge-ghost">{{
                  gitStore.stagedFiles.length
                }}</span>
              </div>
              <div>
                <div
                  v-for="file in gitStore.stagedFiles"
                  :key="file.path"
                  class="flex items-center px-3 py-1 cursor-pointer text-xs border-l-[3px] border-transparent hover:bg-base-200 group/item"
                  :class="{
                    '!bg-primary !text-primary-content !border-primary':
                      selectedFile === file.path && selectedFileStaged,
                  }"
                  @click="selectFile(file.path, true)"
                  @contextmenu.prevent="
                    openChangesContextMenu($event, { ...file, _staged: true })
                  "
                >
                  <BaseIcon
                    :icon="getStatusIcon(file.status)"
                    class="w-3 h-3 opacity-70 mr-2 shrink-0"
                  />
                  <div class="flex-1 truncate mr-2">{{ file.path }}</div>

                  <!-- Actions (Visible on hover or selected) -->
                  <div
                    class="flex gap-1 opacity-100 sm:opacity-0 sm:group-hover/item:opacity-100 transition-opacity"
                  >
                    <div class="tooltip tooltip-left" data-tip="取消暂存">
                      <button
                        class="btn btn-square btn-ghost btn-xs w-5 h-5 min-h-0"
                        @click.stop="gitStore.unstageFile(file.path)"
                      >
                        <BaseIcon icon="ph--minus" class="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <!-- CHANGES -->
            <div class="group">
              <div
                class="px-2 py-1 text-[10px] font-bold text-base-content/50 bg-base-200/50 flex justify-between items-center cursor-pointer hover:text-base-content"
              >
                <span>更改</span>
                <span class="badge badge-xs badge-ghost">{{
                  gitStore.unstagedFiles.length
                }}</span>
              </div>
              <div>
                <div
                  v-for="file in gitStore.unstagedFiles"
                  :key="file.path"
                  class="flex items-center px-3 py-1 cursor-pointer text-xs border-l-[3px] border-transparent hover:bg-base-200 group/item"
                  :class="{
                    '!bg-primary !text-primary-content !border-primary':
                      selectedFile === file.path && !selectedFileStaged,
                  }"
                  @click="selectFile(file.path, false)"
                  @contextmenu.prevent="
                    openChangesContextMenu($event, { ...file, _staged: false })
                  "
                >
                  <BaseIcon
                    :icon="getStatusIcon(file.status)"
                    class="w-3 h-3 opacity-70 mr-2 shrink-0"
                  />
                  <div class="flex-1 truncate mr-2">{{ file.path }}</div>

                  <!-- Actions -->
                  <div
                    class="flex gap-1 opacity-100 sm:opacity-0 sm:group-hover/item:opacity-100 transition-opacity"
                  >
                    <div class="tooltip tooltip-left" data-tip="丢弃变更">
                      <button
                        class="btn btn-square btn-ghost btn-xs w-5 h-5 min-h-0 text-error"
                        @click.stop="confirmDiscardFile(file.path)"
                      >
                        <BaseIcon
                          icon="ph--arrow-counter-clockwise"
                          class="w-3 h-3"
                        />
                      </button>
                    </div>
                    <div class="tooltip tooltip-left" data-tip="暂存变更">
                      <button
                        class="btn btn-square btn-ghost btn-xs w-5 h-5 min-h-0"
                        @click.stop="gitStore.stageFile(file.path)"
                      >
                        <BaseIcon icon="ph--plus" class="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <!-- Commit Section (Fixed Bottom) -->
          <div class="p-3 border-t border-base-300 bg-base-200">
            <!-- Row 1: Type, Scope, Subject -->
            <div class="flex gap-2 mb-2">
              <!-- Type Dropdown -->
              <button
                ref="commitTypeButtonRef"
                class="btn btn-xs btn-ghost border border-base-content/20 gap-1 min-w-0 shrink-0"
                @click="commitTypeDropdownOpen = !commitTypeDropdownOpen"
              >
                {{ commitType }}
                <BaseIcon icon="ph--caret-down" class="w-3 h-3 opacity-60" />
              </button>
              <DropdownMenu
                :is-open="commitTypeDropdownOpen"
                :trigger-element="commitTypeButtonRef"
                :modal="true"
                position="top-left"
                @update:is-open="commitTypeDropdownOpen = $event"
              >
                <MenuItem
                  v-for="t in COMMIT_TYPES"
                  :key="t"
                  :active="commitType === t"
                  @click="
                    commitType = t;
                    commitTypeDropdownOpen = false;
                  "
                >
                  {{ t }}
                </MenuItem>
              </DropdownMenu>

              <!-- Scope Input (auto width, compact) -->
              <input
                v-model="commitScope"
                type="text"
                class="input input-xs input-bordered min-w-[32px] max-w-[80px] shrink compact-input"
                :style="{
                  width: `${Math.max(32, commitScope.length * 7 + 12)}px`,
                }"
                placeholder="scope"
              />

              <!-- Subject Input -->
              <input
                v-model="commitSubject"
                type="text"
                class="input input-xs input-bordered flex-1 compact-input"
                placeholder="主题（必填）"
              />
            </div>

            <!-- Details List -->
            <div class="space-y-1 mb-2">
              <div
                v-for="(detail, index) in commitDetails"
                :key="index"
                class="flex gap-1 items-center"
              >
                <span class="text-xs text-base-content/50">-</span>
                <input
                  v-model="commitDetails[index]"
                  type="text"
                  class="input input-xs input-bordered flex-1 compact-input"
                  placeholder="详细说明"
                />
                <button
                  v-if="commitDetails.length > 1"
                  class="btn btn-ghost btn-xs btn-square text-error"
                  @click="removeDetail(index)"
                >
                  <BaseIcon icon="ph--minus" class="w-3 h-3" />
                </button>
              </div>
              <button
                class="btn btn-ghost btn-xs gap-1 text-base-content/70"
                @click="addDetail"
              >
                <BaseIcon icon="ph--plus" class="w-3 h-3" />
                添加说明
              </button>
            </div>

            <!-- Action Buttons -->
            <div class="flex gap-2">
              <button
                class="btn btn-xs btn-outline border-base-content/30 flex-1"
                @click="generateAiMessage"
                :disabled="isAiGenerating"
              >
                <span v-if="isAiGenerating" class="flex items-center gap-1">
                  <span class="loading loading-spinner loading-xs"></span>
                  <span class="text-[10px] truncate max-w-24">{{
                    aiGeneratingStatus
                  }}</span>
                </span>
                <span v-else class="flex items-center gap-1">
                  <BaseIcon icon="ph--sparkle" class="w-3 h-3" />
                  AI 生成
                </span>
              </button>
              <button
                class="btn btn-xs btn-primary flex-1"
                :disabled="!commitSubject"
                @click="handleCommit"
              >
                提交到 {{ gitStore.currentBranch }}
              </button>
            </div>
          </div>
        </div>

        <!-- TAB CONTENT: HISTORY -->
        <div
          v-else-if="activeTab === 'history'"
          class="flex-1 flex flex-col overflow-hidden"
        >
          <div class="flex-1 overflow-y-auto">
            <div
              v-for="commit in gitStore.history"
              :key="commit.hash"
              class="px-3 py-2 border-b border-base-300 cursor-pointer hover:bg-base-200"
              :class="{
                '!bg-primary !text-primary-content':
                  gitStore.selectedCommit?.hash === commit.hash,
              }"
              @click="gitStore.selectCommit(commit)"
              @contextmenu.prevent="openCommitContextMenu($event, commit)"
            >
              <div class="font-bold text-xs truncate">{{ commit.message }}</div>
              <div
                class="flex justify-between items-center mt-1 text-[10px] opacity-70"
              >
                <span>{{ commit.author }}</span>
                <span>{{ commit.shortHash }}</span>
              </div>
            </div>
            <div
              v-if="gitStore.history.length === 0"
              class="p-4 text-center text-xs text-base-content/50"
            >
              <span v-if="gitStore.loading">加载中...</span>
              <span v-else>无提交记录</span>
            </div>
          </div>
        </div>

        <!-- TAB CONTENT: PULL REQUEST -->
        <div v-else class="flex-1 flex flex-col overflow-hidden p-4">
          <div class="flex-1 overflow-y-auto space-y-4">
            <!-- Sync Status -->
            <div class="alert alert-info text-xs py-2">
              <BaseIcon icon="ph--arrows-left-right" class="w-4 h-4" />
              <span
                >Sync Status: {{ gitStore.syncStatus.ahead }} Ahead,
                {{ gitStore.syncStatus.behind }} Behind</span
              >
            </div>

            <!-- Existing PRs (Mock/Simplification) -->
            <div
              v-if="gitStore.prStatus"
              class="card bg-base-100 shadow-sm border border-base-300"
            >
              <div class="card-body p-3">
                <div class="flex items-center gap-2 mb-2">
                  <div class="badge badge-success badge-xs">Open</div>
                  <a
                    :href="gitStore.prStatus.html_url"
                    target="_blank"
                    class="link link-hover text-xs font-bold"
                    >{{ gitStore.prStatus.title }} #{{
                      gitStore.prStatus.number
                    }}</a
                  >
                </div>
              </div>
            </div>

            <!-- Create PR Form -->
            <div v-else>
              <h3 class="text-xs font-bold mb-2">Create Pull Request</h3>
              <input
                v-model="prTitle"
                type="text"
                class="input input-xs input-bordered w-full mb-2"
                placeholder="Title"
              />
              <textarea
                v-model="prBody"
                class="textarea textarea-xs textarea-bordered w-full h-32 mb-2 resize-none"
                placeholder="Description"
              ></textarea>
              <button
                class="btn btn-xs btn-primary w-full"
                :disabled="!prTitle || gitStore.loading"
                @click="handleCreatePR"
              >
                <span
                  v-if="gitStore.loading"
                  class="loading loading-spinner loading-xs"
                ></span>
                Push & Create PR
              </button>
            </div>
          </div>

          <!-- Helper Actions -->
          <div class="mt-auto pt-3 border-t border-base-300">
            <button
              class="btn btn-xs btn-outline w-full mb-2"
              @click="gitStore.push()"
              :disabled="gitStore.loading"
            >
              <BaseIcon icon="ph--upload-simple" class="w-3 h-3" />
              Just Push Origin
            </button>
          </div>
        </div>
      </div>

      <!-- RIGHT MAIN CONTENT -->
      <div class="flex-1 flex flex-col bg-white min-w-0">
        <!-- Toolbar (Shared) -->
        <div
          class="h-9 flex items-center justify-between px-4 border-b border-base-300 bg-base-200"
        >
          <div class="flex items-center gap-2 text-xs">
            <BaseIcon icon="ph--git-branch" class="w-4 h-4" />
            <span class="font-semibold">{{ gitStore.currentBranch }}</span>
            <span class="opacity-50">|</span>
            <span v-if="activeTab === 'changes'">{{
              selectedFile || "未选择文件"
            }}</span>
            <span v-else-if="activeTab === 'history'">
              <span v-if="gitStore.selectedCommit">
                {{ gitStore.selectedCommit.shortHash }} -
                {{ selectedCommitFile || "Select a file" }}
              </span>
              <span v-else>History Log</span>
            </span>
            <span v-else>Pull Request</span>
          </div>

          <!-- Sync Buttons -->
          <div class="flex items-center gap-1">
            <!-- Fetch -->
            <button
              class="btn btn-xs btn-ghost"
              title="Fetch"
              :disabled="syncing"
              @click="handleFetch"
            >
              <BaseIcon icon="ph--arrows-clockwise" class="w-3.5 h-3.5" />
            </button>

            <!-- Pull (with behind badge) -->
            <button
              class="btn btn-xs btn-ghost"
              title="Pull"
              :disabled="syncing"
              @click="handlePull"
            >
              <BaseIcon icon="ph--arrow-down" class="w-3.5 h-3.5" />
              <span
                v-if="gitStore.syncStatus?.behind > 0"
                class="badge badge-xs badge-warning ml-0.5"
                >{{ gitStore.syncStatus.behind }}</span
              >
            </button>

            <!-- Push (with ahead badge) -->
            <button
              class="btn btn-xs btn-ghost"
              title="Push"
              :disabled="syncing || !gitStore.syncStatus?.ahead"
              @click="handlePush"
            >
              <BaseIcon icon="ph--arrow-up" class="w-3.5 h-3.5" />
              <span
                v-if="gitStore.syncStatus?.ahead > 0"
                class="badge badge-xs badge-info ml-0.5"
                >{{ gitStore.syncStatus.ahead }}</span
              >
            </button>

            <!-- Loading indicator -->
            <span
              v-if="syncing"
              class="loading loading-spinner loading-xs ml-1"
            ></span>
          </div>
        </div>

        <!-- Diff View (Changes Tab) -->
        <div v-if="activeTab === 'changes'" class="flex-1 relative">
          <DiffViewer
            :original="originalContent"
            :modified="modifiedContent"
            :path="selectedFile || undefined"
            :is-staged="selectedFileStaged"
            @discarded="handleDiscarded"
            @staged="handleDiscarded"
            @unstaged="handleDiscarded"
          />
          <div
            v-if="!selectedFile"
            class="absolute inset-0 flex items-center justify-center text-gray-400 text-sm"
          >
            No file selected
          </div>
        </div>

        <!-- History View (Split Layout) -->
        <div
          v-if="activeTab === 'history'"
          class="flex-1 flex flex-col overflow-hidden"
        >
          <div
            v-if="!gitStore.selectedCommit"
            class="flex-1 flex items-center justify-center text-base-content/50"
          >
            <div class="text-center">
              <BaseIcon
                icon="ph--clock-counter-clockwise"
                class="w-12 h-12 mx-auto mb-2 opacity-20"
              />
              <p>Select a commit to view details</p>
            </div>
          </div>

          <div v-else class="flex-1 flex flex-col h-full overflow-hidden">
            <!-- Commit Header -->
            <div class="p-4 border-b border-base-300 bg-base-100">
              <div class="flex items-start gap-3">
                <div class="flex-1 min-w-0">
                  <h3
                    class="font-bold text-sm truncate mt-0"
                    :title="gitStore.selectedCommit.message"
                  >
                    {{ gitStore.selectedCommit.message }}
                  </h3>
                  <div class="text-xs opacity-70 mt-1 flex gap-2">
                    <span>{{ gitStore.selectedCommit.author }}</span>
                    <span
                      >committed on
                      {{
                        new Date(
                          parseInt(gitStore.selectedCommit.date) * 1000
                        ).toLocaleDateString()
                      }}</span
                    >
                  </div>
                </div>
                <div class="badge badge-ghost text-xs font-mono">
                  {{ gitStore.selectedCommit.shortHash }}
                </div>
              </div>
            </div>

            <!-- Split Content -->
            <div class="flex-1 flex overflow-hidden">
              <!-- Changed Files List -->
              <div
                class="w-64 border-r border-base-300 bg-base-100 flex flex-col overflow-hidden"
              >
                <div
                  class="p-2 bg-base-200 text-xs font-bold border-b border-base-300"
                >
                  Changed Files ({{ gitStore.commitFiles.length }})
                </div>
                <div class="flex-1 overflow-y-auto">
                  <div
                    v-if="gitStore.loadingCommitFiles"
                    class="p-4 flex justify-center"
                  >
                    <span class="loading loading-spinner loading-xs"></span>
                  </div>
                  <div
                    v-else
                    v-for="file in gitStore.commitFiles"
                    :key="file.path"
                    class="px-3 py-2 text-xs border-b border-base-200 cursor-pointer hover:bg-base-200 flex items-center gap-2"
                    :class="{
                      'bg-primary/10 border-l-2 border-l-primary':
                        selectedCommitFile === file.path,
                    }"
                    @click="handleSelectCommitFile(file)"
                    @contextmenu.prevent="openFileContextMenu($event, file)"
                  >
                    <BaseIcon
                      :icon="getStatusIcon(file.status)"
                      class="w-3 h-3 opacity-70"
                    />
                    <span class="truncate flex-1" :title="file.path">{{
                      file.path
                    }}</span>
                    <span class="text-[10px] uppercase opacity-50">{{
                      file.status
                    }}</span>
                  </div>
                </div>
              </div>

              <!-- Diff Viewer -->
              <div class="flex-1 overflow-hidden relative">
                <div
                  v-if="gitStore.loadingCommitDiff"
                  class="absolute inset-0 flex items-center justify-center bg-base-100/50 z-10"
                >
                  <span class="loading loading-spinner loading-md"></span>
                </div>
                <DiffViewer
                  v-if="selectedCommitFile"
                  :original="historyOriginalContent"
                  :modified="historyModifiedContent"
                />
                <div
                  v-else
                  class="absolute inset-0 flex items-center justify-center text-base-content/50"
                >
                  Select a file to view changes
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- PR View Placeholder -->
        <div
          v-if="activeTab === 'pr'"
          class="flex-1 flex items-center justify-center text-base-content/50"
        >
          <div class="text-center">
            <BaseIcon
              icon="ph--git-pull-request"
              class="w-12 h-12 mx-auto mb-2 opacity-20"
            />
            <p>Manage your Pull Requests here</p>
          </div>
        </div>
      </div>
    </div>
  </BaseModal>

  <!-- Discard File Confirmation Modal -->
  <ConfirmModal
    v-model="showDiscardConfirm"
    title="确认丢弃"
    confirm-text="确定"
    cancel-text="取消"
    confirm-variant="error"
    @confirm="executeDiscardFile"
  >
    确定要丢弃对
    <strong>{{ discardFilePath }}</strong> 的更改吗？此操作无法撤销。
  </ConfirmModal>
  <!-- File Context Menu -->
  <ContextMenu
    v-model="fileContextMenuOpen"
    :x="fileContextMenuX"
    :y="fileContextMenuY"
    modal
  >
    <MenuItem
      icon="ph--folder-open"
      label="在资源管理器中显示"
      @click="showInExplorer"
    />
    <MenuItem icon="ph--copy" label="复制文件路径" @click="copyFilePath" />
    <MenuItem
      icon="ph--copy"
      label="复制相对路径"
      @click="copyRelativeFilePath"
    />
    <MenuItem
      icon="ph--github-logo"
      label="在 GitHub 上查看"
      @click="viewFileOnGitHub"
    />
  </ContextMenu>

  <!-- Commit Context Menu -->
  <ContextMenu
    v-model="commitContextMenuOpen"
    :x="commitContextMenuX"
    :y="commitContextMenuY"
    modal
  >
    <MenuItem
      icon="ph--git-commit"
      label="检出此提交 (Checkout)"
      @click="checkoutCommit"
    />
    <MenuItem
      icon="ph--arrow-counter-clockwise"
      label="重置到此提交 (Hard Reset)"
      @click="resetToCommit"
    />
    <MenuItem
      icon="ph--arrow-u-up-left"
      label="撤销此提交 (Revert)"
      @click="revertCommit"
    />
    <MenuItem icon="ph--copy" label="复制 SHA" @click="copyCommitSha" />
    <MenuItem icon="ph--copy" label="复制短 SHA" @click="copyShortSha" />
    <MenuItem
      icon="ph--github-logo"
      label="在 GitHub 上查看"
      @click="viewCommitOnGitHub"
    />
  </ContextMenu>

  <!-- Changes File Context Menu -->
  <ContextMenu
    v-model="changesContextMenuOpen"
    :x="changesContextMenuX"
    :y="changesContextMenuY"
    modal
  >
    <MenuItem
      icon="ph--arrow-counter-clockwise"
      label="丢弃更改..."
      @click="discardChangesFile"
    />
    <div class="border-t border-base-300 my-1"></div>
    <MenuItem
      icon="ph--file-x"
      label="忽略此文件 (添加到 .gitignore)"
      @click="ignoreFile"
    />
    <!-- Ignore folder submenu -->
    <SubMenu
      v-if="changesContextMenuFolders.length > 0"
      icon="ph--folder-minus"
      label="忽略文件夹 (添加到 .gitignore)"
      modal
    >
      <MenuItem
        v-for="folder in changesContextMenuFolders"
        :key="folder"
        icon="ph--folder-minus"
        :label="'/' + folder"
        @click="ignoreFolderPath(folder)"
      />
    </SubMenu>
    <MenuItem
      v-if="changesContextMenuFile?.path?.includes('.')"
      icon="ph--file-dashed"
      :label="
        '忽略所有 *.' +
        (changesContextMenuFile?.path?.split('.').pop() || '') +
        ' 文件'
      "
      @click="ignoreFileExtension"
    />
    <div class="border-t border-base-300 my-1"></div>
    <MenuItem
      icon="ph--copy"
      label="复制文件路径"
      @click="copyChangesFilePath"
    />
    <MenuItem
      icon="ph--copy"
      label="复制相对路径"
      @click="copyChangesRelativePath"
    />
    <div class="border-t border-base-300 my-1"></div>
    <MenuItem
      icon="ph--folder-open"
      label="在资源管理器中显示"
      @click="showChangesFileInExplorer"
    />
  </ContextMenu>
</template>

<style scoped>
/* 紧凑输入框：进一步减小左右内边距 */
.compact-input {
  padding-left: 0.25rem;
  padding-right: 0.25rem;
}
</style>
