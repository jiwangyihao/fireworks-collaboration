<script setup lang="ts">
import { ref, watch, nextTick, onMounted, onUnmounted } from "vue";

interface Props {
  isOpen: boolean;
  triggerElement?: HTMLElement | null;
  triggerRect?: DOMRect | null;
  /**
   * Placement strategy
   * Syntax: [side]-[alignment]
   * - Side: top, bottom, left, right
   * - Alignment: start, center, end
   */
  placement?:
    | "top-start"
    | "top-center"
    | "top-end"
    | "bottom-start"
    | "bottom-center"
    | "bottom-end"
    | "left-start"
    | "left-center"
    | "left-end"
    | "right-start"
    | "right-center"
    | "right-end";
  offset?: number;
  width?: number | "trigger" | "auto";
  zIndex?: number;
  /**
   * Use modal mode (dialog with showModal) for popover inside other modals.
   * This allows the popover to receive clicks even when inside a modal dialog.
   */
  modal?: boolean;
  teleport?: boolean;
  /**
   * Target container for teleport.
   * Defaults to "body".
   */
  teleportTo?: string | HTMLElement;
}

const props = withDefaults(defineProps<Props>(), {
  placement: "bottom-start",
  offset: 4,
  width: "auto",
  zIndex: 99999,
  modal: false,
  teleport: true,
  teleportTo: "body",
});

const emit = defineEmits<{
  (e: "update:isOpen", value: boolean): void;
}>();

const style = ref<Record<string, string>>({
  top: "0px",
  left: "0px",
  width: "auto",
});
const popoverRef = ref<HTMLElement | null>(null);
const dialogRef = ref<HTMLDialogElement | null>(null);

function handleDialogClick(event: Event) {
  // Only close if clicking the backdrop (dialog itself, not content)
  if (event.target === dialogRef.value) {
    emit("update:isOpen", false);
  }
}

// Handle right-click on backdrop to close (prevent native context menu)
function handleDialogContextMenu(event: Event) {
  // Only handle if right-clicking the backdrop (dialog itself, not content)
  if (event.target === dialogRef.value) {
    event.preventDefault();
    emit("update:isOpen", false);
  }
}
function updatePosition() {
  if (!props.isOpen) return;

  const rect =
    props.triggerRect || props.triggerElement?.getBoundingClientRect();
  if (!rect) return;

  const targetRef = props.modal ? dialogRef.value : popoverRef.value;
  const popoverRect = targetRef?.getBoundingClientRect();
  const popWidth = popoverRect?.width || 0;
  const popHeight = popoverRect?.height || 0;

  let top = 0;
  let left = 0;

  const [side, align] = props.placement.split("-");

  // Vertical Position (Top/Bottom)
  if (side === "top") {
    top = rect.top - popHeight - props.offset;
  } else if (side === "bottom") {
    top = rect.bottom + props.offset;
  } else {
    // Left/Right: vertically aligned based on 'align'
    if (align === "start") {
      top = rect.top;
    } else if (align === "center") {
      top = rect.top + rect.height / 2 - popHeight / 2;
    } else if (align === "end") {
      top = rect.bottom - popHeight;
    }
  }

  // Horizontal Position (Left/Right)
  if (side === "left") {
    left = rect.left - popWidth - props.offset;
  } else if (side === "right") {
    left = rect.right + props.offset;
  } else {
    // Top/Bottom: horizontally aligned based on 'align'
    if (align === "start") {
      left = rect.left;
    } else if (align === "center") {
      left = rect.left + rect.width / 2 - popWidth / 2;
    } else if (align === "end") {
      left = rect.right - popWidth;
    }
  }

  // Width Handling
  let w = "auto";
  if (props.width === "trigger") {
    w = `${rect.width}px`;
  } else if (typeof props.width === "number") {
    w = `${props.width}px`;
  }

  style.value = {
    top: `${top}px`,
    left: `${left}px`,
    right: "auto",
    bottom: "auto",
    width: w,
    // Always use fixed for Top Layer elements
    position: "fixed",
    // Reset margins to prevent browser alignment interference
    margin: "0",
    zIndex: props.zIndex.toString(), // Ensure z-index is applied
    // Ensure visibility overrides
    display: "block",
  };
}

// Show/hide using native popover API
function showPopover() {
  if (popoverRef.value && typeof popoverRef.value.showPopover === "function") {
    try {
      popoverRef.value.showPopover();
    } catch {
      // Already shown or not supported
    }
  }
}

function hidePopover() {
  if (popoverRef.value && typeof popoverRef.value.hidePopover === "function") {
    try {
      popoverRef.value.hidePopover();
    } catch {
      // Already hidden or not supported
    }
  }
}

// Show/hide using dialog modal API
function showModal() {
  if (dialogRef.value && typeof dialogRef.value.showModal === "function") {
    try {
      dialogRef.value.showModal();
    } catch {
      // Already shown
    }
  }
}

function closeModal() {
  if (dialogRef.value && typeof dialogRef.value.close === "function") {
    // Add closing class to trigger exit animation
    dialogRef.value.classList.add("closing");
    // Wait for animation to complete before actually closing
    setTimeout(() => {
      try {
        dialogRef.value?.close();
        dialogRef.value?.classList.remove("closing");
      } catch {
        // Already closed
      }
    }, 150); // Match animation duration
  }
}

// Handle backdrop click on dialog to close

watch(
  () => props.isOpen,
  (newVal) => {
    if (newVal) {
      nextTick(() => {
        if (props.modal) {
          showModal();
        } else {
          showPopover();
        }
        // Update position after showing
        nextTick(() => {
          updatePosition();
        });
      });
    } else {
      if (props.modal) {
        closeModal();
      } else {
        hidePopover();
      }
    }
  },
  { immediate: true }
);

watch(
  () => [props.triggerElement, props.triggerRect, props.placement],
  () => {
    if (props.isOpen) {
      nextTick(() => {
        updatePosition();
      });
    }
  },
  { deep: true }
);

// Optional: Global resize listener
function onResize() {
  if (props.isOpen) updatePosition();
}
onMounted(() => window.addEventListener("resize", onResize));
onUnmounted(() => window.removeEventListener("resize", onResize));
</script>

<template>
  <Teleport :to="teleportTo" :disabled="!teleport">
    <!-- Modal mode: use dialog with showModal -->
    <dialog
      v-if="modal"
      ref="dialogRef"
      class="base-popover-dialog"
      :style="style"
      @click="handleDialogClick"
      @contextmenu="handleDialogContextMenu"
    >
      <slot />
    </dialog>

    <!-- Non-modal mode: use native popover API -->
    <div
      v-else
      ref="popoverRef"
      popover="manual"
      class="base-popover"
      :style="style"
    >
      <slot />
    </div>
  </Teleport>
</template>

<style scoped>
.base-popover {
  /* Reset default popover styles */
  margin: 0;
  padding: 0;
  border: none;
  background: transparent;
  overflow: visible;
  /* Position fixed for manual positioning */
  position: fixed;
  /* Ensure clicks are captured */
  pointer-events: auto;
  /* Animation */
  opacity: 0;
  transform: translateY(-4px);
  transition:
    opacity 0.15s ease,
    transform 0.15s ease,
    overlay 0.15s allow-discrete,
    display 0.15s allow-discrete;
}

/* Ensure popover is visible and animated when open */
.base-popover:popover-open {
  display: block;
  opacity: 1;
  transform: translateY(0);
}

/* Starting style for enter animation */
@starting-style {
  .base-popover:popover-open {
    opacity: 0;
    transform: translateY(-4px);
  }
}

.base-popover-dialog {
  /* Reset default dialog styles */
  margin: 0;
  padding: 0;
  border: none;
  background: transparent;
  overflow: visible;
  /* Fixed positioning */
  position: fixed;
  /* Remove default max dimensions */
  max-width: none;
  max-height: none;
  /* Animation */
  opacity: 0;
  transform: translateY(-4px);
  transition:
    opacity 0.15s ease,
    transform 0.15s ease,
    display 0.15s allow-discrete;
}

/* Dialog open state with animation */
.base-popover-dialog[open] {
  opacity: 1;
  transform: translateY(0);
}

/* Dialog closing state for exit animation */
.base-popover-dialog[open].closing {
  opacity: 0;
  transform: translateY(-4px);
}

/* Starting style for enter animation */
@starting-style {
  .base-popover-dialog[open] {
    opacity: 0;
    transform: translateY(-4px);
  }
}

/* Transparent backdrop for dialog */
.base-popover-dialog::backdrop {
  background: transparent;
}
</style>
