# 注册与开通清单（按顺序做，全部免费起步）

## 1. Cloudflare（核心账号，先注册这个）
- 地址：dash.cloudflare.com → Sign up，邮箱注册即可
- 用途：Pages（前端）、Workers（API）、D1（数据库）、R2（存储）全在这一个账号里
- 注册后要做：
  - **域名**：有现成域名就把 DNS 托管过来（Add a site）；没有就在 Cloudflare Registrar 买（成本价，.com 约 $10/年）——**域名叫什么待你定，这是唯一需要你拍板的一项**
  - Workers & Pages、D1、R2 都在左侧菜单里，免费版直接可用，不用绑卡

## 2. GitHub（代码仓库 + 自动部署）
- 地址：github.com → Sign up（如果已有账号跳过）
- 建一个**私有**空仓库，名字建议就叫 `photo-manga-app`，不要勾 README/gitignore（本仓库会整包推上去）
- 把仓库地址给我，我把本地这份代码推上去；之后你 Mac 上 `git clone` 到 `/Volumes/bigw/dev/` 就是你的本地副本
- Pages 在 Cloudflare 后台连接这个仓库后，每次 push 自动部署前端

## 3. Resend（发邮件）
- 地址：resend.com → Sign up，免费版 3,000 封/月（每天上限 100 封）
- 要做：Add Domain 填你的域名 → 它会给出 SPF/DKIM 的 DNS 记录 → 到 Cloudflare 的 DNS 里照着加（我给你逐条的值）
- 拿到 API Key 后不要发聊天里：部署时用 `wrangler secret put RESEND_API_KEY` 在你自己的终端里输

## 4. Stripe（收款，Phase 3 才需要，不挡开发）
- 地址：stripe.com 注册，先开**测试模式**把链路跑通
- 正式收款要完成主体验证（海外产品按原计划走），这条线单独推进

## 5. APIMart（生图 API）—— 无需新注册
- 测试期已经在用的账号和 key。上线时同样走 Secret 注入：`wrangler secret put APIMART_API_KEY`
- key 只存在你的 Cloudflare 账号里，代码仓库里只有变量名

---

## 本地/部署常用命令（仓库根目录）

```bash
# 首次（在你的 Mac 上 clone 之后）
npx wrangler login                 # 浏览器授权你的 Cloudflare 账号
npx wrangler d1 create photo-manga-db        # 把输出的 database_id 填回 apps/api/wrangler.toml
npx wrangler r2 bucket create photo-manga-assets
npx wrangler d1 migrations apply photo-manga-db --remote   # 建表

# 日常
npx wrangler dev                   # 本地调试 API（在 apps/api/ 里跑）
npx wrangler deploy                # 部署 API；前端 push 到 GitHub 自动部署
npx wrangler secret put APIMART_API_KEY      # 逐个注入密钥（粘贴时不回显）
```
