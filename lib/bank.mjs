/**
 * 本地题库索引与检索（无 AI 路径）。
 *
 * 解决的问题：很多同学电脑上没有模型/API Key，
 * 但只要本地有一份题库索引，就应当能直接检索出答案与置信度。
 *
 * 三级匹配（逐级降级，置信度随证据强度下降）：
 *   1. 题面指纹完全一致      -> confidence = high
 *   2. 归一化题干完全一致    -> confidence = high（指纹算法差异时兜底）
 *   3. 字符 bigram 相似度命中 -> confidence = mid/low（按相似度缩放）
 *
 * 相似度用 Sørensen–Dice（2|∩|/(|A|+|B|)）而不是 Jaccard：
 * 中文短题干加几个字就会显著拉低 Jaccard（11 字变 14 字：0.77 -> 失配），
 * 而 Dice 仍是 0.87，检索这才配得上「没有 AI 的电脑也能用」的承诺。
 *
 * 题型支持（通用导入格式，见 docs/BANK-SCHEMA.md）：
 *   single 单选 / multi 多选 / judge 判断 / blank 填空
 *
 * @module lib/bank
 */
import fs from "node:fs";
import crypto from "node:crypto";

/** 题型白名单。 */
export const KINDS = ["single", "multi", "judge", "blank"];

/** 题型别名表：任何平台的题型写法都归一到这四个。 */
const KIND_ALIAS = {
  single: "single", 单选: "single", 单选题: "single", radio: "single",
  multi: "multi", 多选: "multi", 多选题: "multi", multiple: "multi", checkbox: "multi",
  judge: "judge", 判断: "judge", 判断题: "judge", boolean: "judge", truefalse: "judge",
  blank: "blank", 填空: "blank", 填空题: "blank", fill: "blank", input: "blank"
};
// 注意：平台的数字题型码是**私有约定**，不能全局硬编码。
// 实测：范例平台（JeecgBoot 系）kind="1" 是判断题、kind="2" 是多选题，和常见猜测正好相反。
// 因此这里只认中文/英文题型名，数字码一律走 kind_dictText 或按单选兜底。

/** 判断题的真值词表（左右都是各平台的常见写法）。 */
const TRUTH_WORDS = {
  true: ["正确", "对", "是", "√", "t", "true", "yes", "y", "1", "ok"],
  false: ["错误", "错", "否", "×", "x", "false", "no", "n", "0"]
};

/**
 * 归一化题型。
 * @param {*} v 原始题型（可以是中文、英文、数字）
 * @returns {"single"|"multi"|"judge"|"blank"} 归一后的题型（认不出来就是单选）
 */
export function normKind(v) {
  if (v === null || v === undefined || v === "") return "single";
  const s = String(v).trim();
  const hit = KIND_ALIAS[s] || KIND_ALIAS[s.toLowerCase()];
  return hit || "single";
}

/**
 * 归一化判断题的真值。
 * @param {*} v 原始答案（正确/错误/对/错/true/false…）
 * @returns {true|false|null} 真值；认不出来返回 null
 */
export function normTruth(v) {
  if (v === true) return true;
  if (v === false) return false;
  const s = String(v === null || v === undefined ? "" : v).trim().toLowerCase();
  if (!s) return null;
  for (const t of TRUTH_WORDS.true) if (s === t || s === t.toLowerCase()) return true;
  for (const f of TRUTH_WORDS.false) if (s === f || s === f.toLowerCase()) return false;
  return null;
}

/**
 * 题干归一化：NFKC + 去所有空白 + 去中英文标点 + 小写。
 * 目的：让同一题的不同排版（空格、全半角、引号）得到同一个指纹。
 * @param {string} s 原始题干
 * @returns {string} 归一化题干
 */
export function normStem(s) {
  return String(s || "")
    .normalize("NFKC")
    .replace(/\s+/g, "")
    .replace(/[，。、；：？！“”‘’（）()\[\]【】《》<>,.;:?!"\u201c\u201d\u2018\u2019-]/g, "")
    .toLowerCase();
}

/**
 * 题面指纹（sha1 前 16 位）。
 * @param {string} s 原始题干
 * @returns {string} 指纹
 */
export function fingerprint(s) {
  return crypto.createHash("sha1").update(normStem(s)).digest("hex").slice(0, 16);
}

/**
 * 字符 bigram 集合（中文友好，无需分词）。
 * @param {string} s 归一化题干
 * @returns {Set<string>} bigram 集合
 */
function bigrams(s) {
  const set = new Set();
  if (s.length === 1) { set.add(s); return set; }
  for (let i = 0; i < s.length - 1; i++) set.add(s.slice(i, i + 2));
  return set;
}

/**
 * 两个 bigram 集合的 Sørensen–Dice 相似度。
 * 比 Jaccard 更适合长短不一的短文本：分母是长度之和而非并集。
 * @param {Set<string>} a
 * @param {Set<string>} b
 * @returns {number} 0~1
 */
function dice(a, b) {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return (2 * inter) / (a.size + b.size);
}

/**
 * 取选项文本：兼容新版 options 数组与旧版 optiona..optiond 字段。
 * @param {object} q 题目原始对象
 * @returns {string[]} 选项文本（按 A B C D 顺序）
 */
function pickOptions(q) {
  if (Array.isArray(q.options)) {
    return q.options.map((x) => String(x === null || x === undefined ? "" : x));
  }
  const legacy = ["optiona", "optionb", "optionc", "optiond", "optionA", "optionB", "optionC", "optionD"];
  const out = [];
  for (const key of legacy) {
    if (q[key] !== undefined && q[key] !== null) out.push(String(q[key]));
  }
  return out;
}

/**
 * 把一条原始题目归一成 BANK SCHEMA 结构。
 *
 * 这是「格式归一」的唯一事实来源：题库导入、适配器抽题、答案入库
 * 全部走这一个函数，避免同一个平台在不同路径下被解析成两个样子。
 *
 * @param {object} q 原始题目
 * @returns {object|null} 归一后的题目（没有题干返回 null）
 */
export function normalizeQuestion(q) {
  if (!q || !q.stem) return null;
  const stem = String(q.stem);
  const norm = normStem(stem);
  const fp = fingerprint(stem);
  // kind_dictText 是平台给人看的题型名（"判断题"），比私有数字码可靠得多
  const kind = normKind(q.kind_dictText || q.kind || q.questionType || q.type);
  const options = pickOptions(q);
  const raw = (q.correctAnswer !== undefined && q.correctAnswer !== null)
    ? q.correctAnswer
    : (q.answer !== undefined && q.answer !== null ? q.answer : null);

  let answer = null;
  let answerText = null;
  let truth = null;
  if (kind === "judge") {
    truth = normTruth(raw);
    if (truth !== null) {
      // 优先按选项文本匹配真值；没有选项就用约定：正确=A 错误=B
      let idx = -1;
      for (let i = 0; i < options.length; i++) {
        if (normTruth(options[i]) === truth) { idx = i; break; }
      }
      answer = [idx >= 0 ? String.fromCharCode(65 + idx) : (truth ? "A" : "B")];
    } else {
      answer = splitAnswer(raw);
    }
  } else if (kind === "blank") {
    answerText = String(raw === null ? "" : raw);
  } else {
    answer = splitAnswer(raw);
    if (kind === "single" && answer.length > 1) answer = answer.slice(0, 1);
  }

  const first = (keys) => {
    for (const k of keys) {
      if (q[k] !== undefined && q[k] !== null && q[k] !== "") return q[k];
    }
    return null;
  };

  return {
    id: q.id || q.questionId || fp,
    stem: stem,
    norm: norm,
    fp: fp,
    kind: kind,
    answer: answer,
    answerText: answerText,
    truth: truth,
    options: options,
    source: q.source || q.type_dictText || q._bank || "bank",
    evidence: q.evidence || null,
    confidence: q.confidence || null,
    // —— v1.1 补充字段：让题库能按章节 / 知识点 / 难度组织 ——
    score: first(["score", "scoreValue", "totalScore", "points"]),
    chapter: first(["chapter", "chapterName", "courseName", "section", "unit"]),
    knowledge: first(["knowledge", "knowledgePoint", "point", "knowledgeName"]),
    difficulty: first(["difficulty", "degree_dictText", "degree", "level"]),
    image: first(["image", "picUrl", "imgUrl", "pic"]),
    analysis: first(["analysis", "explanation", "answerAnalysis", "parse"]),
    tags: first(["tags", "labels", "tag"]),
    updatedAt: first(["updatedAt", "updateTime", "modifiedAt"])
  };
}

/**
 * 载入题库。兼容两种顶层格式：
 *   - 数组：[ {id, stem, correctAnswer, optiona..d} ]
 *   - 对象：{ questions: [ ... ] }
 * @param {string[]} files 题库文件路径
 * @returns {{byFp:Map<string,object>, byNorm:Map<string,object>, list:object[], grams:Map<string,Set<string>}}
 */
export function loadBank(files) {
  const byFp = new Map();
  const byNorm = new Map();
  const grams = new Map();
  const list = [];
  for (const f of files || []) {
    let data;
    try {
      data = JSON.parse(fs.readFileSync(f, "utf8"));
    } catch (e) {
      continue;
    }
    const rows = Array.isArray(data) ? data : (data && data.questions) || [];
    for (const q of rows) {
      const rec = normalizeQuestion(q);
      if (!rec) continue;
      list.push(rec);
      if (!byFp.has(rec.fp)) byFp.set(rec.fp, rec);
      if (!byNorm.has(rec.norm)) byNorm.set(rec.norm, rec);
      if (!grams.has(rec.norm)) grams.set(rec.norm, bigrams(rec.norm));
    }
  }
  return { byFp, byNorm, list, grams };
}

/**
 * 在题库中检索一道题。
 * @param {{byFp:Map,byNorm:Map,grams:Map}} bank 题库索引
 * @param {{stem?:string, questionId?:string, options?:string[], kind?:string}} query 查询
 * @returns {{hit:boolean, answer:string[]|null, answerText:string|null, confidence:string, score:number, evidence:object[], method:string}}
 */
export function lookup(bank, query) {
  const q = query || {};
  const stem = q.stem || "";
  const miss = (score) => ({
    hit: false, answer: null, answerText: null, confidence: "low",
    score: Number((score || 0).toFixed(3)), method: "none",
    evidence: [{ type: "none", ref: score ? ("题库未命中（best=" + score.toFixed(3) + "）") : "缺少题干" }]
  });
  if (!stem) return miss(0);

  const fp = fingerprint(stem);
  const rec = bank.byFp.get(fp) || bank.byNorm.get(normStem(stem));
  if (rec) {
    return {
      hit: true, answer: rec.answer, answerText: rec.answerText,
      confidence: "high", score: 1, method: "fingerprint",
      evidence: [{ type: "bank", ref: rec.id + " | " + rec.source }]
    };
  }

  // 模糊：取相似度最高且超过阈值的候选
  const g = bigrams(normStem(stem));
  let best = null;
  let bestScore = 0;
  for (const [norm, bg] of bank.grams) {
    const sc = dice(g, bg);
    if (sc > bestScore) { bestScore = sc; best = norm; }
    if (bestScore > 0.95) break;
  }
  if (best && bestScore >= 0.82) {
    const r2 = bank.byNorm.get(best);
    const conf = bestScore >= 0.95 ? "high" : (bestScore >= 0.85 ? "mid" : "low");
    return {
      hit: true, answer: r2.answer, answerText: r2.answerText,
      confidence: conf, score: Number(bestScore.toFixed(3)), method: "similarity",
      evidence: [{ type: "bank", ref: r2.id + " | 相似度 " + bestScore.toFixed(3) }]
    };
  }
  return miss(bestScore);
}

/**
 * 把题库里的答案字段拆成字母数组。
 * 兼容 "A" / "AB" / ["A","B"] / "A、C"；非字母答案一律丢弃（不臆造）。
 * @param {string|string[]|null} ans 原始答案
 * @returns {string[]} 字母数组
 */
export function splitAnswer(ans) {
  if (ans === null || ans === undefined) return [];
  const arr = Array.isArray(ans) ? ans : [ans];
  const out = [];
  for (const a of arr) {
    const s = String(a === null || a === undefined ? "" : a).trim();
    if (!s) continue;
    const cleaned = s.replace(/[\s,、;；/|+和与以及]/g, "");
    if (/^[A-D]+$/i.test(cleaned)) {
      for (const ch of cleaned.toUpperCase()) if (!out.includes(ch)) out.push(ch);
    }
  }
  return out;
}