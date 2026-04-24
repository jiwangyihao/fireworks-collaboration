# Release 通道隐藏开发调试入口设计

## 目标

- 在 release 构建中隐藏开发调试入口。
- 在 release 构建中禁用直接访问开发调试路由。
- 不影响现有业务路由，如 `/`、`/project`、`/document/:worktreePath(.*)`。

## 范围

- 处理前端路由层，以及非 dev-only 页面上直达调试页的入口隐藏。
- 当前至少覆盖 `src/router/index.ts` 与 `src/App.vue` 中的 `/dev-tools` 入口。
- 不新增运行时配置开关。
- 通道判定直接使用构建模式：开发态保留入口，release 态隐藏并拦截。

## 设计

### 路由收口

在 `src/router/index.ts` 中集中维护一组 `dev-only` 路由名单，并给这些路由统一打上 `meta.devOnly` 标记。当前至少覆盖以下路径：

- `/test`
- `/http-tester`
- `/dev-tools`
- `/git`
- `/ip-pool`
- `/credentials`
- `/audit-logs`
- `/workspace`
- `/observability`
- `/diff-debug`
- `/debug-md-editor`

### release 拦截

`dev-only` 路由在所有构建模式下都保留注册，不在创建路由表时按构建模式删除。统一在全局 `beforeEach` 中按 `import.meta.env.PROD` + `to.meta.devOnly` 判断 release 拦截。

命中 `dev-only` 路由时，统一 `replace` 到 `/project`。本次不引入额外上下文判断，也不添加 `/` fallback 分支，避免实现漂移。

### 行为边界

- 开发态不改变现有开发调试入口与路由行为。
- release 态既不展示入口，也不能直接通过 URL 访问这些调试页。
- `src/App.vue` 中的 `/dev-tools` 入口在 release 态不渲染。
- 不修改各个调试页组件本身的实现逻辑，避免分散条件判断。

## 验证

- 新增或修改 `src/router` 相关测试，直接验证 `src/router/index.ts` 的真实路由表与守卫行为。
- 开发态下至少验证 1 个同步导入的 dev-only 路由和 1 个懒加载的 dev-only 路由仍可访问。
- 开发态下验证 `src/App.vue` 仍渲染 `/dev-tools` 入口。
- release 下至少验证 1 个同步导入的 dev-only 路由和 1 个懒加载的 dev-only 路由都会被统一重定向到 `/project`。
- release 下验证 `src/App.vue` 不渲染 `/dev-tools` 入口。
- 普通业务路由（至少 `/`、`/project`、`/home`、`/document/:worktreePath(.*)`）不受影响。
