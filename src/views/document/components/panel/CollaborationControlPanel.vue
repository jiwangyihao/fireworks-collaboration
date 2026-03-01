<script setup lang="ts">
/**
 * CollaborationControlPanel.vue - E3.4 Refactored
 *
 * 协作面板容器组件，保持原始布局：
 * - 左侧边栏 (w-64): Tab 头 + Tab 侧边栏组件
 * - 右主内容 (flex-1): Toolbar + Tab 内容组件
 */
import { ref, computed, nextTick, watch } from "vue";
import { useGitStore } from "@/stores/git";
import { useToastStore } from "@/stores/toast";
import BaseModal from "@/components/ui/BaseModal.vue";
import ConfirmModal from "@/components/feedback/ConfirmModal.vue";
import BaseIcon from "@/components/ui/BaseIcon.vue";

// Tab Sidebar Components
import GitChangesSidebar from "@/views/document/components/panel/GitChangesSidebar.vue";
import GitHistorySidebar from "@/views/document/components/panel/GitHistorySidebar.vue";
import GitPrSidebar from "@/views/document/components/panel/GitPrSidebar.vue";

// Tab Content Components
import GitChangesContent from "@/views/document/components/panel/GitChangesContent.vue";
import GitHistoryContent from "@/views/document/components/panel/GitHistoryContent.vue";
import GitPrContent from "@/views/document/components/panel/GitPrContent.vue";

const gitStore = useGitStore();
const toast = useToastStore();

// UI State for Changes Tab (shared between sidebar and content)
const selectedFile = ref<string | null>(null);
const selectedFileStaged = ref<boolean>(false);
const originalContent = ref("");
const modifiedContent = ref("");
const diffContent = ref("");
const syncing = ref(false);

// Computed
const isOpen = computed({
  get: () => gitStore.isPanelOpen,
  set: (val) => {
    if (!val) gitStore.closePanel();
  },
});

const activeTab = computed({
  get: () => gitStore.activeTab,
  set: (val) => gitStore.openPanel(val),
});

const allFiles = computed(() => {
  const staged = gitStore.stagedFiles.map((f) => ({ ...f, _staged: true }));
  const unstaged = gitStore.unstagedFiles.map((f) => ({
    ...f,
    _staged: false,
  }));
  return [...staged, ...unstaged];
});

// Handle file selection from sidebar
const handleSelectFile = async (path: string, staged: boolean) => {
  if (!path) {
    selectedFile.value = null;
    originalContent.value = "";
    modifiedContent.value = "";
    diffContent.value = "";
    return;
  }

  selectedFile.value = path;
  selectedFileStaged.value = staged;

  originalContent.value = "";
  modifiedContent.value = "";
  diffContent.value = "";

  // 获取 Git 原生 diff（与 git diff 命令一致）
  await gitStore.loadDiff(path, staged);
  diffContent.value = gitStore.diffContent;

  if (staged) {
    try {
      originalContent.value = await gitStore.getFileContent(path, "HEAD");
    } catch (e) {
      originalContent.value = "";
    }
    try {
      modifiedContent.value = await gitStore.getFileContent(path, "INDEX");
    } catch (e) {
      modifiedContent.value = "";
    }
  } else {
    try {
      modifiedContent.value = await gitStore.getFileContent(path, "WORKTREE");
    } catch (e) {
      modifiedContent.value = "";
    }
    try {
      originalContent.value = await gitStore.getFileContent(path, "INDEX");
    } catch (e) {
      try {
        originalContent.value = await gitStore.getFileContent(path, "HEAD");
      } catch (e2) {
        originalContent.value = "";
      }
    }
  }
};

// Handle discarded event from content
const handleDiscarded = async () => {
  if (selectedFile.value) {
    await nextTick();
    const fileStillExists = allFiles.value.some(
      (f) =>
        f.path === selectedFile.value && f._staged === selectedFileStaged.value,
    );
    if (fileStillExists) {
      await handleSelectFile(selectedFile.value, selectedFileStaged.value);
    } else {
      selectedFile.value = null;
      originalContent.value = "";
      modifiedContent.value = "";
      diffContent.value = "";
    }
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

// History Tab state
const selectedCommitFile = computed(() => {
  // Delegated to GitHistoryContent
  return null;
});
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
          关闭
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

        <!-- TAB SIDEBAR CONTENT -->
        <div
          v-show="activeTab === 'changes'"
          class="flex-1 flex flex-col overflow-hidden"
        >
          <GitChangesSidebar
            :selected-file="selectedFile"
            :selected-file-staged="selectedFileStaged"
            @select-file="handleSelectFile"
          />
        </div>
        <div
          v-show="activeTab === 'history'"
          class="flex-1 flex flex-col overflow-hidden"
        >
          <GitHistorySidebar />
        </div>
        <div
          v-show="activeTab === 'pr'"
          class="flex-1 flex flex-col overflow-hidden"
        >
          <GitPrSidebar />
        </div>
      </div>

      <!-- RIGHT MAIN CONTENT -->
      <div class="flex-1 flex flex-col bg-base-200 min-w-0">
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
                {{ gitStore.selectedCommit.shortHash }} - {{ "Select a file" }}
              </span>
              <span v-else>History Log</span>
            </span>
            <span v-else>Pull Request</span>
          </div>

          <!-- Sync Buttons -->
          <div class="flex items-center gap-1">
            <button
              class="btn btn-xs btn-ghost"
              title="Fetch"
              :disabled="syncing"
              @click="handleFetch"
            >
              <BaseIcon icon="ph--arrows-clockwise" class="w-3.5 h-3.5" />
            </button>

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

            <span
              v-if="syncing"
              class="loading loading-spinner loading-xs ml-1"
            ></span>
          </div>
        </div>

        <!-- TAB MAIN CONTENT -->
        <div
          v-show="activeTab === 'changes'"
          class="flex-1 flex flex-col overflow-hidden min-h-0"
        >
          <GitChangesContent
            :selected-file="selectedFile"
            :selected-file-staged="selectedFileStaged"
            :original-content="originalContent"
            :modified-content="modifiedContent"
            :diff-content="diffContent"
            @discarded="handleDiscarded"
            @staged="handleDiscarded"
            @unstaged="handleDiscarded"
          />
        </div>
        <div
          v-show="activeTab === 'history'"
          class="flex-1 flex flex-col overflow-hidden min-h-0"
        >
          <GitHistoryContent />
        </div>
        <div
          v-show="activeTab === 'pr'"
          class="flex-1 flex flex-col overflow-hidden min-h-0"
        >
          <GitPrContent />
        </div>
      </div>
    </div>
  </BaseModal>
</template>
