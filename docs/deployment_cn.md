# 部署私有同步服务

一个 Worker、一个私有 R2 存储桶和一份共享密钥对应一份收藏数据。R2 应保持私有，Cloudflare 凭证由部署者保管。远程服务必须使用 HTTPS。如仅在本机测试，可直接[启动本地 HTTP 服务](development_cn.md#本机同步测试)。

## 使用部署包

解压 `newtab-worker.zip` 后，按包内的 [README](../apps/worker/README.md) 部署。包内已包含 Worker 和共享代码，无需下载项目源码。要自行生成部署包，在安装依赖后从仓库根目录执行 `pnpm release:worker`。

## 从源码部署

在 Cloudflare 控制台确认待使用账号已启用 Workers 与 R2，然后由部署者在仓库中执行：

```bash
cd apps/worker
pnpm exec wrangler login
pnpm exec wrangler r2 bucket create newtab-bookmarks
pnpm exec wrangler deploy
pnpm exec wrangler secret put ACCESS_TOKEN
```

`ACCESS_TOKEN` 由部署者在最后一条命令的交互提示中输入。使用密码管理器生成并保存高强度随机值，不要把它写进命令、配置、仓库或日志。Secret 尚未配置时，Worker 会拒绝所有收藏读写请求。

## 查看后端构建信息

直接在浏览器打开 Worker 的根地址即可查看构建信息。本地运行 `pnpm dev` 时访问 `http://127.0.0.1:8787/`。公开接口 `GET /` 返回 HTTP 200，响应示例如下。

```json
{"build_time":"2026-12-14T05:20:29.577Z","commit_hash":"2ce0415f369a78892b22a3f423f00772169f7882"}
```

`build_time` 是 Wrangler 构建时写入的 UTC 时间。`commit_hash` 是构建时 Git HEAD 的完整提交哈希，未提交的修改不会改变该值。使用不含 Git 历史的源码包构建时，若无法读取提交哈希，该字段为 `null`。

该接口无需密钥，也不会访问 R2。要验证存储和密钥，请使用扩展的「验证连接」。

部署后检查以下项目：

- `apps/worker/wrangler.jsonc` 中的 `BOOKMARKS` 绑定指向 `newtab-bookmarks`。
- R2 存储桶保持私有：未启用 Public Development URL，未绑定公开自定义域名。
- 扩展中只填写 Wrangler 输出的 Worker HTTPS 基地址，例如 `https://<你的 Worker 域名>`。不要追加 `/v1/bookmarks`，扩展会自行拼接接口路径。
- 使用刚设置的 Token 验证连接。认证成功但存储桶尚无主对象时，接口返回 `404` 和 `BOOKMARKS_NOT_FOUND`，这表示可首次上传，并非部署失败。其他路径的 `404` 表示服务地址错误。

首次设备按界面提示确认上传本地收藏。接入第二台设备时，为避免用第二台设备的初始数据覆盖已上传内容，应选择「保留云端，覆盖本地」。

## 轮换密钥

在 `apps/worker` 目录再次执行：

```bash
pnpm exec wrangler secret put ACCESS_TOKEN
```

在交互提示中输入新密钥。更新后，旧密钥立即失效。逐台设备重新验证并保存新密钥；设备全部完成前，应避免在尚未更新的设备上编辑收藏。不要把新旧密钥发送到日志、截图或问题报告中。

## 备份和恢复

主动选择覆盖云端时，Worker 会先把原主文件写入：

- 主文件：`users/default/bookmarks.json`
- 最近一次主动覆盖前的副本：`users/default/backups/previous.json`

日常自动同步不会刷新这个副本。R2 的多对象写入不具备跨键事务：如果备份已写入、随后主文件的条件写入因并发变化失败，`previous.json` 仍可能已经刷新。

需要恢复时：

1. 暂停所有设备的同步和编辑，防止恢复期间再次上传。
2. 在 R2 控制台把当前主文件和 `previous.json` 分别下载到本机私有目录。
3. 校验两份文件均为预期的收藏 JSON，确认要恢复的时间和内容；保留下载的原件，不要就地覆盖。
4. 由部署者在 R2 控制台显式把选定副本恢复为 `users/default/bookmarks.json`。不要修改对象键，也不要公开存储桶。
5. 重新打开设备并验证云端内容。若设备要求重新绑定，选择「保留云端，覆盖本地」，再逐台恢复同步。

服务只保留最近一次主动覆盖前的云端副本，不是历史版本系统。若主文件和 `previous.json` 都不符合预期，应保留现场并从部署者自己的离线备份恢复。

### 提取本机备份

扩展还会在主动拉取覆盖本地收藏前保存一份本机备份。提取前先暂停同步，并把当前收藏另存一份。仅在该扩展自己的后台 Service Worker 开发者工具中执行以下只读命令。不要在普通网页控制台执行，也不要复制包含 Token 的整份 `state`。

```js
const backup=(await chrome.storage.local.get('state')).state?.backup
if(backup)copy(JSON.stringify(backup))
```

确认复制出的 JSON 是预期收藏并保存到本机私有目录。使用云端时，按上面的私有桶恢复步骤，用已校验的备份内容替换 `users/default/bookmarks.json`，然后重新连接并选择「保留云端，覆盖本地」。

没有部署云端的用户，应先关闭同步，再在扩展后台开发者工具中读取并校验 `backup`。确认备份正确后，可在同一开发者工具中只替换当前状态的收藏文档：

```js
const {state}=await chrome.storage.local.get('state')
if(!state?.backup)throw new Error('没有本机备份')
await chrome.storage.local.set({state:{...state,doc:state.backup,revision:state.revision+1,pending:false}})
```

这段命令保留当前状态的其他字段。切勿把旧的整份 `state` 复制回去。恢复前另存当前收藏，恢复后重新打开新标签页核对内容。

## 本地验收

仓库测试使用 Wrangler 的本地 R2 模拟器、一次性端口和独立临时目录，不连接生产服务：

```bash
pnpm --filter @newtab/worker test
pnpm --filter @newtab/worker typecheck
pnpm --filter @newtab/worker build
```

`build` 仅执行 dry-run，不会部署。Cloudflare 参考资料：[R2 Workers API 与条件操作](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/)；[R2 本地开发与生产数据隔离](https://developers.cloudflare.com/r2/local-development/)。
