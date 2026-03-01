<script setup lang="ts">
import { computed } from "vue";
import BasePopover from "@/components/ui/BasePopover.vue";
import BaseMenu from "@/components/ui/BaseMenu.vue";

interface Props {
  modelValue: boolean;
  x: number;
  y: number;
  zIndex?: number;
  /**
   * Use modal mode for context menu inside other modals.
   * This allows the menu to receive clicks even when inside a modal dialog.
   */
  modal?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  zIndex: 50,
  modal: false,
});

const emit = defineEmits<{
  (e: "update:modelValue", value: boolean): void;
}>();

// Create a virtual DOMRect based on x,y coordinates
const triggerRect = computed(() => {
  const { x, y } = props;
  return {
    top: y,
    bottom: y,
    left: x,
    right: x,
    width: 0,
    height: 0,
    x,
    y,
    toJSON: () => {},
  } as DOMRect;
});

// Forward isOpen updates to parent
function handleIsOpenUpdate(value: boolean) {
  emit("update:modelValue", value);
}
</script>

<template>
  <BasePopover
    :is-open="modelValue"
    :trigger-rect="triggerRect"
    placement="bottom-start"
    :offset="2"
    :z-index="zIndex"
    :modal="modal"
    @update:is-open="handleIsOpenUpdate"
  >
    <!-- 
      BaseMenu handles styling (bg, border, shadow).
      @click.stop prevents closing when clicking empty space inside the menu,
      allowing individual menu items to handle closure or keeping it open.
    -->
    <BaseMenu class="min-w-[160px] max-w-xs" @click.stop>
      <slot />
    </BaseMenu>
  </BasePopover>
</template>
