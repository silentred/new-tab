[![Build and Release](https://github.com/silentred/new-tab/actions/workflows/build-and-release.yml/badge.svg)](https://github.com/silentred/new-tab/actions/workflows/build-and-release.yml)

# NewTab

**English** · [简体中文](README_cn.md)

NewTab organizes your favorite sites on Chrome’s new tab page. **Host your own private sync service** with Cloudflare Workers and R2 to get **free cloud sync** across devices within Cloudflare’s free tier.

Group sites by activity and drag them to reorder them or move them between groups. Each icon starts with the first two characters of the site name. You can change its background color, supply an image URL, or use the site’s favicon.

![NewTab showing colorful shortcuts grouped into everyday sites, work, and development](docs/home-preview.png)

## Install the extension

1. Download `newtab.zip` from GitHub Releases and extract it to a folder you plan to keep.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and select the extracted folder.
4. Open a new tab. To upgrade later, replace the files in that same folder and click **Reload** on the extension card.

To build from source, follow the [development guide (Chinese)](docs/development_cn.md) and load `apps/extension/dist`.

## Set up private cloud sync

1. Download `newtab-worker.zip` from the same release. Extract it and follow the [deployment instructions (Chinese)](apps/worker/README.md) to deploy the Worker, bind a private R2 bucket, and set an access token. You can also [deploy from source (Chinese)](docs/deployment_cn.md).
2. Click the gear icon on the new tab page. Enter the Worker’s HTTPS base URL (for example, `https://newtab.example.com`) and your access token. Leave off `/v1/bookmarks`.
3. Click **Verify connection** (验证连接) and allow access to the Worker’s host. Compare the site counts and last modified times, choose which copy to keep, then confirm the overwrite.

![First sync dialog comparing the local and cloud collections and offering a choice of which copy to keep](docs/first-sync.png)

| What you want to do | Which option to choose |
| --- | --- |
| Upload this device’s collection for the first time | **Keep local, overwrite cloud** (保留本地，覆盖云端) |
| Bring an existing cloud collection to a new device | **Keep cloud, overwrite local** (保留云端，覆盖本地) |

Other devices check for updates when you open or return to a new tab. The last successful upload replaces the entire collection. Changes made on different devices do not merge, so an offline device can overwrite newer changes when it reconnects.

## Use NewTab on one device

You can manage sites, groups, and their order without setting up sync. Chrome stores the collection locally. Keep a backup of important links, since removing the extension or clearing your browser profile can erase them.

To test sync on your computer, install the project dependencies and run `pnpm dev` from the repository root. Enter `http://127.0.0.1:8787` and the test token `newtab-local-test` in the extension settings. This works without a certificate or a Cloudflare account. See the [local testing guide (Chinese)](docs/development_cn.md#本机同步测试).
