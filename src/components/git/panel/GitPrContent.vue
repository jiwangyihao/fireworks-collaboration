<script setup lang="ts">
/**
 * GitPrContent.vue
 * PR Tab 的主内容区
 */
import BaseIcon from "../../BaseIcon.vue";
</script>

<template>
  <div class="flex-1 flex items-center justify-center text-base-content/50">
    <div class="text-center">
      <BaseIcon
        icon="ph--git-pull-request"
        class="w-12 h-12 mx-auto mb-2 opacity-20"
      />
      <p>Manage your Pull Requests here</p>
    </div>
  </div>
</template>
