/**
 * 五段式考试管线（执行层）——把「登录 → 抽题 → 作答写入 → 落库提交 → 回读校验」
 * 从文档里的口号变成一条可执行、可校验、有否决权的流水线。
 *
 * 它复用 lib/phases.mjs 的阶段契约（不另立一套），并把四条铁律写进代码：
 *
 *   R1 **只用实测过的端点**：配方里 verified !== true 的槽位一律拒绝调用。
 *   R2 **写完必须回读**：每题写完立刻读一次页面态，全卷再整体回读一次。
 *   R3 **回读握否决权**：回读不一致 → 整体判失败，s9 归档被阻断。
 *   R4 **人机验证不绕过**：配方声明了 humanGate 而尚未放行，就停在门口交还用户。
 *
 * @module lib/exam
 */
import { evaluatePhases, PHASES } from "./phases.mjs";
import { checkDriver } from "./driver.mjs";
import { normKind, normTruth } from "./bank.mjs";

/**
 * 管线用到的阶段（s1/s3/s4/s5/s6/s7/s9）。
 * s2 侦测与 s8 视频支线不在这条链上：前者属于 CLI 的前置，后者是可选支线。
 */
export const EXAM_PHASES = ["s1", "s3", "s4", "s5", "s6", "s7", "s9"];

/**
 * 检查配方里被用到的槽位是否都已实测。
 * @param {object} recipe 配方
 * @param {string[]} slots 槽位名
 * @returns {{ok:boolean, bad:string[]}} 校验结果
 */
export function checkSlots(recipe, slots) {
  const eps = (recipe && recipe.endpoints) || {};
  const bad = [];
  for (const s of slots) {
    const e = eps[s];
    if (!e) { bad.push(s + "（配方里没有这个槽位）"); continue; }
    if (e.verified !== true) bad.push(s + "（verified≠true，未实测，不许用）");
    if (!e.path || String(e.path).indexOf("TODO") >= 0) bad.push(s + "（path 还是 TODO）");
  }
  return { ok: bad.length === 0, bad: bad };
}

/**
 * 把平台的原始题目归一成内部题面结构。
 * @param {object} raw 原始题
 * @param {object} recipe 配方（提供 fieldMap）
 * @returns {object} 归一后的题
 */
export function normQuestion(raw, recipe) {
  const fm = (recipe && recipe.fieldMap) || {};
  const pick = (obj, names) => {
    for (const n of names || []) {
      if (obj && obj[n] !== undefined && obj[n] !== null && String(obj[n]) !== "") return obj[n];
    }
    return "";
  };
  const stem = String(pick(raw, fm.stem) || raw.stem || "");
  const kindRaw = pick(raw, fm.kind) || raw.kind || "single";
  // 选项也要走 fieldMap：平台的选项字段名五花八门（opts / options / choiceList …），
  // 而且可能是**字符串数组**（此时按顺序记 A B C D）
  const optRaw = pick(raw, fm.options) || raw.options || [];
  const options = (Array.isArray(optRaw) ? optRaw : []).map((o, i) => {
    if (o === null || o === undefined) return { key: "", text: "" };
    if (typeof o === "string" || typeof o === "number") {
      return { key: String.fromCharCode(65 + i), text: String(o) };
    }
    const k = o.key !== undefined ? o.key : (o.id !== undefined ? o.id : (o.optionId !== undefined ? o.optionId : ""));
    const t = o.text !== undefined ? o.text
      : (o.content !== undefined ? o.content : (o.label !== undefined ? o.label : (o.name !== undefined ? o.name : "")));
    return {
      key: String(k === null || k === undefined ? "" : k),
      text: String(t === null || t === undefined ? "" : t)
    };
  });
  return {
    id: String(raw.id || raw.qid || ""),
    stem: stem,
    kind: normKind(kindRaw),
    options: options,
    raw: raw
  };
}

/**
 * 归一答案：单选/多选取字母，判断题取真值。
 * @param {object} planEntry 答案表条目
 * @param {object} q 归一后的题
 * @returns {{key:string|null, text:string}} 归一答案
 */
export function normAnswer(planEntry, q) {
  if (!planEntry) return { key: null, text: "" };
  const a = planEntry.answer !== undefined ? planEntry.answer : planEntry;
  if (Array.isArray(a)) {
    const keys = a.map((x) => String(x));
    return { key: keys.join(","), text: keys.join(",") };
  }
  if (q.kind === "judge") {
    const t = normTruth(a);
    if (t === null) return { key: null, text: String(a) };
    const opt = q.options.find((o) => {
      const tt = normTruth(o.text);
      return tt !== null && tt === t;
    });
    return { key: opt ? opt.key : String(t), text: opt ? opt.text : String(a) };
  }
  const s = String(a);
  const opt = q.options.find((o) => String(o.key) === s || String(o.text) === s);
  return { key: opt ? opt.key : s, text: opt ? opt.text : s };
}

/**
 * 跑完整条五段式链路。
 *
 * @param {object} opts 选项
 * @param {object} opts.recipe 配方
 * @param {object} opts.driver 驱动
 * @param {Array}  [opts.plan] 答案表（按题目 id 或顺序给出答案）
 * @param {boolean} [opts.dryRun] 只走到抽题与校验，不写不交
 * @param {Function} [opts.log] 日志回调
 * @returns {Promise<object>} 管线报告
 */
export async function runExam(opts) {
  const o = opts || {};
  const recipe = o.recipe || {};
  const driver = o.driver;
  const plan = Array.isArray(o.plan) ? o.plan : [];
  const dry = Boolean(o.dryRun);
  const log = typeof o.log === "function" ? o.log : function () { };
  const report = {
    recipe: recipe.id || "",
    startedAt: new Date().toISOString(),
    stages: [],
    questions: [],
    mismatches: [],
    verdict: "fail",
    needsReview: false,
    // 归档默认是**被阻断**的：只有整条链走完且回读通过才会被放开。
    // 这样任何中途失败，报告里都能明确回答「能不能归档」。
    archive: { ok: false, reason: "链条未走完，归档被阻断", bundle: null },
    notes: []
  };

  // 同一阶段只出一行：后续的裁决追加到已有行，而不是再开一行
  const stage = (id, ok, detail) => {
    const exist = report.stages.find((s) => s.id === id);
    if (exist) {
      exist.ok = exist.ok && ok;
      exist.detail = exist.detail ? exist.detail + "；" + (detail || "") : (detail || "");
    } else {
      report.stages.push({ id: id, name: (PHASES.find((p) => p.id === id) || {}).name || id, ok: ok, detail: detail || "" });
    }
    log(id + " " + (ok ? "OK" : "FAIL") + " " + (detail || ""));
    return ok;
  };

  // —— 驱动契约 ——
  const ck = checkDriver(driver);
  if (!ck.ok) {
    stage("s1", false, "驱动缺动作：" + ck.missing.join(", "));
    report.notes.push("driver contract: " + ck.missing.join(", "));
    return report;
  }

  // —— R4：人机验证门禁（先于一切）——
  if (recipe.humanGate && !o.humanCleared) {
    stage("s1", false, "人机验证门禁：" + recipe.humanGate);
    report.needsHuman = true;
    report.verdict = "needsHuman";
    report.notes.push("人机验证必须由用户手工完成；工具不绕过（铁律 R4）");
    return report;
  }

  // —— s1 会话 ——
  const probeUrl = (recipe.endpoints && recipe.endpoints.readExamResult && recipe.endpoints.readExamResult.path) || "";
  const pr = await driver.probe(probeUrl);
  if (!pr || !pr.ok) {
    stage("s1", false, "会话探活失败：" + JSON.stringify(pr || {}).slice(0, 160));
    report.notes.push("人机验证/登录态问题交还用户，不绕过");
    return report;
  }
  stage("s1", true, "会话可用（status " + (pr.status !== undefined ? pr.status : "?") + "）");

  // —— R1：只用实测过的端点 ——
  // 顺序在 s1 之后：先确认会话可用，再谈端点（阶段契约是 s1 -> s3）
  const required = dry ? ["fetchBank"] : ["fetchBank", "readAnswer"];
  const missing = required.filter((s) => !(recipe.endpoints && recipe.endpoints[s]));
  if (missing.length) {
    stage("s3", false, "配方缺少必需槽位：" + missing.join(", "));
    return report;
  }
  const slots = required.concat(["saveAnswer", "submitAnswer"])
    .filter((s) => recipe.endpoints && recipe.endpoints[s]);
  const sc = checkSlots(recipe, slots);
  if (!sc.ok) {
    stage("s3", false, sc.bad.join("；"));
    report.notes.push("未实测端点一律不许调用（铁律 R1）");
    return report;
  }
  stage("s3", true, "槽位均已实测：" + slots.join(", "));

  // —— s4 抽题 ——
  const fb = await driver.fetchBank(recipe.endpoints.fetchBank);
  const raw = (fb && fb.questions) || [];
  if (!raw.length) {
    stage("s4", false, "没抽到题目" + (fb && fb.error ? "：" + fb.error : ""));
    return report;
  }
  report.questions = raw.map((r) => normQuestion(r, recipe));
  stage("s4", true, "抽到 " + report.questions.length + " 题");

  if (dry) {
    stage("s5", true, "dry-run：只抽题，不作答");
    report.verdict = "dryRun";
    return report;
  }

  // —— 答案表对齐 ——
  const byId = {};
  for (const p of plan) byId[String(p.id)] = p;
  const targets = [];
  let missingAnswer = 0;
  for (let i = 0; i < report.questions.length; i++) {
    const q = report.questions[i];
    const entry = byId[q.id] || plan[i];
    const a = normAnswer(entry, q);
    targets.push({ q: q, answer: a });
    if (!a.key) { missingAnswer++; report.needsReview = true; }
  }

  // —— 没有答案就不交卷：宁可停在半路，也不提交一张残卷 ——
  if (missingAnswer) {
    stage("s5", false, missingAnswer + " 题没有对应答案，停在交卷之前（不提交）");
    report.verdict = "needsReview";
    report.notes.push("答案表与抽到的题目未对齐；补齐答案表后重跑，不必整链重来");
    return report;
  }

  // —— s5 作答写入（写完立刻回读） ——
  let writeBad = 0;
  let written = 0;
  for (const t of targets) {
    if (!t.answer.key) continue;
    written++;
    const w = await driver.writeAnswer(t.q, t.answer.key);
    const pageState = w && w.pageState !== undefined ? String(w.pageState) : null;
    const expect = t.answer.key;
    const same = pageState === null ? true : String(pageState) === String(expect);
    if (!w || !w.written || !same) {
      writeBad++;
      report.mismatches.push({ id: t.q.id, stem: t.q.stem.slice(0, 40), want: expect, got: pageState, stage: "s5" });
    }
    await driver.save();
  }
  if (!stage("s5", writeBad === 0, writeBad ? writeBad + " 题页面态与答案表不一致" : written + " 题逐题写入并回读一致")) {
    report.notes.push("s5 页面态不一致：按「回读握否决权」，不再往下走");
    return report;
  }

  // —— s6 落库提交 ——
  const sub = await driver.submit();
  const subBody = sub && sub.body
    ? (typeof sub.body === "string" ? sub.body : JSON.stringify(sub.body))
    : "";
  const subOk = !!(sub && sub.status !== undefined && sub.status < 400) && !/"status":"?fails?"/.test(subBody);
  if (!stage("s6", subOk, "提交响应 status " + (sub && sub.status !== undefined ? sub.status : "?") + " " + subBody.slice(0, 120))) {
    return report;
  }

  // —— s7 回读校验（唯一裁决） ——
  const rb = await driver.readBack();
  const restored = (rb && rb.restored) || {};
  for (const t of targets) {
    if (!t.answer.key) continue;
    const got = restored[t.q.id];
    if (got === undefined) {
      report.needsReview = true;
      report.mismatches.push({ id: t.q.id, stem: t.q.stem.slice(0, 40), want: t.answer.key, got: undefined, stage: "s7" });
      continue;
    }
    if (String(got) !== String(t.answer.key)) {
      report.mismatches.push({ id: t.q.id, stem: t.q.stem.slice(0, 40), want: t.answer.key, got: got, stage: "s7" });
    }
  }
  const rbBad = report.mismatches.filter((m) => m.stage === "s7").length;
  const readOk = rbBad === 0 && !report.needsReview;
  stage("s7", readOk, rbBad ? rbBad + " 题服务端恢复态与答案表不一致" : "服务端恢复态与答案表逐题一致");

  // —— s9 归档（受阶段契约门禁） ——
  const state = {
    doctor: true, session: true, detected: true, recipe: true,
    bank: true, answered: writeBad === 0, submitted: subOk,
    verified: readOk ? true : (report.needsReview ? "needsReview" : false),
    // 本管线自己就是归档这一步的产物（报告 = 归档包），所以归档状态由回读裁决
    archived: readOk
  };
  const ev = evaluatePhases(state, { mode: "known", platform: recipe.id || "known" });
  const s9 = ev.phases.find((p) => p.id === "s9");
  report.phaseEval = ev;
  report.verdict = readOk ? "ok" : (report.needsReview ? "needsReview" : "fail");
  stage("s9", s9 && s9.status === "done", s9 ? (s9.reason || s9.verdict || "") : "归档门禁未评估");
  report.archive = {
    ok: !!(s9 && s9.status === "done"),
    reason: s9 ? (s9.reason || s9.verdict || "") : "",
    bundle: null
  };
  report.finishedAt = new Date().toISOString();
  return report;
}
