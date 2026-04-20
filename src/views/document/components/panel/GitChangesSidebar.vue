<script setup lang="ts">
/**
 * GitChangesSidebar.vue
 * 变更 Tab 的侧边栏部分：文件列表 + 提交表单
 */
import { ref, computed, onMounted } from "vue";
import { useGitStore } from "@/stores/git";
import { useToastStore } from "@/stores/toast";
import { useWorkspaceStore } from "@/stores/workspace";
import { invoke } from "@tauri-apps/api/core";
import { join } from "@tauri-apps/api/path";
import BaseIcon from "@/components/ui/BaseIcon.vue";
import ConfirmModal from "@/components/feedback/ConfirmModal.vue";
import ContextMenu from "@/components/menu/ContextMenu.vue";
import MenuItem from "@/components/menu/MenuItem.vue";
import SubMenu from "@/components/menu/SubMenu.vue";
import DropdownMenu from "@/components/menu/DropdownMenu.vue";
import {
  formatCommitMessage,
  parseCommitMessage,
} from "@/utils/commit-message";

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
const toast = useToastStore();

// Emit events to parent for content synchronization
const emit = defineEmits<{
  (e: "select-file", path: string, staged: boolean): void;
}>();

// Expose selection state to parent
const props = defineProps<{
  selectedFile: string | null;
  selectedFileStaged: boolean;
}>();

// Commit form state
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

// Context menu state
const changesContextMenuOpen = ref(false);
const changesContextMenuX = ref(0);
const changesContextMenuY = ref(0);
const changesContextMenuFile = ref<{
  path: string;
  status: string;
  _staged?: boolean;
} | null>(null);
const changesContextMenuFolders = ref<string[]>([]);

// Discard confirmation
const showDiscardConfirm = ref(false);
const discardFilePath = ref<string | null>(null);
const discardAllMode = ref(false); // true = discard all, false = discard single file

// Computed
const isAiGenerating = computed(() => gitStore.aiGenerating);
const aiGeneratingStatus = computed(
  () => gitStore.aiGeneratingStatus || "生成中...",
);
const sharedAiUnavailable = computed(() => gitStore.sharedAiAvailable === false);
const sharedAiUnavailableReason = computed(() =>
  formatSharedAiUnavailableReason(gitStore.sharedAiReason),
);

// Methods
const getStatusIcon = (status: string) => {
  if (status.includes("modified")) return "ph--pencil-simple";
  if (status.includes("untracked") || status === "added") return "ph--plus";
  if (status === "deleted") return "ph--trash";
  if (status.includes("staged")) return "ph--check";
  return "ph--file";
};

const selectFile = (path: string, staged: boolean) => {
  emit("select-file", path, staged);
};

const openChangesContextMenu = (
  event: MouseEvent,
  file: { path: string; status: string; _staged?: boolean },
) => {
  event.preventDefault();
  changesContextMenuFile.value = file;
  changesContextMenuX.value = event.clientX;
  changesContextMenuY.value = event.clientY;
  changesContextMenuOpen.value = true;

  const parts = file.path.split("/");
  const folders: string[] = [];
  for (let i = parts.length - 1; i > 0; i--) {
    folders.push(parts.slice(0, i).join("/"));
  }
  changesContextMenuFolders.value = folders;

  selectFile(file.path, file._staged ?? false);
};

const confirmDiscardFile = (path: string) => {
  discardFilePath.value = path;
  discardAllMode.value = false;
  showDiscardConfirm.value = true;
};

const executeDiscardFile = async () => {
  if (discardAllMode.value) {
    // Discard all files
    try {
      for (const file of gitStore.unstagedFiles) {
        await gitStore.discardFile(file.path);
      }
      toast.success("已丢弃所有更改");
      emit("select-file", "", false);
    } catch (e: any) {
      toast.error("丢弃失败: " + String(e));
    }
  } else if (discardFilePath.value) {
    // Discard single file
    const discardedPath = discardFilePath.value;
    try {
      await gitStore.discardFile(discardedPath);
      toast.success("已丢弃更改");
      if (props.selectedFile === discardedPath) {
        emit("select-file", "", false);
      }
    } catch (e: any) {
      toast.error("丢弃失败: " + String(e));
    }
  }
  discardFilePath.value = null;
  discardAllMode.value = false;
};

// Batch operations
const stageAll = async () => {
  // Collect paths first since refresh() updates the list
  const paths = gitStore.unstagedFiles.map((f) => f.path);
  for (const path of paths) {
    await gitStore.stageFile(path);
  }
  toast.success("已暂存所有更改");
};

const unstageAll = async () => {
  // Collect paths first since refresh() updates the list
  const paths = gitStore.stagedFiles.map((f) => f.path);
  for (const path of paths) {
    await gitStore.unstageFile(path);
  }
  toast.success("已取消暂存所有更改");
};

const confirmDiscardAll = () => {
  discardAllMode.value = true;
  showDiscardConfirm.value = true;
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
    toast.error(`打开失败: ${e.message || e}`);
  }
};

// Commit form methods
const handleCommit = async () => {
  if (!commitSubject.value.trim()) return;

  const fullMsg = formatCommitMessage({
    type: commitType.value,
    scope: commitScope.value,
    subject: commitSubject.value,
    details: commitDetails.value.filter((d) => d.trim()),
  });

  await gitStore.commit(fullMsg);

  commitType.value = "feat";
  commitScope.value = "";
  commitSubject.value = "";
  commitDetails.value = [""];

  toast.success("Commit created");
};

const generateAiMessage = async (e?: MouseEvent) => {
  if (sharedAiUnavailable.value) {
    return;
  }

  let customRepo: string | undefined;
  let customDiff: string | undefined;

  // Debug mode: Shift+Click to input custom repo path or diff
  if (e?.shiftKey) {
    const input = window.prompt(
      "DEBUG: Enter Repo Absolute Path OR Paste Diff Content:\n(Tip: Input with newlines or 'diff --git' is treated as Diff content, otherwise as Path)",
    );
    if (input) {
      if (input.includes("diff --git") || input.includes("\n")) {
        customDiff = input;
      } else {
        customRepo = input;
      }
    }
  }

  try {
    const msg = await gitStore.generateAiCommitMessage(customRepo, customDiff);
    if (msg) {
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

const addDetail = () => {
  commitDetails.value.push("");
};

const copyCommitMessage = async () => {
  const msg = {
    type: commitType.value,
    scope: commitScope.value,
    subject: commitSubject.value,
    details: commitDetails.value.filter((d) => d.trim()),
  };
  const text = formatCommitMessage(msg);
  try {
    await navigator.clipboard.writeText(text);
    toast.success("提交消息已复制");
  } catch (e) {
    toast.error("复制失败");
  }
};

const pasteCommitMessage = async () => {
  try {
    const text = await navigator.clipboard.readText();
    if (!text.trim()) return;

    const msg = parseCommitMessage(text);
    commitType.value = msg.type;
    commitScope.value = msg.scope;
    commitSubject.value = msg.subject;
    commitDetails.value = msg.details.length > 0 ? msg.details : [""];

    toast.success("提交消息已解析并填充");
  } catch (e) {
    toast.error("读取剪贴板或解析失败");
  }
};

const removeDetail = (index: number) => {
  if (commitDetails.value.length > 1) {
    commitDetails.value.splice(index, 1);
  }
};

// Auto-select first file on mount
onMounted(() => {
  const allFiles = [
    ...gitStore.stagedFiles.map((f) => ({ ...f, _staged: true })),
    ...gitStore.unstagedFiles.map((f) => ({ ...f, _staged: false })),
  ];
  if (allFiles.length > 0 && !props.selectedFile) {
    selectFile(allFiles[0].path, allFiles[0]._staged);
  }
});
</script>

<template>
  <div class="flex-1 flex flex-col">
    <!-- File List -->
    <div class="flex-1 overflow-y-auto custom-scrollbar">
      <!-- STAGED CHANGES -->
      <div v-if="gitStore.stagedFiles.length > 0" class="group">
        <div
          class="px-2 py-1 text-[10px] font-bold text-base-content/50 bg-base-200/50 flex justify-between items-center cursor-pointer hover:text-base-content"
        >
          <div class="flex items-center gap-1">
            <span>暂存的更改</span>
            <span class="badge badge-xs badge-ghost">{{
              gitStore.stagedFiles.length
            }}</span>
          </div>
          <div class="flex gap-0.5">
            <div class="tooltip tooltip-left" data-tip="取消暂存全部">
              <button
                class="btn btn-square btn-ghost btn-xs w-5 h-5 min-h-0"
                @click.stop="unstageAll"
              >
                <BaseIcon icon="ph--minus" class="w-3 h-3" />
              </button>
            </div>
          </div>
        </div>
        <DynamicScroller
          v-if="gitStore.stagedFiles.length > 0"
          :items="
            gitStore.stagedFiles.map((f, i) => ({ ...f, id: f.path, index: i }))
          "
          :min-item-size="28"
          :style="{
            height: Math.min(gitStore.stagedFiles.length * 28, 300) + 'px',
          }"
          class="flex-shrink-0"
          key-field="id"
        >
          <template #default="{ item: file, index, active }">
            <DynamicScrollerItem
              :item="file"
              :active="active"
              :size-dependencies="[file.path, selectedFile, selectedFileStaged]"
              :data-index="index"
            >
              <div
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
            </DynamicScrollerItem>
          </template>
        </DynamicScroller>
      </div>

      <!-- CHANGES -->
      <div class="group">
        <div
          class="px-2 py-1 text-[10px] font-bold text-base-content/50 bg-base-200/50 flex justify-between items-center cursor-pointer hover:text-base-content"
        >
          <div class="flex items-center gap-1">
            <span>更改</span>
            <span class="badge badge-xs badge-ghost">{{
              gitStore.unstagedFiles.length
            }}</span>
          </div>
          <div class="flex gap-0.5">
            <div class="tooltip tooltip-left" data-tip="丢弃全部">
              <button
                class="btn btn-square btn-ghost btn-xs w-5 h-5 min-h-0 text-error"
                :disabled="gitStore.unstagedFiles.length === 0"
                @click.stop="confirmDiscardAll"
              >
                <BaseIcon icon="ph--arrow-counter-clockwise" class="w-3 h-3" />
              </button>
            </div>
            <div class="tooltip tooltip-left" data-tip="暂存全部">
              <button
                class="btn btn-square btn-ghost btn-xs w-5 h-5 min-h-0"
                :disabled="gitStore.unstagedFiles.length === 0"
                @click.stop="stageAll"
              >
                <BaseIcon icon="ph--plus" class="w-3 h-3" />
              </button>
            </div>
          </div>
        </div>
        <DynamicScroller
          v-if="gitStore.unstagedFiles.length > 0"
          :items="
            gitStore.unstagedFiles.map((f, i) => ({
              ...f,
              id: f.path,
              index: i,
            }))
          "
          :min-item-size="28"
          :style="{
            height: Math.min(gitStore.unstagedFiles.length * 28, 300) + 'px',
          }"
          class="flex-shrink-0"
          key-field="id"
        >
          <template #default="{ item: file, index, active }">
            <DynamicScrollerItem
              :item="file"
              :active="active"
              :size-dependencies="[file.path, selectedFile, selectedFileStaged]"
              :data-index="index"
            >
              <div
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
            </DynamicScrollerItem>
          </template>
        </DynamicScroller>
      </div>
    </div>

    <!-- Commit Section (Fixed Bottom) -->
    <div class="p-3 border-t border-base-300 bg-base-200">
      <!-- Row 1: Type, Scope, Subject -->
      <div class="flex gap-2 mb-2">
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

        <input
          v-model="commitScope"
          type="text"
          class="input input-xs input-bordered min-w-[32px] max-w-[80px] shrink compact-input"
          :style="{ width: `${Math.max(32, commitScope.length * 7 + 12)}px` }"
          placeholder="scope"
        />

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
        <div class="flex justify-between items-center">
          <button
            class="btn btn-ghost btn-xs gap-1 text-base-content/70"
            @click="addDetail"
          >
            <BaseIcon icon="ph--plus" class="w-3 h-3" />
            添加说明
          </button>

          <div class="flex gap-0.5">
            <div class="tooltip tooltip-left" data-tip="复制提交消息">
              <button
                class="btn btn-ghost btn-xs btn-square text-base-content/70"
                @click="copyCommitMessage"
              >
                <BaseIcon icon="ph--copy" class="w-4 h-4" />
              </button>
            </div>
            <div class="tooltip tooltip-left" data-tip="从剪贴板解析">
              <button
                class="btn btn-ghost btn-xs btn-square text-base-content/70"
                @click="pasteCommitMessage"
              >
                <BaseIcon icon="ph--clipboard-text" class="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- Action Buttons -->
      <div class="flex gap-2">
        <button
          class="btn btn-xs btn-outline border-base-content/30 flex-1"
          @click="generateAiMessage"
          :disabled="isAiGenerating || sharedAiUnavailable"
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
      <p
        v-if="sharedAiUnavailable"
        class="mt-2 text-[11px] leading-4 text-warning"
      >
        共享通道暂不可用：{{ sharedAiUnavailableReason }}
      </p>
    </div>
  </div>

  <!-- Discard Confirmation Modal -->
  <ConfirmModal
    v-model="showDiscardConfirm"
    title="确认丢弃"
    confirm-text="确定"
    cancel-text="取消"
    confirm-variant="error"
    @confirm="executeDiscardFile"
  >
    <template v-if="discardAllMode">
      确定要丢弃所有 <strong>{{ gitStore.unstagedFiles.length }}</strong>
      个文件的更改吗？此操作无法撤销。
    </template>
    <template v-else>
      确定要丢弃对
      <strong>{{ discardFilePath }}</strong> 的更改吗？此操作无法撤销。
    </template>
  </ConfirmModal>

  <!-- Context Menu -->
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
.compact-input {
  padding-left: 0.25rem;
  padding-right: 0.25rem;
}
</style>
