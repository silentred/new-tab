# NewTab 同步服务部署包

解压 `newtab-worker.zip` 后，在包含 `index.js` 和 `wrangler.jsonc` 的目录中打开终端。部署包已包含共享代码，无需克隆仓库或重新构建。请准备 Node.js 22.19.0 或更高版本、npm 和已启用 Workers 与 R2 的 Cloudflare 账号。

## 首次部署

1. 检查 `wrangler.jsonc` 中的 Worker 名称和 `bucket_name`。请保留绑定名 `BOOKMARKS`，并确保 R2 存储桶为私有。若账号已有同名 Worker，请先确认是否要更新它。
2. 登录并创建存储桶。若已存在目标桶，跳过创建步骤。若更改了桶名，请在命令里使用相同名称。

   ```bash
   npx wrangler@4 login
   npx wrangler@4 r2 bucket create newtab-bookmarks
   ```

3. 部署后，在交互提示中输入自己生成的高强度随机密钥。请妥善保管，不要将密钥写入配置或分享给他人。

   ```bash
   npx wrangler@4 deploy
   npx wrangler@4 secret put ACCESS_TOKEN
   ```

4. 打开 Wrangler 输出的 HTTPS 根地址，确认能看到 `build_time` 和 `commit_hash`。在 NewTab 设置中填写该地址和密钥，无需追加 `/v1/bookmarks`。点击「验证连接」，核对两端数据，再选择同步方向。新设备接入已有收藏时选择「保留云端，覆盖本地」。

## 更新

解压新版部署包，核对 Worker 名称和桶名与当前部署一致，再执行 `npx wrangler@4 deploy`。沿用原有存储桶和密钥即可。
