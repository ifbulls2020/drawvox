// 点数表（MVP 计划 §5）——定版前必须先做一轮 APIMart 账单校准跑
// 定价红线：任一订阅档「点数全花完」的总成本 ≤ 该档月费的 35%

export const POINTS = {
create_character: 10, // 阶段1 身份锚：flare+medium ×1
generate_standard: 2, // 标准成图一段型：flare+medium ×1
generate_standard_extra_stage: 2, // 两段型画风总价 = 2 + 2 = 4
generate_hd: 8, // 高清成品：sunburst+high
};

export function pointsForJob({ tier, stages}) {
if (tier === "hd") return POINTS.generate_hd;
return POINTS.generate_standard + (stages > 1? POINTS.generate_standard_extra_stage: 0);
}
