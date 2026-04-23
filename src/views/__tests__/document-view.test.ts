import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, shallowMount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { useDocumentStore } from "@/stores/document";
import * as api from "@/api/vitepress";

const eventMocks = vi.hoisted(() => {
  const listeners = new Map<string, (event: { payload: any }) => void>();

  return {
    listeners,
    listen: vi.fn(async (eventName: string, callback: (event: any) => void) => {
      listeners.set(eventName, callback);
      return vi.fn(() => listeners.delete(eventName));
    }),
  };
});

const toastMocks = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
}));

const workspaceMocks = vi.hoisted(() => ({
  applyWorkspace: vi.fn(),
}));

const gitMocks = vi.hoisted(() => ({
  refresh: vi.fn().mockResolvedValue(undefined),
}));

const routerMocks = vi.hoisted(() => ({
  push: vi.fn(),
}));

const routeMock = vi.hoisted(() => ({
  params: {},
}));

const windowMocks = vi.hoisted(() => ({
  maximize: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/api/vitepress", () => ({
  detectVitePressProject: vi.fn(),
  checkDependencies: vi.fn(),
  installDependencies: vi.fn(),
  getDocTree: vi.fn(),
  createDocument: vi.fn(),
  createFolder: vi.fn(),
  renameItem: vi.fn(),
  deleteItem: vi.fn(),
  parseConfig: vi.fn(),
  startDevServer: vi.fn(),
  stopDevServer: vi.fn(),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: eventMocks.listen,
}));

vi.mock("@/stores/toast", () => ({
  useToastStore: () => toastMocks,
}));

vi.mock("@/stores/workspace", () => ({
  useWorkspaceStore: () => workspaceMocks,
}));

vi.mock("@/stores/git", () => ({
  useGitStore: () => gitMocks,
}));

vi.mock("vue-router", () => ({
  useRoute: () => routeMock,
  useRouter: () => routerMocks,
}));

vi.mock("@tauri-apps/plugin-shell", () => ({
  open: vi.fn(),
}));

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => windowMocks,
}));

import DocumentView from "@/views/DocumentView.vue";

function makeDependencyStatus(installed = false) {
  return {
    installed,
    bunLockExists: installed,
    bunLockbExists: false,
    nodeModulesExists: installed,
    outdated: false,
    packageManager: "bun",
  };
}

function mountView() {
  const pinia = createPinia();
  setActivePinia(pinia);

  const store = useDocumentStore();
  store.worktreePath = "/project/root";
  store.dependencyStatus = makeDependencyStatus(false) as any;

  const wrapper = shallowMount(DocumentView, {
    global: {
      plugins: [pinia],
    },
  });

  return { wrapper, store };
}

function getInstallButton(wrapper: ReturnType<typeof shallowMount>) {
  const button = wrapper
    .findAll("button")
    .find((candidate) => candidate.text().includes("安装依赖"));

  if (!button) {
    throw new Error("install button not found");
  }

  return button;
}

describe("views/DocumentView", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    eventMocks.listeners.clear();
    routeMock.params = {};
  });

  it("收到 vitepress://install-finish 成功事件后会退出安装态并重新检查依赖", async () => {
    const { wrapper, store } = mountView();
    const checkSpy = vi
      .spyOn(store, "checkProjectDependencies")
      .mockResolvedValue(undefined);
    vi.mocked(api.installDependencies).mockResolvedValue(undefined);

    await getInstallButton(wrapper).trigger("click");
    await flushPromises();

    expect(store.isInstalling).toBe(true);

    const finishHandler = eventMocks.listeners.get("vitepress://install-finish");
    expect(finishHandler).toBeTypeOf("function");

    finishHandler?.({ payload: true });
    await flushPromises();

    expect(store.isInstalling).toBe(false);
    expect(checkSpy).toHaveBeenCalledTimes(1);
    expect(toastMocks.success).toHaveBeenCalledWith("依赖安装成功");
  });

  it("安装启动即失败时不会卡在安装中状态", async () => {
    const { wrapper, store } = mountView();
    vi.mocked(api.installDependencies).mockRejectedValue(
      new Error("bundled bun missing")
    );

    await getInstallButton(wrapper).trigger("click");
    await flushPromises();

    expect(store.isInstalling).toBe(false);
    expect(wrapper.text()).toContain("安装依赖");
    expect(toastMocks.error).toHaveBeenCalledWith(
      expect.stringContaining("启动安装失败")
    );
  });
});
