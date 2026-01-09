<script setup lang="ts">
import { computed } from "vue";
import { useGitStore } from "../../stores/git";
import BaseIcon from "../BaseIcon.vue";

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
