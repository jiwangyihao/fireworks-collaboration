import { beforeEach, describe, expect, it, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { defineComponent } from "vue";
import GitChangesSidebar from "../GitChangesSidebar.vue";
import GitPrContent from "../GitPrContent.vue";

let gitStore: any;
const toastStore = {
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  remove: vi.fn(),
};

vi.mock("@/stores/git", () => ({
  useGitStore: () => gitStore,
}));

vi.mock("@/stores/toast", () => ({
  useToastStore: () => toastStore,
}));

vi.mock("@/stores/workspace", () => ({
  useWorkspaceStore: () => ({
    activeRoot: "C:/repo",
  }),
}));

vi.mock("@/stores/project", () => ({
  useProjectStore: () => ({
    upstreamOwner: null,
    upstreamRepoName: null,
    currentUser: null,
  }),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

vi.mock("@tauri-apps/api/path", () => ({
  join: vi.fn(),
}));

vi.mock("@/composables/useAttachmentUpload", () => ({
  useAttachmentUpload: () => ({
    uploadFiles: vi.fn(),
    uploading: false,
  }),
}));

vi.mock("@/composables/useExternalLink", () => ({
  useExternalLink: () => ({
    openExternal: vi.fn(),
    handleLinkClick: vi.fn(),
  }),
}));

vi.mock("@/utils/github-api", () => ({
  graphqlQuery: vi.fn(),
  getFileContent: vi.fn(),
  createOrUpdateFile: vi.fn(),
  resolveReviewThread: vi.fn(),
  utf8ToBase64: vi.fn(),
  base64ToUtf8: vi.fn(),
}));

const MdEditorStub = defineComponent({
  name: "MdEditor",
  props: {
    enableAi: {
      type: Boolean,
      default: false,
    },
    aiDisabled: {
      type: Boolean,
      default: false,
    },
    aiLoading: {
      type: Boolean,
      default: false,
    },
  },
  emits: ["ai-generate", "update:modelValue", "upload-img"],
  template: `
    <div class="md-editor-stub">
      <button
        v-if="enableAi"
        data-testid="md-ai-button"
        :disabled="aiLoading || aiDisabled"
        @click="$emit('ai-generate')"
      >
        AI 生成
      </button>
    </div>
  `,
});

function createGitStore(overrides: Record<string, unknown> = {}) {
  return {
    aiGenerating: false,
    aiGeneratingStatus: "",
    aiPrGenerating: false,
    aiPrGeneratingStatus: "",
    sharedAiAvailable: true,
    sharedAiReason: null,
    stagedFiles: [],
    unstagedFiles: [],
    currentBranch: "feature/shared-ai",
    loading: false,
    prMode: "create",
    linkedPr: null,
    prFiles: [],
    prTimeline: [],
    prLoading: false,
    branchComparison: null,
    draftPrMetadata: {
      reviewers: [],
      assignees: [],
      labels: [],
      title: "",
      body: "",
    },
    status: {
      currentBranch: "feature/shared-ai",
    },
    commit: vi.fn(),
    refresh: vi.fn(),
    stageFile: vi.fn(),
    unstageFile: vi.fn(),
    discardFile: vi.fn(),
    generateAiCommitMessage: vi.fn(),
    generateAiPrDescription: vi.fn(),
    createPR: vi.fn(),
    push: vi.fn(),
    detectPrContext: vi.fn(),
    getFileContent: vi.fn(),
    createPrReviewCommentAction: vi.fn(),
    ...overrides,
  };
}

function createGlobalStubs() {
  return {
    BaseIcon: true,
    ConfirmModal: true,
    ContextMenu: true,
    MenuItem: true,
    SubMenu: true,
    DropdownMenu: true,
    BaseCard: true,
    MarkdownRenderer: true,
    ReviewCommentRenderer: true,
    MdEditor: MdEditorStub,
    DiffViewer: true,
    DiffSnippet: true,
  };
}

describe("git shared AI controls", () => {
  beforeEach(() => {
    gitStore = createGitStore();
    vi.clearAllMocks();
  });

  it("GitChangesSidebar 在共享通道不可用时显示提示并禁用 AI 动作", () => {
    gitStore = createGitStore({
      sharedAiAvailable: false,
      sharedAiReason: "disabled_no_embedded_seed",
    });

    const wrapper = mount(GitChangesSidebar, {
      props: {
        selectedFile: null,
        selectedFileStaged: false,
      },
      global: {
        stubs: createGlobalStubs(),
      },
    });

    expect(wrapper.text()).toContain("共享通道暂不可用");
    expect(wrapper.text()).toContain("当前构建未内置共享 AI 凭证");

    const aiButton = wrapper
      .findAll("button")
      .find((button) => button.text().includes("AI 生成"));

    expect(aiButton).toBeDefined();
    expect(aiButton?.attributes("disabled")).toBeDefined();
  });

  it("GitPrContent 在共享通道不可用时显示提示并禁用 AI 动作", () => {
    gitStore = createGitStore({
      sharedAiAvailable: false,
      sharedAiReason: "disabled_no_embedded_seed",
      prMode: "create",
    });

    const wrapper = mount(GitPrContent, {
      global: {
        stubs: createGlobalStubs(),
      },
    });

    expect(wrapper.text()).toContain("共享通道暂不可用");
    expect(wrapper.text()).toContain("当前构建未内置共享 AI 凭证");

    const aiButton = wrapper.find('[data-testid="md-ai-button"]');
    expect(aiButton.exists()).toBe(true);
    expect(aiButton.attributes("disabled")).toBeDefined();
  });
});
