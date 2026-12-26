
/**
 * CLI 的五段式考试命令：classcope exam <platform>
 *
 * 把「登录 → 抽题 → 作答写入 → 落库提交 → 回读校验」这条链路
 * 变成一条**可执行、可校验、有否决权**的命令。
 *
 * 三条设计取舍：
 *
 *   1. **否决权写在命令里，不写在文档里**。
 *      回读不一致 → 整体判失败 → 归档被阻断（铁律 R3）。
 *      这条不是「建议」，是代码路径。
 *   2. **差异全在配方里**。命令不认识超星，也不认识智慧树；
 *      端点、DOM 选择器、题型映射、人机验证门禁都读配方。
 *   3. **能离线演练**。--driver fixture 用一份本地 JSON 跑完整条链路，
 *      让「回读不一致就判失败」变成可回归的断言，而不是一句口号。
 *
 * 退出码：
 *   0  闭环成功（或 dry-run 抽题成功）
 *   1  失败（端点未实测 / 写入不一致 / 回读不一致 / 提交失败）
 *   2  用法错误
 *   3  被人机验证拦住 —— 请你在浏览器里手工通过后再加 --human-ok
 *   4  需要人工复核（拿不到裁决信号，不下结论）
 *
 * @module lib/cli-exam
 */
import fs from "node:fs";
import { parseVars } from "./args.mjs";
import { getRecipe, loadRecipes } from "./recipes.mjs";
import { runExam, normQuestion, normAnswer } from "./exam.mjs";
import { createFixtureDriver, createCdpDriver, checkDriver } from "./driver.mjs";

const C = {
  reset: "\u001b[0m", dim: "\u001b[2m", bold: "\u001b[1m",
  red: "\u001b[31m", green: "\u001b[32m", yellow: "\u001b[33m", cyan: "\u001b[36m"
};

/** 退出码表。 */
export const EXAM_EXIT = { ok: 0, fail: 1, usage: 2, needsHuman: 3, needsReview: 4 };

function pad(s, n) {
  const len = [...String(s)].reduce((a, ch) => a + (ch.charCodeAt(0) > 255 ? 2 : 1), 0);
  return String(s) + " ".repeat(Math.max(0, n - len));
}

/**
 * 填掉模板占位符：{{courseId}} -> 实际值。
 * @param {string} tpl 模板
 * @param {object} vars 变量表
 * @returns {string} 填好的串
 */
export function fillTemplate(tpl, vars) {
  return String(tpl === null || tpl === undefined ? "" : tpl)
    .replace(/\{\{([A-Za-z0-9_]+)\}\}/g, (m, k) => {
      const v = vars ? vars[k] : undefined;
      return v === undefined || v === null ? m : String(v);
    });
}

/**
 * 找出还没填的占位符 —— 带着 {{cpi}} 去访问平台只会得到一个诡异的错误，
 * 不如在动手之前就说清楚缺什么。
 * @param {string} tpl 模板
 * @param {object} vars 变量表
 * @returns {string[]} 未填的变量名
 */
export function unfilledVars(tpl, vars) {
  const out = [];
  const re = /\{\{([A-Za-z0-9_]+)\}\}/g;
  const s = String(tpl === null || tpl === undefined ? "" : tpl);
  let m;
  while ((m = re.exec(s)) !== null) {
    const k = m[1];
    if (out.indexOf(k) < 0 && (!vars || vars[k] === undefined)) out.push(k);
  }
  return out;
}

// parseVars 住在 lib/args.mjs（多个命令共用一份），这里保留同名导出，测试与外部引用都不受影响。
//
// 踩过的坑：**只写 `export { parseVars } from "./args.mjs"` 不会在本模块产生局部绑定**
// —— 那是「再导出」，不是「导入」。cmdExam 一用 parseVars 就抛
// ReferenceError: parseVars is not defined，而单测因为直接 import 了 args.mjs
// 全都绿着，597 项断言一个都没抓到（从命令入口跑的测试才抓到）。
// 所以这里必须**先 import 再 re-export**。
export { parseVars };

/**
 * 归一答案表的一行。
 * @param {object} r 原始行
 * @returns {object|null} {id, answer}
 */
export function normPlanRow(r) {
  if (!r || typeof r !== "object") return null;
  const id = r.id !== undefined ? r.id : (r.qid !== undefined ? r.qid : r.questionId);
  if (id === undefined || id === null || String(id) === "") return null;
  let a = r.answer;
  if (a === undefined) a = r.correctAnswer !== undefined ? r.correctAnswer : r.value;
  if (a === undefined || a === null || String(a) === "") return null;
  return { id: String(id), answer: a };
}

/**
 * 读答案表。
 *
 * 支持三种写法，理由是真实答案表长什么样：
 *   1. JSON 数组：[{"id":"100000001","answer":"A"}]
 *   2. JSON 对象：{"answers":{"100000001":"A"}} 或 {"answers":[...]}
 *   3. 纯文本：一行一题「题号 答案」（可以把 markdown 表格直接粘过来）
 *
 * @param {string} file 文件路径
 * @returns {object[]} 答案表行
 */
export function loadPlan(file) {
  const raw = fs.readFileSync(file, "utf8");
  if (/\.json$/i.test(file)) {
    const j = JSON.parse(raw);
    let rows = [];
    if (Array.isArray(j)) rows = j;
    else if (Array.isArray(j.answers)) rows = j.answers;
    else if (Array.isArray(j.plan)) rows = j.plan;
    else if (j.answers && typeof j.answers === "object") {
      rows = Object.keys(j.answers).map((k) => ({ id: k, answer: j.answers[k] }));
    }
    return rows.map(normPlanRow).filter(Boolean);
  }
  const out = [];
  const re = /(\d{3,})\s*[=:：\s]\s*([A-Da-d]{1,4}|正确|错误|对|错|√|×|true|false)/g;
  let m;
  while ((m = re.exec(raw)) !== null) out.push({ id: m[1], answer: m[2] });
  return out;
}

/**
 * 造一份填好变量的配方副本，并报出还差哪些变量。
 * @param {object} recipe 原配方
 * @param {object} vars 变量表
 * @returns {{recipe:object, unfilled:Array}} 填好的配方 + 缺口
 */
export function resolveRecipe(recipe, vars) {
  const resolved = JSON.parse(JSON.stringify(recipe || {}));
  const unfilled = [];
  const eps = resolved.endpoints || {};
  for (const k of Object.keys(eps)) {
    const e = eps[k];
    if (!e || typeof e.path !== "string") continue;
    const miss = unfilledVars(e.path, vars);
    if (miss.length) { unfilled.push({ slot: k, vars: miss }); continue; }
    e.path = fillTemplate(e.path, vars);
  }
  return { recipe: resolved, unfilled: unfilled };
}

/**
 * 打印一次五段式执行报告。
 * @param {object} report 管线报告
 * @param {object} meta 附加信息（驱动、来源）
 * @returns {number} 退出码
 */
export function printReport(report, meta) {
  const m = meta || {};
  console.log("");
  console.log(C.bold + "classcope exam " + report.recipe + C.reset + C.dim + "  五段式考试闭环" + C.reset);
  console.log("");
  console.log("  " + pad("平台", 8) + (m.platform || report.recipe));
  console.log("  " + pad("驱动", 8) + (m.driver || "-") + (m.driverNote ? C.dim + "　" + m.driverNote + C.reset : ""));
  console.log("  " + pad("答案表", 8) + (m.plan || "-") + (m.planCount !== undefined ? C.dim + "（" + m.planCount + " 题）" + C.reset : ""));
  console.log("");
  console.log("  " + pad("阶段", 8) + pad("名称", 14) + pad("结果", 8) + "裁决信号");
  console.log("  " + C.dim + "-".repeat(92) + C.reset);
  for (const s of report.stages) {
    const mark = s.ok ? C.green + "通过" + C.reset : C.red + "未通过" + C.reset;
    console.log("  " + pad(s.id, 8) + pad(s.name, 14) + mark + C.dim + "　" + s.detail + C.reset);
  }
  console.log("");
  if (report.mismatches && report.mismatches.length) {
    console.log("  " + C.red + "不一致 " + report.mismatches.length + " 处：" + C.reset);
    for (const x of report.mismatches.slice(0, 20)) {
      console.log("    " + C.red + "✗" + C.reset + " " + pad(x.stage, 4) + pad(String(x.id), 12)
        + "要 " + pad(String(x.want), 4) + "实得 " + (x.got === undefined ? C.yellow + "读不到" + C.reset : String(x.got))
        + C.dim + "　" + String(x.stem || "") + C.reset);
    }
    if (report.mismatches.length > 20) console.log(C.dim + "    …… 另有 " + (report.mismatches.length - 20) + " 处" + C.reset);
    console.log("");
  }
  for (const n of report.notes || []) console.log("  " + C.dim + "· " + n + C.reset);
  if (report.notes && report.notes.length) console.log("");

  const v = report.verdict;
  let code = EXAM_EXIT.fail;
  let text;
  if (v === "ok") { code = EXAM_EXIT.ok; text = C.green + "闭环成功：写入与回读逐题一致" + C.reset; }
  else if (v === "dryRun") { code = EXAM_EXIT.ok; text = C.cyan + "dry-run：只抽题，没有写入也没有提交" + C.reset; }
  else if (v === "needsHuman") { code = EXAM_EXIT.needsHuman; text = C.yellow + "被人机验证拦住：工具不绕过，请你在浏览器里手工通过" + C.reset; }
  else if (v === "needsReview") { code = EXAM_EXIT.needsReview; text = C.yellow + "需要人工复核：拿不到裁决信号，不下结论" + C.reset; }
  else { text = C.red + "失败：链条上有一段没过（回读握否决权，归档已被阻断）" + C.reset; }
  console.log("  " + C.bold + "结论" + C.reset + "  " + text);
  if (report.archive) {
    console.log("  " + C.bold + "归档" + C.reset + "  " + (report.archive.ok
      ? C.green + "允许归档" + C.reset
      : C.red + "已阻断" + C.reset) + C.dim + "　" + (report.archive.reason || "") + C.reset);
  }
  console.log("");
  return code;
}

/**
 * 五段式考试命令。
 * @param {object} f 参数解析结果
 * @param {string[]} args 原始参数
 * @returns {Promise<number>} 退出码
 */
export async function cmdExam(f, args) {
  const id = args.filter((a) => !a.startsWith("--"))[0];
  if (!id) {
    console.log(C.yellow + "用法：classcope exam <platform> [--driver cdp|fixture] [--plan <答案表>] [--fixture <演练数据>] [--var k=v] [--dry-run] [--human-ok]" + C.reset);
    console.log(C.dim + "  可用平台：" + loadRecipes().map((r) => r.id).join(", ") + C.reset);
    return EXAM_EXIT.usage;
  }
  const recipe = getRecipe(id);
  if (!recipe) {
    console.log(C.red + "没有这个配方：" + id + C.reset);
    console.log(C.dim + "  可用配方：" + loadRecipes().map((r) => r.id).join(", ") + C.reset);
    return EXAM_EXIT.fail;
  }

  const kind = String(f.flags.driver || "cdp");
  if (!["cdp", "fixture"].includes(kind)) {
    console.log(C.red + "未知驱动：" + kind + "（可用：cdp / fixture）" + C.reset);
    return EXAM_EXIT.usage;
  }
  const vars = parseVars(f.flags.var);
  const { recipe: resolved, unfilled } = resolveRecipe(recipe, vars);

  let driver = null;
  let plan = [];
  let meta = { platform: recipe.name, driver: "", driverNote: "", plan: "", planCount: 0 };

  if (kind === "fixture") {
    const ff = f.flags.fixture ? String(f.flags.fixture) : "";
    if (!ff) {
      console.log(C.red + "--driver fixture 需要 --fixture <演练数据.json>" + C.reset);
      return EXAM_EXIT.usage;
    }
    let fixture;
    try {
      fixture = JSON.parse(fs.readFileSync(ff, "utf8"));
    } catch (e) {
      console.log(C.red + "读不了演练数据：" + ff + C.reset);
      console.log(C.dim + "  " + (e && e.message ? e.message : String(e)) + C.reset);
      return EXAM_EXIT.fail;
    }
    plan = (Array.isArray(fixture.answers) ? fixture.answers
      : (fixture.answers && typeof fixture.answers === "object"
        ? Object.keys(fixture.answers).map((k) => ({ id: k, answer: fixture.answers[k] }))
        : []))
      .map(normPlanRow).filter(Boolean);
    if (f.flags.plan) {
      plan = loadPlan(String(f.flags.plan));
      meta.plan = String(f.flags.plan);
    } else {
      meta.plan = ff;
    }
    // 归一后的答案键 = 「答完这一题，平台侧应该是什么」
    const expected = {};
    const byId = {};
    for (const p of plan) byId[String(p.id)] = p;
    for (const q of (fixture.questions || [])) {
      const nq = normQuestion(q, resolved);
      const a = normAnswer(byId[String(q.id)], nq);
      if (a.key) expected[String(q.id)] = a.key;
    }
    driver = createFixtureDriver(fixture, { expected: expected });
    meta.driver = "fixture";
    meta.driverNote = "离线演练，不碰网络（人机验证门禁不适用：压根没接触平台）";
  } else {
    const need = ["fetchBank", "readAnswer"].filter((s) => resolved.endpoints && resolved.endpoints[s]);
    const gaps = unfilled.filter((u) => need.indexOf(u.slot) >= 0);
    if (gaps.length) {
      console.log(C.red + "端点模板还差变量：" + C.reset);
      for (const g of gaps) console.log("  " + pad(g.slot, 14) + g.vars.map((v) => "--var " + v + "=<值>").join("  "));
      console.log(C.dim + "  这些值来自考试列表页 / 章节页的 hidden input，别猜。" + C.reset);
      return EXAM_EXIT.usage;
    }
    const port = Number(f.flags.port || 9333);
    const match = f.flags.match ? String(f.flags.match) : (recipe.family || "");
    try {
      driver = await createCdpDriver({ port: port, recipe: resolved, match: match });
    } catch (e) {
      console.log(C.red + "接不上浏览器：" + (e && e.message ? e.message : String(e)) + C.reset);
      console.log(C.dim + "  先用带 --remote-debugging-port=" + port + " 的浏览器打开考试页面" + C.reset);
      return EXAM_EXIT.fail;
    }
    meta.driver = "cdp";
    meta.driverNote = "端口 " + port + (match ? "，匹配 " + match : "");
    if (f.flags.plan) {
      try {
        plan = loadPlan(String(f.flags.plan));
      } catch (e) {
        console.log(C.red + "读不了答案表：" + String(f.flags.plan) + C.reset);
        console.log(C.dim + "  " + (e && e.message ? e.message : String(e)) + C.reset);
        return EXAM_EXIT.fail;
      }
      meta.plan = String(f.flags.plan);
    }
  }

  const ck = checkDriver(driver);
  if (!ck.ok) {
    console.log(C.red + "驱动不满足契约，缺：" + ck.missing.join(", ") + C.reset);
    return EXAM_EXIT.fail;
  }

  const report = await runExam({
    recipe: resolved,
    driver: driver,
    plan: plan,
    dryRun: Boolean(f.flags["dry-run"]),
    // 人机验证门禁只对**真平台**有意义：离线演练压根没接触平台
    humanCleared: kind === "fixture" ? true : Boolean(f.flags["human-ok"])
  });

  if (f.flags.json) {
    console.log(JSON.stringify(report, null, 2));
    return report.verdict === "ok" || report.verdict === "dryRun" ? EXAM_EXIT.ok
      : (report.verdict === "needsHuman" ? EXAM_EXIT.needsHuman
        : (report.verdict === "needsReview" ? EXAM_EXIT.needsReview : EXAM_EXIT.fail));
  }
  meta.planCount = plan.length;
  return printReport(report, meta);
}
