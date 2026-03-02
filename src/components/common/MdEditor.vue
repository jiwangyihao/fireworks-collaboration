<script setup lang="ts">
import { shallowRef } from "vue";
import { MdEditor as MdEditorV3, NormalToolbar } from "md-editor-v3";
import "md-editor-v3/lib/style.css";
import BaseIcon from "@/components/ui/BaseIcon.vue";
// 处理外部链接
import { useExternalLink } from "@/composables/useExternalLink";

import { config } from "md-editor-v3";

config({
  markdownItConfig(mdit) {
    const defaultRender =
      mdit.renderer.rules.fence ||
      function (tokens, idx, options, env, self) {
        return self.renderToken(tokens, idx, options);
      };
    mdit.renderer.rules.fence = function (tokens, idx, options, env, self) {
      if (tokens[idx].info === "suggestion") {
        tokens[idx].info = "diff";
      }
      return defaultRender(tokens, idx, options, env, self);
    };
  },
});

const props = withDefaults(
  defineProps<{
    modelValue: string;
    placeholder?: string;
    previewTheme?: string;
    editorId?: string;
    enableAi?: boolean;
    aiLoading?: boolean;
    aiStatus?: string;
    enableSuggestion?: boolean;
    toolbars?: any[];
    preview?: boolean;
    footers?: any[];
    noUploadImg?: boolean;
  }>(),
  {
    placeholder: "添加描述...",
    previewTheme: "github",
    editorId: "pr-editor",
    enableAi: false,
    aiLoading: false,
    aiStatus: "",
    enableSuggestion: false,
    preview: true,
    noUploadImg: false,
  },
);

const emit = defineEmits<{
  "update:modelValue": [value: string];
  uploadImg: [files: File[], callback: (urls: string[]) => void];
  "ai-generate": [];
  "insert-suggestion": [];
}>();

// 编辑器实例引用
const editorRef = shallowRef<InstanceType<typeof MdEditorV3> | null>(null);

// 隐藏的文件输入框引用
const fileInputRef = shallowRef<HTMLInputElement | null>(null);

// GitHub 风格工具栏配置
import { computed } from "vue";
const toolbars = computed(() => {
  const t = props.toolbars
    ? [...props.toolbars]
    : [
        "revoke",
        "next",
        "bold",
        "italic",
        "strikeThrough",
        "title",
        "-",
        "quote",
        "unorderedList",
        "orderedList",
        "task",
        "codeRow",
        "code",
        "-",
        "link",
        "image",
        0,
        "-",
        "preview",
      ];

  if (props.enableSuggestion && !t.includes(2)) {
    const codeIdx = t.indexOf("code");
    if (codeIdx !== -1) {
      t.splice(codeIdx + 1, 0, 2);
    } else {
      t.push(2);
    }
  }

  if (props.enableAi && !t.includes(1)) {
    t.push(1);
  }

  return t;
});

const handleChange = (value: string) => {
  emit("update:modelValue", value);
};

const handleUploadImg = async (
  files: File[],
  callback: (urls: string[]) => void,
) => {
  // 忽略 md-editor-v3 的默认回调，使用自定义处理以支持不同文件类型
  processFiles(files);
};

// 触发文件选择
const triggerFileUpload = () => {
  fileInputRef.value?.click();
};

const handleFileChange = (event: Event) => {
  const input = event.target as HTMLInputElement;
  if (input.files && input.files.length > 0) {
    const files = Array.from(input.files);
    processFiles(files);
  }
  // 清空 value 以允许重复选择同一文件
  input.value = "";
};

// 处理文件上传并插入
const processFiles = (files: File[]) => {
  if (files.length > 0) {
    emit("uploadImg", files, (urls: string[]) => {
      if (urls.length > 0 && editorRef.value) {
        // 根据文件类型生成 Markdown
        const markdown = files
          .map((file, index) => {
            const url = urls[index];
            if (!url) return "";
            const isImage = file.type.startsWith("image/");
            return isImage
              ? `![${file.name}](${url})`
              : `[${file.name}](${url})`;
          })
          .filter(Boolean)
          .join("\n");

        if (markdown) {
          (editorRef.value as any).insert(() => ({
            targetValue: markdown,
            select: false,
            deviationStart: 0,
            deviationEnd: 0,
          }));
        }
      }
    });
  }
};

// 处理拖拽上传
const handleDrop = (event: DragEvent) => {
  event.preventDefault();
  // 原生 HTML5 拖拽事件（需要在 Tauri 中禁用 dragDropEnabled）
  const files = event.dataTransfer?.files;
  if (files && files.length > 0) {
    const fileList = Array.from(files);
    processFiles(fileList);
  }
};

// 处理粘贴
const handlePaste = (event: ClipboardEvent) => {
  // 只处理包含文件的情况（截图或复制的文件）
  if (event.clipboardData && event.clipboardData.files.length > 0) {
    const files = Array.from(event.clipboardData.files);
    event.preventDefault();
    event.stopPropagation(); // 阻止冒泡给编辑器，防止重复处理
    processFiles(files);
  }
};

const { handleLinkClick } = useExternalLink();
</script>

<template>
  <div
    class="md-editor-wrapper"
    @click="handleLinkClick"
    @paste.capture="handlePaste"
  >
    <MdEditorV3
      ref="editorRef"
      class="h-full!"
      :model-value="modelValue"
      :placeholder="placeholder"
      :preview-theme="previewTheme"
      :editor-id="editorId"
      :toolbars="toolbars"
      :preview="preview"
      :footers="footers"
      :no-upload-img="noUploadImg"
      language="zh-CN"
      :no-img-zoom-in="true"
      :show-code-row-number="true"
      @change="handleChange"
      @on-upload-img="handleUploadImg"
      @on-drop="handleDrop"
    >
      <template #defToolbars>
        <NormalToolbar title="上传附件" @click="triggerFileUpload">
          <template #trigger>
            <BaseIcon
              icon="streamline-plump:email-attachment-document-remix"
              size="sm"
              class="p-1"
            />
          </template>
        </NormalToolbar>

        <div v-if="enableAi" class="inline-flex items-center px-1">
          <button
            class="btn btn-xs btn-outline border-base-content/30"
            :disabled="aiLoading"
            @click="emit('ai-generate')"
          >
            <span v-if="aiLoading" class="flex items-center gap-1">
              <span class="loading loading-spinner loading-xs"></span>
              <span class="text-[10px] truncate max-w-24">{{
                aiStatus || "生成中..."
              }}</span>
            </span>
            <span v-else class="flex items-center gap-1">
              <BaseIcon icon="ph--sparkle-fill" class="w-3.5 h-3.5" />
              AI 生成
            </span>
          </button>
        </div>

        <NormalToolbar
          v-if="enableSuggestion"
          title="插入代码建议"
          @click="emit('insert-suggestion')"
        >
          <template #trigger>
            <BaseIcon icon="ph--file-code" size="sm" class="p-1" />
          </template>
        </NormalToolbar>
      </template>
    </MdEditorV3>
    <input
      ref="fileInputRef"
      type="file"
      multiple
      class="hidden"
      @change="handleFileChange"
    />
  </div>
</template>

<style scoped>
:deep(.md-editor) {
  --md-color: var(--color-base-content);
  --md-bk-color: var(--color-base-100);
  --md-bk-color-outstand: var(--color-primary);
  --md-border-color: color-mix(in oklab, var(--color-base-content) 20%, #0000);
  border-radius: var(--radius-field, 0.5rem);
}

:deep(.md-editor-toolbar-active),
:deep(.md-editor-checkbox) {
  color: var(--color-primary-content);
}

:deep(.md-editor-toolbar-item:not([disabled]):hover) {
  color: var(--color-primary-content);
}

:deep(.md-editor-dark) {
  --md-bk-color: var(--color-base-200);
}
</style>
