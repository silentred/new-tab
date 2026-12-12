# 本地开发与发行

## 环境

本项目已使用 Node.js 26.3.0、pnpm 11.5.2、Chrome for Testing 147 验收。发行脚本还需要系统提供 `zip`、`unzip` 和 POSIX shell。

## 安装与检查

在仓库根目录执行：

```bash
pnpm install --frozen-lockfile
pnpm check
```

`pnpm check` 会依次执行类型检查、单元测试和构建。Worker 的构建是 Wrangler dry-run，不会部署远端服务。

只检查扩展构建产物时执行：

```bash
pnpm --filter @newtab/extension build
pnpm --filter @newtab/extension smoke
```

## Chrome 本地测试

1. 打开 `chrome://extensions` 并开启「开发者模式」。
2. 点击「加载已解压的扩展程序」，选择 `apps/extension/dist`。
3. 修改代码后重新构建，并在扩展卡片上点击「重新加载」。已打开的新标签页也需要刷新。
4. 同步测试应使用 Wrangler 本地 R2、临时 Chrome 配置、测试密钥和本机 HTTPS 证书。不要连接生产服务或使用真实用户数据。

浏览器手工验收记录见 [`apps/extension/test/chrome.md`](../apps/extension/test/chrome.md)。

## 生成发行包

在仓库根目录执行：

```bash
pnpm release:local
```

该命令会完成全量检查、扩展冒烟检查，再以一次性暂存目录生成 `release/newtab.zip` 并检查压缩包布局。每次运行都会替换旧包，避免把过期文件混入新包。`release/` 是本地产物，不应提交到仓库。
