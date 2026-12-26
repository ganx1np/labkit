/**
 * 智慧树 在线学堂适配器。
 *
 * 端点与字段全部来自实战留痕（workspace/zhihuishu/*.json, zh_api*.py），不是猜的。
 * 坑见 NOTES.md。
 *
 * 智慧树的特点：**落库接口就是页面自己调的那个**。
 * 适配器提供 submitAnswer 走同款接口，但实战里更稳的是「点页面 radio → 页面自己发请求」，
 * 因为那样平台的前端一致性校验会一起跑（见 NOTES.md 第 3 条）。
 *
 * 契约见 docs/ADAPTER-CONTRACT.md。
 *
 * @module adapters/zhihuishu/adapter
 */
import fs from "node:fs";

/** 试卷 / 考试 API 基址。 */
export const DEFAULT_BASE = "https://taurusexam-api.zhihuishu.com/taurusExam/gateway/t/v1/";

/** 作答 / 答案 API 基址（与试卷 API 不同域）。 */
export const ANSWER_BASE = "https://studentexam-api.zhihuishu.com/studentExam/gateway/t/v1/answer/";

/** 试卷接口：POST { examId }。 */
export const PAPER_PATH = "student/getStudentFinalExam";

/** 逐题落库接口（页面调用的就是它）。 */
export const SAVE_PATH = "answer/saveStudentAnswer";

/** 是否已作答（回读信号之一）。 */
export const HAS_ANSWER_PATH = "answer/hasAnswer";

/**
 * 取登录态 Cookie 串。
 * @param {object} state storage_state
 * @returns {string} Cookie 头
 */
export function cookieHeader(state) {
  const cookies = (state && state.cookies) || [];
  return cookies.map((c) => c.name + "=" + c.value).join("; ");
}

/**
 * 选项文本归一：兼容字符串与对象两种形态。
 * @param {*} o 原始选项
 * @returns {string} 选项文本
 */
export function optionText(o) {
  if (typeof o === "string") return o.trim();
  if (!o || typeof o !== "object") return "";
  return String(o.text || o.name || o.label || o.content || o.option || o.value || "").trim();
}

/**
 * 平台请求。
 * @param {object} ctx 上下文
 * @param {string} base 基址
 * @param {string} path 相对路径
 * @param {object} [body] 请求体
 * @param {string} [method] HTTP 方法
 * @returns {Promise<any>} 解析后的 JSON
 */
export async function request(ctx, base, path, body, method) {
  const headers = { "content-type": "application/json" };
  const ck = cookieHeader(ctx.state);
  if (ck) headers["cookie"] = ck;
  const res = await fetch(base + path, {
    method: method || (body === undefined ? "GET" : "POST"),
    headers: headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const txt = await res.text();
  if (!res.ok) throw new Error("HTTP " + res.status + " " + txt.slice(0, 200));
  try { return JSON.parse(txt); } catch (e) { return txt; }
}

/**
 * 抽题：从试卷 JSON 里取题面与选项。
 * @param {object} paper 试卷 JSON { meta, questions: [...] }
 * @returns {object[]} 题目数组
 */
export function extractQuestions(paper) {
  const list = (paper && (paper.questions || paper.list || paper.records)) || [];
  const out = [];
  for (const q of list) {
    const opts = (q.opts || q.options || q.optionList || []).map(optionText);
    out.push({
      id: q.n !== undefined ? String(q.n) : (q.id || ""),
      kind: q.type || q.questionType || q.kind || "single",
      stem: String(q.stem || q.title || q.question || "").trim(),
      options: opts,
      answer: q.answer || q.correctAnswer || "",
      score: (q.answer_fields && q.answer_fields.questionScore) || q.questionScore || q.score,
      part: q.part,
      source: (paper && paper.meta && (paper.meta.courseName || paper.meta.name)) || "智慧树试卷",
      evidence: "题面来自试卷接口；答案若不在试卷里，须由引擎或权威检索给出",
      confidence: q.answer || q.correctAnswer ? "high" : "low"
    });
  }
  return out;
}

/**
 * 登录：扫码 + 图形验证码属人机验证，必须交还用户。
 * @param {object} ctx 上下文
 * @returns {Promise<{ok:boolean, needsHuman?:boolean, reason?:string}>}
 */
export async function login(ctx) {
  const cookies = (ctx.state && ctx.state.cookies) || [];
  const hit = cookies.find((c) => /zhihuishu\.com$/i.test(String(c.domain || "").replace(/^\./, "")) && c.value);
  if (!hit) {
    if (ctx.human) {
      await ctx.human("智慧树需要扫码登录并输入图形验证码，请先在浏览器完成一次登录，再导出 storage_state");
    }
    return { ok: false, needsHuman: true, reason: "storage_state 里没有 zhihuishu.com 的登录 Cookie" };
  }
  return { ok: true, sessionPath: ctx.sessionPath, detail: { cookie: hit.name } };
}

/**
 * 抽题：优先读本地导出的试卷 JSON；也支持直接调试卷接口。
 * @param {object} ctx 上下文
 * @returns {Promise<{questions:object[], meta:object}>}
 */
export async function fetchBank(ctx) {
  const cfg = (ctx.config && ctx.config.zhihuishu) || ctx.config || {};
  let paper = null;
  let origin = "local";
  if (cfg.paper && fs.existsSync(cfg.paper)) {
    paper = JSON.parse(fs.readFileSync(cfg.paper, "utf8"));
  } else if (cfg.examId) {
    paper = await request(ctx, DEFAULT_BASE, PAPER_PATH, { examId: cfg.examId });
    origin = "api";
  } else {
    throw new Error("智慧树抽题需要 config.zhihuishu.paper（本地试卷 JSON）或 config.zhihuishu.examId");
  }
  const questions = extractQuestions(paper);
  if (ctx.engine) {
    for (const q of questions) {
      if (q.answer) continue;
      const a = await ctx.engine.answer({ stem: q.stem, options: q.options, kind: q.kind });
      q.answer = a.answer || "";
      q.confidence = a.confidence || "low";
      const ev = (a.evidence || []).map((e) => e.ref || e.type).filter(Boolean).join("; ");
      if (ev) q.evidence = q.evidence + " | " + ev;
    }
  }
  return { questions, meta: { count: questions.length, origin: origin } };
}

/**
 * 逐题落库：与页面调用的是同一个接口。
 * @param {object} ctx 上下文
 * @param {{questionId:string, answer:string, kind?:string}} item 待提交项
 * @returns {Promise<{ok:boolean, serverFeedback:object}>}
 */
export async function submitAnswer(ctx, item) {
  const cfg = (ctx.config && ctx.config.zhihuishu) || ctx.config || {};
  const body = {
    examId: cfg.examId,
    questionId: item.questionId,
    answer: item.answer,
    option: item.answer
  };
  const res = await request(ctx, ANSWER_BASE, SAVE_PATH, body);
  const ok = Boolean(res && (res.status === "200" || res.status === 200 || res.rt));
  return { ok: ok, serverFeedback: res };
}

/**
 * 回读：读服务端已保存的作答状态，与期望逐题比对。
 * @param {object} ctx 上下文
 * @returns {Promise<{ok:boolean, mismatches:object[], detail:object}>}
 */
export async function verify(ctx) {
  const cfg = (ctx.config && ctx.config.zhihuishu) || ctx.config || {};
  const expected = ctx.expected || {};
  const res = await request(ctx, ANSWER_BASE, HAS_ANSWER_PATH, { examId: cfg.examId });
  const mismatches = [];
  const got = (res && (res.data || res.rt || res.result)) || null;
  for (const key of Object.keys(expected)) {
    const want = String(expected[key]);
    const have = got && got[key] !== undefined ? String(got[key]) : null;
    if (have !== want) mismatches.push({ questionId: key, expected: want, actual: have });
  }
  return {
    ok: mismatches.length === 0 && got !== null,
    mismatches: mismatches,
    detail: {
      note: "金标准是刷新页面读服务端恢复的选中态——接口回读只是它的快路径",
      readBack: got
    }
  };
}

/**
 * 考试：智慧树成绩需老师批改后发放，不即时出分。
 * @param {object} ctx 上下文
 * @returns {Promise<{pending:boolean, score:number|null, detail:string}>}
 */
export async function readExam(ctx) {
  return { pending: true, score: null, detail: "成绩需老师批改后发放，平台不即时出分" };
}
