/**
 * CLI 的待复验清单命令。
 *
 * 命令：classcope reverify [--platform <id>] [--json]
 *
 * 为什么单独一条命令：清单是**仓库的诚实度仪表**。
 * 任何时候想知道「这个项目还有哪些结论没被实测过、为什么、怎么补」，
 * 跑一条命令就能拿到 —— 而不是翻配方 JSON。
 *
 * @module lib/cli-reverify
 */
import { loadRecipes } from "./recipes.mjs";
import { collectReverify, summarizeReverify, findIncomplete, REVERIFY_STATUS } from "./reverify.mjs";

const C = {
  reset: "\u001b[0m", dim: "\u001b[2m", bold: "\u001b[1m",
  red: "\u001b[31m", green: "\u001b[32m", yellow: "\u001b[33m", cyan: "\u001b[36m"
};

function pad(s, n) {
  const len = [...String(s)].reduce((a, ch) => a + (ch.charCodeAt(0) > 255 ? 2 : 1), 0);
  return String(s) + " ".repeat(Math.max(0, n - len));
}

/** 状态 → 显示与颜色。 */
export function statusLabel(status) {
  if (status === REVERIFY_STATUS.READY) return { text: "可复验", color: C.cyan };
  if (status === REVERIFY_STATUS.BLOCKED) return { text: "缺条件", color: C.yellow };
  if (status === REVERIFY_STATUS.NOT_APPLICABLE) return { text: "不适用", color: C.dim };
  return { text: "未写条件", color: C.red };
}

/**
 * 渲染待复验清单。
 * @param {Array<object>} entries 条目
 * @returns {string[]} 若干行
 */
export function renderReverify(entries) {
  const lines = [];
  lines.push("");
  lines.push("  " + pad("平台", 12) + pad("槽位", 26) + pad("状态", 10) + "缺什么条件");
  lines.push("  " + C.dim + "-".repeat(96) + C.reset);
  for (const e of entries) {
    const st = statusLabel(e.status);
    lines.push("  " + pad(e.platform, 12) + pad(e.path, 26)
      + st.color + pad(st.text, 10) + C.reset + C.dim + (e.condition || "（没写条件）") + C.reset);
  }
  return lines;
}

/**
 * 待复验清单命令。
 * @param {object} f 参数解析结果
 * @returns {number} 退出码
 */
export function cmdReverify(f) {
  const only = f.flags.platform ? String(f.flags.platform) : "";
  const recipes = loadRecipes().filter((r) => !only || r.id === only);
  const entries = collectReverify(recipes);
  const sum = summarizeReverify(entries);
  const bad = findIncomplete(entries);

  if (f.flags.json) {
    console.log(JSON.stringify({
      platform: only || null,
      summary: sum,
      incomplete: bad.map((e) => e.path),
      entries: entries,
    }, null, 2));
    return bad.length ? 1 : 0;
  }

  console.log("");
  console.log(C.bold + "classcope reverify" + C.reset + C.dim + "  待复验清单（verified=false 的槽位）" + C.reset);
  console.log("");
  if (!entries.length) {
    console.log("  " + C.green + "没有待复验的槽位。" + C.reset);
    console.log("");
    return 0;
  }
  for (const line of renderReverify(entries)) console.log(line);
  console.log("");
  for (const e of entries) {
    console.log("  " + C.bold + e.platform + " / " + e.path + C.reset);
    if (e.condition) console.log("    " + C.yellow + "缺什么条件：" + C.reset + e.condition);
    for (const s of e.steps) console.log("    " + C.cyan + "·" + C.reset + " " + s);
    if (e.evidence) console.log("    " + C.dim + "复验成功的证据：" + e.evidence + C.reset);
    if (e.onVerified) console.log("    " + C.dim + "复验后改：" + e.onVerified + C.reset);
    console.log("");
  }
  console.log("  " + C.dim + "合计 " + sum.total + " 条：缺条件 " + sum.blocked
    + " / 可复验 " + sum.ready + " / 不适用 " + sum.notApplicable + C.reset);
  if (bad.length) {
    console.log("  " + C.red + bad.length + " 条没写清复验条件 —— 清单不完整" + C.reset);
  } else {
    console.log("  " + C.green + "每条都写清了缺什么条件、怎么复验、复验后改哪里" + C.reset);
  }
  console.log("  " + C.dim + "纪律：清单里的槽位一律不许拿去做请求（铁律 R1）。" + C.reset);
  console.log("");
  return bad.length ? 1 : 0;
}