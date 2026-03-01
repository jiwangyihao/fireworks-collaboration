<script setup lang="ts">
/**
 * GitChangesContent.vue
 * 变更 Tab 的主内容区：DiffViewer
 */
import { computed, nextTick, watch } from "vue";
import { useGitStore } from "../../../stores/git";
import DiffViewer from "../DiffViewer.vue";

const gitStore = useGitStore();

const props = defineProps<{
  selectedFile: string | null;
  selectedFileStaged: boolean;
  originalContent: string;
  modifiedContent: string;
  /** Git 后端输出的 unified diff 字符串 */
  diffContent?: string;
}>();

const emit = defineEmits<{
  (e: "discarded"): void;
  (e: "staged"): void;
  (e: "unstaged"): void;
}>();

const handleDiscarded = () => emit("discarded");
const handleStaged = () => emit("staged");
const handleUnstaged = () => emit("unstaged");
</script>

<template>
  <div class="flex-1 relative overflow-hidden min-h-0">
    <DiffViewer
      v-if="selectedFile"
      :original="originalContent"
      :modified="modifiedContent"
      :unified-diff="diffContent"
      :path="selectedFile"
      :is-staged="selectedFileStaged"
      :show-staging="true"
      @discarded="handleDiscarded"
      @staged="handleStaged"
      @unstaged="handleUnstaged"
    />
    <div
      v-if="!selectedFile"
      class="absolute inset-0 flex items-center justify-center text-gray-400 text-sm"
    >
      No file selected
    </div>
  </div>
</template>
