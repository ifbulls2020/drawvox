// drawvox-api · Cloudflare Worker
// 登录：邮箱验证码（Resend 发送）+ D1 会话（令牌只存哈希）。
// 防滥用（2026-11-12 安全修复后）：验证码 10 分钟过期 / 最多试 5 次 /
//   同邮箱 60 秒冷却 + 每小时 5 次（登录码与重置码分开计数）；
//   同 IP 每小时 3 次（分 purpose）+ 每天 10 次；注册每 IP 每天 3 个；
//   全站每天 90 次（卡 Resend 免费版 100 封/天），到 70 次时给 support 发提醒。
// 密钥从 env（Workers Secret）读：RESEND_API_KEY（未配置时发码接口返回 email_not_configured）、
// APIMART_API_KEY（未配置时 Cron 静默跳过，不扣费、不退款、不改任务状态）、
// TURNSTILE_SECRET_KEY（未配置时人机验证自动跳过，注册/发码流程不受影响）。

const ALLOWED_ORIGINS = new Set([
  "https://drawvox.com",
  "https://www.drawvox.com",
  "https://drawvox.pages.dev",
]);
const CODE_TTL_MS = 10 * 60 * 1000;
const SESSION_TTL_MS = 30 * 24 * 3600 * 1000;
const MAX_CODE_ATTEMPTS = 5;

// ---- Google 登录（track B，2026-11-12）：OAuth 2.0 authorization code flow ----
// GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET 从 env（Workers Secret）读；
// 未配时 /google/start 返回 google_not_configured。
// 同意屏幕 Testing 模式：只有列出的测试用户能登录；scope 仅 openid/email/profile。
const GOOGLE_REDIRECT_URI = "https://api.drawvox.com/api/auth/google/callback";
const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_USERINFO_URL = "https://www.googleapis.com/oauth2/v3/userinfo";
const WEB_ORIGIN = "https://drawvox.com";
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;

// 站长邮箱（投稿功能 2026-11-10）：唯一管理员，可下架任何已投稿的图片、查看举报。
// P2-1（2026-11-12）：优先读 Worker env ADMIN_EMAIL（dashboard → Workers →
// drawvox-api → Settings → Variables 里加 plain-text 变量即可）；未配时回落
// 到这里的常量，保证任何情况下都不破坏管理员判定。isAdmin 一律走 env。
const ADMIN_EMAIL = "ifbulls2017@gmail.com";
const adminEmail = (env) => (env && env.ADMIN_EMAIL) || ADMIN_EMAIL;
const isAdmin = (env, user) => !!user && user.email === adminEmail(env);

// ---- Phase 2 2a: 角色与照片 ----
// 内测积分（设计 §0）：新用户注册赠 30 分（够建 1 个角色 + 10 次标准生成），
// Phase 3 上线 starter pack 后关闭赠送。
const BETA_GRANT_POINTS = 30;
const CREATE_CHARACTER_POINTS = 10;
const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
const MAX_SCENES_PER_USER = 20; // P1-2：每用户最多 20 个自定义场景
const MAX_SCENE_STORAGE_BYTES = 500 * 1024 * 1024; // P1-2：场景总量上限 500MB
const PHOTO_EXT_BY_TYPE = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
const VALID_SLOTS = new Set(["front", "side", "full"]);

// 目录数据：packages/shared/catalog.js 的内联副本（Worker 以单文件部署，无打包步骤，
// 不能 import 共享包）。改目录时两边同步。
// 目录数据：packages/shared/catalog.js 的完整内联副本（Worker 以单文件部署，无打包步骤，
// 不能 import 共享包）。改目录时改 catalog.js 后重新生成这份副本再部署。
// 字段名与 catalog.js 完全一致（画风 stage_count / traits / refImage / artist；
// 姿势为完整对象，含 image 与 desc_en），供 2b 生成链路直接使用。
const CATALOG = {
  "styles": [
    {
      "id": "FA-017",
      "legacy": "017",
      "name_en": "Black-and-White Reaction Diary Cartoon",
      "artist": "Sarah Andersen",
      "group": "FA",
      "type": "line",
      "stage_count": 1,
      "needsRefImage": true,
      "tested": null,
      "refImage": "https://raw.githubusercontent.com/yang0/handraw-style/master/images/individual/FA/FA-017.webp",
      "traits": "黑白简线、圆眼反应表情、松散黑发、日常衣着；人物常与小动物或生活物件并置，依靠简单轮廓和大面积留白塑造轻松的生活漫画感。"
    },
    {
      "id": "FA-037",
      "legacy": "231",
      "name_en": "Chic Urban Editorial Motion Character",
      "artist": "Ahmed",
      "group": "FA",
      "type": "flat",
      "stage_count": 1,
      "needsRefImage": true,
      "tested": null,
      "refImage": "https://raw.githubusercontent.com/yang0/handraw-style/master/images/individual/FA/FA-037.webp",
      "traits": "现代都市时尚编辑插画风、优雅舒展的动态剪影、松弛大方的服饰垂坠感、哑光粉彩与柔和铅笔微颗粒纹理、暖色提亮撞色、兼具高级时尚感与动画角色设计的清爽气质。"
    },
    {
      "id": "FB-002",
      "legacy": "037",
      "name_en": "Nordic Fine-Line Whimsy",
      "artist": "Tove Jansson",
      "group": "FB",
      "type": "line",
      "stage_count": 1,
      "needsRefImage": true,
      "tested": null,
      "refImage": "https://raw.githubusercontent.com/yang0/handraw-style/master/images/individual/FB/FB-002.webp",
      "traits": "北欧墨线、细密但轻盈、奇异人物、温柔孤独、大留白。"
    },
    {
      "id": "FB-016",
      "legacy": "051",
      "name_en": "Expressive Character Sketch Cartoon",
      "artist": "Peter de Sève",
      "group": "FB",
      "type": "line",
      "stage_count": 1,
      "needsRefImage": true,
      "tested": null,
      "refImage": "https://raw.githubusercontent.com/yang0/handraw-style/master/images/individual/FB/FB-016.webp",
      "traits": "速写式手绘线条、夸张但亲切的人物表演、清楚外轮廓与鲜明性格；脸部结构简化，眉眼嘴主导情绪，动作有动画草图般弹性和节奏，适合做高人格角色，避免过度逼近具体作者角色设计。"
    },
    {
      "id": "FB-038",
      "legacy": "294",
      "name_en": "Yoko Sano Whimsical Crayon & Watercolor Storybook",
      "artist": "Yoko Sano",
      "group": "FB",
      "type": "detailed",
      "stage_count": 1,
      "needsRefImage": true,
      "tested": null,
      "refImage": "https://raw.githubusercontent.com/yang0/handraw-style/master/images/individual/FB/FB-038.webp",
      "traits": "奇趣蜡笔与水彩绘本、柔和童趣、温暖日常、松散手绘线条。"
    },
    {
      "id": "FB-046",
      "legacy": "302",
      "name_en": "Sydney Smith Luminous Atmospheric Watercolor Storybook",
      "artist": "Sydney Smith",
      "group": "FB",
      "type": "detailed",
      "stage_count": 1,
      "needsRefImage": true,
      "tested": null,
      "refImage": "https://raw.githubusercontent.com/yang0/handraw-style/master/images/individual/FB/FB-046.webp",
      "traits": "明亮氛围水彩绘本、柔和光感、安静叙事、城市夜色与日常瞬间。"
    },
    {
      "id": "FB-057",
      "legacy": "313",
      "name_en": "Benjamin Lacombe Gothic Romantic Gouache Storybook",
      "artist": "Benjamin Lacombe",
      "group": "FB",
      "type": "detailed",
      "stage_count": 1,
      "needsRefImage": true,
      "tested": null,
      "refImage": "https://raw.githubusercontent.com/yang0/handraw-style/master/images/individual/FB/FB-057.webp",
      "traits": "哥特浪漫水粉绘本、华丽暗色、精致细节、忧郁浪漫氛围。"
    },
    {
      "id": "FC-019",
      "legacy": "073",
      "name_en": "Punk Ink-and-Text Editorial",
      "artist": "Raymond Pettibon",
      "group": "FC",
      "type": "line",
      "stage_count": 1,
      "needsRefImage": true,
      "tested": null,
      "refImage": "https://raw.githubusercontent.com/yang0/handraw-style/master/images/individual/FC/FC-019.webp",
      "traits": "黑墨速写、朋克线稿、文字并置、粗粝社论；保留明显手绘笔压、停顿与轻微不齐整感，让轮廓产生真实纸上绘制的节奏；表情与肢体动作要服从该风格的人格机制，避免回落为统一的标准Q版表情。"
    },
    {
      "id": "FC-021",
      "legacy": "075",
      "name_en": "Flat Belle-Époque Poster Figure",
      "artist": "Henri de Toulouse-Lautrec",
      "group": "FC",
      "type": "flat",
      "stage_count": 1,
      "needsRefImage": true,
      "tested": null,
      "refImage": "https://raw.githubusercontent.com/yang0/handraw-style/master/images/individual/FC/FC-021.webp",
      "traits": "海报式人物、简化轮廓、平面色块、都市生活。"
    },
    {
      "id": "FC-030",
      "legacy": "287",
      "name_en": "Flat Geometric Airbrush Grain Illustration",
      "artist": "扁平几何气刷颗粒插画",
      "group": "FC",
      "type": "flat",
      "stage_count": 1,
      "needsRefImage": true,
      "tested": null,
      "refImage": "https://drawvox.com/styles/fc-030.webp",
      "traits": "扁平几何插图、夸张的不对称比例、柔和的气刷阴影、精细的印刷颗粒感。角色由几个超大尺寸、不对称的形状构建而成。大型物体是姿势的一部分，并改变轮廓。黑色剪纸面部特征。情感从全身姿态中传达出来。扁平颜色块带有清晰边缘；形状重叠处采用柔和的深色到颜色的喷雾渐变。精细的点刻颗粒主要位于墨水区域内部，在纸张上几乎不可见。"
    },
    {
      "id": "FD-001",
      "legacy": "083",
      "name_en": "Dynamic East-Asian Ink Editorial",
      "artist": "Yuko Shimizu",
      "group": "FD",
      "type": "line",
      "stage_count": 1,
      "needsRefImage": true,
      "tested": null,
      "refImage": "https://raw.githubusercontent.com/yang0/handraw-style/master/images/individual/FD/FD-001.webp",
      "traits": "流动墨线、东方笔意、强动作、现代 Editorial；保留明显手绘笔压、停顿与轻微不齐整感，让轮廓产生真实纸上绘制的节奏；线条带书写性与留白意识，衣褶、发丝和姿势顺势流动，东方感来自形与节奏。"
    },
    {
      "id": "FD-011",
      "legacy": "093",
      "name_en": "80s Clean-Line Urban Pop Girl",
      "artist": "Hisashi Eguchi",
      "group": "FD",
      "type": "line",
      "stage_count": 1,
      "needsRefImage": true,
      "tested": null,
      "refImage": "https://raw.githubusercontent.com/yang0/handraw-style/master/images/individual/FD/FD-011.webp",
      "traits": "清线都市少女、80s 时尚、大块留白、Pop 色；人物轮廓优先于细节堆砌，脸型、头身比例与手脚形状要形成清楚而独立的视觉语言；配色使用少量高纯度撞色和平涂，让人物剪影和服装保持强图形对比。"
    },
    {
      "id": "FE-054",
      "legacy": "194",
      "name_en": "Shanghai Calendar-Poster Retro",
      "artist": "海派月份牌 Retro",
      "group": "FE",
      "type": "flat",
      "stage_count": 1,
      "needsRefImage": true,
      "tested": null,
      "refImage": "https://raw.githubusercontent.com/yang0/handraw-style/master/images/individual/FE/FE-054.webp",
      "traits": "20–30 年代上海商业画、女性、复古广告色。"
    },
    {
      "id": "FE-057",
      "legacy": "242",
      "name_en": "Contemporary Peking Opera Comic Illustration",
      "artist": "当代戏曲漫画插画风",
      "group": "FE",
      "type": "detailed",
      "stage_count": 1,
      "needsRefImage": true,
      "tested": null,
      "refImage": "https://raw.githubusercontent.com/yang0/handraw-style/master/images/individual/FE/FE-057.webp",
      "traits": "当代手绘戏曲漫画插画风，借用中国京剧人物画谱、京剧脸谱和老派中国戏曲漫画的造型语言，并以现代插画审美重新简化和整理。古代人物：保留明显的戏曲角色特征。一张图中如果有多个角色，每个人都要有不同眉眼结构，让角色之间通过眼形、眉形、脸型和妆容直接形成区分；避免所有人物共用同一张“京剧脸”。现代人物：不要用脸谱和头饰，但是可以有戏曲式化妆，除了女主角，其他人都不要吊眼角。所有人物比例整体偏短、偏宽、偏压缩，约2.5～3头身，头部相对较大、躯干较短、腿短、手脚小；即使人物处于坐姿、奔跑、打斗或其他动作中，也不要恢复正常写实人体比例，而要始终保持紧凑、团块化、略带笨拙的戏曲漫画体态。人物、动物、器物和环境都可根据性格与剧情进行概括、压缩、夸张和变形，造型紧凑、歪斜、略带拙趣。使用松弛清晰的黑色手绘墨线，搭配经过现代插画化提亮的朱红、翠绿、湖蓝、鹅黄、粉紫、青绿等中高明度东方色彩，以大色块和平涂为主，整体明快、轻盈、干净，不做灰暗复古和仿古做旧。画面强调大轮廓、低细节密度和大量负空间，人物高度概括，场景不必完整展开，只保留最能说明情境的局部元素和少量环境线索，避免复杂建筑、密集军阵、繁复纹样和满画面铺陈。整体既有京剧脸谱和老派戏曲漫画的怪趣、程式感与角色性，又具有当代插画的简洁、鲜亮、轻松和设计感。人物高度概括，背景简洁，保留大量负空间。"
    },
    {
      "id": "FF-010",
      "legacy": "236",
      "name_en": "Stylized 3D Animation Feature Character",
      "artist": "OscarAI",
      "group": "FF",
      "type": "detailed",
      "stage_count": 1,
      "needsRefImage": true,
      "tested": null,
      "refImage": "https://raw.githubusercontent.com/yang0/handraw-style/master/images/individual/FF/FF-010.webp",
      "traits": "现代3D动画长片角色概念质感、温润细腻的次表面散射材质（SSS）、圆润流线形体雕刻感、柔和三点式工作棚暖调布光。"
    },
    {
      "id": "FG-014",
      "legacy": "284",
      "name_en": "Gege Akutami Jujutsu Kaisen Manga Style",
      "artist": "芥见下下《咒术回战》",
      "group": "FG",
      "type": "detailed",
      "stage_count": 1,
      "needsRefImage": true,
      "tested": null,
      "refImage": "https://raw.githubusercontent.com/yang0/handraw-style/master/images/individual/FG/FG-014.webp",
      "traits": "咒术回战漫画风、锐利墨线、强对比阴影、张力十足的动作与表情。"
    },
    {
      "id": "FG-017",
      "legacy": "323",
      "name_en": "Nostalgic Hand-Drawn Cel Anime & Painterly Landscape",
      "artist": "Hand-Drawn Cel Anime / 手绘赛璐璐动画",
      "group": "FG",
      "type": "detailed",
      "stage_count": 1,
      "needsRefImage": true,
      "tested": null,
      "refImage": "https://raw.githubusercontent.com/yang0/handraw-style/master/images/individual/FG/FG-017.webp",
      "traits": "吉卜力怀旧手绘赛璐璐动画、柔和水彩感、细腻风景、温暖日常。"
    },
    {
      "id": "FG-022",
      "legacy": "329",
      "name_en": "Spider-Man: Into the Spider-Verse Animation Style",
      "artist": "动画片《蜘蛛侠：平行宇宙》 / Spider-Man: Into the Spider-Verse",
      "group": "FG",
      "type": "detailed",
      "stage_count": 1,
      "needsRefImage": true,
      "tested": null,
      "refImage": "https://raw.githubusercontent.com/yang0/handraw-style/master/images/individual/FG/FG-022.webp",
      "traits": "蜘蛛侠平行宇宙动画风、漫画网点、粗黑轮廓、高饱和撞色、动态漫画感。"
    },
    {
      "id": "FH-042",
      "legacy": "259",
      "name_en": "Van Gogh Expressive Impasto Oil Painting",
      "artist": "梵高",
      "group": "FH",
      "type": "detailed",
      "stage_count": 1,
      "needsRefImage": true,
      "tested": null,
      "refImage": "https://raw.githubusercontent.com/yang0/handraw-style/master/images/individual/FH/FH-042.webp",
      "traits": "后印象派厚涂油画质感、短促而强烈的雕塑感厚堆笔触、充满律动感与生命力的线条走势、纯正浓郁的色彩并置与情感张力；只采用梵高标志性的油画画风与笔触肌理，画面元素的选择必须完全切合指定主题，除非用户明确指定，杜绝默认套用星空漩涡、柏树、向日葵、麦田等梵高惯用符号。"
    },
    {
      "id": "FH-043",
      "legacy": "275",
      "name_en": "Vintage Risograph and Silkscreen Print Illustration",
      "artist": "复古 Risograph 与丝网印刷插画",
      "group": "FH",
      "type": "flat",
      "stage_count": 1,
      "needsRefImage": true,
      "tested": null,
      "refImage": "https://raw.githubusercontent.com/yang0/handraw-style/master/images/individual/FH/FH-043.webp",
      "traits": "暖象牙色纤维旧纸底；深普鲁士蓝与灰珊瑚红限色双色套印；大量纸白留白与大面积负空间；手绘轮廓、蚀刻排线、断续干笔、粗颗粒半调网点、点描与平涂墨块塑形；墨色浓淡不均、磨损边缘、纸纹透出、轻微双色套印错位与局部掉墨；构图简洁疏朗，主体突出，背景层叠概括；20世纪中期复古旅行宣传插画与私人速写怀旧文学感"
    },
    {
      "id": "FI-005",
      "legacy": "336",
      "name_en": "Dynamic Athletic Action & Dramatic Contrast Photography",
      "artist": "Athletic Advertising / 运动广告摄影",
      "group": "FI",
      "type": "photo",
      "stage_count": 1,
      "needsRefImage": true,
      "tested": null,
      "refImage": "https://raw.githubusercontent.com/yang0/handraw-style/master/images/individual/FI/FI-005.webp",
      "traits": "运动品牌高对比高动态广告摄影"
    },
    {
      "id": "FI-007",
      "legacy": "338",
      "name_en": "1970s Vintage Glamour Cinematic Editorial Photography",
      "artist": "1970s Vintage Fashion / 70年代复古时尚",
      "group": "FI",
      "type": "photo",
      "stage_count": 1,
      "needsRefImage": true,
      "tested": null,
      "refImage": "https://raw.githubusercontent.com/yang0/handraw-style/master/images/individual/FI/FI-007.webp",
      "traits": "意大利奢侈品牌1970年代复古时尚大片"
    },
    {
      "id": "FI-008",
      "legacy": "339",
      "name_en": "French Riviera Sun-Drenched Minimal Fashion Photography",
      "artist": "Minimal Fashion Photography / 极简时装摄影",
      "group": "FI",
      "type": "photo",
      "stage_count": 1,
      "needsRefImage": true,
      "tested": null,
      "refImage": "https://raw.githubusercontent.com/yang0/handraw-style/master/images/individual/FI/FI-008.webp",
      "traits": "法国极简阳光时装大片摄影"
    },
    {
      "id": "FI-010",
      "legacy": "341",
      "name_en": "Haute Couture Dramatic Lighting Fashion Editorial",
      "artist": "Fashion Editorial / 时装杂志",
      "group": "FI",
      "type": "photo",
      "stage_count": 1,
      "needsRefImage": true,
      "tested": null,
      "refImage": "https://raw.githubusercontent.com/yang0/handraw-style/master/images/individual/FI/FI-010.webp",
      "traits": "国际高级时装大片与戏剧光影杂志"
    },
    {
      "id": "FI-011",
      "legacy": "342",
      "name_en": "Slow-Living Low-Saturation Natural Light Photography",
      "artist": "Slow Living Photography / 慢生活摄影",
      "group": "FI",
      "type": "photo",
      "stage_count": 1,
      "needsRefImage": true,
      "tested": null,
      "refImage": "https://raw.githubusercontent.com/yang0/handraw-style/master/images/individual/FI/FI-011.webp",
      "traits": "低饱和慢生活方式独立杂志摄影"
    },
    {
      "id": "FI-013",
      "legacy": "344",
      "name_en": "Raw Youth Subculture Direct-Flash Portrait Photography",
      "artist": "Youth Subculture Portrait / 青年亚文化肖像",
      "group": "FI",
      "type": "photo",
      "stage_count": 1,
      "needsRefImage": true,
      "tested": null,
      "refImage": "https://raw.githubusercontent.com/yang0/handraw-style/master/images/individual/FI/FI-013.webp",
      "traits": "英国青年街头亚文化硬直闪肖像杂志"
    },
    {
      "id": "FI-016",
      "legacy": "347",
      "name_en": "Cinematic Staged Narrative Portrait Photography",
      "artist": "Staged Narrative Portrait / 摆拍叙事肖像",
      "group": "FI",
      "type": "photo",
      "stage_count": 1,
      "needsRefImage": true,
      "tested": null,
      "refImage": "https://raw.githubusercontent.com/yang0/handraw-style/master/images/individual/FI/FI-016.webp",
      "traits": "美国电影感置景与叙事肖像摄影大师"
    },
    {
      "id": "FI-017",
      "legacy": "348",
      "name_en": "Stark White Studio Pure Black-and-White Portrait",
      "artist": "Studio Black-and-White Portrait / 影棚黑白肖像",
      "group": "FI",
      "type": "photo",
      "stage_count": 1,
      "needsRefImage": true,
      "tested": null,
      "refImage": "https://raw.githubusercontent.com/yang0/handraw-style/master/images/individual/FI/FI-017.webp",
      "traits": "美国无缝纯白影棚纯黑白肖像摄影大师"
    },
    {
      "id": "FI-019",
      "legacy": "350",
      "name_en": "High-Contrast Bold Monochrome Seductive Noir",
      "artist": "Monochrome Noir / 黑白暗黑",
      "group": "FI",
      "type": "photo",
      "stage_count": 1,
      "needsRefImage": true,
      "tested": null,
      "refImage": "https://raw.githubusercontent.com/yang0/handraw-style/master/images/individual/FI/FI-019.webp",
      "traits": "德裔澳大利亚黑白高反差冷艳时尚摄影大师"
    },
    {
      "id": "FI-020",
      "legacy": "351",
      "name_en": "Saturated Soulful Humanist Cultural Portrait",
      "artist": "Humanist Cultural Portrait / 人文肖像",
      "group": "FI",
      "type": "photo",
      "stage_count": 1,
      "needsRefImage": true,
      "tested": null,
      "refImage": "https://raw.githubusercontent.com/yang0/handraw-style/master/images/individual/FI/FI-020.webp",
      "traits": "美国国家地理人文摄影大师，代表作：《阿富汗少女》"
    },
    {
      "id": "FI-021",
      "legacy": "352",
      "name_en": "Saturated Direct-Flash Satirical Everyday Documentary",
      "artist": "Everyday Documentary / 日常纪实",
      "group": "FI",
      "type": "photo",
      "stage_count": 1,
      "needsRefImage": true,
      "tested": null,
      "refImage": "https://raw.githubusercontent.com/yang0/handraw-style/master/images/individual/FI/FI-021.webp",
      "traits": "英国高饱和直闪讽刺日常纪实摄影大师，玛格南图片社成员"
    },
    {
      "id": "FI-023",
      "legacy": "354",
      "name_en": "Poetic Rainy Street & Window Reflection Color Photography",
      "artist": "Rainy Street Photography / 雨夜街头摄影",
      "group": "FI",
      "type": "photo",
      "stage_count": 1,
      "needsRefImage": true,
      "tested": null,
      "refImage": "https://raw.githubusercontent.com/yang0/handraw-style/master/images/individual/FI/FI-023.webp",
      "traits": "美国诗意街头倒影与彩色胶片摄影先驱，代表作：《Early Color》"
    },
    {
      "id": "FI-024",
      "legacy": "355",
      "name_en": "Luxurious Poolside Resort & Villa High-Society Photography",
      "artist": "Resort High-Society Photography / 度假上流摄影",
      "group": "FI",
      "type": "photo",
      "stage_count": 1,
      "needsRefImage": true,
      "tested": null,
      "refImage": "https://raw.githubusercontent.com/yang0/handraw-style/master/images/individual/FI/FI-024.webp",
      "traits": "美国复古名流度假摄影大师，代表作：《池畔闲谈》(Poolside Gossip)"
    },
    {
      "id": "FI-025",
      "legacy": "356",
      "name_en": "Grainy High-Contrast Noir Street Photography",
      "artist": "Noir Street Photography / 暗黑街头摄影",
      "group": "FI",
      "type": "photo",
      "stage_count": 1,
      "needsRefImage": true,
      "tested": null,
      "refImage": "https://raw.githubusercontent.com/yang0/handraw-style/master/images/individual/FI/FI-025.webp",
      "traits": "日本粗颗粒高反差黑白街头摄影大师，代表作：《野犬》《新宿》"
    },
    {
      "id": "FI-027",
      "legacy": "358",
      "name_en": "Pastel Symmetry & Retro Whimsical Cinematic Aesthetic",
      "artist": "Pastel Symmetry Cinema / 粉彩对称电影感",
      "group": "FI",
      "type": "photo",
      "stage_count": 1,
      "needsRefImage": true,
      "tested": null,
      "refImage": "https://raw.githubusercontent.com/yang0/handraw-style/master/images/individual/FI/FI-027.webp",
      "traits": "美国对称美学与马卡龙色调电影导演，代表作：《布达佩斯大饭店》《月升王国》"
    },
    {
      "id": "FI-028",
      "legacy": "359",
      "name_en": "Hong Kong Retro Neon Glow Atmospheric Cinematic Mood",
      "artist": "Hong Kong Retro Neon / 港风复古霓虹",
      "group": "FI",
      "type": "photo",
      "stage_count": 1,
      "needsRefImage": true,
      "tested": null,
      "refImage": "https://raw.githubusercontent.com/yang0/handraw-style/master/images/individual/FI/FI-028.webp",
      "traits": "中国香港复古港风与霓虹光影电影导演，代表作：《花样年华》《重庆森林》《堕落天使》"
    },
    {
      "id": "FI-029",
      "legacy": "360",
      "name_en": "One-Point Perspective Cold Symmetrical Sci-Fi Cinema",
      "artist": "Symmetrical Sci-Fi Cinema / 对称科幻电影感",
      "group": "FI",
      "type": "photo",
      "stage_count": 1,
      "needsRefImage": true,
      "tested": null,
      "refImage": "https://raw.githubusercontent.com/yang0/handraw-style/master/images/individual/FI/FI-029.webp",
      "traits": "美国一点透视与冷峻理性科幻电影导演，代表作：《2001太空漫游》《闪灵》"
    },
    {
      "id": "FI-032",
      "legacy": "363",
      "name_en": "Candid Everyday Snapshot Photography",
      "artist": "Everyday Snapshot / 日常随手拍",
      "group": "FI",
      "type": "photo",
      "stage_count": 1,
      "needsRefImage": true,
      "tested": null,
      "refImage": "https://raw.githubusercontent.com/yang0/handraw-style/master/images/individual/FI/FI-032.webp",
      "traits": "手机随手拍、自然光、生活感、真实不修饰、抓拍瞬间。"
    }
  ],
  "style_backups": [
    "FD-007",
    "FA-002",
    "FA-006",
    "FE-001"
  ],
  "pose_groups": {
    "standing": [
      {
        "id": "P015",
        "name_cn": "站立・单手叉腰",
        "name_en": "Standing contrapposto, hand on hip",
        "desc_en": "standing in a relaxed contrapposto pose with her weight on one leg, one hand resting on her hip, the other arm hanging relaxed",
        "image": "https://raw.githubusercontent.com/wquguru/shisei/main/images/line/w900/std_P015_front.webp",
        "photo": true
      },
      {
        "id": "P018",
        "name_cn": "站立・双手叉腰",
        "name_en": "Standing, both hands on hips",
        "desc_en": "standing straight facing forward with both hands placed firmly on her hips, elbows out, legs straight and slightly apart",
        "image": "https://raw.githubusercontent.com/wquguru/shisei/main/images/line/w900/std_P018_front.webp",
        "photo": true
      },
      {
        "id": "P024",
        "name_cn": "站立・单腿后抬",
        "name_en": "Standing, one leg lifted behind",
        "desc_en": "standing balanced on one leg, the other leg lifted behind her with the knee bent and foot up",
        "image": "https://raw.githubusercontent.com/wquguru/shisei/main/images/line/w900/std_P024_front.webp",
        "photo": false
      },
      {
        "id": "P030",
        "name_cn": "踮脚站立・双臂V字",
        "name_en": "Standing on tiptoe, arms in V",
        "desc_en": "standing on tiptoe with both arms raised diagonally upward in a V shape, legs straight",
        "image": "https://raw.githubusercontent.com/wquguru/shisei/main/images/line/w900/std_P030_front.webp",
        "photo": false
      },
      {
        "id": "P049",
        "name_cn": "站立・前屈摸踝",
        "name_en": "Standing forward bend, hands to ankles",
        "desc_en": "standing bent deeply forward from the waist with legs straight, torso folded down, both arms reaching down toward her ankles, one hand resting on her ankle",
        "image": "https://drawvox.com/poses/p049-forward-bend.png",
        "photo": false
      }
    ],
    "sitting": [
      {
        "id": "P002",
        "name_cn": "单手支撑・双腿前伸",
        "name_en": "Sitting, one-hand support, legs swept forward",
        "desc_en": "sitting on the floor with both legs swept together toward the front-left, leaning on one hand placed flat on the floor beside her for support, torso upright",
        "image": "https://raw.githubusercontent.com/wquguru/shisei/main/images/line/w900/std_P002_front.webp",
        "photo": true
      },
      {
        "id": "P003",
        "name_cn": "双手后撑・挺胸坐",
        "name_en": "Sitting, hands behind, chest out",
        "desc_en": "sitting on the floor with legs extended forward, both hands on the floor behind her supporting her, chest pushed out proudly",
        "image": "https://raw.githubusercontent.com/wquguru/shisei/main/images/line/w900/std_P003_front.webp",
        "photo": true
      },
      {
        "id": "P005",
        "name_cn": "单膝竖起・手触发",
        "name_en": "Sitting, one knee raised, hand in hair",
        "desc_en": "sitting on the floor with one knee raised and bent, the other leg extended, one hand raised touching her hair",
        "image": "https://raw.githubusercontent.com/wquguru/shisei/main/images/line/w900/std_P005_front.webp",
        "photo": true
      },
      {
        "id": "P048",
        "name_cn": "少女坐・手扶颈侧",
        "name_en": "W-sit, hand at neck",
        "desc_en": "sitting on the floor in a W-sit with legs folded to both sides, one hand resting at her neck and collarbone",
        "image": "https://raw.githubusercontent.com/wquguru/shisei/main/images/line/w900/std_P048_front.webp",
        "photo": false
      },
      {
        "id": "P050",
        "name_cn": "坐姿・举手机自拍",
        "name_en": "Sitting, taking a mirror selfie",
        "desc_en": "sitting on the floor with her back to the camera, legs folded to the sides, one arm raised and bent with the hand open near face level as if taking a selfie",
        "image": "https://drawvox.com/poses/p050-mirror-selfie.png",
        "photo": false
      },
      {
        "id": "P051",
        "name_cn": "坐姿・单腿高踢",
        "name_en": "Sitting, one leg kicked high",
        "desc_en": "sitting on the floor leaning back on one hand, one leg folded beneath her and the other leg kicked straight up high into the air",
        "image": "https://drawvox.com/poses/p051-high-kick.png",
        "photo": false
      },
      {
        "id": "P052",
        "name_cn": "坐姿・双腿张开",
        "name_en": "Sitting, legs spread open",
        "desc_en": "sitting on the floor with both legs spread wide open to the sides, knees bent, one hand resting on her chest and the other hand on the floor beside her",
        "image": "https://drawvox.com/poses/p052-seated-open.png",
        "photo": false
      }
    ],
    "daily": [
      {
        "id": "P012",
        "name_cn": "单膝竖起・托腮",
        "name_en": "Sitting, one knee up, cheek on hand",
        "desc_en": "sitting on the floor with one knee raised and bent, her elbow resting on the raised knee and her cheek resting on that hand in a thoughtful pose, the other leg extended",
        "image": "https://raw.githubusercontent.com/wquguru/shisei/main/images/line/w900/std_P012_front.webp",
        "photo": true
      },
      {
        "id": "P016",
        "name_cn": "站立・双手撩发",
        "name_en": "Standing, both hands lifting hair",
        "desc_en": "standing with both hands raised to her head, fingers running through her hair and lifting it up",
        "image": "https://raw.githubusercontent.com/wquguru/shisei/main/images/line/w900/std_P016_front.webp",
        "photo": true
      },
      {
        "id": "P020",
        "name_cn": "站立・单手扶后脑",
        "name_en": "Standing, one hand behind head",
        "desc_en": "standing with one hand resting on the back of her head, the other arm relaxed at her side",
        "image": "https://raw.githubusercontent.com/wquguru/shisei/main/images/line/w900/std_P020_front.webp",
        "photo": false
      },
      {
        "id": "P026",
        "name_cn": "站立・单臂上举扭腰",
        "name_en": "Standing, one arm up, hip pushed out",
        "desc_en": "standing with one arm raised up, her hip pushed out to one side in a playful pose",
        "image": "https://raw.githubusercontent.com/wquguru/shisei/main/images/line/w900/std_P026_front.webp",
        "photo": false
      }
    ],
    "props": [
      {
        "id": "P021",
        "name_cn": "站立・手扶颈侧与大腿",
        "name_en": "Standing, hands at neck and thigh",
        "desc_en": "standing with one hand resting at her neck and collarbone, the other hand resting flat on her thigh",
        "image": "https://raw.githubusercontent.com/wquguru/shisei/main/images/line/w900/std_P021_front.webp",
        "photo": true
      },
      {
        "id": "P027",
        "name_cn": "站立・双手扶颈后",
        "name_en": "Standing, both hands at nape",
        "desc_en": "standing with both hands raised behind her head, resting on the nape of her neck, elbows out",
        "image": "https://raw.githubusercontent.com/wquguru/shisei/main/images/line/w900/std_P027_front.webp",
        "photo": false
      },
      {
        "id": "P045",
        "name_cn": "侧坐・双腿右流",
        "name_en": "Side sit, legs swept right",
        "desc_en": "sitting on the floor with both legs swept together to her right side in a side-saddle sit, torso upright and straight",
        "image": "https://raw.githubusercontent.com/wquguru/shisei/main/images/line/w900/std_P045_front.webp",
        "photo": false
      },
      {
        "id": "P047",
        "name_cn": "侧坐・单臂上伸",
        "name_en": "Side sit, one arm stretched up",
        "desc_en": "sitting on the floor with both legs swept together to one side, one arm stretched straight upward",
        "image": "https://raw.githubusercontent.com/wquguru/shisei/main/images/line/w900/std_P047_front.webp",
        "photo": false
      }
    ],
    "mood": [
      {
        "id": "P009",
        "name_cn": "右倾・肘撑坐",
        "name_en": "Sitting leaning right on elbow",
        "desc_en": "sitting on the floor leaning over to her right side, propped up on her right elbow, legs extended together to her left",
        "image": "https://raw.githubusercontent.com/wquguru/shisei/main/images/line/w900/std_P009_front.webp",
        "photo": true
      },
      {
        "id": "P017",
        "name_cn": "站立・回眸",
        "name_en": "Standing, looking back over shoulder",
        "desc_en": "standing with her body turned mostly away from the camera, looking back over her shoulder toward the camera",
        "image": "https://raw.githubusercontent.com/wquguru/shisei/main/images/line/w900/std_P017_front.webp",
        "photo": true
      },
      {
        "id": "P019",
        "name_cn": "站立・双臂上伸",
        "name_en": "Standing, arms stretched overhead",
        "desc_en": "standing with both arms stretched straight up high overhead in a full-body stretch, legs straight",
        "image": "https://raw.githubusercontent.com/wquguru/shisei/main/images/line/w900/std_P019_front.webp",
        "photo": false
      },
      {
        "id": "P029",
        "name_cn": "站立・长发飘扬",
        "name_en": "Standing, hair flowing in the wind",
        "desc_en": "standing gracefully with her long hair flowing and billowing in the wind, arms relaxed",
        "image": "https://raw.githubusercontent.com/wquguru/shisei/main/images/line/w900/std_P029_front.webp",
        "photo": false
      }
    ]
  },
  "outfit_slots":   [
    {
      "id": "C001",
      "group": "Chinese historical",
      "name_en": "Yi-Shang Ochre",
      "name_cn": "赭色襦裙",
      "keep_en": "yellow-brown hip-length top with black borders, separate black ankle-length pleated skirt, rectangular bixi panel to the knees, wide sash",
      "image": "https://raw.githubusercontent.com/wquguru/shisei/main/images/costume/grey/w900/costume_C001_front.webp"
    },
    {
      "id": "C012",
      "group": "Chinese historical",
      "name_en": "Qixiong Ruqun",
      "name_cn": "齐胸襦裙",
      "keep_en": "pomegranate-red skirt tied high on the chest with a front chest knot, short ivory-white jacket mostly covered, pale celadon-green pibo over both sleeves, floor length, no waist band",
      "image": "https://raw.githubusercontent.com/wquguru/shisei/main/images/costume/grey/w900/costume_C012_front.webp"
    },
    {
      "id": "C052",
      "group": "Chinese historical",
      "name_en": "1930s Qipao",
      "name_cn": "三十年代旗袍",
      "keep_en": "dark teal fitted qipao, mandarin collar, diagonal right opening with black frog buttons, cap sleeves, calf length, side slits to the knee, black piping",
      "image": "https://raw.githubusercontent.com/wquguru/shisei/main/images/costume/grey/w900/costume_C052_front.webp"
    },
    {
      "id": "C056",
      "group": "Chinese historical",
      "name_en": "Zhongshan Suit",
      "name_cn": "中山装",
      "keep_en": "mid-grey jacket with turn-down closed collar, five front buttons, four flap pockets, matching trousers, black shoes",
      "image": "https://raw.githubusercontent.com/wquguru/shisei/main/images/costume/grey/w900/costume_C056_front.webp"
    },
    {
      "id": "C061",
      "group": "World ethnic",
      "name_en": "Furisode Kimono",
      "name_cn": "振袖和服",
      "keep_en": "vermilion kimono with white and gold chrysanthemum pattern, very long hanging sleeves, wide gold obi with back bow, floor length",
      "image": "https://raw.githubusercontent.com/wquguru/shisei/main/images/costume/grey/w900/costume_C061_front.webp"
    },
    {
      "id": "C094",
      "group": "World ethnic",
      "name_en": "Highland Kilt",
      "name_cn": "苏格兰短裙",
      "keep_en": "knee-length red-and-green tartan kilt with back pleats and flat front, sporran, black Argyll jacket, white shirt, cream kilt hose",
      "image": "https://raw.githubusercontent.com/wquguru/shisei/main/images/costume/grey/w900/costume_C094_front.webp"
    },
    {
      "id": "C116",
      "group": "Modern daily",
      "name_en": "Linen Shirt Dress",
      "name_cn": "亚麻衬衫裙",
      "keep_en": "sage green linen shirt dress, full button placket, rolled short sleeves, self tie belt at the natural waist, mid-calf length",
      "image": "https://raw.githubusercontent.com/wquguru/shisei/main/images/costume/grey/w900/costume_C116_front.webp"
    },
    {
      "id": "C128",
      "group": "Modern daily",
      "name_en": "Camel Overcoat",
      "name_cn": "驼色大衣",
      "keep_en": "knee-length single-breasted camel overcoat, black turtleneck, charcoal creased trousers",
      "image": "https://raw.githubusercontent.com/wquguru/shisei/main/images/costume/grey/w900/costume_C128_front.webp"
    },
    {
      "id": "C136",
      "group": "Modern daily",
      "name_en": "Modern Qipao Dress",
      "name_cn": "现代旗袍裙",
      "keep_en": "indigo relaxed qipao midi, mandarin collar, curved closure toward image-left with white knot buttons, cap sleeves, mid-calf",
      "image": "https://raw.githubusercontent.com/wquguru/shisei/main/images/costume/grey/w900/costume_C136_front.webp"
    },
    {
      "id": "C122",
      "group": "Modern daily",
      "name_en": "Hoodie & Cargos",
      "name_cn": "连帽衫工装裤",
      "keep_en": "oversized plain charcoal hoodie with hood lying flat at the back and kangaroo pocket, baggy olive ripstop cargo trousers with elastic ankle cuffs",
      "image": "https://raw.githubusercontent.com/wquguru/shisei/main/images/costume/grey/w900/costume_C122_front.webp"
    },
    {
      "id": "C195",
      "group": "Formal",
      "name_en": "Three-Piece Suit",
      "name_cn": "三件套西装",
      "keep_en": "charcoal grey two-button notched-lapel jacket, matching waistcoat, white shirt and burgundy tie, matching creased trousers, black oxfords",
      "image": "https://raw.githubusercontent.com/wquguru/shisei/main/images/costume/grey/w900/costume_C195_front.webp"
    },
    {
      "id": "C209",
      "group": "Formal",
      "name_en": "Evening Gown",
      "name_cn": "晚礼服",
      "keep_en": "dusty blue chiffon A-line gown, pleated bodice with wide shoulder straps, waist seam at the natural waist, gradual A-line skirt falling straight to the floor",
      "image": "https://raw.githubusercontent.com/wquguru/shisei/main/images/costume/grey/w900/costume_C209_front.webp"
    },
    {
      "id": "C235",
      "group": "Sports & outdoor",
      "name_en": "Tennis Dress",
      "name_cn": "网球裙",
      "keep_en": "sleeveless white polo-collar tennis dress with forest green piping, pleated mid-thigh skirt, white tennis shoes, ankle socks",
      "image": "https://raw.githubusercontent.com/wquguru/shisei/main/images/costume/grey/w900/costume_C235_front.webp"
    },
    {
      "id": "C230",
      "group": "Sports & outdoor",
      "name_en": "Basketball Kit",
      "name_cn": "篮球服",
      "keep_en": "plain sleeveless scarlet red mesh jersey with white trims and no number, long scarlet red shorts below the knee with white side stripe, white and red high-top shoes",
      "image": "https://raw.githubusercontent.com/wquguru/shisei/main/images/costume/grey/w900/costume_C230_front.webp"
    },
    {
      "id": "C255",
      "group": "Work & uniform",
      "name_en": "Doctor's Coat",
      "name_cn": "白大褂",
      "keep_en": "knee-length white coat worn open, notched lapels, four buttons, three patch pockets, no badge, pale blue shirt, navy blue trousers, black shoes",
      "image": "https://raw.githubusercontent.com/wquguru/shisei/main/images/costume/grey/w900/costume_C255_front.webp"
    },
    {
      "id": "C267",
      "group": "Work & uniform",
      "name_en": "Flight Attendant",
      "name_cn": "空乘制服",
      "keep_en": "fitted navy blue jacket with three plain buttons, white blouse, knee-length navy blue pencil skirt, red neck scarf knotted at the side, navy blue low heels, no badge",
      "image": "https://raw.githubusercontent.com/wquguru/shisei/main/images/costume/grey/w900/costume_C267_front.webp"
    },
    {
      "id": "C286",
      "group": "Western historical",
      "name_en": "Roman Toga",
      "name_cn": "罗马长袍",
      "keep_en": "natural off-white toga over the left shoulder only, right shoulder and off-white tunica uncovered, curved sinus fold at the hip, umbo pouch at the chest, ankle length, brown calcei",
      "image": "https://raw.githubusercontent.com/wquguru/shisei/main/images/costume/grey/w900/costume_C286_front.webp"
    },
    {
      "id": "C301",
      "group": "Western historical",
      "name_en": "Flapper Dress",
      "name_cn": "爵士风连衣裙",
      "keep_en": "black straight sleeveless shift with no waist shaping, dropped waistline on the hips, silver geometric beading all over, knee-length beaded fringe hem, T-bar shoes",
      "image": "https://raw.githubusercontent.com/wquguru/shisei/main/images/costume/grey/w900/costume_C301_front.webp"
    },
    {
      "id": "C315",
      "group": "Fantasy",
      "name_en": "Knight's Armour",
      "name_cn": "骑士铠甲",
      "keep_en": "bright polished steel plate harness with brass edging, dark red arming doublet edges at the joints, gorget, ridged breastplate, winged couters, vambraces ending at the wrist, lame skirt with two tassets, greaves and sabatons",
      "image": "https://raw.githubusercontent.com/wquguru/shisei/main/images/costume/grey/w900/costume_C315_front.webp"
    },
    {
      "id": "C323",
      "group": "Fantasy",
      "name_en": "Elven Gown",
      "name_cn": "精灵长裙",
      "keep_en": "sage green gown with high round neck, sleeves opening into pointed hanging cuffs from the elbow, moss green leaf-point overskirt panels, silver vine embroidery on the bodice, silver cord at the natural waist",
      "image": "https://raw.githubusercontent.com/wquguru/shisei/main/images/costume/grey/w900/costume_C323_front.webp"
    },
    {
      "id": "C355",
      "group": "Festive",
      "name_en": "Spring Festival",
      "name_cn": "春节红袄",
      "keep_en": "hip-length Chinese red quilted satin jacket, mandarin collar, five gold frog buttons down the centre front, tone-on-tone plum blossom jacquard, black straight midi skirt",
      "image": "https://raw.githubusercontent.com/wquguru/shisei/main/images/costume/grey/w900/costume_C355_front.webp"
    },
    {
      "id": "C361",
      "group": "Festive",
      "name_en": "Christmas Jumper",
      "name_cn": "圣诞毛衣",
      "keep_en": "loose red crew-neck jumper with a white snowflake-and-reindeer knit band across the chest and sleeves, ribbed cuffs and hem, dark brown corduroy trousers, brown ankle boots",
      "image": "https://raw.githubusercontent.com/wquguru/shisei/main/images/costume/grey/w900/costume_C361_front.webp"
    },
    {
      "id": "C377",
      "group": "Loungewear",
      "name_en": "Cotton Pyjamas",
      "name_cn": "棉质睡衣",
      "keep_en": "mid blue cotton pyjama shirt and trousers with fine white vertical stripe, notched collar, chest pocket, drawstring waist, full length",
      "image": "https://raw.githubusercontent.com/wquguru/shisei/main/images/costume/grey/w900/costume_C377_front.webp"
    },
    {
      "id": "C386",
      "group": "Loungewear",
      "name_en": "Terry Bathrobe",
      "name_cn": "毛巾浴袍",
      "keep_en": "calf-length white terry robe, wide shawl collar, turned-back cuffs, two hip pockets, matching belt knotted at the waist, front closed",
      "image": "https://raw.githubusercontent.com/wquguru/shisei/main/images/costume/grey/w900/costume_C386_front.webp"
    }
  ],
  "outfit_defaults": [
    {
      "id": "own-clothes",
      "name_en": "Keep the clothes from my photo",
      "name_cn": "穿照片里的衣服"
    },
    {
      "id": "style-decides",
      "name_en": "Let the style decide",
      "name_cn": "由风格决定"
    }
  ],
  "scenes": [
    {
      "id": "cafe",
      "group": "daily",
      "name_cn": "咖啡馆",
      "name_en": "Café",
      "fragment": "a cozy café interior with wooden tables, warm hanging lamps, a window with soft daylight, cups and small plants on the tables"
    },
    {
      "id": "street",
      "group": "daily",
      "name_cn": "街头",
      "name_en": "Street",
      "fragment": "a quiet city street with small shopfronts, a sidewalk and soft morning light, simple buildings behind"
    },
    {
      "id": "park",
      "group": "daily",
      "name_cn": "公园",
      "name_en": "Park",
      "fragment": "a sunny park with a green lawn, leafy trees, a winding path and a wooden bench, warm afternoon light"
    },
    {
      "id": "living-room",
      "group": "daily",
      "name_cn": "家中客厅",
      "name_en": "Living room",
      "fragment": "a warm living room with a sofa, a rug, a bookshelf and a window with soft daylight"
    },
    {
      "id": "office",
      "group": "city",
      "name_cn": "办公室",
      "name_en": "Office",
      "fragment": "a bright modern office with desks, green plants and large windows, soft daylight"
    },
    {
      "id": "rooftop",
      "group": "city",
      "name_cn": "屋顶天台",
      "name_en": "Rooftop",
      "fragment": "a city rooftop terrace at golden hour, skyline behind, warm sunset light and a gentle breeze"
    },
    {
      "id": "library",
      "group": "city",
      "name_cn": "图书馆",
      "name_en": "Library",
      "fragment": "a quiet library with tall wooden bookshelves, warm reading lamps and soft window light"
    },
    {
      "id": "night-market",
      "group": "city",
      "name_cn": "夜市",
      "name_en": "Night market",
      "fragment": "a lively night market street with glowing lanterns, food stalls and warm evening lights"
    },
    {
      "id": "beach",
      "group": "travel",
      "name_cn": "海边",
      "name_en": "Beach",
      "fragment": "a sunny beach with soft sand, gentle waves and a pale blue sky, bright seaside light"
    },
    {
      "id": "mountain-cabin",
      "group": "travel",
      "name_cn": "山间小屋",
      "name_en": "Mountain cabin",
      "fragment": "a mountain clearing with pine trees and a small wooden cabin, soft mountain light and calm air"
    },
    {
      "id": "snowy-street",
      "group": "travel",
      "name_cn": "雪夜街道",
      "name_en": "Snowy street",
      "fragment": "a snowy street at night with falling snowflakes, warm glowing windows and street lamps"
    },
    {
      "id": "train-carriage",
      "group": "travel",
      "name_cn": "火车车厢",
      "name_en": "Train carriage",
      "fragment": "a train carriage interior with large windows, green fields passing by outside, soft daylight"
    }
  ],
  "expressions":   [
    {
      "id": "happy",
      "name_cn": "开心",
      "name_en": "Happy",
      "fragment": "the person smiles happily, eyes curved into a smile and mouth smiling warmly"
    },
    {
      "id": "laughing",
      "name_cn": "大笑",
      "name_en": "Laughing",
      "fragment": "the person laughs joyfully, mouth open wide and eyes squeezed shut with delight"
    },
    {
      "id": "sad",
      "name_cn": "难过",
      "name_en": "Sad",
      "fragment": "the person looks sad, brows slightly raised, mouth turned down and eyes downcast"
    },
    {
      "id": "angry",
      "name_cn": "生气",
      "name_en": "Angry",
      "fragment": "the person looks angry, brows furrowed, eyes narrowed and mouth pressed into a firm line"
    },
    {
      "id": "surprised",
      "name_cn": "惊讶",
      "name_en": "Surprised",
      "fragment": "the person looks surprised, eyes wide open and mouth slightly open"
    },
    {
      "id": "shy",
      "name_cn": "害羞",
      "name_en": "Shy",
      "fragment": "the person looks shy, cheeks blushing pink, eyes glancing away with a small smile"
    },
    {
      "id": "thinking",
      "name_cn": "思考",
      "name_en": "Thinking",
      "fragment": "the person looks thoughtful, gaze drifting slightly upward, lost in thought"
    },
    {
      "id": "wink",
      "name_cn": "眨眼",
      "name_en": "Wink",
      "fragment": "the person winks playfully, one eye closed and mouth curved into a cheeky smile"
    },
    {
      "id": "determined",
      "name_cn": "坚定",
      "name_en": "Determined",
      "fragment": "the person looks determined, brows set, gaze steady and confident"
    }
  ],
  "ratios":   [
    {
      "id": "3:4",
      "name_cn": "竖版 3:4",
      "name_en": "Portrait 3:4",
      "use": "默认 · 人像"
    },
    {
      "id": "1:1",
      "name_cn": "方形 1:1",
      "name_en": "Square 1:1",
      "use": "头像"
    },
    {
      "id": "9:16",
      "name_cn": "竖屏 9:16",
      "name_en": "Tall 9:16",
      "use": "手机壁纸 / 故事"
    },
    {
      "id": "16:9",
      "name_cn": "横屏 16:9",
      "name_en": "Wide 16:9",
      "use": "横幅 / 封面"
    }
  ]
};
const json = (data, status = 200, extraHeaders = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", ...extraHeaders },
  });

// 安全响应头（P2-4，API 侧）：所有 JSON 响应 + /api/files/ 都带。
// 站点侧（Pages）见 apps/web/_headers。
const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "SAMEORIGIN",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
};

function corsHeaders(request) {
  const origin = request.headers.get("Origin");
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    return {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Credentials": "true",
      "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "content-type",
      Vary: "Origin",
    };
  }
  // No whitelisted Origin (e.g. an <img> load, which sends none): still
  // send Vary: Origin, or the browser caches the CORS-less copy as the
  // one variant for every request and a later fetch() reuses it and
  // fails the CORS check (download bug, 2026-11-12).
  return { Vary: "Origin" };
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function randomToken(bytes = 32) {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return btoa(String.fromCharCode(...buf)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// ---- 密码登录（track A）：PBKDF2-SHA256，10 万次迭代，16 字节随机盐 ----
// 存储格式：pbkdf2$100000$<salt-b64url>$<hash-b64url>，只存盐 + 哈希，不存明文。
const PBKDF2_ITERATIONS = 100000;
const PBKDF2_SALT_BYTES = 16;
const PASSWORD_MIN_LEN = 10; // P1-5（2026-11-12）：8 → 10 位
const PASSWORD_MAX_LEN = 128;

// ---- Turnstile 人机验证（2026-11-12，P0-1 / P0-3 / P1-5）----
// 站点要在 Cloudflare Dashboard → Turnstile → Add site 建（域 drawvox.com /
// www.drawvox.com，Managed 模式）：部署 token 没有 Turnstile 权限，API 建不了。
// TURNSTILE_SECRET_KEY 是 Worker Secret（dashboard 里设）；TURNSTILE_SITE_KEY
// 是公开的站点 key，拿到后填在这里，前端经 GET /api/config 下发。
// 两个 key 都未配时验证自动跳过——注册/发码/登录流程绝不因此中断。
const TURNSTILE_SITE_KEY = "0x4AAAAAAF-B_TMZakDsZO_B"; // Perez 2026-11-12 发来的站点 key（公开）
const TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

// ---- 弱密码黑名单（P1-5）：SecLists 10k 最常见密码（2026-11-12 抓取），
// 精确匹配 + 小写匹配。注册/改密码/重置密码共用 validPassword。
// 源：danielmiessler/SecLists Passwords/Common-Credentials/10k-most-common.txt
const WEAK_PASSWORDS = new Set(["password", "123456", "12345678", "1234", "qwerty", "12345", "dragon", "pussy", "baseball", "football", "letmein", "monkey", "696969", "abc123", "mustang", "michael", "shadow", "master", "jennifer", "111111", "2000", "jordan", "superman", "harley", "1234567", "fuckme", "hunter", "fuckyou", "trustno1", "ranger", "buster", "thomas", "tigger", "robert", "soccer", "fuck", "batman", "test", "pass", "killer", "hockey", "george", "charlie", "andrew", "michelle", "love", "sunshine", "jessica", "asshole", "6969", "pepper", "daniel", "access", "123456789", "654321", "joshua", "maggie", "starwars", "silver", "william", "dallas", "yankees", "123123", "ashley", "666666", "hello", "amanda", "orange", "biteme", "freedom", "computer", "sexy", "thunder", "nicole", "ginger", "heather", "hammer", "summer", "corvette", "taylor", "fucker", "austin", "1111", "merlin", "matthew", "121212", "golfer", "cheese", "princess", "martin", "chelsea", "patrick", "richard", "diamond", "yellow", "bigdog", "secret", "asdfgh", "sparky", "cowboy", "camaro", "anthony", "matrix", "falcon", "iloveyou", "bailey", "guitar", "jackson", "purple", "scooter", "phoenix", "aaaaaa", "morgan", "tigers", "porsche", "mickey", "maverick", "cookie", "nascar", "peanut", "justin", "131313", "money", "horny", "samantha", "panties", "steelers", "joseph", "snoopy", "boomer", "whatever", "iceman", "smokey", "gateway", "dakota", "cowboys", "eagles", "chicken", "dick", "black", "zxcvbn", "please", "andrea", "ferrari", "knight", "hardcore", "melissa", "compaq", "coffee", "booboo", "bitch", "johnny", "bulldog", "xxxxxx", "welcome", "james", "player", "ncc1701", "wizard", "scooby", "charles", "junior", "internet", "bigdick", "mike", "brandy", "tennis", "blowjob", "banana", "monster", "spider", "lakers", "miller", "rabbit", "enter", "mercedes", "brandon", "steven", "fender", "john", "yamaha", "diablo", "chris", "boston", "tiger", "marine", "chicago", "rangers", "gandalf", "winter", "bigtits", "barney", "edward", "raiders", "porn", "badboy", "blowme", "spanky", "bigdaddy", "johnson", "chester", "london", "midnight", "blue", "fishing", "000000", "hannah", "slayer", "11111111", "rachel", "sexsex", "redsox", "thx1138", "asdf", "marlboro", "panther", "zxcvbnm", "arsenal", "oliver", "qazwsx", "mother", "victoria", "7777777", "jasper", "angel", "david", "winner", "crystal", "golden", "butthead", "viking", "jack", "iwantu", "shannon", "murphy", "angels", "prince", "cameron", "girls", "madison", "wilson", "carlos", "hooters", "willie", "startrek", "captain", "maddog", "jasmine", "butter", "booger", "angela", "golf", "lauren", "rocket", "tiffany", "theman", "dennis", "liverpoo", "flower", "forever", "green", "jackie", "muffin", "turtle", "sophie", "danielle", "redskins", "toyota", "jason", "sierra", "winston", "debbie", "giants", "packers", "newyork", "jeremy", "casper", "bubba", "112233", "sandra", "lovers", "mountain", "united", "cooper", "driver", "tucker", "helpme", "fucking", "pookie", "lucky", "maxwell", "8675309", "bear", "suckit", "gators", "5150", "222222", "shithead", "fuckoff", "jaguar", "monica", "fred", "happy", "hotdog", "tits", "gemini", "lover", "xxxxxxxx", "777777", "canada", "nathan", "victor", "florida", "88888888", "nicholas", "rosebud", "metallic", "doctor", "trouble", "success", "stupid", "tomcat", "warrior", "peaches", "apples", "fish", "qwertyui", "magic", "buddy", "dolphins", "rainbow", "gunner", "987654", "freddy", "alexis", "braves", "cock", "2112", "1212", "cocacola", "xavier", "dolphin", "testing", "bond007", "member", "calvin", "voodoo", "7777", "samson", "alex", "apollo", "fire", "tester", "walter", "beavis", "voyager", "peter", "porno", "bonnie", "rush2112", "beer", "apple", "scorpio", "jonathan", "skippy", "sydney", "scott", "red123", "power", "gordon", "travis", "beaver", "star", "jackass", "flyers", "boobs", "232323", "zzzzzz", "steve", "rebecca", "scorpion", "doggie", "legend", "ou812", "yankee", "blazer", "bill", "runner", "birdie", "bitches", "555555", "parker", "topgun", "asdfasdf", "heaven", "viper", "animal", "2222", "bigboy", "4444", "arthur", "baby", "private", "godzilla", "donald", "williams", "lifehack", "phantom", "dave", "rock", "august", "sammy", "cool", "brian", "platinum", "jake", "bronco", "paul", "mark", "frank", "heka6w2", "copper", "billy", "cumshot", "garfield", "willow", "cunt", "little", "carter", "slut", "albert", "69696969", "kitten", "super", "jordan23", "eagle1", "shelby", "america", "11111", "jessie", "house", "free", "123321", "chevy", "bullshit", "white", "broncos", "horney", "surfer", "nissan", "999999", "saturn", "airborne", "elephant", "marvin", "shit", "action", "adidas", "qwert", "kevin", "1313", "explorer", "walker", "police", "christin", "december", "benjamin", "wolf", "sweet", "therock", "king", "online", "dickhead", "brooklyn", "teresa", "cricket", "sharon", "dexter", "racing", "penis", "gregory", "0000", "teens", "redwings", "dreams", "michigan", "hentai", "magnum", "87654321", "nothing", "donkey", "trinity", "digital", "333333", "stella", "cartman", "guinness", "123abc", "speedy", "buffalo", "kitty", "pimpin", "eagle", "einstein", "kelly", "nelson", "nirvana", "vampire", "xxxx", "playboy", "louise", "pumpkin", "snowball", "test123", "girl", "sucker", "mexico", "beatles", "fantasy", "ford", "gibson", "celtic", "marcus", "cherry", "cassie", "888888", "natasha", "sniper", "chance", "genesis", "hotrod", "reddog", "alexande", "college", "jester", "passw0rd", "bigcock", "smith", "lasvegas", "carmen", "slipknot", "3333", "death", "kimberly", "1q2w3e", "eclipse", "1q2w3e4r", "stanley", "samuel", "drummer", "homer", "montana", "music", "aaaa", "spencer", "jimmy", "carolina", "colorado", "creative", "hello1", "rocky", "goober", "friday", "bollocks", "scotty", "abcdef", "bubbles", "hawaii", "fluffy", "mine", "stephen", "horses", "thumper", "5555", "pussies", "darkness", "asdfghjk", "pamela", "boobies", "buddha", "vanessa", "sandman", "naughty", "douglas", "honda", "matt", "azerty", "6666", "shorty", "money1", "beach", "loveme", "4321", "simple", "poohbear", "444444", "badass", "destiny", "sarah", "denise", "vikings", "lizard", "melanie", "assman", "sabrina", "nintendo", "water", "good", "howard", "time", "123qwe", "november", "xxxxx", "october", "leather", "bastard", "young", "101010", "extreme", "hard", "password1", "vincent", "pussy1", "lacrosse", "hotmail", "spooky", "amateur", "alaska", "badger", "paradise", "maryjane", "poop", "crazy", "mozart", "video", "russell", "vagina", "spitfire", "anderson", "norman", "eric", "cherokee", "cougar", "barbara", "long", "420420", "family", "horse", "enigma", "allison", "raider", "brazil", "blonde", "jones", "55555", "dude", "drowssap", "jeff", "school", "marshall", "lovely", "1qaz2wsx", "jeffrey", "caroline", "franklin", "booty", "molly", "snickers", "leslie", "nipples", "courtney", "diesel", "rocks", "eminem", "westside", "suzuki", "daddy", "passion", "hummer", "ladies", "zachary", "frankie", "elvis", "reggie", "alpha", "suckme", "simpson", "patricia", "147147", "pirate", "tommy", "semperfi", "jupiter", "redrum", "freeuser", "wanker", "stinky", "ducati", "paris", "natalie", "babygirl", "bishop", "windows", "spirit", "pantera", "monday", "patches", "brutus", "houston", "smooth", "penguin", "marley", "forest", "cream", "212121", "flash", "maximus", "nipple", "bobby", "bradley", "vision", "pokemon", "champion", "fireman", "indian", "softball", "picard", "system", "clinton", "cobra", "enjoy", "lucky1", "claire", "claudia", "boogie", "timothy", "marines", "security", "dirty", "admin", "wildcats", "pimp", "dancer", "hardon", "veronica", "fucked", "abcd1234", "abcdefg", "ironman", "wolverin", "remember", "great", "freepass", "bigred", "squirt", "justice", "francis", "hobbes", "kermit", "pearljam", "mercury", "domino", "9999", "denver", "brooke", "rascal", "hitman", "mistress", "simon", "tony", "bbbbbb", "friend", "peekaboo", "naked", "budlight", "electric", "sluts", "stargate", "saints", "bondage", "brittany", "bigman", "zombie", "swimming", "duke", "qwerty1", "babes", "scotland", "disney", "rooster", "brenda", "mookie", "swordfis", "candy", "duncan", "olivia", "hunting", "blink182", "alicia", "8888", "samsung", "bubba1", "whore", "virginia", "general", "passport", "aaaaaaaa", "erotic", "liberty", "arizona", "jesus", "abcd", "newport", "skipper", "rolltide", "balls", "happy1", "galore", "christ", "weasel", "242424", "wombat", "digger", "classic", "bulldogs", "poopoo", "accord", "popcorn", "turkey", "jenny", "amber", "bunny", "mouse", "007007", "titanic", "liverpool", "dreamer", "everton", "friends", "chevelle", "carrie", "gabriel", "psycho", "nemesis", "burton", "pontiac", "connor", "eatme", "lickme", "roland", "cumming", "mitchell", "ireland", "lincoln", "arnold", "spiderma", "patriots", "goblue", "devils", "eugene", "empire", "asdfg", "cardinal", "brown", "shaggy", "froggy", "qwer", "kawasaki", "kodiak", "people", "phpbb", "light", "54321", "kramer", "chopper", "hooker", "honey", "whynot", "lesbian", "lisa", "baxter", "adam", "snake", "teen", "ncc1701d", "qqqqqq", "airplane", "britney", "avalon", "sandy", "sugar", "sublime", "stewart", "wildcat", "raven", "scarface", "elizabet", "123654", "trucks", "wolfpack", "pervert", "lawrence", "raymond", "redhead", "american", "alyssa", "bambam", "movie", "woody", "shaved", "snowman", "tiger1", "chicks", "raptor", "1969", "stingray", "shooter", "france", "stars", "madmax", "kristen", "sports", "jerry", "789456", "garcia", "simpsons", "lights", "ryan", "looking", "chronic", "alison", "hahaha", "packard", "hendrix", "perfect", "service", "spring", "srinivas", "spike", "katie", "252525", "oscar", "brother", "bigmac", "suck", "single", "cannon", "georgia", "popeye", "tattoo", "texas", "party", "bullet", "taurus", "sailor", "wolves", "panthers", "japan", "strike", "flowers", "pussycat", "chris1", "loverboy", "berlin", "sticky", "marina", "tarheels", "fisher", "russia", "connie", "wolfgang", "testtest", "mature", "bass", "catch22", "juice", "michael1", "nigger", "159753", "women", "alpha1", "trooper", "hawkeye", "head", "freaky", "dodgers", "pakistan", "machine", "pyramid", "vegeta", "katana", "moose", "tinker", "coyote", "infinity", "inside", "pepsi", "letmein1", "bang", "control", "hercules", "morris", "james1", "tickle", "outlaw", "browns", "billybob", "pickle", "test1", "michele", "antonio", "sucks", "pavilion", "changeme", "caesar", "prelude", "tanner", "adrian", "darkside", "bowling", "wutang", "sunset", "robbie", "alabama", "danger", "zeppelin", "juan", "rusty", "pppppp", "nick", "2001", "ping", "darkstar", "madonna", "qwe123", "bigone", "casino", "cheryl", "charlie1", "mmmmmm", "integra", "wrangler", "apache", "tweety", "qwerty12", "bobafett", "simone", "none", "business", "sterling", "trevor", "transam", "dustin", "harvey", "england", "2323", "seattle", "ssssss", "rose", "harry", "openup", "pandora", "pussys", "trucker", "wallace", "indigo", "storm", "malibu", "weed", "review", "babydoll", "doggy", "dilbert", "pegasus", "joker", "catfish", "flipper", "valerie", "herman", "fuckit", "detroit", "kenneth", "cheyenne", "bruins", "stacey", "smoke", "joey", "seven", "marino", "fetish", "xfiles", "wonder", "stinger", "pizza", "babe", "pretty", "stealth", "manutd", "gracie", "gundam", "cessna", "longhorn", "presario", "mnbvcxz", "wicked", "mustang1", "victory", "21122112", "shelly", "awesome", "athena", "q1w2e3r4", "help", "holiday", "knicks", "street", "redneck", "12341234", "casey", "gizmo", "scully", "dragon1", "devildog", "triumph", "eddie", "bluebird", "shotgun", "peewee", "ronnie", "angel1", "daisy", "special", "metallica", "madman", "country", "impala", "lennon", "roscoe", "omega", "access14", "enterpri", "miranda", "search", "smitty", "blizzard", "unicorn", "tight", "rick", "ronald", "asdf1234", "harrison", "trigger", "truck", "danny", "home", "winnie", "beauty", "thailand", "1234567890", "cadillac", "castle", "tyler", "bobcat", "buddy1", "sunny", "stones", "asian", "freddie", "chuck", "butt", "loveyou", "norton", "hellfire", "hotsex", "indiana", "short", "panzer", "lonewolf", "trumpet", "colors", "blaster", "12121212", "fireball", "logan", "precious", "aaron", "elaine", "jungle", "atlanta", "gold", "corona", "curtis", "nikki", "polaris", "timber", "theone", "baller", "chipper", "orlando", "island", "skyline", "dragons", "dogs", "benson", "licker", "goldie", "engineer", "kong", "pencil", "basketba", "open", "hornet", "world", "linda", "barbie", "chan", "farmer", "valentin", "wetpussy", "indians", "larry", "redman", "foobar", "travel", "morpheus", "bernie", "target", "141414", "hotstuff", "photos", "laura", "savage", "holly", "rocky1", "fuck_inside", "dollar", "turbo", "design", "newton", "hottie", "moon", "202020", "blondes", "4128", "lestat", "avatar", "future", "goforit", "random", "abgrtyu", "jjjjjj", "cancer", "q1w2e3", "smiley", "goldberg", "express", "virgin", "zipper", "wrinkle1", "stone", "andy", "babylon", "dong", "powers", "consumer", "dudley", "monkey1", "serenity", "samurai", "99999999", "bigboobs", "skeeter", "lindsay", "joejoe", "master1", "aaaaa", "chocolat", "christia", "birthday", "stephani", "tang", "1234qwer", "alfred", "ball", "98765432", "maria", "sexual", "maxima", "77777777", "sampson", "buckeye", "highland", "kristin", "seminole", "reaper", "bassman", "nugget", "lucifer", "airforce", "nasty", "watson", "warlock", "2121", "philip", "always", "dodge", "chrissy", "burger", "bird", "snatch", "missy", "pink", "gang", "maddie", "holmes", "huskers", "piglet", "photo", "joanne", "hamilton", "dodger", "paladin", "christy", "chubby", "buckeyes", "hamlet", "abcdefgh", "bigfoot", "sunday", "manson", "goldfish", "garden", "deftones", "icecream", "blondie", "spartan", "julie", "harold", "charger", "brandi", "stormy", "sherry", "pleasure", "juventus", "rodney", "galaxy", "holland", "escort", "zxcvb", "planet", "jerome", "wesley", "blues", "song", "peace", "david1", "ncc1701e", "1966", "51505150", "cavalier", "gambit", "karen", "sidney", "ripper", "oicu812", "jamie", "sister", "marie", "martha", "nylons", "aardvark", "nadine", "minnie", "whiskey", "bing", "plastic", "anal", "babylon5", "chang", "savannah", "loser", "racecar", "insane", "yankees1", "mememe", "hansolo", "chiefs", "fredfred", "freak", "frog", "salmon", "concrete", "yvonne", "zxcv", "shamrock", "atlantis", "warren", "wordpass", "julian", "mariah", "rommel", "1010", "harris", "predator", "sylvia", "massive", "cats", "sammy1", "mister", "stud", "marathon", "rubber", "ding", "trunks", "desire", "montreal", "justme", "faster", "kathleen", "irish", "1999", "bertha", "jessica1", "alpine", "sammie", "diamonds", "tristan", "00000", "swinger", "shan", "stallion", "pitbull", "letmein2", "roberto", "ready", "april", "palmer", "ming", "shadow1", "audrey", "chong", "clitoris", "wang", "shirley", "fuckers", "jackoff", "bluesky", "sundance", "renegade", "hollywoo", "151515", "bernard", "wolfman", "soldier", "picture", "pierre", "ling", "goddess", "manager", "nikita", "sweety", "titans", "hang", "fang", "ficken", "niners", "bottom", "bubble", "hello123", "ibanez", "webster", "sweetpea", "stocking", "323232", "tornado", "lindsey", "content", "bruce", "buck", "aragorn", "griffin", "chen", "campbell", "trojan", "christop", "newman", "wayne", "tina", "rockstar", "father", "geronimo", "pascal", "crimson", "brooks", "hector", "penny", "anna", "google", "camera", "chandler", "fatcat", "lovelove", "cody", "cunts", "waters", "stimpy", "finger", "cindy", "wheels", "viper1", "latin", "robin", "greenday", "987654321", "creampie", "brendan", "hiphop", "willy", "snapper", "funtime", "duck", "trombone", "adult", "cotton", "cookies", "kaiser", "mulder", "westham", "latino", "jeep", "ravens", "aurora", "drizzt", "madness", "energy", "kinky", "314159", "sophia", "stefan", "slick", "rocker", "55555555", "freeman", "french", "mongoose", "speed", "dddddd", "hong", "henry", "hungry", "yang", "catdog", "cheng", "ghost", "gogogo", "randy", "tottenha", "curious", "butterfl", "mission", "january", "singer", "sherman", "shark", "techno", "lancer", "lalala", "autumn", "chichi", "orion", "trixie", "clifford", "delta", "bobbob", "bomber", "holden", "kang", "kiss", "1968", "spunky", "liquid", "mary", "beagle", "granny", "network", "bond", "kkkkkk", "millie", "1973", "biggie", "beetle", "teacher", "susan", "toronto", "anakin", "genius", "dream", "cocks", "dang", "bush", "karate", "snakes", "bangkok", "callie", "fuckyou2", "pacific", "daytona", "kelsey", "infantry", "skywalke", "foster", "felix", "sailing", "raistlin", "vanhalen", "huang", "herbert", "jacob", "blackie", "tarzan", "strider", "sherlock", "lang", "gong", "sang", "dietcoke", "ultimate", "tree", "shai", "sprite", "ting", "artist", "chai", "chao", "devil", "python", "ninja", "misty", "ytrewq", "sweetie", "superfly", "456789", "tian", "jing", "jesus1", "freedom1", "dian", "drpepper", "potter", "chou", "darren", "hobbit", "violet", "yong", "shen", "phillip", "maurice", "gloria", "nolimit", "mylove", "biscuit", "yahoo", "shasta", "sex4me", "smoker", "smile", "pebbles", "pics", "philly", "tong", "tintin", "lesbians", "marlin", "cactus", "frank1", "tttttt", "chun", "danni", "emerald", "showme", "pirates", "lian", "dogg", "colleen", "xiao", "xian", "tazman", "tanker", "patton", "toshiba", "richie", "alberto", "gotcha", "graham", "dillon", "rang", "emily", "keng", "jazz", "bigguy", "yuan", "woman", "tomtom", "marion", "greg", "chaos", "fossil", "flight", "racerx", "tuan", "creamy", "boss", "bobo", "musicman", "warcraft", "window", "blade", "shuang", "sheila", "shun", "lick", "jian", "microsoft", "rong", "allen", "feng", "getsome", "sally", "quality", "kennedy", "morrison", "1977", "beng", "wwwwww", "yoyoyo", "zhang", "seng", "teddy", "joanna", "andreas", "harder", "luke", "qazxsw", "qian", "cong", "chuan", "deng", "nang", "boeing", "keeper", "western", "isabelle", "1963", "subaru", "sheng", "thuglife", "teng", "jiong", "miao", "martina", "mang", "maniac", "pussie", "tracey", "a1b2c3", "clayton", "zhou", "zhuang", "xing", "stonecol", "snow", "spyder", "liang", "jiang", "memphis", "regina", "ceng", "magic1", "logitech", "chuang", "dark", "million", "blow", "sesame", "shao", "poison", "titty", "terry", "kuan", "kuai", "kyle", "mian", "guan", "hamster", "guai", "ferret", "florence", "geng", "duan", "pang", "maiden", "quan", "velvet", "nong", "neng", "nookie", "buttons", "bian", "bingo", "biao", "zhong", "zeng", "xiong", "zhun", "ying", "zong", "xuan", "zang", "0.0.000", "suan", "shei", "shui", "sharks", "shang", "shua", "small", "peng", "pian", "piao", "liao", "meng", "miami", "reng", "guang", "cang", "change", "ruan", "diao", "luan", "lucas", "qing", "chui", "chuo", "cuan", "nuan", "ning", "heng", "huan", "kansas", "muscle", "monroe", "weng", "whitney", "1passwor", "bluemoon", "zhui", "zhua", "xiang", "zheng", "zhen", "zhei", "zhao", "zhan", "yomama", "zhai", "zhuo", "zuan", "tarheel", "shou", "shuo", "tiao", "lady", "leonard", "leng", "kuang", "jiao", "13579", "basket", "qiao", "qiong", "qiang", "chuai", "nian", "niao", "niang", "huai", "22222222", "bianca", "zhuan", "zhuai", "shuan", "shuai", "stardust", "jumper", "margaret", "archie", "66666666", "66668888", "charlott", "forget", "qwertz", "bones", "history", "milton", "waterloo", "2002", "stuff", "11223344", "office", "oldman", "preston", "trains", "murray", "vertigo", "246810", "black1", "swallow", "smiles", "standard", "alexandr", "parrot", "luther", "user", "nicolas", "1976", "surfing", "pioneer", "pete", "masters", "apple1", "asdasd", "auburn", "hannibal", "frontier", "panama", "lucy", "buffy", "brianna", "welcome1", "vette", "blue22", "shemale", "111222", "baggins", "groovy", "global", "turner", "181818", "1979", "blades", "spanking", "life", "byteme", "lobster", "collins", "dawg", "hilton", "japanese", "1970", "1964", "2424", "polo", "markus", "coco", "deedee", "mikey", "1972", "171717", "1701", "strip", "jersey", "green1", "capital", "sasha", "sadie", "putter", "vader", "seven7", "lester", "marcel", "banshee", "grendel", "gilbert", "dicks", "dead", "hidden", "iloveu", "1980", "sound", "ledzep", "michel", "147258", "female", "bugger", "buffett", "bryan", "hell", "kristina", "molson", "2020", "wookie", "sprint", "thanks", "jericho", "102030", "grace", "fuckin", "mandy", "ranger1", "trebor", "deepthroat", "bonehead", "molly1", "mirage", "models", "1984", "2468", "stuart", "showtime", "squirrel", "pentium", "mario", "anime", "gator", "powder", "twister", "connect", "neptune", "bruno", "butts", "engine", "eatshit", "mustangs", "woody1", "shogun", "septembe", "pooh", "jimbo", "roger", "annie", "bacon", "center", "russian", "sabine", "damien", "mollie", "voyeur", "2525", "363636", "leonardo", "camel", "chair", "germany", "giant", "qqqq", "nudist", "bone", "sleepy", "tequila", "megan", "fighter", "garrett", "dominic", "obiwan", "makaveli", "vacation", "walnut", "1974", "ladybug", "cantona", "ccbill", "satan", "rusty1", "passwor1", "columbia", "napoleon", "dusty", "kissme", "motorola", "william1", "1967", "zzzz", "skater", "smut", "play", "matthew1", "robinson", "valley", "coolio", "dagger", "boner", "bull", "horndog", "jason1", "blake", "penguins", "rescue", "griffey", "8j4ye3uz", "californ", "champs", "qwertyuiop", "portland", "queen", "colt45", "boat", "xxxxxxx", "xanadu", "tacoma", "mason", "carpet", "gggggg", "safety", "palace", "italia", "stevie", "picturs", "picasso", "thongs", "tempest", "ricardo", "roberts", "asd123", "hairy", "foxtrot", "gary", "nimrod", "hotboy", "343434", "1111111", "asdfghjkl", "goose", "overlord", "blood", "wood", "stranger", "454545", "shaolin", "sooners", "socrates", "spiderman", "peanuts", "maxine", "rogers", "13131313", "andrew1", "filthy", "donnie", "ohyeah", "africa", "national", "kenny", "keith", "monique", "intrepid", "jasmin", "pickles", "assass", "fright", "potato", "darwin", "hhhhhh", "kingdom", "weezer", "424242", "pepsi1", "throat", "romeo", "gerard", "looker", "puppy", "butch", "monika", "suzanne", "sweets", "temple", "laurie", "josh", "megadeth", "analsex", "nymets", "ddddddd", "bigballs", "support", "stick", "today", "down", "oakland", "oooooo", "qweasd", "chucky", "bridge", "carrot", "chargers", "discover", "dookie", "condor", "night", "butler", "hoover", "horny1", "isabella", "sunrise", "sinner", "jojo", "megapass", "martini", "assfuck", "grateful", "ffffff", "abigail", "esther", "mushroom", "janice", "jamaica", "wright", "sims", "space", "there", "timmy", "7654321", "77777", "cccccc", "gizmodo", "roxanne", "ralph", "tractor", "cristina", "dance", "mypass", "hongkong", "helena", "1975", "blue123", "pissing", "thomas1", "redred", "rich", "basketball", "attack", "cash", "satan666", "drunk", "dixie", "dublin", "bollox", "kingkong", "katrina", "miles", "1971", "22222", "272727", "sexx", "penelope", "thompson", "anything", "bbbb", "battle", "grizzly", "passat", "porter", "tracy", "defiant", "bowler", "knickers", "monitor", "wisdom", "wild", "slappy", "thor", "letsgo", "robert1", "feet", "rush", "brownie", "hudson", "098765", "playing", "playtime", "lightnin", "melvin", "atomic", "bart", "hawk", "goku", "glory", "llllll", "qwaszx", "cosmos", "bosco", "knights", "bentley", "beast", "slapshot", "lewis", "assword", "frosty", "gillian", "sara", "dumbass", "mallard", "dddd", "deanna", "elwood", "wally", "159357", "titleist", "angelo", "aussie", "guest", "golfing", "doobie", "loveit", "chloe", "elliott", "werewolf", "vipers", "janine", "1965", "blabla", "surf", "sucking", "tardis", "serena", "shelley", "thegame", "legion", "rebels", "fernando", "fast", "gerald", "sarah1", "double", "onelove", "loulou", "toto", "crash", "blackcat", "0007", "tacobell", "soccer1", "jedi", "manuel", "method", "river", "chase", "ludwig", "poopie", "derrick", "boob", "breast", "kittycat", "isabel", "belly", "pikachu", "thunder1", "thankyou", "jose", "celeste", "celtics", "frances", "frogger", "scoobydo", "sabbath", "coltrane", "budman", "willis", "jackal", "bigger", "zzzzz", "silvia", "sooner", "licking", "gopher", "geheim", "lonestar", "primus", "pooper", "newpass", "brasil", "heather1", "husker", "element", "moomoo", "beefcake", "zzzzzzzz", "tammy", "shitty", "smokin", "personal", "jjjj", "anthony1", "anubis", "backup", "gorilla", "fuckface", "painter", "lowrider", "punkrock", "traffic", "claude", "daniela", "dale", "delta1", "nancy", "boys", "easy", "kissing", "kelley", "wendy", "theresa", "amazon", "alan", "fatass", "dodgeram", "dingdong", "malcolm", "qqqqqqqq", "breasts", "boots", "honda1", "spidey", "poker", "temp", "johnjohn", "miguel", "147852", "archer", "asshole1", "dogdog", "tricky", "crusader", "weather", "syracuse", "spankme", "speaker", "meridian", "amadeus", "back", "harley1", "falcons", "dorothy", "turkey50", "kenwood", "keyboard", "ilovesex", "1978", "blackman", "shazam", "shalom", "lickit", "jimbob", "richmond", "roller", "carson", "check", "fatman", "funny", "garbage", "sandiego", "loving", "magnus", "cooldude", "clover", "mobile", "bell", "payton", "plumber", "texas1", "tool", "topper", "jenna", "mariners", "rebel", "harmony", "caliente", "celica", "fletcher", "german", "diana", "oxford", "osiris", "orgasm", "punkin", "porsche9", "tuesday", "close", "breeze", "bossman", "kangaroo", "billie", "latinas", "judith", "astros", "scruffy", "donna", "qwertyu", "davis", "hearts", "kathy", "jammer", "java", "springer", "rhonda", "ricky", "1122", "goodtime", "chelsea1", "freckles", "flyboy", "doodle", "city", "nebraska", "bootie", "kicker", "webmaster", "vulcan", "iverson", "191919", "blueeyes", "stoner", "321321", "farside", "rugby", "director", "pussy69", "power1", "bobbie", "hershey", "hermes", "monopoly", "west", "birdman", "blessed", "blackjac", "southern", "peterpan", "thumbs", "lawyer", "melinda", "fingers", "fuckyou1", "rrrrrr", "a1b2c3d4", "coke", "nicola", "bohica", "heart", "elvis1", "kids", "blacky", "stories", "sentinel", "snake1", "phoebe", "jesse", "richard1", "1234abcd", "guardian", "candyman", "fisting", "scarlet", "dildo", "pancho", "mandingo", "lucky7", "condom", "munchkin", "billyboy", "summer1", "student", "sword", "skiing", "sergio", "site", "sony", "thong", "rootbeer", "assassin", "cassidy", "frederic", "fffff", "fitness", "giovanni", "scarlett", "durango", "postal", "achilles", "dawn", "dylan", "kisses", "warriors", "imagine", "plymouth", "topdog", "asterix", "hallo", "cameltoe", "fuckfuck", "bridget", "eeeeee", "mouth", "weird", "will", "sithlord", "sommer", "toby", "theking", "juliet", "avenger", "backdoor", "goodbye", "chevrole", "faith", "lorraine", "trance", "cosworth", "brad", "houses", "homers", "eternity", "kingpin", "verbatim", "incubus", "1961", "blond", "zaphod", "shiloh", "spurs", "station", "jennie", "maynard", "mighty", "aliens", "hank", "charly", "running", "dogman", "omega1", "printer", "aggies", "chocolate", "deadhead", "hope", "javier", "bitch1", "stone55", "pineappl", "thekid", "lizzie", "rockets", "ashton", "camels", "formula", "forrest", "rosemary", "oracle", "rain", "pussey", "porkchop", "abcde", "clancy", "nellie", "mystic", "inferno", "blackdog", "steve1", "pauline", "alexander", "alice", "alfa", "grumpy", "flames", "scream", "lonely", "puffy", "proxy", "valhalla", "unreal", "cynthia", "herbie", "engage", "yyyyyy", "010101", "solomon", "pistol", "melody", "celeb", "flying", "gggg", "santiago", "scottie", "oakley", "portugal", "a12345", "newbie", "mmmm", "venus", "1qazxsw2", "beverly", "zorro", "work", "writer", "stripper", "sebastia", "spread", "phil", "tobias", "links", "members", "metal", "1221", "andre", "565656", "funfun", "trojans", "again", "cyber", "hurrican", "moneys", "1x2zkg8w", "zeus", "thing", "tomato", "lion", "atlantic", "celine", "usa123", "trans", "account", "aaaaaaa", "homerun", "hyperion", "kevin1", "blacks", "44444444", "skittles", "sean", "hastings", "fart", "gangbang", "fubar", "sailboat", "older", "oilers", "craig", "conrad", "church", "damian", "dean", "broken", "buster1", "hithere", "immortal", "sticks", "pilot", "peters", "lexmark", "jerkoff", "maryland", "anders", "cheers", "possum", "columbus", "cutter", "muppet", "beautiful", "stolen", "swordfish", "sport", "sonic", "peter1", "jethro", "rockon", "asdfghj", "pass123", "paper", "pornos", "ncc1701a", "bootys", "buttman", "bonjour", "escape", "1960", "becky", "bears", "362436", "spartans", "tinman", "threesom", "lemons", "maxmax", "1414", "bbbbb", "camelot", "chad", "chewie", "gogo", "fusion", "saint", "dilligaf", "nopass", "myself", "hustler", "hunter1", "whitey", "beast1", "yesyes", "spank", "smudge", "pinkfloy", "patriot", "lespaul", "annette", "hammers", "catalina", "finish", "formula1", "sausage", "scooter1", "orioles", "oscar1", "over", "colombia", "cramps", "natural", "eating", "exotic", "iguana", "bella", "suckers", "strong", "sheena", "start", "slave", "pearl", "topcat", "lancelot", "angelica", "magelan", "racer", "ramona", "crunch", "british", "button", "eileen", "steph", "456123", "skinny", "seeking", "rockhard", "chief", "filter", "first", "freaks", "sakura", "pacman", "poontang", "dalton", "newlife", "homer1", "klingon", "watcher", "walleye", "tasha", "tasty", "sinatra", "starship", "steel", "starbuck", "poncho", "amber1", "gonzo", "grover", "catherin", "carol", "candle", "firefly", "goblin", "scotch", "diver", "usmc", "huskies", "eleven", "kentucky", "kitkat", "israel", "beckham", "bicycle", "yourmom", "studio", "tara", "33333333", "shane", "splash", "jimmy1", "reality", "12344321", "caitlin", "focus", "sapphire", "mailman", "raiders1", "clark", "ddddd", "hopper", "excalibu", "more", "wilbur", "illini", "imperial", "phillips", "lansing", "maxx", "gothic", "golfball", "carlton", "camille", "facial", "front242", "macdaddy", "qwer1234", "vectra", "cowboys1", "crazy1", "dannyboy", "jane", "betty", "benny", "bennett", "leader", "martinez", "aquarius", "barkley", "hayden", "caught", "franky", "ffff", "floyd", "sassy", "pppp", "pppppppp", "prodigy", "clarence", "noodle", "eatpussy", "vortex", "wanking", "beatrice", "billy1", "siemens", "pedro", "phillies", "research", "groups", "carolyn", "chevy1", "cccc", "fritz", "gggggggg", "doughboy", "dracula", "nurses", "loco", "madrid", "lollipop", "trout", "utopia", "chrono", "cooler", "conner", "nevada", "wibble", "werner", "summit", "marco", "marilyn", "1225", "babies", "capone", "fugazi", "panda", "mama", "qazwsxed", "puppies", "triton", "9876", "command", "nnnnnn", "ernest", "momoney", "iforgot", "wolfie", "studly", "shawn", "renee", "alien", "hamburg", "81fukkc", "741852", "catman", "china", "forgot", "gagging", "scott1", "drew", "oregon", "qweqwe", "train", "crazybab", "daniel1", "cutlass", "brothers", "holes", "heidi", "mothers", "music1", "what", "walrus", "1957", "bigtime", "bike", "xtreme", "simba", "ssss", "rookie", "angie", "bathing", "fresh", "sanchez", "rotten", "maestro", "luis", "look", "turbo1", "99999", "butthole", "hhhh", "elijah", "monty", "bender", "yoda", "shania", "shock", "phish", "thecat", "rightnow", "reagan", "baddog", "asia", "greatone", "gateway1", "randall", "abstr", "napster", "brian1", "bogart", "high", "hitler", "emma", "kill", "weaver", "wildfire", "jackson1", "isaiah", "1981", "belinda", "beaner", "yoyo", "0.0.0.000", "super1", "select", "snuggles", "slutty", "some", "phoenix1", "technics", "toon", "raven1", "rayray", "123789", "1066", "albion", "greens", "fashion", "gesperrt", "santana", "paint", "powell", "credit", "darling", "mystery", "bowser", "bottle", "brucelee", "hehehe", "kelly1", "mojo", "1998", "bikini", "woofwoof", "yyyy", "strap", "sites", "spears", "theodore", "julius", "richards", "amelia", "central", "f**k", "nyjets", "punisher", "username", "vanilla", "twisted", "bryant", "brent", "bunghole", "here", "elizabeth", "erica", "kimber", "viagra", "veritas", "pony", "pool", "titts", "labtec", "lifetime", "jenny1", "masterbate", "mayhem", "redbull", "govols", "gremlin", "505050", "gmoney", "rupert", "rovers", "diamond1", "lorenzo", "trident", "abnormal", "davidson", "deskjet", "cuddles", "nice", "bristol", "karina", "milano", "vh5150", "jarhead", "1982", "bigbird", "bizkit", "sixers", "slider", "star69", "starfish", "penetration", "tommy1", "john316", "meghan", "michaela", "market", "grant", "caligula", "carl", "flicks", "films", "madden", "railroad", "cosmo", "cthulhu", "bradford", "br0d3r", "military", "bearbear", "swedish", "spawn", "patrick1", "polly", "these", "todd", "reds", "anarchy", "groove", "franco", "fuckher", "oooo", "tyrone", "vegas", "airbus", "cobra1", "christine", "clips", "delete", "duster", "kitty1", "mouse1", "monkeys", "jazzman", "1919", "262626", "swinging", "stroke", "stocks", "sting", "pippen", "labrador", "jordan1", "justdoit", "meatball", "females", "saturday", "park", "vector", "cooter", "defender", "desert", "demon", "nike", "bubbas", "bonkers", "english", "kahuna", "wildman", "4121", "sirius", "static", "piercing", "terror", "teenage", "leelee", "marissa", "microsof", "mechanic", "robotech", "rated", "hailey", "chaser", "sanders", "salsero", "nuts", "macross", "quantum", "rachael", "tsunami", "universe", "daddy1", "cruise", "nguyen", "newpass6", "nudes", "hellyeah", "vernon", "1959", "zaq12wsx", "striker", "sixty", "steele", "spice", "spectrum", "smegma", "thumb", "jjjjjjjj", "mellow", "astrid", "cancun", "cartoon", "sabres", "samiam", "pants", "oranges", "oklahoma", "lust", "coleman", "denali", "nude", "noodles", "buzz", "brest", "hooter", "mmmmmmmm", "warthog", "bloody", "blueblue", "zappa", "wolverine", "sniffing", "lance", "jean", "jjjjj", "harper", "calico", "freee", "rover", "door", "pooter", "closeup", "bonsai", "evelyn", "emily1", "kathryn", "keystone", "iiii", "1955", "yzerman", "theboss", "tolkien", "jill", "megaman", "rasta", "bbbbbbbb", "bean", "handsome", "hal9000", "goofy", "gringo", "gofish", "gizmo1", "samsam", "scuba", "onlyme", "tttttttt", "corrado", "clown", "clapton", "deborah", "boris", "bulls", "vivian", "jayhawk", "bethany", "wwww", "sharky", "seeker", "ssssssss", "somethin", "pillow", "thesims", "lighter", "lkjhgf", "melissa1", "marcius2", "barry", "guiness", "gymnast", "casey1", "goalie", "godsmack", "doug", "lolo", "rangers1", "poppy", "abby", "clemson", "clipper", "deeznuts", "nobody", "holly1", "elliot", "eeee", "kingston", "miriam", "belle", "yosemite", "sucked", "sex123", "sexy69", "pic\\'s", "tommyboy", "lamont", "meat", "masterbating", "marianne", "marc", "gretzky", "happyday", "frisco", "scratch", "orchid", "orange1", "manchest", "quincy", "unbelievable", "aberdeen", "dawson", "nathalie", "ne1469", "boxing", "hill", "korn", "intercourse", "161616", "1985", "ziggy", "supersta", "stoney", "senior", "amature", "barber", "babyboy", "bcfields", "goliath", "hack", "hardrock", "children", "frodo", "scout", "scrappy", "rosie", "qazqaz", "tracker", "active", "craving", "commando", "cohiba", "deep", "cyclone", "dana", "bubba69", "katie1", "mpegs", "vsegda", "jade", "irish1", "better", "sexy1", "sinclair", "smelly", "squerting", "lions", "jokers", "jeanette", "julia", "jojojo", "meathead", "ashley1", "groucho", "cheetah", "champ", "firefox", "gandalf1", "packer", "magnolia", "love69", "tyler1", "typhoon", "tundra", "bobby1", "kenworth", "village", "volley", "beth", "wolf359", "0420", "000007", "swimmer", "skydive", "smokes", "patty", "peugeot", "pompey", "legolas", "kristy", "redhot", "rodman", "redalert", "having", "grapes", "4runner", "carrera", "floppy", "dollars", "ou8122", "quattro", "adams", "cloud9", "davids", "nofear", "busty", "homemade", "mmmmm", "whisper", "vermont", "webmaste", "wives", "insertion", "jayjay", "philips", "phone", "topher", "tongue", "temptress", "midget", "ripken", "havefun", "gretchen", "canon", "celebrity", "five", "getting", "ghetto", "direct", "otto", "ragnarok", "trinidad", "usnavy", "conover", "cruiser", "dalshe", "nicole1", "buzzard", "hottest", "kingfish", "misfit", "moore", "milfnew", "warlord", "wassup", "bigsexy", "blackhaw", "zippy", "shearer", "tights", "thursday", "kungfu", "labia", "journey", "meatloaf", "marlene", "rider", "area51", "batman1", "bananas", "636363", "cancel", "ggggg", "paradox", "mack", "lynn", "queens", "adults", "aikido", "cigars", "nova", "hoosier", "eeyore", "moose1", "warez", "interacial", "streaming", "313131", "pertinant", "pool6123", "mayday", "rivers", "revenge", "animated", "banker", "baddest", "gordon24", "ccccc", "fortune", "fantasies", "touching", "aisan", "deadman", "homepage", "ejaculation", "whocares", "iscool", "jamesbon", "1956", "1pussy", "womam", "sweden", "skidoo", "spock", "sssss", "petra", "pepper1", "pinhead", "micron", "allsop", "amsterda", "army", "aside", "gunnar", "666999", "chip", "foot", "fowler", "february", "face", "fletch", "george1", "sapper", "science", "sasha1", "luckydog", "lover1", "magick", "popopo", "public", "ultima", "derek", "cypress", "booker", "businessbabe", "brandon1", "edwards", "experience", "vulva", "vvvv", "jabroni", "bigbear", "yummy", "010203", "searay", "secret1", "showing", "sinbad", "sexxxx", "soleil", "software", "piccolo", "thirteen", "leopard", "legacy", "jensen", "justine", "memorex", "marisa", "mathew", "redwing", "rasputin", "134679", "anfield", "greenbay", "gore", "catcat", "feather", "scanner", "pa55word", "contortionist", "danzig", "daisy1", "hores", "erik", "exodus", "vinnie", "iiiiii", "zero", "1001", "subway", "tank", "second", "snapple", "sneakers", "sonyfuck", "picks", "poodle", "test1234", "their", "llll", "junebug", "june", "marker", "mellon", "ronaldo", "roadkill", "amanda1", "asdfjkl", "beaches", "greene", "great1", "cheerleaers", "force", "doitnow", "ozzy", "madeline", "radio", "tyson", "christian", "daphne", "boxster", "brighton", "housewifes", "emmanuel", "emerson", "kkkk", "mnbvcx", "moocow", "vides", "wagner", "janet", "1717", "bigmoney", "blonds", "1000", "storys", "stereo", "4545", "420247", "seductive", "sexygirl", "lesbean", "live", "justin1", "124578", "animals", "balance", "hansen", "cabbage", "canadian", "gangbanged", "dodge1", "dimas", "lori", "loud", "malaka", "puss", "probes", "adriana", "coolman", "crawford", "dante", "nacked", "hotpussy", "erotica", "kool", "mirror", "wearing", "implants", "intruder", "bigass", "zenith", "woohoo", "womans", "tanya", "tango", "stacy", "pisces", "laguna", "krystal", "maxell", "andyod22", "barcelon", "chainsaw", "chickens", "flash1", "downtown", "orgasms", "magicman", "profit", "pusyy", "pothead", "coconut", "chuckie", "contact", "clevelan", "designer", "builder", "budweise", "hotshot", "horizon", "hole", "experienced", "mondeo", "wifes", "1962", "strange", "stumpy", "smiths", "sparks", "slacker", "piper", "pitchers", "passwords", "laptop", "jeremiah", "allmine", "alliance", "bbbbbbb", "asscock", "halflife", "grandma", "hayley", "88888", "cecilia", "chacha", "saratoga", "sandy1", "santos", "doogie", "number", "positive", "qwert40", "transexual", "crow", "close-up", "darrell", "bonita", "ib6ub9", "volvo", "jacob1", "iiiii", "beastie", "sunnyday", "stoned", "sonics", "starfire", "snapon", "pictuers", "pepe", "testing1", "tiberius", "lisalisa", "lesbain", "litle", "retard", "ripple", "austin1", "badgirl", "golfgolf", "flounder", "garage", "royals", "dragoon", "dickie", "passwor", "ocean", "majestic", "poppop", "trailers", "dammit", "nokia", "bobobo", "br549", "emmitt", "knock", "minime", "mikemike", "whitesox", "1954", "3232", "353535", "seamus", "solo", "sparkle", "sluttey", "pictere", "titten", "lback", "1024", "angelina", "goodluck", "charlton", "fingerig", "gallaries", "goat", "ruby", "passme", "oasis", "lockerroom", "logan1", "rainman", "twins", "treasure", "absolutely", "club", "custom", "cyclops", "nipper", "bucket", "homepage-", "hhhhh", "momsuck", "indain", "2345", "beerbeer", "bimmer", "susanne", "stunner", "stevens", "456456", "shell", "sheba", "tootsie", "tiny", "testerer", "reefer", "really", "1012", "harcore", "gollum", "545454", "chico", "caveman", "carole", "fordf150", "fishes", "gaymen", "saleen", "doodoo", "pa55w0rd", "looney", "presto", "qqqqq", "cigar", "bogey", "brewer", "helloo", "dutch", "kamikaze", "monte", "wasser", "vietnam", "visa", "japanees", "0123", "swords", "slapper", "peach", "jump", "marvel", "masterbaiting", "march", "redwood", "rolling", "1005", "ametuer", "chiks", "cathy", "callaway", "fucing", "sadie1", "panasoni", "mamas", "race", "rambo", "unknown", "absolut", "deacon", "dallas1", "housewife", "kristi", "keywest", "kirsten", "kipper", "morning", "wings", "idiot", "18436572", "1515", "beating", "zxczxc", "sullivan", "303030", "shaman", "sparrow", "terrapin", "jeffery", "masturbation", "mick", "redfish", "1492", "angus", "barrett", "goirish", "hardcock", "felicia", "forfun", "galary", "freeporn", "duchess", "olivier", "lotus", "pornographic", "ramses", "purdue", "traveler", "crave", "brando", "enter1", "killme", "moneyman", "welder", "windsor", "wifey", "indon", "yyyyy", "stretch", "taylor1", "4417", "shopping", "picher", "pickup", "thumbnils", "johnboy", "jets", "jess", "maureen", "anne", "ameteur", "amateurs", "apollo13", "hambone", "goldwing", "5050", "charley", "sally1", "doghouse", "padres", "pounding", "quest", "truelove", "underdog", "trader", "crack", "climber", "bolitas", "bravo", "hohoho", "model", "italian", "beanie", "beretta", "wrestlin", "stroker", "tabitha", "sherwood", "sexyman", "jewels", "johannes", "mets", "marcos", "rhino", "bdsm", "balloons", "goodman", "grils", "happy123", "flamingo", "games", "route66", "devo", "dino", "outkast", "paintbal", "magpie", "llllllll", "twilight", "critter", "christie", "cupcake", "nickel", "bullseye", "krista", "knickerless", "mimi", "murder", "videoes", "binladen", "xerxes", "slim", "slinky", "pinky", "peterson", "thanatos", "meister", "menace", "ripley", "retired", "albatros", "balloon", "bank", "goten", "5551212", "getsdown", "donuts", "divorce", "nwo4life", "lord", "lost", "underwear", "tttt", "comet", "deer", "damnit", "dddddddd", "deeznutz", "nasty1", "nonono", "nina", "enterprise", "eeeee", "misfit99", "milkman", "vvvvvv", "isaac", "1818", "blueboy", "beans", "bigbutt", "wyatt", "tech", "solution", "poetry", "toolman", "laurel", "juggalo", "jetski", "meredith", "barefoot", "50spanks", "gobears", "scandinavian", "original", "truman", "cubbies", "nitram", "briana", "ebony", "kings", "warner", "bilbo", "yumyum", "zzzzzzz", "stylus", "321654", "shannon1", "server", "secure", "silly", "squash", "starman", "steeler", "staples", "phrases", "techniques", "laser", "135790", "allan", "barker", "athens", "cbr600", "chemical", "fester", "gangsta", "fucku2", "freeze", "game", "salvador", "droopy", "objects", "passwd", "lllll", "loaded", "louis", "manchester", "losers", "vedder", "clit", "chunky", "darkman", "damage", "buckshot", "buddah", "boobed", "henti", "hillary", "webber", "winter1", "ingrid", "bigmike", "beta", "zidane", "talon", "slave1", "pissoff", "person", "thegreat", "living", "lexus", "matador", "readers", "riley", "roberta", "armani", "ashlee", "goldstar", "5656", "cards", "fmale", "ferris", "fuking", "gaston", "fucku", "ggggggg", "sauron", "diggler", "pacers", "looser", "pounded", "premier", "pulled", "town", "trisha", "triangle", "cornell", "collin", "cosmic", "deeper", "depeche", "norway", "bright", "helmet", "kristine", "kendall", "mustard", "misty1", "watch", "jagger", "bertie", "berger", "word", "3x7pxr", "silver1", "smoking", "snowboar", "sonny", "paula", "penetrating", "photoes", "lesbens", "lambert", "lindros", "lillian", "roadking", "rockford", "1357", "143143", "asasas", "goodboy", "898989", "chicago1", "card", "ferrari1", "galeries", "godfathe", "gawker", "gargoyle", "gangster", "rubble", "rrrr", "onetime", "pussyman", "pooppoop", "trapper", "twenty", "abraham", "cinder", "company", "newcastl", "boricua", "bunny1", "boxer", "hotred", "hockey1", "hooper", "edward1", "evan", "kris", "misery", "moscow", "milk", "mortgage", "bigtit", "show", "snoopdog", "three", "lionel", "leanne", "joshua1", "july", "1230", "assholes", "cedric", "fallen", "farley", "gene", "frisky", "sanity", "script", "divine", "dharma", "lucky13", "property", "tricia", "akira", "desiree", "broadway", "butterfly", "hunt", "hotbox", "hootie", "heat", "howdy", "earthlink", "karma", "kiteboy", "motley", "westwood", "1988", "bert", "blackbir", "biggles", "wrench", "working", "wrestle", "slippery", "pheonix", "penny1", "pianoman", "tomorrow", "thedude", "jenn", "jonjon", "jones1", "mattie", "memory", "micheal", "roadrunn", "arrow", "attitude", "azzer", "seahawks", "diehard", "dotcom", "lola", "tunafish", "chivas", "cinnamon", "clouds", "deluxe", "northern", "nuclear", "north", "boom", "boobie", "hurley", "krishna", "momomo", "modles", "volume", "23232323", "bluedog", "wwwwwww", "zerocool", "yousuck", "pluto", "limewire", "link", "joung", "marcia", "awnyce", "gonavy", "haha", "films+pic+galeries", "fabian", "francois", "girsl", "fuckthis", "girfriend", "rufus", "drive", "uncencored", "a123456", "airport", "clay", "chrisbln", "combat", "cygnus", "cupoi", "never", "netscape", "brett", "hhhhhhhh", "eagles1", "elite", "knockers", "kendra", "mommy", "1958", "tazmania", "shonuf", "piano", "pharmacy", "thedog", "lips", "jillian", "jenkins", "midway", "arsenal1", "anaconda", "australi", "gromit", "gotohell", "787878", "66666", "carmex2", "camber", "gator1", "ginger1", "fuzzy", "seadoo", "dorian", "lovesex", "rancid", "uuuuuu", "911911", "nature", "bulldog1", "helen", "health", "heater", "higgins", "kirk", "monalisa", "mmmmmmm", "whiteout", "virtual", "ventura", "jamie1", "japanes", "james007", "2727", "2469", "blam", "bitchass", "believe", "zephyr", "stiffy", "sweet1", "silent", "southpar", "spectre", "tigger1", "tekken", "lenny", "lakota", "lionking", "jjjjjjj", "medical", "megatron", "1369", "hawaiian", "gymnastic", "golfer1", "gunners", "7779311", "515151", "famous", "glass", "screen", "rudy", "royal", "sanfran", "drake", "optimus", "panther1", "love1", "mail", "maggie1", "pudding", "venice", "aaron1", "delphi", "niceass", "bounce", "busted", "house1", "killer1", "miracle", "momo", "musashi", "jammin", "2003", "234567", "wp2003wp", "submit", "silence", "sssssss", "state", "spikes", "sleeper", "passwort", "toledo", "kume", "media", "meme", "medusa", "mantis", "remote", "reading", "reebok", "1017", "artemis", "hampton", "harry1", "cafc91", "fettish", "friendly", "oceans", "oooooooo", "mango", "ppppp", "trainer", "troy", "uuuu", "909090", "cross", "death1", "news", "bullfrog", "hokies", "holyshit", "eeeeeee", "mitch", "jasmine1", "&amp", "&amp;", "sergeant", "spinner", "leon", "jockey", "records", "right", "babyblue", "hans", "gooner", "474747", "cheeks", "cars", "candice", "fight", "glow", "pass1234", "parola", "okokok", "pablo", "magical", "major", "ramsey", "poseidon", "989898", "confused", "circle", "crusher", "cubswin", "nnnn", "hollywood", "erin", "kotaku", "milo", "mittens", "whatsup", "vvvvv", "iomega", "insertions", "bengals", "bermuda", "biit", "yellow1", "012345", "spike1", "south", "sowhat", "pitures", "peacock", "pecker", "theend", "juliette", "jimmie", "romance", "augusta", "hayabusa", "hawkeyes", "castro", "florian", "geoffrey", "dolly", "lulu", "qaz123", "usarmy", "twinkle", "cloud", "chuckles", "cold", "hounddog", "hover", "hothot", "europa", "ernie", "kenshin", "kojak", "mikey1", "water1", "196969", "because", "wraith", "zebra", "wwwww", "33333", "simon1", "spider1", "snuffy", "philippe", "thunderb", "teddy1", "lesley", "marino13", "maria1", "redline", "renault", "aloha", "antoine", "handyman", "cerberus", "gamecock", "gobucks", "freesex", "duffman", "ooooo", "papa", "nuggets", "magician", "longbow", "preacher", "porno1", "county", "chrysler", "contains", "dalejr", "darius", "darlene", "dell", "navy", "buffy1", "hedgehog", "hoosiers", "honey1", "hott", "heyhey", "europe", "dutchess", "everest", "wareagle", "ihateyou", "sunflowe", "3434", "senators", "shag", "spoon", "sonoma", "stalker", "poochie", "terminal", "terefon", "laurence", "maradona", "maryann", "marty", "roman", "1007", "142536", "alibaba", "america1", "bartman", "astro", "goth", "century", "chicken1", "cheater", "four", "ghost1", "passpass", "oral", "r2d2c3po", "civic", "cicero", "myxworld", "kkkkk", "missouri", "wishbone", "infiniti", "jameson", "1a2b3c", "1qwerty", "wonderboy", "skip", "shojou", "stanford", "sparky1", "smeghead", "poiuy", "titanium", "torres", "lantern", "jelly", "jeanne", "meier", "1213", "bayern", "basset", "gsxr750", "cattle", "charlene", "fishing1", "fullmoon", "gilles", "dima", "obelix", "popo", "prissy", "ramrod", "unique", "absolute", "bummer", "hotone", "dynasty", "entry", "konyor", "missy1", "moses", "282828", "yeah", "xyz123", "stop", "426hemi", "404040", "seinfeld", "simmons", "pingpong", "lazarus", "matthews", "marine1", "manning", "recovery", "12345a", "beamer", "babyface", "greece", "gustav", "7007", "charity", "camilla", "ccccccc", "faggot", "foxy", "frozen", "gladiato", "duckie", "dogfood", "paranoid", "packers1", "longjohn", "radical", "tuna", "clarinet", "claudio", "circus", "danny1", "novell", "nights", "bonbon", "kashmir", "kiki", "mortimer", "modelsne", "moondog", "monaco", "vladimir", "insert", "1953", "zxc123", "supreme", "3131", "sexxx", "selena", "softail", "poipoi", "pong", "together", "mars", "martin1", "rogue", "alone", "avalanch", "audia4", "55bgates", "cccccccc", "chick", "came11", "figaro", "geneva", "dogboy", "dnsadm", "dipshit", "paradigm", "othello", "operator", "officer", "malone", "post", "rafael", "valencia", "tripod", "choice", "chopin", "coucou", "coach", "cocksuck", "common", "creature", "borussia", "book", "browning", "heritage", "hiziad", "homerj", "eight", "earth", "millions", "mullet", "whisky", "jacques", "store", "4242", "speedo", "starcraf", "skylar", "spaceman", "piggy", "pierce", "tiger2", "legos", "lala", "jezebel", "judy", "joker1", "mazda", "barton", "baker", "727272", "chester1", "fishman", "food", "rrrrrrrr", "sandwich", "dundee", "lumber", "magazine", "radar", "ppppppp", "tranny", "aaliyah", "admiral", "comics", "cleo", "delight", "buttfuck", "homeboy", "eternal", "kilroy", "kellie", "khan", "violin", "wingman", "walmart", "bigblue", "blaze", "beemer", "beowulf", "bigfish", "yyyyyyy", "woodie", "yeahbaby", "0123456", "tbone", "style", "syzygy", "starter", "lemon", "linda1", "merlot", "mexican", "11235813", "anita", "banner", "bangbang", "badman", "barfly", "grease", "carla", "charles1", "ffffffff", "screw", "doberman", "diane", "dogshit", "overkill", "counter", "coolguy", "claymore", "demons", "demo", "nomore", "normal", "brewster", "hhhhhhh", "hondas", "iamgod", "enterme", "everett", "electron", "eastside", "kayla", "minimoni", "mybaby", "wildbill", "wildcard", "ipswich", "200000", "bearcat", "zigzag", "yyyyyyyy", "xander", "sweetnes", "369369", "skyler", "skywalker", "pigeon", "peyton", "tipper", "lilly", "asdf123", "alphabet", "asdzxc", "babybaby", "banane", "barnes", "guyver", "graphics", "grand", "chinook", "florida1", "flexible", "fuckinside", "otis", "ursitesux", "tototo", "trust", "tower", "adam12", "christma", "corey", "chrome", "buddie", "bombers", "bunker", "hippie", "keegan", "misfits", "vickie", "292929", "woofer", "wwwwwwww", "stubby", "sheep", "secrets", "sparta", "stang", "spud", "sporty", "pinball", "jorge", "just4fun", "johanna", "maxxxx", "rebecca1", "gunther", "fatima", "fffffff", "freeway", "garion", "score", "rrrrr", "sancho", "outback", "maggot", "puddin", "trial", "adrienne", "987456", "colton", "clyde", "brain", "brains", "hoops", "eleanor", "dwayne", "kirby", "mydick", "villa", "19691969", "bigcat", "becker", "shiner", "silverad", "spanish", "templar", "lamer", "juicy", "marsha", "mike1", "maximum", "rhiannon", "real", "1223", "10101010", "arrows", "andres", "alucard", "baldwin", "baron", "avenue", "ashleigh", "haggis", "channel", "cheech", "safari", "ross", "dog123", "orion1", "paloma", "qwerasdf", "presiden", "vegitto", "trees", "969696", "adonis", "colonel", "cookie1", "newyork1", "brigitte", "buddyboy", "hellos", "heineken", "dwight", "eraser", "kerstin", "motion", "moritz", "millwall", "visual", "jaybird", "1983", "beautifu", "bitter", "yvette", "zodiac", "steven1", "sinister", "slammer", "smashing", "slick1", "sponge", "teddybea", "theater", "this", "ticklish", "lipstick", "jonny", "massage", "mann", "reynolds", "ring", "1211", "amazing", "aptiva", "applepie", "bailey1", "guitar1", "chanel", "canyon", "gagged", "fuckme1", "rough", "digital1", "dinosaur", "punk", "98765", "90210", "clowns", "cubs", "daniels", "deejay", "nigga", "naruto", "boxcar", "icehouse", "hotties", "electra", "kent", "widget", "india", "insanity", "1986", "2004", "best", "bluefish", "bingo1", "*****", "stratus", "strength", "sultan", "storm1", "44444", "4200", "sentnece", "season", "sexyboy", "sigma", "smokie", "spam", "point", "pippo", "ticket", "temppass", "joel", "manman", "medicine", "1022", "anton", "almond", "bacchus", "aztnm", "axio", "awful", "bamboo", "hakr", "gregor", "hahahaha", "5678", "casanova", "caprice", "camero1", "fellow", "fountain", "dupont", "dolphin1", "dianne", "paddle", "magnet", "qwert1", "pyon", "porsche1", "tripper", "vampires", "coming", "noway", "burrito", "bozo", "highheel", "hughes", "hookem", "eddie1", "ellie", "entropy", "kkkkkkkk", "kkkkkkk", "illinois", "jacobs", "1945", "1951", "24680", "21212121", "100000", "stonecold", "taco", "subzero", "sharp", "sexxxy", "skolko", "shanna", "skyhawk", "spurs1", "sputnik", "piazza", "testpass", "letter", "lane", "kurt", "jiggaman", "matilda", "1224", "harvard", "hannah1", "525252", "4ever", "carbon", "chef", "federico", "ghosts", "gina", "scorpio1", "rt6ytere", "madison1", "loki", "raquel", "promise", "coolness", "christina", "coldbeer", "citadel", "brittney", "highway", "evil", "monarch", "morgan1", "washingt", "1997", "bella1", "berry", "yaya", "yolanda", "superb", "taxman", "studman", "stephanie", "3636", "sherri", "sheriff", "shepherd", "poland", "pizzas", "tiffany1", "toilet", "latina", "lassie", "larry1", "joseph1", "mephisto", "meagan", "marian", "reptile", "rico", "razor", "1013", "barron", "hammer1", "gypsy", "grande", "carroll", "camper", "chippy", "cat123", "call", "chimera", "fiesta", "glock", "glenn", "domain", "dieter", "dragonba", "onetwo", "nygiants", "odessa", "password2", "louie", "quartz", "prowler", "prophet", "towers", "ultra", "cocker", "corleone", "dakota1", "cumm", "nnnnnnn", "natalia", "boxers", "hugo", "heynow", "hollow", "iceberg", "elvira", "kittykat", "kate", "kitchen", "wasabi", "vikings1", "impact", "beerman", "string", "sleep", "splinter", "snoopy1", "pipeline", "pocket", "legs", "maple", "mickey1", "manuela", "mermaid", "micro", "meowmeow", "redbird", "alisha", "baura", "battery", "grass", "chevys", "chestnut", "caravan", "carina", "charmed", "fraser", "frogman", "diving", "dogger", "draven", "drifter", "oatmeal", "paris1", "longdong", "quant4307s", "rachel1", "vegitta", "cole", "cobras", "corsair", "dadada", "noelle", "mylife", "nine", "bowwow", "body", "hotrats", "eastwood", "moonligh", "modena", "wave", "illusion", "iiiiiii", "jayhawks", "birgit", "zone", "sutton", "susana", "swingers", "shocker", "shrimp", "sexgod", "squall", "stefanie", "squeeze", "soul", "patrice", "poiu", "players", "tigers1", "toejam", "tickler", "line", "julie1", "jimbo1", "jefferso", "juanita", "michael2", "rodeo", "robot", "1023", "annie1", "bball", "guess", "happy2", "charter", "farm", "flasher", "falcon1", "fiction", "fastball", "gadget", "scrabble", "diaper", "dirtbike", "dinner", "oliver1", "partner", "paco", "lucille", "macman", "poopy", "popper", "postman", "ttttttt", "ursula", "acura", "cowboy1", "conan", "daewoo", "cyrus", "customer", "nation", "nemrac58", "nnnnn", "nextel", "bolton", "bobdylan", "hopeless", "eureka", "extra", "kimmie", "kcj9wx5n", "killbill", "musica", "volkswag", "wage", "windmill", "wert", "vintage", "iloveyou1", "itsme", "bessie", "zippo", "311311", "starligh", "smokey1", "spot", "snappy", "soulmate", "plasma", "thelma", "tonight", "krusty", "just4me", "mcdonald", "marius", "rochelle", "rebel1", "1123", "alfredo", "aubrey", "audi", "chantal", "fick", "goaway", "roses", "sales", "rusty2", "dirt", "dogbone", "doofus", "ooooooo", "oblivion", "mankind", "luck", "mahler", "lllllll", "pumper", "puck", "pulsar", "valkyrie", "tupac", "compass", "concorde", "costello", "cougars", "delaware", "niceguy", "nocturne", "bob123", "boating", "bronze", "hopkins", "herewego", "hewlett", "houhou", "hubert", "earnhard", "eeeeeeee", "keller", "mingus", "mobydick", "venture", "verizon", "imation", "1950", "1948", "1949", "223344", "bigbig", "blossom", "zack", "wowwow", "sissy", "skinner", "spiker", "square", "snooker", "sluggo", "player1", "junk", "jeannie", "jsbach", "jumbo", "jewel", "medic", "robins", "reddevil", "reckless", "123456a", "1125", "1031", "beacon", "astra", "gumby", "hammond", "hassan", "757575", "585858", "chillin", "fuck1", "sander", "lowell", "radiohea", "upyours", "trek", "courage", "coolcool", "classics", "choochoo", "darryl", "nikki1", "nitro", "bugs", "boytoy", "ellen", "excite", "kirsty", "kane", "wingnut", "wireless", "icu812", "1master", "beatle", "bigblock", "blanca", "wolfen", "summer99", "sugar1", "tartar", "sexysexy", "senna", "sexman", "sick", "someone", "soprano", "pippin", "platypus", "pixies", "telephon", "land", "laura1", "laurent", "rimmer", "road", "report", "1020", "12qwaszx", "arturo", "around", "hamish", "halifax", "fishhead", "forum", "dododo", "doit", "outside", "paramedi", "lonesome", "mandy1", "twist", "uuuuu", "uranus", "ttttt", "butcher", "bruce1", "helper", "hopeful", "eduard", "dusty1", "kathy1", "katherin", "moonbeam", "muscles", "monster1", "monkeybo", "morton", "windsurf", "vvvvvvv", "vivid", "install", "1947", "187187", "1941", "1952", "tatiana", "susan1", "31415926", "sinned", "sexxy", "senator", "sebastian", "shadows", "smoothie", "snowflak", "playstat", "playa", "playboy1", "toaster", "jerry1", "marie1", "mason1", "merlin1", "roger1", "roadster", "112358", "1121", "andrea1", "bacardi", "auto", "hardware", "hardy", "789789", "5555555", "captain1", "flores", "fergus", "sascha", "rrrrrrr", "dome", "onion", "nutter", "lololo", "qqqqqqq", "quick", "undertak", "uuuuuuuu", "uuuuuuu", "criminal", "cobain", "cindy1", "coors", "dani", "descent", "nimbus", "nomad", "nanook", "norwich", "bomb", "bombay", "broker", "hookup", "kiwi", "winners", "jackpot", "1a2b3c4d", "1776", "beardog", "bighead", "blast", "bird33", "0987", "stress", "shot", "spooge", "pelican", "peepee", "perry", "pointer", "titan", "thedoors", "jeremy1", "annabell", "altima", "baba", "hallie", "hate", "hardone", "5454", "candace", "catwoman", "flip", "faithful", "finance", "farmboy", "farscape", "genesis1", "salomon", "destroy", "papers", "option", "page", "loser1", "lopez", "r2d2", "pumpkins", "training", "chriss", "cumcum", "ninjas", "ninja1", "hung", "erika", "eduardo", "killers", "miller1", "islander", "jamesbond", "intel", "jarvis", "19841984", "2626", "bizzare", "blue12", "biker", "yoyoma", "sushi", "styles", "shitface", "series", "shanti", "spanker", "steffi", "smart", "sphinx", "please1", "paulie", "pistons", "tiburon", "limited", "maxwell1", "mdogg", "rockies", "armstron", "alexia", "arlene", "alejandr", "arctic", "banger", "audio", "asimov", "augustus", "grandpa", "753951", "4you", "chilly", "care1839", "chapman", "flyfish", "fantasia", "freefall", "santa", "sandrine", "oreo", "ohshit", "macbeth", "madcat", "loveya", "mallory", "rage", "quentin", "qwerqwer", "project", "ramirez", "colnago", "citizen", "chocha", "cobalt", "crystal1", "dabears", "nevets", "nineinch", "broncos1", "helene", "huge", "edgar", "epsilon", "easter", "kestrel", "moron", "virgil", "winston1", "warrior1", "iiiiiiii", "iloveyou2", "1616", "beat", "bettina", "woowoo", "zander", "straight", "shower", "sloppy", "specialk", "tinkerbe", "jellybea", "reader", "romero", "redsox1", "ride", "1215", "1112", "annika", "arcadia", "answer", "baggio", "base", "guido", "555666", "carmel", "cayman", "cbr900rr", "chips", "gabriell", "gertrude", "glennwei", "roxy", "sausages", "disco", "pass1", "luna", "lovebug", "macmac", "queenie", "puffin", "vanguard", "trip", "trinitro", "airwolf", "abbott", "aaa111", "cocaine", "cisco", "cottage", "dayton", "deadly", "datsun", "bricks", "bumper", "eldorado", "kidrock", "wizard1", "whiskers", "wind", "wildwood", "istheman", "interest", "italy", "25802580", "benoit", "bigones", "woodland", "wolfpac", "strawber", "suicide", "3030", "sheba1", "sixpack", "peace1", "physics", "pearson", "tigger2", "toad", "megan1", "meow", "ringo", "roll", "amsterdam", "717171", "686868", "5424", "catherine", "canuck", "football1", "footjob", "fulham", "seagull", "orgy", "lobo", "mancity", "truth", "trace", "vancouve", "vauxhall", "acidburn", "derf", "myspace1", "boozer", "buttercu", "howell", "hola", "easton", "minemine", "munch", "jared", "1dragon", "biology", "bestbuy", "bigpoppa", "blackout", "blowfish", "bmw325", "bigbob", "stream", "talisman", "tazz", "sundevil", "3333333", "skate", "shutup", "shanghai", "shop", "spencer1", "slowhand", "polish", "pinky1", "tootie", "thecrow", "leroy", "jonathon", "jubilee", "jingle", "martine", "matrix1", "manowar", "michaels", "messiah", "mclaren", "resident", "reilly", "redbaron", "rollins", "romans", "return", "rivera", "andromed", "athlon", "beach1", "badgers", "guitars", "harald", "harddick", "gotribe", "6996", "7grout", "5wr2i7h8", "635241", "chase1", "carver", "charlotte", "fallout", "fiddle", "fredrick", "fenris", "francesc", "fortuna", "ferguson", "fairlane", "felipe", "felix1", "forward", "gasman", "frost", "fucks", "sahara", "sassy1", "dogpound", "dogbert", "divx1", "manila", "loretta", "priest", "pornporn", "quasar", "venom", "987987", "access1", "clippers", "daylight", "decker", "daman", "data", "dentist", "crusty", "nathan1", "nnnnnnnn", "bruno1", "bucks", "brodie", "budapest", "kittens", "kerouac", "mother1", "waldo1", "wedding", "whistler", "whatwhat", "wanderer", "idontkno", "1942", "1946", "bigdawg", "bigpimp", "zaqwsx", "414141", "3000gt", "434343", "shoes", "serpent", "starr", "smurf", "pasword", "tommie", "thisisit", "lake", "john1", "robotics", "redeye", "rebelz", "1011", "alatam", "asses", "asians", "bama", "banzai", "harvest", "gonzalez", "hair", "hanson", "575757", "5329", "cascade", "chinese", "fatty", "fender1", "flower2", "funky", "sambo", "drummer1", "dogcat", "dottie", "oedipus", "osama", "macleod", "prozac", "private1", "rampage", "punch", "presley", "concord", "cook", "cinema", "cornwall", "cleaner", "christopher", "ciccio", "corinne", "clutch", "corvet07", "daemon", "bruiser", "boiler", "hjkl", "eyes", "egghead", "expert", "ethan", "kasper", "mordor", "wasted", "jamess", "iverson3", "bluesman", "zouzou", "090909", "1002", "switch", "stone1", "4040", "sisters", "sexo", "shawna", "smith1", "sperma", "sneaky", "polska", "thewho", "terminat", "krypton", "lawson", "library", "lekker", "jules", "johnson1", "johann", "justus", "rockie", "romano", "aspire", "bastards", "goodie", "cheese1", "fenway", "fishon", "fishin", "fuckoff1", "girls1", "sawyer", "dolores", "desmond", "duane", "doomsday", "pornking", "ramones", "rabbits", "transit", "aaaaa1", "clock", "delilah", "noel", "boyz", "bookworm", "bongo", "bunnies", "brady", "buceta", "highbury", "henry1", "heels", "eastern", "krissy", "mischief", "mopar", "ministry", "vienna", "weston", "wildone", "vodka", "jayson", "bigbooty", "beavis1", "betsy", "xxxxxx1", "yogibear", "000001", "0815", "zulu", "420000", "september", "sigmar", "sprout", "stalin", "peggy", "patch", "lkjhgfds", "lagnaf", "rolex", "redfox", "referee", "123123123", "1231", "angus1", "ariana", "ballin", "attila", "hall", "greedy", "grunt", "747474", "carpedie", "cecile", "caramel", "foxylady", "field", "gatorade", "gidget", "futbol", "frosch", "saiyan", "schmidt", "drums", "donner", "doggy1", "drum", "doudou", "pack", "pain", "nutmeg", "quebec", "valdepen", "trash", "triple", "tosser", "tuscl", "track", "comfort", "choke", "comein", "cola", "deputy", "deadpool", "bremen", "borders", "bronson", "break", "hotass", "hotmail1", "eskimo", "eggman", "koko", "kieran", "katrin", "kordell1", "komodo", "mone", "munich", "vvvvvvvv", "winger", "jaeger", "ivan", "jackson5", "2222222", "bergkamp", "bennie", "bigben", "zanzibar", "worm", "xxx123", "sunny1", "373737", "services", "sheridan", "slater", "slayer1", "snoop", "stacie", "peachy", "thecure", "times", "little1", "jennaj", "marquis", "middle", "rasta69", "1114", "aries", "havana", "gratis", "calgary", "checkers", "flanker", "salope", "dirty1", "draco", "dogface", "luv2epus", "rainbow6", "qwerty123", "umpire", "turnip", "vbnm", "tucson", "troll", "aileen", "codered", "commande", "damon", "nana", "neon", "nico", "nightwin", "neil", "boomer1", "bushido", "hotmail0", "horace", "enternow", "kaitlyn", "keepout", "karen1", "mindy", "mnbv", "viewsoni", "volcom", "wizards", "wine", "1995", "berkeley", "bite", "zach", "woodstoc", "tarpon", "shinobi", "starstar", "phat", "patience", "patrol", "toolbox", "julien", "johnny1", "joebob", "marble", "riders", "reflex", "120676", "1235", "angelus", "anthrax", "atlas", "hawks", "grandam", "harlem", "hawaii50", "gorgeous", "655321", "cabron", "challeng", "callisto", "firewall", "firefire", "fischer", "flyer", "flower1", "factory", "federal", "gambler", "frodo1", "funk", "sand", "sam123", "scania", "dingo", "papito", "passmast", "olive", "palermo", "ou8123", "lock", "ranch", "pride", "randy1", "twiggy", "travis1", "transfer", "treetop", "addict", "admin1", "963852", "aceace", "clarissa", "cliff", "cirrus", "clifton", "colin", "bobdole", "bonner", "bogus", "bonjovi", "bootsy", "boater", "elway7", "edison", "kelvin", "kenny1", "moonshin", "montag", "moreno", "wayne1", "white1", "jazzy", "jakejake", "1994", "1991", "2828", "blunt", "bluejays", "beau", "belmont", "worthy", "systems", "sensei", "southpark", "stan", "peeper", "pharao", "pigpen", "tomahawk", "teensex", "leedsutd", "larkin", "jermaine", "jeepster", "jimjim", "josephin", "melons", "marlon", "matthias", "marriage", "robocop", "1003", "1027", "antelope", "azsxdc", "gordo", "hazard", "granada", "8989", "7894", "ceasar", "cabernet", "cheshire", "california", "chelle", "candy1", "fergie", "fanny", "fidelio", "giorgio", "fuckhead", "ruth", "sanford", "diego", "dominion", "devon", "panic", "longer", "mackie", "qawsed", "trucking", "twelve", "chloe1", "coral", "daddyo", "nostromo", "boyboy", "booster", "bucky", "honolulu", "esquire", "dynamite", "motor", "mollydog", "wilder", "windows1", "waffle", "wallet", "warning", "virus", "washburn", "wealth", "vincent1", "jabber", "jaguars", "javelin", "irishman", "idefix", "bigdog1", "blue42", "blanked", "blue32", "biteme1", "bearcats", "blaine", "yessir", "sylveste", "team", "stephan", "sunfire", "tbird", "stryker", "3ip76k2", "sevens", "sheldon", "pilgrim", "tenchi", "titman", "leeds", "lithium", "lander", "linkin", "landon", "marijuan", "mariner", "markie", "midnite", "reddwarf", "1129", "123asd", "12312312", "allstar", "albany", "asdf12", "antonia", "aspen", "hardball", "goldfing", "7734", "49ers", "carlo", "chambers", "cable", "carnage", "callum", "carlos1", "fitter", "fandango", "festival", "flame", "gofast", "gamma", "fucmy69", "scrapper", "dogwood", "django", "magneto", "loose", "premium", "addison", "9999999", "abc1234", "cromwell", "newyear", "nichole", "bookie", "burns", "bounty", "brown1", "bologna", "earl", "entrance", "elway", "killjoy", "kerry", "keenan", "kick", "klondike", "mini", "mouser", "mohammed", "wayer", "impreza", "irene", "insomnia", "24682468", "2580", "24242424", "billbill", "bellaco", "blessing", "blues1", "bedford", "blanco", "blunts", "stinks", "teaser", "streets", "sf49ers", "shovel", "solitude", "spikey", "sonia", "pimpdadd", "timeout", "toffee", "lefty", "johndoe", "johndeer", "mega", "manolo", "mentor", "margie", "ratman", "ridge", "record", "rhodes", "robin1", "1124", "1210", "1028", "1226", "another", "babylove", "barbados", "harbor", "gramma", "646464", "carpente", "chaos1", "fishbone", "fireblad", "glasgow", "frogs", "scissors", "screamer", "salem", "scuba1", "ducks", "driven", "doggies", "dicky", "donovan", "obsidian", "rams", "progress", "tottenham", "aikman", "comanche", "corolla", "clarke", "conway", "cumslut", "cyborg", "dancing", "boston1", "bong", "houdini", "helmut", "elvisp", "edge", "keksa12", "misha", "monty1", "monsters", "wetter", "watford", "wiseguy", "veronika", "visitor", "janelle", "1989", "1987", "20202020", "biatch", "beezer", "bigguns", "blueball", "bitchy", "wyoming", "yankees2", "wrestler", "stupid1", "sealteam", "sidekick", "simple1", "smackdow", "sporting", "spiral", "smeller", "sperm", "plato", "tophat", "test2", "theatre", "thick", "toomuch", "leigh", "jello", "jewish", "junkie", "maxim", "maxime", "meadow", "remingto", "roofer", "124038", "1018", "1269", "1227", "123457", "arkansas", "alberta", "aramis", "andersen", "beaker", "barcelona", "baltimor", "googoo", "goochi", "852456", "4711", "catcher", "carman", "champ1", "chess", "fortress", "fishfish", "firefigh", "geezer", "rsalinas", "samuel1", "saigon", "scooby1", "doors", "dick1", "devin", "doom", "dirk", "doris", "dontknow", "load", "magpies", "manfred", "raleigh", "vader1", "universa", "tulips", "defense", "mygirl", "burn", "bowtie", "bowman", "holycow", "heinrich", "honeys", "enforcer", "katherine", "minerva", "wheeler", "witch", "waterboy", "jaime", "irving", "1992", "23skidoo", "bimbo", "blue11", "birddog", "woodman", "womble", "zildjian", "030303", "stinker", "stoppedby", "sexybabe", "speakers", "slugger", "spotty", "smoke1", "polopolo", "perfect1", "things", "torpedo", "tender", "thrasher", "lakeside", "lilith", "jimmys", "jerk", "junior1", "marsh", "masamune", "rice", "root", "1214", "april1", "allgood", "bambi", "grinch", "767676", "5252", "cherries", "chipmunk", "cezer121", "carnival", "capecod", "finder", "flint", "fearless", "goats", "funstuff", "gideon", "savior", "seabee", "sandro", "schalke", "salasana", "disney1", "duckman", "options", "pancake", "pantera1", "malice", "lookin", "love123", "lloyd", "qwert123", "puppet", "prayers", "union", "tracer", "crap", "creation", "cwoui", "nascar24", "hookers", "hollie", "hewitt", "estrella", "erection", "ernesto", "ericsson", "edthom", "kaylee", "kokoko", "kokomo", "kimball", "morales", "mooses", "monk", "walton", "weekend", "inter", "internal", "1michael", "1993", "19781978", "25252525", "worker", "summers", "surgery", "shibby", "shamus", "skibum", "sheepdog", "sex69", "spliff", "slipper", "spoons", "spanner", "snowbird", "slow", "toriamos", "temp123", "tennesse", "lakers1", "jomama", "julio", "mazdarx7", "rosario", "recon", "riddle", "room", "revolver", "1025", "1101", "barney1", "babycake", "baylor", "gotham", "gravity", "hallowee", "hancock", "616161", "515000", "caca", "cannabis", "castor", "chilli", "fdsa", "getout", "fuck69", "gators1", "sail", "sable", "rumble", "dolemite", "dork", "dickens", "duffer", "dodgers1", "painting", "onions", "logger", "lorena", "lookout", "magic32", "port", "poon", "prime", "twat", "coventry", "citroen", "christmas", "civicsi", "cocksucker", "coochie", "compaq1", "nancy1", "buzzer", "boulder", "butkus", "bungle", "hogtied", "honor", "hero", "hotgirls", "hilary", "heidi1", "eggplant", "mustang6", "mortal", "monkey12", "wapapapa", "wendy1", "volleyba", "vibrate", "vicky", "bledsoe", "blink", "birthday4", "woof", "xxxxx1", "talk", "stephen1", "suburban", "stock", "tabatha", "sheeba", "start1", "soccer10", "something", "starcraft", "soccer12", "peanut1", "plastics", "penthous", "peterbil", "tools", "tetsuo", "torino", "tennis1", "termite", "ladder", "last", "lemmein", "lakewood", "jughead", "melrose", "megane", "reginald", "redone", "request", "angela1", "alive", "alissa", "goodgirl", "gonzo1", "golden1", "gotyoass", "656565", "626262", "capricor", "chains", "calvin1", "foolish", "fallon", "getmoney", "godfather", "gabber", "gilligan", "runaway", "salami", "dummy", "dungeon", "dudedude", "dumb", "dope", "opus", "paragon", "oxygen", "panhead", "pasadena", "opendoor", "odyssey", "magellan", "lottie", "printing", "pressure", "prince1", "trustme", "christa", "court", "davies", "neville", "nono", "bread", "buffet", "hound", "kajak", "killkill", "mona", "moto", "mildred", "winner1", "vixen", "whiteboy", "versace", "winona", "voyager1", "instant", "indy", "jackjack", "bigal", "beech", "biggun", "blake1", "blue99", "big1", "woods", "synergy", "success1", "336699", "sixty9", "shark1", "skin", "simba1", "sharpe", "sebring", "spongebo", "spunk", "springs", "sliver", "phialpha", "password9", "pizza1", "plane", "perkins", "pookey", "tickling", "lexingky", "lawman", "joe123", "jolly", "mike123", "romeo1", "redheads", "reserve", "apple123", "alanis", "ariane", "antony", "backbone", "aviation", "band", "hand", "green123", "haley", "carlitos", "byebye", "cartman1", "camden", "chewy", "camaross", "favorite6", "forumwp", "franks", "ginscoot", "fruity", "sabrina1", "devil666", "doughnut", "pantie", "oldone", "paintball", "lumina", "rainbow1", "prosper", "total", "true", "umbrella", "ajax", "951753", "achtung", "abc12345", "compact", "color", "corn", "complete", "christi", "closer", "corndog", "deerhunt", "darklord", "dank", "nimitz", "brandy1", "bowl", "breanna", "holidays", "hetfield", "holein1", "hillbill", "hugetits", "east", "evolutio", "kenobi", "whiplash", "waldo", "wg8e3wjf", "wing", "istanbul", "invis", "1996", "benton", "bigjohn", "bluebell", "beef", "beater", "benji", "bluejay", "xyzzy", "wrestling", "storage", "superior", "suckdick", "taichi", "stellar", "stephane", "shaker", "skirt", "seymour", "semper", "splurge", "squeak", "pearls", "playball", "pitch", "phyllis", "pooky", "piss", "tomas", "titfuck", "joemama", "johnny5", "marcello", "marjorie", "married", "maxi", "rhubarb", "rockwell", "ratboy", "reload", "rooney", "redd", "1029", "1030", "1220", "anchor", "bbking", "baritone", "gryphon", "gone", "57chevy", "494949", "celeron", "fishy", "gladiator", "fucker1", "roswell", "dougie", "downer", "dicker", "diva", "domingo", "donjuan", "nympho", "omar", "praise", "racers", "trick", "trauma", "truck1", "trample", "acer", "corwin", "cricket1", "clemente", "climax", "denmark", "cuervo", "notnow", "nittany", "neutron", "native", "bosco1", "buffa", "breaker", "hello2", "hydro", "estelle", "exchange", "explore", "kisskiss", "kittys", "kristian", "montecar", "modem", "mississi", "mooney", "weiner", "washington", "20012001", "bigdick1", "bibi", "benfica", "yahoo1", "striper", "tabasco", "supra", "383838", "456654", "seneca", "serious", "shuttle", "socks", "stanton", "penguin1", "pathfind", "testibil", "thethe", "listen", "lightning", "lighting", "jeter2", "marma", "mark1", "metoo", "republic", "rollin", "redleg", "redbone", "redskin", "rocco", "1245", "armand", "anthony7", "altoids", "andrews", "barley", "away", "asswipe", "bauhaus", "bbbbbb1", "gohome", "harrier", "golfpro", "goldeney", "818181", "6666666", "5000", "5rxypn", "cameron1", "calling", "checker", "calibra", "fields", "freefree", "faith1", "fist", "fdm7ed", "finally", "giraffe", "glasses", "giggles", "fringe", "gate", "georgie", "scamper", "rrpass1", "screwyou", "duffy", "deville", "dimples", "pacino", "ontario", "passthie", "oberon", "quest1", "postov1000", "puppydog", "puffer", "raining", "protect", "qwerty7", "trey", "tribe", "ulysses", "tribal", "adam25", "a1234567", "compton", "collie", "cleopatr", "contract", "davide", "norris", "namaste", "myrtle", "buffalo1", "bonovox", "buckley", "bukkake", "burning", "burner", "bordeaux", "burly", "hun999", "emilie", "elmo", "enters", "enrique", "keisha", "mohawk", "willard", "vgirl", "whale", "vince", "jayden", "jarrett", "1812", "1943", "222333", "bigjim", "bigd", "zoom", "wordup", "ziggy1", "yahooo", "workout", "young1", "written", "xmas", "zzzzzz1", "surfer1", "strife", "sunlight", "tasha1", "skunk", "shauna", "seth", "soft", "sprinter", "peaches1", "planes", "pinetree", "plum", "pimping", "theforce", "thedon", "toocool", "leeann", "laddie", "list", "lkjh", "lara", "joke", "jupiter1", "mckenzie", "matty", "rene", "redrose", "1200", "102938", "annmarie", "alexa", "antares", "austin31", "ground", "goose1", "737373", "78945612", "789987", "6464", "calimero", "caster", "casper1", "cement", "chevrolet", "chessie", "caddy", "chill", "child", "canucks", "feeling", "favorite", "fellatio", "f00tball", "francine", "gateway2", "gigi", "gamecube", "giovanna", "rugby1", "scheisse", "dshade", "dudes", "dixie1", "owen", "offshore", "olympia", "lucas1", "macaroni", "manga", "pringles", "puff", "tribble", "trouble1", "ussy", "core", "clint", "coolhand", "colonial", "colt", "debra", "darthvad", "dealer", "cygnusx1", "natalie1", "newark", "husband", "hiking", "errors", "eighteen", "elcamino", "emmett", "emilia", "koolaid", "knight1", "murphy1", "volcano", "idunno", "2005", "2233", "block", "benito", "blueberr", "biguns", "yamahar1", "zapper", "zorro1", "0911", "3006", "sixsix", "shopper", "siobhan", "sextoy", "stafford", "snowboard", "speedway", "sounds", "pokey", "peabody", "playboy2", "titi", "think", "toast", "toonarmy", "lister", "lambda", "joecool", "jonas", "joyce", "juniper", "mercer", "max123", "manny", "massimo", "mariposa", "met2002", "reggae", "ricky1", "1236", "1228", "1016", "all4one", "arianna", "baberuth", "asgard", "gonzales", "484848", "5683", "6669", "catnip", "chiquita", "charisma", "capslock", "cashmone", "chat", "figure", "galant", "frenchy", "gizmodo1", "girlies", "gabby", "garner", "screwy", "doubled", "divers", "dte4uw", "done", "dragonfl", "maker", "locks", "rachelle", "treble", "twinkie", "trailer", "tropical", "acid", "crescent", "cooking", "cococo", "cory", "dabomb", "daffy", "dandfa", "cyrano", "nathanie", "briggs", "boners", "helium", "horton", "hoffman", "hellas", "espresso", "emperor", "killa", "kikimora", "wanda", "w4g8at", "verona", "ilikeit", "iforget", "1944", "20002000", "birthday1", "beatles1", "blue1", "bigdicks", "beethove", "blacklab", "blazers", "benny1", "woodwork", "0069", "0101", "taffy", "susie", "survivor", "swim", "stokes", "4567", "shodan", "spoiled", "steffen", "pissed", "pavlov", "pinnacle", "place", "petunia", "terrell", "thirty", "toni", "tito", "teenie", "lemonade", "lily", "lillie", "lalakers", "lebowski", "lalalala", "ladyboy", "jeeper", "joyjoy", "mercury1", "mantle", "mannn", "rocknrol", "riversid", "reeves", "123aaa", "11112222", "121314", "1021", "1004", "1120", "allen1", "ambers", "amstel", "ambrose", "alice1", "alleycat", "allegro", "ambrosia", "alley", "australia", "hatred", "gspot", "graves", "goodsex", "hattrick", "harpoon", "878787", "8inches", "4wwvte", "cassandr", "charlie123", "case", "chavez", "fighting", "gabriela", "gatsby", "fudge", "gerry", "generic", "gareth", "fuckme2", "samm", "sage", "seadog", "satchmo", "scxakv", "santafe", "dipper", "dingle", "dizzy", "outoutout", "madmad", "london1", "qbg26i", "pussy123", "randolph", "vaughn", "tzpvaw", "vamp", "comedy", "comp", "cowgirl", "coldplay", "dawgs", "delaney", "nt5d27", "novifarm", "needles", "notredam", "newness", "mykids", "bryan1", "bouncer", "hihihi", "honeybee", "iceman1", "herring", "horn", "hook", "hotlips", "dynamo", "klaus", "kittie", "kappa", "kahlua", "muffy", "mizzou", "mohamed", "musical", "wannabe", "wednesda", "whatup", "weller", "waterfal", "willy1", "invest", "blanche", "bear1", "billabon", "youknow", "zelda", "yyyyyy1", "zachary1", "01234567", "070462", "zurich", "superstar", "storms", "tail", "stiletto", "strat", "427900", "sigmachi", "shelter", "shells", "sexy123", "smile1", "sophie1", "stefano", "stayout", "somerset", "smithers", "playmate", "pinkfloyd", "phish1", "payday", "thebear", "telefon", "laetitia", "kswbdu", "larson", "jetta", "jerky", "melina", "metro", "revoluti", "retire", "respect", "1216", "1201", "1204", "1222", "1115", "archange", "barry1", "handball", "676767", "chandra", "chewbacc", "flesh", "furball", "gocubs", "fruit", "fullback", "gman", "gentle", "dunbar", "dewalt", "dominiqu", "diver1", "dhip6a", "olemiss", "ollie", "mandrake", "mangos", "pretzel", "pusssy", "tripleh", "valdez", "vagabond", "clean", "comment", "crew", "clovis", "deaths", "dandan", "csfbr5yy", "deadspin", "darrel", "ninguna", "noah", "ncc74656", "bootsie", "bp2002", "bourbon", "brennan", "bumble", "books", "hose", "heyyou", "houston1", "hemlock", "hippo", "hornets", "hurricane", "horseman", "hogan", "excess", "extensa", "muffin1", "virginie", "werdna", "idontknow", "info", "iron", "jack1", "1bitch", "151nxjmt", "bendover", "bmwbmw", "bills", "zaq123", "wxcvbn", "surprise", "supernov", "tahoe", "talbot", "simona", "shakur", "sexyone", "seviyi", "sonja", "smart1", "speed1", "pepito", "phantom1", "playoffs", "terry1", "terrier", "laser1", "lite", "lancia", "johngalt", "jenjen", "jolene", "midori", "message", "maserati", "matteo", "mental", "miami1", "riffraff", "ronald1", "reason", "rhythm", "1218", "1026", "123987", "1015", "1103", "armada", "architec", "austria", "gotmilk", "hawkins", "gray", "camila", "camp", "cambridg", "charge", "camero", "flex", "foreplay", "getoff", "glacier", "glotest", "froggie", "gerbil", "rugger", "sanity72", "salesman", "donna1", "dreaming", "deutsch", "orchard", "oyster", "palmtree", "ophelia", "pajero", "m5wkqf", "magenta", "luckyone", "treefrog", "vantage", "usmarine", "tyvugq", "uptown", "abacab", "aaaaaa1", "advance", "chuck1", "delmar", "darkange", "cyclones", "nate", "navajo", "nope", "border", "bubba123", "building", "iawgk2", "hrfzlz", "dylan1", "enrico", "encore", "emilio", "eclipse1", "killian", "kayleigh", "mutant", "mizuno", "mustang2", "video1", "viewer", "weed420", "whales", "jaguar1", "insight", "1990", "159159", "1love", "bliss", "bears1", "bigtruck", "binder", "bigboss", "blitz", "xqgann", "yeahyeah", "zeke", "zardoz", "stickman", "table", "3825", "signal", "sentra", "side", "shiva", "skipper1", "singapor", "southpaw", "sonora", "squid", "slamdunk", "slimjim", "placid", "photon", "placebo", "pearl1", "test12", "therock1", "tiger123", "leinad", "legman", "jeepers", "joeblow", "mccarthy", "mike23", "redcar", "rhinos", "rjw7x4", "1102", "13576479", "112211", "alcohol", "gwju3g", "greywolf", "7bgiqk", "7878", "535353", "4snz9g", "candyass", "cccccc1", "carola", "catfight", "cali", "fister", "fosters", "finland", "frankie1", "gizzmo", "fuller", "royalty", "rugrat", "sandie", "rudolf", "dooley", "dive", "doreen", "dodo", "drop", "oemdlg", "out3xf", "paddy", "opennow", "puppy1", "qazwsxedc", "pregnant", "quinn", "ramjet", "under", "uncle", "abraxas", "corner", "creed", "cocoa", "crown", "cows", "cn42qj", "dancer1", "death666", "damned", "nudity", "negative", "nimda2k", "buick", "bobb", "braves1", "brook", "henrik", "higher", "hooligan", "dust", "everlast", "karachi", "mortis", "mulligan", "monies", "motocros", "wally1", "weapon", "waterman", "view", "willie1", "vicki", "inspiron", "1test", "2929", "bigblack", "xytfu7", "yackwin", "zaq1xsw2", "yy5rbfsc", "100100", "0660", "tahiti", "takehana", "talks", "332211", "3535", "sedona", "seawolf", "skydiver", "shine", "spleen", "slash", "spjfet", "special1", "spooner", "slimshad", "sopranos", "spock1", "penis1", "patches1", "terri", "thierry", "thething", "toohot", "large", "limpone", "johnnie", "mash4077", "matchbox", "masterp", "maxdog", "ribbit", "reed", "rita", "rockin", "redhat", "rising", "1113", "14789632", "1331", "allday", "aladin", "andrey", "amethyst", "ariel", "anytime", "baseball1", "athome", "basil", "goofy1", "greenman", "gustavo", "goofball", "ha8fyp", "goodday", "778899", "charon", "chappy", "castillo", "caracas", "cardiff", "capitals", "canada1", "cajun", "catter", "freddy1", "favorite2", "frazier", "forme", "follow", "forsaken", "feelgood", "gavin", "gfxqx686", "garlic", "sarge", "saskia", "sanjose", "russ", "salsa", "dilbert1", "dukeduke", "downhill", "longhair", "loop", "locutus", "lockdown", "malachi", "mamacita", "lolipop", "rainyday", "pumpkin1", "punker", "prospect", "rambo1", "rainbows", "quake", "twin", "trinity1", "trooper1", "aimee", "citation", "coolcat", "crappy", "default", "dental", "deniro", "d9ungl", "daddys", "napoli", "nautica", "nermal", "bukowski", "brick", "bubbles1", "bogota", "board", "branch", "breath", "buds", "hulk", "humphrey", "hitachi", "evans", "ender", "export", "kikiki", "kcchiefs", "kram", "morticia", "montrose", "mongo", "waqw3p", "wizzard", "visited", "whdbtp", "whkzyc", "image", "154ugeiu", "1fuck", "binky", "blind", "bigred1", "blubber", "benz", "becky1", "year2005", "wonderfu", "wooden", "xrated", "0001", "tampabay", "survey", "tammy1", "stuffer", "3mpz4r", "3000", "3some", "selina", "sierra1", "shampoo", "silk", "shyshy", "slapnuts", "standby", "spartan1", "sprocket", "sometime", "stanley1", "poker1", "plus", "thought", "theshit", "torture", "thinking", "lavalamp", "light1", "laserjet", "jediknig", "jjjjj1", "jocelyn", "mazda626", "menthol", "maximo", "margaux", "medic1", "release", "richter", "rhino1", "roach", "renate", "repair", "reveal", "1209", "1234321", "amigos", "apricot", "alexandra", "asdfgh1", "hairball", "hatter", "graduate", "grimace", "7xm5rq", "6789", "cartoons", "capcom", "cheesy", "cashflow", "carrots", "camping", "fanatic", "fool", "format", "fleming", "girlie", "glover", "gilmore", "gardner", "safeway", "ruthie", "dogfart", "dondon", "diapers", "outsider", "odin", "opiate", "lollol", "love12", "loomis", "mallrats", "prague", "primetime21", "pugsley", "program", "r29hqq", "touch", "valleywa", "airman", "abcdefg1", "darkone", "cummer", "dempsey", "damn", "nadia", "natedogg", "nineball", "ndeyl5", "natchez", "newone", "normandy", "nicetits", "buddy123", "buddys", "homely", "husky", "iceland", "hr3ytm", "highlife", "holla", "earthlin", "exeter", "eatmenow", "kimkim", "karine", "k2trix", "kernel", "kirkland", "money123", "moonman", "miles1", "mufasa", "mousey", "wilma", "wilhelm", "whites", "warhamme", "instinct", "jackass1", "2277", "20spanks", "blobby", "blair", "blinky", "bikers", "blackjack", "becca", "blue23", "xman", "wyvern", "085tzzqi", "zxzxzx", "zsmj2v", "suede", "t26gn4", "sugars", "sylvie", "tantra", "swoosh", "swiss", "4226", "4271", "321123", "383pdjvl", "shoe", "shane1", "shelby1", "spades", "spain", "smother", "soup", "sparhawk", "pisser", "photo1", "pebble", "phones", "peavey", "picnic", "pavement", "terra", "thistle", "tokyo", "therapy", "lives", "linden", "kronos", "lilbit", "linux", "johnston", "material", "melanie1", "marbles", "redlight", "reno", "recall", "1208", "1138", "1008", "alchemy", "aolsucks", "alexalex", "atticus", "auditt", "ballet", "b929ezzh", "goodyear", "hanna", "griffith", "gubber", "863abgsg", "7474", "797979", "464646", "543210", "4zqauf", "4949", "ch5nmk", "carlito", "chewey", "carebear", "caleb", "checkmat", "cheddar", "chachi", "fever", "forgetit", "fine", "forlife", "giants1", "gates", "getit", "gamble", "gerhard", "galileo", "g3ujwg", "ganja", "rufus1", "rushmore", "scouts", "discus", "dudeman", "olympus", "oscars", "osprey", "madcow", "locust", "loyola", "mammoth", "proton", "rabbit1", "question", "ptfe3xxp", "pwxd5x", "purple1", "punkass", "prophecy", "uyxnyd", "tyson1", "aircraft", "access99", "abcabc", "cocktail", "colts", "civilwar", "cleveland", "claudia1", "contour", "clement", "dddddd1", "cypher", "denied", "dapzu455", "dagmar", "daisydog", "name", "noles", "butters", "buford", "hoochie", "hotel", "hoser", "eddy", "ellis", "eldiablo", "kingrich", "mudvayne", "motown", "mp8o6d", "wife", "vipergts", "italiano", "innocent", "2055", "2211", "beavers", "bloke", "blade1", "yamato", "zooropa", "yqlgr667", "050505", "zxcvbnm1", "zw6syj", "suckcock", "tango1", "swing", "stern", "stephens", "swampy", "susanna", "tammie", "445566", "333666", "380zliki", "sexpot", "sexylady", "sixtynin", "sickboy", "spiffy", "sleeping", "skylark", "sparkles", "slam", "pintail", "phreak", "places", "teller", "timtim", "tires", "thighs", "left", "latex", "llamas", "letsdoit", "lkjhg", "landmark", "letters", "lizzard", "marlins", "marauder", "metal1", "manu", "register", "righton", "1127", "alain", "alcat", "amigo", "basebal1", "azertyui", "attract", "azrael", "hamper", "gotenks", "golfgti", "gutter", "hawkwind", "h2slca", "harman", "grace1", "6chid8", "789654", "canine", "casio", "cazzo", "chamber", "cbr900", "cabrio", "calypso", "capetown", "feline", "flathead", "fisherma", "flipmode", "fungus", "goal", "g9zns4", "full", "giggle", "gabriel1", "fuck123", "saffron", "dogmeat", "dreamcas", "dirtydog", "dunlop", "douche", "dresden", "dickdick", "destiny1", "pappy", "oaktree", "lydia", "luft4", "puta", "prayer", "ramada", "trumpet1", "vcradq", "tulip", "tracy71", "tycoon", "aaaaaaa1", "conquest", "click", "chitown", "corps", "creepers", "constant", "couples", "code", "cornhole", "danman", "dada", "density", "d9ebk7", "cummins", "darth", "cute", "nash", "nirvana1", "nixon", "norbert", "nestle", "brenda1", "bonanza", "bundy", "buddies", "hotspur", "heavy", "horror", "hufmqw", "electro", "erasure", "enough", "elisabet", "etvww4", "ewyuza", "eric1", "kinder", "kenken", "kismet", "klaatu", "musician", "milamber", "willi", "waiting", "isacs155", "igor", "1million", "1letmein", "x35v8l", "yogi", "ywvxpz", "xngwoj", "zippy1", "020202", "****", "stonewal", "sweeney", "story", "sentry", "sexsexsex", "spence", "sonysony", "smirnoff", "star12", "solace", "sledge", "states", "snyder", "star1", "paxton", "pentagon", "pkxe62", "pilot1", "pommes", "paulpaul", "plants", "tical", "tictac", "toes", "lighthou", "lemans", "kubrick", "letmein22", "letmesee", "jys6wz", "jonesy", "jjjjjj1", "jigga", "joelle", "mate", "merchant", "redstorm", "riley1", "rosa", "relief", "14141414", "1126", "allison1", "badboy1", "asthma", "auggie", "basement", "hartley", "hartford", "hardwood", "gumbo", "616913", "57np39", "56qhxs", "4mnveh", "cake", "forbes", "fatluvr69", "fqkw5m", "fidelity", "feathers", "fresno", "godiva", "gecko", "gladys", "gibson1", "gogators", "fridge", "general1", "saxman", "rowing", "sammys", "scotts", "scout1", "sasasa", "samoht", "dragon69", "ducky", "dragonball", "driller", "p3wqaw", "nurse", "papillon", "oneone", "openit", "optimist", "longshot", "portia", "rapier", "pussy2", "ralphie", "tuxedo", "ulrike", "undertow", "trenton", "copenhag", "come", "delldell", "culinary", "deltas", "mytime", "nicky", "nickie", "noname", "noles1", "bucker", "bopper", "bullock", "burnout", "bryce", "hedges", "ibilltes", "hihje863", "hitter", "ekim", "espana", "eatme69", "elpaso", "envelope", "express1", "eeeeee1", "eatme1", "karaoke", "kara", "mustang5", "misses", "wellingt", "willem", "waterski", "webcam", "jasons", "infinite", "iloveyou!", "jakarta", "belair", "bigdad", "beerme", "yoshi", "yinyang", "zimmer", "x24ik3", "063dyjuy", "0000007", "ztmfcq", "stopit", "stooges", "survival", "stockton", "symow8", "strato", "2hot4u", "ship", "simons", "skins", "shakes", "sex1", "shield", "snacks", "softtail", "slimed123", "pizzaman", "pipe", "pitt", "pathetic", "pinto", "tigercat", "tonton", "lager", "lizzy", "juju", "john123", "jennings", "josiah", "jesse1", "jordon", "jingles", "martian", "mario1", "rootedit", "rochard", "redwine", "requiem", "riverrat", "rats", "1117", "1014", "1205", "althea", "allie", "amor", "amiga", "alpina", "alert", "atreides", "banana1", "bahamut", "hart", "golfman", "happines", "7uftyx", "5432", "5353", "5151", "4747", "byron", "chatham", "chadwick", "cherie", "foxfire", "ffvdj474", "freaked", "foreskin", "gayboy", "gggggg1", "glenda", "gameover", "glitter", "funny1", "scoobydoo", "scroll", "rudolph", "saddle", "saxophon", "dingbat", "digimon", "omicron", "parsons", "ohio", "panda1", "loloxx", "macintos", "lululu", "lollypop", "racer1", "queen1", "qwertzui", "prick", "upnfmc", "tyrant", "trout1", "9skw5g", "aceman", "adelaide", "acls2h", "aaabbb", "acapulco", "aggie", "comcast", "craft", "crissy", "cloudy", "cq2kph", "custer", "d6o8pm", "cybersex", "davecole", "darian", "crumbs", "daisey", "davedave", "dasani", "needle", "mzepab", "myporn", "narnia", "nineteen", "booger1", "bravo1", "budgie", "btnjey", "highlander", "hotel6", "humbug", "edwin", "ewtosi", "kristin1", "kobe", "knuckles", "keith1", "katarina", "muff", "muschi", "montana1", "wingchun", "wiggle", "whatthe", "walking", "watching", "vette1", "vols", "virago", "intj3a", "ishmael", "intern", "jachin", "illmatic", "199999", "2010", "beck", "blender", "bigpenis", "bengal", "blue1234", "your", "zaqxsw", "xray", "xxxxxxx1", "zebras", "yanks", "worlds", "tadpole", "stripes", "svetlana", "3737", "4343", "3728", "4444444", "368ejhih", "solar", "sonne", "smalls", "sniffer", "sonata", "squirts", "pitcher", "playstation", "pktmxr", "pescator", "points", "texaco", "lesbos", "lilian", "l8v53x", "jo9k2jw2", "jimbeam", "josie", "jimi", "jupiter2", "jurassic", "marines1", "maya", "rocket1", "ringer", "14725836", "12345679", "1219", "123098", "1233", "alessand", "althor", "angelika", "arch", "armando", "alpha123", "basher", "barefeet", "balboa", "bbbbb1", "banks", "badabing", "harriet", "gopack", "golfnut", "gsxr1000", "gregory1", "766rglqy", "8520", "753159", "8dihc6", "69camaro", "666777", "cheeba", "chino", "calendar", "cheeky", "camel1", "fishcake", "falling", "flubber", "giuseppe", "gianni", "gloves", "gnasher23", "frisbee", "fuzzy1", "fuzzball", "sauce", "save13tx", "schatz", "russell1", "sandra1", "scrotum", "scumbag", "sabre", "samdog", "dripping", "dragon12", "dragster", "paige", "orwell", "mainland", "lunatic", "lonnie", "lotion", "maine", "maddux", "qn632o", "poophead", "rapper", "porn4life", "producer", "rapunzel", "tracks", "velocity", "vanessa1", "ulrich", "trueblue", "vampire1", "abacus", "902100", "crispy", "corky", "crane", "chooch", "d6wnro", "cutie", "deal", "dabulls", "dehpye", "navyseal", "njqcw4", "nownow", "nigger1", "nightowl", "nonenone", "nightmar", "bustle", "buddy2", "boingo", "bugman", "bulletin", "bosshog", "bowie", "hybrid", "hillside", "hilltop", "hotlegs", "honesty", "hzze929b", "hhhhh1", "hellohel", "eloise", "evilone", "edgewise", "e5pftu", "eded", "embalmer", "excalibur", "elefant", "kenzie", "karl", "karin", "killah", "kleenex", "mouses", "mounta1n", "motors", "mutley", "muffdive", "vivitron", "winfield", "wednesday", "w00t88", "iloveit", "jarjar", "incest", "indycar", "17171717", "1664", "17011701", "222777", "2663", "beelch", "benben", "yitbos", "yyyyy1", "yasmin", "zapata", "zzzzz1", "stooge", "tangerin", "taztaz", "stewart1", "summer69", "sweetness", "system1", "surveyor", "stirling", "3qvqod", "3way", "456321", "sizzle", "simhrq", "shrink", "shawnee", "someday", "sparty", "ssptx452", "sphere", "spark", "slammed", "sober", "persian", "peppers", "ploppy", "pn5jvw", "poobear", "pianos", "plaster", "testme", "tiff", "thriller", "larissa", "lennox", "jewell", "master12", "messier", "rockey", "1229", "1217", "1478", "1009", "anastasi", "almighty", "amonra", "aragon", "argentin", "albino", "azazel", "grinder", "6uldv8", "83y6pv", "8888888", "4tlved", "515051", "carsten", "changes", "flanders", "flyers88", "ffffff1", "firehawk", "foreman", "firedog", "flashman", "ggggg1", "gerber", "godspeed", "galway", "giveitup", "funtimes", "gohan", "giveme", "geryfe", "frenchie", "sayang", "rudeboy", "savanna", "sandals", "devine", "dougal", "drag0n", "dga9la", "disaster", "desktop", "only", "onlyone", "otter", "pandas", "mafia", "lombard", "luckys", "lovejoy", "lovelife", "manders", "product", "qqh92r", "qcmfd454", "pork", "radar1", "punani", "ptbdhw", "turtles", "undertaker", "trs8f7", "tramp", "ugejvp", "abba", "911turbo", "acdc", "abcd123", "clever", "corina", "cristian", "create", "crash1", "colony", "crosby", "delboy", "daniele", "davinci", "daughter", "notebook", "niki", "nitrox", "borabora", "bonzai", "budd", "brisbane", "hotter", "heeled", "heroes", "hooyah", "hotgirl", "i62gbq", "horse1", "hills", "hpk2qc", "epvjb6", "echo", "korean", "kristie", "mnbvc", "mohammad", "mind", "mommy1", "munster", "wade", "wiccan", "wanted", "jacket", "2369", "bettyboo", "blondy", "bismark", "beanbag", "bjhgfi", "blackice", "yvtte545", "ynot", "yess", "zlzfrh", "wolvie", "007bond", "******", "tailgate", "tanya1", "sxhq65", "stinky1", "3234412", "3ki42x", "seville", "shimmer", "sheryl", "sienna", "shitshit", "skillet", "seaman", "sooners1", "solaris", "smartass", "pastor", "pasta", "pedros", "pennywis", "pfloyd", "tobydog", "thetruth", "lethal", "letme1n", "leland", "jenifer", "mario66", "micky", "rocky2", "rewq", "ripped", "reindeer", "1128", "1207", "1104", "1432", "aprilia", "allstate", "alyson", "bagels", "basic", "baggies", "barb", "barrage", "greatest", "gomez", "guru", "guard", "72d5tn", "606060", "4wcqjn", "caldwell", "chance1", "catalog", "faust", "film", "flange", "fran", "fartman", "geil", "gbhcf2", "fussball", "glen", "fuaqz4", "gameboy", "garnet", "geneviev", "rotary", "seahawk", "russel", "saab", "seal", "samadams", "devlt4", "ditto", "drevil", "drinker", "deuce", "dipstick", "donut", "octopus", "ottawa", "losangel", "loverman", "porky", "q9umoz", "rapture", "pump", "pussy4me", "university", "triplex", "ue8fpw", "trent", "trophy", "turbos", "troubles", "agent", "aaa340", "churchil", "crazyman", "consult", "creepy", "craven", "class", "cutiepie", "ddddd1", "dejavu", "cuxldv", "nettie", "nbvibt", "nikon", "niko", "norwood", "nascar1", "nolan", "bubba2", "boobear", "boogers", "buff", "bullwink", "bully", "bulldawg", "horsemen", "escalade", "editor", "eagle2", "dynamic", "ella", "efyreg", "edition", "kidney", "minnesot", "mogwai", "morrow", "msnxbi", "moonlight", "mwq6qlzo", "wars", "werder", "verygood", "voodoo1", "wheel", "iiiiii1", "159951", "1624", "1911a1", "2244", "bellagio", "bedlam", "belkin", "bill1", "woodrow", "xirt2k", "worship", "??????", "tanaka", "swift", "susieq", "sundown", "sukebe", "tales", "swifty", "2fast4u", "senate", "sexe", "sickness", "shroom", "shaun", "seaweed", "skeeter1", "status", "snicker", "sorrow", "spanky1", "spook", "patti", "phaedrus", "pilots", "pinch", "peddler", "theo", "thumper1", "tessie", "tiger7", "tmjxn151", "thematri", "l2g7k3", "letmeinn", "lazy", "jeffjeff", "joan", "johnmish", "mantra", "mariana", "mike69", "marshal", "mart", "mazda6", "riptide", "robots", "rental", "1107", "1130", "142857", "11001001", "1134", "armored", "alvin", "alec", "allnight", "alright", "amatuers", "bartok", "attorney", "astral", "baboon", "bahamas", "balls1", "bassoon", "hcleeb", "happyman", "granite", "graywolf", "golf1", "gomets", "8vjzus", "7890", "789123", "8uiazp", "5757", "474jdvff", "551scasi", "50cent", "camaro1", "cherry1", "chemist", "final", "firenze", "fishtank", "farrell", "freewill", "glendale", "frogfrog", "gerhardt", "ganesh", "same", "scirocco", "devilman", "doodles", "dinger", "okinawa", "olympic", "nursing", "orpheus", "ohmygod", "paisley", "pallmall", "null", "lounge", "lunchbox", "manhatta", "mahalo", "mandarin", "qwqwqw", "qguvyt", "pxx3eftp", "president", "rambler", "puzzle", "poppy1", "turk182", "trotter", "vdlxuc", "trish", "tugboat", "valiant", "tracie", "uwrl7c", "chris123", "coaster", "cmfnpu", "decimal", "debbie1", "dandy", "daedalus", "dede", "natasha1", "nissan1", "nancy123", "nevermin", "napalm", "newcastle", "boats", "branden", "britt", "bonghit", "hester", "ibxnsm", "hhhhhh1", "holger", "durham", "edmonton", "erwin", "equinox", "dvader", "kimmy", "knulla", "mustafa", "monsoon", "mistral", "morgana", "monica1", "mojave", "month", "monterey", "mrbill", "vkaxcs", "victor1", "wacker", "wendell", "violator", "vfdhif", "wilson1", "wavpzt", "verena", "wildstar", "winter99", "iqzzt580", "jarrod", "imback", "1914", "19741974", "1monkey", "1q2w3e4r5t", "2500", "2255", "blank", "bigshow", "bigbucks", "blackcoc", "zoomer", "wtcacq", "wobble", "xmen", "xjznq5", "yesterda", "yhwnqc", "zzzxxx", "streak", "393939", "2fchbg", "skinhead", "skilled", "shakira", "shaft", "shadow12", "seaside", "sigrid", "sinful", "silicon", "smk7366", "snapshot", "sniper1", "soccer11", "staff", "slap", "smutty", "peepers", "pleasant", "plokij", "pdiddy", "pimpdaddy", "thrust", "terran", "topaz", "today1", "lionhear", "littlema", "lauren1", "lincoln1", "lgnu9d", "laughing", "juneau", "methos", "medina", "merlyn", "rogue1", "romulus", "redshift", "1202", "1469", "12locked", "arizona1", "alfarome", "al9agd", "aol123", "altec", "apollo1", "arse", "baker1", "bbb747", "bach", "axeman", "astro1", "hawthorn", "goodfell", "hawks1", "gstring", "hannes", "8543852", "868686", "4ng62t", "554uzpad", "5401", "567890", "5232", "catfood", "frame", "flow", "fire1", "flipflop", "fffff1", "fozzie", "fluff", "garrison", "fzappa", "furious", "round", "rustydog", "sandberg", "scarab", "satin", "ruger", "samsung1", "destin", "diablo2", "dreamer1", "detectiv", "dominick", "doqvq3", "drywall", "paladin1", "papabear", "offroad", "panasonic", "nyyankee", "luetdi", "qcfmtz", "pyf8ah", "puddles", "privacy", "rainer", "pussyeat", "ralph1", "princeto", "trivia", "trewq", "tri5a3", "advent", "9898", "agyvorc", "clarkie", "coach1", "courier", "contest", "christo", "corinna", "chowder", "concept", "climbing", "cyzkhw", "davidb", "dad2ownu", "days", "daredevi", "de7mdf", "nose", "necklace", "nazgul", "booboo1", "broad", "bonzo", "brenna", "boot", "butch1", "huskers1", "hgfdsa", "hornyman", "elmer", "elektra", "england1", "elodie", "kermit1", "knife", "kaboom", "minute", "modern", "motherfucker", "morten", "mocha", "monday1", "morgoth", "ward", "weewee", "weenie", "walters", "vorlon", "website", "wahoo", "ilovegod", "insider", "jayman", "1911", "1dallas", "1900", "1ranger", "201jedlz", "2501", "1qaz", "bertram", "bignuts", "bigbad", "beebee", "billows", "belize", "bebe", "wvj5np", "wu4etd", "yamaha1", "wrinkle5", "zebra1", "yankee1", "zoomzoom", "09876543", "0311", "?????", "stjabn", "tainted", "3tmnej", "shoot", "skooter", "skelter", "sixteen", "starlite", "smack", "spice1", "stacey1", "smithy", "perrin", "pollux", "peternorth", "pixie", "paulina", "piston", "pick", "poets", "pine", "toons", "tooth", "topspin", "kugm7b", "legends", "jeepjeep", "juliana", "joystick", "junkmail", "jojojojo", "jonboy", "judge", "midland", "meteor", "mccabe", "matter", "mayfair", "meeting", "merrill", "raul", "riches", "reznor", "rockrock", "reboot", "reject", "robyn", "renee1", "roadway", "rasta220", "1411", "1478963", "1019", "archery", "allman", "andyandy", "barks", "bagpuss", "auckland", "gooseman", "hazmat", "gucci", "guns", "grammy", "happydog", "greek", "7kbe9d", "7676", "6bjvpe", "5lyedn", "5858", "5291", "charlie2", "chas", "c7lrwu", "candys", "chateau", "ccccc1", "cardinals", "fear", "fihdfv", "fortune12", "gocats", "gaelic", "fwsadn", "godboy", "gldmeo", "fx3tuo", "fubar1", "garland", "generals", "gforce", "rxmtkp", "rulz", "sairam", "dunhill", "division", "dogggg", "detect", "details", "doll", "drinks", "ozlq6qwm", "ov3ajy", "lockout", "makayla", "macgyver", "mallorca", "loves", "prima", "pvjegu", "qhxbij", "raphael", "prelude1", "totoro", "tusymo", "trousers", "tunnel", "valeria", "tulane", "turtle1", "tracy1", "aerosmit", "abbey1", "address", "clticic", "clueless", "cooper1", "comets", "collect", "corbin", "delpiero", "derick", "cyprus", "dante1", "dave1", "nounours", "neal", "nexus6", "nero", "nogard", "norfolk", "brent1", "booyah", "bootleg", "buckaroo", "bulls23", "bulls1", "booper", "heretic", "icecube", "hellno", "hounds", "honeydew", "hooters1", "hoes", "howie", "hevnm4", "hugohugo", "eighty", "epson", "evangeli", "eeeee1", "eyphed"]);

function b64urlEncode(bytes) {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64urlDecode(str) {
  const b64 = String(str).replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

function validPassword(pw) {
  if (typeof pw !== "string" || pw.length < PASSWORD_MIN_LEN || pw.length > PASSWORD_MAX_LEN) return false;
  // P1-5：弱密码黑名单 + 明显模式（纯数字、同一字符重复、常见键盘序列）。
  const lower = pw.toLowerCase();
  if (WEAK_PASSWORDS.has(pw) || WEAK_PASSWORDS.has(lower)) return false;
  if (/^\d+$/.test(pw)) return false;
  if (/^(.)\1+$/.test(pw)) return false;
  if (/^(qwerty|asdfgh|zxcvbn|12345678|password|letmein|iloveyou|admin123|drawvox)/.test(lower)) return false;
  return true;
}

async function hashPassword(password) {
  const salt = new Uint8Array(PBKDF2_SALT_BYTES);
  crypto.getRandomValues(salt);
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: PBKDF2_ITERATIONS, hash: "SHA-256" }, key, 256);
  return `pbkdf2$${PBKDF2_ITERATIONS}$${b64urlEncode(salt)}$${b64urlEncode(new Uint8Array(bits))}`;
}

async function verifyPassword(password, stored) {
  try {
    const parts = String(stored).split("$");
    if (parts.length !== 4 || parts[0] !== "pbkdf2") return false;
    const iterations = parseInt(parts[1], 10);
    if (!iterations || iterations <= 0) return false;
    const salt = b64urlDecode(parts[2]);
    const expected = b64urlDecode(parts[3]);
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
    const bits = await crypto.subtle.deriveBits(
      { name: "PBKDF2", salt, iterations, hash: "SHA-256" }, key, expected.length * 8);
    const got = new Uint8Array(bits);
    if (got.length !== expected.length) return false;
    // 恒定时间比较：按位或累积，不提前退出。
    let diff = 0;
    for (let i = 0; i < expected.length; i++) diff |= got[i] ^ expected[i];
    return diff === 0;
  } catch { return false; }
}

const newId = () => crypto.randomUUID();
const now = () => Date.now();

function sessionCookie(token, maxAgeSec) {
  return `dv_session=${token}; Domain=.drawvox.com; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSec}`;
}

function readSessionToken(request) {
  const cookie = request.headers.get("Cookie") || "";
  const m = cookie.match(/(?:^|;\s*)dv_session=([^;]+)/);
  return m ? m[1] : null;
}

async function getSessionUser(env, request) {
  const token = readSessionToken(request);
  if (!token) return null;
  const id = await sha256Hex(token);
  const row = await env.DB.prepare(
    `SELECT s.expires_at AS expires_at, u.id AS user_id, u.email AS email,
            u.display_name AS display_name,
            (u.password_hash IS NOT NULL) AS has_password,
            (u.google_sub IS NOT NULL) AS google_linked
       FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?`
  ).bind(id).first();
  if (!row || row.expires_at < now()) return null;
  return {
    id: row.user_id,
    email: row.email,
    display_name: row.display_name ?? null,
    has_password: !!row.has_password,
    google_linked: !!row.google_linked,
  };
}

async function countCodes(env, where, params, sinceMs) {
  const row = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM auth_codes WHERE ${where} AND created_at > ?`
  ).bind(...params, sinceMs).first();
  return row ? row.n : 0;
}

// ---- 通用发信（Resend，2026-11-12）：不产生验证码的通知类邮件
// （注册提醒、新设备提醒、额度告警）。失败只记日志，绝不阻塞主流程；
// 发信本身不计入 auth_codes 的 90/天额度。
async function sendEmail(env, { to, subject, text }) {
  if (!env.RESEND_API_KEY) { console.log("sendEmail skipped: RESEND_API_KEY missing"); return false; }
  try {
    const resp = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({ from: "DrawVox <login@drawvox.com>", to: [to], subject, text }),
    });
    if (!resp.ok) { console.log(`sendEmail failed http ${resp.status} to ${to}`); return false; }
    return true;
  } catch (e) {
    console.log(`sendEmail error: ${e && e.message}`);
    return false;
  }
}

// ---- meta kv（0012 迁移）：每日只发一次的标记、cron 守卫 ----
async function metaGet(env, key) {
  const row = await env.DB.prepare(`SELECT value FROM meta WHERE key = ?`).bind(key).first();
  return row ? row.value : null;
}

async function metaSet(env, key, value) {
  const t = now();
  await env.DB.prepare(
    `INSERT INTO meta (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).bind(key, String(value), t).run();
}

// ---- Turnstile（P0-1 / P0-3 / P1-5）----
// TURNSTILE_SECRET_KEY 与 TURNSTILE_SITE_KEY 都配好时才强制验证；
// 任一缺失都跳过（keys 缺失不得破坏注册流程）。
async function verifyTurnstile(env, token, ip) {
  if (!env.TURNSTILE_SECRET_KEY || !TURNSTILE_SITE_KEY) return { ok: true, skipped: true };
  if (!token || typeof token !== "string") return { ok: false, error: "turnstile_required" };
  try {
    const resp = await fetch(TURNSTILE_VERIFY_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ secret: env.TURNSTILE_SECRET_KEY, response: token, remoteip: ip || "" }),
    });
    const data = await resp.json().catch(() => ({}));
    return data.success ? { ok: true } : { ok: false, error: "turnstile_failed" };
  } catch {
    return { ok: false, error: "turnstile_failed" };
  }
}

function clientIp(request) {
  return request.headers.get("CF-Connecting-IP") || "unknown";
}

function clientUA(request) {
  const ua = request.headers.get("User-Agent") || "";
  return ua.slice(0, 200);
}

// ---- 新设备登录提醒（P2-7）：用户已有会话、且没有任何一个会话的
// (ip, user_agent) 与本次一致时，视为新设备。首次登录（无旧会话）不提醒。
async function isNewDevice(env, userId, ip, ua) {
  const row = await env.DB.prepare(
    `SELECT (SELECT COUNT(*) FROM sessions WHERE user_id = ?) AS total,
            (SELECT COUNT(*) FROM sessions WHERE user_id = ? AND ip = ? AND user_agent = ?) AS same`
  ).bind(userId, userId, ip, ua).first();
  return !!row && row.total > 0 && row.same === 0;
}

async function alertNewDevice(env, user, ip, ua) {
  await sendEmail(env, {
    to: user.email,
    subject: "New sign-in to your DrawVox account",
    text: `A new device just signed in to your DrawVox account (${user.email}).\n` +
      `Time: ${new Date(now()).toISOString()}\nIP: ${ip}\nDevice: ${ua || "unknown"}\n` +
      `If this wasn't you, change your password and use "Sign out all devices" in Settings.`,
  });
}

// 发验证码的内部实现：Turnstile → 限流 → 写库 → Resend 发信。purpose 为
// 'login' 或 'reset'。限流（2026-11-12 安全修复后）：
//   同邮箱 60 秒冷却 + 每小时 5 次（按 purpose 分开计数）；
//   同 IP 每小时 3 次（按 purpose 分开）+ 每天 10 次（所有 purpose 合计）；
//   全站每天 90 次。当天发码到 70 封时给 support@drawvox.com 发提醒（每天一次）。
async function issueCode(env, { email, ip, purpose, subject, text, turnstileToken, skipTurnstile }) {
  const t = now();

  // Turnstile（已配密钥时必填；未配时跳过，不破坏流程）。
  if (!skipTurnstile) {
    const ts = await verifyTurnstile(env, turnstileToken, ip);
    if (!ts.ok) return { data: { error: ts.error }, status: ts.error === "turnstile_required" ? 429 : 400 };
  }

  // 限流（先查后写，超限直接 429）
  if (await countCodes(env, "email = ? AND purpose = ?", [email, purpose], t - 60 * 1000) >= 1)
    return { data: { error: "rate_limited", retry_after_sec: 60 }, status: 429 };
  if (await countCodes(env, "email = ? AND purpose = ?", [email, purpose], t - 3600 * 1000) >= 5)
    return { data: { error: "rate_limited", retry_after_sec: 3600 }, status: 429 };
  if (await countCodes(env, "ip = ? AND purpose = ?", [ip, purpose], t - 3600 * 1000) >= 3)
    return { data: { error: "rate_limited", retry_after_sec: 3600 }, status: 429 };
  if (await countCodes(env, "ip = ?", [ip], t - 24 * 3600 * 1000) >= 10)
    return { data: { error: "rate_limited", retry_after_sec: 86400 }, status: 429 };
  const todayCount = await countCodes(env, "1 = 1", [], t - 24 * 3600 * 1000);
  if (todayCount >= 90)
    return { data: { error: "daily_cap_reached" }, status: 429 };

  const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, "0");
  const codeHash = await sha256Hex(`${code}:${email}`);
  await env.DB.prepare(
    `INSERT INTO auth_codes (id, email, code_hash, ip, created_at, expires_at, purpose)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).bind(newId(), email, codeHash, ip, t, t + CODE_TTL_MS, purpose).run();

  // 当天发码到 70 封时提醒 support（每天只发一次；提醒邮件本身不计入 90 额度）。
  if (todayCount + 1 >= 70) {
    const dayKey = `email_alert_70_${new Date(t).toISOString().slice(0, 10)}`;
    if (!(await metaGet(env, dayKey))) {
      await metaSet(env, dayKey, String(t));
      await sendEmail(env, {
        to: "support@drawvox.com",
        subject: "DrawVox email budget: 70 codes sent today",
        text: `DrawVox has sent ${todayCount + 1} verification codes today (daily cap 90, Resend free tier 100/day). ` +
          `If sign-in emails start failing, consider upgrading Resend or raising the cap.`,
      });
    }
  }

  if (!env.RESEND_API_KEY) {
    return { data: { error: "email_not_configured" }, status: 503 };
  }
  const sent = await sendEmail(env, { to: email, subject, text: text(code) });
  if (!sent) return { data: { error: "email_send_failed" }, status: 502 };
  return { data: { ok: true, expires_in_sec: CODE_TTL_MS / 1000 }, status: 200 };
}

const LOGIN_CODE_SUBJECT = "Your DrawVox sign-in code";
const loginCodeText = (code) =>
  `Your DrawVox sign-in code is ${code}. It expires in 10 minutes.\nIf you didn't request this, you can ignore this email.`;
const RESET_CODE_SUBJECT = "Your DrawVox password reset code";
const resetCodeText = (code) =>
  `Your DrawVox password reset code is ${code}. It expires in 10 minutes and is only for resetting your password.\nIf you didn't request this, you can ignore this email.`;

async function requestCode(request, env, purpose = "login") {
  let body;
  try { body = await request.json(); } catch { return { data: { error: "bad_json" }, status: 400 }; }
  const email = String(body.email || "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 254) {
    return { data: { error: "invalid_email" }, status: 400 };
  }
  const ip = clientIp(request);
  return issueCode(env, {
    email, ip, purpose,
    subject: purpose === "reset" ? RESET_CODE_SUBJECT : LOGIN_CODE_SUBJECT,
    text: purpose === "reset" ? resetCodeText : loginCodeText,
    turnstileToken: body.turnstile_token,
  });
}

function validEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) && email.length <= 254;
}

// 发一个与 verifyCode 完全相同形状的会话（随机 token → 只存哈希 → Set-Cookie）。
// 附带记下登录 IP 与 User-Agent（P2-7：新设备提醒 + 会话列表）。
async function issueSession(env, userId, request) {
  const token = randomToken();
  const tokenHash = await sha256Hex(token);
  const t = now();
  await env.DB.prepare(
    `INSERT INTO sessions (id, user_id, created_at, expires_at, last_seen_at, ip, user_agent) VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).bind(tokenHash, userId, t, t + SESSION_TTL_MS, t,
    request ? clientIp(request) : null, request ? clientUA(request) : null).run();
  return { token, headers: { "Set-Cookie": sessionCookie(token, SESSION_TTL_MS / 1000) } };
}

async function countLoginAttempts(env, field, value, sinceMs) {
  const row = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM login_attempts WHERE ${field} = ? AND created_at > ?`
  ).bind(value, sinceMs).first();
  return row ? row.n : 0;
}

// P1-5：IP+邮箱组合计数——同一邮箱在不同 IP 的失败互不影响，防攻击者反锁受害者。
async function countLoginAttemptsPair(env, email, ip, sinceMs) {
  const row = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM login_attempts WHERE email = ? AND ip = ? AND created_at > ?`
  ).bind(email, ip, sinceMs).first();
  return row ? row.n : 0;
}

async function recordLoginAttempt(env, email, ip) {
  await env.DB.prepare(
    `INSERT INTO login_attempts (id, email, ip, created_at) VALUES (?, ?, ?, ?)`
  ).bind(newId(), email, ip, now()).run();
}

// POST /api/auth/register {email, password, turnstile_token}
// 建用户（不赠分），然后发一封登录验证码；不自动登录，前端随后走
// 现有的 /api/auth/verify 完成登录。赠分移到验证码验证通过的那一刻（P0-1）。
// 已存在邮箱返回 200 ok（不是 409）+ 给邮箱主人发提醒（P0-1/P1-4）：
// 响应体与成功注册完全一致，不泄露邮箱是否注册。
async function registerWithPassword(request, env) {
  let body;
  try { body = await request.json(); } catch { return { data: { error: "bad_json" }, status: 400 }; }
  const email = String(body.email || "").trim().toLowerCase();
  const password = body.password;
  if (!validEmail(email)) return { data: { error: "invalid_email" }, status: 400 };
  if (!validPassword(password)) return { data: { error: "invalid_password" }, status: 400 };

  const ip = clientIp(request);
  // Turnstile（已配密钥时必填；未配时跳过。注册端点验一次，发码时不再重复验）。
  const ts = await verifyTurnstile(env, body.turnstile_token, ip);
  if (!ts.ok) return { data: { error: ts.error }, status: ts.error === "turnstile_required" ? 429 : 400 };

  // P0-1：每 IP 每天最多注册 3 个账号（UTC 自然日）。
  const dayStart = new Date();
  dayStart.setUTCHours(0, 0, 0, 0);
  const regToday = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM users WHERE register_ip = ? AND created_at >= ?`
  ).bind(ip, dayStart.getTime()).first();
  if (regToday && regToday.n >= 3) return { data: { error: "rate_limited" }, status: 429 };

  // P2-1：管理员邮箱绝不允许经注册改动（该账号已存在、Perez 每天登录）。
  // 即使哪天库里没了这行，注册也只发提醒、不建号、不发验证码。
  if (email === adminEmail(env)) {
    await sendEmail(env, {
      to: email,
      subject: "Someone tried to register with your DrawVox admin email",
      text: `Someone tried to register a DrawVox account with ${email}, which is the admin address. ` +
        `No account was created or changed. If this was you, sign in with your existing account.`,
    });
    return { data: { ok: true, email }, status: 200 };
  }

  const existing = await env.DB.prepare(`SELECT id FROM users WHERE email = ?`).bind(email).first();
  if (existing) {
    // 已存在：只给主人发提醒（60 秒内只发一次，防提醒邮件轰炸），响应与成功注册一致。
    const recent = await countCodes(env, "email = ? AND purpose = ?", [email, "login"], now() - 60 * 1000);
    if (recent < 1) {
      await sendEmail(env, {
        to: email,
        subject: "Someone tried to register with your DrawVox email",
        text: `Someone tried to register a DrawVox account with ${email}. ` +
          `You already have an account — sign in with an email code or your password instead. ` +
          `If this wasn't you, you can ignore this email.`,
      });
    }
    return { data: { ok: true, email }, status: 200 };
  }

  // 建号，不赠分（P0-1：发码失败分也不留下；邮箱验证通过时才入账 beta_grant）。
  const user = { id: newId(), email };
  const t0 = now();
  const passwordHash = await hashPassword(password);
  await env.DB.prepare(
    `INSERT INTO users (id, email, password_hash, register_ip, created_at) VALUES (?, ?, ?, ?, ?)`
  ).bind(user.id, email, passwordHash, ip, t0).run();

  const sent = await issueCode(env, {
    email, ip, purpose: "login", subject: LOGIN_CODE_SUBJECT, text: loginCodeText, skipTurnstile: true,
  });
  if (!sent.data.ok) return sent;
  return { data: { ok: true, email }, status: 200 };
}

// POST /api/auth/login {email, password, turnstile_token}
// 失败一律返回 invalid_credentials（不泄露邮箱是否存在、是否设过密码，P1-4）。
// 限流按 IP+邮箱组合计数（P1-5：同一对 (email, ip) 每小时 10 次，防反锁受害者；
// 同 IP 每小时 20 次防撞库）。同一组合连续失败 5 次后，后续尝试必须过 Turnstile。
async function loginWithPassword(request, env) {
  let body;
  try { body = await request.json(); } catch { return { data: { error: "bad_json" }, status: 400 }; }
  const email = String(body.email || "").trim().toLowerCase();
  const password = body.password;
  const ip = clientIp(request);
  const t = now();
  if (!validEmail(email) || typeof password !== "string" || password.length === 0) {
    return { data: { error: "invalid_credentials" }, status: 400 };
  }

  // 限流先于查库：真假邮箱走同一条路径，不通过 429/400 的区别泄露存在性。
  if (await countLoginAttemptsPair(env, email, ip, t - 3600 * 1000) >= 10)
    return { data: { error: "rate_limited", retry_after_sec: 3600 }, status: 429 };
  if (await countLoginAttempts(env, "ip", ip, t - 3600 * 1000) >= 20)
    return { data: { error: "rate_limited", retry_after_sec: 3600 }, status: 429 };

  // 同一 (email, ip) 连续 5 次失败后，要求 Turnstile（P1-5）。
  const fails = await countLoginAttemptsPair(env, email, ip, t - 3600 * 1000);
  if (fails >= 5) {
    const ts = await verifyTurnstile(env, body.turnstile_token, ip);
    if (!ts.ok) return { data: { error: ts.error }, status: ts.error === "turnstile_required" ? 429 : 400 };
  }

  const user = await env.DB.prepare(
    `SELECT id, email, password_hash FROM users WHERE email = ?`
  ).bind(email).first();
  if (!user || !user.password_hash || !(await verifyPassword(password, user.password_hash))) {
    await recordLoginAttempt(env, email, ip);
    return { data: { error: "invalid_credentials" }, status: 400 };
  }

  const newDevice = await isNewDevice(env, user.id, ip, clientUA(request));
  const s = await issueSession(env, user.id, request);
  if (newDevice) await alertNewDevice(env, user, ip, clientUA(request));
  return {
    data: { ok: true, user: { id: user.id, email: user.email } },
    status: 200,
    headers: s.headers,
  };
}

// POST /api/auth/request-reset {email}
// 查无此用户也返回 ok（不泄露邮箱是否注册）；只给已注册用户发重置码。
async function requestReset(request, env) {
  let body;
  try { body = await request.json(); } catch { return { data: { error: "bad_json" }, status: 400 }; }
  const email = String(body.email || "").trim().toLowerCase();
  if (!validEmail(email)) return { data: { ok: true }, status: 200 };
  const user = await env.DB.prepare(`SELECT id FROM users WHERE email = ?`).bind(email).first();
  if (!user) return { data: { ok: true }, status: 200 };
  const ip = clientIp(request);
  return issueCode(env, {
    email, ip, purpose: "reset", subject: RESET_CODE_SUBJECT, text: resetCodeText,
    turnstileToken: body.turnstile_token,
  });
}

// POST /api/auth/reset-password {email, code, new_password}
// 只认 purpose='reset' 的码；成功后改密码、烧码、清掉该用户全部会话、
// 再发一个新会话（旧设备全部强制重登）。
async function resetPassword(request, env) {
  let body;
  try { body = await request.json(); } catch { return { data: { error: "bad_json" }, status: 400 }; }
  const email = String(body.email || "").trim().toLowerCase();
  const code = String(body.code || "").trim();
  const newPassword = body.new_password;
  if (!validEmail(email) || !/^\d{6}$/.test(code)) return { data: { error: "invalid_input" }, status: 400 };
  if (!validPassword(newPassword)) return { data: { error: "invalid_password" }, status: 400 };

  // P2-5：认该邮箱最近 5 条未过期未消费的码，不只认最新一条。
  // P2-2：验证码比对用 constantTimeEqual。
  const { results: codes } = await env.DB.prepare(
    `SELECT * FROM auth_codes WHERE email = ? AND purpose = 'reset' AND consumed_at IS NULL
     ORDER BY created_at DESC LIMIT 5`
  ).bind(email).all();
  const rows = codes || [];
  if (!rows.length) return { data: { error: "code_not_found" }, status: 400 };
  const live = rows.filter((r) => r.expires_at >= now());
  if (!live.length) return { data: { error: "code_expired" }, status: 400 };
  const totalAttempts = live.reduce((n, r) => n + (r.attempts || 0), 0);
  if (totalAttempts >= MAX_CODE_ATTEMPTS) return { data: { error: "too_many_attempts" }, status: 429 };

  const candidate = await sha256Hex(`${code}:${email}`);
  const row = live.find((r) => constantTimeEqual(candidate, r.code_hash));
  if (!row) {
    // 猜错一次：所有未过期未消费的码各记一次尝试（5 次总尝试后全部锁定）。
    await env.DB.prepare(
      `UPDATE auth_codes SET attempts = attempts + 1 WHERE email = ? AND purpose = 'reset' AND consumed_at IS NULL AND expires_at >= ?`
    ).bind(email, now()).run();
    return { data: { error: "code_mismatch", attempts_left: MAX_CODE_ATTEMPTS - totalAttempts - 1 }, status: 400 };
  }

  const user = await env.DB.prepare(`SELECT id, email FROM users WHERE email = ?`).bind(email).first();
  if (!user) return { data: { error: "code_not_found" }, status: 400 };
  const t = now();
  const passwordHash = await hashPassword(newPassword);
  await env.DB.batch([
    env.DB.prepare(`UPDATE users SET password_hash = ? WHERE id = ?`).bind(passwordHash, user.id),
    env.DB.prepare(`UPDATE auth_codes SET consumed_at = ? WHERE id = ?`).bind(t, row.id),
    env.DB.prepare(`DELETE FROM sessions WHERE user_id = ?`).bind(user.id),
  ]);

  const s = await issueSession(env, user.id, request);
  return {
    data: { ok: true, user: { id: user.id, email: user.email } },
    status: 200,
    headers: s.headers,
  };
}

// POST /api/auth/password {current_password, new_password}（已登录）
// 已有密码时必须先验旧密码；从未设过密码时不需要 current_password。
async function changePassword(request, env) {
  const user = await getSessionUser(env, request);
  if (!user) return { data: { error: "unauthorized" }, status: 401 };
  let body;
  try { body = await request.json(); } catch { return { data: { error: "bad_json" }, status: 400 }; }
  const newPassword = body.new_password;
  if (!validPassword(newPassword)) return { data: { error: "invalid_password" }, status: 400 };
  if (user.has_password) {
    const row = await env.DB.prepare(`SELECT password_hash FROM users WHERE id = ?`).bind(user.id).first();
    if (!row || !row.password_hash || !(await verifyPassword(body.current_password || "", row.password_hash))) {
      return { data: { error: "current_password_wrong" }, status: 400 };
    }
  }
  await env.DB.prepare(`UPDATE users SET password_hash = ? WHERE id = ?`)
    .bind(await hashPassword(newPassword), user.id).run();
  // P1-3：改密码后踢掉除当前会话外的全部会话（旧设备全部强制重登）。
  const currentToken = readSessionToken(request);
  if (currentToken) {
    const currentId = await sha256Hex(currentToken);
    await env.DB.prepare(`DELETE FROM sessions WHERE user_id = ? AND id != ?`).bind(user.id, currentId).run();
  } else {
    await env.DB.prepare(`DELETE FROM sessions WHERE user_id = ?`).bind(user.id).run();
  }
  return { data: { ok: true }, status: 200 };
}

// PATCH /api/auth/profile {display_name}（已登录）
async function updateProfile(request, env) {
  const user = await getSessionUser(env, request);
  if (!user) return { data: { error: "unauthorized" }, status: 401 };
  let body;
  try { body = await request.json(); } catch { return { data: { error: "bad_json" }, status: 400 }; }
  const displayName = String(body.display_name ?? "").trim();
  if (displayName.length < 1 || displayName.length > 30 || /[\x00-\x1F\x7F]/.test(displayName)) {
    return { data: { error: "invalid_display_name" }, status: 400 };
  }
  await env.DB.prepare(`UPDATE users SET display_name = ? WHERE id = ?`).bind(displayName, user.id).run();
  return {
    data: {
      user: {
        id: user.id, email: user.email, display_name: displayName,
        has_password: user.has_password, google_linked: user.google_linked,
        is_admin: isAdmin(env, user),
      },
    },
    status: 200,
  };
}

async function verifyCode(request, env) {
  let body;
  try { body = await request.json(); } catch { return { data: { error: "bad_json" }, status: 400 }; }
  const email = String(body.email || "").trim().toLowerCase();
  const code = String(body.code || "").trim();
  if (!email || !/^\d{6}$/.test(code)) return { data: { error: "invalid_input" }, status: 400 };

  // P2-5：认该邮箱最近 5 条未过期未消费的码，不只认最新一条。
  // P2-2：验证码比对用 constantTimeEqual。
  const { results: codes } = await env.DB.prepare(
    `SELECT * FROM auth_codes WHERE email = ? AND purpose = 'login' AND consumed_at IS NULL
     ORDER BY created_at DESC LIMIT 5`
  ).bind(email).all();
  const rows = codes || [];
  if (!rows.length) return { data: { error: "code_not_found" }, status: 400 };
  const live = rows.filter((r) => r.expires_at >= now());
  if (!live.length) return { data: { error: "code_expired" }, status: 400 };
  const totalAttempts = live.reduce((n, r) => n + (r.attempts || 0), 0);
  if (totalAttempts >= MAX_CODE_ATTEMPTS) return { data: { error: "too_many_attempts" }, status: 429 };

  const candidate = await sha256Hex(`${code}:${email}`);
  const row = live.find((r) => constantTimeEqual(candidate, r.code_hash));
  if (!row) {
    // 猜错一次：所有未过期未消费的码各记一次尝试（5 次总尝试后全部锁定）。
    await env.DB.prepare(
      `UPDATE auth_codes SET attempts = attempts + 1 WHERE email = ? AND purpose = 'login' AND consumed_at IS NULL AND expires_at >= ?`
    ).bind(email, now()).run();
    return { data: { error: "code_mismatch", attempts_left: MAX_CODE_ATTEMPTS - totalAttempts - 1 }, status: 400 };
  }

  // 匹配成功：先建用户与会话，最后再烧码——中途失败码不会被单独烧掉，用户可用同一个码重试。
  let user = await env.DB.prepare(`SELECT id, email, google_sub FROM users WHERE email = ?`).bind(email).first();
  if (!user) {
    // P2-1：管理员邮箱绝不经验证码建号（该账号已存在；万一库里没了也不建）。
    if (email === adminEmail(env)) return { data: { error: "code_not_found" }, status: 400 };
    user = { id: newId(), email, google_sub: null };
    const t0 = now();
    // 新用户：只建用户行，不赠分（P0-1：赠分在下面验证通过后才入账）。
    await env.DB.prepare(
      `INSERT INTO users (id, email, created_at) VALUES (?, ?, ?)`
    ).bind(user.id, email, t0).run();
  }

  const ip = clientIp(request);
  const ua = clientUA(request);
  const newDevice = await isNewDevice(env, user.id, ip, ua);
  const token = randomToken();
  const tokenHash = await sha256Hex(token);
  const t = now();
  // 会话 + 赠分 + 烧码同一批写入：中途失败不会出现“分已送、会话没有”的半截状态。
  // P0-1：邮箱验证码验证通过的那一刻才入账 beta_grant（30 分）；NOT EXISTS
  // 守卫保证每个用户只送一次（Google 用户不参与——Google 注册时已送过）。
  const batch = [
    env.DB.prepare(
      `INSERT INTO sessions (id, user_id, created_at, expires_at, last_seen_at, ip, user_agent) VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).bind(tokenHash, user.id, t, t + SESSION_TTL_MS, t, ip, ua),
    env.DB.prepare(`UPDATE auth_codes SET consumed_at = ? WHERE id = ?`).bind(t, row.id),
  ];
  if (!user.google_sub) {
    batch.push(env.DB.prepare(
      `INSERT INTO credit_ledger (id, user_id, delta, reason, job_id, order_id, balance_after, created_at)
       SELECT ?, ?, ?, 'beta_grant', NULL, NULL,
         (SELECT COALESCE(SUM(delta), 0) FROM credit_ledger WHERE user_id = ?) + ?, ?
       WHERE NOT EXISTS (SELECT 1 FROM credit_ledger WHERE user_id = ? AND reason = 'beta_grant')`
    ).bind(newId(), user.id, BETA_GRANT_POINTS, user.id, BETA_GRANT_POINTS, t, user.id));
  }
  await env.DB.batch(batch);
  if (newDevice) await alertNewDevice(env, user, ip, ua);

  return {
    data: { ok: true, user: { id: user.id, email: user.email } },
    status: 200,
    headers: { "Set-Cookie": sessionCookie(token, SESSION_TTL_MS / 1000) },
  };
}

// ---- Google 登录（track B，2026-11-12）----
// state 存在 HttpOnly cookie 里（dv_oauth_state，10 分钟），值 = state + "." + encodeURIComponent(next)；
// next 只允许站内相对路径（防 open redirect）。

function oauthStateCookie(value, maxAgeSec) {
  return `dv_oauth_state=${value}; Domain=.drawvox.com; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSec}`;
}

function readOauthState(request) {
  const cookie = request.headers.get("Cookie") || "";
  const m = cookie.match(/(?:^|;\s*)dv_oauth_state=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : null;
}

function clearOauthStateCookie() {
  return oauthStateCookie("", 0);
}

// 恒定时间比较（与 verifyPassword 同一款按位或累积写法）。
function constantTimeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function validNext(next) {
  return typeof next === "string" && next.startsWith("/") && !next.startsWith("//") ? next : "/dashboard.html";
}

function googleRedirect(error) {
  const headers = new Headers();
  headers.set("Location", `${WEB_ORIGIN}/sign-in.html?error=${error}`);
  headers.append("Set-Cookie", clearOauthStateCookie());
  return new Response(null, { status: 302, headers });
}

// GET /api/auth/google/start — 发 state cookie，302 跳 Google 授权页。
function googleStart(request, env) {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
    return { data: { error: "google_not_configured" }, status: 500 };
  }
  const url = new URL(request.url);
  const next = validNext(url.searchParams.get("next"));
  const state = randomToken();
  const params = new URLSearchParams({
    response_type: "code",
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: GOOGLE_REDIRECT_URI,
    scope: "openid email profile",
    state,
    access_type: "offline",
    prompt: "select_account",
  });
  const headers = new Headers();
  headers.set("Location", `${GOOGLE_AUTH_URL}?${params.toString()}`);
  headers.append("Set-Cookie", oauthStateCookie(`${state}.${encodeURIComponent(next)}`, OAUTH_STATE_TTL_MS / 1000));
  return { raw: new Response(null, { status: 302, headers }) };
}

// GET /api/auth/google/callback — 验 state → code 换 token → userinfo → 解析账号 → 发会话 → 回站内。
async function googleCallback(request, env) {
  const url = new URL(request.url);
  // Google 侧拒绝授权（用户点了拒绝）。
  if (url.searchParams.get("error")) return { raw: googleRedirect("google_denied") };
  const stateParam = url.searchParams.get("state") || "";
  const code = url.searchParams.get("code") || "";
  const stored = readOauthState(request);
  if (!stored || !code) return { raw: googleRedirect("google_state") };
  const dot = stored.indexOf(".");
  const state = dot >= 0 ? stored.slice(0, dot) : stored;
  const next = dot >= 0 ? validNext(decodeURIComponent(stored.slice(dot + 1))) : "/dashboard.html";
  if (!constantTimeEqual(state, stateParam)) return { raw: googleRedirect("google_state") };
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return { raw: googleRedirect("google_not_configured") };

  // code → access token。
  let tokenData;
  try {
    const resp = await fetch(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: GOOGLE_REDIRECT_URI,
        client_id: env.GOOGLE_CLIENT_ID,
        client_secret: env.GOOGLE_CLIENT_SECRET,
      }),
    });
    if (!resp.ok) return { raw: googleRedirect("google_failed") };
    tokenData = await resp.json();
  } catch { return { raw: googleRedirect("google_failed") }; }
  if (!tokenData.access_token) return { raw: googleRedirect("google_failed") };

  // access token → userinfo；邮箱必须已验证。
  let info;
  try {
    const resp = await fetch(GOOGLE_USERINFO_URL, {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    if (!resp.ok) return { raw: googleRedirect("google_failed") };
    info = await resp.json();
  } catch { return { raw: googleRedirect("google_failed") }; }
  const email = String(info.email || "").trim().toLowerCase();
  // Google userinfo 返回的是 email_verified（OIDC 标准字段），不是 verified_email；
  // 两个都认，避免字段名再出问题。
  const emailVerified = info.email_verified === true || info.verified_email === true;
  if (!email || !emailVerified) return { raw: googleRedirect("google_email_unverified") };
  const googleSub = String(info.sub || "");
  if (!googleSub) return { raw: googleRedirect("google_failed") };

  // 账号解析：google_sub 已绑定 → 直接登录；邮箱已存在 → 绑定 google_sub；否则新建（+30 赠送）。
  let user = await env.DB.prepare(`SELECT id, email FROM users WHERE google_sub = ?`).bind(googleSub).first();
  if (!user) {
    user = await env.DB.prepare(`SELECT id, email FROM users WHERE email = ?`).bind(email).first();
    if (user) {
      await env.DB.prepare(`UPDATE users SET google_sub = ? WHERE id = ?`).bind(googleSub, user.id).run();
    } else {
      user = { id: newId(), email };
      const t0 = now();
      await env.DB.batch([
        env.DB.prepare(`INSERT INTO users (id, email, google_sub, register_ip, created_at) VALUES (?, ?, ?, ?, ?)`).bind(user.id, email, googleSub, clientIp(request), t0),
        env.DB.prepare(
          `INSERT INTO credit_ledger (id, user_id, delta, reason, job_id, order_id, balance_after, created_at)
           VALUES (?, ?, ?, 'beta_grant', NULL, NULL, ?, ?)`
        ).bind(newId(), user.id, BETA_GRANT_POINTS, BETA_GRANT_POINTS, t0),
      ]);
    }
  }

  // 登录：发会话 + 清 state cookie，跳回站内。
  const newDevice = await isNewDevice(env, user.id, clientIp(request), clientUA(request));
  const session = await issueSession(env, user.id, request);
  if (newDevice) await alertNewDevice(env, user, clientIp(request), clientUA(request));
  const headers = new Headers();
  headers.set("Location", `${WEB_ORIGIN}${next}`);
  headers.append("Set-Cookie", session.headers["Set-Cookie"]);
  headers.append("Set-Cookie", clearOauthStateCookie());
  return { raw: new Response(null, { status: 302, headers }) };
}

async function logout(request, env) {
  const token = readSessionToken(request);
  if (token) {
    const id = await sha256Hex(token);
    await env.DB.prepare(`DELETE FROM sessions WHERE id = ?`).bind(id).run();
  }
  return { data: { ok: true }, status: 200, headers: { "Set-Cookie": sessionCookie("", 0) } };
}

// GET /api/auth/sessions（已登录，P2-7）：列出未过期的活跃会话（最多 20 个）。
async function listSessions(request, env) {
  const user = await getSessionUser(env, request);
  if (!user) return { data: { error: "unauthorized" }, status: 401 };
  const currentToken = readSessionToken(request);
  const currentId = currentToken ? await sha256Hex(currentToken) : null;
  const { results } = await env.DB.prepare(
    `SELECT id, created_at, last_seen_at, expires_at, ip, user_agent FROM sessions
      WHERE user_id = ? AND expires_at > ? ORDER BY last_seen_at DESC, created_at DESC LIMIT 20`
  ).bind(user.id, now()).all();
  return {
    data: {
      sessions: (results || []).map((r) => ({
        id: r.id, created_at: r.created_at, last_seen_at: r.last_seen_at,
        expires_at: r.expires_at, ip: r.ip || null, user_agent: r.user_agent || null,
        is_current: currentId ? r.id === currentId : false,
      })),
    },
    status: 200,
  };
}

// POST /api/auth/sessions/<id>/revoke（已登录，P2-7）：吊销指定会话。
// 吊销的是当前会话时，前端应跳回登录页（revoked_current=true，并清 cookie）。
async function revokeSession(request, env, sessionId) {
  const user = await getSessionUser(env, request);
  if (!user) return { data: { error: "unauthorized" }, status: 401 };
  const currentToken = readSessionToken(request);
  const currentId = currentToken ? await sha256Hex(currentToken) : null;
  await env.DB.prepare(`DELETE FROM sessions WHERE id = ? AND user_id = ?`).bind(sessionId, user.id).run();
  const revokedCurrent = currentId === sessionId;
  return {
    data: { ok: true, revoked_current: revokedCurrent }, status: 200,
    headers: revokedCurrent ? { "Set-Cookie": sessionCookie("", 0) } : {},
  };
}

// POST /api/auth/logout-all（已登录，P1-3）：删掉全部会话（含当前），前端跳登录页。
async function logoutAll(request, env) {
  const user = await getSessionUser(env, request);
  if (!user) return { data: { error: "unauthorized" }, status: 401 };
  await env.DB.prepare(`DELETE FROM sessions WHERE user_id = ?`).bind(user.id).run();
  return { data: { ok: true }, status: 200, headers: { "Set-Cookie": sessionCookie("", 0) } };
}

// ---- Phase 2 2a: 积分 / 角色 / 照片 ----

async function getBalance(env, userId) {
  // P0-2（2026-11-12）：余额 = ledger 的 SUM(delta)，不再读最新一行的
  // balance_after（旧读法在并发写入时可能读到过期值，导致双花）。
  // balance_after 列仍保留作历史展示，写时由 SQL 内部实时算出。
  const row = await env.DB.prepare(
    `SELECT COALESCE(SUM(delta), 0) AS b FROM credit_ledger WHERE user_id = ?`
  ).bind(userId).first();
  return row ? Number(row.b) || 0 : 0;
}

function publicCharacter(row, slots, frontKey) {
  return {
    id: row.id,
    name: row.name,
    created_at: row.created_at,
    slots: { front: !!slots.front, side: !!slots.side, full: !!slots.full },
    anchor_ready: !!row.anchor_key,
    // Front-face photo for the Character chips (2026-11-21, Perez: with
    // several characters a name alone is unrecognisable). Served through
    // /api/files/ like every other private file — only the owner can
    // fetch it, and the list endpoint itself is authenticated.
    front_url: frontKey ? `/api/files/${frontKey}` : null,
  };
}

async function listCharacters(env, user) {
  const { results } = await env.DB.prepare(
    `SELECT c.id AS id, c.name AS name, c.anchor_key AS anchor_key, c.created_at AS created_at,
            p.slot AS slot, p.r2_key AS r2_key
       FROM characters c LEFT JOIN photos p ON p.character_id = c.id
      WHERE c.user_id = ? AND c.deleted_at IS NULL
      ORDER BY c.created_at DESC, c.rowid DESC`
  ).bind(user.id).all();
  const byId = new Map();
  for (const r of results || []) {
    if (!byId.has(r.id)) byId.set(r.id, { row: r, slots: {}, frontKey: null });
    if (r.slot) byId.get(r.id).slots[r.slot] = true;
    if (r.slot === "front" && r.r2_key) byId.get(r.id).frontKey = r.r2_key;
  }
  return {
    data: { characters: [...byId.values()].map(({ row, slots, frontKey }) => publicCharacter(row, slots, frontKey)) },
    status: 200,
  };
}

async function createCharacter(request, env, user) {
  let body;
  try { body = await request.json(); } catch { return { data: { error: "bad_json" }, status: 400 }; }
  const name = String(body.name || "").trim();
  if (!name || name.length > 100) return { data: { error: "invalid_name" }, status: 400 };

  const balance = await getBalance(env, user.id);
  if (balance < CREATE_CHARACTER_POINTS) {
    return { data: { error: "insufficient_points", balance, required: CREATE_CHARACTER_POINTS }, status: 402 };
  }
  const charId = newId();
  const t = now();
  // P0-2：角色行与扣点同批写，两个守卫相同（余额 >= 10），要么都写入要么都不写；
  // 若并发下余额不够，meta.changes 为 0，返回 402（角色未建、点未扣）。
  const results = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO characters (id, user_id, name, created_at)
       SELECT ?, ?, ?, ? WHERE (SELECT COALESCE(SUM(delta), 0) FROM credit_ledger WHERE user_id = ?) >= ?`
    ).bind(charId, user.id, name, t, user.id, CREATE_CHARACTER_POINTS),
    ledgerInsertGuarded(env, user.id, -CREATE_CHARACTER_POINTS, "create_character", null, null, t, CREATE_CHARACTER_POINTS),
  ]);
  const charged = results && results[1] && results[1].meta && results[1].meta.changes;
  if (!charged) {
    return { data: { error: "insufficient_points", balance: await getBalance(env, user.id), required: CREATE_CHARACTER_POINTS }, status: 402 };
  }
  return {
    data: {
      character: { id: charId, name, created_at: t, slots: { front: false, side: false, full: false }, anchor_ready: false },
      balance: await getBalance(env, user.id),
    },
    status: 201,
  };
}

async function getOwnCharacter(env, user, charId) {
  return env.DB.prepare(
    `SELECT * FROM characters WHERE id = ? AND user_id = ? AND deleted_at IS NULL`
  ).bind(charId, user.id).first();
}

// P1-6：服务端验 magic bytes，只收真实 JPEG/PNG/WebP——multipart 头里的
// file.type 是客户端可控的，不能信。
async function detectImageType(file) {
  let head;
  try { head = new Uint8Array(await file.slice(0, 12).arrayBuffer()); } catch { return null; }
  if (head.length >= 3 && head[0] === 0xFF && head[1] === 0xD8 && head[2] === 0xFF) return "image/jpeg";
  if (head.length >= 8 && head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4E && head[3] === 0x47
      && head[4] === 0x0D && head[5] === 0x0A && head[6] === 0x1A && head[7] === 0x0A) return "image/png";
  if (head.length >= 12 && head[0] === 0x52 && head[1] === 0x49 && head[2] === 0x46 && head[3] === 0x46
      && head[8] === 0x57 && head[9] === 0x45 && head[10] === 0x42 && head[11] === 0x50) return "image/webp";
  return null;
}

async function uploadPhoto(request, env, user, charId) {
  const character = await getOwnCharacter(env, user, charId);
  if (!character) return { data: { error: "not_found" }, status: 404 };

  let form;
  try { form = await request.formData(); } catch { return { data: { error: "bad_file" }, status: 400 }; }
  const slot = String(form.get("slot") || "");
  if (!VALID_SLOTS.has(slot)) return { data: { error: "invalid_slot" }, status: 400 };
  const file = form.get("file");
  if (!file || typeof file !== "object" || typeof file.size !== "number") {
    return { data: { error: "bad_file" }, status: 400 };
  }
  const mime = await detectImageType(file);
  const ext = mime ? PHOTO_EXT_BY_TYPE[mime] : null;
  if (!ext || file.size <= 0 || file.size > MAX_PHOTO_BYTES) {
    return { data: { error: "bad_file" }, status: 400 };
  }

  const key = `users/${user.id}/characters/${charId}/${slot}.${ext}`;
  await env.BUCKET.put(key, file.stream(), { httpMetadata: { contentType: mime } });

  const t = now();
  const existing = await env.DB.prepare(
    `SELECT id FROM photos WHERE character_id = ? AND slot = ?`
  ).bind(charId, slot).first();
  if (existing) {
    await env.DB.prepare(`UPDATE photos SET r2_key = ?, created_at = ? WHERE id = ?`).bind(key, t, existing.id).run();
    return { data: { photo: { id: existing.id, character_id: charId, slot, r2_key: key, created_at: t } }, status: 201 };
  }
  const photoId = newId();
  await env.DB.prepare(
    `INSERT INTO photos (id, character_id, slot, r2_key, created_at) VALUES (?, ?, ?, ?, ?)`
  ).bind(photoId, charId, slot, key, t).run();
  return { data: { photo: { id: photoId, character_id: charId, slot, r2_key: key, created_at: t } }, status: 201 };
}

// ---- 用户上传场景（2026-11-10，不裁剪版）：multipart，jpg/png/webp ≤10MB
// 尺寸处理：场景图是参考图，模型按输出比例自己重构，不用裁成一致；但要挡极端比例
// （长边/短边 > 3:1，APIMart 上限）和过小的图（短边 < 256px，细节不够）。
// width/height 由浏览器解码图片后随表单上报（Worker 里做不了图片处理，10ms CPU 上限）；
// 拿不到尺寸时跳过比例检查，只校验类型和大小。
async function uploadScene(request, env, user) {
  let form;
  try { form = await request.formData(); } catch { return { data: { error: "bad_file" }, status: 400 }; }
  const file = form.get("file");
  if (!file || typeof file !== "object" || typeof file.size !== "number") {
    return { data: { error: "bad_file" }, status: 400 };
  }
  const mime = await detectImageType(file);
  const ext = mime ? PHOTO_EXT_BY_TYPE[mime] : null;
  if (!ext || file.size <= 0 || file.size > MAX_PHOTO_BYTES) {
    return { data: { error: "bad_file" }, status: 400 };
  }
  // P1-2：每用户最多 20 个场景（超了 402 scene_limit）、总量 500MB（超了 402 scene_storage_limit）。
  const countRow = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM scene_uploads WHERE user_id = ?`
  ).bind(user.id).first();
  if (countRow && countRow.n >= MAX_SCENES_PER_USER) {
    return { data: { error: "scene_limit", limit: MAX_SCENES_PER_USER }, status: 402 };
  }
  let usedBytes = 0;
  try {
    const list = await env.BUCKET.list({ prefix: `users/${user.id}/scenes/` });
    usedBytes = (list.objects || []).reduce((n, o) => n + (o.size || 0), 0);
  } catch (e) { console.log(`scene storage check failed: ${e && e.message}`); }
  if (usedBytes + file.size > MAX_SCENE_STORAGE_BYTES) {
    return { data: { error: "scene_storage_limit", limit_mb: MAX_SCENE_STORAGE_BYTES / 1024 / 1024 }, status: 402 };
  }
  const width = parseInt(form.get("width") || "", 10);
  const height = parseInt(form.get("height") || "", 10);
  if (Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0) {
    const long_side = Math.max(width, height);
    const short_side = Math.min(width, height);
    if (long_side / short_side > 3) return { data: { error: "bad_scene_ratio" }, status: 400 };
    if (short_side < 256) return { data: { error: "bad_scene_size" }, status: 400 };
  }
  const sceneId = newId();
  const key = `users/${user.id}/scenes/${sceneId}.${ext}`;
  await env.BUCKET.put(key, file.stream(), { httpMetadata: { contentType: mime } });
  const t = now();
  await env.DB.prepare(
    `INSERT INTO scene_uploads (id, user_id, r2_key, width, height, mime, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).bind(sceneId, user.id, key,
    Number.isFinite(width) && width > 0 ? width : null,
    Number.isFinite(height) && height > 0 ? height : null,
    mime, t).run();
  return {
    data: {
      scene_upload: {
        id: sceneId, preview_url: `/api/files/${key}`,
        width: Number.isFinite(width) && width > 0 ? width : null,
        height: Number.isFinite(height) && height > 0 ? height : null,
      },
    },
    status: 201,
  };
}

async function deleteCharacter(env, user, charId) {
  const character = await getOwnCharacter(env, user, charId);
  if (!character) return { data: { error: "not_found" }, status: 404 };

  const { results } = await env.DB.prepare(
    `SELECT r2_key FROM photos WHERE character_id = ?`
  ).bind(charId).all();
  const keys = (results || []).map((r) => r.r2_key);
  if (character.anchor_key) keys.push(character.anchor_key);
  await Promise.all(keys.map((k) => env.BUCKET.delete(k)));
  await env.DB.prepare(`UPDATE characters SET deleted_at = ? WHERE id = ?`).bind(now(), charId).run();
  return { data: { ok: true }, status: 200 };
}

async function getBillingBalance(env, user) {
  const balance = await getBalance(env, user.id);
  const { results } = await env.DB.prepare(
    `SELECT id, delta, reason, job_id, balance_after, created_at FROM credit_ledger
      WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 20`
  ).bind(user.id).all();
  return { data: { balance, ledger: results || [] }, status: 200 };
}

// ---- Phase 3: Creem 支付（2026-11-12）----
// 产品目录：服务端唯一事实源。前端只传 product key（pack100/pack300/pack800/creator/studio），
// 价格与点数绝不信任客户端。Creem 产品已在 live 模式建好（test 模式产品不带过去）。
// 点数包一次买断、永不过期；订阅每月给点，未花完的订阅点当月月底过期（不结转）。
const BILLING_PRODUCTS = {
  pack100: { creem_product_id: "prod_5oytA7wulFo1IzDUtpCQOn", kind: "pack", points: 100, amount_cents: 499, name: "100 Points" },
  pack300: { creem_product_id: "prod_76fh8yKoptkEIozY90MFQM", kind: "pack", points: 300, amount_cents: 1299, name: "300 Points" },
  pack800: { creem_product_id: "prod_3VnqXKB0UADPZoFcz78nOF", kind: "pack", points: 800, amount_cents: 2999, name: "800 Points" },
  creator: { creem_product_id: "prod_7TZiZEFuaBPKPTpqlHohrl", kind: "subscription", points: 200, amount_cents: 999, name: "Creator" },
  studio: { creem_product_id: "prod_6nSIVtSMuQTLTQ8af7QbEr", kind: "subscription", points: 500, amount_cents: 1999, name: "Studio" },
};
const BILLING_WEBHOOK_URL = "https://api.drawvox.com/api/billing/webhook";

function productKeyByCreemId(creemProductId) {
  if (!creemProductId) return null;
  for (const [key, p] of Object.entries(BILLING_PRODUCTS)) {
    if (p.creem_product_id === creemProductId) return key;
  }
  return null;
}

const toMs = (v) => {
  if (v === null || v === undefined) return null;
  const n = typeof v === "number" ? v : Date.parse(v);
  return Number.isFinite(n) ? n : null;
};

async function creemApi(env, path, method, body) {
  const key = env.CREEM_API_KEY;
  if (!key) throw new Error("creem not configured: CREEM_API_KEY missing");
  const resp = await fetch(`https://api.creem.io${path}`, {
    method,
    headers: { "Content-Type": "application/json", "x-api-key": key },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const err = new Error(`creem api ${method} ${path} http ${resp.status}`);
    err.status = resp.status;
    err.data = data;
    throw err;
  }
  return data;
}

// 入账一行 ledger（调用方负责在同一个 D1 batch 里完成去重写入，保持原子）。
// balance_after 永不由调用方传旧值：由 SQL 内部实时取 SUM(delta) 再加本次 delta。
function ledgerInsert(env, userId, delta, reason, orderId, t) {
  return env.DB.prepare(
    `INSERT INTO credit_ledger (id, user_id, delta, reason, job_id, order_id, balance_after, created_at)
     SELECT ?, ?, ?, ?, NULL, ?,
       (SELECT COALESCE(SUM(delta), 0) FROM credit_ledger WHERE user_id = ?) + ?, ?`
  ).bind(newId(), userId, delta, reason, orderId, userId, delta, t);
}

// 原子扣减/入账（P0-2）：把“余额校验 + 记账 + balance_after 计算”写进一条
// INSERT ... SELECT，余额在 SQL 内部实时取 SUM(delta)。D1 batch 是单事务，
// batch 里任一语句失败都会整体回滚。调用方必须检查返回的 meta.changes：
// 0 表示条件未满足（余额不足），此时绝不能当作成功继续。
// minBalance 只用于扣减（delta < 0）：要求当前余额 >= minBalance。
// extraGuard 可附加更多守卫（如并发数/每日上限），sql 里的 ? 按 params 顺序绑定。
function ledgerInsertGuarded(env, userId, delta, reason, jobId, orderId, t, minBalance, extraGuard) {
  const guards = [];
  const params = [];
  if (minBalance != null) {
    guards.push(`(SELECT COALESCE(SUM(delta), 0) FROM credit_ledger WHERE user_id = ?) >= ?`);
    params.push(userId, minBalance);
  }
  if (extraGuard) { guards.push(extraGuard.sql); params.push(...extraGuard.params); }
  const where = guards.length ? `WHERE ${guards.join(" AND ")}` : "";
  return env.DB.prepare(
    `INSERT INTO credit_ledger (id, user_id, delta, reason, job_id, order_id, balance_after, created_at)
     SELECT ?, ?, ?, ?, ?, ?,
       (SELECT COALESCE(SUM(delta), 0) FROM credit_ledger WHERE user_id = ?) + ?, ?
     ${where}`
  ).bind(newId(), userId, delta, reason, jobId, orderId, userId, delta, t, ...params);
}

// 扣回类记账（退款 / 订阅过期，P0-2）：扣除额在 SQL 内封顶到当前余额，
// balance_after 永远 >= 0；余额为 0 时不记账（meta.changes = 0）。
function ledgerInsertCapped(env, userId, maxDelta, reason, orderId, t) {
  return env.DB.prepare(
    `INSERT INTO credit_ledger (id, user_id, delta, reason, job_id, order_id, balance_after, created_at)
     SELECT ?, ?, -MIN(?, (SELECT COALESCE(SUM(delta), 0) FROM credit_ledger WHERE user_id = ?)), ?, NULL, ?,
       (SELECT COALESCE(SUM(delta), 0) FROM credit_ledger WHERE user_id = ?)
         - MIN(?, (SELECT COALESCE(SUM(delta), 0) FROM credit_ledger WHERE user_id = ?)), ?
     WHERE (SELECT COALESCE(SUM(delta), 0) FROM credit_ledger WHERE user_id = ?) > 0`
  ).bind(newId(), userId, maxDelta, userId, reason, orderId, userId, maxDelta, userId, t, userId);
}

// 自 grantedAt 以来花掉的点数（全部负向 ledger 之和的绝对值）。
// 归属规则：花点先算在快过期的订阅点上（订阅点会过期，点数包永不过期）。
async function spentSince(env, userId, sinceMs) {
  if (!sinceMs) return 0;
  const row = await env.DB.prepare(
    `SELECT COALESCE(SUM(-delta), 0) AS spent FROM credit_ledger
      WHERE user_id = ? AND delta < 0 AND created_at > ?`
  ).bind(userId, sinceMs).first();
  return row ? Number(row.spent) || 0 : 0;
}

// 当前周期未花完的订阅点（不结转）：返回应扣除的点数，0 表示不用扣。
async function subscriptionExpiryDelta(env, userId, subRow) {
  if (!subRow || !(subRow.granted_points > 0)) return 0;
  const spent = await spentSince(env, userId, subRow.granted_at || subRow.created_at);
  const unspent = Math.max(0, subRow.granted_points - spent);
  if (unspent <= 0) return 0;
  const balance = await getBalance(env, userId);
  return Math.min(unspent, balance);
}

// POST /api/billing/checkout（已登录）：为当前用户建 Creem checkout，返回收银台 URL。
// 成功页回 dashboard（?payment=success）；实际入账只认 webhook，不认回跳。
async function createBillingCheckout(request, env, user) {
  let body;
  try { body = await request.json(); } catch { return { data: { error: "bad_json" }, status: 400 }; }
  const productKey = String(body.product || "");
  const product = BILLING_PRODUCTS[productKey];
  if (!product) return { data: { error: "invalid_product" }, status: 400 };
  if (!env.CREEM_API_KEY) return { data: { error: "billing_not_configured" }, status: 503 };

  // 订阅防重：已有生效订阅时不再开新订阅，避免两份同时扣费；先去客户门户取消再说。
  if (product.kind === "subscription") {
    const existing = await env.DB.prepare(
      `SELECT id, product_key, status FROM billing_subscriptions
        WHERE user_id = ? AND status IN ('active', 'scheduled_cancel')
        ORDER BY updated_at DESC LIMIT 1`
    ).bind(user.id).first();
    if (existing) {
      return {
        data: {
          error: "already_subscribed",
          product_key: existing.product_key,
          status: existing.status,
        },
        status: 409,
      };
    }
  }

  const orderId = newId();
  const t = now();
  let checkout;
  try {
    checkout = await creemApi(env, "/v1/checkouts", "POST", {
      product_id: product.creem_product_id,
      success_url: "https://drawvox.com/dashboard.html?payment=success",
      customer: { email: user.email },
      metadata: { drawvox_user_id: user.id, product_key: productKey, points: String(product.points) },
      request_id: orderId,
    });
  } catch (e) {
    console.error("billing checkout failed", e && e.status, e && e.message);
    return { data: { error: "checkout_failed" }, status: 502 };
  }
  const checkoutUrl = checkout.checkout_url || checkout.checkoutUrl || checkout.url || null;
  const checkoutId = checkout.id || checkout.checkout_id || null;
  if (!checkoutUrl || !checkoutId) return { data: { error: "checkout_failed" }, status: 502 };

  await env.DB.prepare(
    `INSERT INTO billing_orders (id, user_id, product_key, kind, points, amount_cents, currency,
       creem_checkout_id, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'usd', ?, 'pending', ?)`
  ).bind(orderId, user.id, productKey, product.kind, product.points, product.amount_cents, checkoutId, t).run();
  return { data: { checkout_url: checkoutUrl, order_id: orderId }, status: 200 };
}

// GET /api/billing/subscription（已登录）：当前订阅状态（没有则 null）。
async function getBillingSubscription(env, user) {
  const row = await env.DB.prepare(
    `SELECT id, product_key, points, status, current_period_start, current_period_end,
            canceled_at, created_at, updated_at
       FROM billing_subscriptions WHERE user_id = ? ORDER BY updated_at DESC LIMIT 1`
  ).bind(user.id).first();
  if (!row) return { data: { subscription: null }, status: 200 };
  const product = BILLING_PRODUCTS[row.product_key];
  return {
    data: {
      subscription: {
        ...row,
        product_name: product ? product.name : row.product_key,
        amount_cents: product ? product.amount_cents : null,
      },
    },
    status: 200,
  };
}

// POST /api/billing/portal（已登录）：Creem 客户门户链接（自助取消订阅 / 换卡）。
// 注意：只有在 Creem 付过款的用户才有 cust id；没付过款返回 no_customer。
async function createBillingPortal(env, user) {
  const row = await env.DB.prepare(
    `SELECT creem_customer_id FROM billing_orders
      WHERE user_id = ? AND creem_customer_id IS NOT NULL
      ORDER BY created_at DESC LIMIT 1`
  ).bind(user.id).first();
  if (!row) return { data: { error: "no_customer" }, status: 404 };
  let data;
  try {
    data = await creemApi(env, "/v1/customers/billing", "POST", { customer_id: row.creem_customer_id });
  } catch (e) {
    return { data: { error: "portal_failed" }, status: 502 };
  }
  const url = data.customer_portal_link || data.customerPortalLink || data.url || null;
  if (!url) return { data: { error: "portal_failed" }, status: 502 };
  return { data: { portal_url: url }, status: 200 };
}

// ---- Creem webhook（POST /api/billing/webhook，公开；只认 HMAC-SHA256 签名）----
// 签名：header `creem-signature` = HMAC-SHA256(原始请求体, webhook secret) 的 hex。
// secret 存 Worker 密钥 CREEM_WEBHOOK_SECRET（不在代码里），未配时 503、签名不对时 401。
// 幂等：事件 id + 业务键（订单 id / 订阅+交易 id）双重去重；Creem 重试（30s/5m/30m/6h）
// 与 dashboard 手动重发（新 evt id）都不会重复入账。$0 订单（100% 折扣）也照常入账：
// 只认订单状态 paid/completed，不认金额。
async function verifyCreemSignature(rawBody, signature, secret) {
  try {
    const key = await crypto.subtle.importKey(
      "raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
    );
    const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(rawBody));
    const hex = [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
    return constantTimeEqual(hex, String(signature || "").trim().toLowerCase());
  } catch {
    return false;
  }
}

// 通过 metadata / checkout id / 邮箱找回 DrawVox 用户（webhook 里 Creem 只认它的客户）。
async function resolveBillingUser(env, { metadata, checkoutId, customerEmail }) {
  const metaUserId = metadata && typeof metadata.drawvox_user_id === "string" ? metadata.drawvox_user_id : null;
  if (metaUserId) {
    const u = await env.DB.prepare(`SELECT id, email FROM users WHERE id = ?`).bind(metaUserId).first();
    if (u) return u;
  }
  if (checkoutId) {
    const o = await env.DB.prepare(
      `SELECT user_id FROM billing_orders WHERE creem_checkout_id = ?`
    ).bind(checkoutId).first();
    if (o) {
      const u = await env.DB.prepare(`SELECT id, email FROM users WHERE id = ?`).bind(o.user_id).first();
      if (u) return u;
    }
  }
  if (customerEmail) {
    const u = await env.DB.prepare(`SELECT id, email FROM users WHERE email = ?`).bind(customerEmail).first();
    if (u) return u;
  }
  return null;
}

async function handleCheckoutCompleted(env, event) {
  const obj = event.object || {};
  const order = obj.order || null;
  if (!order || !order.id) return { ok: true, ignored: "no_order" };
  const productId = (obj.product && obj.product.id) || order.product || null;
  const productKey = productKeyByCreemId(productId);
  if (!productKey) return { ok: true, ignored: "unknown_product" };
  const product = BILLING_PRODUCTS[productKey];
  const status = String(order.status || "").toLowerCase();
  if (status !== "paid" && status !== "completed") return { ok: true, ignored: `order_status_${status}` };

  const sub = obj.subscription || null;
  if (product.kind === "subscription" && !sub) return { ok: true, ignored: "no_subscription" };
  const txId = order.transaction || null;
  const dedupeKey = product.kind === "subscription" && sub && sub.id
    ? `sub:${sub.id}:${txId || toMs(sub.current_period_start_date)}`
    : `order:${order.id}`;
  const dup = await env.DB.prepare(`SELECT id FROM billing_events WHERE dedupe_key = ?`).bind(dedupeKey).first();
  if (dup) return { ok: true, deduped: true };

  const user = await resolveBillingUser(env, {
    metadata: obj.metadata,
    checkoutId: obj.id,
    customerEmail: obj.customer && obj.customer.email,
  });
  if (!user) return { ok: true, ignored: "unknown_user" };

  const t = now();
  const custId = (obj.customer && obj.customer.id) || null;
  const stmts = [
    env.DB.prepare(`INSERT INTO billing_events (id, dedupe_key, event_type, created_at) VALUES (?, ?, ?, ?)`)
      .bind(event.id, dedupeKey, event.eventType, t),
    // 先更新 checkout 时建的 pending 行；没有（直接在 Creem 付的）则 INSERT 一行。
    env.DB.prepare(`UPDATE billing_orders SET creem_order_id = ?, creem_subscription_id = ?, creem_customer_id = ?, status = 'paid', paid_at = ? WHERE creem_checkout_id = ? AND status = 'pending'`)
      .bind(order.id, sub ? sub.id : null, custId, t, obj.id),
    env.DB.prepare(`INSERT INTO billing_orders (id, user_id, product_key, kind, points, amount_cents, currency, creem_checkout_id, creem_order_id, creem_subscription_id, creem_customer_id, status, created_at, paid_at)
      SELECT ?, ?, ?, ?, ?, ?, 'usd', ?, ?, ?, ?, 'paid', ?, ? WHERE NOT EXISTS (SELECT 1 FROM billing_orders WHERE creem_checkout_id = ?)`)
      .bind(newId(), user.id, productKey, product.kind, product.points, product.amount_cents, obj.id, order.id, sub ? sub.id : null, custId, t, t, obj.id),
  ];
  if (product.kind === "pack") {
    stmts.push(ledgerInsert(env, user.id, product.points, "points_pack", order.id, t));
  } else {
    const periodStart = toMs(sub.current_period_start_date) || t;
    const periodEnd = toMs(sub.current_period_end_date);
    stmts.push(
      env.DB.prepare(`INSERT INTO billing_subscriptions (id, user_id, product_key, points, status, current_period_start, current_period_end, last_tx_id, granted_points, granted_at, created_at, updated_at, canceled_at)
        VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?, NULL)
        ON CONFLICT(id) DO UPDATE SET product_key = excluded.product_key, points = excluded.points, status = 'active',
          current_period_start = excluded.current_period_start, current_period_end = excluded.current_period_end,
          last_tx_id = excluded.last_tx_id, granted_points = excluded.granted_points, granted_at = excluded.granted_at,
          updated_at = excluded.updated_at`)
        .bind(sub.id, user.id, productKey, product.points, periodStart, periodEnd, txId, product.points, t, t, t),
      ledgerInsert(env, user.id, product.points, "subscription", order.id, t),
    );
  }
  await env.DB.batch(stmts);
  return { ok: true, credited: product.points };
}

async function handleSubscriptionPaid(env, event) {
  const sub = event.object || {};
  if (!sub.id) return { ok: true, ignored: "no_subscription" };
  const productId = (sub.product && sub.product.id) || null;
  const productKey = productKeyByCreemId(productId);
  if (!productKey) return { ok: true, ignored: "unknown_product" };
  const product = BILLING_PRODUCTS[productKey];
  const tx = sub.last_transaction || null;
  const txId = (tx && tx.id) || sub.last_transaction_id || null;
  const periodMs = (tx && tx.period_start ? Number(tx.period_start) : null) || toMs(sub.current_period_start_date);
  const dedupeKey = `sub:${sub.id}:${txId || periodMs}`;
  const dup = await env.DB.prepare(`SELECT id FROM billing_events WHERE dedupe_key = ?`).bind(dedupeKey).first();
  if (dup) return { ok: true, deduped: true };

  const user = await resolveBillingUser(env, {
    metadata: sub.metadata,
    checkoutId: null,
    customerEmail: sub.customer && sub.customer.email,
  });
  if (!user) return { ok: true, ignored: "unknown_user" };

  // 续费：先把上期未花完的订阅点过期扣除（不结转），再入账当月点数。
  const t = now();
  const existing = await env.DB.prepare(`SELECT * FROM billing_subscriptions WHERE id = ?`).bind(sub.id).first();
  const stmts = [
    env.DB.prepare(`INSERT INTO billing_events (id, dedupe_key, event_type, created_at) VALUES (?, ?, ?, ?)`)
      .bind(event.id, dedupeKey, event.eventType, t),
  ];
  if (existing && existing.last_tx_id && existing.last_tx_id !== txId) {
    const expire = await subscriptionExpiryDelta(env, user.id, existing);
    if (expire > 0) {
      // P0-2：过期扣除在 SQL 内封顶到当前余额，balance_after 永远 >= 0。
      stmts.push(ledgerInsertCapped(env, user.id, expire, "subscription_expire", null, t));
    }
  }
  const periodStart = toMs(sub.current_period_start_date) || periodMs || t;
  const periodEnd = toMs(sub.current_period_end_date);
  const orderId = (tx && tx.order) || null;
  stmts.push(
    env.DB.prepare(`INSERT INTO billing_subscriptions (id, user_id, product_key, points, status, current_period_start, current_period_end, last_tx_id, granted_points, granted_at, created_at, updated_at, canceled_at)
      VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?, NULL)
      ON CONFLICT(id) DO UPDATE SET product_key = excluded.product_key, points = excluded.points, status = 'active',
        current_period_start = excluded.current_period_start, current_period_end = excluded.current_period_end,
        last_tx_id = excluded.last_tx_id, granted_points = excluded.granted_points, granted_at = excluded.granted_at,
        updated_at = excluded.updated_at, canceled_at = NULL`)
      .bind(sub.id, user.id, productKey, product.points, periodStart, periodEnd, txId, product.points, t, t, t),
  );
  if (orderId) {
    stmts.push(
      env.DB.prepare(`INSERT INTO billing_orders (id, user_id, product_key, kind, points, amount_cents, currency, creem_checkout_id, creem_order_id, creem_subscription_id, creem_customer_id, status, created_at, paid_at)
        SELECT ?, ?, ?, 'subscription', ?, ?, 'usd', NULL, ?, ?, ?, 'paid', ?, ? WHERE NOT EXISTS (SELECT 1 FROM billing_orders WHERE creem_order_id = ?)`)
        .bind(newId(), user.id, productKey, product.points, product.amount_cents, orderId, sub.id, sub.customer && sub.customer.id, t, t, orderId),
    );
  }
  stmts.push(ledgerInsert(env, user.id, product.points, "subscription", orderId, t));
  await env.DB.batch(stmts);
  return { ok: true, credited: product.points };
}

// 只同步订阅状态、不入账（active / update / scheduled_cancel / canceled /
// expired / past_due / unpaid / paused）。expired 到期时把当期剩余订阅点过期扣掉。
async function handleSubscriptionStatus(env, event) {
  const sub = event.object || {};
  if (!sub.id) return { ok: true, ignored: "no_subscription" };
  const statusMap = {
    "subscription.active": "active",
    "subscription.update": null, // 保留 Creem 自带状态
    "subscription.scheduled_cancel": "scheduled_cancel",
    "subscription.canceled": "canceled",
    "subscription.expired": "expired",
    "subscription.past_due": "past_due",
    "subscription.unpaid": "unpaid",
    "subscription.paused": "paused",
  };
  const status = statusMap[event.eventType] || sub.status || null;
  const t = now();
  const existing = await env.DB.prepare(`SELECT * FROM billing_subscriptions WHERE id = ?`).bind(sub.id).first();
  const stmts = [
    env.DB.prepare(`INSERT INTO billing_events (id, dedupe_key, event_type, created_at) VALUES (?, ?, ?, ?)`)
      .bind(event.id, `status:${sub.id}:${event.id}`, event.eventType, t),
  ];
  if (existing) {
    if (event.eventType === "subscription.expired") {
      const expire = await subscriptionExpiryDelta(env, existing.user_id, existing);
      if (expire > 0) {
        // P0-2：过期扣除在 SQL 内封顶到当前余额，balance_after 永远 >= 0。
        stmts.push(ledgerInsertCapped(env, existing.user_id, expire, "subscription_expire", null, t));
      }
    }
    stmts.push(
      env.DB.prepare(`UPDATE billing_subscriptions SET status = COALESCE(?, status),
        current_period_start = COALESCE(?, current_period_start), current_period_end = COALESCE(?, current_period_end),
        canceled_at = ?, updated_at = ? WHERE id = ?`)
        .bind(status, toMs(sub.current_period_start_date), toMs(sub.current_period_end_date),
          event.eventType === "subscription.canceled" ? (toMs(sub.canceled_at) || t) : existing.canceled_at, t, sub.id),
    );
    if (event.eventType === "subscription.expired") {
      stmts.push(env.DB.prepare(`UPDATE billing_subscriptions SET granted_points = 0 WHERE id = ?`).bind(sub.id));
    }
  }
  await env.DB.batch(stmts);
  return { ok: true, synced: true };
}

// refund.created：订单标 refunded；已入账且未花掉的点数扣回（最多扣到余额 0）。
// 事件体形状按 Creem 文档为 transaction（order + refunded_amount）；字段缺失时只标状态、不扣点。
async function handleRefund(env, event) {
  const obj = event.object || {};
  const orderId = (obj.order && obj.order.id) || obj.order || obj.order_id || null;
  const t = now();
  const stmts = [
    env.DB.prepare(`INSERT INTO billing_events (id, dedupe_key, event_type, created_at) VALUES (?, ?, ?, ?)`)
      .bind(event.id, `refund:${(obj.id || obj.transaction_id || event.id)}`, event.eventType, t),
  ];
  if (!orderId) { await env.DB.batch(stmts); return { ok: true, ignored: "no_order" }; }
  const orderRow = await env.DB.prepare(
    `SELECT * FROM billing_orders WHERE creem_order_id = ? AND status = 'paid'`
  ).bind(orderId).first();
  if (!orderRow) { await env.DB.batch(stmts); return { ok: true, ignored: "order_not_paid" }; }
  // P0-2：扣回金额在 SQL 内封顶到当前余额（ledgerInsertCapped），余额 0 时不记账。
  stmts.push(
    env.DB.prepare(`UPDATE billing_orders SET status = 'refunded' WHERE id = ?`).bind(orderRow.id),
    ledgerInsertCapped(env, orderRow.user_id, orderRow.points, "refund", orderId, t),
  );
  await env.DB.batch(stmts);
  return { ok: true, refunded: true };
}

async function handleBillingEvent(env, event) {
  const seen = await env.DB.prepare(`SELECT id FROM billing_events WHERE id = ?`).bind(event.id).first();
  if (seen) return { ok: true, deduped: true };
  switch (event.eventType) {
    case "checkout.completed": return handleCheckoutCompleted(env, event);
    case "subscription.paid": return handleSubscriptionPaid(env, event);
    case "subscription.active":
    case "subscription.update":
    case "subscription.scheduled_cancel":
    case "subscription.canceled":
    case "subscription.expired":
    case "subscription.past_due":
    case "subscription.unpaid":
    case "subscription.paused": return handleSubscriptionStatus(env, event);
    case "refund.created": return handleRefund(env, event);
    default: return { ok: true, ignored: "unknown_event" };
  }
}

async function billingWebhook(request, env) {
  const secret = env.CREEM_WEBHOOK_SECRET;
  if (!secret) return { data: { error: "webhook_not_configured" }, status: 503 };
  const signature = request.headers.get("creem-signature");
  const raw = await request.text();
  if (!signature || !(await verifyCreemSignature(raw, signature, secret))) {
    return { data: { error: "invalid_signature" }, status: 401 };
  }
  let event;
  try { event = JSON.parse(raw); } catch { return { data: { error: "bad_json" }, status: 400 }; }
  if (!event || typeof event.eventType !== "string" || !event.id) {
    return { data: { error: "bad_event" }, status: 400 };
  }
  try {
    const r = await handleBillingEvent(env, event);
    return { data: r, status: 200 };
  } catch (e) {
    console.error("billing webhook failed", e && e.message);
    // 500 让 Creem 按退避重试；不要对处理失败回 200（会丢单）。
    return { data: { error: "webhook_failed" }, status: 500 };
  }
}

// Cron 兜底：周期已结束、仍有未过期订阅点的订阅，把剩余点过期扣掉（不依赖 webhook 到达）。
// 放在 runCron 最前面、不依赖 APIMART_API_KEY；失败只记日志，不影响生成链路。
async function expireStaleSubscriptions(env) {
  try {
    const { results } = await env.DB.prepare(
      `SELECT * FROM billing_subscriptions
        WHERE granted_points > 0 AND current_period_end IS NOT NULL AND current_period_end < ?
          AND status IN ('active', 'scheduled_cancel', 'canceled', 'past_due', 'unpaid', 'paused')
        LIMIT 50`
    ).bind(now()).all();
    for (const sub of results || []) {
      const expire = await subscriptionExpiryDelta(env, sub.user_id, sub);
      if (!expire) continue;
      await env.DB.batch([
        env.DB.prepare(`UPDATE billing_subscriptions SET granted_points = 0, updated_at = ? WHERE id = ?`)
          .bind(now(), sub.id),
        ledgerInsertCapped(env, sub.user_id, expire, "subscription_expire", null, now()),
      ]);
    }
  } catch (e) {
    console.error("subscription expiry sweep failed", e && e.message);
  }
}

// Phase 2 2b: 生成任务 / APIMart / Cron ----
// 提示词拼装与 packages/shared/prompt-template.js 同源：固定顺序
// 画风 → 身份 → 姿势 → 服装，确定性模板，零 LLM。
// 画风/姿势图是公开 URL，直接进 image_urls；身份照片与锚图在 R2 里不公开，
// 先经 /v1/uploads/images 换 URL 再进 image_urls。

const APIMART_BASE = "https://api.apimart.ai/v1";
const JOB_TIMEOUT_MS = 15 * 60 * 1000;
const MAX_CONCURRENT_JOBS = 2;
const MAX_JOBS_PER_DAY = 50;
const MAX_POLL_ERRORS = 3;
const CRON_BATCH = 5;
const POINTS_GENERATE_STANDARD = 2;
const POINTS_GENERATE_EXTRA_STAGE = 2;
const POINTS_GENERATE_HD = 8;

function pointsForJob({ tier, stages }) {
  if (tier === "hd") return POINTS_GENERATE_HD;
  return POINTS_GENERATE_STANDARD + (stages > 1 ? POINTS_GENERATE_EXTRA_STAGE : 0);
}

function findStyle(styleId) {
  return CATALOG.styles.find((s) => s.id === styleId) || null;
}

function findPose(poseId) {
  for (const [group, poses] of Object.entries(CATALOG.pose_groups)) {
    const p = poses.find((x) => x.id === poseId);
    if (p) return { group, pose: p };
  }
  return null;
}

function findOutfit(outfitId) {
  if (!outfitId) return null;
  const slot = CATALOG.outfit_slots.find((o) => o.id === outfitId);
  if (slot) return { kind: "slot", id: slot.id, group: slot.group, keep_en: slot.keep_en, name_en: slot.name_en };
  const def = CATALOG.outfit_defaults.find((o) => o.id === outfitId);
  if (def) return { kind: "default", id: def.id };
  return undefined;
}

// 场景：第五个正交选择器（2026-11-10）。null / "plain" = 纯白底（默认）。
function findScene(sceneId) {
  if (!sceneId || sceneId === "plain") return null;
  return CATALOG.scenes.find((s) => s.id === sceneId) || undefined;
}

// 表情：第六个正交选择器（2026-11-10）。null = 中性表情（照片里本来的表情）。
function findExpression(expressionId) {
  if (!expressionId) return null;
  return CATALOG.expressions.find((e) => e.id === expressionId) || undefined;
}

// 图片比例（2026-11-10）。null / 缺省 = 默认 3:4；比例直接传给 APIMart 的 size 参数。
function findRatio(ratioId) {
  if (!ratioId) return null;
  return CATALOG.ratios.find((r) => r.id === ratioId) || undefined;
}

// ---- APIMart 客户端（Worker 内直调，密钥只读 env.APIMART_API_KEY） ----

function apimartError(prefix, status, data) {
  const err = new Error(`${prefix}: ${status} ${JSON.stringify(data).slice(0, 300)}`);
  err.status = status;
  return err;
}

async function apimartUpload(env, bytes, filename, contentType) {
  const form = new FormData();
  form.append("file", new Blob([bytes], { type: contentType }), filename);
  const resp = await fetch(`${APIMART_BASE}/uploads/images`, {
    method: "POST",
    headers: { Authorization: `Bearer ${env.APIMART_API_KEY}` },
    body: form,
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw apimartError("apimart upload failed", resp.status, data);
  const url = data.url || (data.data && data.data.url);
  if (!url) throw new Error(`apimart upload returned no url: ${JSON.stringify(data).slice(0, 300)}`);
  return url;
}

// ---- Creem 内容审核 ----
// 生成前筛查：decision 只有 allow 才放行；flag 与 deny 都拦；接口失败 fail closed。
// 接在生成接口扣点/建任务之前；CREEM_API_KEY 为 Worker 密钥（live key，creem_ 开头）。
async function moderatePrompt(env, prompt, externalId) {
  const key = env.CREEM_API_KEY;
  if (!key) throw new Error("moderation not configured: CREEM_API_KEY missing");
  const resp = await fetch("https://api.creem.io/v1/moderation/prompt", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-api-key": key },
    body: JSON.stringify({ prompt, external_id: externalId }),
  });
  if (!resp.ok) throw new Error(`moderation api http ${resp.status}`);
  const data = await resp.json().catch(() => ({}));
  if (!data || typeof data.decision !== "string") throw new Error("moderation api bad response");
  return data.decision; // allow | flag | deny
}

async function apimartSubmit(env, payload) {
  const resp = await fetch(`${APIMART_BASE}/images/generations`, {
    method: "POST",
    headers: { Authorization: `Bearer ${env.APIMART_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw apimartError("apimart submit failed", resp.status, data);
  const d = data.data;
  const taskId =
    (Array.isArray(d) && d[0] && (d[0].task_id || d[0].id)) ||
    (d && (d.task_id || d.id)) ||
    data.task_id ||
    data.id;
  if (!taskId) throw new Error(`apimart submit returned no task_id: ${JSON.stringify(data).slice(0, 300)}`);
  return taskId;
}

async function apimartTask(env, taskId) {
  const resp = await fetch(`${APIMART_BASE}/tasks/${taskId}`, {
    headers: { Authorization: `Bearer ${env.APIMART_API_KEY}` },
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw apimartError("apimart task lookup failed", resp.status, data);
  return data.data && typeof data.data === "object" ? data.data : data;
}

function apimartResultUrl(task) {
  const images = task.result && task.result.images;
  if (!images || !images.length) return null;
  const first = images[0];
  const u = first && first.url;
  if (Array.isArray(u)) return u[0] || null;
  return u || null;
}

// ---- 确定性提示词拼装（与 prompt-template.js 同款配方） ----

function rangeLabel(nos) {
  if (nos.length === 1) return `Image ${nos[0]}`;
  return `Images ${nos[0]}-${nos[nos.length - 1]}`;
}

// stage: 1 = 两段型的第一段（flare 出身份锚图）；2 = 两段型的第二段；0 = 一段型。
// identity: 已换好 URL 的身份图列表 [{ slot, url }]；stage 2 时只含一张锚图。
// scene: 场景对象或 null；sceneStrong: true 时加"空间主导权 + 落地"强化句。
// sceneUploadUrl: 用户上传的场景图已换好的 URL 或 null（与预设 scene 互斥）。
//   只进第二段 / 一段型的唯一调用（第一段锚图保持干净白底），且默认走强模式：
//   照片只定义地方，不取人；模型按输出画幅重构场景。
// expression: 表情对象或 null；只进第二段 / 一段型的唯一调用（第一段锚图保持中性）。
// 两段型的第一段不带场景和表情（锚图保持干净白底、中性表情）；场景和表情只进第二段 / 一段型的唯一调用。
// ratio: 输出比例，直接作为 APIMart 的 size 参数；第一段锚图恒为默认 3:4（只做身份参考）。
function buildGenerationCall({ style, stage, identity, pose, outfit, framing, tier, scene = null, sceneStrong = false, sceneUploadUrl = null, expression = null, ratio = "3:4" }) {
  const isStage1 = stage === 1 && style.stage_count > 1;
  const model = isStage1 ? "gpt-image-2.5-flare" : "gpt-image-2.5-sunburst";
  const quality = isStage1 ? "medium" : tier === "hd" ? "high" : "medium";
  const resolution = tier === "hd" ? "2k" : "1k";

  // Photo styles (group FI): same recipe, photographic language instead of
  // drawing language. Marker is the style id prefix (group "FI").
  const isPhoto = style.group === "FI" || style.id.startsWith("FI-");
  const drawVerb = isPhoto ? "Photograph" : "Draw";
  const drawVerbLow = isPhoto ? "photograph" : "draw";
  const styleNoun = isPhoto ? "photographic style" : "drawing style";
  const styleKind = isPhoto ? "photographic style" : "hand-drawn style";
  const styleOnly = isPhoto ? "photographic look" : "drawing language";

  const image_urls = [];
  let styleNo = 0;
  if (style.needsRefImage) {
    image_urls.push(style.refImage);
    styleNo = image_urls.length;
  }
  const styleRef = style.needsRefImage ? `Image ${styleNo}` : "the TARGET STYLE described above";
  const identityNos = identity.map((_, i) => image_urls.length + i + 1);
  for (const item of identity) image_urls.push(item.url);
  let poseNo = 0;
  if (pose) {
    image_urls.push(pose.image);
    poseNo = image_urls.length;
  }
  let sceneUploadNo = 0;
  if (sceneUploadUrl && !isStage1) {
    image_urls.push(sceneUploadUrl);
    sceneUploadNo = image_urls.length;
  }

  const lines = [];
  if (style.needsRefImage) {
    lines.push(`${styleRef} = TARGET STYLE only (${styleKind} ${style.id}, ${style.name_en}): ${style.traits} Do not copy ${styleRef}'s subject, hairstyle, clothing, hand pose or composition — only its ${styleOnly}.`);
  } else {
    lines.push(`TARGET STYLE (${styleKind} ${style.id}, ${style.name_en}): ${style.traits}`);
  }

  const fullBody = !!pose || framing === "full";
  if (isStage1) {
    const slots = identity.map((x) => x.slot).join(", ");
    lines.push(`${rangeLabel(identityNos)} = THE PERSON (identity only): photos of the same person (${slots}). ${isPhoto ? "Photograph this person in the photographic style of " + style.id : "Draw this person as a hand-drawn character illustration in the " + style.id + " style"}. Identity is the top priority: recognizably the same person — same face shape, same hair, same overall vibe.`);
    lines.push("Upper-body portrait.");
  } else if (stage === 2) {
    lines.push(`${rangeLabel(identityNos)} = THE PERSON (identity only): the stage-1 portrait of the same person. Do not copy ${rangeLabel(identityNos)}'s rendering or composition.`);
    if (pose) {
      lines.push(`Image ${poseNo} = POSE AND FRAMING only (a blank mannequin drawing): copy the pose and full-body framing exactly — ${pose.desc_en}. Do NOT ${isPhoto ? "include" : "draw"} any object the mannequin is holding (phone, cup, book, etc.) — copy only the body's position and the angles of the arms and legs, never the mannequin's props. Do NOT ${isPhoto ? "include" : "draw"} the mannequin itself: no joint circles, no blank cross face, no doll body — ${drawVerbLow} a real person with a face and hair.`);
    }
    lines.push(`${isPhoto ? "Photograph the person from " + rangeLabel(identityNos) + " again, completely in the photographic style of " + styleRef + ". STYLE IS THE TOP PRIORITY in this shot." : "Redraw the person from " + rangeLabel(identityNos) + " completely in the drawing style of " + styleRef + ". STYLE IS THE TOP PRIORITY in this redraw."}${fullBody ? (pose ? " " + drawVerb + " them full body in that exact pose, in the style of " + styleRef + "." : " " + drawVerb + " them full body, in the style of " + styleRef + ".") : " " + drawVerb + " them as an upper-body portrait, in the style of " + styleRef + "."}`);
  } else {
    const slots = identity.map((x) => x.slot).join(", ");
    lines.push(`${rangeLabel(identityNos)} = THE PERSON (identity only): photos of the same person (${slots}). Identity is the top priority: recognizably the same person — same face shape, same hair, same overall vibe.`);
    if (pose) {
      lines.push(`Image ${poseNo} = POSE AND FRAMING only (a blank mannequin drawing): copy the pose and full-body framing exactly — ${pose.desc_en}. Do NOT ${isPhoto ? "include" : "draw"} any object the mannequin is holding (phone, cup, book, etc.) — copy only the body's position and the angles of the arms and legs, never the mannequin's props. Do NOT ${isPhoto ? "include" : "draw"} the mannequin itself: no joint circles, no blank cross face, no doll body — ${drawVerbLow} a real person with a face and hair.`);
    }
    lines.push(`${drawVerb} the person from ${rangeLabel(identityNos)}${fullBody ? (pose ? " full body in that exact pose" : " full body") : " as an upper-body portrait"} in the ${styleNoun} of ${styleRef}. ${isPhoto ? "Photorealistic. " : ""}STYLE IS THE TOP PRIORITY.`);
  }

  if (outfit && outfit.kind === "slot") {
    lines.push(outfit.keep_en
      ? `Outfit: the person wears ${outfit.keep_en}.`
      : `Outfit: the person wears a ${outfit.group} outfit.`);
  } else if (outfit && outfit.id === "own-clothes") {
    lines.push("Outfit: keep the clothes from the reference photos.");
  }
  if (scene && !isStage1) {
    if (sceneStrong) {
      lines.push(`Ignore the plain white background of the pose reference image. ${isPhoto ? "Render" : "Paint"} the background as: ${scene.fragment}, in the same ${styleNoun} as the person, with the light coming from the same direction as the light on the person.`);
      if (pose) {
        const sitting = String(pose.desc_en || "").startsWith("sitting");
        lines.push(sitting
          ? "The person sits on the ground or on a seat in the scene, body in contact with the seat or the ground, feet resting on the ground, with a soft contact shadow where the body meets the ground."
          : "The person stands on the ground of the scene, feet planted on the ground, with a soft contact shadow under the feet.");
      }
    } else {
      lines.push(`Background: ${scene.fragment}, ${isPhoto ? "shot" : "painted"} in the same ${styleNoun} as the person.`);
    }
  }
  if (sceneUploadUrl && !isStage1) {
    lines.push(`Image ${sceneUploadNo} = THE SCENE (background reference only): a photo of a real place. Use it as the background: keep its layout, main objects and lighting, ${isPhoto ? "re-shot" : "repainted"} in the same ${styleNoun} as the person, recomposed to fill the whole frame in the output aspect ratio. Do NOT copy any people in this photo — the scene defines the place only.`);
    lines.push(`Ignore the plain white background of the pose reference image. ${isPhoto ? "Render" : "Paint"} the background from Image ${sceneUploadNo}, in the same ${styleNoun} as the person, with the light coming from the same direction as the light on the person.`);
    if (pose) {
      const sitting = String(pose.desc_en || "").startsWith("sitting");
      lines.push(sitting
        ? "The person sits on the ground or on a seat in the scene, body in contact with the seat or the ground, feet resting on the ground, with a soft contact shadow where the body meets the ground."
        : "The person stands on the ground of the scene, feet planted on the ground, with a soft contact shadow under the feet.");
    }
  }
  if (expression && !isStage1) {
    lines.push(`Expression: ${expression.fragment}. Keep the same face as the reference photos, only the expression changes.`);
  }
  lines.push("No text, no watermark.");
  return { model, prompt: lines.join("\n"), image_urls, size: ratio, resolution, quality, n: 1, output_format: "png" };
}

// ---- 生成任务接口 ----

function publicJob(row, output) {
  const job = {
    id: row.id,
    character_id: row.character_id,
    style_id: row.style_id,
    pose_id: row.pose_id,
    outfit_id: row.outfit_id,
    tier: row.tier,
    framing: row.framing || null,
    stage: row.stage,
    stage_count: row.stage_count,
    status: row.status,
    points_cost: row.points_cost,
    scene_id: row.scene_id || null,
    scene_strong: row.scene_strong ? true : false,
    scene_upload_id: row.scene_upload_id || null,
    expression_id: row.expression_id || null,
    ratio: row.ratio || "3:4",
    error: row.error || null,
    created_at: row.created_at,
    updated_at: row.updated_at,
    finished_at: row.finished_at || null,
  };
  if (output) job.output = { r2_key: output.r2_key, file_url: `/api/files/${output.r2_key}` };
  return job;
}

async function createJob(request, env, user) {
  let body;
  try { body = await request.json(); } catch { return { data: { error: "bad_json" }, status: 400 }; }
  const characterId = String(body.character_id || "");
  const styleId = String(body.style_id || "");
  const poseId = body.pose_id ? String(body.pose_id) : null;
  const outfitId = body.outfit_id ? String(body.outfit_id) : null;
  const tier = body.tier ? String(body.tier) : "standard";
  const framing = body.framing ? String(body.framing) : null;
  const sceneId = body.scene_id ? String(body.scene_id) : null;
  const sceneStrong = body.scene_strong === true;
  const sceneUploadId = body.scene_upload_id ? String(body.scene_upload_id) : null;
  const expressionId = body.expression_id ? String(body.expression_id) : null;
  const ratioId = body.ratio ? String(body.ratio) : null;
  if (!characterId || !styleId) return { data: { error: "invalid_input" }, status: 400 };
  if (tier !== "standard" && tier !== "hd") return { data: { error: "invalid_tier" }, status: 400 };
  if (framing && framing !== "upper" && framing !== "full") return { data: { error: "invalid_framing" }, status: 400 };

  const style = findStyle(styleId);
  if (!style) return { data: { error: "invalid_style" }, status: 400 };
  let pose = null;
  if (poseId) {
    const found = findPose(poseId);
    if (!found) return { data: { error: "invalid_pose" }, status: 400 };
    pose = found.pose;
  }
  let outfit = null;
  if (outfitId) {
    outfit = findOutfit(outfitId);
    if (outfit === undefined) return { data: { error: "invalid_outfit" }, status: 400 };
  }
  const scene = findScene(sceneId);
  if (scene === undefined) return { data: { error: "invalid_scene" }, status: 400 };
  // 上传场景与预设场景互斥（一次一个场景）；上传的图必须是本人的。
  let sceneUpload = null;
  if (sceneUploadId) {
    if (scene) return { data: { error: "conflicting_scene" }, status: 400 };
    sceneUpload = await env.DB.prepare(
      `SELECT id, r2_key FROM scene_uploads WHERE id = ? AND user_id = ?`
    ).bind(sceneUploadId, user.id).first();
    if (!sceneUpload) return { data: { error: "invalid_scene_upload" }, status: 400 };
  }
  const expression = findExpression(expressionId);
  if (expression === undefined) return { data: { error: "invalid_expression" }, status: 400 };
  const ratio = findRatio(ratioId);
  if (ratio === undefined) return { data: { error: "invalid_ratio" }, status: 400 };

  const character = await getOwnCharacter(env, user, characterId);
  if (!character) return { data: { error: "not_found" }, status: 404 };
  const { results: photoRows } = await env.DB.prepare(
    `SELECT slot, r2_key FROM photos WHERE character_id = ?`
  ).bind(characterId).all();
  const slots = {};
  for (const r of photoRows || []) slots[r.slot] = r.r2_key;
  if (!slots.front || !slots.side) return { data: { error: "character_incomplete" }, status: 400 };

  const cost = pointsForJob({ tier, stages: style.stage_count });
  const balance = await getBalance(env, user.id);
  if (balance < cost) return { data: { error: "insufficient_points", balance, required: cost }, status: 402 };

  const conc = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM jobs WHERE user_id = ? AND status IN ('queued','running')`
  ).bind(user.id).first();
  if (conc && conc.n >= MAX_CONCURRENT_JOBS) {
    return { data: { error: "too_many_jobs", limit: MAX_CONCURRENT_JOBS }, status: 429 };
  }
  const dayStart = new Date();
  dayStart.setUTCHours(0, 0, 0, 0);
  const day = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM jobs WHERE user_id = ? AND created_at >= ?`
  ).bind(user.id, dayStart.getTime()).first();
  if (day && day.n >= MAX_JOBS_PER_DAY) {
    return { data: { error: "daily_limit", limit: MAX_JOBS_PER_DAY }, status: 429 };
  }

  // A pose always forces full body (2026-11-13, Perez): the pose
  // reference is a full-body mannequin, and the prompt would contradict
  // itself (upper-body portrait + "copy the full-body framing") if a
  // pose were combined with Bust. The frontend enforces the same rule;
  // this is the backstop for direct API / Remix requests.
  const effectiveFraming = pose ? "full" : (framing || "upper");
  const jobId = newId();
  const t = now();
  const recipeVersion = `style-${styleId}${scene ? "-scene-v1" : "-v0"}${expression ? "-expr-v1" : ""}${sceneUpload ? "-scu-v1" : ""}`;

  // Creem 内容审核：筛查最终段的完整提示词（全部用户选择都已拼进提示词），扣点/建任务之前。
  // decision 只有 allow 才放行；flag 与 deny 都拦；接口失败 fail closed（不生成、不扣点）。
  const screenIdentity = style.stage_count > 1
    ? [{ slot: "anchor", url: "" }]
    : ["front", "side", "full"].filter((s) => slots[s]).map((slot) => ({ slot, url: "" }));
  const screenPrompt = buildGenerationCall({
    style, stage: style.stage_count > 1 ? 2 : 0, identity: screenIdentity, pose, outfit,
    framing: effectiveFraming, tier, scene, sceneStrong,
    sceneUploadUrl: sceneUpload ? "placeholder" : null, expression, ratio: ratio.id,
  }).prompt;
  let decision;
  try {
    decision = await moderatePrompt(env, screenPrompt, `job:${jobId}`);
  } catch (e) {
    console.log(`job ${jobId} moderation failed closed: ${e.message}`);
    return { data: { error: "moderation_unavailable" }, status: 503 };
  }
  if (decision !== "allow") {
    console.log(`job ${jobId} blocked by moderation: ${decision}`);
    return { data: { error: "content_blocked", decision }, status: 400 };
  }

  // P0-2：扣点与任务行同批写。守卫必须互不干扰对方读的状态：
  //   扣点先写，守卫看余额 + 并发 + 每日上限（写前快照）；
  //   任务行后写，守卫只看并发 + 每日上限（扣点不改 jobs 表）。
  // meta.changes 逐项检查：扣点成功但任务行没建（理论上不可能）时补退款；
  // 任务行已建但扣点失败时把任务标 failed（不退款——本来就没扣到点）。
  const jobGuard = {
    sql: `(SELECT COUNT(*) FROM jobs WHERE user_id = ? AND status IN ('queued','running')) < ? AND (SELECT COUNT(*) FROM jobs WHERE user_id = ? AND created_at >= ?) < ?`,
    params: [user.id, MAX_CONCURRENT_JOBS, user.id, dayStart.getTime(), MAX_JOBS_PER_DAY],
  };
  const results = await env.DB.batch([
    ledgerInsertGuarded(env, user.id, -cost, "generate", jobId, null, t, cost, jobGuard),
    env.DB.prepare(
      `INSERT INTO jobs (id, user_id, character_id, style_id, pose_id, outfit_id, tier, framing, stage_count, status, points_cost, recipe_version, scene_id, scene_strong, scene_upload_id, expression_id, ratio, created_at, updated_at)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?, ?, ?, ?, ?, ?, ?
       WHERE ${jobGuard.sql}`
    ).bind(jobId, user.id, characterId, styleId, poseId, outfitId, tier, effectiveFraming, style.stage_count, cost, recipeVersion, scene ? scene.id : null, sceneStrong ? 1 : 0, sceneUpload ? sceneUpload.id : null, expression ? expression.id : null, ratio ? ratio.id : "3:4", t, t, ...jobGuard.params),
  ]);
  const charged = results && results[0] && results[0].meta && results[0].meta.changes;
  const jobCreated = results && results[1] && results[1].meta && results[1].meta.changes;
  if (charged && !jobCreated) {
    // 理论上不可能（守卫相同）：补退款，别让钱卡在半路。
    console.log(`job ${jobId} charged but not created, refunding`);
    await env.DB.prepare(
      `INSERT INTO credit_ledger (id, user_id, delta, reason, job_id, order_id, balance_after, created_at)
       SELECT ?, ?, ?, 'refund', ?, NULL, (SELECT COALESCE(SUM(delta), 0) FROM credit_ledger WHERE user_id = ?) + ?, ?`
    ).bind(newId(), user.id, cost, jobId, user.id, cost, now()).run();
    return { data: { error: "too_many_jobs", limit: MAX_CONCURRENT_JOBS }, status: 429 };
  }
  if (!charged) {
    if (jobCreated) {
      // 任务行已建但扣点被并发条件拦下：标 failed，不退款（没扣到点）。
      await env.DB.prepare(
        `UPDATE jobs SET status = 'failed', error = ?, finished_at = ?, updated_at = ? WHERE id = ? AND status = 'queued'`
      ).bind("charge failed: limits changed during submission", now(), now(), jobId).run();
    }
    const balance2 = await getBalance(env, user.id);
    if (balance2 < cost) return { data: { error: "insufficient_points", balance: balance2, required: cost }, status: 402 };
    return { data: { error: "too_many_jobs", limit: MAX_CONCURRENT_JOBS }, status: 429 };
  }
  return {
    data: {
      job: {
        id: jobId, character_id: characterId, style_id: styleId, pose_id: poseId, outfit_id: outfitId,
        tier, framing: effectiveFraming, stage: 1, stage_count: style.stage_count, status: "queued",
        points_cost: cost, scene_id: scene ? scene.id : null, scene_strong: sceneStrong,
        scene_upload_id: sceneUpload ? sceneUpload.id : null,
        expression_id: expression ? expression.id : null, ratio: ratio ? ratio.id : "3:4",
        error: null, created_at: t, updated_at: t, finished_at: null,
      },
      balance: await getBalance(env, user.id),
    },
    status: 201,
  };
}

async function listJobs(env, user) {
  const { results } = await env.DB.prepare(
    `SELECT j.*, o.r2_key AS output_key FROM jobs j LEFT JOIN outputs o ON o.job_id = j.id
     WHERE j.user_id = ? ORDER BY j.created_at DESC, j.rowid DESC LIMIT 50`
  ).bind(user.id).all();
  return {
    data: { jobs: (results || []).map((r) => publicJob(r, r.output_key ? { r2_key: r.output_key } : null)) },
    status: 200,
  };
}

async function getJob(env, user, jobId) {
  const row = await env.DB.prepare(
    `SELECT * FROM jobs WHERE id = ? AND user_id = ?`
  ).bind(jobId, user.id).first();
  if (!row) return { data: { error: "not_found" }, status: 404 };
  const out = await env.DB.prepare(
    `SELECT r2_key FROM outputs WHERE job_id = ?`
  ).bind(jobId).first();
  return { data: { job: publicJob(row, out) }, status: 200 };
}

async function listOutputs(env, user) {
  const { results } = await env.DB.prepare(
    `SELECT o.id AS id, o.job_id AS job_id, o.r2_key AS r2_key, o.created_at AS created_at,
            o.published_at AS published_at, o.author_name AS author_name,
            j.style_id AS style_id, j.character_id AS character_id
       FROM outputs o JOIN jobs j ON j.id = o.job_id
      WHERE j.user_id = ? ORDER BY o.created_at DESC, o.rowid DESC LIMIT 50`
  ).bind(user.id).all();
  return {
    data: {
      outputs: (results || []).map((r) => {
        const s = findStyle(r.style_id);
        return {
          id: r.id, job_id: r.job_id, character_id: r.character_id,
          style_id: r.style_id, style_name: s ? s.name_en : r.style_id,
          r2_key: r.r2_key, file_url: `/api/files/${r.r2_key}`, created_at: r.created_at,
          published_at: r.published_at || null, author_name: r.author_name || null,
        };
      }),
    },
    status: 200,
  };
}

// ---- 投稿功能（2026-11-10）：公开画廊，直接发布模式 ----
// 公开画廊：不用登录。只返回已投稿的图（published_at 非空），按投稿时间倒序。
// 查询参数：style（画风 id 过滤）、limit（默认 24，最大 60）、offset（默认 0）。
async function listGallery(env, url) {
  const styleId = url.searchParams.get("style") || null;
  let limit = parseInt(url.searchParams.get("limit") || "24", 10);
  if (!Number.isFinite(limit) || limit < 1) limit = 24;
  if (limit > 60) limit = 60;
  let offset = parseInt(url.searchParams.get("offset") || "0", 10);
  if (!Number.isFinite(offset) || offset < 0) offset = 0;
  const where = ["o.published_at IS NOT NULL"];
  const params = [];
  if (styleId) { where.push("j.style_id = ?"); params.push(styleId); }
  const { results } = await env.DB.prepare(
    `SELECT o.id AS id, o.job_id AS job_id, o.r2_key AS r2_key, o.published_at AS published_at,
            o.author_name AS author_name, o.created_at AS created_at,
            j.style_id AS style_id, j.pose_id AS pose_id, j.scene_id AS scene_id,
            j.scene_upload_id AS scene_upload_id,
            j.expression_id AS expression_id, j.ratio AS ratio, j.framing AS framing
       FROM outputs o JOIN jobs j ON j.id = o.job_id
      WHERE ${where.join(" AND ")}
      ORDER BY o.published_at DESC, o.rowid DESC LIMIT ? OFFSET ?`
  ).bind(...params, limit, offset).all();
  const totalRow = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM outputs o JOIN jobs j ON j.id = o.job_id WHERE ${where.join(" AND ")}`
  ).bind(...params).first();
  return {
    data: {
      items: (results || []).map((r) => {
        const s = findStyle(r.style_id);
        const pose = r.pose_id ? (findPose(r.pose_id) || {}).pose : null;
        const scene = findScene(r.scene_id);
        const expr = findExpression(r.expression_id);
        return {
          id: r.id, job_id: r.job_id, file_url: `/api/files/${r.r2_key}`,
          author: r.author_name || "Anonymous",
          style_id: r.style_id, style_name: s ? s.name_en : r.style_id,
          pose_id: r.pose_id || null, pose_name: pose ? pose.name_en : null,
          scene_id: r.scene_id || null, scene_name: r.scene_upload_id ? "Custom scene" : (scene ? scene.name_en : null),
          scene_upload_id: r.scene_upload_id || null,
          expression_id: r.expression_id || null, expression_name: expr ? expr.name_en : null,
          ratio: r.ratio || "3:4", framing: r.framing || "upper",
          published_at: r.published_at, created_at: r.created_at,
        };
      }),
      total: totalRow ? totalRow.n : 0, limit, offset,
    },
    status: 200,
  };
}

// 投稿：只能投自己的图。body 可带 author_name（署名，可选，≤30 字符，空 = Anonymous）。
// 已投稿时重复调用是幂等的（只更新署名）。
async function publishOutput(request, env, user, outputId) {
  let authorName = null;
  try {
    const body = await request.json();
    if (body && typeof body.author_name === "string") {
      authorName = body.author_name.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 30) || null;
    }
  } catch { /* 空 body 当无署名 */ }
  const row = await env.DB.prepare(
    `SELECT o.id AS id FROM outputs o JOIN jobs j ON j.id = o.job_id
      WHERE o.id = ? AND j.user_id = ?`
  ).bind(outputId, user.id).first();
  if (!row) return { data: { error: "not_found" }, status: 404 };
  const t = now();
  await env.DB.prepare(
    `UPDATE outputs SET published_at = ?, author_name = ? WHERE id = ?`
  ).bind(t, authorName, outputId).run();
  return { data: { output: { id: outputId, published_at: t, author_name: authorName } }, status: 200 };
}

// 撤回投稿：本人或管理员。保留 author_name（再次投稿时不用重填）。
async function unpublishOutput(env, user, outputId) {
  const row = await env.DB.prepare(
    `SELECT o.id AS id, j.user_id AS user_id FROM outputs o JOIN jobs j ON j.id = o.job_id WHERE o.id = ?`
  ).bind(outputId).first();
  if (!row) return { data: { error: "not_found" }, status: 404 };
  if (row.user_id !== user.id && !isAdmin(env, user)) return { data: { error: "forbidden" }, status: 403 };
  await env.DB.prepare(`UPDATE outputs SET published_at = NULL WHERE id = ?`).bind(outputId).run();
  return { data: { output: { id: outputId, published_at: null } }, status: 200 };
}

// 举报：须登录；reason 可选（≤500 字符）。
// P2-3：每用户每图限 1 条有效举报（重复举报幂等返回，不新增）；
// 每用户每天限 10 条；同图累计 3 条不同用户举报才进管理员待处理列表（见 listReports）。
async function reportOutput(request, env, user, outputId) {
  const row = await env.DB.prepare(
    `SELECT id FROM outputs WHERE id = ? AND published_at IS NOT NULL`
  ).bind(outputId).first();
  if (!row) return { data: { error: "not_found" }, status: 404 };
  let reason = null;
  try {
    const body = await request.json();
    if (body && typeof body.reason === "string") reason = body.reason.trim().slice(0, 500) || null;
  } catch { /* 空 body 当无理由 */ }
  const dup = await env.DB.prepare(
    `SELECT id FROM reports WHERE output_id = ? AND reporter_user_id = ?`
  ).bind(outputId, user.id).first();
  if (dup) return { data: { ok: true, duplicate: true }, status: 200 };
  const dayStart = new Date(); dayStart.setUTCHours(0, 0, 0, 0);
  const dayCount = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM reports WHERE reporter_user_id = ? AND created_at >= ?`
  ).bind(user.id, dayStart.getTime()).first();
  if (dayCount && dayCount.n >= 10) return { data: { error: "report_limit" }, status: 429 };
  try {
    await env.DB.prepare(
      `INSERT INTO reports (id, output_id, reporter_user_id, reason, created_at) VALUES (?, ?, ?, ?, ?)`
    ).bind(newId(), outputId, user.id, reason, now()).run();
  } catch (e) {
    // 并发重复举报撞唯一索引时也幂等返回。
    if (String((e && e.message) || "").includes("UNIQUE")) return { data: { ok: true, duplicate: true }, status: 200 };
    throw e;
  }
  return { data: { ok: true }, status: 201 };
}

// 举报列表：仅管理员；只列累计 3 条以上不同用户举报的图（未达阈值的不进待处理列表）。
async function listReports(env, user) {
  if (!isAdmin(env, user)) return { data: { error: "forbidden" }, status: 403 };
  const { results } = await env.DB.prepare(
    `SELECT r.output_id AS output_id,
            o.r2_key AS r2_key, o.published_at AS published_at, o.author_name AS author_name,
            COUNT(DISTINCT r.reporter_user_id) AS report_count,
            MAX(r.created_at) AS latest_report_at,
            (SELECT r2.reason FROM reports r2 WHERE r2.output_id = r.output_id ORDER BY r2.created_at DESC LIMIT 1) AS latest_reason
       FROM reports r LEFT JOIN outputs o ON o.id = r.output_id
      GROUP BY r.output_id
      HAVING COUNT(DISTINCT r.reporter_user_id) >= 3
      ORDER BY latest_report_at DESC LIMIT 100`
  ).all();
  return { data: { reports: results || [] }, status: 200 };
}

// 取图（流式返回，不走 JSON）。已投稿的图公开可读（画廊用），其余只认主人。
// user 为 null 时只允许已投稿的图。
async function getFile(env, user, key) {
  if (!key) return { data: { error: "not_found" }, status: 404 };
  const pub = await env.DB.prepare(
    `SELECT 1 AS x FROM outputs WHERE r2_key = ? AND published_at IS NOT NULL`
  ).bind(key).first();
  const isPublic = !!pub;
  if (!isPublic) {
    if (!user) return { data: { error: "unauthorized" }, status: 401 };
    const prefix = `users/${user.id}/`;
    if (!key.startsWith(prefix)) return { data: { error: "forbidden" }, status: 403 };
  }
  const obj = await env.BUCKET.get(key);
  if (!obj) return { data: { error: "not_found" }, status: 404 };
  return {
    raw: obj.body,
    status: 200,
    headers: {
      "content-type": (obj.httpMetadata && obj.httpMetadata.contentType) || "image/png",
      "cache-control": isPublic ? "public, max-age=86400" : "private, max-age=3600",
      // P1-6：防 MIME 嗅探；P2-4 的响应头之一（inline，不当附件下载）。
      "X-Content-Type-Options": "nosniff",
      "Content-Disposition": "inline",
    },
  };
}

// ---- Cron：提交 queued → 轮询 running → 回图转存 R2 ----

async function failJob(env, job, reason) {
  const t = now();
  // P0-2：先把任务标 failed（只认 queued/running），changes 为 0 说明已有
  // 别的路径处理过它，直接返回，绝不重复退款。
  const res = await env.DB.prepare(
    `UPDATE jobs SET status = 'failed', error = ?, finished_at = ?, updated_at = ? WHERE id = ? AND status IN ('queued', 'running')`
  ).bind(String(reason).slice(0, 500), t, t, job.id).run();
  if (!res.meta || !res.meta.changes) {
    console.log(`job ${job.id} already failed, skipping refund`);
    return;
  }
  await env.DB.prepare(
    `INSERT INTO credit_ledger (id, user_id, delta, reason, job_id, order_id, balance_after, created_at)
     SELECT ?, ?, ?, 'refund', ?, NULL, (SELECT COALESCE(SUM(delta), 0) FROM credit_ledger WHERE user_id = ?) + ?, ?`
  ).bind(newId(), job.user_id, job.points_cost, job.id, job.user_id, job.points_cost, t).run();
  console.log(`job ${job.id} failed: ${reason}; refunded ${job.points_cost} points`);
}

async function uploadR2ImageToApimart(env, r2Key) {
  const obj = await env.BUCKET.get(r2Key);
  if (!obj) throw new Error(`r2 object missing: ${r2Key}`);
  const bytes = await obj.arrayBuffer();
  const contentType = (obj.httpMetadata && obj.httpMetadata.contentType) || "image/png";
  const filename = r2Key.split("/").pop() || "image.png";
  return apimartUpload(env, bytes, filename, contentType);
}

async function submitOneJob(env, job) {
  if (now() - job.created_at > JOB_TIMEOUT_MS) {
    await failJob(env, job, "submit timeout: job stayed queued over 15 minutes");
    return;
  }
  const character = await env.DB.prepare(
    `SELECT * FROM characters WHERE id = ? AND user_id = ? AND deleted_at IS NULL`
  ).bind(job.character_id, job.user_id).first();
  if (!character) {
    await failJob(env, job, "character deleted");
    return;
  }
  const style = findStyle(job.style_id);
  if (!style) {
    await failJob(env, job, `unknown style ${job.style_id}`);
    return;
  }
  const pose = job.pose_id ? (findPose(job.pose_id) || {}).pose : null;
  const outfit = findOutfit(job.outfit_id);
  const scene = findScene(job.scene_id);
  if (scene === undefined) {
    await failJob(env, job, `unknown scene ${job.scene_id}`);
    return;
  }
  const expression = findExpression(job.expression_id);
  if (expression === undefined) {
    await failJob(env, job, `unknown expression ${job.expression_id}`);
    return;
  }
  const ratio = job.ratio || "3:4";
  if (findRatio(ratio) === undefined) {
    await failJob(env, job, `unknown ratio ${ratio}`);
    return;
  }

  const { results: photoRows } = await env.DB.prepare(
    `SELECT slot, r2_key FROM photos WHERE character_id = ?`
  ).bind(job.character_id).all();
  const slots = {};
  for (const r of photoRows || []) slots[r.slot] = r.r2_key;
  if (!slots.front || !slots.side) {
    await failJob(env, job, "character photos missing");
    return;
  }

  let call;
  try {
    if (job.stage_count > 1 && job.stage === 1) {
      // 第一段：flare 快出身份锚图（上半身人像，不带姿势）
      const identity = [];
      for (const slot of ["front", "side", "full"]) {
        if (slots[slot]) identity.push({ slot, url: await uploadR2ImageToApimart(env, slots[slot]) });
      }
      call = buildGenerationCall({
        style, stage: 1, identity, pose: null, outfit: null,
        framing: "upper", tier: job.tier, scene: null, expression: null, ratio: "3:4",
      });
    } else {
      // 一段型，或两段型的第二段：sunburst 精修
      const identity = [];
      // 上传场景：只进第二段 / 一段型（第一段锚图不带）；R2 图先换 APIMart 链接。
      let sceneUploadUrl = null;
      if (job.scene_upload_id) {
        const row = await env.DB.prepare(
          `SELECT r2_key FROM scene_uploads WHERE id = ? AND user_id = ?`
        ).bind(job.scene_upload_id, job.user_id).first();
        if (!row) {
          await failJob(env, job, "scene upload missing");
          return;
        }
        sceneUploadUrl = await uploadR2ImageToApimart(env, row.r2_key);
      }
      if (job.stage_count > 1 && job.stage_ref) {
        identity.push({ slot: "anchor", url: await uploadR2ImageToApimart(env, job.stage_ref) });
      } else {
        for (const slot of ["front", "side", "full"]) {
          if (slots[slot]) identity.push({ slot, url: await uploadR2ImageToApimart(env, slots[slot]) });
        }
      }
      call = buildGenerationCall({
        style, stage: job.stage_count > 1 ? 2 : 0, identity, pose, outfit,
        framing: job.framing || (pose ? "full" : "upper"), tier: job.tier,
        scene, sceneStrong: !!job.scene_strong, sceneUploadUrl, expression, ratio,
      });
    }
    const taskId = await apimartSubmit(env, call);
    await env.DB.prepare(
      `UPDATE jobs SET status = 'running', apimart_task_id = ?, updated_at = ? WHERE id = ?`
    ).bind(taskId, now(), job.id).run();
    console.log(`job ${job.id} stage ${job.stage} submitted: task ${taskId} (${call.model}, ${call.quality}, ${call.resolution})`);
  } catch (e) {
    const status = e && e.status;
    if (status && status < 500 && status !== 429) {
      // 4xx（除 429 外）是确定性失败（坏提示词/坏图/余额问题），直接判 failed + 退款
      await failJob(env, job, e.message);
    } else {
      // 429 限流 / 网络抖动 / 5xx：留在 queued，下个 Cron 周期重试；15 分钟提交超时兜底
      await env.DB.prepare(
        `UPDATE jobs SET error = ?, updated_at = ? WHERE id = ?`
      ).bind(String(e.message || e).slice(0, 500), now(), job.id).run();
      console.log(`job ${job.id} submit retryable error: ${e.message}`);
    }
  }
}

async function handleCompletion(env, job, task) {
  const resultUrl = apimartResultUrl(task);
  if (!resultUrl) {
    await failJob(env, job, "apimart completed but returned no image url");
    return;
  }
  let bytes;
  try {
    const resp = await fetch(resultUrl);
    if (!resp.ok) throw new Error(`result download failed: ${resp.status}`);
    bytes = await resp.arrayBuffer();
  } catch (e) {
    // 结果图暂时下不到：记一次轮询异常，下个周期重试（3 次后判 failed）
    await recordPollError(env, job, e.message);
    return;
  }
  if (task.cost !== undefined) console.log(`job ${job.id} stage ${job.stage} apimart cost: ${task.cost}`);

  if (job.stage < job.stage_count) {
    // 第一段完成：存为身份锚图，任务回 queued 等第二段提交
    const anchorKey = `users/${job.user_id}/characters/${job.character_id}/anchor.png`;
    await env.BUCKET.put(anchorKey, bytes, { httpMetadata: { contentType: "image/png" } });
    await env.DB.batch([
      env.DB.prepare(`UPDATE characters SET anchor_key = ? WHERE id = ?`).bind(anchorKey, job.character_id),
      env.DB.prepare(
        `UPDATE jobs SET stage = 2, stage_ref = ?, apimart_task_id = NULL, status = 'queued', updated_at = ? WHERE id = ?`
      ).bind(anchorKey, now(), job.id),
    ]);
    console.log(`job ${job.id} stage 1 done, anchor saved, queued for stage 2`);
    return;
  }

  const outKey = `users/${job.user_id}/outputs/${job.id}.png`;
  await env.BUCKET.put(outKey, bytes, { httpMetadata: { contentType: "image/png" } });
  const t = now();
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO outputs (id, job_id, r2_key, created_at) VALUES (?, ?, ?, ?)`
    ).bind(newId(), job.id, outKey, t),
    env.DB.prepare(
      `UPDATE jobs SET status = 'done', finished_at = ?, updated_at = ? WHERE id = ?`
    ).bind(t, t, job.id),
  ]);
  console.log(`job ${job.id} done, output ${outKey}`);
}

async function recordPollError(env, job, message) {
  const row = await env.DB.prepare(
    `SELECT poll_errors FROM jobs WHERE id = ?`
  ).bind(job.id).first();
  const errors = (row ? row.poll_errors || 0 : 0) + 1;
  if (errors >= MAX_POLL_ERRORS) {
    await failJob(env, job, `poll failed ${errors} times: ${String(message).slice(0, 200)}`);
    return;
  }
  await env.DB.prepare(
    `UPDATE jobs SET poll_errors = ?, error = ? WHERE id = ?`
  ).bind(errors, String(message).slice(0, 500), job.id).run();
}

async function pollRunningJobs(env) {
  const { results } = await env.DB.prepare(
    `SELECT * FROM jobs WHERE status = 'running' ORDER BY updated_at ASC LIMIT ${CRON_BATCH}`
  ).all();
  for (const job of results || []) {
    try {
      if (!job.apimart_task_id) {
        await failJob(env, job, "running job has no apimart task id");
        continue;
      }
      const task = await apimartTask(env, job.apimart_task_id);
      const status = task.status;
      if (status === "completed") {
        await handleCompletion(env, job, task);
      } else if (status === "failed") {
        const reason = task.error ? JSON.stringify(task.error).slice(0, 300) : "apimart reported failure";
        await failJob(env, job, reason);
      } else if (now() - job.updated_at > JOB_TIMEOUT_MS) {
        await failJob(env, job, "timeout: running over 15 minutes");
      }
      // 其他状态（排队中/生成中）且未超时：不动，下个周期再查
    } catch (e) {
      if (e && e.status === 429) {
        // 轮询 429 不计入 3 次上限：只记错误，下个周期再查（15 分钟运行超时仍兜底）
        await env.DB.prepare(
          `UPDATE jobs SET error = ? WHERE id = ?`
        ).bind(String(e.message || e).slice(0, 500), job.id).run();
        console.log(`job ${job.id} poll rate-limited (429), not counted`);
      } else {
        console.log(`job ${job.id} poll error: ${e.message}`);
        await recordPollError(env, job, e.message);
      }
    }
  }
}

async function submitQueuedJobs(env) {
  const { results } = await env.DB.prepare(
    `SELECT * FROM jobs WHERE status = 'queued' ORDER BY created_at ASC LIMIT ${CRON_BATCH}`
  ).all();
  for (const job of results || []) {
    try {
      await submitOneJob(env, job);
    } catch (e) {
      console.log(`job ${job.id} submit crashed: ${e.message}`);
    }
  }
}

async function runCron(env) {
  // Phase 3：订阅点过期兜底（不依赖 APIMART_API_KEY，失败只记日志）。
  await expireStaleSubscriptions(env);
  // P2-6：定期清理（每天最多跑一次）：7 天前的验证码、30 天前的登录尝试记录。
  await cleanupOldAuthData(env);
  // P1-2：每天清理 30 天未被任何任务引用过的场景对象（R2 + 行，单次最多 100 个）。
  await cleanupStaleScenes(env);
  if (!env.APIMART_API_KEY) {
    console.log("cron: APIMART_API_KEY not configured, skipping");
    return;
  }
  await submitQueuedJobs(env);
  await pollRunningJobs(env);
}

// P2-6：删 7 天前的旧验证码、30 天前的登录尝试记录（由 meta 守卫每天只跑一次）。
async function cleanupOldAuthData(env) {
  try {
    const day = new Date(now()).toISOString().slice(0, 10);
    if ((await metaGet(env, "cleanup_last_run")) === day) return;
    await env.DB.batch([
      env.DB.prepare(`DELETE FROM auth_codes WHERE created_at < ?`).bind(now() - 7 * 24 * 3600 * 1000),
      env.DB.prepare(`DELETE FROM login_attempts WHERE created_at < ?`).bind(now() - 30 * 24 * 3600 * 1000),
    ]);
    await metaSet(env, "cleanup_last_run", day);
  } catch (e) { console.error("auth cleanup failed", e && e.message); }
}

// P1-2：删 30 天未被任何任务引用过的场景对象（R2 对象 + D1 行，由 meta 守卫每天只跑一次）。
async function cleanupStaleScenes(env) {
  try {
    const day = new Date(now()).toISOString().slice(0, 10);
    if ((await metaGet(env, "scene_cleanup_last_run")) === day) return;
    const { results } = await env.DB.prepare(
      `SELECT id, r2_key FROM scene_uploads
        WHERE created_at < ? AND id NOT IN (SELECT scene_upload_id FROM jobs WHERE scene_upload_id IS NOT NULL)
        ORDER BY created_at ASC LIMIT 100`
    ).bind(now() - 30 * 24 * 3600 * 1000).all();
    for (const r of results || []) {
      try { await env.BUCKET.delete(r.r2_key); } catch { /* R2 对象可能早已删了 */ }
      await env.DB.prepare(`DELETE FROM scene_uploads WHERE id = ?`).bind(r.id).run();
    }
    await metaSet(env, "scene_cleanup_last_run", day);
  } catch (e) { console.error("scene cleanup failed", e && e.message); }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    const cors = corsHeaders(request);

    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    const reply = (data, status = 200, extra = {}) => json(data, status, { ...cors, ...SECURITY_HEADERS, ...extra });

    if (path === "/api/health") {
      return reply({ ok: true, service: "drawvox-api", ts: Date.now() });
    }

    // ---- 公开配置（登录页用）：Turnstile 站点 key 只在服务端配好密钥时
    // 才下发（否则前端不渲染验证框，注册/发码流程与原来完全一致）。
    if (path === "/api/config" && request.method === "GET") {
      return reply({
        turnstile_site_key: (env.TURNSTILE_SECRET_KEY && TURNSTILE_SITE_KEY) ? TURNSTILE_SITE_KEY : null,
      });
    }

    // ---- 登录 ----
    if (path === "/api/auth/request-code" && request.method === "POST") {
      const r = await requestCode(request, env);
      return reply(r.data, r.status, r.headers || {});
    }
    if (path === "/api/auth/verify" && request.method === "POST") {
      const r = await verifyCode(request, env);
      return reply(r.data, r.status, r.headers || {});
    }
    if (path === "/api/auth/register" && request.method === "POST") {
      const r = await registerWithPassword(request, env);
      return reply(r.data, r.status, r.headers || {});
    }
    if (path === "/api/auth/login" && request.method === "POST") {
      const r = await loginWithPassword(request, env);
      return reply(r.data, r.status, r.headers || {});
    }
    if (path === "/api/auth/request-reset" && request.method === "POST") {
      const r = await requestReset(request, env);
      return reply(r.data, r.status, r.headers || {});
    }
    if (path === "/api/auth/reset-password" && request.method === "POST") {
      const r = await resetPassword(request, env);
      return reply(r.data, r.status, r.headers || {});
    }
    if (path === "/api/auth/password" && request.method === "POST") {
      const r = await changePassword(request, env);
      return reply(r.data, r.status, r.headers || {});
    }
    if (path === "/api/auth/profile" && request.method === "PATCH") {
      const r = await updateProfile(request, env);
      return reply(r.data, r.status, r.headers || {});
    }
    if (path === "/api/auth/me" && request.method === "GET") {
      const user = await getSessionUser(env, request);
      if (!user) return reply({ error: "unauthorized" }, 401);
      return reply({ user: { ...user, is_admin: isAdmin(env, user) } });
    }
    if (path === "/api/auth/logout" && request.method === "POST") {
      const r = await logout(request, env);
      return reply(r.data, r.status, r.headers || {});
    }
    if (path === "/api/auth/logout-all" && request.method === "POST") {
      const r = await logoutAll(request, env);
      return reply(r.data, r.status, r.headers || {});
    }
    if (path === "/api/auth/sessions" && request.method === "GET") {
      const r = await listSessions(request, env);
      return reply(r.data, r.status, r.headers || {});
    }
    if (path.startsWith("/api/auth/sessions/") && path.endsWith("/revoke") && request.method === "POST") {
      const r = await revokeSession(request, env, path.split("/")[4]);
      return reply(r.data, r.status, r.headers || {});
    }
    if (path === "/api/auth/google/start" && request.method === "GET") {
      const r = googleStart(request, env);
      if (r.raw) return r.raw;
      return reply(r.data, r.status, r.headers || {});
    }
    if (path === "/api/auth/google/callback" && request.method === "GET") {
      const r = await googleCallback(request, env);
      if (r.raw) return r.raw;
      return reply(r.data, r.status, r.headers || {});
    }

    // ---- 公开画廊：不用登录（投稿功能 2026-11-10）----
    if (path === "/api/gallery" && request.method === "GET") {
      const r = await listGallery(env, url);
      return reply(r.data, r.status);
    }

    // ---- 取图：已投稿的图公开可读，其余只认主人（在 needsAuth 之前处理）----
    if (path.startsWith("/api/files/") && request.method === "GET") {
      const key = decodeURIComponent(path.slice("/api/files/".length));
      const user = await getSessionUser(env, request); // 未登录时为 null，只允许已投稿的图
      const r = await getFile(env, user, key);
      if (r.raw) {
        return new Response(r.raw, { status: r.status, headers: { ...cors, ...SECURITY_HEADERS, ...(r.headers || {}) } });
      }
      return reply(r.data, r.status);
    }

    // ---- Creem 支付 webhook：公开，只认 HMAC-SHA256 签名（Phase 3，别放进 needsAuth）----
    if (path === "/api/billing/webhook" && request.method === "POST") {
      const r = await billingWebhook(request, env);
      return reply(r.data, r.status);
    }

    // ---- 以下业务接口必须先登录 ----
    const needsAuth =
      path.startsWith("/api/characters") ||
      path.startsWith("/api/jobs") ||
      path.startsWith("/api/scenes") ||
      path.startsWith("/api/outputs") ||
      path.startsWith("/api/gallery/") ||
      path.startsWith("/api/admin/") ||
      path.startsWith("/api/billing/") ||
      path === "/api/catalog" ||
      path === "/api/stripe/webhook";
    if (needsAuth) {
      if (path === "/api/stripe/webhook") return reply({ error: "not_implemented", phase: 3 }, 501);
      const user = await getSessionUser(env, request);
      if (!user) return reply({ error: "unauthorized" }, 401);

      // Phase 2 2a：角色与照片 + 目录 + 余额只读
      if (path === "/api/catalog" && request.method === "GET") return reply(CATALOG);
      if (path === "/api/billing/balance" && request.method === "GET") {
        const r = await getBillingBalance(env, user);
        return reply(r.data, r.status);
      }
      // Phase 3：Creem 支付
      if (path === "/api/billing/checkout" && request.method === "POST") {
        const r = await createBillingCheckout(request, env, user);
        return reply(r.data, r.status);
      }
      if (path === "/api/billing/subscription" && request.method === "GET") {
        const r = await getBillingSubscription(env, user);
        return reply(r.data, r.status);
      }
      if (path === "/api/billing/portal" && request.method === "POST") {
        const r = await createBillingPortal(env, user);
        return reply(r.data, r.status);
      }
      const parts = path.split("/");
      if (parts[1] === "api" && parts[2] === "characters") {
        if (parts.length === 3 && request.method === "POST") {
          const r = await createCharacter(request, env, user);
          return reply(r.data, r.status);
        }
        if (parts.length === 3 && request.method === "GET") {
          const r = await listCharacters(env, user);
          return reply(r.data, r.status);
        }
        if (parts.length === 5 && parts[4] === "photos" && request.method === "POST") {
          const r = await uploadPhoto(request, env, user, parts[3]);
          return reply(r.data, r.status);
        }
        if (parts.length === 4 && request.method === "DELETE") {
          const r = await deleteCharacter(env, user, parts[3]);
          return reply(r.data, r.status);
        }
        return reply({ error: "not_found" }, 404);
      }
      // Phase 2 2b：取图已在 needsAuth 之前处理（已投稿的图公开可读）。
      // Phase 2 2b：生成任务
      if (parts[1] === "api" && parts[2] === "jobs") {
        if (parts.length === 3 && request.method === "POST") {
          const r = await createJob(request, env, user);
          return reply(r.data, r.status);
        }
        if (parts.length === 3 && request.method === "GET") {
          const r = await listJobs(env, user);
          return reply(r.data, r.status);
        }
        if (parts.length === 4 && request.method === "GET") {
          const r = await getJob(env, user, parts[3]);
          return reply(r.data, r.status);
        }
        return reply({ error: "not_found" }, 404);
      }
      if (path === "/api/outputs" && request.method === "GET") {
        const r = await listOutputs(env, user);
        return reply(r.data, r.status);
      }
      // 自定义场景上传（2026-11-10）：POST /api/scenes（multipart）
      if (path === "/api/scenes" && request.method === "POST") {
        const r = await uploadScene(request, env, user);
        return reply(r.data, r.status);
      }
      // 投稿功能（2026-11-10）：投稿 / 撤回 / 举报 / 举报列表
      if (parts[1] === "api" && parts[2] === "outputs" && parts.length === 5 && parts[4] === "publish" && request.method === "POST") {
        const r = await publishOutput(request, env, user, parts[3]);
        return reply(r.data, r.status);
      }
      if (parts[1] === "api" && parts[2] === "outputs" && parts.length === 5 && parts[4] === "unpublish" && request.method === "POST") {
        const r = await unpublishOutput(env, user, parts[3]);
        return reply(r.data, r.status);
      }
      if (parts[1] === "api" && parts[2] === "gallery" && parts.length === 5 && parts[4] === "report" && request.method === "POST") {
        const r = await reportOutput(request, env, user, parts[3]);
        return reply(r.data, r.status);
      }
      if (path === "/api/admin/reports" && request.method === "GET") {
        const r = await listReports(env, user);
        return reply(r.data, r.status);
      }
      if (path.startsWith("/api/billing/")) return reply({ error: "not_found" }, 404);
    }

    return reply({ error: "not_found" }, 404);
  },

  // Cron（每分钟）：提交 queued 任务 → 轮询 running 任务 → 回图转存 R2 + 更新状态。
  // 未配 APIMART_API_KEY 时静默跳过（不扣费、不退款、不改任务状态）。
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runCron(env));
  },
};
