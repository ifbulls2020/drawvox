// drawvox-api · Cloudflare Worker
// 登录：邮箱验证码（Resend 发送）+ D1 会话（令牌只存哈希）。
// 防滥用：验证码 10 分钟过期 / 最多试 5 次 / 同邮箱 60 秒冷却 + 每小时 5 次 /
//         同 IP 每小时 10 次 / 全站每天 90 次（卡 Resend 免费版 100 封/天）。
// 密钥从 env（Workers Secret）读：RESEND_API_KEY（未配置时发码接口返回 email_not_configured）、
// APIMART_API_KEY（未配置时 Cron 静默跳过，不扣费、不退款、不改任务状态）。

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
// 只有一个管理员时用常量；要加人时改成 env 变量或 admins 表。
const ADMIN_EMAIL = "ifbulls2017@gmail.com";
const isAdmin = (user) => !!user && user.email === ADMIN_EMAIL;

// ---- Phase 2 2a: 角色与照片 ----
// 内测积分（设计 §0）：新用户注册赠 30 分（够建 1 个角色 + 10 次标准生成），
// Phase 3 上线 starter pack 后关闭赠送。
const BETA_GRANT_POINTS = 30;
const CREATE_CHARACTER_POINTS = 10;
const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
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
      "refImage": "https://raw.githubusercontent.com/yang0/handraw-style/master/images/individual/FC/FC-030.webp",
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
      "name_en": "Studio Ghibli Nostalgic Hand-Drawn Cel Anime & Painterly Landscape",
      "artist": "吉卜力 / Studio Ghibli",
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
      "name_en": "Jacquemus French Riviera Sun-Drenched Minimal Fashion Photography",
      "artist": "Jacquemus / 雅克慕斯",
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
      "name_en": "Kinfolk Slow-Living Low-Saturation Natural Light Photography",
      "artist": "Kinfolk",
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
      "name_en": "i-D Raw Youth Subculture Direct-Flash Portrait Photography",
      "artist": "i-D",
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
      "name_en": "Annie Leibovitz Cinematic Staged Narrative Portrait Photography",
      "artist": "Annie Leibovitz / 安妮·莱博维茨",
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
      "name_en": "Richard Avedon Stark White Studio Pure Black-and-White Portrait",
      "artist": "Richard Avedon / 理查德·阿维顿",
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
      "name_en": "Helmut Newton High-Contrast Bold Monochrome Seductive Noir",
      "artist": "Helmut Newton / 赫尔穆特·牛顿",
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
      "name_en": "Steve McCurry Saturated Soulful Humanist Cultural Portrait",
      "artist": "Steve McCurry / 史蒂夫·麦凯瑞",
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
      "name_en": "Martin Parr Saturated Direct-Flash Satirical Everyday Documentary",
      "artist": "Martin Parr / 马丁·帕尔",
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
      "name_en": "Saul Leiter Poetic Rainy Street & Window Reflection Color Photography",
      "artist": "Saul Leiter / 索尔·莱特",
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
      "name_en": "Slim Aarons Luxurious Poolside Resort & Villa High-Society Photography",
      "artist": "Slim Aarons / 斯利姆·亚伦斯",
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
      "name_en": "Daido Moriyama Grainy High-Contrast Noir Street Photography",
      "artist": "Daido Moriyama / 森山大道",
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
      "name_en": "Wes Anderson Pastel Symmetry & Retro Whimsical Cinematic Aesthetic",
      "artist": "Wes Anderson / 韦斯·安德森",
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
      "name_en": "Wong Kar-wai Hong Kong Retro Neon Glow Atmospheric Cinematic Mood",
      "artist": "Wong Kar-wai / 王家卫",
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
      "name_en": "Stanley Kubrick One-Point Perspective Cold Symmetrical Sci-Fi Cinema",
      "artist": "Stanley Kubrick / 斯坦利·库布里克",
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
      "name_en": "iPhone 17 Candid Everyday Snapshot Photography",
      "artist": "iPhone 17 随手拍 / iPhone 17 Snapshot",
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
  "outfit_slots": [
    {
      "id": "casual-1",
      "group": "daily casual"
    },
    {
      "id": "casual-2",
      "group": "daily casual"
    },
    {
      "id": "casual-3",
      "group": "daily casual"
    },
    {
      "id": "campus-1",
      "group": "campus"
    },
    {
      "id": "campus-2",
      "group": "campus"
    },
    {
      "id": "street-1",
      "group": "street"
    },
    {
      "id": "street-2",
      "group": "street"
    },
    {
      "id": "formal-1",
      "group": "formal"
    },
    {
      "id": "formal-2",
      "group": "formal"
    },
    {
      "id": "traditional-1",
      "group": "traditional"
    },
    {
      "id": "traditional-2",
      "group": "traditional"
    },
    {
      "id": "seasonal-1",
      "group": "seasonal"
    }
  ],
  "outfit_defaults": [
    {
      "id": "own-clothes",
      "name_en": "Keep the clothes from my photo"
    },
    {
      "id": "style-decides",
      "name_en": "Let the style decide"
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
  return {};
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
const PASSWORD_MIN_LEN = 8;
const PASSWORD_MAX_LEN = 128;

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
  return typeof pw === "string" && pw.length >= PASSWORD_MIN_LEN && pw.length <= PASSWORD_MAX_LEN;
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

async function countCodes(env, where, param, sinceMs) {
  const row = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM auth_codes WHERE ${where} AND created_at > ?`
  ).bind(param, sinceMs).first();
  return row ? row.n : 0;
}

// 发验证码的内部实现：限流 → 写库 → Resend 发信。purpose 为 'login' 或 'reset'，
// 邮件文案随 purpose 变化；限流规则与原来完全一致。
async function issueCode(env, { email, ip, purpose, subject, text }) {
  const t = now();

  // 限流（先查后写，超限直接 429）
  if (await countCodes(env, "email = ?", email, t - 60 * 1000) >= 1)
    return { data: { error: "rate_limited", retry_after_sec: 60 }, status: 429 };
  if (await countCodes(env, "email = ?", email, t - 3600 * 1000) >= 5)
    return { data: { error: "rate_limited", retry_after_sec: 3600 }, status: 429 };
  if (await countCodes(env, "ip = ?", ip, t - 3600 * 1000) >= 10)
    return { data: { error: "rate_limited", retry_after_sec: 3600 }, status: 429 };
  if (await countCodes(env, "1 = 1 AND ? != ''", "x", t - 24 * 3600 * 1000) >= 90)
    return { data: { error: "daily_cap_reached" }, status: 429 };

  const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, "0");
  const codeHash = await sha256Hex(`${code}:${email}`);
  await env.DB.prepare(
    `INSERT INTO auth_codes (id, email, code_hash, ip, created_at, expires_at, purpose)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).bind(newId(), email, codeHash, ip, t, t + CODE_TTL_MS, purpose).run();

  if (!env.RESEND_API_KEY) {
    return { data: { error: "email_not_configured" }, status: 503 };
  }
  const resp = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({
      from: "DrawVox <login@drawvox.com>",
      to: [email],
      subject,
      text: text(code),
    }),
  });
  if (!resp.ok) return { data: { error: "email_send_failed" }, status: 502 };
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
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  return issueCode(env, {
    email, ip, purpose,
    subject: purpose === "reset" ? RESET_CODE_SUBJECT : LOGIN_CODE_SUBJECT,
    text: purpose === "reset" ? resetCodeText : loginCodeText,
  });
}

function validEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) && email.length <= 254;
}

// 发一个与 verifyCode 完全相同形状的会话（随机 token → 只存哈希 → Set-Cookie）。
async function issueSession(env, userId) {
  const token = randomToken();
  const tokenHash = await sha256Hex(token);
  const t = now();
  await env.DB.prepare(
    `INSERT INTO sessions (id, user_id, created_at, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?)`
  ).bind(tokenHash, userId, t, t + SESSION_TTL_MS, t).run();
  return { token, headers: { "Set-Cookie": sessionCookie(token, SESSION_TTL_MS / 1000) } };
}

async function countLoginAttempts(env, field, value, sinceMs) {
  const row = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM login_attempts WHERE ${field} = ? AND created_at > ?`
  ).bind(value, sinceMs).first();
  return row ? row.n : 0;
}

async function recordLoginAttempt(env, email, ip) {
  await env.DB.prepare(
    `INSERT INTO login_attempts (id, email, ip, created_at) VALUES (?, ?, ?, ?)`
  ).bind(newId(), email, ip, now()).run();
}

// POST /api/auth/register {email, password}
// 建用户 + 内测赠 30 分，然后发一封登录验证码；不自动登录，前端随后走
// 现有的 /api/auth/verify 完成登录。
async function registerWithPassword(request, env) {
  let body;
  try { body = await request.json(); } catch { return { data: { error: "bad_json" }, status: 400 }; }
  const email = String(body.email || "").trim().toLowerCase();
  const password = body.password;
  if (!validEmail(email)) return { data: { error: "invalid_email" }, status: 400 };
  if (!validPassword(password)) return { data: { error: "invalid_password" }, status: 400 };

  const existing = await env.DB.prepare(`SELECT id FROM users WHERE email = ?`).bind(email).first();
  if (existing) return { data: { error: "email_exists" }, status: 409 };

  const user = { id: newId(), email };
  const t0 = now();
  const passwordHash = await hashPassword(password);
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO users (id, email, password_hash, created_at) VALUES (?, ?, ?, ?)`
    ).bind(user.id, email, passwordHash, t0),
    env.DB.prepare(
      `INSERT INTO credit_ledger (id, user_id, delta, reason, job_id, order_id, balance_after, created_at)
       VALUES (?, ?, ?, 'beta_grant', NULL, NULL, ?, ?)`
    ).bind(newId(), user.id, BETA_GRANT_POINTS, BETA_GRANT_POINTS, t0),
  ]);

  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const sent = await issueCode(env, {
    email, ip, purpose: "login", subject: LOGIN_CODE_SUBJECT, text: loginCodeText,
  });
  if (!sent.data.ok) return sent;
  return { data: { ok: true, email }, status: 200 };
}

// POST /api/auth/login {email, password}
// 失败一律返回 invalid_credentials（不泄露邮箱是否存在）；只有“该账号
// 从未设过密码”才返回 no_password_set，提示前端改走邮箱验证码。
async function loginWithPassword(request, env) {
  let body;
  try { body = await request.json(); } catch { return { data: { error: "bad_json" }, status: 400 }; }
  const email = String(body.email || "").trim().toLowerCase();
  const password = body.password;
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const t = now();
  if (!validEmail(email) || typeof password !== "string" || password.length === 0) {
    return { data: { error: "invalid_credentials" }, status: 400 };
  }

  // 限流先于查库：真假邮箱走同一条路径，不通过 429/400 的区别泄露存在性。
  if (await countLoginAttempts(env, "email", email, t - 3600 * 1000) >= 10)
    return { data: { error: "rate_limited", retry_after_sec: 3600 }, status: 429 };
  if (await countLoginAttempts(env, "ip", ip, t - 3600 * 1000) >= 20)
    return { data: { error: "rate_limited", retry_after_sec: 3600 }, status: 429 };

  const user = await env.DB.prepare(
    `SELECT id, email, password_hash FROM users WHERE email = ?`
  ).bind(email).first();
  if (!user) {
    await recordLoginAttempt(env, email, ip);
    return { data: { error: "invalid_credentials" }, status: 400 };
  }
  if (!user.password_hash) {
    await recordLoginAttempt(env, email, ip);
    return { data: { error: "no_password_set" }, status: 400 };
  }
  if (!(await verifyPassword(password, user.password_hash))) {
    await recordLoginAttempt(env, email, ip);
    return { data: { error: "invalid_credentials" }, status: 400 };
  }

  const s = await issueSession(env, user.id);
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
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  return issueCode(env, {
    email, ip, purpose: "reset", subject: RESET_CODE_SUBJECT, text: resetCodeText,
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

  const row = await env.DB.prepare(
    `SELECT * FROM auth_codes WHERE email = ? AND purpose = 'reset' AND consumed_at IS NULL
     ORDER BY created_at DESC LIMIT 1`
  ).bind(email).first();
  if (!row) return { data: { error: "code_not_found" }, status: 400 };
  if (row.expires_at < now()) return { data: { error: "code_expired" }, status: 400 };
  if (row.attempts >= MAX_CODE_ATTEMPTS) return { data: { error: "too_many_attempts" }, status: 429 };

  const candidate = await sha256Hex(`${code}:${email}`);
  if (candidate !== row.code_hash) {
    await env.DB.prepare(`UPDATE auth_codes SET attempts = attempts + 1 WHERE id = ?`).bind(row.id).run();
    return { data: { error: "code_mismatch", attempts_left: MAX_CODE_ATTEMPTS - row.attempts - 1 }, status: 400 };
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

  const s = await issueSession(env, user.id);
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
        is_admin: isAdmin(user),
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

  const row = await env.DB.prepare(
    `SELECT * FROM auth_codes WHERE email = ? AND purpose = 'login' AND consumed_at IS NULL
     ORDER BY created_at DESC LIMIT 1`
  ).bind(email).first();
  if (!row) return { data: { error: "code_not_found" }, status: 400 };
  if (row.expires_at < now()) return { data: { error: "code_expired" }, status: 400 };
  if (row.attempts >= MAX_CODE_ATTEMPTS) return { data: { error: "too_many_attempts" }, status: 429 };

  const candidate = await sha256Hex(`${code}:${email}`);
  if (candidate !== row.code_hash) {
    await env.DB.prepare(`UPDATE auth_codes SET attempts = attempts + 1 WHERE id = ?`).bind(row.id).run();
    return { data: { error: "code_mismatch", attempts_left: MAX_CODE_ATTEMPTS - row.attempts - 1 }, status: 400 };
  }

  // 匹配成功：先建用户与会话，最后再烧码——中途失败码不会被单独烧掉，用户可用同一个码重试。
  let user = await env.DB.prepare(`SELECT id, email FROM users WHERE email = ?`).bind(email).first();
  if (!user) {
    user = { id: newId(), email };
    const t0 = now();
    // 新用户：建用户行 + 内测赠送 30 积分，同一批写入（设计 §0）。
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO users (id, email, created_at) VALUES (?, ?, ?)`).bind(user.id, email, t0),
      env.DB.prepare(
        `INSERT INTO credit_ledger (id, user_id, delta, reason, job_id, order_id, balance_after, created_at)
         VALUES (?, ?, ?, 'beta_grant', NULL, NULL, ?, ?)`
      ).bind(newId(), user.id, BETA_GRANT_POINTS, BETA_GRANT_POINTS, t0),
    ]);
  }

  const token = randomToken();
  const tokenHash = await sha256Hex(token);
  const t = now();
  await env.DB.prepare(
    `INSERT INTO sessions (id, user_id, created_at, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?)`
  ).bind(tokenHash, user.id, t, t + SESSION_TTL_MS, t).run();

  // 会话已落库，再烧码：之前是先烧码后建会话，中途失败会烧掉码却没会话（2026-11-10 实测）。
  await env.DB.prepare(`UPDATE auth_codes SET consumed_at = ? WHERE id = ?`).bind(t, row.id).run();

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
        env.DB.prepare(`INSERT INTO users (id, email, google_sub, created_at) VALUES (?, ?, ?, ?)`).bind(user.id, email, googleSub, t0),
        env.DB.prepare(
          `INSERT INTO credit_ledger (id, user_id, delta, reason, job_id, order_id, balance_after, created_at)
           VALUES (?, ?, ?, 'beta_grant', NULL, NULL, ?, ?)`
        ).bind(newId(), user.id, BETA_GRANT_POINTS, BETA_GRANT_POINTS, t0),
      ]);
    }
  }

  // 登录：发会话 + 清 state cookie，跳回站内。
  const session = await issueSession(env, user.id);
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

// ---- Phase 2 2a: 积分 / 角色 / 照片 ----

async function getBalance(env, userId) {
  const row = await env.DB.prepare(
    `SELECT balance_after FROM credit_ledger WHERE user_id = ?
     ORDER BY created_at DESC, rowid DESC LIMIT 1`
  ).bind(userId).first();
  return row ? row.balance_after : 0;
}

function publicCharacter(row, slots) {
  return {
    id: row.id,
    name: row.name,
    created_at: row.created_at,
    slots: { front: !!slots.front, side: !!slots.side, full: !!slots.full },
    anchor_ready: !!row.anchor_key,
  };
}

async function listCharacters(env, user) {
  const { results } = await env.DB.prepare(
    `SELECT c.id AS id, c.name AS name, c.anchor_key AS anchor_key, c.created_at AS created_at,
            p.slot AS slot
       FROM characters c LEFT JOIN photos p ON p.character_id = c.id
      WHERE c.user_id = ? AND c.deleted_at IS NULL
      ORDER BY c.created_at DESC, c.rowid DESC`
  ).bind(user.id).all();
  const byId = new Map();
  for (const r of results || []) {
    if (!byId.has(r.id)) byId.set(r.id, { row: r, slots: {} });
    if (r.slot) byId.get(r.id).slots[r.slot] = true;
  }
  return {
    data: { characters: [...byId.values()].map(({ row, slots }) => publicCharacter(row, slots)) },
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
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO characters (id, user_id, name, created_at) VALUES (?, ?, ?, ?)`)
      .bind(charId, user.id, name, t),
    env.DB.prepare(
      `INSERT INTO credit_ledger (id, user_id, delta, reason, job_id, order_id, balance_after, created_at)
       VALUES (?, ?, ?, 'create_character', NULL, NULL, ?, ?)`
    ).bind(newId(), user.id, -CREATE_CHARACTER_POINTS, balance - CREATE_CHARACTER_POINTS, t),
  ]);
  return {
    data: {
      character: { id: charId, name, created_at: t, slots: { front: false, side: false, full: false }, anchor_ready: false },
      balance: balance - CREATE_CHARACTER_POINTS,
    },
    status: 201,
  };
}

async function getOwnCharacter(env, user, charId) {
  return env.DB.prepare(
    `SELECT * FROM characters WHERE id = ? AND user_id = ? AND deleted_at IS NULL`
  ).bind(charId, user.id).first();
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
  const ext = PHOTO_EXT_BY_TYPE[file.type];
  if (!ext || file.size <= 0 || file.size > MAX_PHOTO_BYTES) {
    return { data: { error: "bad_file" }, status: 400 };
  }

  const key = `users/${user.id}/characters/${charId}/${slot}.${ext}`;
  await env.BUCKET.put(key, file.stream(), { httpMetadata: { contentType: file.type } });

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
  const ext = PHOTO_EXT_BY_TYPE[file.type];
  if (!ext || file.size <= 0 || file.size > MAX_PHOTO_BYTES) {
    return { data: { error: "bad_file" }, status: 400 };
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
  await env.BUCKET.put(key, file.stream(), { httpMetadata: { contentType: file.type } });
  const t = now();
  await env.DB.prepare(
    `INSERT INTO scene_uploads (id, user_id, r2_key, width, height, mime, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).bind(sceneId, user.id, key,
    Number.isFinite(width) && width > 0 ? width : null,
    Number.isFinite(height) && height > 0 ? height : null,
    file.type, t).run();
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

// ---- Phase 2 2b: 生成任务 / APIMart / Cron ----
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
  if (slot) return { kind: "slot", id: slot.id, group: slot.group };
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
      lines.push(`Image ${poseNo} = POSE AND FRAMING only (a blank mannequin drawing): copy the pose and full-body framing exactly — ${pose.desc_en}. Do NOT ${isPhoto ? "include" : "draw"} the mannequin itself: no joint circles, no blank cross face, no doll body — ${drawVerbLow} a real person with a face and hair.`);
    }
    lines.push(`${isPhoto ? "Photograph the person from " + rangeLabel(identityNos) + " again, completely in the photographic style of " + styleRef + ". STYLE IS THE TOP PRIORITY in this shot." : "Redraw the person from " + rangeLabel(identityNos) + " completely in the drawing style of " + styleRef + ". STYLE IS THE TOP PRIORITY in this redraw."}${fullBody ? (pose ? " " + drawVerb + " them full body in that exact pose, in the style of " + styleRef + "." : " " + drawVerb + " them full body, in the style of " + styleRef + ".") : " " + drawVerb + " them as an upper-body portrait, in the style of " + styleRef + "."}`);
  } else {
    const slots = identity.map((x) => x.slot).join(", ");
    lines.push(`${rangeLabel(identityNos)} = THE PERSON (identity only): photos of the same person (${slots}). Identity is the top priority: recognizably the same person — same face shape, same hair, same overall vibe.`);
    if (pose) {
      lines.push(`Image ${poseNo} = POSE AND FRAMING only (a blank mannequin drawing): copy the pose and full-body framing exactly — ${pose.desc_en}. Do NOT ${isPhoto ? "include" : "draw"} the mannequin itself: no joint circles, no blank cross face, no doll body — ${drawVerbLow} a real person with a face and hair.`);
    }
    lines.push(`${drawVerb} the person from ${rangeLabel(identityNos)}${fullBody ? (pose ? " full body in that exact pose" : " full body") : " as an upper-body portrait"} in the ${styleNoun} of ${styleRef}. ${isPhoto ? "Photorealistic. " : ""}STYLE IS THE TOP PRIORITY.`);
  }

  if (outfit && outfit.kind === "slot") {
    lines.push(`Outfit: the person wears a ${outfit.group} outfit.`);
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

  const effectiveFraming = framing || (pose ? "full" : "upper");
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

  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO jobs (id, user_id, character_id, style_id, pose_id, outfit_id, tier, framing, stage_count, status, points_cost, recipe_version, scene_id, scene_strong, scene_upload_id, expression_id, ratio, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(jobId, user.id, characterId, styleId, poseId, outfitId, tier, effectiveFraming, style.stage_count, cost, recipeVersion, scene ? scene.id : null, sceneStrong ? 1 : 0, sceneUpload ? sceneUpload.id : null, expression ? expression.id : null, ratio ? ratio.id : "3:4", t, t),
    env.DB.prepare(
      `INSERT INTO credit_ledger (id, user_id, delta, reason, job_id, order_id, balance_after, created_at)
       VALUES (?, ?, ?, 'generate', ?, NULL, ?, ?)`
    ).bind(newId(), user.id, -cost, jobId, balance - cost, t),
  ]);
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
      balance: balance - cost,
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
  if (row.user_id !== user.id && !isAdmin(user)) return { data: { error: "forbidden" }, status: 403 };
  await env.DB.prepare(`UPDATE outputs SET published_at = NULL WHERE id = ?`).bind(outputId).run();
  return { data: { output: { id: outputId, published_at: null } }, status: 200 };
}

// 举报：须登录；reason 可选（≤500 字符）。只记一条记录，v1 无后台 UI，管理员查 reports 表。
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
  await env.DB.prepare(
    `INSERT INTO reports (id, output_id, reporter_user_id, reason, created_at) VALUES (?, ?, ?, ?, ?)`
  ).bind(newId(), outputId, user.id, reason, now()).run();
  return { data: { ok: true }, status: 201 };
}

// 举报列表：仅管理员。
async function listReports(env, user) {
  if (!isAdmin(user)) return { data: { error: "forbidden" }, status: 403 };
  const { results } = await env.DB.prepare(
    `SELECT r.id AS id, r.output_id AS output_id, r.reason AS reason, r.created_at AS created_at,
            o.r2_key AS r2_key, o.published_at AS published_at, o.author_name AS author_name
       FROM reports r LEFT JOIN outputs o ON o.id = r.output_id
      ORDER BY r.created_at DESC LIMIT 100`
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
    },
  };
}

// ---- Cron：提交 queued → 轮询 running → 回图转存 R2 ----

async function failJob(env, job, reason) {
  const t = now();
  const balance = await getBalance(env, job.user_id);
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE jobs SET status = 'failed', error = ?, finished_at = ?, updated_at = ? WHERE id = ?`
    ).bind(String(reason).slice(0, 500), t, t, job.id),
    env.DB.prepare(
      `INSERT INTO credit_ledger (id, user_id, delta, reason, job_id, order_id, balance_after, created_at)
       VALUES (?, ?, ?, 'refund', ?, NULL, ?, ?)`
    ).bind(newId(), job.user_id, job.points_cost, job.id, balance + job.points_cost, t),
  ]);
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
  if (!env.APIMART_API_KEY) {
    console.log("cron: APIMART_API_KEY not configured, skipping");
    return;
  }
  await submitQueuedJobs(env);
  await pollRunningJobs(env);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    const cors = corsHeaders(request);

    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    const reply = (data, status = 200, extra = {}) => json(data, status, { ...cors, ...extra });

    if (path === "/api/health") {
      return reply({ ok: true, service: "drawvox-api", ts: Date.now() });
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
      return reply({ user: { ...user, is_admin: isAdmin(user) } });
    }
    if (path === "/api/auth/logout" && request.method === "POST") {
      const r = await logout(request, env);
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
        return new Response(r.raw, { status: r.status, headers: { ...cors, ...(r.headers || {}) } });
      }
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
      if (path.startsWith("/api/billing/")) return reply({ error: "not_implemented", phase: 3 }, 501);
    }

    return reply({ error: "not_found" }, 404);
  },

  // Cron（每分钟）：提交 queued 任务 → 轮询 running 任务 → 回图转存 R2 + 更新状态。
  // 未配 APIMART_API_KEY 时静默跳过（不扣费、不退款、不改任务状态）。
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runCron(env));
  },
};
