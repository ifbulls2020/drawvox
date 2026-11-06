// 目录数据：画风 / 姿势 / 服装（对应 MVP 计划 §2）
// 画风为候选名单，最终 10 个以双人样本实测为准，不合格换备选池。
// 对外名一律描述性命名，不使用在世艺术家名字。

export const STYLES = [
  { id: "s092", source: "092", name_en: "Big-Head Deadpan Hand-Drawn", type: "detailed", stages: 1, needsRefImage: true, tested: "male" },
  { id: "s108", source: "108", name_en: "Fine-Line Emotional Sketch", type: "line", stages: 2, needsRefImage: true, tested: "female" },
  { id: "s084", source: "084", name_en: "Quiet Low-Saturation Editorial", type: "flat", stages: 2, needsRefImage: true, tested: "female" },
  { id: "s091", source: "091", name_en: "Classic Rounded Manga", type: "detailed", stages: 1, needsRefImage: true, tested: null },
  { id: "s085", source: "085", name_en: "Minimal Fashion Line Figure", type: "line", stages: 1, needsRefImage: true, tested: null },
  { id: "s086", source: "086", name_en: "Cool Monochrome Minimal Figure", type: "line/flat", stages: 1, needsRefImage: true, tested: null },
  { id: "s088", source: "088", name_en: "Airy Watercolor Figure", type: "detailed", stages: 1, needsRefImage: true, tested: null },
  { id: "s090", source: "090", name_en: "Folklore Ink Cartoon", type: "detailed", stages: 1, needsRefImage: true, tested: null },
  { id: "s001", source: "001", name_en: "Silly Daily Doodle", type: "flat", stages: 1, needsRefImage: false, tested: null },
  { id: "s003", source: "003", name_en: "Fine-Line Urban Vignette", type: "line", stages: 1, needsRefImage: true, tested: null },
];

export const STYLE_BACKUPS = ["089", "002", "006", "124"];

// 姿势：5 组 × 4（模板图到位后把 templateKey 填上素体模板的 R2 key）
export const POSE_GROUPS = {
  standing: ["front-stand", "three-quarter-stand", "hands-in-pockets", "walking"],
  sitting: ["chair-sit", "floor-side-sit", "steps-sit", "cross-legged-sit"],
  daily: ["wave-hello", "thumbs-up", "arms-crossed", "chin-rest"],
  props: ["holding-coffee", "holding-book", "headphones", "phone-selfie"],
  mood: ["looking-back", "stretching", "leaning-wall", "wind-hair-gaze"],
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
