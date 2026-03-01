<script setup lang="ts">
/**
 * GitHistoryContent.vue
 * 历史 Tab 的主内容区：提交详情和 Diff
 */
import { ref, watch } from "vue";
import { useGitStore } from "../../../stores/git";
import { useProjectStore } from "../../../stores/project";
import { useToastStore } from "../../../stores/toast";
import { useWorkspaceStore } from "../../../stores/workspace";
import { open as shellOpen } from "@tauri-apps/plugin-shell";
import { join } from "@tauri-apps/api/path";
import { PROJECT_CONFIG } from "../../../types/project";
import {
  getCommitLocation,
  buildFileUrl,
} from "../../../utils/commit-location";
import BaseIcon from "../../BaseIcon.vue";
import DiffViewer from "../DiffViewer.vue";
import ContextMenu from "../../ContextMenu.vue";
import MenuItem from "../../MenuItem.vue";

const gitStore = useGitStore();
const projectStore = useProjectStore();
const toast = useToastStore();

// State
const selectedCommitFile = ref<string | null>(null);
const historyOriginalContent = ref("");
const historyModifiedContent = ref("");

// File context menu state
const fileContextMenuOpen = ref(false);
const fileContextMenuX = ref(0);
const fileContextMenuY = ref(0);
const contextMenuFile = ref<{ path: string; status: string } | null>(null);

// Watch for commit file changes
watch(
  () => gitStore.commitFiles,
  (files) => {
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
  },
);

// Reset when commit changes
watch(
  () => gitStore.selectedCommit,
  () => {
    selectedCommitFile.value = null;
    historyOriginalContent.value = "";
    historyModifiedContent.value = "";
  },
);

const getStatusIcon = (status: string) => {
  if (status.includes("modified")) return "ph--pencil-simple";
  if (status.includes("untracked") || status === "added") return "ph--plus";
  if (status === "deleted") return "ph--trash";
  if (status.includes("staged")) return "ph--check";
  return "ph--file";
};

const handleSelectCommitFile = async (file: any) => {
  selectedCommitFile.value = file.path;
  historyOriginalContent.value = "";
  historyModifiedContent.value = "";

  if (!gitStore.selectedCommit) return;

  const commitHash = gitStore.selectedCommit.hash;
  const parentHash = gitStore.selectedCommit.parents[0] || "";

  try {
    if (file.status === "deleted") {
      if (parentHash) {
        historyOriginalContent.value = await gitStore.getFileContent(
          file.path,
          parentHash,
        );
      }
      historyModifiedContent.value = "";
    } else if (file.status === "added") {
      historyOriginalContent.value = "";
      historyModifiedContent.value = await gitStore.getFileContent(
        file.path,
        commitHash,
      );
    } else {
      if (parentHash) {
        historyOriginalContent.value = await gitStore.getFileContent(
          file.path,
          parentHash,
        );
      }
      historyModifiedContent.value = await gitStore.getFileContent(
        file.path,
        commitHash,
      );
    }
  } catch (e) {
    console.error("Failed to load history content", e);
  }
};

const openFileContextMenu = (
  event: MouseEvent,
  file: { path: string; status: string },
) => {
  event.preventDefault();
  contextMenuFile.value = file;
  fileContextMenuX.value = event.clientX;
  fileContextMenuY.value = event.clientY;
  fileContextMenuOpen.value = true;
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

  // 获取仓库信息
  const upstreamUrl = projectStore.upstreamRepo?.html_url;
  if (!upstreamUrl) {
    toast.error("未找到 GitHub 上游仓库配置");
    return;
  }

  const forkOwner = projectStore.currentUser;
  const forkUrl = projectStore.forkRepo?.html_url || null;

  // 智能检测提交位置
  const result = await getCommitLocation(
    sha,
    PROJECT_CONFIG.UPSTREAM_OWNER,
    PROJECT_CONFIG.UPSTREAM_REPO,
    upstreamUrl,
    forkOwner,
    forkUrl,
  );

  if (result.location === "not-pushed") {
    toast.warning("此提交尚未推送到远端，请先推送当前分支");
    return;
  }

  if (result.repoUrl) {
    const target = buildFileUrl(result.repoUrl, sha, filePath);
    await shellOpen(target);
  }
};
</script>

<template>
  <div class="flex-1 flex flex-col overflow-hidden">
    <!-- Empty state when no commit selected -->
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

    <!-- Commit details -->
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
              <span>
                committed on
                {{
                  new Date(
                    parseInt(gitStore.selectedCommit.date) * 1000,
                  ).toLocaleDateString()
                }}
              </span>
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
        <div class="flex-1 overflow-hidden relative min-h-0 flex flex-col">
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
</template>
