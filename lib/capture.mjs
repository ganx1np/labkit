/**
 * 抓包记录 → 证据 / 配方草稿。
 *
 * 这是本项目**最核心的一条链路**的中间层：
 *
 *     抓包（HAR）→ 证据（host / 路径前缀 / 请求头）→ 平台判定
 *              → 配方草稿 → 人工确认 → 配方库
 *
 * 放在 lib/ 而不是 tools/，是因为 tools/ 只是命令行外壳，
 * 而「读一份抓包」这件事，detect / doctor / check 都要用。
 *
 * 两条铁律在这里落地：
 *
 *   1. **不猜**：认不出来的字段、猜不出来的端点，一律留空并标 TODO；
 *   2. **不泄密**：Cookie / Authorization / token 类请求头一律丢弃；
 *      URL 只取 path 不取 query；响应体只取字段名不取取值。
 *      草稿因此可以直接进公开仓库（原始 HAR 不行，.gitignore 已排除）。
 *
 * @module lib/capture
 */
import fs from "node:fs";
import path from "node:path";

/**
 * 从 URL 里取路径。
 * @param {string} u 地址
 * @returns {string} 路径
 */
export function pathOf(u) {
  try { return new URL(u).pathname; } catch (e) { return String(u || ""); }
}

/**
 * 把具体路径压成模板（数字/长 id 换成占位符）。
 * @param {string} p 路径
 * @returns {string} 模板
 */
export function templatize(p) {
  return String(p || "")
    .replace(/[0-9a-f]{16,}/gi, "{{id}}")
    .replace(new RegExp("/[0-9]{3,}(?=/|$)", "g"), "/{{id}}")
    .replace(new RegExp("[?].*$"), "");
}

/**
 * 把一条完整地址压成端点模板。
 *
 * 与 templatize 的区别：**query 的参数名保留、参数值一律丢掉**。
 *
 * 为什么值得单独做一个：
 *   1. 真平台的端点大多靠 query 传参（courseId / classId / paperId …），
 *      全剥掉等于给了一个不能用的草稿；
 *   2. 参数**值**里往往就是 token / 学号 —— 只留名字、不留值，
 *      草稿因此仍然可以直接进公开仓库。
 *
 * 例：https://x.test/e?courseId=123456789&token=abc
 *     → https://x.test/e?courseId={{courseId}}&token={{token}}
 *
 * @param {string} url 完整地址
 * @returns {string} 端点模板
 */
export function templatizeEndpoint(url) {
  let u = null;
  try { u = new URL(String(url)); } catch (e) { return templatize(url); }
  const p = templatize(u.pathname);
  const names = [];
  for (const [k] of u.searchParams.entries()) {
    if (names.indexOf(k) < 0) names.push(k);
  }
  if (!names.length) return p;
  return p + "?" + names.map((k) => k + "={{" + k + "}}").join("&");
}

/**
 * 扫描响应里像「题干 / 答案 / 选项」的字段名。
 * @param {*} body 响应体
 * @returns {{stem:string[], answer:string[], options:string[], list:string[]}} 候选字段名
 */
export function guessFields(body) {
  const out = { stem: [], answer: [], options: [], list: [] };
  const seen = new Set();
  const walk = (node, depth) => {
    if (!node || typeof node !== "object" || depth > 3) return;
    if (Array.isArray(node)) {
      if (node.length && !seen.has("ARR")) {
        seen.add("ARR");
        for (const k of Object.keys(node[0] || {})) {
          const lk = k.toLowerCase();
          if (/stem|title|question|content/.test(lk)) out.stem.push(k);
          else if (/answer|correct|right/.test(lk)) out.answer.push(k);
          else if (/option|choice/.test(lk)) out.options.push(k);
        }
      }
      for (const it of node.slice(0, 3)) walk(it, depth + 1);
      return;
    }
    for (const k of Object.keys(node)) {
      const lk = k.toLowerCase();
      if (/questions|records|list|items|result|data/.test(lk)) out.list.push(k);
      if (/stem|title|question/.test(lk) && out.stem.indexOf(k) < 0) out.stem.push(k);
      if (/answer|correct|right/.test(lk) && out.answer.indexOf(k) < 0) out.answer.push(k);
      if (/option|choice/.test(lk) && out.options.indexOf(k) < 0) out.options.push(k);
      walk(node[k], depth + 1);
    }
  };
  walk(body, 0);
  return out;
}

/* ------------------------------------------------------------------ *
 * 密钥与个人信息：草稿里一律不出现
 * ------------------------------------------------------------------ */

/** 名字里带这些词的请求头视为含凭据，直接丢掉。 */
const SECRET_HEADER = /(authorization|cookie|token|secret|session|sid|sign|jwt|password|passwd|credential)/i;

/** 太常见、没有辨识度的请求头，留着只会污染证据。 */
const BORING_HEADER = /^(accept|accept-encoding|accept-language|user-agent|referer|origin|host|connection|content-type|content-length|cache-control|pragma|sec-|upgrade|te|trailer|transfer-encoding|dnt|priority|if-|range|via|method)$/i;

/** 静态资源扩展名：这些请求不参与端点归类。 */
const ASSET_EXT = new RegExp("[.](js|css|png|jpg|jpeg|gif|svg|ico|woff2?|ttf|eot|mp4|m3u8|webp|map)$", "i");

/**
 * 判断请求头名是否敏感（含凭据）。
 * @param {string} name 头名
 * @returns {boolean} 是否敏感
 */
export function isSecretHeader(name) {
  return SECRET_HEADER.test(String(name || ""));
}

/**
 * 判断请求头的值是否适合当证据（短、规整、不像密钥）。
 * @param {*} v 头值
 * @returns {boolean} 是否可用
 */
export function safeHeaderValue(v) {
  const s = String(v === undefined || v === null ? "" : v).trim();
  if (!s || s.length > 32) return false;
  if (!/^[A-Za-z0-9_.:-]+$/.test(s)) return false;
  if (/^[0-9a-f]{16,}$/i.test(s)) return false;
  if (new RegExp("^ey[A-Za-z0-9_-]{5,}[.]").test(s)) return false;
  return true;
}

/**
 * 判断一条抓包记录是不是「接口请求」（而不是图片 / 脚本 / 样式）。
 *
 * 两点都是实战踩出来的：
 *
 *   1. Chrome 的 HAR 把 _resourceType 放在 **entry 顶层**，不在 request 里；
 *      读错位置会把所有 XHR 当成静态资源丢掉（学习通那次只留下 6 条就是这个问题）。
 *   2. 有的接口返回 **HTML 片段**而不是 JSON（学习通 courselistdata 就是），
 *      不能因为 mimeType 是 text/html 就当静态资源——
 *      判据是「请求类型」，不是「响应类型」。
 *
 * @param {object} e 抓包条目
 * @returns {boolean} 是否接口请求
 */
export function isApiEntry(e) {
  const rt = String((e && e._resourceType) || "");
  if (rt && rt !== "xhr" && rt !== "fetch") return false;
  const u = String((e && e.url) || "");
  if (ASSET_EXT.test(u.split("?")[0])) return false;
  return true;
}

/**
 * 从 HTML 片段里抽「隐藏字段」。
 *
 * 学习通这类老平台的接口返回的是 HTML 片段而不是 JSON，
 * 关键 id 藏在 hidden input 里（courseId / clazzId / personId …）。
 * 这里只抽字段名和值，不做任何猜测。
 * @param {string} html HTML 文本
 * @returns {object} 字段名 → 值
 */
export function parseHtmlFields(html) {
  const out = {};
  const s = String(html || "");
  if (!s || s.indexOf("<") < 0) return out;
  const re = /<input[^>]*>/gi;
  let m = re.exec(s);
  while (m) {
    const tag = m[0];
    const nm = /\bname\s*=\s*["']?([^"'\s>]+)/i.exec(tag);
    const vl = /\bvalue\s*=\s*["']([^"']*)["']/i.exec(tag);
    const id = /\bid\s*=\s*["']([^"']+)["']/i.exec(tag);
    const key = nm ? nm[1] : (id ? id[1] : null);
    if (key && vl && !out[key]) out[key] = vl[1];
    m = re.exec(s);
  }
  return out;
}

/**
 * 汇总「有辨识度且不敏感」的请求头，作为侦测证据。
 * @param {object[]} entries 条目
 * @returns {object} 头名 → 取值
 */
export function collectHeaderEvidence(entries) {
  const out = {};
  for (const e of entries || []) {
    const hs = e._headers || {};
    for (const k of Object.keys(hs)) {
      const name = String(k).toLowerCase();
      if (isSecretHeader(name) || BORING_HEADER.test(name)) continue;
      if (!safeHeaderValue(hs[k])) continue;
      out[name] = String(hs[k]).trim();
    }
  }
  return out;
}

/**
 * 解析请求 / 响应体文本：能当 JSON 就当 JSON，能当表单就当表单，都不像就丢掉。
 * @param {string} text 原文
 * @param {string} [mime] MIME 类型
 * @returns {object|null} 解析结果
 */
export function parseBodyText(text, mime) {
  if (text === undefined || text === null) return null;
  const s = String(text).trim();
  if (!s) return null;
  if (s[0] === "{" || s[0] === "[") {
    try { return JSON.parse(s); } catch (e) { /* 不是 JSON */ }
  }
  const m = String(mime || "");
  // HTML 片段：判据是「能不能抽出 hidden 字段」，不只看 mime
  // （学习通的 courselistdata 返回 text/html，抽得出 courseId/clazzId 就有用）
  if (s.indexOf("<") >= 0) {
    const fields = parseHtmlFields(s);
    if (Object.keys(fields).length) return fields;
  }
  if (m.indexOf("x-www-form-urlencoded") >= 0 && s.indexOf("=") > 0) {
    const out = {};
    for (const pair of s.split("&")) {
      const i = pair.indexOf("=");
      if (i <= 0) continue;
      out[decodeURIComponent(pair.slice(0, i))] = decodeURIComponent(pair.slice(i + 1).replace(/\+/g, " "));
    }
    return Object.keys(out).length ? out : null;
  }
  return null;
}

/**
 * HAR 的响应体可能是 base64 编码的。
 * @param {object} content HAR content 节点
 * @returns {string} 明文
 */
export function decodeHarContent(content) {
  if (!content) return "";
  const text = String(content.text === undefined || content.text === null ? "" : content.text);
  if (String(content.encoding || "").toLowerCase() === "base64" && text) {
    try { return Buffer.from(text, "base64").toString("utf8"); } catch (e) { return ""; }
  }
  return text;
}

/**
 * 判断是不是标准 HAR。
 * @param {*} raw 解析后的 JSON
 * @returns {boolean} 是否 HAR
 */
export function looksLikeHar(raw) {
  return !!(raw && typeof raw === "object" && !Array.isArray(raw) && raw.log && Array.isArray(raw.log.entries));
}

/**
 * HAR → 简化条目。
 * @param {object} har HAR 对象
 * @returns {object[]} 简化条目
 */
export function harToEntries(har) {
  const list = (har && har.log && Array.isArray(har.log.entries)) ? har.log.entries : [];
  const out = [];
  for (const e of list) {
    const req = e.request || {};
    const res = e.response || {};
    const url = String(req.url || "");
    if (!url) continue;
    let t = 0;
    const parsed = Date.parse(String(e.startedDateTime || ""));
    if (!Number.isNaN(parsed)) t = parsed;
    const headers = {};
    for (const h of (Array.isArray(req.headers) ? req.headers : [])) {
      const n = String(h && h.name ? h.name : "").toLowerCase();
      if (n) headers[n] = String(h && h.value !== undefined ? h.value : "");
    }
    out.push({
      t: t,
      method: String(req.method || "GET").toUpperCase(),
      url: url,
      status: Number(res.status || 0),
      reqBody: parseBodyText(req.postData ? req.postData.text : "", String((req.postData && req.postData.mimeType) || "")),
      resBody: parseBodyText(decodeHarContent(res.content), String((res.content && res.content.mimeType) || "")),
      _headers: headers,
      _resourceType: String(e._resourceType || ""),
      _mimeType: String((res.content && res.content.mimeType) || "")
    });
  }
  return out;
}

/**
 * 统一入口：把任意输入变成简化条目数组（静态资源已剔除）。
 * @param {*} raw 解析后的 JSON
 * @returns {{entries:object[], format:string, dropped:number}} 条目、格式、丢弃数
 */
export function normalizeCapture(raw) {
  let entries = [];
  let format = "unknown";
  if (looksLikeHar(raw)) {
    entries = harToEntries(raw);
    format = "har";
  } else if (Array.isArray(raw)) {
    entries = raw;
    format = "json-array";
  } else if (raw && Array.isArray(raw.entries)) {
    entries = raw.entries;
    format = "json-entries";
  }
  const kept = entries.filter(isApiEntry);
  return {
    entries: kept.length ? kept : entries,
    format: format,
    dropped: entries.length - (kept.length ? kept.length : entries.length)
  };
}

/**
 * 读一份抓包文件并归一化。
 * @param {string} filePath 抓包文件路径（HAR 或简化 JSON）
 * @returns {{entries:object[], format:string, dropped:number}} 归一化结果
 */
export function readCapture(filePath) {
  const raw = JSON.parse(fs.readFileSync(filePath, "utf8"));
  return normalizeCapture(raw);
}

/**
 * 从抓包条目里抽取「平台指纹」证据。
 * @param {object[]} entries 条目
 * @returns {{host:string, hosts:string[], apiPaths:string[], headers:object, urls:string[]}} 证据
 */
/**
 * 从抓包条目里抽取「平台指纹」证据。
 *
 * **URL 一律剥掉 query**：query 里常有 token / 学号，
 * 证据是要进公开仓库的，不能带凭据。
 * @param {object[]} entries 条目
 * @returns {{host:string, topHost:string, hosts:string[], apiPaths:string[], headers:object, urls:string[]}} 证据
 */
export function evidenceFromEntries(entries) {
  const hostCount = new Map();
  const apiPaths = new Set();
  const urls = [];
  for (const e of entries || []) {
    let u = null;
    try { u = new URL(e.url); } catch (err) { continue; }
    hostCount.set(u.host, (hostCount.get(u.host) || 0) + 1);
    urls.push(u.origin + u.pathname);
    const p = pathOf(e.url);
    const seg = p.split("/").filter(Boolean)[0];
    if (seg) apiPaths.add("/" + seg + "/");
  }
  const list = Array.from(hostCount.keys());
  let topHost = "";
  let topN = -1;
  for (const [h, n] of hostCount) {
    if (n > topN) { topN = n; topHost = h; }
  }
  return {
    host: topHost,
    topHost: topHost,
    hosts: list,
    apiPaths: Array.from(apiPaths),
    headers: collectHeaderEvidence(entries),
    urls: urls
  };
}



/**
 * 主流程：从抓包记录生成配方草稿。
 * @param {string} capturePath 抓包文件路径（HAR 或简化 JSON）
 * @param {string} [outPath] 输出配方路径
 * @param {object} [opts] 选项：id / name / family
 * @returns {object} 生成的配方草稿
 */
export function buildDraft(capturePath, outPath, opts) {
  const raw = JSON.parse(fs.readFileSync(capturePath, "utf8"));
  return buildDraftFrom(raw, outPath, opts);
}

/**
 * 从已解析的抓包数据生成配方草稿。
 * @param {*} raw 解析后的 JSON
 * @param {string} [outPath] 输出配方路径
 * @param {object} [opts] 选项：id / name / family
 * @returns {object} 生成的配方草稿
 */
export function buildDraftFrom(raw, outPath, opts) {
  const o = opts || {};
  const norm = normalizeCapture(raw);
  const entries = norm.entries;
  const hosts = new Set();
  const pathPrefixes = new Set();
  const endpoints = {};
  const fields = { stem: [], answer: [], options: [] };
  const times = [];

  for (const e of entries) {
    let u = null;
    try { u = new URL(e.url); } catch (err) { continue; }
    hosts.add(u.host);
    const p = pathOf(e.url);
    const seg = p.split("/").filter(Boolean)[0];
    if (seg) pathPrefixes.add("/" + seg + "/");
    times.push(Number(e.t) || 0);

    const method = (e.method || "GET").toUpperCase();
    const res = e.resBody;
    const g = guessFields(res);
    for (const k of g.stem) if (fields.stem.indexOf(k) < 0) fields.stem.push(k);
    for (const k of g.answer) if (fields.answer.indexOf(k) < 0) fields.answer.push(k);
    for (const k of g.options) if (fields.options.indexOf(k) < 0) fields.options.push(k);

    const isWrite = method !== "GET";
    const looksLikeQuestions = g.stem.length > 0 || g.options.length > 0;
    let slot = null;
    // 顺序要紧：进度 / 心跳类要先排除，否则「finishRate」会被当成提交。
    if (isWrite && /progress|finish|rate|heartbeat|history/i.test(p)) slot = "pushProgress";
    else if (!isWrite && /progress|status|record|score|history/i.test(p)) slot = "readProgress";
    else if (isWrite && /submit|answer|save|handin|commit|work|exam|quiz|paper/i.test(p)) slot = "submitAnswer";
    else if (!isWrite && looksLikeQuestions) slot = "fetchBank";
    else if (isWrite && looksLikeQuestions) slot = "submitAnswer";
    if (!slot) continue;

    // 草稿的 path **只取路径、不取 query**（不泄密契约，见本模块开头）。
    // 但参数名要单独记下来 —— 用户靠它才知道这条端点要填哪些变量。
    const tpl = templatize(p);
    const params = [];
    try {
      for (const [k] of new URL(e.url).searchParams.entries()) {
        if (params.indexOf(k) < 0) params.push(k);
      }
    } catch (err) { /* 地址解析不了就当没有参数 */ }
    const prev = endpoints[slot];
    if (!prev || prev.path.length < tpl.length) {
      endpoints[slot] = {
        method: method,
        path: tpl,
        params: params,
        expect: {
          listIn: g.list.slice(0, 3),
          okIn: ["success", "code", "result"].filter((k) => res && typeof res === "object" && k in res)
        },
        _status: e.status,
        _hits: (prev ? prev._hits : 0) + 1
      };
    } else {
      prev._hits += 1;
      if (!prev.params) prev.params = [];
      for (const k of params) if (prev.params.indexOf(k) < 0) prev.params.push(k);
    }
  }

  times.sort((a, b) => a - b);
  const diffs = [];
  for (let i = 1; i < times.length; i++) {
    const d = (times[i] - times[i - 1]) / 1000;
    if (d > 0 && d < 600) diffs.push(d);
  }
  diffs.sort((a, b) => a - b);
  const median = diffs.length ? diffs[Math.floor(diffs.length / 2)] : null;

  const src = norm.format === "har" ? "HAR" : "JSON";
  const dropped = norm.dropped ? "，已剔除 " + norm.dropped + " 条静态资源" : "";
  const draft = {
    id: o.id || path.basename(outPath || "draft.json", ".json"),
    name: o.name || "TODO 平台名",
    family: o.family || "unknown",
    confidence: "low",
    verifiedAt: new Date().toISOString().slice(0, 10),
    note: "自动生成的草稿（来源 " + src + "，保留 " + entries.length + " 条接口请求" + dropped + "）：端点与字段来自抓包，尚未人工确认。TODO 项必须人工核对后才能用。",
    evidence: {
      hosts: Array.from(hosts),
      hostSuffixes: [],
      pathPrefixes: Array.from(pathPrefixes),
      storageKeys: [],
      globals: [],
      headers: collectHeaderEvidence(entries)
    },
    auth: { mode: "TODO", captcha: "TODO", cookieScope: "TODO" },
    endpoints: endpoints,
    fieldMap: {
      stem: fields.stem,
      answer: fields.answer,
      options: fields.options,
      kind: []
    },
    cadence: {
      heartbeatSeconds: median ? Math.round(median) : null,
      incrementSeconds: null,
      backoffMs: [1000, 2000, 4000],
      maxConcurrent: 1,
      knownTraps: []
    },
    video: { statusEndpoint: "", mode: "TODO", verified: false }
  };

  if (outPath) {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify(draft, null, 2) + "\n", "utf8");
  }
  return draft;
}
