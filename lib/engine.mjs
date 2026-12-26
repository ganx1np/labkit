/**
 * 答案引擎：把「谁来回答这道题」抽象成可插拔实现。
 *
 * 三种引擎：
 *   lookup  —— 纯本地检索，不需要任何 AI；
 *   byok    —— 调用使用者自己的模型端点（自带 Key，Key 只在内存里）；
 *   hybrid  —— 先查本地（命中即返回，省 token 且结果稳定），未命中再问模型。
 *
 * 协议自适应：不同厂商的端点说的不是同一种话——
 *   OpenAI 风格：POST {base}/chat/completions，Authorization: Bearer；
 *   Anthropic 风格：POST {base}/messages，anthropic-version 头，响应里 content 是数组
 *     （可能还夹着 thinking 块，必须只取 type=="text" 的块）。
 * auto 模式先试 OpenAI，失败再试 Anthropic——换厂商不用改代码。
 *
 * 铁律（来自实战教训）：模型只提建议；裁决靠平台回读；
 * 因此引擎返回的 confidence 与 evidence 必须随答案一起给出。
 *
 * @module lib/engine
 */
import { lookup, splitAnswer, normTruth } from "./bank.mjs";

/**
 * 构造本地检索引擎。
 * @param {object} bank 题库索引
 * @returns {{name:string, needsAI:boolean, describe:Function, answer:Function}}
 */
export function createLookupEngine(bank) {
  return {
    name: "lookup",
    needsAI: false,
    describe() { return { mode: "lookup", ai: false, questions: bank.list.length }; },
    async answer(req) {
      const r = lookup(bank, req);
      return {
        answer: r.answer,
        answerText: r.answerText || null,
        confidence: r.confidence,
        score: r.score,
        method: r.method,
        evidence: r.evidence,
        engine: "lookup",
        needsReview: !r.hit
      };
    }
  };
}

/**
 * 把模型返回的自由文本里的答案映射到选项字母。
 * @param {string} raw 模型给出的答案
 * @param {string[]} options 选项文本（A/B/C/D 顺序）
 * @param {string} [kind] 题型（判断题会额外处理「正确/错误」）
 * @returns {string[]} 字母数组（无法判定时返回空数组）
 */
export function mapToLetters(raw, options, kind) {
  const s = String(raw || "").trim();
  if (!s) return [];
  const letters = splitAnswer(s);
  if (letters.length) return letters;
  // 关键：先把空选项剔除再按紧凑顺序映射字母。
  // 否则一个空占位就会让后面所有选项的字母整体偏移一位（选 B 变 C）。
  const opts = (options || [])
    .map((o) => String(o === null || o === undefined ? "" : o).trim())
    .filter((o) => o.length > 0);
  const hits = [];
  for (let i = 0; i < opts.length; i++) {
    const o = opts[i];
    if (s === o || s.includes(o) || o.includes(s)) hits.push("ABCD"[i]);
  }
  if (hits.length) return Array.from(new Set(hits));
  // 判断题：模型直接说「正确/错误」，按选项或约定落到字母
  if (kind === "judge") {
    const t = normTruth(s);
    if (t !== null) {
      for (let i = 0; i < opts.length; i++) {
        if (normTruth(opts[i]) === t) return ["ABCD"[i]];
      }
      return [t ? "A" : "B"];
    }
  }
  return [];
}

/**
 * 从模型回复里抠出 JSON（兼容 ```json 包裹与前后废话）。
 * @param {string} text 模型原始回复
 * @returns {object|null} 解析结果
 */
export function extractJson(text) {
  const s = String(text || "");
  const m = s.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try { return JSON.parse(m[0]); } catch (e) { return null; }
}

/**
 * 构造 BYOK（自带 Key）引擎。
 * @param {{baseUrl:string, apiKey:string, model:string, bank:object, timeoutMs?:number, protocol?:string}} cfg 配置
 * @returns {{name:string, needsAI:boolean, describe:Function, answer:Function}}
 */
export function createByokEngine(cfg) {
  const bank = cfg.bank;
  const timeoutMs = cfg.timeoutMs || 60000;
  const protocol = cfg.protocol || "auto";
  const engine = {
    name: "byok",
    needsAI: true,
    describe() {
      return {
        mode: "byok",
        ai: Boolean(cfg.apiKey),
        baseUrl: cfg.baseUrl || null,
        model: cfg.model || null,
        protocol: protocol,
        keyPresent: Boolean(cfg.apiKey),
        keyStored: "内存（不落盘、不写日志）",
        questions: bank ? bank.list.length : 0
      };
    },
    async answer(req) {
      if (!cfg.apiKey || !cfg.baseUrl) {
        return { answer: null, answerText: null, confidence: "low", method: "byok-unconfigured",
                 evidence: [{ type: "none", ref: "未配置 baseUrl/apiKey" }],
                 engine: "byok", needsReview: true };
      }
      const kind = req.kind || "single";
      const prompt = buildPrompt(req);
      let raw = "";
      let fail = null;
      try {
        raw = await callChat(cfg, prompt, timeoutMs);
      } catch (e) {
        fail = e;
      }
      const parsed = extractJson(raw) || {};
      const rawAns = (parsed.answer !== undefined && parsed.answer !== null)
        ? parsed.answer
        : (raw || "");

      // 填空题：答案不是字母，是文本
      if (kind === "blank") {
        const text = String(rawAns).trim().replace(/^["\u201c]|["\u201d]$/g, "");
        if (text) {
          return {
            answer: [],
            answerText: text,
            confidence: pickConfidence(parsed.confidence),
            method: "byok",
            evidence: [evModel(parsed)],
            engine: "byok",
            needsReview: false
          };
        }
      }

      const letters = mapToLetters(rawAns, req.options, kind);
      if (!letters.length) {
        const fb = bank ? lookup(bank, req) : { hit: false, answer: null, answerText: null, confidence: "low", evidence: [] };
        return { answer: fb.answer, answerText: fb.answerText || null, confidence: fb.confidence,
                 method: "byok->lookup-fallback",
                 evidence: (fail ? [{ type: "error", ref: String(fail.message || fail).slice(0, 160) }] : []).concat(fb.evidence || []),
                 engine: "byok", needsReview: true,
                 modelSaid: String(parsed.answer || raw || "").slice(0, 120) };
      }
      return {
        answer: letters,
        answerText: null,
        confidence: pickConfidence(parsed.confidence),
        method: "byok",
        evidence: [evModel(parsed)],
        engine: "byok",
        needsReview: false
      };
    }
  };
  return engine;
}

/**
 * 取模型自评置信度（只认 high/mid/low，其余按 mid 算，不接受「模型说自己 100% 准」）。
 * @param {*} v 模型给出的置信度
 * @returns {"high"|"mid"|"low"} 归一后的置信度
 */
export function pickConfidence(v) {
  const s = String(v || "").trim().toLowerCase();
  if (s === "high" || s === "mid" || s === "low") return s;
  return "mid";
}

/**
 * 模型证据条目。
 * @param {object} parsed 模型返回的 JSON
 * @returns {object} evidence 条目
 */
function evModel(parsed) {
  const ref = String(parsed.evidence || parsed.reason || "模型给出依据").slice(0, 200);
  return { type: "model", ref: ref };
}

/**
 * 构造混合引擎：本地优先，未命中才调模型。
 * @param {{bank:object, byok:object, threshold?:number}} parts 组成
 * @returns {{name:string, needsAI:boolean, describe:Function, answer:Function}}
 */
export function createHybridEngine(parts) {
  const bank = parts.bank;
  const byok = parts.byok;
  const threshold = parts.threshold || 0.82;
  return {
    name: "hybrid",
    needsAI: true,
    describe() {
      const d = byok ? byok.describe() : { ai: false };
      return Object.assign({}, d, { mode: "hybrid", threshold: threshold });
    },
    async answer(req) {
      const r = lookup(bank, req);
      if (r.hit && r.score >= threshold) {
        return { answer: r.answer, answerText: r.answerText || null, confidence: r.confidence, score: r.score, method: "lookup",
                 evidence: r.evidence, engine: "hybrid", needsReview: false };
      }
      if (!byok) {
        return { answer: r.answer, answerText: r.answerText || null, confidence: r.confidence, score: r.score, method: "lookup-only",
                 evidence: r.evidence, engine: "hybrid", needsReview: !r.hit };
      }
      const ai = await byok.answer(req);
      if ((ai.answer && ai.answer.length) || (ai.answerText && ai.answerText.length)) {
        return Object.assign({}, ai, {
          engine: "hybrid",
          method: ai.method + " (local miss)",
          evidence: [{ type: "local", ref: "本地相似度 " + r.score + " 未达阈值" }].concat(ai.evidence || [])
        });
      }
      return { answer: null, answerText: null, confidence: "low", method: "hybrid-miss",
               evidence: [{ type: "none", ref: "本地未命中且模型未给出可用答案" }],
               engine: "hybrid", needsReview: true };
    }
  };
}

/**
 * 组装给模型的提示词：只要求输出 JSON，附上选项，便于映射回字母。
 * @param {{stem?:string, options?:string[], kind?:string}} req 题目
 * @returns {string} prompt 文本
 */
export function buildPrompt(req) {
  const kind = req.kind || "single";
  const opts = (req.options || []).map((o, i) => "ABCD"[i] + ". " + o).join("\n");
  const rules = [
    "你是一个严谨的考试题目作答器。只输出 JSON，不要任何解释文字。",
    "输出格式：{\"answer\":\"A\" 或 \"ABC\", \"confidence\":\"high|mid|low\", \"evidence\":\"依据原文或知识点\"}"
  ];
  if (kind === "multi") {
    rules.push("这是多选题：answer 可以是多个字母，例如 \"AB\"；只有一个正确答案时也要如实只写一个。");
  } else if (kind === "judge") {
    rules.push("这是判断题：answer 只能是 \"A\" 或 \"B\"（对应给出的第一个/第二个选项）。");
  } else if (kind === "blank") {
    rules.push("这是填空题：answer 只填入空格处应填的词语或短语，不要写成完整句子，不要字母，不要解释。");
  } else {
    rules.push("这是单选题：answer 只能是一个字母。");
  }
  rules.push("题目：" + (req.stem || ""));
  if (opts) rules.push("选项：\n" + opts);
  rules.push("若不确定，confidence 必须为 mid 或 low，并如实写明依据。");
  rules.push("只输出 JSON。");
  return rules.join("\n");
}

/**
 * 调用模型端点（自带 Key，Key 不落盘）。协议自适应。
 * @param {{baseUrl:string, apiKey:string, model:string, protocol?:string, maxTokens?:number}} cfg 配置
 * @param {string} prompt 提示词
 * @param {number} timeoutMs 超时
 * @returns {Promise<string>} 模型回复文本
 */
export async function callChat(cfg, prompt, timeoutMs) {
  const protocol = cfg.protocol || "auto";
  if (protocol === "anthropic") return callAnthropic(cfg, prompt, timeoutMs);
  if (protocol === "openai") return callOpenAI(cfg, prompt, timeoutMs);
  try {
    return await callOpenAI(cfg, prompt, timeoutMs);
  } catch (e1) {
    try {
      return await callAnthropic(cfg, prompt, timeoutMs);
    } catch (e2) {
      throw new Error("OpenAI 风格失败：" + e1.message + " ｜ Anthropic 风格失败：" + e2.message);
    }
  }
}

/**
 * OpenAI 兼容端点。
 * @param {{baseUrl:string, apiKey:string, model:string}} cfg 配置
 * @param {string} prompt 提示词
 * @param {number} timeoutMs 超时
 * @returns {Promise<string>} 模型回复文本
 */
export async function callOpenAI(cfg, prompt, timeoutMs) {
  const url = String(cfg.baseUrl).replace(/\/+$/, "") + "/chat/completions";
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs || 60000);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "authorization": "Bearer " + cfg.apiKey
      },
      signal: ctrl.signal,
      body: JSON.stringify({
        model: cfg.model || "gpt-4o-mini",
        temperature: 0,
        messages: [{ role: "user", content: prompt }]
      })
    });
    const txt = await res.text();
    if (!res.ok) throw new Error("HTTP " + res.status + " " + txt.slice(0, 200));
    const j = JSON.parse(txt);
    const c = j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
    return String(c || "");
  } finally {
    clearTimeout(t);
  }
}

/**
 * Anthropic 风格端点。响应 content 是块数组，必须只取 type=="text" 的块
 * （推理模型会在前面塞 thinking 块，取错就拿到一堆思考过程）。
 * @param {{baseUrl:string, apiKey:string, model:string, maxTokens?:number}} cfg 配置
 * @param {string} prompt 提示词
 * @param {number} timeoutMs 超时
 * @returns {Promise<string>} 模型回复文本
 */
export async function callAnthropic(cfg, prompt, timeoutMs) {
  const url = String(cfg.baseUrl).replace(/\/+$/, "") + "/messages";
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs || 60000);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "authorization": "Bearer " + cfg.apiKey,
        "x-api-key": cfg.apiKey,
        "anthropic-version": "2023-06-01"
      },
      signal: ctrl.signal,
      body: JSON.stringify({
        model: cfg.model || "MiniMax-M3.1-Flash",
        max_tokens: cfg.maxTokens || 2048,
        messages: [{ role: "user", content: prompt }]
      })
    });
    const txt = await res.text();
    if (!res.ok) throw new Error("HTTP " + res.status + " " + txt.slice(0, 200));
    const j = JSON.parse(txt);
    const blocks = (j && Array.isArray(j.content)) ? j.content : [];
    const text = blocks
      .filter((b) => b && b.type === "text" && typeof b.text === "string")
      .map((b) => b.text)
      .join("\n");
    if (!text) throw new Error("响应里没有 text 块（可能只返回了 thinking）");
    return text;
  } finally {
    clearTimeout(t);
  }
}