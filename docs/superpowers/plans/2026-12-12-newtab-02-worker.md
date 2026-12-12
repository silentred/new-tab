# NewTab 02 · Worker 与 R2 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 交付可在本地模拟 R2 上独立验收、可由用户自行部署的单用户收藏服务。

**Architecture:** Worker 只处理一个固定路由，认证后绑定固定用户路径。普通覆盖与需要备份和条件写入的绑定操作分开处理。

**Tech Stack:** Cloudflare Workers、私有 R2、TypeScript、Wrangler、Node 内置测试。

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

## 前置与文件图

仅依赖 [01 · 本地扩展](2026-12-12-newtab-01-local.md) 第 1 项。`@newtab/shared` 已提供 `Bookmarks`、`parseDoc(value:unknown):Bookmarks`、`encode(doc:Bookmarks):string`、`initial(now:string):Bookmarks`、`MAX_BYTES` 与 `EMPTY_CODE`。从仓库根目录运行。以下子路径除单独指明外均在 `apps/worker/` 内。

| 文件 | 责任 |
| --- | --- |
| `src/index.ts` | HTTP 路由、认证、响应与错误边界 |
| `src/objects.ts` | 读取、普通写入、带备份的条件写入 |
| `src/body.ts` | 限流式读取请求体、严格解码 |
| `test/http.test.ts`、`test/backup.test.ts` | 本地 R2 协议与故障注入 |
| `wrangler.jsonc`、根目录 `docs/deployment.md` | 绑定、私有桶、密钥与恢复 |

### Task 1: 在隔离环境验证身份与读取

**Files:**
- Create: `package.json`、`tsconfig.json`、`wrangler.jsonc`、`.gitignore`、`src/index.ts`、`src/objects.ts`
- Modify: 根目录 `pnpm-lock.yaml`
- Test: `test/http.test.ts`

**Interfaces:**
- Consumes: `env.BOOKMARKS: R2Bucket`、`env.ACCESS_TOKEN:string`。绑定类型由 `wrangler types` 生成。
- Produces: `GET /v1/bookmarks` 返回 401、404、200 或 304，所有响应禁止公共缓存。`read(bucket:R2Bucket,tag:string|null):Promise<Response>`。

- [ ] **1. 建包与首个请求测试。** 建立 ESM 私有包 `@newtab/worker`，声明 `@newtab/shared: workspace:*`。包内运行 `pnpm add -D wrangler@4`。tsconfig 继承根配置，包含 src、test、worker-configuration.d.ts。用 `pnpm exec wrangler types` 生成运行时类型，测试和类型检查前自动生成，文件加入包内 .gitignore。ACCESS_TOKEN 显式定义在 Env 的扩展类型中，不写入配置。脚本 test 为 `node --test test/*.test.ts`，typecheck 为 `wrangler types && tsc --noEmit`，build 为 `wrangler deploy --dry-run --outdir dist`。

```json
{"name":"newtab","main":"src/index.ts","compatibility_date":"2026-01-01","r2_buckets":[{"binding":"BOOKMARKS","bucket_name":"newtab-bookmarks"}]}
```

```ts
import test from 'node:test'
import assert from 'node:assert/strict'
import {initial,encode,EMPTY_CODE} from '@newtab/shared'
import {randomUUID} from 'node:crypto'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
const token=randomUUID()
const url='http://127.0.0.1:18787/v1/bookmarks'
const auth={Authorization:'Bearer '+token}
test('isolated R2 lifecycle',async t=>{
  const path=await mkdtemp(join(tmpdir(),'newtab-r2-'))
  const child=spawn('wrangler',['dev','--local','--ip','127.0.0.1','--port','18787',
    '--persist-to',path,'--var','ACCESS_TOKEN:'+token],{stdio:'ignore'})
  t.after(async()=>{
    if(child.exitCode===null && child.signalCode===null){
      const exit=once(child,'exit')
      child.kill()
      await exit
    }
    await rm(path,{recursive:true,force:true,maxRetries:3})
  })
  for(let i=0;i<100;i++){
    if(child.exitCode!==null)throw Error('Wrangler exited')
    try {await fetch(url); break} catch {await delay(100)}
  }
  assert.equal((await fetch(url)).status,401)
  const empty=await fetch(url,{headers:auth})
  assert.equal(empty.status,404)
  assert.deepEqual(await empty.json(),{code:EMPTY_CODE})
})
```

- [ ] **2. 验证红灯。** `pnpm --filter @newtab/worker test` 应因无 Worker 入口失败。若端口占用，先换用一个空闲本地端口，测试与子进程共用同一值。使用独立目录和一次性假密钥，不连接远端桶。
- [ ] **3. 完成入口和读取。** 仅接受指定路径。未配置密钥时拒绝访问。用 Worker 的 timingSafeEqual 比较同长度字节，先比较长度。错误路径的 404 不能携带 EMPTY_CODE。读取成功时返回带双引号的 httpEtag，304 和 204 不带正文。异常返回固定 503 错误，不记录请求头和正文。

```ts
export const KEY='users/default/bookmarks.json'
export const BACKUP='users/default/backups/previous.json'
export const nocache={'Cache-Control':'private, no-store'}
export async function read(bucket:R2Bucket,tag:string|null){
  const obj=await bucket.get(KEY)
  if(!obj)return Response.json({code:EMPTY_CODE},{status:404,headers:nocache})
  const headers={...nocache,ETag:obj.httpEtag,'Content-Type':'application/json'}
  if(tag===obj.httpEtag){await obj.body.cancel();return new Response(null,{status:304,headers})}
  return new Response(obj.body,{headers})
}
```

```ts
function authorized(request:Request,secret:string){
  if(!secret)return false
  const bytes=new TextEncoder()
  const a=bytes.encode(request.headers.get('Authorization')??'')
  const b=bytes.encode('Bearer '+secret)
  return a.length===b.length && crypto.subtle.timingSafeEqual(a,b)
}
```

- [ ] **4. 验证。** `pnpm --filter @newtab/worker test && pnpm --filter @newtab/worker typecheck` 通过。控制台不得打印 Token。
- [ ] **5. 提交。** `git add apps/worker pnpm-lock.yaml && git diff --cached --check && git commit -m "feat: authenticate and read private R2 bookmarks"`。

### Task 2: 严格校验与日常整体覆盖

**Files:**
- Create: `src/body.ts`
- Modify: `src/index.ts`、`src/objects.ts`
- Test: `test/http.test.ts`

**Interfaces:**
- Consumes: 固定 KEY、nocache 与共享文档协议。
- Produces: `bodyOf(request:Request):Promise<string>`，`PUT /v1/bookmarks` 成功返回 204 和 ETag，客户端取响应头即可。

- [ ] **1. 在 lifecycle 测试内加入以下断言。**

```ts
const doc=initial(new Date().toISOString())
const put=(body:string,headers:Record<string,string>={},suffix='')=>
  fetch(url+suffix,{method:'PUT',body,headers:{...auth,'Content-Type':'application/json',...headers}})
assert.equal((await put('{}')).status,400)
assert.equal((await put('a'.repeat(2097153))).status,413)
const saved=await put(encode(doc))
assert.equal(saved.status,204)
const etag=saved.headers.get('ETag')
assert.ok(etag)
const cached=await fetch(url,{headers:{...auth,'If-None-Match':etag}})
assert.equal(cached.status,304)
doc.groups[0].name='第二次写入'
assert.equal((await put(encode(doc))).status,204)
assert.deepEqual(await (await fetch(url,{headers:auth})).json(),doc)
```

- [ ] **2. 验证红灯。** `pnpm --filter @newtab/worker test` 应在 PUT 状态码断言失败。
- [ ] **3. 实现读取和写入。** 预检 Content-Length，流式累计 UTF-8 字节防止无长度请求绕过限制。将请求解码与 R2 错误捕获分开。超限返回 413，缺正文、格式或 schema 错误返回 400，非 GET/PUT 返回 405，不接受未知 mode。普通写入直接 bucket.put，不携带条件，不更新备份。

```ts
export async function bodyOf(req:Request):Promise<string>{
  if(Number(req.headers.get('content-length'))>MAX_BYTES)throw RangeError()
  const reader=req.body?.getReader()
  if(!reader)throw SyntaxError()
  let total=0,text=''
  const decoder=new TextDecoder('utf-8',{fatal:true})
  for(;;){
    const {done,value}=await reader.read()
    if(done)break
    total+=value.byteLength
    if(total>MAX_BYTES){await reader.cancel();throw RangeError()}
    text+=decoder.decode(value,{stream:true})
  }
  return encode(parseDoc(JSON.parse(text+decoder.decode())))
}
```

```ts
export function saved(obj:R2Object){
  return new Response(null,{status:204,headers:{...nocache,ETag:obj.httpEtag}})
}
// 在普通 PUT 分支返回 saved(await env.BOOKMARKS.put(KEY,body))
```

- [ ] **4. 验证。** `pnpm --filter @newtab/worker test && pnpm --filter @newtab/worker typecheck`，预期之前的 GET 与新增的 400、413、204、304、最新版本断言全部通过。
- [ ] **5. 提交。** `git add apps/worker && git commit -m "feat: validate and replace bookmark snapshots"`。

### Task 3: 主动覆盖的版本保护、备份与部署说明

**Files:**
- Modify: `src/index.ts`、`src/objects.ts`、`test/http.test.ts`
- Create: 根目录 `docs/deployment.md`
- Test: `test/backup.test.ts` 与 `test/http.test.ts`

**Interfaces:**
- Consumes: `KEY`、`BACKUP`、`saved(obj:R2Object):Response`、已校验的 body。
- Produces: `initialize(bucket:R2Bucket,body:string,h:Headers):Promise<Response>`，只供 `PUT /v1/bookmarks?mode=initialize`。

- [ ] **1. 在生命周期中测试初次创建及过期版本。** 在第一次普通 PUT 前加入第一段，在第二次写入后加入第二段。分别在全新本地桶运行。

```ts
const init='?mode=initialize'
assert.equal((await put(encode(doc),{'If-None-Match':'*'},init)).status,204)
assert.equal((await put(encode(doc),{'If-None-Match':'*'},init)).status,412)
```

```ts
assert.equal((await put(encode(doc),{'If-Match':etag},init)).status,412)
const latest=(await fetch(url,{headers:auth})).headers.get('ETag')
assert.ok(latest)
doc.groups[0].name='主动覆盖'
assert.equal((await put(encode(doc),{'If-Match':latest},init)).status,204)
assert.deepEqual(await (await fetch(url,{headers:auth})).json(),doc)
```

- [ ] **2. 注入备份失败。** 在 Node 下只导入 objects.ts 纯函数，R2 类型只用于静态检查。

```ts
import test from 'node:test'
import assert from 'node:assert/strict'
import {initialize,BACKUP} from '../src/objects.ts'
import {initial,encode} from '@newtab/shared'
test('备份写入失败不写主对象',async()=>{
  const writes:string[]=[]
  const body=encode(initial(new Date().toISOString()))
  const bucket={get:async()=>({httpEtag:'"v1"',etag:'v1',text:async()=>body}),
    put:async(key:string)=>{writes.push(key);throw Error('unavailable')}} as unknown as R2Bucket
  await assert.rejects(initialize(bucket,body,new Headers({'If-Match':'"v1"'})))
  assert.deepEqual(writes,[BACKUP])
})
```

- [ ] **3. 验证红灯。** `pnpm --filter @newtab/worker test` 应报告 initialize 缺失或第二次创建错误。
- [ ] **4. 实现条件写入。** HTTP 使用引号 ETag，R2 的 etagMatches 使用原始 etag。拒绝同时提供两个条件、无条件或错误条件的 initialize。已有对象先核对版本与内容，备份失败直接终止，主对象条件不匹配返回 412。R2 多对象写入没有跨键事务，部署说明应注明失败后备份可能已刷新。

```ts
export async function initialize(bucket:R2Bucket,body:string,h:Headers){
  const conflict=()=>new Response(null,{status:412,headers:nocache})
  const match=h.get('If-Match'), none=h.get('If-None-Match')
  if(none==='*' && match===null){
    const obj=await bucket.put(KEY,body,{onlyIf:new Headers({'If-None-Match':'*'})})
    return obj?saved(obj):conflict()
  }
  if(!match||none!==null)return new Response(null,{status:400,headers:nocache})
  const prev=await bucket.get(KEY)
  if(!prev||prev.httpEtag!==match)return conflict()
  const old=await prev.text()
  encode(parseDoc(JSON.parse(old)))
  await bucket.put(BACKUP,old)
  const obj=await bucket.put(KEY,body,{onlyIf:{etagMatches:prev.etag}})
  return obj?saved(obj):conflict()
}
```

- [ ] **5. 验证并编写部署指南。** 运行 `pnpm --filter @newtab/worker test && pnpm --filter @newtab/worker typecheck && pnpm --filter @newtab/worker build`，看到本地模拟请求通过和 dry-run 列出 BOOKMARKS。参照 [R2 条件操作](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/) 与 [本地隔离](https://developers.cloudflare.com/r2/local-development/)。docs/deployment.md 列出下列**供部署者使用**的命令、私有桶检查、首次 404 语义、HTTPS 地址、第二设备选「保留云端」、密钥轮换及恢复。计划验收不运行生产命令。

```bash
cd apps/worker
pnpm exec wrangler login
pnpm exec wrangler r2 bucket create newtab-bookmarks
pnpm exec wrangler deploy
pnpm exec wrangler secret put ACCESS_TOKEN
```

  密钥由部署者在交互提示中输入，配置前服务必须拒绝所有请求。轮换时重复 secret put，逐台重新验证。恢复时先暂停所有设备，导出当前主文件和 previous.json 到本机私有目录，校验内容并保留原件，再由部署者在 R2 控制台显式恢复主对象。重新绑定时选择保留云端。
- [ ] **6. 提交。** `git add apps/worker docs/deployment.md && git diff --cached --check && git commit -m "feat: protect first sync and document private deployment"`。
