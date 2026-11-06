# photo-manga-app

照片转漫画 Web 产品（海外市场 · 订阅+点数制 · 管线零 LLM，提示词全部代码模板拼装，生图走 APIMart GPT-Image-2.5）。

基础设施 = Cloudflare 五件套 + Resend + Stripe：
Pages（前端）/ Workers（API)/ D1（数据库）/ R2（对象存储）/ Resend（邮件）。

- 产品范围与决策：见目标文档《MVP计划》
- 基础设施方案：见同目录《技术方案_Cloudflare五件套》
- 注册与开通步骤：[docs/SETUP.md](docs/SETUP.md)

## 结构

```
apps/web/          静态前端（Pages 托管，零构建，push 自动部署）
apps/api/          后端 API（Cloudflare Worker，含 Cron 轮询 APIMart 异步任务）
packages/shared/   画风/姿势/服装目录、点数表、提示词模板拼装（前后端共用）
db/migrations/     D1 建表 SQL
docs/              开通与运维文档
```

## 开发

```bash
cd apps/api && npx wrangler dev     # 本地调试 API
# 前端直接用浏览器打开 apps/web/index.html，或用任意静态服务器
```

密钥（APIMart / Stripe / Resend）只通过 `wrangler secret` 注入 Cloudflare，**永远不进仓库**；本地调试复制 `apps/api/.dev.vars.example` 为 `.dev.vars` 填入（已被 .gitignore 排除）。
