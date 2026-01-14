<script setup lang="ts">
/**
 * GitPrSidebar.vue
 * PR Tab 的侧边栏
 */
import { ref } from "vue";
import { useGitStore } from "../../../stores/git";
import { useToastStore } from "../../../stores/toast";
import BaseIcon from "../../BaseIcon.vue";

const gitStore = useGitStore();
const toast = useToastStore();

const prTitle = ref("");
const prBody = ref("");

const handleCreatePR = async () => {
  try {
    await gitStore.createPR(prTitle.value, prBody.value);
    toast.success("PR Created Successfully");
    prTitle.value = "";
    prBody.value = "";
  } catch (e) {
    toast.error("Failed to create PR: " + String(e));
  }
};
</script>

<template>
  <div class="flex-1 flex flex-col overflow-hidden p-4">
    <div class="flex-1 overflow-y-auto space-y-4">
      <!-- Sync Status -->
      <div class="alert alert-info text-xs py-2">
        <BaseIcon icon="ph--arrows-left-right" class="w-4 h-4" />
        <span>
          Sync Status: {{ gitStore.syncStatus.ahead }} Ahead,
          {{ gitStore.syncStatus.behind }} Behind
        </span>
      </div>

      <!-- Existing PRs -->
      <div
        v-if="gitStore.prStatus"
        class="card bg-base-100 shadow-sm border border-base-300"
      >
        <div class="card-body p-3">
          <div class="flex items-center gap-2 mb-2">
            <div class="badge badge-success badge-xs">Open</div>
            <a
              :href="gitStore.prStatus.html_url"
              target="_blank"
              class="link link-hover text-xs font-bold"
            >
              {{ gitStore.prStatus.title }} #{{ gitStore.prStatus.number }}
            </a>
          </div>
        </div>
      </div>

      <!-- Create PR Form -->
      <div v-else>
        <h3 class="text-xs font-bold mb-2">Create Pull Request</h3>
        <input
          v-model="prTitle"
          type="text"
          class="input input-xs input-bordered w-full mb-2"
          placeholder="Title"
        />
        <textarea
          v-model="prBody"
          class="textarea textarea-xs textarea-bordered w-full h-32 mb-2 resize-none"
          placeholder="Description"
        ></textarea>
        <button
          class="btn btn-xs btn-primary w-full"
          :disabled="!prTitle || gitStore.loading"
          @click="handleCreatePR"
        >
          <span
            v-if="gitStore.loading"
            class="loading loading-spinner loading-xs"
          ></span>
          Push & Create PR
        </button>
      </div>
    </div>

    <!-- Helper Actions -->
    <div class="mt-auto pt-3 border-t border-base-300">
      <button
        class="btn btn-xs btn-outline w-full mb-2"
        @click="gitStore.push()"
        :disabled="gitStore.loading"
      >
        <BaseIcon icon="ph--upload-simple" class="w-3 h-3" />
        Just Push Origin
      </button>
    </div>
  </div>
</template>
