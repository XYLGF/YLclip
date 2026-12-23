# YLClip · 跨设备剪贴板

同一账号下多台设备之间同步剪贴板。内容在设备侧用 AES-256-GCM 加密，服务端（Cloudflare Worker + D1）只拿到 `iv` 和密文。

- 账号：沿用 **YLACSS**（`https://acss.ylai.website`）邮箱 + 密码
- 存储：Cloudflare D1，仅保存密文，每账号保留最近 30 条
- 鉴权：HMAC-SHA256 签名 token（30 天）+ 设备 ID，被踢设备立即失效
- 前端：不提供主页面 UI，只暴露 `window.YLClip` SDK
- 客户端：YLPlayOS 设置应用里的「设备互联 → 跨设备剪贴板」

## 目录

```
src/worker.js      Worker 入口与全部接口
public/index.html  接口说明页（无主 UI）
public/sdk.js      浏览器 SDK（WebCrypto 实现，可直接复用）
schema.sql         D1 表结构
wrangler.toml      Worker / D1 / 静态资源配置
docs/              部署与协议说明
```

## 用 Cloudflare 控制台从仓库部署（推荐）

1. 把仓库推到 GitHub（公开或私有均可）。
2. D1：控制台 → **Storage & Databases → D1 → Create**，名字填 `ylclip`；建好后进入该库的 **Console**，把 `schema.sql` 全文粘进去执行。
3. Worker：控制台 → **Workers & Pages → Create → Connect to Git**，选这个仓库。
   - Build command：留空
   - Deploy command：`npx wrangler deploy`
   - 根目录：`/`
4. 部署后在 Worker → **Settings → Variables and Secrets**：
   - 变量 `AUTH_BASE` = `https://acss.ylai.website`
   - Secret `TOKEN_SECRET` = 32 位以上随机串（**必须加，否则 token 无法签发**）
5. Worker → **Settings → Bindings → Add → D1 database**：变量名 `DB`，选刚建的 `ylclip`。若 `wrangler.toml` 里已经写好 `database_id`，这一步会自动带上。
6. Worker → **Settings → Domains & Routes** → 添加自定义域 `cloudlink.xylplay.top`（需该域名已托管在 Cloudflare）。
7. 打开 `https://cloudlink.xylplay.top/health`，返回 `{"service":"ylclip","ok":true}` 即成功。

详细图文步骤见 `docs/DEPLOY-CF-DASHBOARD.md`。

> 控制台的 Git 集成不会自动建表，第 2 步的 SQL 必须手动执行一次；也不会自动注入 Secret，第 4 步不能漏。

## 备用部署方式

**直接粘贴代码**：控制台 → Workers → Create Worker → 编辑代码，把 `src/worker.js` 全文粘贴，绑定 D1（变量名 `DB`）、加 Secret `TOKEN_SECRET`、变量 `AUTH_BASE`，保存部署即可（静态页会缺失，接口正常）。

**命令行**：

```bash
npm i
npx wrangler d1 create ylclip           # 把返回的 database_id 写进 wrangler.toml
npx wrangler d1 execute ylclip --remote --file=schema.sql
npx wrangler secret put TOKEN_SECRET
npx wrangler deploy
```

## 接口

| 方法 | 路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| POST | `/api/login` | 否 | `{email,password}` → `{token,email,nickname}` |
| POST | `/api/device/register` | 是 | `{name}`，IP 由 `CF-Connecting-IP` 自动记录 |
| GET | `/api/devices` | 是 | 设备名、IP、最后活跃、是否本机 |
| POST | `/api/device/kick` | 是 | `{deviceId}` 移除设备 |
| POST | `/api/clip` | 是 | `{iv,data}` 上传密文 |
| GET | `/api/clip?since=ts` | 是 | 取其他设备的最新一条 |
| GET | `/health` | 否 | 健康检查 |

鉴权头：`authorization: Bearer <token>`、`x-device-id: <uuid>`。详见 `docs/PROTOCOL.md`。

## 安全模型

- 明文不出设备：客户端 AES-256-GCM，密钥 = PBKDF2-SHA256(密码, `ylclip:` + 小写邮箱, 120000 次, 32 字节)。
- 密码只在登录时用于换取 token，不落库、不进日志。
- 服务端无法解密；D1 泄露只暴露密文、设备名与 IP。
- token 为 HMAC 签名，`x-device-id` 对应的设备被 `revoked` 后立即 401/403。
- 未登录、token 过期、设备被移除，都读不到任何剪贴板内容。

## 客户端接入

设置应用侧实现见 YLPlayOS `com.ylplay.settings`：

- `DeviceLink`：登录、注册、设备列表、踢出、加密推送/拉取
- `ClipService`：前台服务，监听本机剪贴板并轮询云端
- 「设备互联」是总开关，关闭时「跨设备剪贴板」自动关闭

Android 10+ 后台读剪贴板需要 `READ_CLIPBOARD_IN_BACKGROUND`（`signature|privileged`），需安装为系统应用并加入 priv-app 权限白名单。

## License

MIT
