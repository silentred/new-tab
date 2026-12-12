# Task 3 report: 设置页与最小授权

## 结果

- 新增独立 `settings.html` 入口和中文响应式设置界面，样式遵循已批准的留白、浅灰背景、白色面板与居中原生对话框方案。
- Manifest 注册 `options_page` 与仅按需申请的 `https://*/*` 可选来源权限；Vite 同时构建设置页。
- 表单受控管理 HTTPS 地址和 Token：Token 不预填，地址变化会清空 Token，权限获准后才向后台发送 `preview`。
- 使用后台真实 settings Port 协议实现比较、方向选择、独立二次确认、同步关闭确认、取消和 stale 重新比较。
- 对比展示两端分组数、网站数和修改时间；云端对象缺失时禁用拉取；合法空版本仍可选择，覆盖非空版本时明确提示“覆盖后为 0 个网站”。
- 同步动作有同步锁和禁用态，避免双击重复发送 `bind`；取消、Esc 和页面关闭不会发送 `bind`。
- 状态区区分“仅本地 / 待同步 / 已开启 / 已暂停”，关闭同步明确说明两端收藏都会保留。

## Red / Green 证据

- Red：先增加构建断言后运行 `pnpm --filter @newtab/extension build && pnpm --filter @newtab/extension smoke`，构建成功，smoke 按预期因 `manifest.options_page` 为 `undefined` 失败。
- Green：实现入口与设置页后，扩展 typecheck、31 项测试、build、smoke 全部通过。

## 验证

- `pnpm check`：通过；共享包 2 项、扩展 31 项、Worker 14 项测试全部通过，所有类型检查与构建成功。Wrangler 仅输出迁移到 `cf` 的上游提示。
- `pnpm --filter @newtab/extension typecheck`：通过。
- `pnpm --filter @newtab/extension test`：31/31 通过。
- `pnpm --filter @newtab/extension build`：通过，生成 `dist/settings.html`。
- `pnpm --filter @newtab/extension smoke`：通过。
- `git diff --check`：通过。

## 边界与后续

- 未修改 `src/home.tsx` 或 `test/chrome.md`，也未纳入其他并行任务的文件。
- Chrome 隔离服务下的权限拒绝、GET/PUT 次数与人工视觉检查由集成测试负责人继续执行。
