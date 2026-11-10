// Prompt unit tests: scene upload (not cropped) — mirrors the Worker.
// Run: node tests/prompt-scene-upload.test.mjs
import { buildGenerationRequest } from "../packages/shared/prompt-template.js";

const style = {
  id: "FD-010", name_en: "Rebellious Big-Head Deadpan Figure",
  traits: "bold shapes", needsRefImage: true,
  refImage: "https://example.com/style.jpg", stage_count: 2,
};
const identity = [{ slot: "front", url: "https://example.com/front.jpg" }];
const pose = { desc_en: "standing, one hand on hip", image: "https://example.com/pose.webp" };
const sceneUploadUrl = "https://example.com/scene.jpg";
let pass = 0, fail = 0;
const check = (name, cond) => { if (cond) { pass++; console.log(`ok - ${name}`); } else { fail++; console.log(`FAIL - ${name}`); } };

// 1. One-stage + upload: scene lines present, upload URL in image_urls, recipe -scu-v1.
const one = buildGenerationRequest({
  style: { ...style, stage_count: 1 }, stage: 0, identity, pose,
  outfit: { id: "own-clothes" }, framing: "full", tier: "standard",
  sceneUploadUrl, ratio: "9:16",
});
check("one-stage: prompt has THE SCENE line", one.prompt.includes("THE SCENE (background reference only)"));
check("one-stage: prompt has do-not-copy-people line", one.prompt.includes("Do NOT copy any people in this photo"));
check("one-stage: prompt has grounding line", one.prompt.includes("feet planted on the ground"));
check("one-stage: prompt has recompose line", one.prompt.includes("recomposed to fill the whole frame"));
check("one-stage: image_urls includes the scene upload", one.image_urls.includes(sceneUploadUrl));
check("one-stage: size follows the output ratio", one.size === "9:16");
check("one-stage: recipe ends -scu-v1", one.recipeVersion.endsWith("-scu-v1"));

// 2. Two-stage stage 1 + upload: NO scene lines, NO scene URL (anchor stays clean).
const s1 = buildGenerationRequest({
  style, stage: 1, identity, pose: null, outfit: null,
  framing: "upper", tier: "standard", sceneUploadUrl, ratio: "3:4",
});
check("stage-1: prompt has no THE SCENE line", !s1.prompt.includes("THE SCENE"));
check("stage-1: image_urls excludes the scene upload", !s1.image_urls.includes(sceneUploadUrl));
check("stage-1: anchor is always 3:4", s1.size === "3:4");

// 3. Two-stage stage 2 + upload: scene lines present (sitting grounding branch).
const s2 = buildGenerationRequest({
  style, stage: 2, identity: [{ slot: "anchor", url: "https://example.com/anchor.png" }],
  pose: { desc_en: "sitting, one hand supporting", image: "https://example.com/pose.webp" },
  outfit: { id: "own-clothes" }, framing: "full", tier: "standard",
  sceneUploadUrl, ratio: "3:4",
});
check("stage-2: prompt has THE SCENE line", s2.prompt.includes("THE SCENE (background reference only)"));
check("stage-2: sitting grounding branch", s2.prompt.includes("sits on the ground or on a seat"));
check("stage-2: image_urls includes the scene upload", s2.image_urls.includes(sceneUploadUrl));

// 4. No upload: unchanged behaviour (preset scene / plain white).
const plain = buildGenerationRequest({
  style: { ...style, stage_count: 1 }, stage: 0, identity, pose,
  outfit: { id: "own-clothes" }, framing: "full", tier: "standard", ratio: "3:4",
});
check("no upload: prompt has no THE SCENE line", !plain.prompt.includes("THE SCENE"));
check("no upload: recipe has no -scu-v1", !plain.recipeVersion.includes("-scu-v1"));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
