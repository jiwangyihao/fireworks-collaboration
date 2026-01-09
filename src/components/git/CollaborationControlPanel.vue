<script setup lang="ts">
import { ref, computed, onMounted } from "vue";
import { useGitStore } from "../../stores/git";
import { useToastStore } from "../../stores/toast";
import BaseModal from "../BaseModal.vue";
import BaseIcon from "../BaseIcon.vue";
import DiffViewer from "./DiffViewer.vue";

// Imports
// import { useWorkspaceStore } from "../../stores/workspace"; // Not used in this component directly anymore?
// Wait, check lines 10.
// Let's just remove the lines 10-12 and keep clean.
// But check if useWorkspaceStore is used elsewhere.
// Looking at previous view:
// line 1 to 100.
// line 67 used workspaceStore.
// I replaced line 67-87.
// So usage is gone.
// Let's remove the imports.
// Also gitStore calls workspaceStore internally, so we don't need it here.

const gitStore = useGitStore();
const toast = useToastStore();

// UI State
const commitMessageSummary = ref("");
const commitMessageDesc = ref("");
const selectedFile = ref<string | null>(null);
const originalContent = ref("");
const modifiedContent = ref("");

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

  // Reset
  originalContent.value = "";
  modifiedContent.value = "";

  // Fetch Original (HEAD)
  try {
    originalContent.value = await gitStore.getFileContent(path, "HEAD");
  } catch (e) {
    console.log("New file or error fetching HEAD", e);
    originalContent.value = ""; // New file?
  }

  // Fetch Modified (Local Disk / Worktree)
  try {
    modifiedContent.value = await gitStore.getFileContent(path, "WORKTREE");
  } catch (e) {
    console.error("Failed to read worktree file", e);
    modifiedContent.value = "";
  }
};

const handleCommit = async () => {
  const fullMsg =
    commitMessageSummary.value +
    (commitMessageDesc.value ? "\n\n" + commitMessageDesc.value : "");
  if (!fullMsg.trim()) return;

  await gitStore.commit(fullMsg);
  commitMessageSummary.value = "";
  commitMessageDesc.value = "";
  toast.success("Commit created");
};

const generateAiMessage = async () => {
  try {
    const msg = await gitStore.generateAiCommitMessage();
    if (msg) {
      // simple split for summary/desc
      const lines = msg.split("\n");
      commitMessageSummary.value = lines[0];
      commitMessageDesc.value = lines.slice(1).join("\n").trim();
    }
  } catch (e) {
    console.error(e);
    toast.error("AI Generation failed");
  }
};

const getStatusIcon = (status: string) => {
  if (status.includes("modified")) return "ph--pencil-simple";
  if (status.includes("untracked")) return "ph--plus";
  if (status.includes("staged")) return "ph--check";
  return "ph--file"; // default
};
</script>

<template>
  <BaseModal
    v-model="isOpen"
    title=""
    :hide-actions="true"
    :hide-header="true"
    class="github-desktop-modal"
  >
    <!-- Custom Header imitating Window Chrome if needed, or just container -->
    <div
      class="flex h-[80vh] w-full bg-base-100 border border-base-300 rounded-lg overflow-hidden"
    >
      <!-- LEFT SIDEBAR -->
      <div class="w-64 flex flex-col border-r border-base-300 bg-base-200">
        <!-- Sidebar Header -->
        <div
          class="h-12 flex items-center justify-between px-3 border-b border-base-300"
        >
          <span class="font-semibold text-xs">变更列表</span>
          <!-- No tabs, just simplified view -->
        </div>

        <!-- File List -->
        <div class="flex-1 overflow-y-auto">
          <div
            v-for="file in allFiles"
            :key="file.path"
            class="flex items-center px-2 py-1 cursor-pointer text-xs border-l-[3px] border-transparent hover:bg-base-300"
            :class="{
              '!bg-primary !text-primary-content !border-primary':
                selectedFile === file.path,
            }"
            @click="selectFile(file.path, file._staged)"
          >
            <input
              type="checkbox"
              class="checkbox checkbox-xs mr-2"
              :class="{
                'checkbox-primary border-primary-content':
                  selectedFile === file.path,
              }"
              checked
              disabled
            />
            <div class="flex-1 truncate">{{ file.path }}</div>
            <BaseIcon
              :icon="getStatusIcon(file.status)"
              class="w-3 h-3 opacity-70"
            />
          </div>
          <div
            v-if="allFiles.length === 0"
            class="p-4 text-center text-xs text-base-content/50"
          >
            没有变更
          </div>
        </div>

        <!-- Commit Section (Fixed Bottom) -->
        <div class="p-3 border-t border-base-300 bg-base-200">
          <input
            v-model="commitMessageSummary"
            type="text"
            class="input input-xs input-bordered w-full mb-2"
            placeholder="摘要（必填）"
          />
          <textarea
            v-model="commitMessageDesc"
            class="textarea textarea-xs textarea-bordered w-full h-16 mb-2 resize-none"
            placeholder="详细描述"
          ></textarea>

          <div class="flex gap-2">
            <button
              class="btn btn-xs btn-outline border-base-content/30 flex-1"
              @click="generateAiMessage"
              :disabled="isAiGenerating"
            >
              <BaseIcon icon="ph--sparkle" class="w-3 h-3" /> AI 生成
            </button>
            <button
              class="btn btn-xs btn-primary flex-1"
              :disabled="!commitMessageSummary"
              @click="handleCommit"
            >
              提交到 {{ gitStore.currentBranch }}
            </button>
          </div>
        </div>
      </div>

      <!-- RIGHT MAIN CONTENT -->
      <div class="flex-1 flex flex-col bg-white min-w-0">
        <!-- Toolbar -->
        <div
          class="h-12 flex items-center justify-between px-4 border-b border-base-300 bg-base-200"
        >
          <div class="flex items-center gap-2 text-xs">
            <BaseIcon icon="ph--git-branch" class="w-4 h-4" />
            <span class="font-semibold">{{ gitStore.currentBranch }}</span>
            <span class="opacity-50">|</span>
            <span>{{ selectedFile || "未选择文件" }}</span>
          </div>
        </div>

        <!-- Diff View -->
        <div class="flex-1 overflow-hidden relative">
          <DiffViewer :original="originalContent" :modified="modifiedContent" />
          <!-- Empty State -->
          <div
            v-if="!selectedFile"
            class="absolute inset-0 flex items-center justify-center text-gray-400 text-sm"
          >
            No file selected
          </div>
        </div>
      </div>
    </div>
  </BaseModal>
</template>

<style scoped>
:deep(.modal-box) {
  max-width: 90vw !important;
  width: 1000px !important;
  padding: 0 !important;
  border-radius: 8px;
  overflow: hidden;
  background: transparent;
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.2);
}
</style>
