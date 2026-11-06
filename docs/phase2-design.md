# DrawVox Phase 2 设计：核心生成链路

> 2026-11-06。地基现状：域名/网站/数据库/存储桶已上线，邮箱验证码登录已通车。
> 本阶段把六个 501 占位接口换成真链路：**建角色 → 传照片 → 选风格/姿势/服装 → 真生成 → 进画廊**。

## 0. 范围

**做**：角色与照片（R2 存储）、目录接口、生成任务（APIMart 异步提交 + Cron 轮询回收）、积分扣费/退款、画廊与取图、Dashboard 六视图接真数据。

**不做**（留 Phase 3）：Stripe 支付、Google 登录、公开样例画廊装修、图片签名 URL 优化。

**内测积分策略**：支付未上线前，新用户注册自动赠送 **30 积分**（ledger reason=`beta_grant`），够建 1 个角色 + 10 次标准生成。Phase 3 上线 starter pack 后关闭赠送。这不违背"无免费生成"的定价原则——赠送只对内测期开放，且生成单价不变。

## 1. 全链路时序

```
用户（已登录） ── 建角色（名字） ──────────────► D1 characters
             ── 传照片 front/side(/full) ─────► Worker 校验 → R2 → D1 photos
             ── 点 Generate ──────────────────► Worker：查余额 → 原子扣分 → jobs(queued)
Cron 每分钟 ── 取 queued ────────────────────► 从 R2 读照片 → APIMart 上传 refs
                                             → 提交生成 → jobs(running, task_id)
Cron 每分钟 ── 取 running ───────────────────► 查 APIMart 状态
             ├─ 成功 → 下载成图存 R2 → outputs 行 → jobs(done)
             │         两段型风格：先拿一段结果当二段输入，再提交一次
             └─ 失败/超时 → jobs(failed) → ledger 自动退款
前端 ──────── 轮询 GET /api/jobs/:id（5 秒）──► done 后画廊出现新图
成图查看 ──── GET /api/files/<key>（鉴权）───► Worker 从 R2 流式返回
```

要点：提交与轮询全在 Cron 里做，用户请求只负责"建任务+扣分"，不等待生成——关掉页面也不影响出图。

## 2. 数据模型：现有表够用，只补一个小迁移

`0001_init.sql` 的七张表已经覆盖本阶段（characters/photos/jobs/outputs/credit_ledger/orders）。只补 **0003 迁移**三列，支撑两段式与完工时间：

| 表.列 | 类型 | 用途 |
|---|---|---|
| jobs.stage | INTEGER DEFAULT 1 | 当前进行到第几段（两段型用） |
| jobs.stage_ref | TEXT | 一段结果图的临时 URL（二段输入） |
| jobs.finished_at | INTEGER | 完成/失败时间（超时判定与统计） |

- 余额**不存字段**：`credit_ledger` 最后一行的 `balance_after` 即余额，读时取最新一行；扣分时在同一批 D1 batch 里"读余额 → 写 ledger → 写 job"，保证一致。
- jobs.status 沿用既有枚举：`queued | running | done | failed`。

## 3. R2 键布局与读写方式

```
users/<userId>/characters/<charId>/front.jpg | side.jpg | full.jpg   原始照片
users/<userId>/characters/<charId>/anchor.png                        身份锚图（一段结果复用）
users/<userId>/outputs/<jobId>.png                                   成图
```

- **读写都走 Worker 的 BUCKET 绑定代理**，不引入 R2 的 S3 凭证：上传由前端 POST 到 Worker、Worker 转存；取图由 Worker 鉴权后流式返回。理由：少一套密钥要 Perez 建，内测流量下 Worker 请求数绰绰有余；将来图流量大了再换预签名 URL（键布局不用变）。
- 照片限制：jpg/png/webp，单张 ≤ 10 MB；Worker 只做类型/大小校验与转存，**不在 Worker 里处理图片**（免费版 10 ms CPU 红线）。

## 4. 接口清单（全部需登录，/api 前缀）

| 接口 | 说明 | 关键出参/错误 |
|---|---|---|
| POST /characters | 建角色（名字） | 201 character；同名不拦截 |
| GET /characters | 我的角色列表（含照片槽位状态） | — |
| POST /characters/:id/photos | multipart 上传，字段 slot=front/side/full | 201 photo；`bad_file` 400 |
| DELETE /characters/:id | 删角色：照片+锚图 R2 对象一并删，行软删 | GDPR 删除权 |
| GET /catalog | 风格/姿势/服装目录（来自 shared/catalog.js） | 前端 Create 页数据源 |
| POST /jobs | 建生成任务：character_id, style_id, pose_id, outfit_id, framing, tier | 201 {job, balance}；`insufficient_points` 402；`character_incomplete` 400（缺 front/side） |
| GET /jobs / GET /jobs/:id | 任务列表/详情（前端轮询） | status, stage, error |
| GET /outputs | 我的画廊（倒序，含 style 名与时间） | — |
| GET /files/<key> | 取图：只允许取自己 userId 前缀的键 | 403 `forbidden` |
| GET /billing/balance | 余额 + 最近流水（Phase 3 的占位提前实装只读版） | {balance, ledger[]} |

扣分口径沿用积分草案（待校准，集中在 `packages/shared/points.js` 一处可改）：建角色 **10**、标准生成 **2**、两段型 **4**、高清档 **8**。

## 5. APIMart 对接

- 密钥 `APIMART_API_KEY` 只存 Worker 机密（Perez 在控制台存，同 Resend 的流程）。
- 提交流程（Cron 内）：R2 读出角色照片 → `POST /v1/uploads/images` 换取 refs URL（≤16 张）→ 按配方拼提示词（`prompt-template.js`，固定顺序 风格→身份→姿势→服装，**无 LLM**）→ 提交生成（一段型用 sunburst 编辑精度；两段型一段 flare 快出锚图、二段 sunburst 精修）。
- 轮询：按 apimart_task_id 查状态；成功取结果 URL 立即下载存 R2（结果 URL 可能过期，不落 D1 长期引用）。
- 超时：running 超过 15 分钟判 failed 并退款；APIMart 返回明确失败同理。网络抖动导致的查询失败不判死，下个 Cron 周期重试（最多累计 3 次查询异常才判 failed）。
- 每次提交把预估成本记进日志（jobs 行 + console），为积分校准攒真实数据。

## 6. 防滥用（登录之外再加三道）

1. **并发上限**：每用户同时 queued+running ≤ 2 个任务。
2. **日限**：内测期每用户每日建任务 ≤ 50（防脚本刷爆 APIMart 余额）。
3. **归属校验**：所有 character/job/file 操作先验 userId 归属，宁可 404 不泄露存在性。

## 7. 前端接线（Dashboard 六视图 → 接口）

| 视图 | 接线 |
|---|---|
| Overview | GET /jobs 取最新进行中任务卡；GET /billing/balance 余额 |
| Create | GET /catalog 渲染四步选择；成本摘要已按草案价实现，数值改读 points 配置下发；提交 POST /jobs 后跳转轮询 |
| Characters | GET/POST/DELETE characters + 照片上传槽位写真接口；GDPR 同意勾选保留 |
| Gallery | GET /outputs + /files 取图 |
| Credits & Plan | GET /billing/balance 流水；购买区保持占位（Phase 3） |
| Settings | 导出/删号先接 DELETE 角色级；账号级删除 Phase 3 补 |

mock 数据在接线时整段删除，不留双轨。

## 8. 落地步骤与验收

| 步 | 内容 | 验收 |
|---|---|---|
| 2a | 0003 迁移 + characters/photos 接口 + 前端 Characters 接线 | 真账号建角色、传 3 张照片、刷新后还在；删角色后 R2 对象消失 |
| 2b | catalog + jobs 创建/扣分 + Cron 提交与轮询 + APIMart 密钥接入 | 一次标准生成全程自动跑完（queued→done），失败能退款 |
| 2c | outputs/画廊 + files 取图 + Overview/Create 接线，删 mock | Dashboard 全流程无 mock：建角色→生成→画廊看到图 |
| 2d | 两段型风格打通 + 并发/日限 + 联调 | 两段型风格出图；超限请求被正确拒绝 |

## 9. 需要 Perez 的动作（只有一件阻塞开工）

1. **存 APIMART_API_KEY**：Cloudflare → drawvox-api → 设置 → 变量和机密 → 添加机密，名字 `APIMART_API_KEY`，值用你手里那把 APIMart 的 key（和 Resend 一模一样的存法）。存好 2b 才能真提交生成；2a 不依赖它，可以先开工。

不阻塞、但迟早要定的两件（设计里已留好口子，不定也能开工）：
- **原图保留期** A/B/C：影响照片的 R2 生命周期规则，2a 先按"不自动删"上线，定了再配规则。
- **服装库来源** A/B：影响 catalog 里 12 套服装的内容来源，2b 前定即可。
