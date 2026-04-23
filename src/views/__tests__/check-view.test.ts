import { describe, it, expect, vi, beforeEach } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { createMemoryHistory, createRouter } from "vue-router";
import { ref } from "vue";

const githubAuthMocks = vi.hoisted(() => ({
  exchangeCodeForToken: vi.fn(),
  getUserInfo: vi.fn(),
  loadAccessToken: vi.fn(),
  removeAccessToken: vi.fn(),
  saveAccessToken: vi.fn(),
  startOAuthFlow: vi.fn(),
  syncCredentialToBackend: vi.fn(),
  validateToken: vi.fn(),
}));

const oauthServerMocks = vi.hoisted(() => ({
  createCallbackServer: vi.fn(),
  close: vi.fn(),
}));

const ipPoolMocks = vi.hoisted(() => ({
  startIpPoolPreheater: vi.fn(),
}));

vi.mock("../../utils/github-auth", () => ({
  exchangeCodeForToken: githubAuthMocks.exchangeCodeForToken,
  getUserInfo: githubAuthMocks.getUserInfo,
  loadAccessToken: githubAuthMocks.loadAccessToken,
  removeAccessToken: githubAuthMocks.removeAccessToken,
  saveAccessToken: githubAuthMocks.saveAccessToken,
  startOAuthFlow: githubAuthMocks.startOAuthFlow,
  syncCredentialToBackend: githubAuthMocks.syncCredentialToBackend,
  validateToken: githubAuthMocks.validateToken,
}));

vi.mock("../../utils/oauth-server", () => ({
  createCallbackServer: oauthServerMocks.createCallbackServer,
}));

vi.mock("../../api/ip-pool", () => ({
  startIpPoolPreheater: ipPoolMocks.startIpPoolPreheater,
}));

import CheckView from "@/views/CheckView.vue";

function makeRouter() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/", name: "root", component: { template: "<div/>" } },
      { path: "/project", name: "project", component: { template: "<div/>" } },
    ],
  });
  return router;
}

describe("views/CheckView", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    ipPoolMocks.startIpPoolPreheater.mockResolvedValue({
      enabled: false,
      preheatEnabled: false,
      preheaterActive: false,
      activationChanged: false,
      preheatTargets: 0,
    });

    githubAuthMocks.loadAccessToken.mockResolvedValue("tok");
    githubAuthMocks.validateToken.mockResolvedValue(true);
    githubAuthMocks.getUserInfo.mockResolvedValue({ login: "u", name: "U" });
    githubAuthMocks.removeAccessToken.mockResolvedValue(undefined);
    githubAuthMocks.syncCredentialToBackend.mockResolvedValue(undefined);
    githubAuthMocks.startOAuthFlow.mockResolvedValue({
      codeVerifier: "verifier",
      state: "state",
      port: 43123,
    });
    githubAuthMocks.exchangeCodeForToken.mockResolvedValue("fresh-token");
    githubAuthMocks.saveAccessToken.mockResolvedValue(undefined);

    oauthServerMocks.createCallbackServer.mockResolvedValue({
      server: { close: oauthServerMocks.close },
      port: 43123,
      getCallbackData: vi.fn().mockResolvedValue({
        code: "oauth-code",
        state: "state",
      }),
    });
  });

  it("环境检查成功后按钮可用，点击后跳转到 /project（已认证不触发 OAuth）", async () => {
    const router = makeRouter();
    await router.push("/");
    await router.isReady();

    const authenticated = ref(false); // 初始无所谓，onMounted 会设置为 true
    const user = ref(null);

    const wrapper = mount(CheckView, {
      global: {
        plugins: [router],
        provide: { authenticated, user },
        stubs: {
          StatusList: {
            template: "<ul><slot /></ul>",
            props: ["items"],
          },
        },
      },
    });

    await flushPromises();

    const btn = wrapper.get("button.btn");
    expect((btn.element as HTMLButtonElement).disabled).toBe(false);

    await btn.trigger("click");
    await flushPromises();

    expect(router.currentRoute.value.fullPath).toBe("/project");
    expect(githubAuthMocks.startOAuthFlow).not.toHaveBeenCalled();
  });

  it("登录态刷新失败后按钮会恢复可点击", async () => {
    githubAuthMocks.loadAccessToken.mockRejectedValueOnce(
      new Error("load token failed")
    );

    const router = makeRouter();
    await router.push("/");
    await router.isReady();

    const authenticated = ref(false);
    const user = ref(null);
    const errorHandler = vi.fn();

    const wrapper = mount(CheckView, {
      global: {
        plugins: [router],
        provide: { authenticated, user },
        config: {
          errorHandler,
        },
        stubs: {
          StatusList: {
            template: "<ul><slot /></ul>",
            props: ["items"],
          },
        },
      },
    });

    await flushPromises();

    expect(errorHandler).toHaveBeenCalled();
    expect(wrapper.find(".loading-spinner").exists()).toBe(false);
    expect((wrapper.get("button.btn").element as HTMLButtonElement).disabled).toBe(
      false
    );
  });

  it("未认证时在保留启动状态成功后按钮仍可点击，并触发 OAuth 路径", async () => {
    githubAuthMocks.loadAccessToken.mockResolvedValue(null);

    const router = makeRouter();
    await router.push("/");
    await router.isReady();

    const authenticated = ref(false);
    const user = ref(null);

    const wrapper = mount(CheckView, {
      global: {
        plugins: [router],
        provide: { authenticated, user },
        stubs: {
          StatusList: {
            template: "<ul><slot /></ul>",
            props: ["items"],
          },
        },
      },
    });

    await flushPromises();

    const btn = wrapper.get("button.btn");
    expect((btn.element as HTMLButtonElement).disabled).toBe(false);

    await btn.trigger("click");
    await flushPromises();

    expect(githubAuthMocks.startOAuthFlow).toHaveBeenCalled();
    expect(router.currentRoute.value.fullPath).toBe("/project");
  });

  it("未认证时 OAuth 失败后不会跳转，按钮会恢复可点击", async () => {
    githubAuthMocks.loadAccessToken.mockResolvedValue(null);
    githubAuthMocks.startOAuthFlow.mockRejectedValueOnce(new Error("oauth failed"));

    const router = makeRouter();
    await router.push("/");
    await router.isReady();

    const authenticated = ref(false);
    const user = ref(null);

    const wrapper = mount(CheckView, {
      global: {
        plugins: [router],
        provide: { authenticated, user },
        stubs: {
          StatusList: {
            template: "<ul><slot /></ul>",
            props: ["items"],
          },
        },
      },
    });

    await flushPromises();

    const btn = wrapper.get("button.btn");
    expect((btn.element as HTMLButtonElement).disabled).toBe(false);

    await btn.trigger("click").catch(() => undefined);
    await flushPromises();

    expect(oauthServerMocks.close).toHaveBeenCalled();
    expect(router.currentRoute.value.fullPath).toBe("/");
    expect(wrapper.find(".loading-spinner").exists()).toBe(false);
    expect((wrapper.get("button.btn").element as HTMLButtonElement).disabled).toBe(
      false
    );
  });
});
