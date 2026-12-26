/**
 * iTEST 智能测评云适配器。
 *
 * 端点与字段全部来自实战留痕（workspace/itest/*.py、paper_model.json），不是照着文档猜的。
 * 坑见 NOTES.md。
 *
 * 两条重要边界（写在这里，避免误用）：
 *   1. iTEST **没有题库接口**。题面只能从试卷页面的接口响应 / DOM 抽取，
 *      因此本适配器不内置任何题目内容——题面由调用方通过
 *      `config.itest.paperModel`（本地导出的试卷模型 JSON）提供；
 *   2. iTEST **不提供答案字段**。答案来自原文证据与听力转写，
 *      工程上交给 `ctx.engine`（lookup / byok / hybrid）产出，并标注依据。
 *
 * 契约见 docs/ADAPTER-CONTRACT.md。
 *
 * @module adapters/itest/adapter
 */
import fs from "node:fs";

/** 平台基址（登录与考试入口）。 */
export const DEFAULT_BASE = "https://itestcloud.unipus.cn";

/** 音频 / 题目资源域（与主站不同域，下载要带 Cookie）。 */
export const MEDIA_BASE = "https://itestres.unipus.cn";

/** 进入考试入口：POST 表单 examId + examCode，返回试卷 URL。 */
export const ENTRY_PATH = "/utest/itest/s/clsanswer/judgeEntry";

/**
 * 取登录 Cookie。
 * @param {object} state storage_state
 * @returns {object|null} cookie
 */
export function cookieFromState(state) {
  const cookies = (state && state.cookies) || [];
  return cookies.find((c) => /unipus\.cn$/i.test(String(c.domain || "").replace(/^\./, "")) && c.value) || null;
}

/**
 * 去掉选项前缀（A. / B、/ C）只留文本。
 * @param {string} t 原始文本
 * @returns {string} 选项文本
 */
export function stripLabel(t) {
  return String(t || "").replace(/^\s*[A-Da-d]\s*[.、)]\s*/, "").trim();
}

/**
 * 从上下文串里切出题干（选项之前的部分）。
 * @param {string} ctx 上下文串，形如 "1. 聽聽A. xxx B. xxx ..."
 * @returns {string} 题干（可能是空——听力题的题干在音频里）
 */
export function stemFromCtx(ctx) {
  const m = String(ctx || "").match(/^\s*(\d+)\s*[.、]\s*([\s\S]*)$/);
  let s = m ? m[2] : String(ctx || "");
  const om = s.match(/[A-D]\s*[.、)]/);
  if (om) s = s.slice(0, om.index);
  return s.replace(/聽聽|听听力|点击开始听力/g, "").trim();
}

/**
 * 从试卷模型里抽题面。
 * @param {object} raw 试卷模型 JSON（groups + sections + meta）
 * @returns {object[]} 题目数组
 */
export function extractQuestions(raw) {
  const out = [];
  // ① 选择题组
  for (const g of raw.groups || []) {
    const opts = (g.opts || []).map((o) => stripLabel(o.text));
    const stem = stemFromCtx(g.ctx);
    out.push({
      id: g.name,
      kind: "single",
      stem: stem || ("[听力] " + (g.name || "") + "（题干在音频中，需先转写）"),
      options: opts,
      answer: "",
      source: "iTEST 试卷模型",
      evidence: "题面来自试卷模型；平台不提供答案字段，答案须由证据或引擎给出",
      confidence: "low",
      needsAudio: !stem
    });
  }
  // ② 段落题（阅读 / 填空 / 匹配 / 翻译作文）
  for (const sec of raw.sections || []) {
    const text = String(sec.text || "");
    const re = /(\d{1,3})\.\s+([^\n]{4,400}?)\s+A\.\s*([^\n]{1,200}?)\s+B\.\s*([^\n]{1,200}?)\s+C\.\s*([^\n]{1,200}?)\s+D\.\s*([^\n]{1,200}?)(?=\s+\d{1,3}\.|$)/g;
    let m;
    let found = 0;
    while ((m = re.exec(text)) !== null) {
      out.push({
        id: "sec-" + m[1],
        kind: "single",
        stem: m[2].trim(),
        options: [m[3], m[4], m[5], m[6]].map((x) => x.trim()),
        answer: "",
        source: "iTEST 试卷模型（段落）",
        evidence: "题面来自试卷模型段落；平台不提供答案字段",
        confidence: "low"
      });
      found++;
    }
    if (!found) {
      const dir = (text.split(/Directions:/i)[1] || text).trim();
      out.push({
        id: "sec-dir-" + out.length,
        kind: "blank",
        stem: "【段落题】" + dir.slice(0, 240),
        options: [],
        answer: "",
        source: "iTEST 试卷模型（段落）",
        evidence: "整段题（填空 / 匹配 / 翻译），答案需人工或引擎按原文推导",
        confidence: "low"
      });
    }
  }
  return out;
}

/**
 * 登录：复用 storage_state 里的 Cookie 会话。
 * @param {object} ctx 上下文
 * @returns {Promise<{ok:boolean, needsHuman?:boolean, reason?:string}>}
 */
export async function login(ctx) {
  const ck = cookieFromState(ctx.state);
  if (!ck) {
    if (ctx.human) {
      await ctx.human("iTEST 需要先在浏览器登录一次（账号密码 + 勾选服务协议 + 点「登 录」，按钮文字有空格），然后导出 storage_state");
    }
    return { ok: false, needsHuman: true, reason: "storage_state 里没有 unipus.cn 的登录 Cookie" };
  }
  return { ok: true, sessionPath: ctx.sessionPath, detail: { cookie: ck.name } };
}

/**
 * 抽题：读本地导出的试卷模型；答案交给引擎（平台不给答案）。
 * @param {object} ctx 上下文
 * @returns {Promise<{questions:object[], meta:object}>}
 */
export async function fetchBank(ctx) {
  const cfg = (ctx.config && ctx.config.itest) || ctx.config || {};
  const modelPath = cfg.paperModel;
  if (!modelPath) {
    throw new Error("iTEST 没有题库接口：请先导出试卷模型 JSON，并把路径写进 config.itest.paperModel");
  }
  const raw = JSON.parse(fs.readFileSync(modelPath, "utf8"));
  const questions = extractQuestions(raw);
  if (ctx.engine) {
    for (const q of questions) {
      const a = await ctx.engine.answer({ stem: q.stem, options: q.options, kind: q.kind });
      q.answer = a.answer || "";
      q.confidence = a.confidence || "low";
      const ev = (a.evidence || []).map((e) => e.ref || e.type).filter(Boolean).join("; ");
      if (ev) q.evidence = q.evidence + " | " + ev;
    }
  }
  return { questions, meta: { count: questions.length, mediaBase: MEDIA_BASE } };
}

/**
 * 回读：iTEST 不提供作答回读接口，成绩待发布。
 * 按「没有回读就降级」的原则，这里只给建议，不下结论。
 * @param {object} ctx 上下文
 * @returns {Promise<{ok:boolean, needsReview:boolean, mismatches:object[], detail:object}>}
 */
export async function verify(ctx) {
  return {
    ok: false,
    needsReview: true,
    mismatches: [],
    detail: {
      reason: "iTEST 成绩待发布，平台没有作答回读接口",
      policy: "没有回读就降级：只输出建议与置信度，不下结论",
      hint: "用外部定时任务查分，把成绩作为最终裁决信号"
    }
  };
}

/**
 * 考试：iTEST 不即时出分，只能读出「待发布」状态。
 * @param {object} ctx 上下文
 * @returns {Promise<{pending:boolean, score:number|null, detail:string}>}
 */
export async function readExam(ctx) {
  return { pending: true, score: null, detail: "成绩待发布，需要外部定时任务查分" };
}
