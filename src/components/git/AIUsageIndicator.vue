<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch } from "vue";
import { useWorkspaceStore } from "@/stores/workspace";
import { useToastStore } from "@/stores/toast";
import {
  getTokenUsage,
  loadTokenUsage,
  formatTokenCount,
  onTokenUpdate,
  type WorktreeTokenUsage,
} from "@/utils/token-tracker";
import BaseIcon from "@/components/ui/BaseIcon.vue";

const wsStore = useWorkspaceStore();
const toast = useToastStore();
let cleanupListener: (() => void) | undefined;

const tokenUsage = ref<WorktreeTokenUsage | null>(null);

const totalTokens = computed(() => {
  if (!tokenUsage.value) return 0;
  return (
    tokenUsage.value.totalPromptTokens + tokenUsage.value.totalCompletionTokens
  );
});

const formattedTokens = computed(() => formatTokenCount(totalTokens.value));

async function refreshUsage() {
  const root = wsStore.activeRoot;
  if (root) {
    // 先尝试从缓存获取
    let usage = getTokenUsage(root);
    // 如果缓存没有，从后端加载
    if (!usage) {
      usage = await loadTokenUsage(root);
    }
    tokenUsage.value = usage;
  }
}

function handleClick() {
  const promptTokens = tokenUsage.value?.totalPromptTokens || 0;
  const completionTokens = tokenUsage.value?.totalCompletionTokens || 0;

  toast.info(
    `AI Token 用量统计\n` +
      `输入: ${formatTokenCount(promptTokens)}\n` +
      `输出: ${formatTokenCount(completionTokens)}\n` +
      `总计: ${formattedTokens.value}\n`
  );
}

onMounted(() => {
  refreshUsage();

  // 注册全局 Token 更新监听
  cleanupListener = onTokenUpdate((usage) => {
    // 只有当更新的 worktree 是当前活动的 worktree 时才更新 UI
    // 使用规范化路径比较（全小写，正斜杠）
    const normalizedActiveRoot = wsStore.activeRoot
      ?.replace(/\\/g, "/")
      .toLowerCase();
    const normalizedUsagePath = usage.worktreePath
      .replace(/\\/g, "/")
      .toLowerCase();

    if (normalizedUsagePath === normalizedActiveRoot) {
      // 注意：由于 usage 是同一个对象引用，必须创建新对象才能触发 Vue 响应式更新
      tokenUsage.value = { ...usage };
    }
  });
});

onUnmounted(() => {
  if (cleanupListener) cleanupListener();
});

// Refresh when workspace changes
watch(() => wsStore.activeRoot, refreshUsage);

// Expose refresh method for external triggering
defineExpose({ refresh: refreshUsage });
</script>

<template>
  <button
    class="btn btn-xs btn-outline border-base-content/30 gap-1.5 font-normal"
    :title="`累计 Token 用量: ${formattedTokens}`"
    @click="handleClick"
  >
    <BaseIcon icon="ph--lightning" class="w-3 h-3" />
    <span>{{ formattedTokens }}</span>
  </button>
</template>
