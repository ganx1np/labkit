/**
 * CLI 的侦测 / 检查命令。
 *
 * 单独成模块是为了让 bin/classcope.mjs 保持可读，
 * 也让这两个命令能被单测直接调用。
 *
 * @module lib/cli-detect
 */
import { detect } from "./detect.mjs";
import { probeRecipe } from "./probe.mjs";
import { loadRecipes, getRecipe } from "./recipes.mjs";
import { readCapture, evidenceFromEntries } from "./capture.mjs";

const C = {
  reset: "\u001b[0m", dim: "\u001b[2m", bold: "\u001b[1m",
  red: "\u001b[31m", green: "\u001b[32m", yellow: "\u001b[33m", cyan: "\u001b[36m"
};

function pad(s, n) {
  const len = [...String(s)].reduce((a, ch) => (ch.charCodeAt(0) > 255 ? 2 : 1), 0);
  return String(s) + " ".repeat(Math.max(0, n - len));
}

/**
 * 把参数值统一成数组。
 * @param {*} v 参数值
 * @returns {string[]} 数组
 */
export function toArray(v) {
  if (v === undefined || v === null || v === true) return [];
  if (Array.isArray(v)) return v.map(String);
  return [String(v)];
}

/**
 * 侦测：给配方库打分，看当前页面/接口最像哪个平台。
 *
 * 支持 --capture <抓包文件>：直接从一份 HAR 里抽证据（离线，不发请求）。
 * @param {object} f 参数解析结果
 * @returns {number} 退出码
 */
export function cmdDetect(f) {
  const url = f.flags.url ? String(f.flags.url) : "";
  const storageKeys = toArray(f.flags["storage-key"]);
  const apiPaths = toArray(f.flags["api-path"]);
  const globals = toArray(f.flags.global);
  const headers = {};
  for (const h of toArray(f.flags.header)) {
    const i = String(h).indexOf("=");
    if (i > 0) headers[String(h).slice(0, i)] = String(h).slice(i + 1);
  }

  let captureInfo = null;
  let captureHost = "";
  const captureFile = f.flags.capture ? String(f.flags.capture) : "";
  if (captureFile) {
    try {
      const norm = readCapture(captureFile);
      const ev = evidenceFromEntries(norm.entries);
      captureInfo = { file: captureFile, format: norm.format, kept: norm.entries.length, dropped: norm.dropped, hosts: ev.hosts };
      captureHost = ev.topHost;
      for (const p of ev.apiPaths) if (apiPaths.indexOf(p) < 0) apiPaths.push(p);
      for (const k of Object.keys(ev.headers)) if (headers[k] === undefined) headers[k] = ev.headers[k];
    } catch (e) {
      console.log(C.red + "读不了这个抓包文件：" + captureFile + C.reset);
      console.log(C.dim + "  " + (e && e.message ? e.message : String(e)) + C.reset);
      return 1;
    }
  }

  const evidence = {
    url: url,
    host: captureHost,
    storageKeys: storageKeys,
    apiPaths: apiPaths,
    globals: globals,
    headers: headers
  };
  const ranked = detect(evidence, loadRecipes());
  if (f.flags.json) {
    console.log(JSON.stringify(ranked.map((r) => ({
      id: r.id, name: r.name, score: r.score, reasons: r.reasons, conflicts: r.conflicts
    })), null, 2));
    return 0;
  }
  console.log("");
  console.log(C.bold + "classcope detect" + C.reset + C.dim + "  平台指纹侦测（离线，不发请求）" + C.reset);
  console.log("");
  if (url) console.log("  证据  URL       " + url);
  if (captureInfo) {
    const src = captureInfo.format === "har" ? "HAR" : "JSON";
    console.log("  证据  抓包文件  " + captureInfo.file + C.dim + "（" + src + "，保留 " + captureInfo.kept + " 条接口请求" + (captureInfo.dropped ? "，剔除静态资源 " + captureInfo.dropped + " 条" : "") + "）" + C.reset);
    console.log("  证据  主域名    " + (captureHost || "—"));
  }
  if (storageKeys.length) console.log("  证据  存储键    " + storageKeys.join(", "));
  if (apiPaths.length) console.log("  证据  接口路径  " + apiPaths.join(", "));
  if (globals.length) console.log("  证据  全局变量  " + globals.join(", "));
  const hk = Object.keys(headers);
  if (hk.length) console.log("  证据  请求头    " + hk.map((k) => k + "=" + headers[k]).join(", "));
  console.log("");
  console.log("  " + pad("配方", 14) + pad("得分", 6) + "命中理由");
  console.log("  " + C.dim + "-".repeat(76) + C.reset);
  for (const r of ranked) {
    const color = r.score >= 7 ? C.green : (r.score >= 3 ? C.yellow : C.dim);
    console.log("  " + pad(r.id, 14) + color + pad(String(r.score), 6) + C.reset + (r.reasons.join("；") || "—"));
    for (const c of r.conflicts) console.log("        " + C.dim + "冲突：" + c + C.reset);
  }
  console.log("");
  const top = ranked[0];
  if (top && top.score > 0) {
    console.log("  " + C.cyan + "最像 " + top.id + "（得分 " + top.score + "）" + C.reset);
    console.log("  " + C.dim + "下一步：classcope check " + top.id + " --base-url <站点>  确认端点真的存在" + C.reset);
  } else {
    console.log("  " + C.yellow + "没有配方命中 → 回落到通用 DOM 抽取" + C.reset);
    console.log("  " + C.dim + "并用这一轮的抓包记录生成配方草稿（classcope capture <文件> --out 草稿.json）" + C.reset);
  }
  console.log("");
  return 0;
}

/**
 * 检查：探测某个配方的端点是否真的存在、返回形状对不对。
 * 命令名用 check 而不是 probe —— probe 已经被「平台能力矩阵」占了。
 * @param {object} f 参数解析结果
 * @param {string[]} args 原始参数
 * @returns {Promise<number>} 退出码
 */
export async function cmdCheck(f, args) {
  const id = args.filter((a) => !a.startsWith("--"))[0];
  const recipe = id ? getRecipe(id) : null;
  if (!recipe) {
    console.log(C.red + "没有这个配方：" + (id || "（未指定）") + C.reset);
    console.log(C.dim + "可用配方：" + loadRecipes().map((r) => r.id).join(", ") + C.reset);
    return 1;
  }
  const ctx = { baseUrl: f.flags["base-url"] ? String(f.flags["base-url"]) : "", headers: {}, vars: {} };
  if (!ctx.baseUrl) {
    // TODO 槽位（还没抓到）不算「相对路径」——它们本来就不该被探测
    const usable = Object.keys(recipe.endpoints || {}).filter((k) => {
      const path = String((recipe.endpoints[k] || {}).path || "");
      return path && path !== "TODO";
    });
    const allAbs = usable.every((k) => /^https?:\/\//i.test(String((recipe.endpoints[k] || {}).path || "")));
    if (!allAbs) {
      console.log("  " + C.yellow + "该配方的端点是相对路径，需要 --base-url <站点>" + C.reset);
      return 1;
    }
    const todo = Object.keys(recipe.endpoints || {}).length - usable.length;
    console.log("  " + C.dim + "该配方的端点自带完整 URL，无需 --base-url" +
      (todo ? "（" + todo + " 个 TODO 槽位跳过探测）" : "") + C.reset);
  }
  for (const h of toArray(f.flags.header)) {
    const i = String(h).indexOf("=");
    if (i > 0) ctx.headers[String(h).slice(0, i)] = String(h).slice(i + 1);
  }
  for (const v of toArray(f.flags.var)) {
    const i = String(v).indexOf("=");
    if (i > 0) ctx.vars[String(v).slice(0, i)] = String(v).slice(i + 1);
  }
  const res = await probeRecipe(recipe, ctx, {});
  console.log("");
  console.log(C.bold + "classcope check " + recipe.id + C.reset + C.dim + "  配方端点检查" + C.reset);
  console.log("");
  for (const c of res.checks) {
    const mark = c.ok === true ? C.green + "OK " + C.reset : (c.ok === null ? C.yellow + "?  " + C.reset : C.red + "NG " + C.reset);
    console.log("  " + mark + " " + pad(c.name, 16) + pad("HTTP " + c.status, 10) + c.detail);
  }
  console.log("");
  console.log("  " + (res.ok
    ? C.green + "配方可用" + C.reset
    : (res.needsAuth ? C.yellow + "端点存在但需要登录" + C.reset : C.red + "配方不适用或已过期" + C.reset)));
  console.log("");
  return res.ok ? 0 : 1;
}
