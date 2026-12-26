/**
 * ③ 选择：侦测 → 检查 → 选择。
 *
 * 选择规则（不猜）：
 *   1. 得分最高的候选里，第一个**探测通过**的胜出；
 *   2. 全都探测失败但有 401/403 → 说明配方对、只是没登录，标记 needsAuth；
 *   3. 一个都不行 → 回落到通用 DOM 抽取，并提示「去生成配方草稿」。
 *
 * @module lib/select
 */
import { detect } from "./detect.mjs";
import { probeRecipe } from "./probe.mjs";
import { loadRecipes } from "./recipes.mjs";

/**
 * 自动选配方。
 * @param {object} evidence 证据
 * @param {{baseUrl?:string, headers?:object, token?:string, state?:object, vars?:object}} ctx 上下文
 * @param {{recipes?:object[], maxProbe?:number, timeoutMs?:number}} [opts] 选项
 * @returns {Promise<{chosen:object|null, fallback:object|null, ranked:object[], probes:object[]}>}
 */
export async function selectRecipe(evidence, ctx, opts) {
  const o = opts || {};
  const recipes = o.recipes || loadRecipes();
  const generic = recipes.find((r) => r.id === "generic") || null;
  // 只对**得分 > 0** 的候选做探测：得分 0 意味着「没匹配上」，
  // 对它发请求既浪费，又可能因为「端点存在但要登录」而被误选中。
  const ranked = detect(evidence, recipes)
    .filter((r) => r.id !== "generic" && r.score > 0);
  const maxProbe = o.maxProbe || 3;

  const probes = [];
  for (const cand of ranked.slice(0, maxProbe)) {
    const recipe = recipes.find((r) => r.id === cand.id);
    if (!recipe) continue;
    probes.push(await probeRecipe(recipe, ctx, o));
  }

  for (const cand of ranked) {
    const p = probes.find((x) => x.id === cand.id);
    if (p && p.ok) {
      return {
        chosen: { recipe: recipes.find((r) => r.id === cand.id), score: cand.score, reasons: cand.reasons, probe: p },
        fallback: null,
        ranked: ranked,
        probes: probes
      };
    }
  }

  for (const cand of ranked) {
    const p = probes.find((x) => x.id === cand.id);
    if (p && p.needsAuth) {
      return {
        chosen: { recipe: recipes.find((r) => r.id === cand.id), score: cand.score, reasons: cand.reasons, probe: p, needsAuth: true },
        fallback: null,
        ranked: ranked,
        probes: probes
      };
    }
  }

  return {
    chosen: null,
    fallback: {
      strategy: "dom",
      recipe: generic,
      next: "用通用 DOM 抽取，同时把这一轮抓包记录转成配方草稿（tools/capture-to-recipe.mjs）"
    },
    ranked: ranked,
    probes: probes
  };
}