<script setup lang="ts">
import { computed } from "vue";
import BaseMenu from "@/components/ui/BaseMenu.vue";
import BasePopover from "@/components/ui/BasePopover.vue";

interface Props {
  isOpen: boolean;
  triggerRect?: DOMRect | null;
  triggerElement?: HTMLElement | null;
  position?:
    | "bottom-left"
    | "bottom-center"
    | "bottom-right"
    | "top-left"
    | "top-center"
    | "top-right";
  width?: number | "trigger" | "auto";
  offset?: number;
  modal?: boolean; // 启用模态模式，用于在其他模态框内使用
  // 搜索相关
  searchable?: boolean;
  searchPlaceholder?: string;
  maxHeight?: string | number;
}

const props = withDefaults(defineProps<Props>(), {
  position: "bottom-left",
  width: "auto",
  offset: 4,
  modal: false,
  searchable: false,
  searchPlaceholder: "搜索...",
  maxHeight: "280px",
});

const emit = defineEmits<{
  (e: "update:isOpen", value: boolean): void;
  (e: "search", query: string): void;
}>();

// Map legacy 'position' to BasePopover 'placement'
type Placement =
  | "bottom-start"
  | "bottom-center"
  | "bottom-end"
  | "top-start"
  | "top-center"
  | "top-end";
const placement = computed((): Placement => {
  const posMap: Record<string, Placement> = {
    "bottom-left": "bottom-start",
    "bottom-center": "bottom-center",
    "bottom-right": "bottom-end",
    "top-left": "top-start",
    "top-center": "top-center",
    "top-right": "top-end",
  };
  return posMap[props.position] || "bottom-start";
});
</script>

<template>
  <BasePopover
    :is-open="isOpen"
    :trigger-element="triggerElement"
    :trigger-rect="triggerRect"
    :placement="placement"
    :width="width"
    :offset="offset"
    :modal="modal"
    @update:is-open="emit('update:isOpen', $event)"
  >
    <BaseMenu
      :searchable="searchable"
      :search-placeholder="searchPlaceholder"
      :max-height="maxHeight"
      @search="emit('search', $event)"
    >
      <slot />
      <template #footer>
        <slot name="footer" />
      </template>
    </BaseMenu>
  </BasePopover>
</template>
