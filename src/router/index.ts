import {
  createRouter,
  createWebHistory,
  type RouteRecordRaw,
  type RouterHistory,
} from "vue-router";
import HomeView from "@/views/HomeView.vue";
import CheckView from "@/views/CheckView.vue";
import ProjectView from "@/views/ProjectView.vue";
import HttpTester from "@/views/developer-tools/HttpTester.vue";
import GitPanel from "@/views/developer-tools/GitPanel.vue";
import CredentialView from "@/views/developer-tools/CredentialView.vue";
import AuditLogView from "@/views/developer-tools/AuditLogView.vue";
import WorkspaceView from "@/views/developer-tools/WorkspaceView.vue";
import DeveloperToolsView from "@/views/developer-tools/DeveloperToolsView.vue";
import { DEV_ONLY_ROUTE_PATHS, isReleaseChannel } from "./dev-only";

const devOnlyRoutePaths = new Set<string>(DEV_ONLY_ROUTE_PATHS);

const routes: RouteRecordRaw[] = [
  {
    path: "/",
    name: "check",
    component: CheckView,
  },
  {
    path: "/project",
    name: "project",
    component: ProjectView,
  },
  {
    path: "/home",
    name: "home",
    component: HomeView,
  },
  {
    path: "/test",
    name: "github",
    component: () => import("@/views/developer-tools/GitHubActionsView.vue"),
  },
  {
    path: "/http-tester",
    name: "httpTester",
    component: HttpTester,
  },
  {
    path: "/dev-tools",
    name: "devTools",
    component: DeveloperToolsView,
  },
  {
    path: "/git",
    name: "git",
    component: GitPanel,
  },
  {
    path: "/ip-pool",
    name: "ipPool",
    component: () => import("@/views/developer-tools/IpPoolLab.vue"),
  },
  {
    path: "/credentials",
    name: "credentials",
    component: CredentialView,
  },
  {
    path: "/audit-logs",
    name: "auditLogs",
    component: AuditLogView,
  },
  {
    path: "/workspace",
    name: "workspace",
    component: WorkspaceView,
  },
  {
    path: "/observability",
    name: "observability",
    component: () => import("@/views/developer-tools/ObservabilityView.vue"),
  },
  {
    path: "/diff-debug",
    name: "diffDebug",
    component: () => import("@/views/developer-tools/DiffViewerDebug.vue"),
  },
  {
    path: "/debug-md-editor",
    name: "debugMdEditor",
    component: () => import("@/views/DebugMdEditor.vue"),
  },
  {
    path: "/document/:worktreePath(.*)",
    name: "document",
    component: () => import("@/views/DocumentView.vue"),
    meta: { requiresProject: true },
  },
].map((route) => {
  if (!devOnlyRoutePaths.has(route.path)) {
    return route;
  }

  return {
    ...route,
    meta: {
      ...route.meta,
      devOnly: true,
    },
  };
});

export function createAppRouter(options?: {
  history?: RouterHistory;
  isReleaseChannel?: boolean;
}) {
  const release = isReleaseChannel(options?.isReleaseChannel);

  const router = createRouter({
    history: options?.history ?? createWebHistory(import.meta.env.BASE_URL),
    routes,
  });

  router.beforeEach((to) => {
    if (release && to.meta.devOnly) {
      return { path: "/project", replace: true };
    }
  });

  return router;
}

const router = createAppRouter();

export { DEV_ONLY_ROUTE_PATHS };
export default router;
