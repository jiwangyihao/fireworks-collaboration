<script setup lang="ts">
/**
 * DiffViewerDebug.vue
 * 临时调试页面，用于在浏览器中预览 DiffViewer 组件的渲染效果
 * 不依赖 Tauri 后端，使用 Mock 数据
 *
 * 用法：直接导航到 /diff-debug?scenario=1 即可切换场景
 *   场景 1: 简单修改
 *   场景 2: 纯新增
 *   场景 3: 纯删除
 *   场景 4: 大文件
 *   场景 5: 无差异
 *   加上 &staged=true 切换 isStaged 状态
 */
import { ref, computed, watchEffect } from "vue";
import { useRoute } from "vue-router";
import DiffViewer from "@/components/git/DiffViewer.vue";

const route = useRoute();

// === Mock 数据：模拟各种 diff 场景 ===

// 场景 1：简单修改
const scenario1Original = `import { ref, computed } from "vue";
import { useRouter } from "vue-router";

const router = useRouter();
const count = ref(0);

function increment() {
  count.value++;
}

function reset() {
  count.value = 0;
}

export { count, increment, reset };`;

const scenario1Modified = `import { ref, computed, watch } from "vue";
import { useRouter } from "vue-router";
import { useStore } from "@/views/stores/main";

const router = useRouter();
const store = useStore();
const count = ref(0);
const doubleCount = computed(() => count.value * 2);

function increment() {
  count.value++;
  store.logAction("increment");
}

function decrement() {
  count.value--;
  store.logAction("decrement");
}

function reset() {
  count.value = 0;
  store.logAction("reset");
}

watch(count, (newVal) => {
  console.log("Count changed:", newVal);
});

export { count, doubleCount, increment, decrement, reset };`;

// 场景 2：纯新增
const scenario2Original = `const config = {
  host: "localhost",
  port: 3000,
};`;

const scenario2Modified = `const config = {
  host: "localhost",
  port: 3000,
  database: {
    url: "postgresql://localhost:5432/mydb",
    pool: {
      min: 2,
      max: 10,
    },
  },
  redis: {
    host: "localhost",
    port: 6379,
  },
};`;

// 场景 3：纯删除
const scenario3Original = `/**
 * 旧版工具函数
 * @deprecated 请使用新版 utils
 */
function legacyHelper(data: any) {
  // 复杂的旧逻辑
  const result = data.map((item: any) => {
    return item.value * 2;
  });
  return result;
}

function anotherHelper() {
  return "hello";
}

export { legacyHelper, anotherHelper };`;

const scenario3Modified = `function anotherHelper() {
  return "hello";
}

export { anotherHelper };`;

// 场景 4: 大文件（测试滚动性能）
function generateLargeFile(lineCount: number, prefix: string): string {
  const lines: string[] = [];
  for (let i = 1; i <= lineCount; i++) {
    lines.push(
      `${prefix} // Line ${i}: ${prefix === "original" ? "old" : "new"} content here`,
    );
  }
  return lines.join("\n");
}

const scenario4Original = generateLargeFile(500, "original");
const scenario4Modified = (() => {
  const lines = scenario4Original.split("\n");
  // 在第 20 行后插入 5 行
  lines.splice(
    19,
    0,
    ...Array.from(
      { length: 5 },
      (_, i) => `  // NEW LINE ${i + 1}: inserted content`,
    ),
  );
  // 修改第 50 行
  lines[49] =
    "  // MODIFIED: this line was changed significantly with new logic";
  // 删除 100-105 行
  lines.splice(99, 6);
  return lines.join("\n");
})();

// === 当前选中的场景（从 URL 读取） ===
const scenarios = [
  {
    id: 1,
    name: "简单修改",
    description: "import 变更 + 新增函数 + 修改函数",
    original: scenario1Original,
    modified: scenario1Modified,
  },
  {
    id: 2,
    name: "纯新增",
    description: "配置对象中新增数据库和 Redis 配置",
    original: scenario2Original,
    modified: scenario2Modified,
  },
  {
    id: 3,
    name: "纯删除",
    description: "删除废弃的旧版工具函数",
    original: scenario3Original,
    modified: scenario3Modified,
  },
  {
    id: 4,
    name: "大文件",
    description: "500 行文件的插入/修改/删除（虚拟滚动性能测试）",
    original: scenario4Original,
    modified: scenario4Modified,
  },
  {
    id: 5,
    name: "无差异",
    description: "两侧内容完全相同",
    original: "const x = 1;\nconst y = 2;\n",
    modified: "const x = 1;\nconst y = 2;\n",
  },
];

const currentScenario = computed(() => {
  const s = Number(route.query.scenario) || 1;
  return Math.max(1, Math.min(5, s));
});

const isStaged = computed(() => route.query.staged === "true");
const isDark = computed(() => route.query.theme === "dark");
const dataTheme = computed(() => (isDark.value ? "dark" : undefined));
const showComments = computed(() => route.query.comments === "true");
const showStaging = computed(() => route.query.staging === "true");

const activeScenario = computed(
  () => scenarios.find((s) => s.id === currentScenario.value)!,
);

// Mock 事件处理
const eventLog = ref<string[]>([]);
const maxLogEntries = 20;

const addLog = (msg: string) => {
  const timestamp = new Date().toLocaleTimeString();
  eventLog.value.unshift(`[${timestamp}] ${msg}`);
  if (eventLog.value.length > maxLogEntries) {
    eventLog.value.pop();
  }
};

const handleDiscarded = () => addLog("🗑️ discarded 事件触发");
const handleStaged = () => addLog("📦 staged 事件触发");
const handleUnstaged = () => addLog("📤 unstaged 事件触发");
const handleCommentLines = (range: {
  startLine: number;
  endLine: number;
  side: "LEFT" | "RIGHT";
  startSide?: "LEFT" | "RIGHT";
}) => {
  const startSideLabel = (range.startSide || range.side) === "LEFT" ? "L" : "R";
  const endSideLabel = range.side === "LEFT" ? "L" : "R";

  addLog(
    `💬 comment-lines: ${startSideLabel}${range.startLine} - ${endSideLabel}${range.endLine}`,
  );
};
</script>

<template>
  <div class="debug-page" :data-theme="dataTheme">
    <!-- 顶部控制栏 -->
    <div class="debug-toolbar">
      <h1 class="debug-title">🔧 DiffViewer 调试面板</h1>
      <div class="toolbar-controls">
        <div class="scenario-tabs">
          <router-link
            v-for="s in scenarios"
            :key="s.id"
            :to="{
              path: '/diff-debug',
              query: { scenario: s.id, staged: isStaged ? 'true' : undefined },
            }"
            :class="['tab-btn', { active: currentScenario === s.id }]"
          >
            {{ s.name }}
          </router-link>
        </div>
        <router-link
          :to="{
            path: '/diff-debug',
            query: {
              scenario: currentScenario,
              staged: isStaged ? undefined : 'true',
            },
          }"
          class="staged-toggle-link"
        >
          {{ isStaged ? "✅ isStaged=true" : "⬜ isStaged=false" }}
        </router-link>
        <router-link
          :to="{
            path: '/diff-debug',
            query: {
              scenario: currentScenario,
              staged: isStaged ? 'true' : undefined,
              theme: isDark ? undefined : 'dark',
            },
          }"
          class="staged-toggle-link"
        >
          {{ isDark ? "🌙 暗色模式" : "☀️ 亮色模式" }}
        </router-link>
        <router-link
          :to="{
            path: '/diff-debug',
            query: {
              scenario: currentScenario,
              staged: isStaged ? 'true' : undefined,
              theme: isDark ? 'dark' : undefined,
              comments: showComments ? undefined : 'true',
              staging: showStaging ? 'true' : undefined,
            },
          }"
          class="staged-toggle-link"
        >
          {{ showComments ? "💬 评论=开" : "💬 评论=关" }}
        </router-link>
        <router-link
          :to="{
            path: '/diff-debug',
            query: {
              scenario: currentScenario,
              staged: isStaged ? 'true' : undefined,
              theme: isDark ? 'dark' : undefined,
              comments: showComments ? 'true' : undefined,
              staging: showStaging ? undefined : 'true',
            },
          }"
          class="staged-toggle-link"
        >
          {{ showStaging ? "📦 暂存=开" : "📦 暂存=关" }}
        </router-link>
      </div>
      <p class="scenario-desc">{{ activeScenario.description }}</p>
    </div>

    <!-- DiffViewer 渲染区域 -->
    <div class="diff-preview-area">
      <DiffViewer
        :key="currentScenario"
        :original="activeScenario.original"
        :modified="activeScenario.modified"
        path="mock/test-file.ts"
        :is-staged="isStaged"
        :show-comments="showComments"
        :show-staging="showStaging"
        @discarded="handleDiscarded"
        @staged="handleStaged"
        @unstaged="handleUnstaged"
        @comment-lines="handleCommentLines"
      />
    </div>

    <!-- 底部事件日志 -->
    <div class="event-log">
      <div class="log-header">
        <span>📋 事件日志</span>
        <button class="clear-btn" @click="eventLog = []">清空</button>
      </div>
      <div class="log-entries">
        <div v-if="eventLog.length === 0" class="log-empty">暂无事件...</div>
        <div v-for="(entry, i) in eventLog" :key="i" class="log-entry">
          {{ entry }}
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.debug-page {
  display: flex;
  flex-direction: column;
  height: 100vh;
  background-color: #f0f2f5;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  overflow: hidden;
}

.debug-toolbar {
  flex-shrink: 0;
  padding: 12px 16px;
  background: #ffffff;
  border-bottom: 1px solid #d0d7de;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.06);
}

.debug-title {
  font-size: 16px;
  font-weight: 600;
  margin: 0 0 8px 0;
  color: #1f2328;
}

.toolbar-controls {
  display: flex;
  align-items: center;
  gap: 16px;
}

.scenario-tabs {
  display: flex;
  gap: 4px;
}

.tab-btn {
  padding: 4px 12px;
  border: 1px solid #d0d7de;
  border-radius: 6px;
  background: #f6f8fa;
  color: #1f2328;
  font-size: 12px;
  cursor: pointer;
  transition: all 0.15s ease;
}

.tab-btn:hover {
  background: #eceef1;
}

.tab-btn.active {
  background: #0969da;
  color: #ffffff;
  border-color: #0969da;
}

.staged-toggle-link {
  padding: 4px 12px;
  border: 1px solid #d0d7de;
  border-radius: 6px;
  background: #f6f8fa;
  color: #1f2328;
  font-size: 12px;
  cursor: pointer;
  text-decoration: none;
  transition: all 0.15s ease;
}

.staged-toggle-link:hover {
  background: #eceef1;
}

.tab-btn {
  text-decoration: none;
}

.scenario-desc {
  margin: 6px 0 0;
  font-size: 12px;
  color: #656d76;
}

.diff-preview-area {
  flex: 1;
  min-height: 0;
  margin: 8px;
  border: 1px solid #d0d7de;
  border-radius: 8px;
  overflow: hidden;
  background: #ffffff;
}

.event-log {
  flex-shrink: 0;
  height: 120px;
  background: #1f2328;
  border-top: 1px solid #444;
  display: flex;
  flex-direction: column;
}

.log-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 4px 12px;
  background: #2d333b;
  color: #adbac7;
  font-size: 12px;
  font-weight: 600;
}

.clear-btn {
  padding: 2px 8px;
  border: 1px solid #444c56;
  border-radius: 4px;
  background: transparent;
  color: #adbac7;
  font-size: 11px;
  cursor: pointer;
}

.clear-btn:hover {
  background: #444c56;
}

.log-entries {
  flex: 1;
  overflow-y: auto;
  padding: 4px 12px;
}

.log-empty {
  color: #545d68;
  font-size: 12px;
  font-style: italic;
}

.log-entry {
  color: #adbac7;
  font-size: 11px;
  font-family: "SF Mono", "Menlo", monospace;
  line-height: 18px;
  border-bottom: 1px solid rgba(68, 76, 86, 0.3);
  padding: 1px 0;
}

/* === 暗色主题覆盖 === */
.debug-page[data-theme="dark"] {
  background-color: #0d1117;
}

.debug-page[data-theme="dark"] .debug-toolbar {
  background: #161b22;
  border-bottom-color: #30363d;
}

.debug-page[data-theme="dark"] .debug-title {
  color: #e6edf3;
}

.debug-page[data-theme="dark"] .tab-btn {
  border-color: #30363d;
  background: #21262d;
  color: #e6edf3;
}

.debug-page[data-theme="dark"] .tab-btn:hover {
  background: #30363d;
}

.debug-page[data-theme="dark"] .tab-btn.active {
  background: #388bfd;
  border-color: #388bfd;
  color: #ffffff;
}

.debug-page[data-theme="dark"] .staged-toggle-link {
  border-color: #30363d;
  background: #21262d;
  color: #e6edf3;
}

.debug-page[data-theme="dark"] .staged-toggle-link:hover {
  background: #30363d;
}

.debug-page[data-theme="dark"] .scenario-desc {
  color: #8b949e;
}

.debug-page[data-theme="dark"] .diff-preview-area {
  border-color: #30363d;
  background: #0d1117;
}
</style>
