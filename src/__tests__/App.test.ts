import { mount } from "@vue/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryHistory } from "vue-router";

const devOnlyMocks = vi.hoisted(() => ({
  isReleaseChannel: vi.fn(),
}));

vi.mock("@/router/dev-only", async () => {
  const actual = await vi.importActual<typeof import("@/router/dev-only")>(
    "@/router/dev-only"
  );

  return {
    ...actual,
    isReleaseChannel: devOnlyMocks.isReleaseChannel,
  };
});

import App from "@/App.vue";
import { createAppRouter } from "@/router/index";

vi.mock("theme-change", () => ({
  themeChange: vi.fn(),
}));

async function mountApp(isReleaseChannel: boolean) {
  devOnlyMocks.isReleaseChannel.mockReturnValue(isReleaseChannel);

  const router = createAppRouter({
    history: createMemoryHistory(),
    isReleaseChannel,
  });

  await router.push("/");
  await router.isReady();

  return mount(App, {
    global: {
      plugins: [router],
      stubs: {
        GlobalToast: true,
        RouterView: true,
      },
    },
  });
}

describe("App dev-tools entry", () => {
  beforeEach(() => {
    devOnlyMocks.isReleaseChannel.mockReset();
  });

  it("dev 模式下仍显示 /dev-tools 入口", async () => {
    const wrapper = await mountApp(false);

    expect(wrapper.find('a[href="/dev-tools"]').exists()).toBe(true);
  });

  it("release 模式下隐藏 /dev-tools 入口", async () => {
    const wrapper = await mountApp(true);

    expect(wrapper.find('a[href="/dev-tools"]').exists()).toBe(false);
  });
});
