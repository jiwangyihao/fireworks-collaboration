<script setup lang="ts">
import { ref, computed } from "vue";
import { VueMonacoDiffEditor } from "@guolao/vue-monaco-editor";

const props = defineProps<{
  original: string;
  modified: string;
}>();

const OPTIONS = {
  originalEditable: false,
  readOnly: true,
  renderSideBySide: true, // Double columns
  minimap: { enabled: false }, // Save space
  scrollBeyondLastLine: false,
  automaticLayout: true, // Handle resizing
  wordWrap: "on",
  theme: "vs", // Light theme (GitHub-like)
  diffWordWrap: "on",
};

const originalVal = computed(() => props.original);
const modifiedVal = computed(() => props.modified);
</script>

<template>
  <div class="h-full w-full overflow-hidden bg-white diff-viewer-container">
    <VueMonacoDiffEditor
      :original="originalVal"
      :modified="modifiedVal"
      language="javascript"
      :options="OPTIONS"
      class="h-full w-full"
    />
  </div>
</template>

<style scoped>
.diff-viewer-container {
  height: 100%;
}
</style>
