import { describe, expect, it } from "vitest";
import { createMemoryHistory } from "vue-router";
import { createAppRouter, DEV_ONLY_ROUTE_PATHS } from "@/router/index";

describe("router dev-only gating", () => {
  it("dev 模式下保留同步与懒加载调试路由", async () => {
    const router = createAppRouter({
      history: createMemoryHistory(),
      isReleaseChannel: false,
    });

    expect(DEV_ONLY_ROUTE_PATHS).toContain("/http-tester");
    expect(DEV_ONLY_ROUTE_PATHS).toContain("/test");

    await router.push("/http-tester");
    expect(router.currentRoute.value.fullPath).toBe("/http-tester");

    await router.push("/test");
    expect(router.currentRoute.value.fullPath).toBe("/test");
  });

  it("release 模式下命中 dev-only 路由会统一跳到 /project", async () => {
    const router = createAppRouter({
      history: createMemoryHistory(),
      isReleaseChannel: true,
    });

    await router.push("/http-tester");
    expect(router.currentRoute.value.fullPath).toBe("/project");

    await router.push("/test");
    expect(router.currentRoute.value.fullPath).toBe("/project");
  });

  it("逐个为 dev-only 路由声明 meta.devOnly 并在 release 下统一跳转", async () => {
    const router = createAppRouter({
      history: createMemoryHistory(),
      isReleaseChannel: false,
    });

    for (const path of DEV_ONLY_ROUTE_PATHS) {
      expect(router.resolve(path).meta.devOnly).toBe(true);

      const releaseRouter = createAppRouter({
        history: createMemoryHistory(),
        isReleaseChannel: true,
      });

      await releaseRouter.push(path);
      expect(releaseRouter.currentRoute.value.fullPath).toBe("/project");
    }
  });

  it("release 拦截使用 replace 而不是普通 push", async () => {
    const releaseHistory = createMemoryHistory();
    const releaseRouter = createAppRouter({
      history: releaseHistory,
      isReleaseChannel: true,
    });

    await releaseRouter.push("/");
    await releaseRouter.push("/http-tester");
    expect(releaseRouter.currentRoute.value.fullPath).toBe("/project");
    expect(releaseHistory.location).toBe("/project");

    releaseHistory.go(-1, false);
    expect(releaseHistory.location).toBe("/project");

    const normalHistory = createMemoryHistory();
    const normalRouter = createAppRouter({
      history: normalHistory,
      isReleaseChannel: true,
    });

    await normalRouter.push("/");
    await normalRouter.push("/project");

    normalHistory.go(-1, false);
    expect(normalHistory.location).toBe("/");
  });

  it("release 模式下普通业务路由不受影响", async () => {
    const router = createAppRouter({
      history: createMemoryHistory(),
      isReleaseChannel: true,
    });

    await router.push("/");
    expect(router.currentRoute.value.fullPath).toBe("/");

    await router.push("/project");
    expect(router.currentRoute.value.fullPath).toBe("/project");
  });
});
