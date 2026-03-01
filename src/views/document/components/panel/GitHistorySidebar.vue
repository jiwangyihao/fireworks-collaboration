<script setup lang="ts">
/**
 * GitHistorySidebar.vue
 * 历史 Tab 的侧边栏：提交列表
 */
import { ref } from "vue";
import { useGitStore, type CommitInfo } from "@/stores/git";
import { useToastStore } from "@/stores/toast";
import { useProjectStore } from "@/stores/project";
import { useWorkspaceStore } from "@/stores/workspace";
import { open as shellOpen } from "@tauri-apps/plugin-shell";
import { PROJECT_CONFIG } from "@/types/project";
import { getCommitLocation, buildCommitUrl } from "@/utils/commit-location";
import BaseIcon from "@/components/ui/BaseIcon.vue";
import ContextMenu from "@/components/menu/ContextMenu.vue";
import MenuItem from "@/components/menu/MenuItem.vue";

const gitStore = useGitStore();
const toast = useToastStore();
const projectStore = useProjectStore();

// Context menu state
const contextMenuOpen = ref(false);
const contextMenuX = ref(0);
const contextMenuY = ref(0);
const contextMenuCommit = ref<CommitInfo | null>(null);

// Methods
const openCommitContextMenu = (event: MouseEvent, commit: CommitInfo) => {
  event.preventDefault();
  contextMenuCommit.value = commit;
  contextMenuX.value = event.clientX;
  contextMenuY.value = event.clientY;
  contextMenuOpen.value = true;
  gitStore.selectCommit(commit);
};

const copyCommitSha = async () => {
  if (!contextMenuCommit.value) return;
  contextMenuOpen.value = false;
  await navigator.clipboard.writeText(contextMenuCommit.value.hash);
  toast.success("已复制 SHA");
};

const copyShortSha = async () => {
  if (!contextMenuCommit.value) return;
  contextMenuOpen.value = false;
  await navigator.clipboard.writeText(
    contextMenuCommit.value.shortHash ||
      contextMenuCommit.value.hash.slice(0, 7),
  );
  toast.success("已复制短 SHA");
};

const checkoutCommit = async () => {
  if (!contextMenuCommit.value) return;
  contextMenuOpen.value = false;
  try {
    const { startGitCheckout } = await import("@/api/tasks");
    const wsStore = useWorkspaceStore();
    const root = wsStore.activeRoot;
    if (!root) throw new Error("未找到仓库路径");
    await startGitCheckout({
      dest: root,
      reference: contextMenuCommit.value.hash,
    });
    toast.success(
      `已检出到 ${contextMenuCommit.value.shortHash || contextMenuCommit.value.hash.slice(0, 7)}`,
    );
    await gitStore.refresh();
  } catch (e: any) {
    toast.error(`检出失败: ${e.message || e}`);
  }
};

const resetToCommit = async () => {
  if (!contextMenuCommit.value) return;
  contextMenuOpen.value = false;
  const sha = contextMenuCommit.value.hash;
  const shortSha = contextMenuCommit.value.shortHash || sha.slice(0, 7);

  if (
    !confirm(
      `确定要将当前分支重置到 ${shortSha} 吗？\n警告：这将丢失所有未提交的更改 (Hard Reset)。`,
    )
  ) {
    return;
  }

  try {
    const { startGitReset } = await import("@/api/tasks");
    const wsStore = useWorkspaceStore();
    const root = wsStore.activeRoot;
    if (!root) throw new Error("未找到仓库路径");
    await startGitReset({ dest: root, reference: sha, hard: true });
    toast.success(`已重置到 ${shortSha}`);
    await gitStore.refresh();
    await gitStore.loadHistory();
  } catch (e: any) {
    toast.error(`重置失败: ${e.message || e}`);
  }
};

const revertCommit = async () => {
  if (!contextMenuCommit.value) return;
  contextMenuOpen.value = false;
  const sha = contextMenuCommit.value.hash;
  const shortSha = contextMenuCommit.value.shortHash || sha.slice(0, 7);

  if (
    !confirm(
      `确定要撤销提交 ${shortSha} 吗？\n这将创建一个新的提交来撤销此更改。`,
    )
  ) {
    return;
  }

  try {
    const { startGitRevert } = await import("@/api/tasks");
    const wsStore = useWorkspaceStore();
    const root = wsStore.activeRoot;
    if (!root) throw new Error("未找到仓库路径");
    await startGitRevert({ dest: root, commitHash: sha, autoCommit: true });
    toast.success(`已撤销提交 ${shortSha}`);
    await gitStore.refresh();
    await gitStore.loadHistory();
  } catch (e: any) {
    toast.error(`撤销失败: ${e.message || e}`);
  }
};

const viewCommitOnGitHub = async () => {
  if (!contextMenuCommit.value) return;
  contextMenuOpen.value = false;

  const sha = contextMenuCommit.value.hash;

  // 获取仓库信息
  const upstreamUrl = projectStore.upstreamRepo?.html_url;
  if (!upstreamUrl) {
    toast.error("未找到 GitHub 上游仓库配置");
    return;
  }

  const forkOwner = projectStore.currentUser;
  const forkUrl = projectStore.forkRepo?.html_url || null;

  // 智能检测提交位置
  const result = await getCommitLocation(
    sha,
    PROJECT_CONFIG.UPSTREAM_OWNER,
    PROJECT_CONFIG.UPSTREAM_REPO,
    upstreamUrl,
    forkOwner,
    forkUrl,
  );

  if (result.location === "not-pushed") {
    toast.warning("此提交尚未推送到远端，请先推送当前分支");
    return;
  }

  if (result.repoUrl) {
    const target = buildCommitUrl(result.repoUrl, sha);
    await shellOpen(target);
  }
};
</script>

<template>
  <div class="flex-1 flex flex-col overflow-hidden">
    <DynamicScroller
      v-if="gitStore.history.length > 0"
      :items="gitStore.history.map((c, i) => ({ ...c, id: c.hash, index: i }))"
      :min-item-size="48"
      class="flex-1"
      key-field="id"
    >
      <template #default="{ item: commit, index, active }">
        <DynamicScrollerItem
          :item="commit"
          :active="active"
          :size-dependencies="[commit.hash, gitStore.selectedCommit?.hash]"
          :data-index="index"
        >
          <div
            class="px-3 py-2 border-b border-base-300 cursor-pointer hover:bg-base-200"
            :class="{
              '!bg-primary !text-primary-content':
                gitStore.selectedCommit?.hash === commit.hash,
            }"
            @click="gitStore.selectCommit(commit)"
            @contextmenu.prevent="openCommitContextMenu($event, commit)"
          >
            <div class="font-bold text-xs truncate">{{ commit.message }}</div>
            <div
              class="flex justify-between items-center mt-1 text-[10px] opacity-70"
            >
              <span>{{ commit.author }}</span>
              <span>{{ commit.shortHash }}</span>
            </div>
          </div>
        </DynamicScrollerItem>
      </template>
    </DynamicScroller>
    <div
      v-if="gitStore.history.length === 0"
      class="p-4 text-center text-xs text-base-content/50"
    >
      <span v-if="gitStore.loading">加载中...</span>
      <span v-else>无提交记录</span>
    </div>
  </div>

  <!-- Context Menu -->
  <ContextMenu
    v-model="contextMenuOpen"
    :x="contextMenuX"
    :y="contextMenuY"
    modal
  >
    <MenuItem
      icon="ph--git-commit"
      label="检出此提交 (Checkout)"
      @click="checkoutCommit"
    />
    <MenuItem
      icon="ph--arrow-counter-clockwise"
      label="重置到此提交 (Hard Reset)"
      @click="resetToCommit"
    />
    <MenuItem
      icon="ph--arrow-u-up-left"
      label="撤销此提交 (Revert)"
      @click="revertCommit"
    />
    <MenuItem icon="ph--copy" label="复制 SHA" @click="copyCommitSha" />
    <MenuItem icon="ph--copy" label="复制短 SHA" @click="copyShortSha" />
    <MenuItem
      icon="ph--github-logo"
      label="在 GitHub 上查看"
      @click="viewCommitOnGitHub"
    />
  </ContextMenu>
</template>
