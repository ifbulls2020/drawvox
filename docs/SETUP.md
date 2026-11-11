# 注册与开通清单（按顺序做，全部免费起步）

## 1. Cloudflare（核心账号，先注册这个）
- 地址：dash.cloudflare.com → Sign up，邮箱注册即可
- 用途：Pages（前端）、Workers（API）、D1（数据库）、R2（存储）全在这一个账号里
- 注册后要做：
  - **域名**：有现成域名就把 DNS 托管过来（Add a site）；没有就在 Cloudflare Registrar 买（成本价，.com 约 $10/年）——**域名叫什么待你定，这是唯一需要你拍板的一项**
  - Workers & Pages、D1、R2 都在左侧菜单里，免费版直接可用，不用绑卡

## 2. GitHub（代码仓库 + 自动部署）
- 地址：github.com → Sign up（如果已有账号跳过）
- 建一个**私有**空仓库，名字建议就叫 `drawvox`，不要勾 README/gitignore（本仓库会整包推上去）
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

## 部署状态（2026-11-06，Muse 经 Cloudflare API 完成）
- Pages 项目 `drawvox` 已上线：https://drawvox.com 与 https://www.drawvox.com 均为 active，站点由 API 直传部署（非 Git 自动部署；更新站点需重跑直传流程）
- Worker `drawvox-api` 已上线：https://api.drawvox.com/api/health 返回 200；Cron `* * * * *` 已设置；workers.dev 子域为 `drawvox`
- D1 `drawvox-db` 已创建（database_id 见 apps/api/wrangler.toml），0001 迁移已执行（7 张业务表）
- 登录系统已上线（2026-11-06）：邮箱验证码 + D1 会话（0002 迁移），含限流（同邮箱 60 秒冷却/每小时 5 次、同 IP 每小时 10 次、全站每天 90 次）、验证码 10 分钟过期/最多试 5 次；业务接口未登录一律 401；端到端验证通过（除邮件投递）。登录页 https://drawvox.com/sign-in.html
- R2 已启用（2026-11-06 晚），`drawvox-assets` 桶已创建，Worker 已补上 BUCKET 绑定（DB + BUCKET 双绑定，health 200）
- Resend 已接通（2026-11-06 晚）：域名验证通过（记录由 Auto configure 写入 Cloudflare），RESEND_API_KEY 已存入 Worker 机密，实测发码成功（200）——登录全线打通
- Phase 2 2a 已上线（2026-11-09，端到端实测通过）：0003 迁移（jobs 补 stage / stage_ref / finished_at）；新用户注册自动赠 30 积分（beta_grant，Phase 3 上线 starter pack 后关闭）；角色接口 POST/GET /api/characters（建角色扣 10 分，余额不足 402）、照片上传 POST /api/characters/:id/photos（multipart，jpg/png/webp ≤ 10 MB，存 R2 `users/<uid>/characters/<cid>/<slot>.<ext>`）、删角色 DELETE（删 R2 对象 + 行软删，不退款）；目录 GET /api/catalog（10 风格 / 5 姿势组 / 12 服装 + 2 默认）；余额只读 GET /api/billing/balance；Dashboard 的 My Characters 视图已接真接口（其余视图仍为 mock，2c 接线）。Stripe webhook 仍为 501（Phase 3）。测试数据已全部清理。
- Phase 2 2b 收尾验证通过（2026-11-09，live 端到端实测）：修复后的 deploy_full.py 重部署成功（worker/cron/domain 均 200），部署后两把密钥仍在（APIMART_API_KEY、RESEND_API_KEY 均为 secret_text，另有 DB + BUCKET）——绑定误删回归已修；POST /api/auth/request-code 恢复 200（不再 503）；保留的 2 个任务（13:52 创建，密钥缺失期间排队约 7.5 分钟）均 done：一段 FD-010+P002（sunburst+medium，首次 live 验证通过）与两段 FD-026（stage 2 完成），成图均可经 GET /api/files 下载为有效 PNG（768×1024，1.11 MB / 1.31 MB）；全新测试用户全流程通过：注册赠 30 分 → 建角色 −10 → 一段任务 −2（73 秒完成）→ 两段任务 −4（190 秒完成）→ 余额 4，成图 2 张均可下载（1.01 MB）；负向用例全部通过：429 too_many_jobs（并发≤2）、400 invalid_style、400 character_incomplete、402 insufficient_points（HD 需 8 分，余额 4）、403 跨用户 files、404 未知 job/output、429 daily_limit（当日 50 单封顶）。测试数据已全部清理（users/sessions/ledger/characters/photos/jobs/outputs 均为 0，R2 users/ 0 对象；Perez 自己的 2 条 auth_codes 保留）。HD 2k 档仍为文档级支持，未 live 验证；2c 待办：Dashboard mock 镜像改读 stage_count，接 Overview/Create 真接口。
- Phase 2 2c 已上线（2026-11-09，live 端到端实测通过）：Dashboard Overview + Create 视图接真接口，mock 数据全部删除；前端读 catalog 的 stage_count（无 legacy stages 字段）；测试用户全流程：注册赠 30 分 → 建角色 −10 → 一段 FD-010+P002 任务 −2（121 秒完成，成图 1,102,918 字节有效 PNG 768×1024）→ 余额 18，总览显示真实余额/任务/出图。Gallery / Credits / Settings 仍为 mock（2c 范围外）。测试数据已全部清理。
- Phase 2 2d 联调通过（2026-11-09，live 端到端实测，设计 §8 验收「两段型风格出图；超限请求被正确拒绝」全部达成）：两段 FD-026 全链路走通——Create 流程原样请求体提交，扣 4 分（2 + 追加段 2），状态链 queued/1 → running/1 → queued/2 → running/2 → done/2，233 秒完成，一段 flare 锚图存 R2（anchor.png，anchor_ready 为真），二段 sunburst 精修出图 1,067,701 字节有效 PNG 768×1024；并发第 3 个任务 → 429 too_many_jobs（上限 2，未扣分）；日限第 51 个任务 → 429 daily_limit（上限 50；计数器先验 4 个真实任务，再以 46 条失败种子行补到 50，测完种子已删——未烧 50 次真生成）；负向全过：400 character_incomplete、402 insufficient_points、400 invalid_style、401 未登录、403 跨用户 files、404 跨用户 job 与自有前缀下缺失文件；余额轨迹 30 → 20 → 18 → 14 → 12 → 10 → 0 与 7 行流水逐一对上；总览终态 4 任务全 done 带出图、4 张出图、2 角色。2d 无代码改动（前端两段显示已正确，无需重部署 Worker/Pages）。HD 2k 档仍为文档级支持，未 live 验证（不在 §8 2d 验收内）。测试数据已全部清理（users/sessions/ledger/characters/photos/jobs/outputs 均为 0，R2 users/ 0 对象；Perez 自己的 2 条 auth_codes 保留）。Harness 在 tests/e2e-2d/（e2e_2d.py、phase78_resume.py、cleanup_2d.py、README.md）。
- 部署事故（2026-11-09，已修）：deploy_full.py 上传 Worker 时只带 DB + BUCKET 两个绑定，API 会用这份绑定全量替换 Worker 的绑定，导致 13:48 刚修好的 APIMART_API_KEY（纯文本变量）和 RESEND_API_KEY（机密）都被删掉——邮箱发码变 503 email_not_configured，Cron 因无 key 静默跳过。已修复：deploy_full.py 部署前先读线上 settings，把已有绑定带上（secret_text 用 inherit 保留值，plain_text 原值回传），读不到 settings 时拒绝部署。两把密钥需在控制台以 Secret 类型重新存入（APIMART_API_KEY、RESEND_API_KEY），再用修复后的脚本重部署验证保留；纯文本变量以后部署仍会被删，不要再用纯文本存密钥。
- APIMart 429 修复（2026-11-10，Perez 批准“修，顺手部署”）：Cron 提交遇 429 不再直接判 failed+退款，改为留在 queued 下个周期重试（15 分钟提交超时仍兜底）；轮询遇 429 不计入 3 次上限，只记错误下个周期再查（15 分钟运行超时仍兜底）。其他 4xx 仍是确定性失败。修复后的 deploy_full.py 部署并验证：线上 Worker 脚本含新逻辑、两把密钥均在（secret_text）、health 200、request-code 200；探针验证码行已删。未做 live 429 强制测试。
- 登录半失败修复（2026-11-10，Perez 批准“顺手把顺序修了”）：verifyCode 原来先烧码后建会话，中途失败会烧掉码却没会话——10:45 实测他的码 540735 已消耗但无用户/会话，重试只能命中 11 月 6 日过期旧码而报 code_expired。改为先建用户+会话、落库后再烧码；中途失败码仍可用，同一码可重试。单次使用不变（重验证同一码 → 400 code_not_found）。已部署并端到端实测（ planted 码验证：用户/会话/赠 30 分/烧码全落库，重试 400）；测试数据已清（users/sessions 0，auth_codes 3 = Perez 自己的 2 条旧码 + 今天已消耗的 1 条）。
- 角色表单体验（2026-11-10，Perez 反馈后改）：三格各加线条风模特示例（正面半身/侧面轮廓/全身）+“示例”标签；选图后先转圈 loading 再显示所选照片缩略图（点格子可换图）；点创建后每格依次显示 Uploading…/✓ 已上传，某格上传失败会点名提示、可从角色卡补传。仅改 Pages 前端，已部署并验 live（dashboard.html/js/css 均含新标记）。
- 静态资源缓存（2026-11-10，Perez 反馈“传好了但没预览”后查到）：Pages 给 .js/.css 发 Cache-Control max-age=14400（4 小时），部署后浏览器仍用旧 JS/CSS、只拿新 HTML——示例图巨大无样式、预览逻辑没跑。修法：三个 HTML 里本地资源引用都带 ?v=20261110，改了资源文件就要同步 bump 版本号；用户侧硬刷新（Cmd+Shift+R）一次即可。
- Pages 部署脚本子目录 bug（2026-11-10，场景缩略图上线时查到）：deploy_pages.py 原来只列 WEB_DIR 顶层文件，scenes/ 子目录被跳过——部署显示成功，实际 12 张图全是 404 兜底 HTML。已修：改用 os.walk 递归收集（跳过 . / _ 开头），MIME 表补了 jpg/png/webp/svg/ico；以后放子目录的静态资源都会正常部署。
- 场景功能（2026-11-10，Perez 提“现在基本等于抠像，没有场景”→ 调研 → 验证通过）：场景是第五个正交选择器，12 个预设（日常/城市/远方各 4），catalog.js 的 SCENES + Worker 内联副本；jobs 表 migration 0005（scene_id / scene_strong）；createJob 接受 scene_id（400 invalid_scene）+ scene_strong；提示词里场景碎片进同一次调用，不加成本；scene_strong=true 时加"忽略姿势参考图白底 + 按坐/站写 grounding 分支（接触阴影）"；两段式画风场景只进第二段，第一段锚图保持干净白底；prompt-template.js 同步。验证（Perez 自己的 test 角色 + FA-001 + P030，公园场景，各 2 分，共 4 分，余额 4→0）：A（只加场景碎片）背景完整出现，白底约束没赢；B（+强化句）脚下有清晰接触阴影、落地更实，像的程度与白底版相当；小代价：B 的踮脚被压成了平脚。结论：场景功能成立，强化句进模板默认值。测试图在 ~/workspace/drawvox-scene-test/（A/B + 白底基线）。
- 场景选择器 UI（2026-11-10，Perez 批准后上线）：Create 页第 3 步（角色 → 画风 → 场景 → 姿势 → 服装 → 画幅），12 个场景分 3 组 + "Plain white" 默认（免费）；选场景提交时带 scene_id + scene_strong=true；积分预览不变（场景免费）。卡片图用 scenes/<id>.jpg（管线生成），缺图时显示 emoji 兜底。12 张真实缩略图正在两个测试账号上用管线生成（FD-010 + P015 + 全身，scene_strong=true），好了以后提交到 apps/web/scenes/ 再部署。
- 画风缩略图去文字（2026-11-10，Perez 要求改两点，暂缓第 1 点）：卡片上的参考图左上角烧着风格名（风格库图片自带，改 CSS 去不掉），计划是跟场景/表情缩略图一样用管线给 10 个画风各生成一张干净缩略图（同一测试角色、同一站姿、全身、纯白底、人物居中、1:1、无文字），只换卡片显示的图，生成用的原参考图不动。**Perez 说第 1 点先别改，等他确定了风格再说**（风格可能还要换，生成了也是白做）。第 2 点已做：悬停放大预览——鼠标在画风/场景/表情卡片上停 2 秒，卡片旁边弹出 ~320px 的预览卡（整张缩略图 + 名字），移开/点击/滚动就消失；2 秒是防误触，快速划过不触发；仅限可悬停的设备，手机点按还是选中。2026-11-10 晚 Perez 反馈 2 秒太慢不好用，已改成“鼠标停住不动 ~400ms 就弹”——防误触的逻辑从“等够时间”换成了“鼠标停住了”，划过时鼠标一直在动、计时器不断重置，所以还是不会误触，但有意停下时 400ms 就出预览；卡片本身悬停时还有个立刻的轻微放大（1.06 倍），手感上更跟手。如果还嫌慢，可以再改成 0 延迟（悬停即弹）。
- 表情/场景卡片裁头问题（2026-11-11，Perez 截图指出）：卡片画框是 4:3 横的，场景/表情缩略图是 3:4 竖图，object-fit: cover 上下裁掉一截，头被切掉一半。已改：场景/表情共用的 .scene-tile .art 从 4/3 换成 3/4，缩略图比例正好对上，整个人头到脚完整显示；卡片变高了一截，画风卡片（.style-tile，参考图比例不统一）暂不动。
- 姿势放大预览（2026-11-11，Perez 要求“这个也做”）：姿势那行小图只有 30×40px，看不清原姿势。已改：同一套悬停预览也覆盖姿势 chip——鼠标停住 ~400ms，旁边弹出预览卡，显示原版 Shisei 姿势参考图（放大）+ 姿势名。
- 角色删不掉 bug（2026-11-11，Perez 报“删不掉”）：根因是 Worker 的 CORS 白名单 `"Access-Control-Allow-Methods": "GET, POST, OPTIONS"` 里没有 **DELETE**。浏览器发 DELETE 前要先做 OPTIONS 预检，看到 DELETE 不在白名单里就直接拦下，请求根本没发到 Worker；前端的 fetch 抛错、无提示，看起来就是“点了没反应”。后端路由和软删除本身是对的（curl 能删成功，所以自动化测试一直没发现）。已修：白名单加 DELETE；前端删除 handler 也包了 try/catch，以后网络或跨域失败会弹提示，不再静默。验证：部署的 Worker 含新白名单、线上 OPTIONS 预检返回 204 且 Allow-Methods 含 DELETE；端到端实测（测试账号建角色 → DELETE 200 → 列表为空 → 再删 404，测试数据已清）。教训：凡是新增 HTTP 方法，都要同步检查 CORS 白名单；浏览器行为不能只靠 curl 测试。
- 服装选项藏占位（2026-11-11，Perez 问“这都是什么选项”后定）：第 6 步只留两个真选项（穿照片里的衣服 / 让画风决定）；12 个编号占位（Casual 1–3 等）藏起来了——它们没有真实内容，同组发给模型的词一模一样，选哪个结果都差不多。占位数据还留在目录里，以后想认真做服装库了再填真内容。注意：预览显示的是当前缩略图原样，那 5 张带烧字（FD-010、FD-002、FD-009、FD-003、FD-008）的在预览里还是看得到字，等第 1 点做了才干净。
- 自定义场景上传（2026-11-10，Perez 批准“按不裁剪版做”后上线）：Scene 步加 "Upload your own" 卡片（虚线，jpg/png/webp ≤10MB）。尺寸规则：场景图是参考图，模型按输出比例自己重构，不用裁成一致；只挡极端（长边/短边 > 3:1、短边 < 256px，服务端 + 浏览器双重校验）。方向不一致时 UI 提示“模型会重新构图”，并给一键 "Switch output to <最接近的比例>"。后端：migration 0009（scene_uploads 表 + jobs.scene_upload_id）；POST /api/scenes（multipart，存 R2 users/<uid>/scenes/，宽高由浏览器解码后上报）；createJob 里 scene_upload_id 与 scene_id 互斥（400 conflicting_scene）、校验归属（400 invalid_scene_upload）、配方后缀 -scu-v1；提交时 R2 图换 APIMart 链接进 image_urls，只进第二段 / 一段型（第一段锚图不带）；提示词是强模式 + "只取地方、不取照片里的人" + 落地分支。画廊里显示 "Custom scene"（Remix 不带别人的上传图）。实测验证（测试账号 scene-upload-test）：4:1 图 → bad_scene_ratio、100px 图 → bad_scene_size、三组 job 负向全过；一段型 FD-010 + 海滩上传图出 9:16（864×1536，海滩完整重构、脚踩沙地有接触影）；两段型 FD-026 + 带人像的场景上传图出 3:4（画面只有一个人，地方取自照片，第一段锚图纯白）；余额 30→20→18→14；画廊仍只有 Perez 自己投的那 1 张（测试时 total=1 的那次“失败”就是他的投稿，不是 bug）。测试数据已清。提示词单测 15/15（tests/prompt-scene-upload.test.mjs），e2e 在 tests/e2e-scene-upload/。
- 表情选择器（2026-11-10，Perez 批准，做法与场景相同）：GitHub 上没有 Shisei 那种 CC0 表情参考图库（搜过：表情包合集是聊天贴纸且多无授权不能用；表情表方法/工具能用但不带图；带表情标签的数据集不能再分发）。表情不需要外来图库——文字就能说清，所以是第六个正交选择器：9 个表情（开心/大笑/难过/生气/惊讶/害羞/思考/眨眼/坚定），catalog.js 的 EXPRESSIONS + Worker 内联副本；jobs 表 migration 0006（expression_id，NULL = 中性）；createJob 接受 expression_id（400 invalid_expression）；提示词行 `Expression: <fragment>. Keep the same face as the reference photos, only the expression changes.`，只进第二段 / 一段型（第一段锚图保持中性）；prompt-template.js 同步；recipe 后缀 -expr-v1。UI 是 Create 页第 3 步（角色 → 画风 → 表情 → 场景 → 姿势 → 服装 → 画幅），默认 Neutral 免费，卡片图用 expressions/<id>.jpg（管线生成，缺图 emoji 兜底，复用场景卡片样式）。9 张真实缩略图已生成并部署（测试账号 expr-thumb@drawvox.dev，FD-010 + P015 + 半身、纯白底，28/30 分，commit 2903822；抽查 determined/angry/wink：同一角色、表情清晰可辨）。
- 图片比例（2026-11-10，Perez 要求）：4 个比例 3:4（默认）/ 1:1 / 9:16 / 16:9，catalog.js 的 RATIOS + Worker 内联副本；jobs 表 migration 0007（ratio，NULL = 3:4）；createJob 接受 ratio（400 invalid_ratio）；比例直接作为 APIMart 的 size 参数（官方文档确认支持这 4 个比例；1k 尺寸：9:16 → 864×1536，16:9 → 1536×864，1:1 → 1024×1024），第一段锚图恒为 3:4（只做身份参考），第二段 / 一段型用选的比例；prompt-template.js 同步。UI 在 Create 页第 7 步（画幅与画质）最上方，默认 3:4，汇总区加 Ratio 行；比例免费，积分预览不变。实测验证（测试账号 ratio-test@drawvox.dev，FD-010 + P015 + 全身，9:16）：任务 90 秒完成，输出实测 864×1536 PNG。
- 投稿 / 公开画廊（2026-11-10，Perez 批准“直接发布”）：每张成品图可一键投稿到网站公开画廊（投稿即公开，无审核队列）。后端：migration 0008（outputs.published_at + author_name；reports 表）；GET /api/gallery 公开（不用登录，?style=&limit=&offset=，返回成品图 + 配方 + 署名）；POST /api/outputs/:id/publish（本人，可选署名 ≤30 字符，空 = Anonymous，幂等）、/unpublish（本人或管理员）；POST /api/gallery/:id/report（须登录，记 reports 表）；GET /api/admin/reports（仅管理员）；GET /api/files/:key 已投稿的图公开可读（public 缓存），其余只认主人。管理员 = 常量 ADMIN_EMAIL（ifbulls2017@gmail.com），/api/auth/me 返回 is_admin。前端：dashboard 每张图有 Share to gallery / Shared Undo 按钮（投稿时 prompt 问署名）；公开页 gallery.html（画风筛选、分页、详情弹窗 + 配方标签、Remix 按钮、举报、管理员下架）；Remix 把配方存 localStorage dv_remix + URL 参数，dashboard 启动时校验后预填 Create，登录拦截会保留 ?next= 回跳；落地页示例区改拉公开画廊前 8 张。实测验证（测试账号 ratio-test 的 9:16 图）：投稿 → 画廊 total 1 + 配方正确 → 未登录可下载原图 → 非本人投稿 404 → 举报 201 → 管理员查举报 + 下架 → 画廊清空、原图 401。注意：VM → api.drawvox.com 经常断连，urllib 直连会 IncompleteRead，下载类验证用 curl --retry，POST 用 D1 对账。菜单（2026-11-10，Perez 要求）：Community gallery 已放进 Dashboard 侧栏（My Gallery 下方）和落地页顶部导航（Gallery 直达 gallery.html）。画廊页本身（2026-11-10，Perez 要求）：登录后也显示 Dashboard 同款左侧菜单栏（品牌、导航、+ New image、积分条、用户 + Sign out；未登录时只显示顶部简头）。侧栏链接用 dashboard.html?view=xxx 直达对应视图（dashboard.js 启动时读 ?view=，Remix 参数优先）。

## 本地/部署常用命令（仓库根目录）

```bash
# 首次（在你的 Mac 上 clone 之后）
npx wrangler login                 # 浏览器授权你的 Cloudflare 账号
npx wrangler d1 create drawvox-db        # 把输出的 database_id 填回 apps/api/wrangler.toml
npx wrangler r2 bucket create drawvox-assets
npx wrangler d1 migrations apply drawvox-db --remote   # 建表

# 日常
npx wrangler dev                   # 本地调试 API（在 apps/api/ 里跑）
npx wrangler deploy                # 部署 API；前端 push 到 GitHub 自动部署
npx wrangler secret put APIMART_API_KEY      # 逐个注入密钥（粘贴时不回显）
```
