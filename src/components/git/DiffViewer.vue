<script setup lang="ts">
import {
  ref,
  computed,
  shallowRef,
  watch,
  onMounted,
  onBeforeUnmount,
  onUnmounted,
  nextTick,
} from "vue";
import { VueMonacoDiffEditor } from "@guolao/vue-monaco-editor";
import { useGitStore } from "../../stores/git";

const props = defineProps<{
  original: string;
  modified: string;
  path?: string; // Optional path for patch generation
  isStaged?: boolean; // Whether viewing staged changes (HEAD vs INDEX)
}>();

const emit = defineEmits<{
  (e: "discarded"): void;
  (e: "staged"): void;
  (e: "unstaged"): void;
}>();

const gitStore = useGitStore();
const diffEditorRef = shallowRef<any>(null);
const containerRef = ref<HTMLElement | null>(null);

// Control editor mounting to prevent TextModel disposed error
const isEditorMounted = ref(true);

// Store button positions for overlay
interface OverlayButton {
  id: string;
  top: number;
  change: any;
  isDeletion: boolean;
}
const overlayButtons = ref<OverlayButton[]>([]);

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
  glyphMargin: false, // Disable Monaco glyph margin, we'll use custom overlay
  ignoreTrimWhitespace: false, // Show whitespace differences
};

const originalVal = computed(() => props.original);
const modifiedVal = computed(() => props.modified);

// Check if original/modified content ends with a newline
// This is crucial for generating correct git patches
const originalHasTrailingNewline = computed(
  () => props.original.endsWith("\n") || props.original.endsWith("\r\n")
);
const modifiedHasTrailingNewline = computed(
  () => props.modified.endsWith("\n") || props.modified.endsWith("\r\n")
);

let scrollDisposable: any = null;

const handleMount = (editor: any) => {
  diffEditorRef.value = editor;

  editor.onDidUpdateDiff(() => {
    nextTick(() => updateOverlayButtons());
  });

  // Listen for scroll to update button positions - both editors
  const originalEditor = editor.getOriginalEditor();
  const modifiedEditor = editor.getModifiedEditor();

  originalEditor.onDidScrollChange(() => {
    updateOverlayButtons();
  });
  modifiedEditor.onDidScrollChange(() => {
    updateOverlayButtons();
  });

  // Initial update
  nextTick(() => updateOverlayButtons());
};

const updateOverlayButtons = () => {
  if (!diffEditorRef.value || !props.path) {
    overlayButtons.value = [];
    return;
  }

  const editor = diffEditorRef.value;
  const originalEditor = editor.getOriginalEditor();
  const changes = editor.getLineChanges() || [];

  const buttons: OverlayButton[] = [];

  changes.forEach((change: any, index: number) => {
    const isDeletion = change.modifiedEndLineNumber === 0;
    const isAddition = change.originalEndLineNumber === 0;

    // Determine which editor to use for positioning
    // - Deletions: use Original Editor (the deleted line exists there)
    // - Additions: use Modified Editor (the new line only exists there)
    // - Modifications: use Original Editor (both exist, but align to original)

    let top: number;

    if (isAddition) {
      // Pure addition - use Modified Editor position
      const modifiedEditor = editor.getModifiedEditor();
      const lineNumber = change.modifiedStartLineNumber;
      if (lineNumber <= 0) return;

      const topPosition = modifiedEditor.getTopForLineNumber(lineNumber);
      const scrollTop = modifiedEditor.getScrollTop();
      top = topPosition - scrollTop;

      const editorHeight = modifiedEditor.getLayoutInfo().height;
      if (top < -20 || top > editorHeight) return;
    } else {
      // Deletion or Modification - use Original Editor position
      const lineNumber = change.originalStartLineNumber;
      if (lineNumber <= 0) return;

      const topPosition = originalEditor.getTopForLineNumber(lineNumber);
      const scrollTop = originalEditor.getScrollTop();
      top = topPosition - scrollTop;

      const editorHeight = originalEditor.getLayoutInfo().height;
      if (top < -20 || top > editorHeight) return;
    }

    buttons.push({
      id: `btn-${index}`,
      top,
      change,
      isDeletion,
    });
  });

  overlayButtons.value = buttons;
};

const handleStageClick = (button: OverlayButton) => {
  handleStageHunk(button.change);
};

const handleDiscardClick = (button: OverlayButton) => {
  if (props.isStaged) {
    // For staged files: unstage the hunk (remove from index)
    handleUnstageHunk(button.change);
  } else {
    // For unstaged files: discard the hunk (revert worktree)
    handleDiscardHunk(button.change);
  }
};

const handleStageHunk = async (change: any) => {
  if (!props.path || !diffEditorRef.value) return;

  const originalModel = diffEditorRef.value.getOriginalEditor().getModel();
  const modifiedModel = diffEditorRef.value.getModifiedEditor().getModel();

  const CONTEXT_LINES = 3;

  const orgStart = change.originalStartLineNumber;
  const orgEnd = change.originalEndLineNumber;
  const modStart = change.modifiedStartLineNumber;
  let modEnd = change.modifiedEndLineNumber;

  // Fix: If modified file has trailing newline, Monaco counts an extra empty line at the end.
  // If the change includes this ghost line, we should exclude it from the patch to match Git's behavior.
  if (
    modifiedHasTrailingNewline.value &&
    modEnd === modifiedModel.getLineCount() &&
    modifiedModel.getLineContent(modEnd) === ""
  ) {
    modEnd--;
  }

  const isAddition = orgEnd === 0 || orgEnd < orgStart;
  const isDeletion = modEnd === 0 || modEnd < modStart;

  // Calculate context ranges
  const orgLineCount = originalModel.getLineCount();

  // Determine if this is an addition (no original lines)
  const isPureAddition = orgEnd === 0 || orgEnd < orgStart;

  // Pre-context: lines before the change from original file
  // For additions, use modStart to determine how many unchanged lines precede the insertion
  let preCtxEnd: number;
  if (isPureAddition) {
    // For additions: modStart-1 lines in modified should correspond to first modStart-1 lines in original
    // Pre-context includes ALL lines that precede the insertion point
    preCtxEnd = Math.min(orgLineCount, modStart - 1);
  } else {
    preCtxEnd = orgStart > 0 ? orgStart - 1 : 0;
  }
  const preCtxStart = Math.max(1, preCtxEnd - CONTEXT_LINES + 1);

  // Post-context: lines after the change from original file
  let postCtxStart: number;
  if (isPureAddition) {
    // For additions: post-context starts from the line that maps to after the insertion
    // If modified has modStart at line 4, original line modStart-1+1 = modStart maps to after insertion
    // Actually, original lines from modStart onwards (adjusted for insertion) become post-context
    // Since modStart-1 unchanged lines exist before insertion, original lines from modStart onwards are after
    postCtxStart = modStart; // Original line modStart maps to after the inserted content
  } else {
    postCtxStart = orgEnd + 1;
  }
  const postCtxEnd = Math.min(orgLineCount, postCtxStart + CONTEXT_LINES - 1);

  // Calculate hunk header values
  const hunkOrgStart =
    preCtxEnd >= preCtxStart ? preCtxStart : orgStart > 0 ? orgStart : 1;
  const hunkModStart = hunkOrgStart;

  // Calculate change lengths
  const orgChangeLen =
    orgEnd >= orgStart && orgStart > 0 ? orgEnd - orgStart + 1 : 0;
  const modChangeLen =
    modEnd >= modStart && modStart > 0 ? modEnd - modStart + 1 : 0;

  // Trim trailing empty lines from post-context
  let adjustedPostCtxEnd = postCtxEnd;
  while (
    adjustedPostCtxEnd >= postCtxStart &&
    originalModel.getLineContent(adjustedPostCtxEnd).trim() === ""
  ) {
    adjustedPostCtxEnd--;
  }
  const postCtxLen =
    adjustedPostCtxEnd >= postCtxStart
      ? adjustedPostCtxEnd - postCtxStart + 1
      : 0;

  // Special case: when original file has no trailing newline and we're adding
  // content at the end (after the last line), the last original line needs to be
  // treated as a modification: remove (no newline) -> add (with newline)
  const isAddingAfterNoNewline =
    isPureAddition &&
    !originalHasTrailingNewline.value &&
    modStart > orgLineCount;

  // Adjust lengths if we need to convert the last context line to a change
  if (isAddingAfterNoNewline && preCtxEnd === orgLineCount) {
    // The last pre-context line becomes a remove+add pair
    // So: org side loses 1 context, gains 1 remove = same length
    // mod side loses 1 context, gains 1 add = same length
    // But we're adding modChangeLen new lines, so mod side is longer
  }

  // Recalculate lengths with the special case
  let finalOrgLen = 0;
  let finalModLen = 0;

  // Pre-context (but last line might become a change if isAddingAfterNoNewline)
  const effectivePreCtxEnd = isAddingAfterNoNewline ? preCtxEnd - 1 : preCtxEnd;
  const effectivePreCtxLen =
    effectivePreCtxEnd >= preCtxStart
      ? effectivePreCtxEnd - preCtxStart + 1
      : 0;
  finalOrgLen += effectivePreCtxLen;
  finalModLen += effectivePreCtxLen;

  // If adding after no-newline, the last original line is a change (remove + add)
  if (isAddingAfterNoNewline) {
    finalOrgLen += 1; // Remove the no-newline version
    finalModLen += 1; // Add the with-newline version
  }

  // Original changes (not applicable for pure additions, but keep for safety)
  finalOrgLen += orgChangeLen;

  // Modified changes (the new lines being added)
  finalModLen += modChangeLen;

  // Post-context
  finalOrgLen += postCtxLen;
  finalModLen += postCtxLen;

  // Build patch
  let patch = `diff --git a/${props.path} b/${props.path}\n`;
  patch += `--- a/${props.path}\n`;
  patch += `+++ b/${props.path}\n`;
  patch += `@@ -${hunkOrgStart},${finalOrgLen} +${hunkModStart},${finalModLen} @@\n`;

  // Pre-context (unchanged lines, use space prefix)
  // Stop before the last line if isAddingAfterNoNewline
  for (let i = preCtxStart; i <= effectivePreCtxEnd && i > 0; i++) {
    patch += " " + originalModel.getLineContent(i) + "\n";
  }

  // If adding after no-newline, handle the last original line as remove+add
  if (isAddingAfterNoNewline && preCtxEnd >= preCtxStart) {
    const lastOrigLine = originalModel.getLineContent(preCtxEnd);
    // Remove the no-newline version
    patch += "-" + lastOrigLine + "\n";
    patch += "\\ No newline at end of file\n";
    // Add the with-newline version (same content, but now has a newline after it)
    patch += "+" + lastOrigLine + "\n";
  }

  // Original lines (removed, use - prefix) - for modifications/deletions
  if (orgChangeLen > 0) {
    for (let i = orgStart; i <= orgEnd; i++) {
      patch += "-" + originalModel.getLineContent(i) + "\n";
    }
  }

  // Modified lines (added, use + prefix)
  if (modChangeLen > 0) {
    for (let i = modStart; i <= modEnd; i++) {
      patch += "+" + modifiedModel.getLineContent(i) + "\n";
    }
  }

  // Post-context (unchanged lines, use space prefix)
  for (
    let i = postCtxStart;
    i <= adjustedPostCtxEnd && i <= orgLineCount;
    i++
  ) {
    patch += " " + originalModel.getLineContent(i) + "\n";
  }

  try {
    await gitStore.applyPatch(patch);
    emit("staged"); // Notify parent to refresh content
  } catch (e) {
    console.error("Failed to stage hunk", e);
  }
};

// Unstage a hunk from index - creates a reverse patch to remove from index
const handleUnstageHunk = async (change: any) => {
  if (!props.path || !diffEditorRef.value) return;

  const originalModel = diffEditorRef.value.getOriginalEditor().getModel(); // HEAD
  const modifiedModel = diffEditorRef.value.getModifiedEditor().getModel(); // INDEX

  const CONTEXT_LINES = 3;

  let orgStart = change.originalStartLineNumber;
  let orgEnd = change.originalEndLineNumber;
  let modStart = change.modifiedStartLineNumber;
  let modEnd = change.modifiedEndLineNumber;

  // Fix: If modified file (Source) has trailing newline, Monaco counts an extra empty line.
  if (
    modifiedHasTrailingNewline.value &&
    modEnd === modifiedModel.getLineCount() &&
    modifiedModel.getLineContent(modEnd) === ""
  ) {
    modEnd--;
  }

  // Determine if this is addition/deletion/modification
  // Monaco convention: orgEnd=0 means no original lines (addition), modEnd=0 means no modified lines (deletion)
  const isAddition = orgEnd === 0 || orgEnd < orgStart; // No original lines, only modified
  const isDeletion = modEnd === 0 || modEnd < modStart; // No modified lines, only original

  const modLineCount = modifiedModel.getLineCount();
  const destLineCount = originalModel.getLineCount();

  // Calculate context boundaries based on which side has content
  let preCtxStart: number, preCtxEnd: number;
  let postCtxStart: number, postCtxEnd: number;

  if (isAddition) {
    // Pure addition: context comes from before/after the added lines in modified
    preCtxStart = Math.max(1, modStart - CONTEXT_LINES);
    preCtxEnd = modStart - 1;
    postCtxStart = modEnd + 1;
    postCtxEnd = Math.min(modLineCount, modEnd + CONTEXT_LINES);
  } else if (isDeletion) {
    // Pure deletion: lines exist in original but not in modified
    preCtxStart = Math.max(1, modStart - CONTEXT_LINES + 1);
    preCtxEnd = modStart; // modStart is the last line before the gap
    postCtxStart = modStart + 1;
    postCtxEnd = Math.min(modLineCount, modStart + CONTEXT_LINES);
  } else {
    // Modification: use modified positions
    preCtxStart = Math.max(1, modStart - CONTEXT_LINES);
    preCtxEnd = modStart - 1;
    postCtxStart = modEnd + 1;
    postCtxEnd = Math.min(modLineCount, modEnd + CONTEXT_LINES);
  }

  // Fix for unstaging/discarding appends to files with no trailing newline
  const isAppendNoNewline =
    isAddition &&
    !originalHasTrailingNewline.value &&
    modStart > originalModel.getLineCount();

  console.log("isAppendNoNewline check:", {
    isAddition,
    hasTrailing: originalHasTrailingNewline.value,
    modStart,
    orgLineCount: originalModel.getLineCount(),
    result: isAppendNoNewline,
  });

  if (isAppendNoNewline) {
    if (preCtxEnd >= preCtxStart) preCtxEnd--;
    modStart--;
    orgStart = destLineCount;
    orgEnd = destLineCount;
  }

  // Ensure valid ranges
  if (preCtxEnd < preCtxStart) preCtxEnd = preCtxStart - 1;
  if (postCtxEnd < postCtxStart) postCtxEnd = postCtxStart - 1;

  // Trim trailing empty lines from post-context
  let adjustedPostCtxEnd = postCtxEnd;
  while (
    adjustedPostCtxEnd >= postCtxStart &&
    modifiedModel.getLineContent(adjustedPostCtxEnd).trim() === ""
  ) {
    adjustedPostCtxEnd--;
  }

  const preCtxLen = preCtxEnd >= preCtxStart ? preCtxEnd - preCtxStart + 1 : 0;
  const postCtxLen =
    adjustedPostCtxEnd >= postCtxStart
      ? adjustedPostCtxEnd - postCtxStart + 1
      : 0;

  // Lines to remove (currently in Index)
  const removeLen =
    modStart > 0 && modEnd >= modStart ? modEnd - modStart + 1 : 0;
  // Lines to add (restore from HEAD)
  const addLen = orgStart > 0 && orgEnd >= orgStart ? orgEnd - orgStart + 1 : 0;

  const hunkOldStart =
    preCtxLen > 0 ? preCtxStart : modStart > 0 ? modStart : 1;
  const hunkOldLen = preCtxLen + removeLen + postCtxLen;
  const hunkNewStart = hunkOldStart;
  const hunkNewLen = preCtxLen + addLen + postCtxLen;

  // Build reverse patch (INDEX -> HEAD)
  let patch = `diff --git a/${props.path} b/${props.path}\n`;
  patch += `--- a/${props.path}\n`;
  patch += `+++ b/${props.path}\n`;
  patch += `@@ -${hunkOldStart},${hunkOldLen} +${hunkNewStart},${hunkNewLen} @@\n`;

  // Helper
  const addPatchLine = (
    prefix: string,
    content: string,
    isLastSource: boolean,
    isLastDest: boolean
  ) => {
    const isSourceNoNewline =
      (prefix === " " || prefix === "-") &&
      isLastSource &&
      !modifiedHasTrailingNewline.value;
    const isDestNoNewline =
      (prefix === " " || prefix === "+") &&
      isLastDest &&
      !originalHasTrailingNewline.value;

    if (isSourceNoNewline || isDestNoNewline) {
      patch += prefix + content + "\n";
      patch += "\\ No newline at end of file\n";
    } else {
      patch += prefix + content + "\n";
    }
  };

  // Pre-context from Index
  for (let i = preCtxStart; i <= preCtxEnd; i++) {
    const isLastSource =
      i === modLineCount && adjustedPostCtxEnd < postCtxStart;
    addPatchLine(" ", modifiedModel.getLineContent(i), isLastSource, false);
  }

  // Lines to remove from Index
  if (removeLen > 0) {
    for (let i = modStart; i <= modEnd; i++) {
      const isLastSource =
        i === modLineCount && adjustedPostCtxEnd < postCtxStart;
      addPatchLine("-", modifiedModel.getLineContent(i), isLastSource, false);
    }
  }

  // Lines to add from HEAD
  if (addLen > 0) {
    for (let i = orgStart; i <= orgEnd; i++) {
      const isLastDest =
        i === destLineCount && adjustedPostCtxEnd < postCtxStart;
      addPatchLine("+", originalModel.getLineContent(i), false, isLastDest);
    }
  }

  // Post-context from Index
  for (let i = postCtxStart; i <= adjustedPostCtxEnd; i++) {
    const isLastSource = i === modLineCount;
    addPatchLine(" ", modifiedModel.getLineContent(i), isLastSource, false);
  }

  console.log("Unstage patch:\n", patch);

  try {
    await gitStore.applyPatch(patch); // Apply reverse patch to index
    emit("unstaged");
  } catch (e) {
    console.error("Failed to unstage hunk", e);
  }
};

const handleDiscardHunk = async (change: any) => {
  if (!props.path || !diffEditorRef.value) return;

  const originalModel = diffEditorRef.value.getOriginalEditor().getModel();
  const modifiedModel = diffEditorRef.value.getModifiedEditor().getModel();

  const CONTEXT_LINES = 3;

  let orgStart = change.originalStartLineNumber;
  let orgEnd = change.originalEndLineNumber;
  let modStart = change.modifiedStartLineNumber;
  let modEnd = change.modifiedEndLineNumber;

  // Fix: If modified file (Source) has trailing newline, Monaco counts an extra empty line.
  if (
    modifiedHasTrailingNewline.value &&
    modEnd === modifiedModel.getLineCount() &&
    modifiedModel.getLineContent(modEnd) === ""
  ) {
    modEnd--;
  }

  // Determine if this is addition/deletion/modification
  // Monaco convention: orgEnd=0 means no original lines (addition), modEnd=0 means no modified lines (deletion)
  const isAddition = orgEnd === 0 || orgEnd < orgStart; // No original lines, only modified
  const isDeletion = modEnd === 0 || modEnd < modStart; // No modified lines, only original

  const modLineCount = modifiedModel.getLineCount();
  const destLineCount = originalModel.getLineCount();

  // Calculate context boundaries based on which side has content
  let preCtxStart: number, preCtxEnd: number;
  let postCtxStart: number, postCtxEnd: number;

  if (isAddition) {
    // Pure addition: context comes from before/after the added lines in modified
    preCtxStart = Math.max(1, modStart - CONTEXT_LINES);
    preCtxEnd = modStart - 1;
    postCtxStart = modEnd + 1;
    postCtxEnd = Math.min(modLineCount, modEnd + CONTEXT_LINES);
  } else if (isDeletion) {
    // Pure deletion: lines exist in original but not in modified
    preCtxStart = Math.max(1, modStart - CONTEXT_LINES + 1);
    preCtxEnd = modStart; // modStart is the last line before the gap
    postCtxStart = modStart + 1;
    postCtxEnd = Math.min(modLineCount, modStart + CONTEXT_LINES);
  } else {
    // Modification: use modified positions
    preCtxStart = Math.max(1, modStart - CONTEXT_LINES);
    preCtxEnd = modStart - 1;
    postCtxStart = modEnd + 1;
    postCtxEnd = Math.min(modLineCount, modEnd + CONTEXT_LINES);
  }

  // Fix for unstaging/discarding appends to files with no trailing newline
  const isAppendNoNewline =
    isAddition &&
    !originalHasTrailingNewline.value &&
    modStart > originalModel.getLineCount();

  console.log("isAppendNoNewline check:", {
    isAddition,
    hasTrailing: originalHasTrailingNewline.value,
    modStart,
    orgLineCount: originalModel.getLineCount(),
    result: isAppendNoNewline,
  });

  if (isAppendNoNewline) {
    if (preCtxEnd >= preCtxStart) preCtxEnd--;
    modStart--;
    orgStart = destLineCount;
    orgEnd = destLineCount;
  }

  // Ensure valid ranges
  if (preCtxEnd < preCtxStart) preCtxEnd = preCtxStart - 1;
  if (postCtxEnd < postCtxStart) postCtxEnd = postCtxStart - 1;

  // Trim trailing empty lines from post-context
  let adjustedPostCtxEnd = postCtxEnd;
  while (
    adjustedPostCtxEnd >= postCtxStart &&
    modifiedModel.getLineContent(adjustedPostCtxEnd).trim() === ""
  ) {
    adjustedPostCtxEnd--;
  }

  const preCtxLen = preCtxEnd >= preCtxStart ? preCtxEnd - preCtxStart + 1 : 0;
  const postCtxLen =
    adjustedPostCtxEnd >= postCtxStart
      ? adjustedPostCtxEnd - postCtxStart + 1
      : 0;

  // Lines to remove (currently in worktree)
  const removeLen =
    modStart > 0 && modEnd >= modStart ? modEnd - modStart + 1 : 0;
  // Lines to add (restore from original)
  const addLen = orgStart > 0 && orgEnd >= orgStart ? orgEnd - orgStart + 1 : 0;

  const hunkOldStart =
    preCtxLen > 0 ? preCtxStart : modStart > 0 ? modStart : 1;
  const hunkOldLen = preCtxLen + removeLen + postCtxLen;
  const hunkNewStart = hunkOldStart;
  const hunkNewLen = preCtxLen + addLen + postCtxLen;

  // Build reverse patch (Worktree -> HEAD)
  let patch = `diff --git a/${props.path} b/${props.path}\n`;
  patch += `--- a/${props.path}\n`;
  patch += `+++ b/${props.path}\n`;
  patch += `@@ -${hunkOldStart},${hunkOldLen} +${hunkNewStart},${hunkNewLen} @@\n`;

  // Helper
  const addPatchLine = (
    prefix: string,
    content: string,
    isLastSource: boolean,
    isLastDest: boolean
  ) => {
    const isSourceNoNewline =
      (prefix === " " || prefix === "-") &&
      isLastSource &&
      !modifiedHasTrailingNewline.value;
    const isDestNoNewline =
      (prefix === " " || prefix === "+") &&
      isLastDest &&
      !originalHasTrailingNewline.value;

    if (isSourceNoNewline || isDestNoNewline) {
      patch += prefix + content + "\n";
      patch += "\\ No newline at end of file\n";
    } else {
      patch += prefix + content + "\n";
    }
  };

  // Pre-context from Modified
  for (let i = preCtxStart; i <= preCtxEnd; i++) {
    const isLastSource =
      i === modLineCount && adjustedPostCtxEnd < postCtxStart;
    addPatchLine(" ", modifiedModel.getLineContent(i), isLastSource, false);
  }

  // Lines to remove from Modified
  if (removeLen > 0) {
    for (let i = modStart; i <= modEnd; i++) {
      const isLastSource =
        i === modLineCount && adjustedPostCtxEnd < postCtxStart;
      addPatchLine("-", modifiedModel.getLineContent(i), isLastSource, false);
    }
  }

  // Lines to add from Original
  if (addLen > 0) {
    for (let i = orgStart; i <= orgEnd; i++) {
      const isLastDest =
        i === destLineCount && adjustedPostCtxEnd < postCtxStart;
      addPatchLine("+", originalModel.getLineContent(i), false, isLastDest);
    }
  }

  // Post-context from Modified
  for (let i = postCtxStart; i <= adjustedPostCtxEnd; i++) {
    const isLastSource = i === modLineCount;
    addPatchLine(" ", modifiedModel.getLineContent(i), isLastSource, false);
  }

  console.log("Discard patch:\n", patch);

  try {
    await gitStore.discardHunk(patch);
    emit("discarded");
  } catch (e) {
    console.error("Failed to discard hunk", e);
  }
};

watch(
  () => props.path,
  () => {
    nextTick(() => updateOverlayButtons());
  }
);

// Before unmount: Reset the DiffEditor model to prevent TextModel disposed error
// This must happen BEFORE Vue unmounts the component
onBeforeUnmount(() => {
  // First, unmount the editor component to prevent the racing condition
  isEditorMounted.value = false;

  // Reset the editor model before disposal
  if (diffEditorRef.value) {
    try {
      // Set model to null first - this resets the DiffEditorWidget
      diffEditorRef.value.setModel(null);
    } catch (e) {
      // Ignore errors during reset
    }
  }

  // Dispose scroll listener
  if (scrollDisposable) {
    scrollDisposable.dispose();
    scrollDisposable = null;
  }

  // Clear overlay buttons
  overlayButtons.value = [];
});

onUnmounted(() => {
  // Final cleanup - editor should already be reset
  diffEditorRef.value = null;
});
</script>

<template>
  <div
    ref="containerRef"
    class="h-full w-full bg-white diff-viewer-container relative"
  >
    <VueMonacoDiffEditor
      v-if="isEditorMounted"
      :original="originalVal"
      :modified="modifiedVal"
      language="javascript"
      :options="OPTIONS"
      class="h-full w-full"
      @mount="handleMount"
    />

    <!-- Overlay buttons positioned based on Original Editor lines -->
    <div class="overlay-buttons-container">
      <div
        v-for="btn in overlayButtons"
        :key="btn.id"
        class="button-group"
        :style="{ top: btn.top + 'px' }"
      >
        <!-- Discard/Unstage button (left) -->
        <div
          class="tooltip tooltip-top z-50 hover:z-51"
          :data-tip="isStaged ? '取消暂存此变更' : '丢弃此变更'"
        >
          <button class="discard-hunk-btn" @click="handleDiscardClick(btn)">
            <svg viewBox="0 0 24 24" fill="currentColor">
              <path d="M19 13H5v-2h14v2z" />
            </svg>
          </button>
        </div>
        <!-- Stage button (right) - only show for unstaged files -->
        <div
          v-if="!isStaged"
          class="tooltip tooltip-top z-50 hover:z-51"
          :data-tip="btn.isDeletion ? '暂存此删除' : '暂存此变更'"
        >
          <button class="stage-hunk-btn" @click="handleStageClick(btn)">
            <svg viewBox="0 0 24 24" fill="currentColor">
              <path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z" />
            </svg>
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.diff-viewer-container {
  height: 100%;
}

.overlay-buttons-container {
  position: absolute;
  top: 0;
  left: 0;
  width: 24px;
  height: 100%;
  pointer-events: none;
  z-index: 10;
}

.stage-hunk-btn {
  position: absolute;
  left: -8px;
  width: 16px;
  height: 16px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background-color: var(--color-primary);
  color: var(--color-primary-content);
  cursor: pointer;
  pointer-events: auto;
  display: flex;
  align-items: center;
  justify-content: center;
  transition:
    transform 0.1s,
    filter 0.1s;
}

.stage-hunk-btn svg {
  width: 12px;
  height: 12px;
}

.stage-hunk-btn:hover {
  filter: brightness(0.85);
  transform: scale(1.15);
}

.button-group {
  position: absolute;
  display: flex;
  left: 2px;
  flex-direction: row;
  pointer-events: auto;
  z-index: 50;
}

.discard-hunk-btn {
  width: 16px;
  height: 16px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background-color: var(--color-error);
  color: var(--color-error-content);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition:
    transform 0.1s,
    filter 0.1s;
}

.discard-hunk-btn svg {
  width: 12px;
  height: 12px;
}

.discard-hunk-btn:hover {
  filter: brightness(0.85);
  transform: scale(1.15);
  z-index: 51;
}
</style>
