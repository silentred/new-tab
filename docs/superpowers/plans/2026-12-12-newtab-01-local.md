# NewTab 01 · 本地扩展 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 交付能直接加载进 Chrome、断网可用的分组导航扩展和共用文档协议。

**Architecture:** 后台是本机唯一写入方，页面只派发操作并观察状态。共享包提供可直接在 Node、扩展和 Worker 中运行的纯函数。

**Tech Stack:** pnpm、TypeScript、Node 内置测试、Chrome MV3、React、Vite、Tailwind CSS、dnd-kit。

**Spec:** [NewTab 首版设计](../specs/2026-12-12-newtab-design.md)。执行前同时阅读设计与本计划。

## Global Constraints

- 首版为单用户设计。每个后端对应一份收藏，持有同一地址和密钥的设备共享它。
- 首版不做搜索框、天气、壁纸、账号注册、多用户管理、长连接推送、增量合并或并发冲突界面。
- 每次打开新标签页先渲染本地数据，不等待网络。
- 不同设备之间按最后一次成功写入 R2 的完整文档为准。
- 只有明确点击带方向的确认按钮才执行覆盖。此限制用于首次绑定和重新绑定。
- R2 的 `users/default/bookmarks.json` 保存一份完整文档。数组顺序就是显示顺序，不另存排序权重。
- 收藏文档上限为 2 MiB，按 UTF-8 序列化后的字节数计算。
- Token 遮挡显示，保存在当前设备的扩展本地存储内，不写入收藏、备份、日志、错误消息或请求 URL。
- 使用 pnpm workspace。测试选用 Node 内置测试运行器，禁止把真实密钥、预览会话或本地 R2 数据提交到 Git。

---

## 执行顺序与文件图

先完成本计划第 1 项。此后 [02 · Worker](2026-12-12-newtab-02-worker.md) 可独立执行，两个应用分别拥有自己的源文件，合并时统一更新锁文件。两端通过各自验收后执行 [03 · 同步与交付](2026-12-12-newtab-03-sync.md)。

| 路径 | 责任 |
| --- | --- |
| `packages/shared/src/index.ts` | 导出协议、校验器、编码器和初始文档 |
| `apps/extension/src/model.ts` | 纯编辑操作与稳定 ID |
| `apps/extension/src/store.ts`、`background.ts` | 本机状态、顺序落盘、消息入口 |
| `apps/extension/src/home.tsx`、`Editor.tsx`、`Icon.tsx` | 导航、弹窗、图标 |
| `apps/extension/src/drop.ts`、`Board.tsx` | 计算落点并派发一次移动 |
| `apps/extension/test/` | 无浏览器单测、构建检查和 Chrome 实测记录模板 |

从仓库根目录运行命令。使用支持直接执行可擦除 TypeScript 的 Node 版本，本机为 Node 26.3.0、pnpm 11.5.2。测试中的导入使用显式扩展名、`import type`，不用需要转换的枚举或参数属性。每次提交前只暂存本任务列出的路径，检查 `git diff --cached --check`。

### Task 1: 可独立验证的收藏文档协议

**Files:**
- Create: `package.json`、`pnpm-workspace.yaml`、`tsconfig.base.json`、`packages/shared/package.json`、`packages/shared/tsconfig.json`、`packages/shared/src/index.ts`
- Modify: `.gitignore`，生成 `pnpm-lock.yaml`
- Test: `packages/shared/test/document.test.ts`

**Interfaces:**
- Consumes: 设计第 4.1 节 的 JSON，平台 URL、TextEncoder。
- Produces: `@newtab/shared` 导出下列类型、`initial(now: string): Bookmarks`、`parseDoc(value: unknown): Bookmarks`、`encode(doc: Bookmarks): string`、`MAX_BYTES` 和 `EMPTY_CODE`。

- [ ] **1. 建立工作区和失败用例。** 根包设为 private、type=module，packageManager 用本机 pnpm 精确版本。工作区配置和根命令如下，子包使用 ESM、private、脚本 `typecheck: tsc --noEmit`。共享包名 `@newtab/shared`，exports 指向 `./src/index.ts`。忽略 node_modules、dist、.wrangler、.dev.vars*、.env*、release 及生成的测试数据，保留原有忽略项。

```yaml
packages:
  - apps/*
  - packages/*
```

```json
{"scripts":{"test":"pnpm -r test","typecheck":"pnpm -r typecheck","build":"pnpm -r --if-present build","check":"pnpm typecheck && pnpm test && pnpm build"}}
```

```ts
import test from 'node:test'
import assert from 'node:assert/strict'
import { initial, parseDoc, encode, MAX_BYTES } from '../src/index.ts'
test('拒绝未知字段、错误版本、重复 ID、危险链接与超限文档', () => {
  const d = initial('2026-12-12T00:00:00.000Z')
  assert.deepEqual(parseDoc(JSON.parse(encode(d))), d)
  assert.equal(d.groups[0].name, '常用')
  assert.equal(MAX_BYTES, 2097152)
  const g = d.groups[0]
  const site = {id:'x',name:'X',url:'javascript:1',icon:{type:'text',color:'#303844'}}
  for (const v of [{...d,token:'x'}, {...d,schemaVersion:2}, {...d,groups:[]},
    {...d,groups:[g,g]}, {...d,groups:[{...g,sites:[site]}]}]) {
    assert.throws(() => parseDoc(v))
  }
  g.name = '汉'.repeat(700000)
  assert.throws(() => encode(d), RangeError)
})
```

- [ ] **2. 验证红灯。** `node --test packages/shared/test/document.test.ts` 应因缺少 index.ts 失败。
- [ ] **3. 定义共享类型与严格解码。** 对每层对象核对字段白名单，检查数组非空分组、字符串非空、整个文档内 ID 唯一、有效 ISO 时间、六位十六进制颜色。网址用 URL 解析限定 http/https，图片只允许 https，禁止嵌入凭据。图标联合类型按 type 精确校验。拒绝错误类型，不将异常回退为空文档。

```ts
export type IconSpec = {color:string} & ({type:'text'}|{type:'favicon'}|{type:'image',url:string})
export type Site = {id:string,name:string,url:string,icon:IconSpec}
export type Group = {id:string,name:string,sites:Site[]}
export type Bookmarks = {schemaVersion:1,updatedAt:string,groups:Group[]}
export const MAX_BYTES = 2 * 1024 * 1024
export const EMPTY_CODE = 'BOOKMARKS_NOT_FOUND'
export function initial(now:string):Bookmarks {
  return {schemaVersion:1,updatedAt:now,groups:[{id:crypto.randomUUID(),name:'常用',sites:[]}]}
}
export function encode(doc:Bookmarks):string {
  const text = JSON.stringify(parseDoc(doc))
  if (new TextEncoder().encode(text).byteLength > MAX_BYTES) throw new RangeError('收藏过大')
  return text
}
```

- [ ] **4. 验证绿灯。** 根目录 `pnpm add -Dw typescript @types/node`。基础 tsconfig 使用 strict、target ES2022、module ESNext、moduleResolution Bundler、allowImportingTsExtensions、noEmit、verbatimModuleSyntax、skipLibCheck，子包继承并包含 src 和 test。shared 的 test 脚本设为 `node --test test/*.test.ts`。运行 `pnpm --filter @newtab/shared test && pnpm --filter @newtab/shared typecheck`，预期均通过。
- [ ] **5. 提交。** `git add .gitignore package.json pnpm-workspace.yaml tsconfig.base.json pnpm-lock.yaml packages/shared && git commit -m "feat: define the shared bookmark document"`。

### Task 2: 可离线编辑的有序分组

**Files:**
- Create: `apps/extension/package.json`、`apps/extension/tsconfig.json`、`apps/extension/src/model.ts`
- Modify: `pnpm-lock.yaml`
- Test: `apps/extension/test/model.test.ts`

**Interfaces:**
- Consumes: `Bookmarks, Site, Group, initial, encode`。
- Produces: `edit(input: Bookmarks, action: Edit, now: string): Bookmarks`。移动的 index 是移除源项后目标数组中的最终下标。

- [ ] **1. 创建 `@newtab/extension` 包并写回归测试。** 声明 `@newtab/shared: workspace:*`，复用第 1 项的 test 和 typecheck 命令，tsconfig 增加 jsx=react-jsx、DOM 和 DOM.Iterable。执行 `pnpm install`。

```ts
import test from 'node:test'
import assert from 'node:assert/strict'
import { initial, type Site } from '@newtab/shared'
import { edit } from '../src/model.ts'
test('网站跨组后仍能按 ID 编辑，非空分组删除不丢网站', () => {
  const now = new Date().toISOString()
  const a = initial(now), from = a.groups[0].id
  const site:Site = {id:'s',name:'X',url:'https://x.com',icon:{type:'text',color:'#303844'}}
  const b = edit(a,{kind:'group',id:'b',name:'工作'},now)
  const c = edit(b,{kind:'site',group:from,site},now)
  const d = edit(c,{kind:'moveSite',id:'s',group:'b',index:0},now)
  assert.equal(d.groups[1].sites[0].id,'s')
  assert.throws(()=>edit(d,{kind:'removeGroup',id:'b'},now))
  const e = edit(d,{kind:'removeGroup',id:'b',into:from},now)
  assert.deepEqual(e.groups[0].sites,[site])
  assert.throws(()=>edit(e,{kind:'removeGroup',id:from},now))
  assert.equal(a.groups[0].sites.length,0)
})
```

- [ ] **2. 验证红灯。** `node --test apps/extension/test/model.test.ts` 应报告缺少 model.ts。
- [ ] **3. 实现纯函数。** 复制输入再按 ID 查找，缺失目标、重复创建、无效下标、删除最后一组或将组转给自身时抛错。group 和 site 以 ID 区分新增与修改，修改不改变同组中的顺序，选择其他组则追加。非空删除要求 into，按原顺序追加后移除源组。末尾写 updatedAt、调用 encode 检查并返回副本。

```ts
export type Edit =
  | {kind:'group',id:string,name:string}
  | {kind:'site',group:string,site:Site}
  | {kind:'removeGroup',id:string,into?:string}
  | {kind:'removeSite',id:string}
  | {kind:'moveGroup',id:string,index:number}
  | {kind:'moveSite',id:string,group:string,index:number}
function move<T extends {id:string}>(source:T[],dest:T[],id:string,index:number) {
  const at=source.findIndex(v=>v.id===id)
  if(at<0) throw Error('原项目已不存在')
  const [item]=source.splice(at,1)
  if(!Number.isInteger(index)||index<0||index>dest.length) throw Error('位置无效')
  dest.splice(index,0,item)
}
```

- [ ] **4. 验证。** `pnpm --filter @newtab/extension test && pnpm --filter @newtab/extension typecheck` 应通过，旧文档保持不变。
- [ ] **5. 提交。** `git add apps/extension pnpm-lock.yaml && git commit -m "feat: edit ordered groups and sites by stable id"`。

### Task 3: 本地持久化与多个标签共用的写入队列

**Files:**
- Create: `apps/extension/src/store.ts`、`apps/extension/src/background.ts`
- Modify: `apps/extension/package.json`、`pnpm-lock.yaml`
- Test: `apps/extension/test/store.test.ts`

**Interfaces:**
- Consumes: `initial`、`parseDoc`、`encode`、`edit`。
- Produces: `Local`、`stateStore(io: IO)` 返回 `read(): Promise<Local>`、`update(f: (s: Local) => Local): Promise<Local>`。消息 `{kind:'read'}` 或 `{kind:'edit',action:Edit}`，响应 `{ok:true,doc:Bookmarks,revision:number} | {ok:false,error:string}`。

- [ ] **1. 写失败用例。** 模拟落盘失败后又收到两个写入。

```ts
import test from 'node:test'
import assert from 'node:assert/strict'
import { stateStore, type Local } from '../src/store.ts'
test('写入失败不污染缓存，也不阻断下一次编辑', async()=>{
  let saved:Local|undefined, fail=false
  const store=stateStore({load:async()=>saved, save:async s=>{
    if(fail) throw Error('quota')
    saved=structuredClone(s)
  }})
  await store.read()
  const bump=(s:Local)=>({...s,revision:s.revision+1})
  fail=true
  await assert.rejects(store.update(bump))
  fail=false
  await Promise.all([store.update(bump),store.update(bump)])
  assert.equal((await store.read()).revision,2)
})
```

- [ ] **2. 验证红灯。** `node --test apps/extension/test/store.test.ts` 应因缺少 store.ts 失败。
- [ ] **3. 实现队列。** 每次进入队列后读取最新值。仅 key 不存在时初始化并保存，已有文档损坏时报错。使用同一队列处理首次 read，避免两页各建一个分组。执行 f 前复制状态，encode 检查后一次性写入单键 `state`，成功才返回。

```ts
export type Local={doc:Bookmarks,revision:number,pending:boolean}
export type IO={load:()=>Promise<Local|undefined>,save:(s:Local)=>Promise<void>}
function queue(){
  let tail:Promise<void>=Promise.resolve()
  return function run<T>(job:()=>Promise<T>){
    const work=tail.then(job)
    tail=work.then(()=>{},()=>{})
    return work
  }
}
```

- [ ] **4. 接入 MV3 消息。** 安装 `pnpm --filter @newtab/extension add -D @types/chrome`。在模块顶层注册监听，拒绝其他扩展或非本扩展页面的消息，使用异步 sendResponse 并返回 true。仅返回约定字段和安全错误文案。编辑调用 edit 后增加 revision，纯本地 pending 为 false。

```ts
const store=stateStore({
  load:async()=> (await chrome.storage.local.get('state')).state as Local|undefined,
  save:s=>chrome.storage.local.set({state:s})
})
void chrome.storage.local.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'})
```

- [ ] **5. 验证。** `pnpm --filter @newtab/extension test && pnpm --filter @newtab/extension typecheck`。确认 quota 用例中 revision 仍为 2。
- [ ] **6. 提交。** `git add apps/extension pnpm-lock.yaml && git commit -m "feat: persist edits through the extension background"`。

### Task 4: Chrome 可加载的新标签页与编辑弹窗

**Files:**
- Create: `apps/extension/public/manifest.json`、`apps/extension/newtab.html`、`apps/extension/vite.config.ts`、`apps/extension/src/home.tsx`、`apps/extension/src/Editor.tsx`、`apps/extension/src/home.css`、`apps/extension/test/build.mjs`
- Modify: `apps/extension/package.json`、`pnpm-lock.yaml`
- Test: `apps/extension/test/build.mjs` 与 Chrome 空白配置文件

**Interfaces:**
- Consumes: 第 3 项 read/edit 消息，`chrome.storage.onChanged`。
- Produces: `Home()`、`Editor({doc,save,close})`，`save(action:Edit):Promise<void>` 失败时保留弹窗。`apps/extension/dist/` 可直接加载。

- [ ] **1. 编写产物测试。** 工作目录为 apps/extension。将 test 脚本保留为纯单测，另设 smoke 脚本 `node test/build.mjs`。

```js
import assert from 'node:assert/strict'
import {readFileSync,existsSync} from 'node:fs'
const m=JSON.parse(readFileSync('dist/manifest.json','utf8'))
assert.equal(m.manifest_version,3)
assert.equal(m.chrome_url_overrides.newtab,'newtab.html')
for(const file of [m.background.service_worker,m.chrome_url_overrides.newtab]) {
  assert.ok(existsSync('dist/'+file),file)
}
assert.ok(!m.content_scripts && !m.host_permissions)
assert.doesNotMatch(readFileSync('dist/newtab.html','utf8'),/<script[^>]+src=["']https?:/)
```

- [ ] **2. 验证红灯。** `pnpm --filter @newtab/extension exec node test/build.mjs` 应提示 dist/manifest.json 缺失。
- [ ] **3. 配置 [Vite 多入口](https://vite.dev/guide/build.html#multi-page-app)。** 包内运行 `pnpm add react react-dom` 和 `pnpm add -D vite @vitejs/plugin-react @types/react @types/react-dom tailwindcss@4 @tailwindcss/vite@4`。build 脚本 `vite build`。public/manifest.json 设 name=NewTab、version=0.1.0、manifest_version=3、permissions 仅 storage、background 为 module service_worker=background.js、chrome_url_overrides.newtab=newtab.html。HTML 使用 lang=zh-CN、UTF-8、root 容器和外部模块 /src/home.tsx。入口 CSS 写 `@import "tailwindcss";`，应用只加载本地构建资源。

```ts
import {defineConfig} from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import {resolve} from 'node:path'
export default defineConfig({
  plugins:[react(),tailwindcss()],base:'./',
  build:{rollupOptions:{
    input:{newtab:resolve('newtab.html'),background:resolve('src/background.ts')},
    output:{entryFileNames:chunk=>chunk.name==='background'?'background.js':'assets/[name]-[hash].js'}
  }}
})
```

- [ ] **4. 渲染首页与编辑。** 先订阅 storage.onChanged，仅取 state.doc、revision，再请求 read，按不递减的修订号更新 React 状态，组件卸载时解绑。使用原生 `<a>` 当前页导航，菜单按钮与链接并列，hover 和 focus-within 均显示。新增与编辑共用 `<dialog>`，调用 showModal，Esc 关闭返回焦点。顶部「＋」可创建分组或网站，组标题「＋」预选来源组。新增 ID 用 crypto.randomUUID()。名称 trim，空名和 URL 错误就地提示；删除网站先确认，删除非空组要求选择接收组。只在 save 成功后关闭并返回焦点。首次只展示常用组及新增引导。

```tsx
async function save(action:Edit){
  const result=await chrome.runtime.sendMessage({kind:'edit',action})
  if(!result?.ok) throw Error('保存失败，请重试')
}
// 网站渲染的原生链接，编辑按钮放在其外侧
function LinkName({site}:{site:Site}){
  return <a href={site.url} title={site.name} draggable={false}>{site.name}</a>
}
```

```css
main{width:min(950px,90vw);margin:10vh auto}
.sites{display:grid;grid-template-columns:repeat(8,minmax(0,1fr));gap:22px 0}
.site a{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
@media(max-width:980px){.sites{grid-template-columns:repeat(6,minmax(0,1fr))}}
@media(max-width:710px){.sites{grid-template-columns:repeat(4,minmax(0,1fr))}}
```

- [ ] **5. 验证。** `pnpm check && pnpm --filter @newtab/extension smoke`。在独立 Chrome 配置中从 chrome://extensions 加载 dist，断网建两个组，在两页分别增改、取消、删除及转移，重新打开仍保持一致。模拟 save 拒绝时表单内容仍在。
- [ ] **6. 提交。** `git add apps/extension pnpm-lock.yaml && git commit -m "feat: ship the offline new tab and grouped editors"`。

### Task 5: 鲜彩文字图标和两个可选来源

**Files:**
- Create: `apps/extension/src/icon-model.ts`、`apps/extension/src/Icon.tsx`
- Modify: `apps/extension/public/manifest.json`、`apps/extension/src/home.tsx`、`apps/extension/src/Editor.tsx`、`apps/extension/src/home.css`
- Test: `apps/extension/test/icon.test.ts`

**Interfaces:**
- Consumes: `IconSpec`、`Site`。
- Produces: `letters(name:string):string`、`colorFor(host:string):string`、`Icon({site}:{site:Site})`。

- [ ] **1. 锁定字符规则。**

```ts
import test from 'node:test'
import assert from 'node:assert/strict'
import {letters,colorFor} from '../src/icon-model.ts'
test('按字素取名称，域名大小写不改变颜色',()=>{
  assert.deepEqual(['GitHub','知乎','X','👩🏽‍💻开发','e\u0301ab'].map(letters),['Gi','知乎','X','👩🏽‍💻开','e\u0301a'])
  assert.equal(colorFor('EXAMPLE.com'),colorFor('example.com'))
})
```

- [ ] **2. 验证红灯。** `node --test apps/extension/test/icon.test.ts` 应报告缺少 icon-model.ts。
- [ ] **3. 完成图标和预览。** manifest 增加 favicon 权限。[Chrome Favicon](https://developer.chrome.com/docs/extensions/how-to/ui/favicons) 仅在选用时构造。渲染层用 `<img referrerPolicy="no-referrer" draggable={false}>`，错误时只改当前组件状态，改变 src 后重试。给编辑器增加文字、图片 URL、Favicon 三选一及背景色按钮，实时预览，保留手选颜色。图标置于链接内，默认 56 px 正方形、圆角 17 px、白色 20 px 半粗字。无效图片 URL 不能提交。

```ts
const segmenter=new Intl.Segmenter('zh',{granularity:'grapheme'})
export function letters(name:string){
  return Array.from(segmenter.segment(name.trim()),x=>x.segment).slice(0,2).join('')
}
const palette=['#4169c8','#2d8764','#c64258','#ad4880','#b95617','#7554b0','#303844']
export function colorFor(host:string){
  const hash=Array.from(host.toLowerCase()).reduce((n,c)=>(31*n+c.charCodeAt(0))>>>0,0)
  return palette[hash%palette.length]
}
```

```ts
function favicon(pageUrl:string){
  const url=new URL(chrome.runtime.getURL('/_favicon/'))
  url.searchParams.set('pageUrl',pageUrl)
  url.searchParams.set('size','64')
  return url.href
}
```

- [ ] **4. 验证。** `pnpm check && pnpm --filter @newtab/extension smoke`。重载扩展，检查手选配色、坏图回退、编辑后重开不丢类型。用网络面板确认文字模式未请求第三方图片。
- [ ] **5. 提交。** `git add apps/extension && git commit -m "feat: render text icons with optional image and favicon sources"`。

### Task 6: 拖拽与本地版验收

**Files:**
- Create: `apps/extension/src/drop.ts`、`apps/extension/src/Board.tsx`、`apps/extension/test/chrome.md`
- Modify: `apps/extension/src/home.tsx`、`apps/extension/src/home.css`、`apps/extension/package.json`、`pnpm-lock.yaml`
- Test: `apps/extension/test/drop.test.ts`

**Interfaces:**
- Consumes: `Edit`、`Bookmarks` 和 `save(action:Edit):Promise<void>`。
- Produces: `drop(doc:Bookmarks,drag:Drag,over:Target|null):Edit|null` 与 `Board({doc,save})`。

- [ ] **1. 复现原型下移回归及空组跨组。**

```ts
import test from 'node:test'
import assert from 'node:assert/strict'
import {initial} from '@newtab/shared'
import {drop} from '../src/drop.ts'
test('整组向下落在标题上仍移动，空组可接收网站',()=>{
  const doc=initial(new Date().toISOString())
  const g=doc.groups[0]
  g.sites.push({id:'s',name:'X',url:'https://x.com',icon:{type:'text',color:'#303844'}})
  doc.groups.push({id:'b',name:'工作',sites:[]})
  assert.deepEqual(drop(doc,{kind:'group',id:g.id},{group:'b'}),{kind:'moveGroup',id:g.id,index:1})
  assert.deepEqual(drop(doc,{kind:'site',id:'s'},{group:'b'}),{kind:'moveSite',id:'s',group:'b',index:0})
  assert.equal(drop(doc,{kind:'site',id:'s'},null),null)
})
```

- [ ] **2. 验证红灯。** `node --test apps/extension/test/drop.test.ts` 应因缺少 drop.ts 失败。
- [ ] **3. 计算落点。** 整组落在目标标题时用目标组在原数组中的下标。组内移动以目标网站原下标为最终位置，跨组移到目标前后由指针半区决定，无网站则追加。忽略原地、无效目标和取消。

```ts
export type Drag={kind:'group'|'site',id:string}
export type Target={group:string,site?:string,after?:boolean}
export function drop(doc:Bookmarks,drag:Drag,over:Target|null):Edit|null{
  if(!over)return null
  const n=doc.groups.findIndex(g=>g.id===over.group)
  if(n<0)return null
  if(drag.kind==='group')return drag.id===over.group?null:{kind:'moveGroup',id:drag.id,index:n}
  const list=doc.groups[n].sites
  const old=list.findIndex(s=>s.id===drag.id)
  const at=over.site?list.findIndex(s=>s.id===over.site):list.length
  if(at<0)return null
  const index=old>=0?Math.min(at,list.length-1):at+Number(Boolean(over.site&&over.after))
  return index===old?null:{kind:'moveSite',id:drag.id,group:over.group,index}
}
```

- [ ] **4. 绑定 [dnd-kit](https://docs.dndkit.com/legacy/introduction/installation)。** `pnpm --filter @newtab/extension add @dnd-kit/core@6 @dnd-kit/sortable@10`。整个页面一个 DndContext，组标题手柄使用 useSortable，组内使用 rectSortingStrategy，空组用 useDroppable 保留至少 96 px 高。ID 加 group/site/zone 前缀，data 携带原始 Drag 和 Target。组拖拽只匹配组，网站优先匹配具体网站，再匹配所在组。PointerSensor 默认移动 6 px 才启动，KeyboardSensor 用 sortableKeyboardCoordinates。onDragOver 只画指示线，onDragCancel 清除，不落盘。拖动后抑制对应链接的下一次合成点击，正常点击和组合键不受影响。

```tsx
import {DndContext,PointerSensor,KeyboardSensor,useSensor,useSensors} from '@dnd-kit/core'
import {sortableKeyboardCoordinates} from '@dnd-kit/sortable'
const sensors=useSensors(useSensor(PointerSensor,{activationConstraint:{distance:6}}),
  useSensor(KeyboardSensor,{coordinateGetter:sortableKeyboardCoordinates}))
// Board 中包裹现有分组 JSX，children 为渲染后的组列表
const board=<DndContext sensors={sensors} onDragEnd={({active,over})=>{
  const drag=active.data.current?.drag
  if(!drag)return
  const action=drop(doc,drag,over?.data.current?.target??null)
  if(action)void save(action)
}}>{children}</DndContext>
```

- [ ] **5. 验证并记录。** `pnpm check && pnpm --filter @newtab/extension smoke`。在 chrome.md 记录 Chrome 版本、分辨率、预期和实际结果。用三个组测试上移、下移到标题、跨行、移到空组、跨组后编辑网址、Esc、拖动后无导航、一次落盘及重启保序。断网确认没有后端也能工作。
- [ ] **6. 提交。** `git add apps/extension pnpm-lock.yaml && git commit -m "feat: reorder sites and groups with a single drop commit"`。
