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
import { DiffEditor } from "monaco-editor-vue3";
import { useGitStore } from "../../stores/git";
import {
  computeLineMapping,
  type LineMapping,
} from "../../utils/diff-line-mapper";

interface ILineChange {
  readonly originalStartLineNumber: number;
  readonly originalEndLineNumber: number;
  readonly modifiedStartLineNumber: number;
  readonly modifiedEndLineNumber: number;
}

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
  (
    e: "comment-lines",
    range: { startLine: number; endLine: number; side: "LEFT" | "RIGHT" },
  ): void;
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
const lineMapping = shallowRef<LineMapping | null>(null);

const updateLineMapping = () => {
  if (props.original && props.modified) {
    lineMapping.value = computeLineMapping(props.original, props.modified);
  }
};

watch([() => props.original, () => props.modified], updateLineMapping, {
  immediate: true,
});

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
  glyphMargin: true, // Enable Glyph Margin for Plus Widget
  ignoreTrimWhitespace: false, // Show whitespace differences
  lineNumbersMinChars: 3,
};

const originalVal = computed(() => props.original);
const modifiedVal = computed(() => props.modified);

const originalHasTrailingNewline = computed(
  () => props.original.endsWith("\n") || props.original.endsWith("\r\n"),
);
const modifiedHasTrailingNewline = computed(
  () => props.modified.endsWith("\n") || props.modified.endsWith("\r\n"),
);

let scrollDisposable: any = null;

const handleMount = (editor: any) => {
  diffEditorRef.value = editor;

  editor.onDidUpdateDiff(() => {
    nextTick(() => updateOverlayButtons());
  });

  const originalEditor = editor.getOriginalEditor();
  const modifiedEditor = editor.getModifiedEditor();

  // Scroll listeners
  originalEditor.onDidScrollChange(() => updateOverlayButtons());
  modifiedEditor.onDidScrollChange(() => updateOverlayButtons());

  // === Shared State for Synchronized Highlighting ===
  let selectionStart = 0;
  let selectionEnd = 0;
  let selectionActive = false;
  let selectionSide: "LEFT" | "RIGHT" = "RIGHT";
  const updateCallbacks: (() => void)[] = [];

  const triggerUpdates = () => {
    updateCallbacks.forEach((cb) => cb());
  };

  // === Gutter Interaction Logic (GitHub Style) ===
  const setupGutterInteraction = (
    targetEditor: any,
    side: "LEFT" | "RIGHT",
  ) => {
    // 1. Plus Widget DOM
    const plusNode = document.createElement("div");
    plusNode.className = "gutter-plus-widget";
    plusNode.innerText = "+";
    plusNode.style.display = "none";
    // Adjust position to be in the gutter/glyph margin
    plusNode.style.marginLeft = "-22px";

    // State
    let hoveredLine = 0;
    let isDragging = false;
    // Shared state (selectionStart, etc.) is defined in handleMount scope
    let decorations: string[] = [];

    // Helper to verify event ownership
    const isEventOnEditor = (e: any) => {
      // Use getDomNode() or getContainerDomNode()
      const container = targetEditor.getContainerDomNode
        ? targetEditor.getContainerDomNode()
        : targetEditor.getDomNode();
      // Use standard browser event target
      return container && container.contains(e.event.browserEvent.target);
    };

    const getWidgetPosition = () => {
      let targetLine = hoveredLine;

      if (selectionActive) {
        const activeS = selectionSide;
        const mapFromOriginal = activeS === "LEFT";

        if (side === activeS) {
          targetLine = selectionEnd;
        } else {
          // Passive side: Try to map
          const mapped = mapLine(selectionEnd, mapFromOriginal);
          if (mapped !== null && mapped > 0) {
            targetLine = mapped;
          } else {
            return null; // Hide if cannot map
          }
        }
      } else {
        if (targetLine <= 0) return null;
      }

      if (targetLine > 0) {
        return {
          position: { lineNumber: targetLine, column: 1 },
          preference: [0],
        };
      }
      return null;
    };

    // Widget Definition
    const plusWidget = {
      getId: () => `gutter.plus.widget.${side}`,
      getDomNode: () => plusNode,
      getPosition: getWidgetPosition,
    };
    targetEditor.addContentWidget(plusWidget);

    // 2. Highlight Overlay Helper (Inside Editor Context)
    const highlightNode = document.createElement("div");
    highlightNode.className = "custom-overlay-highlight";
    highlightNode.style.background = "rgba(255, 238, 128, 0.4)";
    highlightNode.style.pointerEvents = "none";
    highlightNode.style.display = "none";
    highlightNode.style.zIndex = "9999";
    highlightNode.style.position = "absolute"; // Absolute relative to Editor Root (domNode)
    highlightNode.style.minWidth = "600px";

    // Append to Editor DOM
    const mountHighlight = () => {
      const root = targetEditor.getDomNode();
      if (root) {
        root.appendChild(highlightNode);
      }
    };
    mountHighlight();

    // List of events to capture/block aggressively
    const CAPTURE_EVENTS = [
      "mousedown",
      "pointerdown",
      "mouseup",
      "click",
      "dblclick",
      "auxclick",
    ];

    // Cleanup on dispose
    if (targetEditor.onDidDispose) {
      targetEditor.onDidDispose(() => {
        if (highlightNode.parentNode) {
          highlightNode.parentNode.removeChild(highlightNode);
        }
        const index = updateCallbacks.indexOf(updateVisuals);
        if (index > -1) {
          updateCallbacks.splice(index, 1);
        }
        if (domNode) {
          CAPTURE_EVENTS.forEach((evt) => {
            domNode.removeEventListener(
              evt,
              onCaptureMouseDown as EventListener,
              true,
            );
          });
        }
      });
    }

    // Helper: Map Line Number between sides
    const mapLine = (line: number, fromOriginal: boolean): number | null => {
      // DEBUG: Trace mapLine logic
      // console.log(`[DiffViewer Debug] mapLine check: L=${line}, FromOriginal=${fromOriginal}`);

      if (diffEditorRef.value) {
        const changes = diffEditorRef.value.getLineChanges() || [];
        // console.log(`[DiffViewer Debug] Changes Count: ${changes.length}`);

        for (const change of changes) {
          if (fromOriginal) {
            // console.log(`[DiffViewer Debug] Checking Change: Org[${change.originalStartLineNumber}-${change.originalEndLineNumber}]`);
            if (
              line >= change.originalStartLineNumber &&
              line <= change.originalEndLineNumber
            ) {
              // console.log(`[DiffViewer Debug] -> Line IS in Diff (Original). Returning NULL.`);
              return null;
            }
          } else {
            if (
              line >= change.modifiedStartLineNumber &&
              line <= change.modifiedEndLineNumber
            ) {
              return null;
            }
          }
        }
      }

      // 2. Context Mapping
      if (!lineMapping.value) return null;
      const map = fromOriginal
        ? lineMapping.value.originalToModified
        : lineMapping.value.modifiedToOriginal;
      const result = map.get(line);
      // console.log(`[DiffViewer Debug] -> Context Map Result: ${result}`);
      return result !== undefined ? result : null;
    };

    // Removed redundant isLineInDiff as mapLine now handles isolation internally.

    const updateVisuals = () => {
      // 1. Plus Widget Visibility
      // Pre-calculate position to avoid "Ghost Widget" scrolling issues
      // If position is null (e.g. passive diff line), we MUST hide the node.
      const widgetPos = getWidgetPosition();

      if (widgetPos && (selectionActive || (hoveredLine > 0 && !isDragging))) {
        plusNode.style.display = "flex";
        try {
          targetEditor.layoutContentWidget(plusWidget);
        } catch (e) {}
      } else {
        plusNode.style.display = "none";
      }

      // 2. Highlight Visibility
      if (selectionActive) {
        let highlightStart: number | null = null;
        let highlightEnd: number | null = null;

        const activeStart = selectionStart;
        const activeEnd = selectionEnd;
        const activeSideVal = selectionSide;

        if (side === activeSideVal) {
          // Direct Match
          highlightStart = activeStart;
          highlightEnd = activeEnd;
        } else {
          // Mapping Needed
          // Check if the source selection is part of a diff change.
          // If it IS in a diff, we do NOT want to highlight the other side (User request: L3 != R3)
          // If it is NOT in a diff (context line), we DO want to sync.
          const mapFromOriginal = activeSideVal === "LEFT";
          if (true) {
            // New logic: mapLine returns null for Diff lines, so 'inDiff' check effectively happens inside.
            const mappedStart = mapLine(activeStart, mapFromOriginal);
            const mappedEnd = mapLine(activeEnd, mapFromOriginal);

            // Validate mapped lines to prevent "L1" jump on failure
            if (mappedStart !== null && mappedStart > 0) {
              highlightStart = mappedStart;
              highlightEnd = mappedEnd !== null ? mappedEnd : mappedStart;
            }
          }
        }

        if (highlightStart !== null && highlightStart > 0) {
          try {
            const start = highlightStart;
            const end = highlightEnd || start;
            const topStart = targetEditor.getTopForLineNumber(start);
            const scrollTop = targetEditor.getScrollTop();
            const lineHeight = targetEditor.getOption(66) || 19;

            let lineCount = end - start + 1;
            if (lineCount < 1) lineCount = 1;

            const height = lineCount * lineHeight;

            const domNode = targetEditor.getDomNode();
            if (domNode) {
              if (!highlightNode.parentNode) domNode.appendChild(highlightNode);

              const viewportY = topStart - scrollTop;

              highlightNode.style.top = `${viewportY}px`;
              highlightNode.style.left = "0px";
              highlightNode.style.marginLeft = "0px"; // Ensure no margin

              const width = domNode.clientWidth || 800;
              highlightNode.style.width = `${width}px`;

              highlightNode.style.height = `${height}px`;
              highlightNode.style.display = "block";
            }

            const range = {
              startLineNumber: start,
              startColumn: 1,
              endLineNumber: end,
              endColumn: 1,
            };
            decorations = targetEditor.deltaDecorations(decorations, [
              {
                range,
                options: {
                  isWholeLine: true,
                  marginClassName: "custom-margin-highlight",
                },
              },
            ]);
          } catch (e) {
            console.error("Highlight update failed", e);
          }
        } else {
          highlightNode.style.display = "none";
          decorations = targetEditor.deltaDecorations(decorations, []);
        }
      } else {
        highlightNode.style.display = "none";
        decorations = targetEditor.deltaDecorations(decorations, []);
      }
    };

    targetEditor.onDidScrollChange(() => updateVisuals());
    targetEditor.onDidLayoutChange(() => updateVisuals());
    updateCallbacks.push(updateVisuals);

    // Click Handler (Right Priority)
    plusNode.onclick = (e) => {
      e.stopPropagation();
      const clickedLine = selectionActive
        ? Math.min(selectionStart, selectionEnd)
        : hoveredLine;
      const clickedEndLine = selectionActive
        ? Math.max(selectionStart, selectionEnd)
        : hoveredLine;

      let targetSide = "RIGHT";
      let targetStart = clickedLine;
      let targetEnd = clickedEndLine;

      const currentSideNorm = side;

      // Logic:
      // If Context Line (Not in Diff): Always Map to RIGHT (Unified Commenting on Modify)
      // If Diff Line: Keep Original Side (Left=Deletion/Old, Right=Addition/New)
      const clickedIsOriginal = currentSideNorm === "LEFT";

      // Attempt to map. If it returns null, it's a Diff line (strict mode).
      const mappedCheck = mapLine(clickedLine, clickedIsOriginal);
      const isContextLine = mappedCheck !== null;

      if (isContextLine) {
        // Context Line -> Map to Right if possible
        if (clickedIsOriginal) {
          const mappedStart = mappedCheck; // Reuse result
          const mappedEnd = mapLine(clickedEndLine, true);
          if (mappedStart !== null) {
            targetSide = "RIGHT";
            targetStart = mappedStart;
            targetEnd = mappedEnd !== null ? mappedEnd : mappedStart;
          } else {
            targetSide = "LEFT";
          }
        } else {
          targetSide = "RIGHT";
        }
      } else {
        // Diff Line -> Keep Side
        targetSide = currentSideNorm;
      }

      emit("comment-lines", {
        startLine: targetStart,
        endLine: targetEnd,
        side: targetSide as "LEFT" | "RIGHT",
      });
    };

    // Mouse Listeners
    targetEditor.onMouseMove((e: any) => {
      if (!isEventOnEditor(e)) return;

      // Logic for dragging updates
      if (isDragging) {
        if (e.target && e.target.position) {
          selectionEnd = e.target.position.lineNumber;
          selectionActive = true;
          triggerUpdates();
        }
        return;
      }

      // Check Hover
      // 2 = LINE_NUMBERS, 3 = GLYPH_MARGIN
      if ((e.target.type === 2 || e.target.type === 3) && e.target.position) {
        hoveredLine = e.target.position.lineNumber;
      } else {
        // Only clear if not hovering the widget itself
        if (e.target.element && plusNode.contains(e.target.element)) {
          // Keep hoveredLine
        }
      }
      updateVisuals();
    });

    // Native DOM Capture Listener (Pre-Monaco)
    // We must intercept clicks BEFORE Monaco processes them to prevent sync-scrolling on ViewZones
    const domNode = targetEditor.getContainerDomNode
      ? targetEditor.getContainerDomNode()
      : targetEditor.getDomNode();

    const onCaptureMouseDown = (e: Event) => {
      if (!diffEditorRef.value) return;

      // 0. Exempt the Plus Button (Allow interaction)
      // If we are clicking the customized button, let it through.
      if (e.target && e.target instanceof Node && plusNode.contains(e.target)) {
        return;
      }

      const evt = e as MouseEvent;
      const mouseTarget = targetEditor.getTargetAtClientPoint(
        evt.clientX,
        evt.clientY,
      );

      if (!mouseTarget) return;

      const clickType = mouseTarget.type;

      // 4: GUTTER_VIEW_ZONE, 7: CONTENT_EMPTY, 8: CONTENT_VIEW_ZONE, 12: OVERVIEW_RULER
      // CRITICAL: Also Block 2 (LINE_NUMBERS) and 3 (GLYPH_MARGIN) to hijack Gutter clicks completely.
      // This prevents Monaco from sync-scrolling even on "Valid" context lines.
      if (
        clickType === 2 ||
        clickType === 3 ||
        clickType === 4 ||
        clickType === 7 ||
        clickType === 8 ||
        clickType === 12
      ) {
        // console.log(
        //   `[DiffViewer Debug] BLOCKING Gutter/ViewZone Click (Type ${clickType})`,
        // );
        e.stopPropagation();
        e.preventDefault();

        if (e.type === "mouseup") {
          isDragging = false;
          selectionActive = true;
          triggerUpdates();
          return;
        }

        // Feature: Gap Click Activation (Type 4/8)
        // If clicking a Diff Gap (ViewZone), activate the content on the OTHER side.
        if (
          (clickType === 4 || clickType === 8) &&
          (e.type === "mousedown" || e.type === "pointerdown")
        ) {
          const changes: ILineChange[] =
            diffEditorRef.value.getLineChanges() || [];
          const clickedLine = mouseTarget.position?.lineNumber || 0;

          const gapChange = changes.find((c: ILineChange) => {
            if (side === "LEFT") {
              // Gap on Left = Insertion on Right
              // Trust ViewZone presence (Type 4/8). If click happened here, map it.
              // Broaden to Start-1
              return (
                clickedLine >= c.originalStartLineNumber - 1 &&
                clickedLine <= c.originalEndLineNumber + 1
              );
            } else {
              // Gap on Right = Deletion on Left
              return (
                clickedLine >= c.modifiedStartLineNumber - 1 &&
                clickedLine <= c.modifiedEndLineNumber + 1
              );
            }
          });

          if (gapChange) {
            isDragging = true;
            selectionActive = true;
            if (side === "LEFT") {
              selectionSide = "RIGHT";
              selectionStart = gapChange.modifiedStartLineNumber;
              selectionEnd = gapChange.modifiedEndLineNumber;
            } else {
              selectionSide = "LEFT";
              selectionStart = gapChange.originalStartLineNumber;
              selectionEnd = gapChange.originalStartLineNumber; // Deletions often 1 line, or range
            }
            triggerUpdates();
            return;
          }
        }

        // For Gutter Clicks (2/3), we MUST manually trigger the Visual Selection
        // because we just killed the native event.
        if (clickType === 2 || clickType === 3) {
          if (
            mouseTarget.position &&
            (e.type === "mousedown" || e.type === "pointerdown")
          ) {
            const line = mouseTarget.position.lineNumber;
            // console.log(
            //   `[DiffViewer Debug] Manual Selection Triggered for L${line}`,
            // );
            isDragging = true;
            selectionStart = line;
            selectionEnd = line;
            selectionActive = true;
            selectionSide = side;
            triggerUpdates();
          }
        }
        return;
      }

      // Check Isloated Lines (Content Text)
      if (mouseTarget.position) {
        const line = mouseTarget.position.lineNumber;
        const currentSideNorm = side;
        const mapFromOriginal = currentSideNorm === "LEFT";
        const mapped = mapLine(line, mapFromOriginal);

        if (mapped === null) {
          // console.log(
          //   `[DiffViewer Debug] BLOCKING Isolated Line Click (L${line})`,
          // );
          e.stopPropagation();
          e.preventDefault();

          if (e.type === "mouseup") {
            isDragging = false;
            selectionActive = true;
            triggerUpdates();
            return;
          }

          // Only trigger updates on "down" events to mimic selection start
          if (e.type === "mousedown" || e.type === "pointerdown") {
            isDragging = true;
            selectionStart = line;
            selectionEnd = line;
            selectionActive = true;
            selectionSide = side;
            triggerUpdates();
          }
          return;
        }
      }
    };

    if (domNode) {
      // console.log(`[DiffViewer Debug] Attaching Capture Listener to: ${domNode.className}`);
      CAPTURE_EVENTS.forEach((evt) => {
        domNode.addEventListener(
          evt,
          onCaptureMouseDown as EventListener,
          true,
        );
      });
    }

    targetEditor.onMouseDown((e: any) => {
      // Standard Monaco Listener (Bubble Phase)
      // Used only for valid context lines now, as Capture Phase blocked the rest.
      if (!isEventOnEditor(e)) return;

      console.log(
        `[DiffViewer Debug] Standard MouseDown: Type=${e.target.type} | Line=${e.target.position?.lineNumber}`,
      );

      // Handle Gutter Clicks (Native Line Numbers)
      if ((e.target.type === 2 || e.target.type === 3) && e.target.position) {
        isDragging = true;
        selectionStart = e.target.position.lineNumber;
        selectionEnd = selectionStart;
        selectionActive = false;
        selectionSide = side;
        triggerUpdates();
        // Prevent default to stop native selection if desired, or let it happen for Context lines
        e.event.preventDefault();
      }
    });

    targetEditor.onMouseUp(() => {
      // Just check dragging state, strictly owner check might fail if mouse moved out
      if (isDragging) {
        console.log(`[DiffViewer] MouseUp ${side} EndSelection`);
        isDragging = false;
        selectionActive = true;
        triggerUpdates();
      }
    });

    targetEditor.onMouseLeave(() => {
      if (!isDragging) {
        hoveredLine = 0;
        updateVisuals();
      }
    });
  };

  setupGutterInteraction(originalEditor, "LEFT");
  setupGutterInteraction(modifiedEditor, "RIGHT");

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
    isLastDest: boolean,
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
    isLastDest: boolean,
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
  },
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
    <DiffEditor
      v-if="isEditorMounted"
      :value="modifiedVal"
      :original="originalVal"
      language="javascript"
      :options="OPTIONS"
      class="h-full w-full"
      @editor-did-mount="handleMount"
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

<style scoped>
/* Scoped styles mainly, but deep selectors for Monaco internals */
:deep(.gutter-plus-widget) {
  width: 16px;
  height: 16px;
  background-color: #0969da;
  color: white;
  border-radius: 4px;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  pointer-events: auto;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.1);
  font-size: 14px;
  line-height: 1;
  font-weight: bold;
  z-index: 100;
  transition: transform 0.1s;
}
:deep(.gutter-plus-widget:hover) {
  transform: scale(1.1);
}

:deep(.monaco-lines-selected) {
  background-color: rgba(255, 238, 128, 0.4) !important;
  border: 1px solid #0969da;
}

:deep(.monaco-lines-selected-gutter) {
  border-left: 4px solid #0969da;
  background-color: rgba(9, 105, 218, 0.1);
}

:deep(.custom-margin-highlight) {
  background-color: rgba(255, 238, 128, 0.4);
  border-left: 4px solid #0969da;
}

:deep(.monaco-editor .margin),
:deep(.monaco-editor .glyph-margin) {
  pointer-events: auto !important;
  cursor: default;
}
</style>
