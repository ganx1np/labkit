/**
 * ② 检查：探测配方里的端点是不是真的存在、返回形状对不对。
 *
 * 关键区分：
 *   401/403 → 端点存在，只是没登录（配方可能是对的）；
 *   404     → 端点不存在（配方可能不适用）；
 *   200 但形状不符 → 端点存在但字段对不上（配方过期了）。
 *
 * @module lib/probe
 */

/**
 * 渲染端点路径模板。
 * @param {string} tpl 模板，如 "/x?ids={{typeId}}"
 * @param {object} vars 变量
 * @returns {string} 渲染后的路径
 */
export function renderPath(tpl, vars) {
  return String(tpl || "").replace(/\{\{(\w+)\}\}/g, (m, k) => (vars && vars[k] !== undefined ? String(vars[k]) : m));
}

/**
 * 找出路径里还没填的占位符。
 *
 * 为什么重要：带 {{courseId}} 的地址去探测必然 404，
 * 而报「端点不存在」是**错的** —— 端点可能好得很，只是缺变量。
 * 这种话一旦说出去，人就会误判整个配方。
 *
 * @param {string} tpl 模板
 * @param {object} [vars] 变量表
 * @returns {string[]} 未填的变量名
 */
export function pendingVars(tpl, vars) {
  const out = [];
  const re = /\{\{(\w+)\}\}/g;
  const s = String(tpl || "");
  let m;
  while ((m = re.exec(s)) !== null) {
    if (out.indexOf(m[1]) < 0 && (!vars || vars[m[1]] === undefined)) out.push(m[1]);
  }
  return out;
}

/**
 * 解析成最终 URL。
 *
 * 支持两种端点写法：
 *   1) 相对路径 + baseUrl（同一个 host 的平台，如范例平台）；
 *   2) **绝对 URL**（多 host 平台，如学习通：登录在 passport2、作业在 mooc-ans、
 *      课程在 mooc1-api——每个接口的 host 都不一样，硬拼 baseUrl 必然 404）。
 *
 * @param {string} base 基址
 * @param {string} path 端点路径（可为绝对 URL）
 * @param {object} [vars] 变量
 * @returns {string} 最终 URL
 */
export function resolveUrl(base, path, vars) {
  const p = renderPath(path, vars);
  if (/^https?:\/\//i.test(p)) return p;
  return String(base || "").replace(/\/+$/, "") + p;
}

/**
 * 判断响应形状是否符合预期。
 * @param {string} text 响应体
 * @param {{listIn?:string[], okIn?:string[]}} expect 预期
 * @returns {boolean} 是否符合
 */
export function matchShape(text, expect) {
  const e = expect || {};
  let j = null;
  try { j = JSON.parse(text); } catch (err) { return false; }
  if (!j || typeof j !== "object") return false;
  const names = [].concat(e.listIn || [], e.okIn || []);
  if (!names.length) return true;
  return names.some((n) => Object.prototype.hasOwnProperty.call(j, n));
}

/**
 * 按配方组装请求头。
 * @param {object} recipe 配方
 * @param {object} ctx 上下文（baseUrl / headers / state）
 * @returns {object} 请求头
 */
export function buildHeaders(recipe, ctx) {
  const headers = { accept: "application/json, text/plain, */*" };
  const extra = (ctx && ctx.headers) || {};
  for (const k of Object.keys(extra)) headers[k] = extra[k];
  const want = (recipe.evidence && recipe.evidence.headers) || {};
  for (const k of Object.keys(want)) {
    if (headers[k] === undefined) headers[k] = want[k];
  }
  const token = ctx && (ctx.token || (ctx.state && ctx.state.token));
  if (token && headers["x-access-token"] === undefined) headers["x-access-token"] = token;
  return headers;
}

/**
 * 探测一个配方。
 * @param {object} recipe 配方
 * @param {{baseUrl:string, headers?:object, token?:string, state?:object, vars?:object}} ctx 上下文
 * @param {{timeoutMs?:number}} [opts] 选项
 * @returns {Promise<{id:string,name:string,ok:boolean,needsAuth:boolean,checks:object[],pass:number,fail:number}>}
 */
export async function probeRecipe(recipe, ctx, opts) {
  const timeoutMs = (opts && opts.timeoutMs) || 12000;
  const checks = [];
  const base = String((ctx && ctx.baseUrl) || "").replace(/\/+$/, "");
  const endpoints = (recipe && recipe.endpoints) || {};
  for (const name of Object.keys(endpoints)) {
    const spec = endpoints[name] || {};
    if (!spec.path) continue;
    const url = resolveUrl(base, spec.path, (ctx && ctx.vars) || {});
    // 带未填变量的地址去探测必然 404 —— 那不是「端点不存在」，
    // 所以先拦下来，别让人误判整个配方。
    const pending = pendingVars(spec.path, (ctx && ctx.vars) || {});
    if (pending.length) {
      checks.push({
        name: name, ok: null, status: 0,
        detail: "路径里有未填变量（" + pending.map(function (v) { return "{{" + v + "}}"; }).join("、")
          + "）→ 填上才能探测（**不代表端点不存在**）"
      });
      continue;
    }
    if (!url || !/^https?:\/\//i.test(url)) {
      checks.push({ name: name, ok: false, status: 0, detail: "没有 baseUrl，且端点不是绝对 URL，无法探测" });
      continue;
    }
    let status = 0;
    let txt = "";
    let ctype = "";
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      try {
        const res = await fetch(url, {
          method: spec.method || "GET",
          headers: buildHeaders(recipe, ctx),
          signal: ctrl.signal,
          redirect: "follow"
        });
        status = res.status;
        ctype = String(res.headers.get("content-type") || "");
        txt = await res.text();
      } finally {
        clearTimeout(timer);
      }
    } catch (e) {
      checks.push({ name: name, ok: false, status: 0, detail: "请求失败：" + String((e && e.message) || e) });
      continue;
    }
    if (status === 401 || status === 403) {
      checks.push({ name: name, ok: null, status: status, detail: "鉴权未通过 → 端点存在，只是没登录" });
      continue;
    }
    if (status === 404) {
      checks.push({ name: name, ok: false, status: status, detail: "端点不存在 → 配方可能不适用" });
      continue;
    }
    if (status < 200 || status >= 300) {
      checks.push({ name: name, ok: false, status: status, detail: "HTTP " + status });
      continue;
    }
    // 返回 HTML：多半是跳到了登录页——端点存在，只是没登录态
    if (/text\/html/i.test(ctype) || /^\s*<(!doctype|html)/i.test(txt)) {
      checks.push({
        name: name, ok: null, status: status,
        detail: "返回 HTML → 端点存在（可能是登录页，也可能是请求体不完整）"
      });
      continue;
    }
    const shape = matchShape(txt, spec.expect);
    checks.push({
      name: name,
      ok: shape,
      status: status,
      detail: shape ? "返回形状符合预期" : "返回形状与预期不符（配方可能过期）"
    });
  }
  const pass = checks.filter((c) => c.ok === true).length;
  const fail = checks.filter((c) => c.ok === false).length;
  const needsAuth = checks.some((c) => c.ok === null);
  return {
    id: recipe.id,
    name: recipe.name,
    ok: checks.length > 0 && fail === 0 && pass > 0,
    needsAuth: needsAuth,
    checks: checks,
    pass: pass,
    fail: fail
  };
}