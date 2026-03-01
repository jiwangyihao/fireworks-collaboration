<script setup lang="ts">
import { computed } from "vue";
import { useGitStore } from "@/stores/git";
import BaseIcon from "@/components/ui/BaseIcon.vue";

const gitStore = useGitStore();

const hasChanges = computed(() => gitStore.hasChanges);
const summary = computed(() => gitStore.summary);

const handleClick = () => {
  gitStore.openPanel();
};
</script>

<template>
  <button
    class="btn btn-xs btn-outline border-base-content/30 gap-2 font-normal"
    :class="{
      'text-base-content/70': !hasChanges,
      'text-base-content': hasChanges,
    }"
    @click="handleClick"
  >
    <BaseIcon icon="lucide--git-branch" class="w-3 h-3" />
    <span class="max-w-[100px] truncate">{{
      gitStore.currentBranch || "master"
    }}</span>

    <!-- Sync Badge -->
    <div
      v-if="gitStore.syncStatus.ahead > 0 || gitStore.syncStatus.behind > 0"
      class="badge badge-ghost badge-xs gap-1 ml-1"
      :class="{
        'text-warning': gitStore.syncStatus.behind > 0,
        'text-success': gitStore.syncStatus.ahead > 0,
      }"
    >
      <div
        v-if="gitStore.syncStatus.behind > 0"
        class="flex items-center gap-0.5"
      >
        <BaseIcon icon="ph--arrow-down" class="w-2 h-2" />
        <span>{{ gitStore.syncStatus.behind }}</span>
      </div>
      <div
        v-if="gitStore.syncStatus.ahead > 0"
        class="flex items-center gap-0.5"
      >
        <BaseIcon icon="ph--arrow-up" class="w-2 h-2" />
        <span>{{ gitStore.syncStatus.ahead }}</span>
      </div>
    </div>

    <!-- Status Badge -->
    <div v-if="hasChanges" class="badge badge-soft badge-neutral badge-xs ml-1">
      <div v-if="summary.staged > 0" class="flex items-center gap-0.5">
        <BaseIcon icon="ph--check" class="w-2 h-2" />
        <span>{{ summary.staged }}</span>
      </div>
      <div v-if="summary.modified > 0" class="flex items-center gap-0.5">
        <BaseIcon icon="ph--pencil-simple" class="w-2 h-2" />
        <span>{{ summary.modified }}</span>
      </div>
    </div>
  </button>
</template>
