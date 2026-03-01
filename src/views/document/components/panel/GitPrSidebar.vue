<script setup lang="ts">
/**
 * GitPrSidebar.vue
 * E3.5: PR Tab 侧边栏 - 准备清单 + 模式特定内容
 */
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { useGitStore } from "@/stores/git";
import { useProjectStore } from "@/stores/project";
import { useToastStore } from "@/stores/toast";
import BaseIcon from "@/components/ui/BaseIcon.vue";
import DropdownMenu from "@/components/menu/DropdownMenu.vue";
import MenuItem from "@/components/menu/MenuItem.vue";

const gitStore = useGitStore();
const projectStore = useProjectStore();
const toast = useToastStore();

// 轮询刷新
let pollInterval: ReturnType<typeof setInterval> | null = null;

onMounted(() => {
  gitStore.detectPrContext();
  pollInterval = setInterval(() => {
    if (gitStore.prMode === "detail") {
      gitStore.refreshPrDetail();
    }
  }, 60000); // 60 秒轮询，减少 API 调用
});

onUnmounted(() => {
  if (pollInterval) {
    clearInterval(pollInterval);
  }
});

// Computed
const prMode = computed(() => gitStore.prMode);
const linkedPr = computed(() => gitStore.linkedPr);
const prLoading = computed(() => gitStore.prLoading);
const prReviews = computed(() => gitStore.prReviews);
const prChecks = computed(() => gitStore.prChecks);
const currentBranch = computed(() => gitStore.currentBranch);
const syncStatus = computed(() => gitStore.syncStatus);
const hasChanges = computed(() => gitStore.hasChanges);
// 使用 prMode 来判断是否已推送，因为 detectPrContext 有更准确的检测逻辑
const hasPushed = computed(() => gitStore.prMode !== "unpushed");

// 准备清单项
const checklistItems = computed(() => {
  const isFeatureBranch =
    currentBranch.value &&
    currentBranch.value !== "main" &&
    currentBranch.value !== "master";

  const hasUncommittedChanges = hasChanges.value;
  const isPushed = hasPushed.value;
  const hasPR = prMode.value === "detail" || prMode.value === "archived";

  return [
    {
      label: "特性分支",
      detail: currentBranch.value || "未知",
      status: isFeatureBranch ? "success" : "error",
      hint: isFeatureBranch ? "" : "请切换到特性分支",
    },
    {
      label: "变更已提交",
      detail: hasUncommittedChanges
        ? `${gitStore.summary.staged + gitStore.summary.modified} 个未提交`
        : "所有变更已提交",
      status: hasUncommittedChanges ? "warning" : "success",
      hint: hasUncommittedChanges ? "请先提交变更" : "",
    },
    {
      label: "已推送远端",
      detail: isPushed
        ? syncStatus.value.ahead > 0
          ? `${syncStatus.value.ahead} 个待推送`
          : "已同步"
        : "未推送",
      status: isPushed
        ? syncStatus.value.ahead > 0
          ? "warning"
          : "success"
        : "error",
      hint: !isPushed
        ? "请推送分支"
        : syncStatus.value.ahead > 0
          ? "有新提交待推送"
          : "",
    },
    {
      label: "Pull Request",
      detail: hasPR
        ? prMode.value === "archived"
          ? `#${linkedPr.value?.number} 已合并`
          : `#${linkedPr.value?.number} 开放中`
        : "未创建",
      status: hasPR
        ? prMode.value === "archived"
          ? "info"
          : "success"
        : "neutral",
      hint: !hasPR ? "在右侧创建 PR" : "",
    },
  ];
});

// Review/Check 统计
const reviewSummary = computed(() => {
  const reviews = prReviews.value;
  const approved = reviews.filter((r) => r.state === "APPROVED").length;
  const changesRequested = reviews.filter(
    (r) => r.state === "CHANGES_REQUESTED",
  ).length;
  return { approved, changesRequested, total: reviews.length };
});

const checkSummary = computed(() => {
  const checks = prChecks.value;
  const success = checks.filter((c) => c.conclusion === "success").length;
  const failure = checks.filter((c) => c.conclusion === "failure").length;
  const pending = checks.filter(
    (c) => c.status === "in_progress" || c.status === "queued",
  ).length;
  return { success, failure, pending, total: checks.length };
});

// Actions
const handleRefresh = () => {
  gitStore.detectPrContext();
};

// PR Creation State - Logic merged
const reviewerTriggerRef = ref<HTMLElement | null>(null);
const assigneeTriggerRef = ref<HTMLElement | null>(null);
const labelTriggerRef = ref<HTMLElement | null>(null);

const selectedReviewers = ref<string[]>([
  ...gitStore.draftPrMetadata.reviewers,
]);
const selectedAssignees = ref<string[]>([
  ...gitStore.draftPrMetadata.assignees,
]);
const selectedLabels = ref<string[]>([...gitStore.draftPrMetadata.labels]);

// Selection UI State
const showReviewerSelect = ref(false);
const showAssigneeSelect = ref(false);
const showLabelSelect = ref(false);

// 本地搜索状态
const reviewerSearch = ref("");
const assigneeSearch = ref("");
const labelSearch = ref("");

// 过滤后的 collaborators（通用）
const filteredCollaborators = (search: string) => {
  const list = gitStore.collaborators || [];
  if (!search) return list;
  return list.filter((user: any) =>
    user.login.toLowerCase().includes(search.toLowerCase()),
  );
};

// 过滤后的 Reviewer 候选人（排除当前用户，因为不能自己审查自己的 PR）
const filteredReviewerCandidates = (search: string) => {
  const currentUser = projectStore.currentUser;
  const list = (gitStore.collaborators || []).filter(
    (user: any) => user.login !== currentUser,
  );
  if (!search) return list;
  return list.filter((user: any) =>
    user.login.toLowerCase().includes(search.toLowerCase()),
  );
};

// 过滤后的 labels
const filteredLabels = (search: string) => {
  const list = gitStore.labels || [];
  if (!search) return list;
  return list.filter((label: any) =>
    label.name.toLowerCase().includes(search.toLowerCase()),
  );
};

// 计算标签文字对比色（根据背景色亮度决定用白色或黑色）
const getLabelTextColor = (hexColor: string): string => {
  // 移除 # 前缀
  const hex = hexColor.replace("#", "");
  const r = parseInt(hex.substring(0, 2), 16);
  const g = parseInt(hex.substring(2, 4), 16);
  const b = parseInt(hex.substring(4, 6), 16);
  // 计算亮度 (YIQ formula)
  const luminance = (r * 299 + g * 587 + b * 114) / 1000;
  return luminance > 128 ? "#24292f" : "#ffffff";
};

// Watch for mode change to load metadata
watch(
  () => gitStore.prMode,
  (newMode) => {
    if (newMode === "create") {
      gitStore.fetchRepoMetadata();
      gitStore.fetchBranchComparison();
    } else if (newMode === "detail") {
      // 加载仓库元数据（collaborators, labels）以便编辑
      gitStore.fetchRepoMetadata();
      // 从 linkedPr 初始化选中状态
      if (gitStore.linkedPr) {
        selectedReviewers.value =
          gitStore.linkedPr.requested_reviewers?.map((u) => u.login) || [];
        selectedAssignees.value =
          gitStore.linkedPr.assignees?.map((u) => u.login) || [];
        selectedLabels.value =
          gitStore.linkedPr.labels?.map((l) => l.name) || [];
      }
    }
  },
  { immediate: true },
);

// Expose selections to GitPrContent via GitStore could be better,
// but for now let's use a shared store or event bus?
// Actually, GitPrContent calls createPR. It needs these values.
// Refactor Strategy:
// 1. Add `draftPrOptions` to GitStore to share state between Sidebar and Content.
// 2. OR: Make Sidebar the place where "Create" button lives?
//    User said "sidebar ... arranged in the remaining space on the left".
//    The "Create" button is in Content.
//    Let's add `draftPrMetadata` to GitStore for this purpose.

// For this step, I will add the UI. The state sharing needs a store update or we'll dispatch an event?
// GitPrSidebar doesn't invoke createPR.
// Let's assume we update `gitStore` with these values. I will add `setDraftPrMetadata` action to store next or used `v-model` if I could.
//
// Temporary: I will expose these via defineExpose? No, siblings.
// Best approach: Add `draftPrMetadata` to gitStore.

// For now, let's implement the UI logic.
const toggleReviewer = async (login: string) => {
  if (selectedReviewers.value.includes(login)) {
    selectedReviewers.value = selectedReviewers.value.filter(
      (u) => u !== login,
    );
  } else {
    selectedReviewers.value.push(login);
  }

  if (prMode.value === "detail") {
    await gitStore.updatePrMetadata({ reviewers: selectedReviewers.value });
  } else {
    updateStoreDraft();
  }
};

const toggleAssignee = async (login: string) => {
  if (selectedAssignees.value.includes(login)) {
    selectedAssignees.value = selectedAssignees.value.filter(
      (u) => u !== login,
    );
  } else {
    selectedAssignees.value.push(login);
  }

  if (prMode.value === "detail") {
    await gitStore.updatePrMetadata({ assignees: selectedAssignees.value });
  } else {
    updateStoreDraft();
  }
};

const toggleLabel = async (name: string) => {
  if (selectedLabels.value.includes(name)) {
    selectedLabels.value = selectedLabels.value.filter((l) => l !== name);
  } else {
    selectedLabels.value.push(name);
  }

  if (prMode.value === "detail") {
    await gitStore.updatePrMetadata({ labels: selectedLabels.value });
  } else {
    updateStoreDraft();
  }
};

const updateStoreDraft = () => {
  gitStore.setDraftPrMetadata({
    reviewers: selectedReviewers.value,
    assignees: selectedAssignees.value,
    labels: selectedLabels.value,
  });
};

// 状态图标映射
const statusIcon = (status: string) => {
  switch (status) {
    case "success":
      return "ph--check-circle-fill";
    case "warning":
      return "ph--warning-circle-fill";
    case "error":
      return "ph--x-circle-fill";
    case "info":
      return "ph--info-fill";
    default:
      return "ph--circle";
  }
};

const statusColor = (status: string) => {
  switch (status) {
    case "success":
      return "text-success";
    case "warning":
      return "text-warning";
    case "error":
      return "text-error";
    case "info":
      return "text-info";
    default:
      return "text-base-content/40";
  }
};
</script>

<template>
  <div class="flex-1 flex flex-col overflow-hidden px-2">
    <!-- Loading State -->
    <div v-if="prLoading" class="flex-1 flex items-center justify-center">
      <span class="loading loading-spinner loading-md"></span>
    </div>

    <template v-else>
      <div class="flex-1 overflow-y-auto">
        <!-- 准备清单 - 始终显示 -->
        <h3
          class="text-xs font-semibold text-base-content/70 mb-3 mt-0 uppercase tracking-wide"
        >
          准备清单
        </h3>
        <div class="space-y-3">
          <div
            v-for="(item, index) in checklistItems"
            :key="index"
            class="flex items-start gap-2"
          >
            <BaseIcon
              :icon="statusIcon(item.status)"
              :class="['w-4 h-4 mt-0.5 shrink-0', statusColor(item.status)]"
            />
            <div class="flex-1 min-w-0">
              <div class="flex items-center justify-between gap-2">
                <span class="text-xs font-medium">{{ item.label }}</span>
                <span
                  class="text-xs text-base-content/60 truncate max-w-[100px]"
                >
                  {{ item.detail }}
                </span>
              </div>
              <p
                v-if="item.hint"
                class="text-xs text-base-content/40 mt-0.5 mb-0"
              >
                {{ item.hint }}
              </p>
            </div>
          </div>
        </div>

        <!-- Detail模式：显示 Reviews 和 Checks -->
        <template v-if="prMode === 'detail'">
          <!-- ... existing detail mode content ... -->
          <div class="divider my-3"></div>
          <!-- Reviews -->
          <div class="mb-4">
            <!-- ... existing reviews content ... -->
          </div>
          <!-- CI Checks -->
          <div class="mb-4">
            <!-- ... existing checks content ... -->
          </div>
          <!-- Refresh Button -->
          <!-- ... existing refresh button ... -->
        </template>

        <!-- Create Mode: Sidebars for Selection -->
        <template v-if="prMode === 'create' || prMode === 'detail'">
          <div class="flex-1 overflow-y-auto mt-4">
            <!-- Reviewers Section -->
            <div class="mb-4 relative">
              <div
                class="flex items-center justify-between text-xs font-semibold text-base-content/70 mb-1 cursor-pointer hover:text-primary transition-colors"
                ref="reviewerTriggerRef"
                @click="showReviewerSelect = !showReviewerSelect"
              >
                <span>Reviewers</span>
                <BaseIcon icon="ph--gear" class="w-3.5 h-3.5" />
              </div>

              <!-- 选中的 Reviewers -->
              <div v-if="selectedReviewers.length > 0" class="space-y-1 mb-2">
                <div
                  v-for="login in selectedReviewers"
                  :key="login"
                  class="flex items-center gap-2 text-xs"
                >
                  <img
                    :src="
                      gitStore.collaborators?.find(
                        (u: any) => u.login === login,
                      )?.avatar_url || ''
                    "
                    class="w-5 h-5 rounded-full m-0!"
                  />
                  <span class="truncate">{{ login }}</span>
                </div>
              </div>
              <div v-else class="text-xs text-base-content/40 mb-2 italic">
                未选择 Reviewer
              </div>

              <DropdownMenu
                v-model:is-open="showReviewerSelect"
                :trigger-element="reviewerTriggerRef"
                :modal="true"
                :searchable="true"
                search-placeholder="搜索用户..."
                :width="240"
                @search="reviewerSearch = $event"
              >
                <MenuItem
                  v-for="user in filteredReviewerCandidates(reviewerSearch)"
                  :key="user.id"
                  :label="user.login"
                  :active="selectedReviewers.includes(user.login)"
                  @click="toggleReviewer(user.login)"
                >
                  <template #left>
                    <img :src="user.avatar_url" class="w-5 h-5 rounded-full" />
                  </template>
                  <template #right>
                    <BaseIcon
                      v-if="selectedReviewers.includes(user.login)"
                      icon="ph--check"
                      class="w-3.5 h-3.5 text-primary"
                    />
                  </template>
                </MenuItem>
                <li
                  v-if="filteredReviewerCandidates(reviewerSearch).length === 0"
                  class="text-xs text-base-content/40 text-center py-2"
                >
                  无结果
                </li>
              </DropdownMenu>
            </div>

            <!-- Assignees Section -->
            <div class="mb-4 relative">
              <div
                class="flex items-center justify-between text-xs font-semibold text-base-content/70 mb-1 cursor-pointer hover:text-primary transition-colors"
                ref="assigneeTriggerRef"
                @click="showAssigneeSelect = !showAssigneeSelect"
              >
                <span>Assignees</span>
                <BaseIcon icon="ph--gear" class="w-3.5 h-3.5" />
              </div>

              <!-- 选中的 Assignees -->
              <div v-if="selectedAssignees.length > 0" class="space-y-1 mb-2">
                <div
                  v-for="login in selectedAssignees"
                  :key="login"
                  class="flex items-center gap-2 text-xs"
                >
                  <img
                    :src="
                      gitStore.collaborators?.find(
                        (u: any) => u.login === login,
                      )?.avatar_url || ''
                    "
                    class="w-5 h-5 rounded-full m-0!"
                  />
                  <span class="truncate">{{ login }}</span>
                </div>
              </div>
              <div v-else class="text-xs text-base-content/40 mb-2 italic">
                未选择 Assignee
              </div>

              <DropdownMenu
                v-model:is-open="showAssigneeSelect"
                :trigger-element="assigneeTriggerRef"
                :modal="true"
                :searchable="true"
                search-placeholder="搜索用户..."
                :width="240"
                @search="assigneeSearch = $event"
              >
                <MenuItem
                  v-for="user in filteredCollaborators(assigneeSearch)"
                  :key="user.id"
                  :label="user.login"
                  :active="selectedAssignees.includes(user.login)"
                  @click="toggleAssignee(user.login)"
                >
                  <template #left>
                    <img
                      :src="user.avatar_url"
                      class="w-5 h-5 rounded-full m-0"
                    />
                  </template>
                  <template #right>
                    <BaseIcon
                      v-if="selectedAssignees.includes(user.login)"
                      icon="ph--check"
                      class="w-3.5 h-3.5 text-primary"
                    />
                  </template>
                </MenuItem>
                <li
                  v-if="filteredCollaborators(assigneeSearch).length === 0"
                  class="text-xs text-base-content/40 text-center py-2"
                >
                  无结果
                </li>
              </DropdownMenu>
            </div>

            <!-- Labels Section -->
            <div class="mb-4 relative">
              <div
                class="flex items-center justify-between text-xs font-semibold text-base-content/70 mb-1 cursor-pointer hover:text-primary transition-colors"
                ref="labelTriggerRef"
                @click="showLabelSelect = !showLabelSelect"
              >
                <span>Labels</span>
                <BaseIcon icon="ph--gear" class="w-3.5 h-3.5" />
              </div>

              <!-- 选中的 Labels -->
              <div
                v-if="selectedLabels.length > 0"
                class="flex flex-wrap gap-1 mb-2"
              >
                <span
                  v-for="name in selectedLabels"
                  :key="name"
                  class="inline-flex items-center text-xs rounded-full px-2 py-0.5 font-medium"
                  :style="{
                    backgroundColor:
                      '#' +
                      (gitStore.labels.find((l: any) => l.name === name)
                        ?.color || 'cccccc'),
                    color: getLabelTextColor(
                      gitStore.labels.find((l: any) => l.name === name)
                        ?.color || 'cccccc',
                    ),
                  }"
                >
                  {{ name }}
                </span>
              </div>
              <div v-else class="text-xs text-base-content/40 mb-2 italic">
                未选择 Label
              </div>

              <DropdownMenu
                v-model:is-open="showLabelSelect"
                :trigger-element="labelTriggerRef"
                :modal="true"
                :searchable="true"
                search-placeholder="搜索标签..."
                :width="240"
                @search="labelSearch = $event"
              >
                <MenuItem
                  v-for="label in filteredLabels(labelSearch)"
                  :key="label.id"
                  :label="label.name"
                  :active="selectedLabels.includes(label.name)"
                  @click="toggleLabel(label.name)"
                >
                  <template #left>
                    <span
                      class="w-3 h-3 rounded-full shrink-0"
                      :style="{ backgroundColor: '#' + label.color }"
                    />
                  </template>
                  <template #right>
                    <BaseIcon
                      v-if="selectedLabels.includes(label.name)"
                      icon="ph--check"
                      class="w-3.5 h-3.5 text-primary"
                    />
                  </template>
                </MenuItem>
                <li
                  v-if="filteredLabels(labelSearch).length === 0"
                  class="text-xs text-base-content/40 text-center py-2"
                >
                  无结果
                </li>
              </DropdownMenu>
            </div>
          </div>
        </template>

        <!-- Archived模式：显示合并信息 -->
        <template v-if="prMode === 'archived'">
          <div class="divider my-3"></div>
          <div class="text-center">
            <BaseIcon
              icon="ph--check-circle-fill"
              class="w-10 h-10 mx-auto mb-2 text-success opacity-60"
            />
            <p class="text-sm font-medium mb-1">任务已完成</p>
            <p class="text-xs text-base-content/60">
              PR #{{ linkedPr?.number }} 已合并
            </p>
            <p
              v-if="linkedPr?.merged_at"
              class="text-xs text-base-content/40 mt-1"
            >
              {{ new Date(linkedPr.merged_at).toLocaleDateString() }}
            </p>
          </div>
        </template>

        <!-- 其他模式：显示提示 -->
        <template v-if="prMode === 'none' || prMode === 'unpushed'">
          <div
            class="flex-1 flex flex-col items-center justify-center text-center py-4"
          >
            <template v-if="prMode === 'none'">
              <BaseIcon icon="ph--git-branch" class="w-8 h-8 mb-2 opacity-30" />
              <p class="text-xs text-base-content/50">切换到特性分支</p>
            </template>
            <template v-else-if="prMode === 'unpushed'">
              <BaseIcon
                icon="ph--cloud-arrow-up"
                class="w-8 h-8 mb-2 text-warning opacity-60"
              />
              <p class="text-xs text-base-content/50">推送后即可创建 PR</p>
            </template>
            <template v-else>
              <BaseIcon
                icon="ph--git-pull-request"
                class="w-8 h-8 mb-2 opacity-30"
              />
              <p class="text-xs text-base-content/50">在右侧创建 PR</p>
            </template>
          </div>
        </template>

        <!-- PR 创建模式下的提交列表 -->
        <template v-if="prMode === 'create'">
          <div
            v-if="gitStore.loadingComparison"
            class="flex justify-center p-4"
          >
            <span
              class="loading loading-spinner loading-sm text-base-content/30"
            ></span>
          </div>

          <template v-else-if="gitStore.branchComparison">
            <!-- Commits Header -->
            <div
              class="flex items-center justify-between text-xs font-semibold text-base-content/70 mb-2 mt-1"
            >
              <span>Commits</span>
              <div
                class="flex items-center gap-2 text-[10px] font-normal opacity-70"
              >
                <span
                  class="flex items-center gap-0.5"
                  v-if="gitStore.branchComparison.ahead_by > 0"
                >
                  <BaseIcon icon="ph--arrow-up" class="w-3 h-3 text-success" />
                  {{ gitStore.branchComparison.ahead_by }}
                </span>
                <span
                  class="flex items-center gap-0.5"
                  v-if="gitStore.branchComparison.behind_by > 0"
                >
                  <BaseIcon icon="ph--arrow-down" class="w-3 h-3 text-error" />
                  {{ gitStore.branchComparison.behind_by }}
                </span>
              </div>
            </div>

            <div class="space-y-3 pl-1">
              <div
                v-for="commit in gitStore.branchComparison.commits"
                :key="commit.sha"
                class="flex gap-2 relative pl-2 group"
              >
                <!-- Timeline visual -->
                <div
                  class="absolute left-0 top-1.5 bottom-[-14px] w-px bg-base-content/10 group-last:hidden"
                ></div>
                <div
                  class="absolute left-[-2px] top-2 w-1.5 h-1.5 rounded-full bg-base-content/20 ring-2 ring-base-100 group-hover:bg-primary transition-colors"
                ></div>

                <div class="flex-1 min-w-0 pb-1">
                  <div
                    class="text-xs font-medium truncate mb-0.5 group-hover:text-primary transition-colors"
                  >
                    {{ commit.commit.message.split("\n")[0] }}
                  </div>
                  <div
                    class="flex items-center gap-2 text-[10px] text-base-content/40 font-mono"
                  >
                    <span class="truncate max-w-[80px]">{{
                      commit.author.login || commit.commit.author.name
                    }}</span>
                    <span>{{ commit.sha.substring(0, 7) }}</span>
                  </div>
                </div>
              </div>
            </div>
          </template>
        </template>
      </div>
    </template>
  </div>
</template>
