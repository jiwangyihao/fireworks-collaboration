<script setup lang="ts">
import { ref, watch } from "vue";

interface Props {
  size?: "xs" | "sm" | "md";
  class?: string;
  searchable?: boolean;
  searchPlaceholder?: string;
  maxHeight?: string | number;
}

const props = withDefaults(defineProps<Props>(), {
  size: "xs",
  searchable: false,
  searchPlaceholder: "搜索...",
});

const emit = defineEmits<{
  (e: "search", query: string): void;
}>();

const searchQuery = ref("");

watch(searchQuery, (value) => {
  emit("search", value);
});

// 重置搜索（供父组件调用）
const resetSearch = () => {
  searchQuery.value = "";
};

defineExpose({ resetSearch });
</script>

<template>
  <div
    class="menu bg-base-100 rounded-xl shadow-xl border border-base-content/10 p-1.5 overflow-hidden flex flex-col flex-nowrap overflow-y-auto"
    :class="[`menu-${size}`, $props.class]"
    :style="
      maxHeight
        ? {
            maxHeight:
              typeof maxHeight === 'number' ? maxHeight + 'px' : maxHeight,
          }
        : {}
    "
  >
    <!-- 搜索框 -->
    <div v-if="searchable" class="border-b pb-1 mb-1 border-base-200 shrink-0">
      <input
        v-model="searchQuery"
        type="text"
        class="input input-xs input-bordered w-full"
        :placeholder="searchPlaceholder"
        @click.stop
      />
    </div>

    <!-- 列表内容 -->
    <ul class="flex flex-col gap-0.5 flex-1">
      <slot />
    </ul>

    <!-- 底部插槽（可选） -->
    <slot name="footer" />
  </div>
</template>
