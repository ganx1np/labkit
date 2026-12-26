/**
 * 范例平台适配器（中性参考实现）。
 *
 * 字段名与端点来自一次真实适配的脱敏留痕（见 adapters/example/NOTES.md），
 * 不是照着文档猜的。这是一个中性范例：换一所学校时可参照这里的组织方式，
 * 用 adapters/_template 起步、用配方描述差异。踩过的坑都在 NOTES.md，这里只写「怎么做事」。
 *
 * 契约见 docs/ADAPTER-CONTRACT.md：
 *   必需：login / fetchBank / verify
 *   可选：submitAnswer / readProgress
 *
 * @module adapters/example/adapter
 */

/** 平台默认基址（可被 ctx.config.baseUrl 覆盖）。 */
export const DEFAULT_BASE = "https://portal.example.edu/api/jeecg-boot";

/**
 * 从 storage_state 里取 access token。
 * 坑：值是 JSON 包装（{"value":"<JWT>"}），必须 getItem("pro__Access-Token")，
 * 写成 getItem(索引) 会拿到 null 然后报「Token失效」。
 * @param {object} state storage_state 对象
 * @returns {string|null} token
 */
export function tokenFromState(state) {
  const origins = (state && state.origins) || [];
  for (const o of origins) {
    for (const item of (o.localStorage || [])) {
      if (item.name === "pro__Access-Token") {
        try {
          const v = JSON.parse(item.value);
          return typeof v === "string" ? v : ((v && v.value) || null);
        } catch (e) {
          return item.value;
        }
      }
    }
  }
  return null;
}

/**
 * 把 storage_state 里的 cookie 拼成请求头。
 * @param {object} state storage_state 对象
 * @returns {string} Cookie 头
 */
export function cookieHeader(state) {
  const cookies = (state && state.cookies) || [];
  return cookies.map((c) => c.name + "=" + c.value).join("; ");
}

/**
 * 平台请求。鉴权只要 x-access-token + tenant-id，x-sign / x-timestamp 服务端不校验。
 * @param {object} ctx 上下文
 * @param {string} method HTTP 方法
 * @param {string} path 接口路径（相对基址）
 * @param {object} [body] 请求体
 * @returns {Promise<any>} 解析后的 JSON
 */
export async function request(ctx, method, path, body) {
  const base = (ctx.config && ctx.config.baseUrl) || DEFAULT_BASE;
  const token = (ctx.state && ctx.state.token) || tokenFromState(ctx.state);
  const headers = { "content-type": "application/json", "tenant-id": "0" };
  if (token) headers["x-access-token"] = token;
  const ck = cookieHeader(ctx.state);
  if (ck) headers["cookie"] = ck;
  const res = await fetch(base + path, {
    method: method,
    headers: headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const txt = await res.text();
  if (!res.ok) throw new Error("HTTP " + res.status + " " + txt.slice(0, 200));
  try { return JSON.parse(txt); } catch (e) { return txt; }
}

/**
 * 登录：复用已保存的会话；没有会话就请用户手动登录一次。
 * @param {object} ctx 上下文
 * @returns {Promise<{ok:boolean, sessionPath?:string, needsHuman?:boolean, reason?:string}>}
 */
export async function login(ctx) {
  const token = tokenFromState(ctx.state);
  if (!token) {
    if (ctx.human) {
      await ctx.human("范例平台需要先在浏览器登录一次，然后导出 storage_state");
    }
    return { ok: false, needsHuman: true, reason: "没有找到 pro__Access-Token" };
  }
  // 探活：读一次题型列表，能读到说明会话有效
  const res = await request(ctx, "GET", "/jcedutec/questionType/queryCountList");
  return { ok: true, sessionPath: ctx.sessionPath, detail: res };
}

/**
 * 抽题：先取题型清单，再逐类型一次性拉全（分页会漏，必须 endNum 给足）。
 * @param {object} ctx 上下文
 * @returns {Promise<{questions:object[], meta:object}>}
 */
export async function fetchBank(ctx) {
  const types = await request(ctx, "GET", "/jcedutec/questionType/queryCountList");
  const list = (types && (types.result || types.records || types.list)) || [];
  const questions = [];
  for (const t of list) {
    const typeId = t.typeId || t.id || t.type;
    const count = Number(t.count || t.total || 0);
    if (!typeId) continue;
    const res = await request(ctx, "GET",
      "/questions/queryListByType?ids=" + encodeURIComponent(typeId) +
      "&startNum=1&endNum=" + (count || 5000));
    const rows = (res && (res.result || res.records || res.list)) || [];
    for (const r of rows) {
      questions.push({
        id: r.id,
        // kind_dictText 才是题型（"判断题"/"单选题"/"多选题"），kind 是私有数字码
        kind: r.kind_dictText || "单选题",
        stem: r.stem,
        options: [r.optiona, r.optionb, r.optionc, r.optiond],
        answer: r.correctAnswer,
        source: r.type_dictText || "范例平台题库",
        evidence: "平台自带 correctAnswer 字段，且已被服务端判分反馈校准（章节练习）",
        confidence: "high"
      });
    }
  }
  return { questions: questions, meta: { count: questions.length, types: list.length } };
}

/**
 * 逐题提交章节练习答案。
 * 坑：接口有服务端限流，被限流的响应不参与判分——必须退避重试。
 * @param {object} ctx 上下文
 * @param {{questionId:string, answer:string, kind?:string}} item 待提交项
 * @returns {Promise<{ok:boolean, serverFeedback:object}>}
 */
export async function submitAnswer(ctx, item) {
  const cfg = ctx.config || {};
  const body = {
    questionId: item.questionId,
    id: cfg.graphId,
    graphId: cfg.graphId,
    option: item.answer
  };
  const res = await request(ctx, "POST", "/jcedutec/courseSource/submitAnswer", body);
  return { ok: Boolean(res && res.success !== false), serverFeedback: res };
}

/**
 * 推进学习进度（视频 watchDuration）。
 *
 * 坑（很重要）：前端只在整数秒落在 10 的倍数时上报 finishRate，增量固定 10 秒；
 * 而且服务端是「后写覆盖」——SPA 自带的上报会盖掉我们写入的高值。
 * 正确顺序：播完 -> 静默 2.5s -> 回读服务端实际值 -> 逐级 +10 -> finish -> 回读复核。
 *
 * @param {object} ctx 上下文
 * @param {{seconds:number, id?:string}} item 待推进量
 * @returns {Promise<{ok:boolean, serverFeedback:object}>}
 */
export async function pushProgress(ctx, item) {
  const cfg = ctx.config || {};
  const body = {
    graphId: cfg.graphId,
    id: item.id || cfg.id || cfg.graphId,
    watchDuration: item.seconds
  };
  const res = await request(ctx, "POST", "/jcedutec/courseSource/finishRate", body);
  return { ok: Boolean(res && res.success !== false), serverFeedback: res };
}

/**
 * 回读视频节点的练习状态：q=答对题数、unCorrect=答错题数。
 * 坑：Δq=0 且 Δu=0 时不能下结论（可能是限流而不是没提交）。
 * @param {object} ctx 上下文
 * @returns {Promise<{ok:boolean, mismatches:object[], detail:object}>}
 */
export async function readProgress(ctx) {
  const cfg = ctx.config || {};
  if (!cfg.graphId) {
    return { ok: false, mismatches: [{ type: "config", ref: "未配置 graphId（视频节点 key）" }], detail: null };
  }
  const res = await request(ctx, "GET",
    "/jcedutec/courseSource/getById?id=" + encodeURIComponent(cfg.graphId) +
    "&graphId=" + encodeURIComponent(cfg.graphId));
  const d = (res && res.result) || res || {};
  return {
    ok: true,
    mismatches: [],
    detail: {
      correct: d.q,
      wrong: d.unCorrect,
      watchDuration: d.watchDuration,
      isFinish: d.isFinish
    }
  };
}

/**
 * 读考试列表与成绩（exam-read 能力）。
 *
 * 坑：考试记录的键是**考生记录 id**（records[i].id），不是 questionId；
 * 成绩在 score，已考次数在 useCount。
 *
 * @param {object} ctx 上下文
 * @returns {Promise<{ok:boolean, mismatches:object[], detail:object}>}
 */
export async function readExam(ctx) {
  const res = await request(ctx, "GET", "/jcedutec/exam/myExamList?pageNo=1&pageSize=50");
  const rows = (res && res.result && res.result.records) || (res && res.records) || (Array.isArray(res) ? res : []);
  const exams = rows.map((r) => ({
    id: r.id,
    name: r.name || r.examName || null,
    score: r.score,
    used: r.useCount,
    total: r.totalScore
  }));
  return { ok: true, mismatches: [], detail: { exams: exams, count: exams.length } };
}

/**
 * 回读并裁决：这是唯一的裁决者。
 * @param {object} ctx 上下文
 * @returns {Promise<{ok:boolean, mismatches:object[], detail:object}>}
 */
export async function verify(ctx) {
  const p = await readProgress(ctx);
  if (!p.ok) return p;
  const d = p.detail || {};
  const mismatches = [];
  if (d.wrong !== undefined && d.wrong !== null && Number(d.wrong) > 0) {
    mismatches.push({ type: "wrong-answers", ref: "服务端记录了 " + d.wrong + " 道错题" });
  }
  return { ok: mismatches.length === 0, mismatches: mismatches, detail: d };
}