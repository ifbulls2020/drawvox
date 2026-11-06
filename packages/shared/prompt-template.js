// 提示词模板拼装 —— 确定性、零 LLM（硬约束，见 MVP 计划 §4）
// 输入顺序固定：画风图第一（定调）→ 身份（锚图/原图组）第二 → 姿势第三 → 服装第四。
// 每张参考图在模板里有固定角色说明段落；同画风永远用同配方，不临场改词。
// TODO：各画风的「硬约束提示词块」在配方卡定版后填入 STYLE_BLOCKS。

export const STYLE_BLOCKS = {
  // s092: "...",
};

export const REF_ISOLATION_BLOCK =
  "Use the reference image for drawing style only. Do not copy its subject, face, clothing, or composition.";

export function buildGenerationRequest({ style, identityKeys, poseKey, outfitKey }) {
  const images = [];
  if (style.needsRefImage) images.push({ role: "style", key: `styles/${style.source}.png` });
  for (const key of identityKeys) images.push({ role: "identity", key });
  if (poseKey) images.push({ role: "pose", key: poseKey });
  if (outfitKey) images.push({ role: "outfit", key: outfitKey });

  const prompt = [
    STYLE_BLOCKS[style.id] ?? "",
    style.needsRefImage ? REF_ISOLATION_BLOCK : "",
    // 姿势/服装段落、构图（半身/全身）段落在配方定版时补齐
  ]
    .filter(Boolean)
    .join("\n");

  return { images, prompt, recipeVersion: `style-${style.id}-v0` };
}
