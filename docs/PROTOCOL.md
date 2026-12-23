# 协议说明

## 1. 登录
`POST /api/login`，body `{ "email": "...", "password": "..." }`

Worker 把同样的凭据转发到 `AUTH_BASE/api/login` 校验，成功后签发：
```
token = base64url(payload) + "." + base64url(HMAC-SHA256(secret, payload))
payload = {"e": email, "iat": 时间戳, "n": 随机}
```
有效期由服务端 `iat` 判断（当前实现 30 天）。

后续所有请求带：
```
authorization: Bearer <token>
x-device-id: <设备 UUID>
```

## 2. 设备
- `POST /api/device/register` `{ "name": "Redmi K20" }`：写入/更新 `devices`，`ip` 取 `CF-Connecting-IP`，`last_seen` 取服务端时间。
- `GET /api/devices`：返回 `{id,name,ip,lastSeen,current,revoked}`。
- `POST /api/device/kick` `{ "deviceId": "..." }`：把目标设备 `revoked=1`，等效于**远程退出那台设备的账号**。被踢设备下一次请求返回 403，客户端据此清空本地 token 回到未登录态。
- 踢出不是封 IP、不是永久禁设备：该设备重新登录（`/api/device/register` 会把 `revoked` 归 0）即恢复正常。

## 3. 剪贴板
### 加密
```
key   = PBKDF2-SHA256(password, "ylclip:" + email.toLowerCase(), 120000, 32B)
iv    = 12 字节随机
data  = AES-256-GCM(key, iv, plaintext)
```
`iv` 与 `data` 用 Base64（NO_WRAP）编码后上传。

### 上传
`POST /api/clip` `{ "iv": "...", "data": "..." }` → `{success,createdAt}`

### 拉取
`GET /api/clip?since=<毫秒时间戳>` → `{ success, clip: { iv, data, createdAt, from } }`，只返回**别的设备**且时间大于 `since` 的最新一条。

### 清理
每次上传后，服务端删除该账号第 30 条之后的记录。

## 4. 错误约定
| 状态码 | 含义 |
| --- | --- |
| 400 | 参数缺失（缺 `x-device-id`、缺密文） |
| 401 | 未登录 / token 签名不符 / 账号校验失败 |
| 403 | 设备已被移除 |
| 413 | 单条内容超过 512 KB |
| 404 | 路径不存在 |

## 5. 安全注意
- 服务端不保存密码、不保存明文；`TOKEN_SECRET` 泄露等于 token 可伪造，及时轮换（轮换后所有设备需重新登录）。
- 自定义域必须走 HTTPS；D1 内数据含设备名与 IP，属隐私信息，公开仓库里不要提交真实数据库导出。
