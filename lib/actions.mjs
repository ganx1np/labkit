/**
 * 三个动作原语：抽题 / 落库 / 回读。
 *
 * 为什么要原语化：不同学校平台的接口结构千差万别，
 * 但**要做的动作只有这三类**。原语负责格式归一与错误兜底，
 * 适配器只负责「这个平台怎么做事」。
 *
 * 三条铁律在这里落地：
 *   1. 模型只提建议 —— 原语不替适配器决定答案；
 *   2. 回读握否决权 —— submitAnswers 之后必须 verifyState；
 *   3. 没有回读就降级 —— verifyState 拿不到信号时返回 ok:false，不下结论。
 *
 * @module lib/actions
 */
import { normalizeQuestion } from "./bank.mjs";

/**
 * 抽题：调用适配器的 fetchBank，并把结果归一成 BANK SCHEMA。
 * @param {object} adapter 适配器
 * @param {object} ctx 上下文
 * @returns {Promise<{questions:object[], skipped:number, meta:object, count:number}>}
 */
export async function collectQuestions(adapter, ctx) {
  const res = await adapter.fetchBank(ctx);
  const raw = (res && (res.questions || res.items || res.list)) || [];
  const questions = [];
  let skipped = 0;
  for (const r of raw) {
    const q = normalizeQuestion(r);
    if (q) questions.push(q);
    else skipped += 1;
  }
  return {
    questions: questions,
    skipped: skipped,
    meta: (res && res.meta) || {},
    count: questions.length
  };
}

/**
 * 落库：逐题提交，并汇总服务端反馈。
 * 适配器没实现 submitAnswer 时直接降级（能力等级 L0 的平台就是这个情况）。
 * @param {object} adapter 适配器
 * @param {object} ctx 上下文
 * @param {Array<{questionId:string, answer:string, kind?:string}>} items 待提交项
 * @returns {Promise<{ok:boolean, submitted:number, errors:object[], feedback:object[]}>}
 */
export async function submitAnswers(adapter, ctx, items) {
  if (typeof adapter.submitAnswer !== "function") {
    return {
      ok: false,
      submitted: 0,
      errors: [{ type: "capability", ref: "该适配器未实现 submitAnswer()，只能只读速刷（L0）" }],
      feedback: []
    };
  }
  const feedback = [];
  const errors = [];
  let submitted = 0;
  for (const it of items || []) {
    try {
      const r = await adapter.submitAnswer(ctx, {
        questionId: it.questionId,
        answer: it.answer,
        kind: it.kind
      });
      submitted += 1;
      feedback.push({
        questionId: it.questionId,
        ok: Boolean(r && r.ok),
        serverFeedback: (r && r.serverFeedback) || null
      });
      if (r && r.ok === false) {
        errors.push({ questionId: it.questionId, ref: (r && r.reason) || "平台返回失败" });
      }
    } catch (e) {
      errors.push({ questionId: it.questionId, ref: String((e && e.message) || e) });
    }
  }
  return { ok: errors.length === 0, submitted: submitted, errors: errors, feedback: feedback };
}

/**
 * 回读：让平台自己告诉我们状态对不对。这是唯一的裁决者。
 * @param {object} adapter 适配器
 * @param {object} ctx 上下文
 * @returns {Promise<{ok:boolean, mismatches:object[], detail:object|null}>}
 */
export async function verifyState(adapter, ctx) {
  if (typeof adapter.verify !== "function") {
    return {
      ok: false,
      mismatches: [{ type: "no-verify", ref: "适配器未实现 verify()，拿不到裁决信号，只能给建议不给结论" }],
      detail: null
    };
  }
  const r = await adapter.verify(ctx);
  return {
    ok: Boolean(r && r.ok),
    mismatches: (r && r.mismatches) || [],
    detail: (r && r.detail) || null
  };
}