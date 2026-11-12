# DrawVox 上线检查清单

> 状态：2026-11-12。drawvox.com 已上线（内测状态），正式对外上线未就绪。
> 口径：正式上线 = 陌生用户能自己注册、买点、生成，遇到问题能找到人，出了故障有人知道。

## 已就绪

- 核心生成链路（Phase 2）：角色 → 照片 → 风格/姿势/服装 → 生成 → 画廊，Cron 回收 APIMart 异步任务，积分账本扣费/退款
- 登录（邮箱验证码 + 密码登录，2026-11-12；Google 登录代码已上线，回调实测待 Worker Secret）、38 个风格（20 手绘 + 18 写实摄影 FI）+ 动漫/真实分 tab
- 密码登录（2026-11-12，commit 4697ef0）：注册/密码登录/找回密码/改资料/改密码，PBKDF2；Settings Account 卡已接真数据（邮箱只读、显示名可改、密码设置/修改、登录方式状态）
- Google 登录代码已部署（2026-11-12，commit 7c47821）：OAuth 客户端已建（DrawVox web，Client ID 489408263610-d8cjna8tvk4n7vggto8t8bjmvueq4iej.apps.googleusercontent.com），Worker start/callback + 登录页按钮上线；完整回调实测待两个 Worker Secret（GOOGLE_CLIENT_ID/SECRET）存入，Cloudflare 仪表板登录在云浏览器里过不了验证（Turnstile 反复失败、Google 回调 6 次 oidc 报错），需手工存
- 场景（12 个 + 自定义上传）、表情（9 个）、比例（3:4/1:1/9:16/16:9）
- 公开画廊（直接发布 + Remix + 举报）、统一弹窗、角色删除修复、APIMart 429 排队
- 域名 drawvox.com 已上线
- 法律页已上线：Privacy Policy、Terms of Service、Refund Policy 三页，页脚已挂链接（2026-11-11，退款规则为起草版，待确认；联系邮箱 support@drawvox.com 待确认有人收）

## P0 — 必须有，缺了不能正式上线

| # | 缺口 | 现状 | 要做的事 |
|---|------|------|----------|
| 1 | **Creem 支付** | 商店已提交审核（2026-11-12，个人路线，法定名 chengjindong），等结果（通常 24–48h）；`/api/billing/*` 还是 501；支付路线已定 Creem（MoR，大陆个人可收，3.9%+$0.40，Alipay 打款），不再走 Stripe | 审核通过后 → live 模式重建产品（测试模式产品不带过去）→ 接 Creem checkout + webhook，starter pack 上架，付款后积分到账（注意合规团队可能用 100% 折扣码下一单 $0 测试单，$0 订单也要正常给分）。现在用户用完 30 内测点就卡住，付不了钱 |
| 2 | **Credits & Plan / Settings 接真数据** | Settings Account 卡已接真数据（2026-11-12，密码登录一并上线）；Credits & Plan 视图仍是 placeholder | 接余额、账单记录、套餐状态 |
| 3 | **Privacy Policy + Terms of Service** | ✅ 已完成 2026-11-11：`/privacy` `/terms` `/refund` 三页上线，页脚已挂链接。退款规则为起草版（14 天未用点数可退），待确认；照片保留期仍未定具体天数，隐私页只写了“仅按需保留 + 可申请删除”（见下方待拍板） | —— |
| 4 | **定价真实化** | ✅ 已完成 2026-11-11：定价页已上线真实价格（USD）：100 点 $4.99、300 点 $12.99（Most popular）、800 点 $29.99（Best value）；订阅 Creator $9.99/月 200 点、Studio $19.99/月 500 点；新用户 30 免费点。定位：便宜当钩子，主打风格 | —— |
| 5 | **HD 2k 实测** | 代码有、失败自动退分有，但从未真实跑过一次 HD 生成 | 跑一次真实 HD 生成验证效果与扣费；再跑一次失败退款验证退分 |
| 6 | **E2E 测试更新** | 测试里还是旧风格 ID（FD-010 / FD-026），现在跑会失败 | 更新为新 20 + FI 18，补 tab 切换用例，全量跑通一次 |
| 7 | **监控告警** | 现在零监控 | 至少接 Worker 错误率 + APIMart 失败 + 队列堆积的告警（Cloudflare 告警或最简单的日志巡检），别等用户投诉才发现挂了 |

## P1 — 应该有，上线前后补齐

| # | 缺口 | 现状 |
|---|------|------|
| 8 | Google 登录 | 代码已部署 2026-11-12（OAuth 客户端 DrawVox web + Worker 回调 + 登录页按钮）；完整回调实测待 Worker Secret 存入（Cloudflare 仪表板登录走不通，需手工存） |
| 9 | 管理员举报处理 UI | reports 表和 `/api/admin/reports` 已有，没有操作界面，举报只能进库看不到 |
| 10 | 备份 | D1 + R2 没有定期备份与恢复演练 |
| 11 | 客服/反馈通道 | 用户出问题没有地方联系（邮箱或表单二选一） |
| 12 | 公开样例画廊装修 | Phase 3 原定不做项，落地页现在只有一个画廊入口 |
| 13 | SEO / 分享收尾 | robots / sitemap / 分享卡片图未做 |

## 版本与文档

| # | 事项 | 现状 |
|---|------|------|
| 14 | **已上线代码进 git** | 注意：今天的 FI 工作（38 风格 + tab + 拍照分支）已部署上线，但当时还没提交；本次随清单一起提交。规则：部署即提交，不留未提交的上线代码 |
| 15 | **打 tag** | 全仓库零 tag。建议内测 `v0.9.0` → 正式上线 `v1.0.0` |
| 16 | CHANGELOG.md | 没有。每次上线记一笔：改了什么、版本号、部署时间 |
| 17 | 部署文档修正 | README 写的还是 "push 自动部署"，实际走的是 API 直传脚本（`deploy_full.py` / `deploy_pages.py`）。以实际为准更新文档 |
| 18 | 本清单留档 | 即本文档。每次上线前复核打勾，改动同步更新 |
| 19 | Mac 副本同步 | Mac 的 `/Volumes/bigw/dev/drawvox` 落后于 HEAD，用 git bundle 同步一次，免得两边代码分叉 |

## 待你拍板（只有你能定）

- starter pack 定价 + 订阅档位（决定 P0-1、P0-4 怎么做）
- 照片保留期限（决定 P0-3 法务页怎么写）
- 内测 30 点赠送：正式上线后关闭还是保留（`phase2-design.md` 原定：starter pack 上线后关闭）
- 正式上线日期

## 参考

- 产品范围与决策：《MVP 计划》（仓库外，见 README）
- Phase 2 设计与 Phase 3 范围：`docs/phase2-design.md`（Stripe、Google 登录、样例画廊装修原定 Phase 3；内测赠 30 点只对内测期开放）
- 注册与开通步骤：`docs/SETUP.md`
- 积分单价：建角色 10，标准生成 2（一段）/ 4（两段），HD 8；新用户内测赠 30
- 生成上限：每用户同时 2 个任务、每天 50 个（代码 `MAX_CONCURRENT_JOBS` / `MAX_JOBS_PER_DAY`）
