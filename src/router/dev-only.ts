export const DEV_ONLY_ROUTE_PATHS = [
  "/test",
  "/http-tester",
  "/dev-tools",
  "/git",
  "/ip-pool",
  "/credentials",
  "/audit-logs",
  "/workspace",
  "/observability",
  "/diff-debug",
  "/debug-md-editor",
] as const;

export function isReleaseChannel(explicit?: boolean) {
  return explicit ?? import.meta.env.PROD;
}
