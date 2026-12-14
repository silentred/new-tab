[![Build and Release](https://github.com/silentred/new-tab/actions/workflows/build-and-release.yml/badge.svg)](https://github.com/silentred/new-tab/actions/workflows/build-and-release.yml)

# NewTab

[English](README.md) · **简体中文**

NewTab 是一款管理常用网站的 Chrome 新标签页扩展。你可以在自己的 Cloudflare 账号下用 Workers 和 R2 **自行部署私有同步服务**，利用免费额度在多台设备间实现**免费云端同步**。

把常用网站按场景分组，拖动图标调整顺序或移到其他分组。图标默认显示网站名称的前两个字符，也可以自定义底色、使用图片或网站图标。

![NewTab 首页，常用、工作和开发三个分组中的网站以彩色图标排列](docs/home-preview.png)

## 安装扩展

1. 从 GitHub Releases 的附件中下载 `newtab.zip`，解压到一个长期保留的目录。
2. 打开 `chrome://extensions`，开启右上角「开发者模式」。
3. 选择「加载已解压的扩展程序」，选择刚才的目录。
4. 打开新标签页开始使用。升级时替换目录内容，再在扩展管理页点击「重新加载」。

从源码安装时，先按 [开发指南](docs/development_cn.md) 构建，再加载 `apps/extension/dist`。

## 开启私有云同步

1. 从同一版本的 GitHub Release 下载并解压 `newtab-worker.zip`，按[包内说明](apps/worker/README.md)部署 Worker、绑定私有 R2 存储桶并设置访问密钥。也可以按[部署指南](docs/deployment_cn.md)从源码部署。
2. 点击新标签页右上角的齿轮，填写 Worker 的 HTTPS 基地址（例如 `https://newtab.example.com`）和访问密钥。地址无需追加 `/v1/bookmarks`。
3. 点击「验证连接」，允许扩展访问该域名。核对两端的网站数量和修改时间，选择保留哪一份，再确认覆盖。

![首次同步对话框，对比本地和云端的收藏，并选择覆盖方向](docs/first-sync.png)

| 使用场景 | 选择 |
| --- | --- |
| 云端还没有数据，想上传这台设备的收藏 | **保留本地，覆盖云端** |
| 云端已有收藏，想同步到新设备 | **保留云端，覆盖本地** |

其他设备打开或切回新标签页时会检查更新。同步以最后一次成功上传的整份收藏为准，同时在多台设备上编辑的内容不会自动合并。离线设备恢复联网后可能覆盖其他设备的更新。

## 仅在本机使用

无需配置同步即可管理网站、分组和排序。收藏保存在 Chrome 的扩展本地存储中。清除浏览器资料或移除扩展可能删除这些数据，请为重要收藏保留备份。

如果想先在本机测试同步，安装依赖后在项目根目录运行 `pnpm dev`。在扩展设置中填写 `http://127.0.0.1:8787` 和测试密钥 `newtab-local-test`，无需证书或 Cloudflare 账号。详见[本机同步测试](docs/development_cn.md#本机同步测试)。
