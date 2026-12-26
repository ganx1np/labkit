
/**
 * CLI 的进度回读命令。
 *
 * 命令：classcope progress <platform> [--var k=v ...] [--port 9333] [--json]
 *
 * 为什么要单独一条命令而不是塞进 drill：
 *   drill 是「本地速刷」（做题），progress 是「问平台『我学了多少』」——
 *   两者一个在本地、一个在平台侧，混在一起会让失败原因变得没法分辨。
 *
 * 会话从哪来：浏览器（--remote-debugging-port）里已登录的标签页。
 * **cookie 只在内存里走一遍，不落盘、不回显、不进命令行。**
 *
 * @module lib/cli-progress
 */
import fs from "node:fs";
import { parseVars } from "./args.mjs";
import { getRecipe, loadRecipes } from "./recipes.mjs";
import { readProgress, readProgressInBrowser, planReadback, cookiesFromCdp } from "./progress.mjs";

const C = {
  reset: "\u001b[0m", dim: "\u001b[2m", bold: "\u001b[1m",
  red: "\u001b[31m", green: "\u001b[32m", yellow: "\u001b[33m", cyan: "\u001b[36m"
};

function pad(s, n) {
  const len = [...String(s)].reduce((a, ch) => a + (ch.charCodeAt(0) > 255 ? 2 : 1), 0);
  return String(s) + " ".repeat(Math.max(0, n - len));
}

/**
 * 把秒数格式化成人类看得懂的时长。
 * @param {number} s 秒
 * @returns {string}
 */
export function fmtDuration(s) {
  const n = Number(s || 0);
  if (!n) return "—";
  const h = Math.floor(n / 3600);
  const m = Math.floor((n % 3600) / 60);
  const sec = Math.floor(n % 60);
  if (h) return h + "h" + m + "m";
  if (m) return m + "m" + String(sec).padStart(2, "0") + "s";
  return sec + "s";
}


/**
 * 取 URL 里的主机名。
 * @param {string} u URL
 * @returns {string} 主机名
 */
export function hostOf(u) {
  try { return new URL(String(u)).hostname; } catch (e) { return ""; }
}

/** 像浏览器的 UA —— 平台会按 UA 返回不同版本的页面，别用一个自造 UA 去碰。 */
const UA_BROWSER = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
  + "(KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0";

/**
 * 一条进度的判定结论。
 *
 * 优先级：平台说通过 > 本地够线 > 平台说未通过 > 未知。
 *
 * 为什么要有「达81%」这一档：智慧树服务端自己的完成标记
 * （isStudiedLesson）实测**恒为 0** —— 不可信。只显示「未通过」
 * 会把明明看完的课标成没学完；只显示「已通过」也不行，那是平台没给的结论。
 * 所以中间加一档：本地按「累计已看 ÷ 视频时长」跟阈值自己判。
 *
 * @param {object} it 一条进度
 * @param {number} [threshold] 通过线百分比（智慧树 81%）
 * @returns {{text:string, color:string}}
 */
export function verdictOf(it, threshold) {
  const x = it || {};
  const t = Number(threshold || 0);
  const hit = t > 0 ? ("达" + t + "%") : "已够线";
  const miss = t > 0 ? ("未达" + t + "%") : "未够线";
  if (x.isPassed === true) return { text: "已通过", color: C.green };
  if (x.meetsThreshold === true) return { text: hit, color: C.yellow };
  if (x.meetsThreshold === false) return { text: miss, color: C.red };
  if (x.isPassed === false) return { text: "未通过", color: C.yellow };
  return { text: "—", color: C.dim };
}

/**
 * 渲染进度表格（单独导出，方便单测）。
 * @param {object} res readProgress 的结果
 * @param {object} [recipe] 配方（取滞后提示与通过线）
 * @returns {string[]} 若干行
 */
export function renderProgress(res, recipe) {
  const lines = [];
  const v = (recipe && recipe.video) || {};
  const lag = Number(v.readbackLagSeconds || 0);
  const threshold = Number(v.passThresholdPercent || 0);
  lines.push("");
  lines.push("  " + pad("附件", 34) + pad("类型", 11) + pad("已看", 10) + pad("时长", 10) + pad("占比", 9) + "判定");
  lines.push("  " + C.dim + "-".repeat(92) + C.reset);
  for (const it of res.items || []) {
    const pct = it.percent === null || it.percent === undefined ? "—" : it.percent + "%";
    const color = it.percent === null || it.percent === undefined ? C.dim
      : (it.percent >= 100 ? C.green : (it.percent >= 90 ? C.yellow : C.red));
    const vd = verdictOf(it, threshold);
    lines.push("  " + pad(it.name || it.objectId || "—", 34)
      + pad(it.type || "—", 11)
      + pad(fmtDuration(it.watchedSeconds), 10)
      + pad(fmtDuration(it.durationSeconds), 10)
      + color + pad(pct, 9) + C.reset
      + vd.color + vd.text + C.reset);
  }
  // 平台自带的完成标记不可信时，必须把话说清楚 —— 免得表格被误读
  const pcf = v.platformCompletionField;
  if (pcf && pcf.trustworthy === false) {
    lines.push("");
    lines.push("  " + C.yellow + "注意：" + C.reset + "这个平台自己的完成标记（"
      + (pcf.label || "完成位") + "）实测不可信（" + (pcf.observed || "见实测记录")
      + "）—— 这里的判定是本地按「累计已看 ÷ 视频时长」跟 "
      + (threshold > 0 ? threshold + "%" : "阈值") + " 阈值算的。");
  }
  if (lag) {
    lines.push("");
    lines.push("  " + C.yellow + "注意：" + C.reset + "这个回读值是「"
      + (v.readbackValueLabel || "本次会话的播放位置") + "」，服务器约每 "
      + lag + " 秒回写一次，**读回天然滞后一个窗口** —— 想确认「学完了」得等。");
  }
  return lines;
}

/**
 * 进度回读命令。
 * @param {object} f 参数解析结果
 * @param {string[]} args 原始参数
 * @returns {Promise<number>} 退出码
 */
export async function cmdProgress(f, args) {
  const positional = args.filter((a) => !a.startsWith("--"));
  const id = positional[0] || (f.flags.recipe ? String(f.flags.recipe) : "");
  if (!id) {
    console.log(C.red + "用法：classcope progress <platform> [--var k=v] [--port 9333]" + C.reset);
    console.log(C.dim + "可用配方：" + loadRecipes().map((r) => r.id).join(", ") + C.reset);
    return 2;
  }
  const recipe = getRecipe(id);
  if (!recipe) {
    console.log(C.red + "没有这个配方：" + id + C.reset);
    console.log(C.dim + "可用配方：" + loadRecipes().map((r) => r.id).join(", ") + C.reset);
    return 2;
  }

  const vars = parseVars(f.flags.var);
  const plan = planReadback(recipe, vars);
  if (!plan.ok) {
    console.log("");
    console.log("  " + C.yellow + "还不能读：" + C.reset + plan.reason);
    console.log("  " + C.dim + "变量没填满就别发请求（打出去必然 404，那不等于端点不存在）" + C.reset);
    console.log("");
    return 2;
  }

  // 会话：默认借浏览器的登录态（页面自己发请求，最可靠）
  let sessionNote = "";
  let res = null;
  const cookieFile = f.flags["cookie-file"] ? String(f.flags["cookie-file"]) : "";
  const port = Number(f.flags.port || 9333);
  if (cookieFile) {
    let cookies = "";
    try {
      cookies = fs.readFileSync(cookieFile, "utf8").trim();
    } catch (e) {
      console.log(C.red + "读不了 cookie 文件：" + cookieFile + C.reset);
      return 2;
    }
    sessionNote = "cookie 来自文件 " + cookieFile;
    res = await readProgress(recipe, { vars: vars, cookies: cookies, userAgent: UA_BROWSER });
  } else {
    sessionNote = "会话来自浏览器（端口 " + port + "，由页面自己发请求）";
    res = await readProgressInBrowser(recipe, { vars: vars, port: port });
  }
  if (f.flags.json) {
    console.log(JSON.stringify({
      platform: recipe.id, status: res.status, url: res.url, parser: res.parser,
      count: (res.items || []).length, items: res.items, note: res.note,
      loginPage: !!res.loginPage, pageUrl: res.pageUrl || "",
      lagSeconds: recipe.video ? recipe.video.readbackLagSeconds || 0 : 0,
    }, null, 2));
    return res.ok && (res.items || []).length ? 0 : 1;
  }

  console.log("");
  console.log(C.bold + "classcope progress " + recipe.id + C.reset + C.dim + "  学习进度回读（只读，不写平台）" + C.reset);
  console.log("");
  console.log("  " + pad("端点", 12) + C.dim + (res.url || plan.url) + C.reset);
  console.log("  " + pad("会话", 12) + C.dim + sessionNote + C.reset);
  if (res.pageUrl) console.log("  " + pad("借用页面", 12) + C.dim + String(res.pageUrl).slice(0, 90) + C.reset);
  if (res.status && res.status !== 200) {
    console.log("  " + pad("状态", 12) + C.yellow + "HTTP " + res.status + C.reset);
  }
  if (res.note) console.log("  " + pad("提示", 12) + C.yellow + res.note + C.reset);
  if (!res.ok) {
    console.log("");
    console.log("  " + C.red + "读回失败：" + C.reset + res.reason);
    console.log("");
    return 1;
  }
  if (res.loginPage) {
    console.log("");
    console.log("  " + C.red + "会话已失效：" + C.reset + "平台返回的是登录页。");
    console.log("  " + C.dim + "请在浏览器里重新登录后重试 —— 登录这一步交还你，工具不代劳。" + C.reset);
    console.log("");
    return 1;
  }
  if (!(res.items || []).length) {
    console.log("");
    console.log("  " + C.yellow + "没读到任何附件（可能是变量填错、或该章节没有可回读的附件）" + C.reset);
    console.log("");
    return 1;
  }
  for (const line of renderProgress(res, recipe)) console.log(line);
  console.log("");
  return 0;
}
