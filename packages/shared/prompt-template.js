// 提示词模板拼装 —— 确定性、零 LLM（硬约束，见 MVP 计划 §4）
// 输入顺序固定：画风图第一（定调）→ 身份（锚图/原图组）第二 → 姿势第三 → 服装第四 → 场景第五 → 表情第六。
// 比例（2026-11-10）：输出比例直接作为 APIMart 的 size 参数，第一段锚图恒为默认 3:4。
// 每张参考图在模板里有固定角色说明段落；同画风永远用同配方，不临场改词。
// Worker（apps/api/src/index.js 的 buildGenerationCall）是这份配方的运行版，
// 两边改动时同步。画风配方文字取自 catalog.js 各画风的 traits 字段。
// 场景（2026-11-10）：只进第二段 / 一段型的唯一调用，第一段 flare 不带场景（锚图干净白底）。
// 表情（2026-11-10）：同场景，只进第二段 / 一段型的唯一调用，第一段锚图保持中性表情。
// 模型/质量/分辨率映射（设计 §5，实测脚本见 ~/workspace/apimart-test/）：
//   一段型：sunburst；两段型第一段 flare（medium）出锚图，第二段 sunburst 精修；
//   standard 档 medium + 1k；hd 档 high + 2k。

export const REF_ISOLATION_BLOCK =
  "Use the reference image for drawing style only. Do not copy its subject, face, clothing, or composition.";

export function rangeLabel(nos) {
  if (nos.length === 1) return `Image ${nos[0]}`;
  return `Images ${nos[0]}-${nos[nos.length - 1]}`;
}

// stage: 1 = 两段型的第一段（flare 出身份锚图）；2 = 两段型的第二段；0 = 一段型。
// identity: [{ slot, url }]，第二段时只含一张锚图（slot "anchor"）。
// pose: { desc_en, image } 或 null；outfit: { kind: "slot", group } / { id: "own-clothes" } / null。
// scene: { id, fragment } 或 null；sceneStrong: true 时加"空间主导权 + 落地"强化句。
// sceneUploadUrl: 用户上传的场景图已换好的 URL 或 null（与预设 scene 互斥）。
//   只进第二段 / 一段型的唯一调用（第一段锚图保持干净白底），且默认走强模式：
//   照片只定义地方，不取人；模型按输出画幅重构场景。
// expression: { id, fragment } 或 null；只进第二段 / 一段型的唯一调用。
// ratio: 输出比例（"3:4" / "1:1" / "9:16" / "16:9"），直接作为 APIMart 的 size 参数。
export function buildGenerationRequest({ style, stage, identity, pose, outfit, framing, tier, scene = null, sceneStrong = false, sceneUploadUrl = null, expression = null, ratio = "3:4" }) {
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

  const fullBody = !!pose || framing === "full";
  const lines = [];
  if (style.needsRefImage) {
    lines.push(`${styleRef} = TARGET STYLE only (${styleKind} ${style.id}, ${style.name_en}): ${style.traits} Do not copy ${styleRef}'s subject, hairstyle, clothing, hand pose or composition — only its ${styleOnly}.`);
  } else {
    lines.push(`TARGET STYLE (${styleKind} ${style.id}, ${style.name_en}): ${style.traits}`);
  }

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
  return {
    model,
    prompt: lines.join("\n"),
    image_urls,
    size: ratio || "3:4",
    resolution,
    quality,
    n: 1,
    output_format: "png",
    recipeVersion: `style-${style.id}${scene ? "-scene-v1" : "-v0"}${expression ? "-expr-v1" : ""}${sceneUploadUrl ? "-scu-v1" : ""}`,
  };
}
