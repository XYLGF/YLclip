# Cloudflare 控制台部署（从 Git 仓库）

## 1. 准备
- Cloudflare 账号
- 一个已托管在 Cloudflare 的域名（示例 `xylplay.top`）
- 仓库已推到 GitHub

## 2. 建 D1 并建表
1. 控制台 → Storage & Databases → **D1 SQL Database** → Create → 名称 `ylclip`
2. 进入数据库 → **Console**
3. 粘贴 `schema.sql` 全部内容 → Execute
4. 回到数据库首页记下 **Database ID**

## 3. 建 Worker（Git 集成）
1. Workers & Pages → **Create application** → **Connect to Git**
2. 选择仓库与分支
3. 构建设置：
   - Build command：留空
   - Deploy command：`npx wrangler deploy`
   - Root directory：`/`
4. Deploy

## 4. 绑定与密钥
Worker → **Settings**：

| 类型 | 名称 | 值 |
| --- | --- | --- |
| Variable | `AUTH_BASE` | `https://acss.ylai.website` |
| Secret | `TOKEN_SECRET` | 32+ 位随机串（可用 `openssl rand -hex 32`） |
| D1 binding | `DB` | 选 `ylclip` |

> `TOKEN_SECRET` 缺失时登录会返回 401，表现为「账号或密码不正确」，这是最常见的部署坑。

## 5. 自定义域
Settings → **Domains & Routes** → Add → Custom domain → `cloudlink.xylplay.top`

## 6. 验证
```bash
curl https://cloudlink.xylplay.top/health
# {"service":"ylclip","ok":true,...}

curl -X POST https://cloudlink.xylplay.top/api/login \
  -H 'content-type: application/json' \
  -d '{"email":"you@example.com","password":"******"}'
# {"success":true,"token":"...","nickname":"..."}
```

## 7. 更新
仓库推送后，Git 集成会自动重新部署；表结构变更需在 D1 Console 手动执行 SQL。
