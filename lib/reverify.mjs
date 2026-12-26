/**
 * 待复验清单：把「还没在线实测」变成**可执行的条目**。
 *
 * 为什么要有这个模块：配方里 `verified: false` 的槽位散落在各处，
 * 光看 JSON 看不出「缺什么条件才能变成 true」。
 * 这里把每个 verified=false 的槽位和它的 reverify 块收拢成一张表：
 *   缺什么条件 → 怎么复验 → 复验后改哪一处
 *
 * 纪律（铁律 R1）：清单里的槽位**一律不许拿去做请求**。
 * 只有在真实会话里抓到完整 URL + 真实响应 + 回读核对之后，才允许把 verified 改成 true。
 *
 * @module lib/reverify
 */

/** 复验状态取值。 */
export const REVERIFY_STATUS = {
  READY: "ready",
  BLOCKED: "blocked",
  NOT_APPLICABLE: "notApplicable",
  UNSPECIFIED: "unspecified",
};

/**
 * 收集一个配方里所有待复验的槽位。
 *
 * 只有 `verified === false` 的槽位才算「待复验」——
 * `verified` 缺省或为 true 都不进清单（缺省 = 没被标成未验证，不等于实测过，
 * 但那些槽位要么已被实测覆盖，要么本就不需要端点）。
 *
 * @param {object} recipe 配方
 * @returns {Array<object>} 待复验条目
 */
export function collectRecipeSlots(recipe) {
  const out = [];
  if (!recipe) return out;
  const push = (slot, path, obj) => {
    if (!obj || typeof obj !== "object") return;
    if (obj.verified !== false) return;
    const rv = obj.reverify || {};
    out.push({
      platform: recipe.id,
      platformName: recipe.name || recipe.id,
      slot: slot,
      path: path,
      status: rv.status || REVERIFY_STATUS.UNSPECIFIED,
      condition: rv.condition || "",
      steps: Array.isArray(rv.steps) ? rv.steps : [],
      evidence: rv.evidence || "",
      onVerified: rv.onVerified || "",
      note: obj.note || "",
    });
  };
  for (const [k, v] of Object.entries(recipe.endpoints || {})) push(k, "endpoints." + k, v);
  push("video", "video", recipe.video);
  push("dom", "dom", recipe.dom);
  push("cadence", "cadence", recipe.cadence);
  push("adapter", "adapter", recipe.adapter);
  return out;
}

/**
 * 收集全部配方的待复验槽位。
 * @param {Array<object>} recipes 配方数组
 * @returns {Array<object>} 待复验条目
 */
export function collectReverify(recipes) {
  const out = [];
  for (const r of recipes || []) out.push(...collectRecipeSlots(r));
  return out;
}

/**
 * 统计待复验槽位。
 * @param {Array<object>} entries 条目
 * @returns {{total:number, ready:number, blocked:number, notApplicable:number, unspecified:number}}
 */
export function summarizeReverify(entries) {
  const s = { total: 0, ready: 0, blocked: 0, notApplicable: 0, unspecified: 0 };
  for (const e of entries || []) {
    s.total += 1;
    if (e.status === REVERIFY_STATUS.READY) s.ready += 1;
    else if (e.status === REVERIFY_STATUS.BLOCKED) s.blocked += 1;
    else if (e.status === REVERIFY_STATUS.NOT_APPLICABLE) s.notApplicable += 1;
    else s.unspecified += 1;
  }
  return s;
}

/**
 * 检查清单本身是否完整：每个 verified=false 的槽位都得写明复验条件。
 *
 * 这条守卫的价值：以后有人新增一个 `verified: false` 却忘了写复验条件，
 * 测试会立刻挂掉 —— 而不是等到半年后有人问「这格为什么是空的」。
 *
 * @param {Array<object>} entries 条目
 * @returns {Array<object>} 不完整的条目
 */
export function findIncomplete(entries) {
  const out = [];
  for (const e of entries || []) {
    if (e.status === REVERIFY_STATUS.UNSPECIFIED) { out.push(e); continue; }
    if (e.status === REVERIFY_STATUS.NOT_APPLICABLE) {
      if (!e.condition) out.push(e);
      continue;
    }
    if (!e.condition || !e.steps.length || !e.evidence || !e.onVerified) out.push(e);
  }
  return out;
}