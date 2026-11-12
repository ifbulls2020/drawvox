// 目录数据：画风 / 姿势 / 服装（对应 MVP 计划 §2）
// 画风 20 个手绘（2026-11-11 Perez 确认，替换原 10 个）+ 18 个写实摄影 FI（2026-11-11 Perez 确认）；姿势仍按《目录选定_姿势20_画风10.md》（2026-11-09）定版。
// 段数全部为 1（未实测的暂定值，沿用原选定文档 1* 惯例；扁平/极简风是两段候选，待实测定）。
// 画风：handraw-style 新编号 FA–FI 为 id，legacy 为旧编号；参考图为库内 individual 图。
// 姿势：Shisei（CC0）std 系列，图片为 w900 线稿 front 图；分组按动作语义归类，见选定文档。
// 对外名一律描述性命名，不使用在世艺术家名字；artist 字段只存内部参考，不展示给用户。
// 注意：Worker（apps/api/src/index.js）有一份内联副本，改这里后须同步那份再部署。

const HANDRAW_BASE = "https://raw.githubusercontent.com/yang0/handraw-style/master/images/individual";
const SHISEI_BASE = "https://raw.githubusercontent.com/wquguru/shisei/main/images/line/w900";

export const STYLES = [
  { id: "FA-017", legacy: "017", name_en: "Black-and-White Reaction Diary Cartoon", artist: "Sarah Andersen", group: "FA", type: "line", stage_count: 1, needsRefImage: true, tested: null, refImage: `${HANDRAW_BASE}/FA/FA-017.webp`, traits: "黑白简线、圆眼反应表情、松散黑发、日常衣着；人物常与小动物或生活物件并置，依靠简单轮廓和大面积留白塑造轻松的生活漫画感。" },
  { id: "FA-037", legacy: "231", name_en: "Chic Urban Editorial Motion Character", artist: "Ahmed", group: "FA", type: "flat", stage_count: 1, needsRefImage: true, tested: null, refImage: `${HANDRAW_BASE}/FA/FA-037.webp`, traits: "现代都市时尚编辑插画风、优雅舒展的动态剪影、松弛大方的服饰垂坠感、哑光粉彩与柔和铅笔微颗粒纹理、暖色提亮撞色、兼具高级时尚感与动画角色设计的清爽气质。" },
  { id: "FB-002", legacy: "037", name_en: "Nordic Fine-Line Whimsy", artist: "Tove Jansson", group: "FB", type: "line", stage_count: 1, needsRefImage: true, tested: null, refImage: `${HANDRAW_BASE}/FB/FB-002.webp`, traits: "北欧墨线、细密但轻盈、奇异人物、温柔孤独、大留白。" },
  { id: "FB-016", legacy: "051", name_en: "Expressive Character Sketch Cartoon", artist: "Peter de Sève", group: "FB", type: "line", stage_count: 1, needsRefImage: true, tested: null, refImage: `${HANDRAW_BASE}/FB/FB-016.webp`, traits: "速写式手绘线条、夸张但亲切的人物表演、清楚外轮廓与鲜明性格；脸部结构简化，眉眼嘴主导情绪，动作有动画草图般弹性和节奏，适合做高人格角色，避免过度逼近具体作者角色设计。" },
  { id: "FB-038", legacy: "294", name_en: "Yoko Sano Whimsical Crayon & Watercolor Storybook", artist: "Yoko Sano", group: "FB", type: "detailed", stage_count: 1, needsRefImage: true, tested: null, refImage: `${HANDRAW_BASE}/FB/FB-038.webp`, traits: "奇趣蜡笔与水彩绘本、柔和童趣、温暖日常、松散手绘线条。" },
  { id: "FB-046", legacy: "302", name_en: "Sydney Smith Luminous Atmospheric Watercolor Storybook", artist: "Sydney Smith", group: "FB", type: "detailed", stage_count: 1, needsRefImage: true, tested: null, refImage: `${HANDRAW_BASE}/FB/FB-046.webp`, traits: "明亮氛围水彩绘本、柔和光感、安静叙事、城市夜色与日常瞬间。" },
  { id: "FB-057", legacy: "313", name_en: "Benjamin Lacombe Gothic Romantic Gouache Storybook", artist: "Benjamin Lacombe", group: "FB", type: "detailed", stage_count: 1, needsRefImage: true, tested: null, refImage: `${HANDRAW_BASE}/FB/FB-057.webp`, traits: "哥特浪漫水粉绘本、华丽暗色、精致细节、忧郁浪漫氛围。" },
  { id: "FC-019", legacy: "073", name_en: "Punk Ink-and-Text Editorial", artist: "Raymond Pettibon", group: "FC", type: "line", stage_count: 1, needsRefImage: true, tested: null, refImage: `${HANDRAW_BASE}/FC/FC-019.webp`, traits: "黑墨速写、朋克线稿、文字并置、粗粝社论；保留明显手绘笔压、停顿与轻微不齐整感，让轮廓产生真实纸上绘制的节奏；表情与肢体动作要服从该风格的人格机制，避免回落为统一的标准Q版表情。" },
  { id: "FC-021", legacy: "075", name_en: "Flat Belle-Époque Poster Figure", artist: "Henri de Toulouse-Lautrec", group: "FC", type: "flat", stage_count: 1, needsRefImage: true, tested: null, refImage: `${HANDRAW_BASE}/FC/FC-021.webp`, traits: "海报式人物、简化轮廓、平面色块、都市生活。" },
  { id: "FC-030", legacy: "287", name_en: "Flat Geometric Airbrush Grain Illustration", artist: "扁平几何气刷颗粒插画", group: "FC", type: "flat", stage_count: 1, needsRefImage: true, tested: null, refImage: `${HANDRAW_BASE}/FC/FC-030.webp`, traits: "扁平几何插图、夸张的不对称比例、柔和的气刷阴影、精细的印刷颗粒感。角色由几个超大尺寸、不对称的形状构建而成。大型物体是姿势的一部分，并改变轮廓。黑色剪纸面部特征。情感从全身姿态中传达出来。扁平颜色块带有清晰边缘；形状重叠处采用柔和的深色到颜色的喷雾渐变。精细的点刻颗粒主要位于墨水区域内部，在纸张上几乎不可见。" },
  { id: "FD-001", legacy: "083", name_en: "Dynamic East-Asian Ink Editorial", artist: "Yuko Shimizu", group: "FD", type: "line", stage_count: 1, needsRefImage: true, tested: null, refImage: `${HANDRAW_BASE}/FD/FD-001.webp`, traits: "流动墨线、东方笔意、强动作、现代 Editorial；保留明显手绘笔压、停顿与轻微不齐整感，让轮廓产生真实纸上绘制的节奏；线条带书写性与留白意识，衣褶、发丝和姿势顺势流动，东方感来自形与节奏。" },
  { id: "FD-011", legacy: "093", name_en: "80s Clean-Line Urban Pop Girl", artist: "Hisashi Eguchi", group: "FD", type: "line", stage_count: 1, needsRefImage: true, tested: null, refImage: `${HANDRAW_BASE}/FD/FD-011.webp`, traits: "清线都市少女、80s 时尚、大块留白、Pop 色；人物轮廓优先于细节堆砌，脸型、头身比例与手脚形状要形成清楚而独立的视觉语言；配色使用少量高纯度撞色和平涂，让人物剪影和服装保持强图形对比。" },
  { id: "FE-054", legacy: "194", name_en: "Shanghai Calendar-Poster Retro", artist: "海派月份牌 Retro", group: "FE", type: "flat", stage_count: 1, needsRefImage: true, tested: null, refImage: `${HANDRAW_BASE}/FE/FE-054.webp`, traits: "20–30 年代上海商业画、女性、复古广告色。" },
  { id: "FE-057", legacy: "242", name_en: "Contemporary Peking Opera Comic Illustration", artist: "当代戏曲漫画插画风", group: "FE", type: "detailed", stage_count: 1, needsRefImage: true, tested: null, refImage: `${HANDRAW_BASE}/FE/FE-057.webp`, traits: "当代手绘戏曲漫画插画风，借用中国京剧人物画谱、京剧脸谱和老派中国戏曲漫画的造型语言，并以现代插画审美重新简化和整理。古代人物：保留明显的戏曲角色特征。一张图中如果有多个角色，每个人都要有不同眉眼结构，让角色之间通过眼形、眉形、脸型和妆容直接形成区分；避免所有人物共用同一张“京剧脸”。现代人物：不要用脸谱和头饰，但是可以有戏曲式化妆，除了女主角，其他人都不要吊眼角。所有人物比例整体偏短、偏宽、偏压缩，约2.5～3头身，头部相对较大、躯干较短、腿短、手脚小；即使人物处于坐姿、奔跑、打斗或其他动作中，也不要恢复正常写实人体比例，而要始终保持紧凑、团块化、略带笨拙的戏曲漫画体态。人物、动物、器物和环境都可根据性格与剧情进行概括、压缩、夸张和变形，造型紧凑、歪斜、略带拙趣。使用松弛清晰的黑色手绘墨线，搭配经过现代插画化提亮的朱红、翠绿、湖蓝、鹅黄、粉紫、青绿等中高明度东方色彩，以大色块和平涂为主，整体明快、轻盈、干净，不做灰暗复古和仿古做旧。画面强调大轮廓、低细节密度和大量负空间，人物高度概括，场景不必完整展开，只保留最能说明情境的局部元素和少量环境线索，避免复杂建筑、密集军阵、繁复纹样和满画面铺陈。整体既有京剧脸谱和老派戏曲漫画的怪趣、程式感与角色性，又具有当代插画的简洁、鲜亮、轻松和设计感。人物高度概括，背景简洁，保留大量负空间。" },
  { id: "FF-010", legacy: "236", name_en: "Stylized 3D Animation Feature Character", artist: "OscarAI", group: "FF", type: "detailed", stage_count: 1, needsRefImage: true, tested: null, refImage: `${HANDRAW_BASE}/FF/FF-010.webp`, traits: "现代3D动画长片角色概念质感、温润细腻的次表面散射材质（SSS）、圆润流线形体雕刻感、柔和三点式工作棚暖调布光。" },
  { id: "FG-014", legacy: "284", name_en: "Gege Akutami Jujutsu Kaisen Manga Style", artist: "芥见下下《咒术回战》", group: "FG", type: "detailed", stage_count: 1, needsRefImage: true, tested: null, refImage: `${HANDRAW_BASE}/FG/FG-014.webp`, traits: "咒术回战漫画风、锐利墨线、强对比阴影、张力十足的动作与表情。" },
  { id: "FG-017", legacy: "323", name_en: "Studio Ghibli Nostalgic Hand-Drawn Cel Anime & Painterly Landscape", artist: "吉卜力 / Studio Ghibli", group: "FG", type: "detailed", stage_count: 1, needsRefImage: true, tested: null, refImage: `${HANDRAW_BASE}/FG/FG-017.webp`, traits: "吉卜力怀旧手绘赛璐璐动画、柔和水彩感、细腻风景、温暖日常。" },
  { id: "FG-022", legacy: "329", name_en: "Spider-Man: Into the Spider-Verse Animation Style", artist: "动画片《蜘蛛侠：平行宇宙》 / Spider-Man: Into the Spider-Verse", group: "FG", type: "detailed", stage_count: 1, needsRefImage: true, tested: null, refImage: `${HANDRAW_BASE}/FG/FG-022.webp`, traits: "蜘蛛侠平行宇宙动画风、漫画网点、粗黑轮廓、高饱和撞色、动态漫画感。" },
  { id: "FH-042", legacy: "259", name_en: "Van Gogh Expressive Impasto Oil Painting", artist: "梵高", group: "FH", type: "detailed", stage_count: 1, needsRefImage: true, tested: null, refImage: `${HANDRAW_BASE}/FH/FH-042.webp`, traits: "后印象派厚涂油画质感、短促而强烈的雕塑感厚堆笔触、充满律动感与生命力的线条走势、纯正浓郁的色彩并置与情感张力；只采用梵高标志性的油画画风与笔触肌理，画面元素的选择必须完全切合指定主题，除非用户明确指定，杜绝默认套用星空漩涡、柏树、向日葵、麦田等梵高惯用符号。" },
  { id: "FH-043", legacy: "275", name_en: "Vintage Risograph and Silkscreen Print Illustration", artist: "复古 Risograph 与丝网印刷插画", group: "FH", type: "flat", stage_count: 1, needsRefImage: true, tested: null, refImage: `${HANDRAW_BASE}/FH/FH-043.webp`, traits: "暖象牙色纤维旧纸底；深普鲁士蓝与灰珊瑚红限色双色套印；大量纸白留白与大面积负空间；手绘轮廓、蚀刻排线、断续干笔、粗颗粒半调网点、点描与平涂墨块塑形；墨色浓淡不均、磨损边缘、纸纹透出、轻微双色套印错位与局部掉墨；构图简洁疏朗，主体突出，背景层叠概括；20世纪中期复古旅行宣传插画与私人速写怀旧文学感" },
  { id: "FI-005", legacy: "336", name_en: "Dynamic Athletic Action & Dramatic Contrast Photography", artist: "Athletic Advertising / 运动广告摄影", group: "FI", type: "photo", stage_count: 1, needsRefImage: true, tested: null, refImage: `${HANDRAW_BASE}/FI/FI-005.webp`, traits: "运动品牌高对比高动态广告摄影" },
  { id: "FI-007", legacy: "338", name_en: "1970s Vintage Glamour Cinematic Editorial Photography", artist: "1970s Vintage Fashion / 70年代复古时尚", group: "FI", type: "photo", stage_count: 1, needsRefImage: true, tested: null, refImage: `${HANDRAW_BASE}/FI/FI-007.webp`, traits: "意大利奢侈品牌1970年代复古时尚大片" },
  { id: "FI-008", legacy: "339", name_en: "Jacquemus French Riviera Sun-Drenched Minimal Fashion Photography", artist: "Jacquemus / 雅克慕斯", group: "FI", type: "photo", stage_count: 1, needsRefImage: true, tested: null, refImage: `${HANDRAW_BASE}/FI/FI-008.webp`, traits: "法国极简阳光时装大片摄影" },
  { id: "FI-010", legacy: "341", name_en: "Haute Couture Dramatic Lighting Fashion Editorial", artist: "Fashion Editorial / 时装杂志", group: "FI", type: "photo", stage_count: 1, needsRefImage: true, tested: null, refImage: `${HANDRAW_BASE}/FI/FI-010.webp`, traits: "国际高级时装大片与戏剧光影杂志" },
  { id: "FI-011", legacy: "342", name_en: "Kinfolk Slow-Living Low-Saturation Natural Light Photography", artist: "Kinfolk", group: "FI", type: "photo", stage_count: 1, needsRefImage: true, tested: null, refImage: `${HANDRAW_BASE}/FI/FI-011.webp`, traits: "低饱和慢生活方式独立杂志摄影" },
  { id: "FI-013", legacy: "344", name_en: "i-D Raw Youth Subculture Direct-Flash Portrait Photography", artist: "i-D", group: "FI", type: "photo", stage_count: 1, needsRefImage: true, tested: null, refImage: `${HANDRAW_BASE}/FI/FI-013.webp`, traits: "英国青年街头亚文化硬直闪肖像杂志" },
  { id: "FI-016", legacy: "347", name_en: "Annie Leibovitz Cinematic Staged Narrative Portrait Photography", artist: "Annie Leibovitz / 安妮·莱博维茨", group: "FI", type: "photo", stage_count: 1, needsRefImage: true, tested: null, refImage: `${HANDRAW_BASE}/FI/FI-016.webp`, traits: "美国电影感置景与叙事肖像摄影大师" },
  { id: "FI-017", legacy: "348", name_en: "Richard Avedon Stark White Studio Pure Black-and-White Portrait", artist: "Richard Avedon / 理查德·阿维顿", group: "FI", type: "photo", stage_count: 1, needsRefImage: true, tested: null, refImage: `${HANDRAW_BASE}/FI/FI-017.webp`, traits: "美国无缝纯白影棚纯黑白肖像摄影大师" },
  { id: "FI-019", legacy: "350", name_en: "Helmut Newton High-Contrast Bold Monochrome Seductive Noir", artist: "Helmut Newton / 赫尔穆特·牛顿", group: "FI", type: "photo", stage_count: 1, needsRefImage: true, tested: null, refImage: `${HANDRAW_BASE}/FI/FI-019.webp`, traits: "德裔澳大利亚黑白高反差冷艳时尚摄影大师" },
  { id: "FI-020", legacy: "351", name_en: "Steve McCurry Saturated Soulful Humanist Cultural Portrait", artist: "Steve McCurry / 史蒂夫·麦凯瑞", group: "FI", type: "photo", stage_count: 1, needsRefImage: true, tested: null, refImage: `${HANDRAW_BASE}/FI/FI-020.webp`, traits: "美国国家地理人文摄影大师，代表作：《阿富汗少女》" },
  { id: "FI-021", legacy: "352", name_en: "Martin Parr Saturated Direct-Flash Satirical Everyday Documentary", artist: "Martin Parr / 马丁·帕尔", group: "FI", type: "photo", stage_count: 1, needsRefImage: true, tested: null, refImage: `${HANDRAW_BASE}/FI/FI-021.webp`, traits: "英国高饱和直闪讽刺日常纪实摄影大师，玛格南图片社成员" },
  { id: "FI-023", legacy: "354", name_en: "Saul Leiter Poetic Rainy Street & Window Reflection Color Photography", artist: "Saul Leiter / 索尔·莱特", group: "FI", type: "photo", stage_count: 1, needsRefImage: true, tested: null, refImage: `${HANDRAW_BASE}/FI/FI-023.webp`, traits: "美国诗意街头倒影与彩色胶片摄影先驱，代表作：《Early Color》" },
  { id: "FI-024", legacy: "355", name_en: "Slim Aarons Luxurious Poolside Resort & Villa High-Society Photography", artist: "Slim Aarons / 斯利姆·亚伦斯", group: "FI", type: "photo", stage_count: 1, needsRefImage: true, tested: null, refImage: `${HANDRAW_BASE}/FI/FI-024.webp`, traits: "美国复古名流度假摄影大师，代表作：《池畔闲谈》(Poolside Gossip)" },
  { id: "FI-025", legacy: "356", name_en: "Daido Moriyama Grainy High-Contrast Noir Street Photography", artist: "Daido Moriyama / 森山大道", group: "FI", type: "photo", stage_count: 1, needsRefImage: true, tested: null, refImage: `${HANDRAW_BASE}/FI/FI-025.webp`, traits: "日本粗颗粒高反差黑白街头摄影大师，代表作：《野犬》《新宿》" },
  { id: "FI-027", legacy: "358", name_en: "Wes Anderson Pastel Symmetry & Retro Whimsical Cinematic Aesthetic", artist: "Wes Anderson / 韦斯·安德森", group: "FI", type: "photo", stage_count: 1, needsRefImage: true, tested: null, refImage: `${HANDRAW_BASE}/FI/FI-027.webp`, traits: "美国对称美学与马卡龙色调电影导演，代表作：《布达佩斯大饭店》《月升王国》" },
  { id: "FI-028", legacy: "359", name_en: "Wong Kar-wai Hong Kong Retro Neon Glow Atmospheric Cinematic Mood", artist: "Wong Kar-wai / 王家卫", group: "FI", type: "photo", stage_count: 1, needsRefImage: true, tested: null, refImage: `${HANDRAW_BASE}/FI/FI-028.webp`, traits: "中国香港复古港风与霓虹光影电影导演，代表作：《花样年华》《重庆森林》《堕落天使》" },
  { id: "FI-029", legacy: "360", name_en: "Stanley Kubrick One-Point Perspective Cold Symmetrical Sci-Fi Cinema", artist: "Stanley Kubrick / 斯坦利·库布里克", group: "FI", type: "photo", stage_count: 1, needsRefImage: true, tested: null, refImage: `${HANDRAW_BASE}/FI/FI-029.webp`, traits: "美国一点透视与冷峻理性科幻电影导演，代表作：《2001太空漫游》《闪灵》" },
  { id: "FI-032", legacy: "363", name_en: "iPhone 17 Candid Everyday Snapshot Photography", artist: "iPhone 17 随手拍 / iPhone 17 Snapshot", group: "FI", type: "photo", stage_count: 1, needsRefImage: true, tested: null, refImage: `${HANDRAW_BASE}/FI/FI-032.webp`, traits: "手机随手拍、自然光、生活感、真实不修饰、抓拍瞬间。" },
];

// 备选池（新编号；旧编号：FD-007=089，FA-002=002，FA-006=006，FE-001=124）
export const STYLE_BACKUPS = ["FD-007", "FA-002", "FA-006", "FE-001"];

// 姿势：5 组 × 4，Shisei std 系列（CC0），w900 线稿 front 图。
// 分组按动作语义归类（见选定文档）；image 字段为 Shisei 原图直链，生成时作姿势参考（仅定身体位置与取景）。
export const POSE_GROUPS = {
  standing: [
    { id: "P015", name_cn: "站立・单手叉腰", name_en: "Standing contrapposto, hand on hip", desc_en: "standing in a relaxed contrapposto pose with her weight on one leg, one hand resting on her hip, the other arm hanging relaxed", image: `${SHISEI_BASE}/std_P015_front.webp`, photo: true },
    { id: "P018", name_cn: "站立・双手叉腰", name_en: "Standing, both hands on hips", desc_en: "standing straight facing forward with both hands placed firmly on her hips, elbows out, legs straight and slightly apart", image: `${SHISEI_BASE}/std_P018_front.webp`, photo: true },
    { id: "P024", name_cn: "站立・单腿后抬", name_en: "Standing, one leg lifted behind", desc_en: "standing balanced on one leg, the other leg lifted behind her with the knee bent and foot up", image: `${SHISEI_BASE}/std_P024_front.webp`, photo: false },
    { id: "P030", name_cn: "踮脚站立・双臂V字", name_en: "Standing on tiptoe, arms in V", desc_en: "standing on tiptoe with both arms raised diagonally upward in a V shape, legs straight", image: `${SHISEI_BASE}/std_P030_front.webp`, photo: false },
  ],
  sitting: [
    { id: "P002", name_cn: "单手支撑・双腿前伸", name_en: "Sitting, one-hand support, legs swept forward", desc_en: "sitting on the floor with both legs swept together toward the front-left, leaning on one hand placed flat on the floor beside her for support, torso upright", image: `${SHISEI_BASE}/std_P002_front.webp`, photo: true },
    { id: "P003", name_cn: "双手后撑・挺胸坐", name_en: "Sitting, hands behind, chest out", desc_en: "sitting on the floor with legs extended forward, both hands on the floor behind her supporting her, chest pushed out proudly", image: `${SHISEI_BASE}/std_P003_front.webp`, photo: true },
    { id: "P005", name_cn: "单膝竖起・手触发", name_en: "Sitting, one knee raised, hand in hair", desc_en: "sitting on the floor with one knee raised and bent, the other leg extended, one hand raised touching her hair", image: `${SHISEI_BASE}/std_P005_front.webp`, photo: true },
    { id: "P048", name_cn: "少女坐・手扶颈侧", name_en: "W-sit, hand at neck", desc_en: "sitting on the floor in a W-sit with legs folded to both sides, one hand resting at her neck and collarbone", image: `${SHISEI_BASE}/std_P048_front.webp`, photo: false },
  ],
  daily: [
    { id: "P012", name_cn: "单膝竖起・托腮", name_en: "Sitting, one knee up, cheek on hand", desc_en: "sitting on the floor with one knee raised and bent, her elbow resting on the raised knee and her cheek resting on that hand in a thoughtful pose, the other leg extended", image: `${SHISEI_BASE}/std_P012_front.webp`, photo: true },
    { id: "P016", name_cn: "站立・双手撩发", name_en: "Standing, both hands lifting hair", desc_en: "standing with both hands raised to her head, fingers running through her hair and lifting it up", image: `${SHISEI_BASE}/std_P016_front.webp`, photo: true },
    { id: "P020", name_cn: "站立・单手扶后脑", name_en: "Standing, one hand behind head", desc_en: "standing with one hand resting on the back of her head, the other arm relaxed at her side", image: `${SHISEI_BASE}/std_P020_front.webp`, photo: false },
    { id: "P026", name_cn: "站立・单臂上举扭腰", name_en: "Standing, one arm up, hip pushed out", desc_en: "standing with one arm raised up, her hip pushed out to one side in a playful pose", image: `${SHISEI_BASE}/std_P026_front.webp`, photo: false },
  ],
  props: [
    { id: "P021", name_cn: "站立・手扶颈侧与大腿", name_en: "Standing, hands at neck and thigh", desc_en: "standing with one hand resting at her neck and collarbone, the other hand resting flat on her thigh", image: `${SHISEI_BASE}/std_P021_front.webp`, photo: true },
    { id: "P027", name_cn: "站立・双手扶颈后", name_en: "Standing, both hands at nape", desc_en: "standing with both hands raised behind her head, resting on the nape of her neck, elbows out", image: `${SHISEI_BASE}/std_P027_front.webp`, photo: false },
    { id: "P045", name_cn: "侧坐・双腿右流", name_en: "Side sit, legs swept right", desc_en: "sitting on the floor with both legs swept together to her right side in a side-saddle sit, torso upright and straight", image: `${SHISEI_BASE}/std_P045_front.webp`, photo: false },
    { id: "P047", name_cn: "侧坐・单臂上伸", name_en: "Side sit, one arm stretched up", desc_en: "sitting on the floor with both legs swept together to one side, one arm stretched straight upward", image: `${SHISEI_BASE}/std_P047_front.webp`, photo: false },
  ],
  mood: [
    { id: "P009", name_cn: "右倾・肘撑坐", name_en: "Sitting leaning right on elbow", desc_en: "sitting on the floor leaning over to her right side, propped up on her right elbow, legs extended together to her left", image: `${SHISEI_BASE}/std_P009_front.webp`, photo: true },
    { id: "P017", name_cn: "站立・回眸", name_en: "Standing, looking back over shoulder", desc_en: "standing with her body turned mostly away from the camera, looking back over her shoulder toward the camera", image: `${SHISEI_BASE}/std_P017_front.webp`, photo: true },
    { id: "P019", name_cn: "站立・双臂上伸", name_en: "Standing, arms stretched overhead", desc_en: "standing with both arms stretched straight up high overhead in a full-body stretch, legs straight", image: `${SHISEI_BASE}/std_P019_front.webp`, photo: false },
    { id: "P029", name_cn: "站立・长发飘扬", name_en: "Standing, hair flowing in the wind", desc_en: "standing gracefully with her long hair flowing and billowing in the wind, arms relaxed", image: `${SHISEI_BASE}/std_P029_front.webp`, photo: false },
  ],
};

// 服装：首发 12 套的分类槽位（素材来源待拍板：自生成平铺图 / 自有衣服拍照）
export const OUTFIT_SLOTS = [
  { id: "casual-1", group: "daily casual" }, { id: "casual-2", group: "daily casual" }, { id: "casual-3", group: "daily casual" },
  { id: "campus-1", group: "campus" }, { id: "campus-2", group: "campus" },
  { id: "street-1", group: "street" }, { id: "street-2", group: "street" },
  { id: "formal-1", group: "formal" }, { id: "formal-2", group: "formal" },
  { id: "traditional-1", group: "traditional" }, { id: "traditional-2", group: "traditional" },
  { id: "seasonal-1", group: "seasonal" },
];

// 两个默认选项必须保留（计划 §2.3）
export const OUTFIT_DEFAULTS = [
  { id: "own-clothes", name_en: "Keep the clothes from my photo" },
  { id: "style-decides", name_en: "Let the style decide" },
];

// 场景：第五个正交选择器（2026-11-10 场景设计调研定版）。
// 首发 12 个，3 组 × 4 个；每个场景 = 一段固定提示词碎片（确定性模板，无 LLM）。
// 碎片用"手绘语言"写（插画背景、与所选画风同一渲染方式），禁止写实摄影描述，
// 否则手绘人物 + 写实背景会画风打架。光线描述写进碎片，防人与景光线打架。
// 注意：Worker（apps/api/src/index.js）有一份内联副本，改这里后须同步那份再部署。
// "plain" 不是场景 id：不传 scene_id 即纯白底（贴纸/头像用途）。
export const SCENES = [
  // 日常
  { id: "cafe", group: "daily", name_cn: "咖啡馆", name_en: "Café", fragment: "a cozy café interior with wooden tables, warm hanging lamps, a window with soft daylight, cups and small plants on the tables" },
  { id: "street", group: "daily", name_cn: "街头", name_en: "Street", fragment: "a quiet city street with small shopfronts, a sidewalk and soft morning light, simple buildings behind" },
  { id: "park", group: "daily", name_cn: "公园", name_en: "Park", fragment: "a sunny park with a green lawn, leafy trees, a winding path and a wooden bench, warm afternoon light" },
  { id: "living-room", group: "daily", name_cn: "家中客厅", name_en: "Living room", fragment: "a warm living room with a sofa, a rug, a bookshelf and a window with soft daylight" },
  // 城市
  { id: "office", group: "city", name_cn: "办公室", name_en: "Office", fragment: "a bright modern office with desks, green plants and large windows, soft daylight" },
  { id: "rooftop", group: "city", name_cn: "屋顶天台", name_en: "Rooftop", fragment: "a city rooftop terrace at golden hour, skyline behind, warm sunset light and a gentle breeze" },
  { id: "library", group: "city", name_cn: "图书馆", name_en: "Library", fragment: "a quiet library with tall wooden bookshelves, warm reading lamps and soft window light" },
  { id: "night-market", group: "city", name_cn: "夜市", name_en: "Night market", fragment: "a lively night market street with glowing lanterns, food stalls and warm evening lights" },
  // 远方
  { id: "beach", group: "travel", name_cn: "海边", name_en: "Beach", fragment: "a sunny beach with soft sand, gentle waves and a pale blue sky, bright seaside light" },
  { id: "mountain-cabin", group: "travel", name_cn: "山间小屋", name_en: "Mountain cabin", fragment: "a mountain clearing with pine trees and a small wooden cabin, soft mountain light and calm air" },
  { id: "snowy-street", group: "travel", name_cn: "雪夜街道", name_en: "Snowy street", fragment: "a snowy street at night with falling snowflakes, warm glowing windows and street lamps" },
  { id: "train-carriage", group: "travel", name_cn: "火车车厢", name_en: "Train carriage", fragment: "a train carriage interior with large windows, green fields passing by outside, soft daylight" },
];

// 表情：第六个正交选择器（2026-11-10），与场景同一做法——固定英文描述进同一次生成，
// 不加成本、不需要参考图。表情只靠文字就能说清（和姿势不同，姿势必须给参考图），
// 所以不需要外来表情库。只进第二段 / 一段型的唯一调用（第一段锚图保持中性表情）。
// 注意：Worker（apps/api/src/index.js）有一份内联副本，改这里后须同步那份再部署。
// 不传 expression_id 即中性表情（照片里本来的表情）。
export const EXPRESSIONS = [
  { id: "happy", name_cn: "开心", name_en: "Happy", fragment: "the person smiles happily, eyes curved into a smile and mouth smiling warmly" },
  { id: "laughing", name_cn: "大笑", name_en: "Laughing", fragment: "the person laughs joyfully, mouth open wide and eyes squeezed shut with delight" },
  { id: "sad", name_cn: "难过", name_en: "Sad", fragment: "the person looks sad, brows slightly raised, mouth turned down and eyes downcast" },
  { id: "angry", name_cn: "生气", name_en: "Angry", fragment: "the person looks angry, brows furrowed, eyes narrowed and mouth pressed into a firm line" },
  { id: "surprised", name_cn: "惊讶", name_en: "Surprised", fragment: "the person looks surprised, eyes wide open and mouth slightly open" },
  { id: "shy", name_cn: "害羞", name_en: "Shy", fragment: "the person looks shy, cheeks blushing pink, eyes glancing away with a small smile" },
  { id: "thinking", name_cn: "思考", name_en: "Thinking", fragment: "the person looks thoughtful, gaze drifting slightly upward, lost in thought" },
  { id: "wink", name_cn: "眨眼", name_en: "Wink", fragment: "the person winks playfully, one eye closed and mouth curved into a cheeky smile" },
  { id: "determined", name_cn: "坚定", name_en: "Determined", fragment: "the person looks determined, brows set, gaze steady and confident" },
];

// 图片比例：第七个选择器（2026-11-10）。比例直接传给 APIMart 的 size 参数，
// 官方文档支持的比例：1:1、3:2、2:3、4:3、3:4、5:4、4:5、16:9、9:16、2:1、1:2、21:9、
// 9:21、3:1、1:3；首批只开放最常用的 4 个。比例不加积分（宽/竖版 token 反而略少）。
// 注意：Worker（apps/api/src/index.js）有一份内联副本，改这里后须同步那份再部署。
export const RATIOS = [
  { id: "3:4", name_cn: "竖版 3:4", name_en: "Portrait 3:4", use: "默认 · 人像" },
  { id: "1:1", name_cn: "方形 1:1", name_en: "Square 1:1", use: "头像" },
  { id: "9:16", name_cn: "竖屏 9:16", name_en: "Tall 9:16", use: "手机壁纸 / 故事" },
  { id: "16:9", name_cn: "横屏 16:9", name_en: "Wide 16:9", use: "横幅 / 封面" },
];
