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

浏览器手工验收记录见 [`apps/extension/test/chrome.md`](../apps/extension/test/chrome.md)。

## 本机同步测试

在项目根目录运行以下命令，保持终端开启。

```bash
pnpm dev
```

命令启动 Wrangler 本地 Worker 和模拟 R2，只监听本机，无需证书、Cloudflare 账号或手动创建 `.dev.vars`。测试数据保存在 `apps/worker/.wrangler/state/`，按 `Ctrl+C` 停止后仍然保留。

1. 在新版扩展设置里填写服务地址 `http://127.0.0.1:8787` 和访问密钥 `newtab-local-test`。
2. 点击「验证连接」并允许访问本机地址。首次上传测试收藏时，选择「保留本地，覆盖云端」并再次确认。
3. 如需模拟第二台设备，在同一台电脑的另一个 Chrome 用户配置中加载扩展，填写相同地址和密钥，选择「保留云端，覆盖本地」。修改第一端后切回第二端的新标签页查看结果。

HTTP 仅支持 `127.0.0.1` 和 `localhost`。测试密钥是公开的，请只用测试收藏，勿将服务暴露到公网。远程部署仍需 HTTPS 和独立的私有密钥。

## 生成发行包

在仓库根目录按需运行以下命令。两个包独立生成，均不会部署到 Cloudflare。

| 命令 | 产物 | 用途 |
| --- | --- | --- |
| `pnpm release:local` | `release/newtab.zip` | 解压后加载到 Chrome |
| `pnpm release:worker` | `release/newtab-worker.zip` | 解压后按包内 README 部署到 Cloudflare |

扩展打包会执行全量检查、扩展冒烟测试和压缩包布局检查。Worker 打包会检查并测试后端和共享代码，构建包含共享逻辑的 `index.js`，附上独立的 `wrangler.jsonc` 和部署说明。脚本会在临时目录解压并验证接口和 Wrangler dry-run，全部通过后才替换旧的 Worker 包。

`release/` 是本地产物，不应提交到仓库。

## GitHub 自动构建和发布

[Build and Release](../.github/workflows/build-and-release.yml) 使用锁文件安装依赖，运行上述两个打包命令。可以在 GitHub Actions 的运行详情页下载 `newtab-packages`，解压后得到扩展和 Worker 两个 ZIP。

| 触发方式 | 结果 |
| --- | --- |
| 向 `main` 提交 PR、推送到 `main`，或在 Actions 手动运行 | 构建并保存测试通过的安装包 |
| 推送版本标签，例如 `v0.1.0` | 创建正式 GitHub Release |
| 推送带预发布后缀的标签，例如 `v0.2.0-rc.1` | 创建 GitHub 预发布版本 |

发布前检查 `apps/extension/public/manifest.json` 中的扩展版本。工作流不会改写它。确认目标提交后，使用尚未发布的版本号创建并推送标签，例如：

```bash
git tag v0.1.0
git push origin v0.1.0
```

只有标签推送会触发发布。工作流将已验证的 `newtab.zip` 和 `newtab-worker.zip` 作为独立附件上传，并自动生成发布说明。发布使用 GitHub 提供的 `GITHUB_TOKEN`，无需 Cloudflare 密钥，也不会部署 Worker 或上传 Chrome 应用商店。
