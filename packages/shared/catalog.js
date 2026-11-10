// 目录数据：画风 / 姿势 / 服装（对应 MVP 计划 §2）
// 画风与姿势已按《目录选定_姿势20_画风10.md》（2026-11-09）定版。
// 画风：handraw-style 新编号 FA–FI 为 id，legacy 为旧编号；参考图为库内 individual 图。
// 姿势：Shisei（CC0）std 系列，图片为 w900 线稿 front 图；分组按动作语义归类，见选定文档。
// 对外名一律描述性命名，不使用在世艺术家名字；artist 字段只存内部参考，不展示给用户。
// 注意：Worker（apps/api/src/index.js）有一份内联副本，改这里后须同步那份再部署。

const HANDRAW_BASE = "https://raw.githubusercontent.com/yang0/handraw-style/master/images/individual";
const SHISEI_BASE = "https://raw.githubusercontent.com/wquguru/shisei/main/images/line/w900";

export const STYLES = [
  { id: "FD-010", legacy: "092", name_en: "Rebellious Big-Head Deadpan Figure", artist: "Yoshitomo Nara", group: "FD", type: "detailed", stage_count: 1, needsRefImage: true, tested: "male", refImage: `${HANDRAW_BASE}/FD/FD-010.webp`, traits: "大头冷脸、叛逆眼神、极少背景、怪可爱；人物轮廓优先于细节堆砌，脸型、头身比例与手脚形状要形成清楚而独立的视觉语言；表情偏冷脸、尴尬或突然夸张，姿态要有明确喜剧节奏，避免统一的可爱微笑。" },
  { id: "FD-026", legacy: "108", name_en: "Delicate Emotional Female Line", artist: "yasuna", group: "FD", type: "line", stage_count: 2, needsRefImage: true, tested: "female", refImage: `${HANDRAW_BASE}/FD/FD-026.webp`, traits: "纤细人物线稿、女性情绪、长线条发丝；线条轻细并保留呼吸感，人物比例偏修长，眉眼与嘴角的小变化承担主要表情；人物姿态松弛自然，服装靠清楚剪影体现时尚感，避免模板化甜美脸。" },
  { id: "FD-002", legacy: "084", name_en: "Quiet Low-Saturation Japanese Editorial", artist: "Tatsuro Kiuchi", group: "FD", type: "flat", stage_count: 2, needsRefImage: true, tested: "female", refImage: `${HANDRAW_BASE}/FD/FD-002.webp`, traits: "安静平面人物、低饱和、留白、日系现代社论；人物轮廓优先于细节堆砌，脸型、头身比例与手脚形状要形成清楚而独立的视觉语言；配色控制在柔和低刺激色域，用少量点色区分层次，背景保持轻和干净。" },
  { id: "FD-009", legacy: "091", name_en: "Classic Rounded Manga Character", artist: "Osamu Tezuka", group: "FD", type: "detailed", stage_count: 1, needsRefImage: true, tested: null, refImage: `${HANDRAW_BASE}/FD/FD-009.webp`, traits: "圆润漫画轮廓、清楚表演、大眼、强动作可读性。" },
  { id: "FD-003", legacy: "085", name_en: "Minimal Fashion Line Figure", artist: "Yu Nagaba", group: "FD", type: "line", stage_count: 1, needsRefImage: true, tested: null, refImage: `${HANDRAW_BASE}/FD/FD-003.webp`, traits: "极简黑线、时尚人物、无阴影、大白底；脸部与服装主动做减法，依靠清楚轮廓、眼口和少量关键形状建立人物辨识度；人物姿态松弛自然，服装靠清楚剪影体现时尚感，避免模板化甜美脸。" },
  { id: "FD-004", legacy: "086", name_en: "Cool Minimal Black-and-White Figure", artist: "Noritake", group: "FD", type: "line/flat", stage_count: 1, needsRefImage: true, tested: null, refImage: `${HANDRAW_BASE}/FD/FD-004.webp`, traits: "黑白线稿、极简脸、无表情、清冷日常；脸部与服装主动做减法，依靠清楚轮廓、眼口和少量关键形状建立人物辨识度；主要依靠黑白关系和大面积留白塑形，表情集中在眼神、眉形与嘴形变化。" },
  { id: "FD-006", legacy: "088", name_en: "Airy Transparent Watercolor Figure", artist: "Chihiro Iwasaki", group: "FD", type: "detailed", stage_count: 1, needsRefImage: true, tested: null, refImage: `${HANDRAW_BASE}/FD/FD-006.webp`, traits: "极轻透明水彩、柔和人物、湿边晕染、大量白纸。" },
  { id: "FD-008", legacy: "090", name_en: "Folklore Monster Ink Cartoon", artist: "Shigeru Mizuki", group: "FD", type: "detailed", stage_count: 1, needsRefImage: true, tested: null, refImage: `${HANDRAW_BASE}/FD/FD-008.webp`, traits: "朴拙漫画线、民俗怪谈、妖怪造型、黑白纹理。" },
  { id: "FA-001", legacy: "001", name_en: "Playful Deadpan Doodle", artist: "Gemma Correll", group: "FA", type: "flat", stage_count: 1, needsRefImage: false, tested: null, refImage: `${HANDRAW_BASE}/FA/FA-001.webp`, traits: "松散黑线、怪萌人物、少量点色、白底、日常吐槽与尴尬幽默；人物轮廓优先于细节堆砌，脸型、头身比例与手脚形状要形成清楚而独立的视觉语言；表情偏冷脸、尴尬或突然夸张，姿态要有明确喜剧节奏，避免统一的可爱微笑。" },
  { id: "FA-003", legacy: "003", name_en: "Fine-Line Urban Miniature", artist: "Jean-Jacques Sempé", group: "FA", type: "line", stage_count: 1, needsRefImage: true, tested: null, refImage: `${HANDRAW_BASE}/FA/FA-003.webp`, traits: "极细钢笔线、小人物大空间、大量留白、温柔法式都市幽默。" },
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
