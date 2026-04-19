# Contributing Guide

感谢关注本项目！以下是快速贡献说明（P0 阶段简版）。

## 开发环境
- Windows / PowerShell
- pnpm（包管理）
- Rust 工具链（Tauri 后端）
- VS Code 插件：Volar、Tauri、rust-analyzer（推荐）

## 运行与测试
```powershell
# 安装依赖
pnpm install

# 启动 Web（仅前端）
pnpm dev

# 启动桌面应用（Tauri）
pnpm tauri dev

# 运行测试
pnpm test
powershell -NoProfile -ExecutionPolicy Bypass -Command "cd '$PWD/src-tauri'; cargo test --quiet"
```

## 代码风格
- 前端：TypeScript + Vue 3，遵循现有 ESLint/Prettier 设定（已内置 prettier）。
- 后端：Rust，保持 `clippy` 友好与模块内自测。
- 命名与结构：与 `docs/archive/fundamental/design/p0-design.md` 模块划分一致（tasks/http/tls/git/config 等）。

## 提交规范
- 语义化简要前缀：`feat|fix|docs|test|chore|refactor(scope): message`
- 一次提交聚焦单一主题；避免混合格式化与逻辑改动。
- 如改动公共接口（Tauri command/事件负载），请在 PR 中说明并同步前端。

## PR 指引
- 勾选/说明影响的模块与测试范围。
- 新增公共行为时，请附最小单元测试与/或更新手动验收脚本。
- 链接相关设计章节（`docs/fundamental/design/*.md` 与 `docs/editor/design/*.md`）。

## 安全注意事项
- 不要将真实 Token 写入样例/日志；`Authorization` 会自动脱敏为 `REDACTED`。
- 真实主机名验证现为强制行为；Fake SNI 仅在与 `ip_pool::preheat::BUILTIN_IPS` 同步的内置名单命中时改写 ClientHello，并在握手后仍按真实目标域验证证书。
- TLS 配置面板仅暴露观测与 Pin 相关字段（`tls.spkiPins`、`metricsEnabled`、`certFpLogEnabled`、`certFpMaxBytes`）；不再提供跳过验证或 SAN 白名单开关。

谢谢你的贡献！
