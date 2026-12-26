
/**
 * 学习进度回读 —— 配方驱动的通用实现。
 *
 * 设计原则（和整个项目一致）：**差异是数据，不是代码**。
 * 端点、解析方式、需要的变量、Referer 全都写在配方里；
 * 这里只提供「填变量 → 取会话 → 发请求 → 按配方声明的方式解析」这条通用链路。
 *
 * 当前实现的解析器：
 *   mArg  页面把 JSON 对象字面量内联进 HTML（学习通：章节卡片接口）
 *   json  响应本身就是 JSON
 *
 * @module lib/progress
 */
import { connectCdp } from "./cdp.mjs";
import { renderPath, pendingVars } from "./probe.mjs";
import { readVideoProgress } from "./video-progress.mjs";
import {
  captureSpec,
  matchRole,
  parseCaptured,
  joinProgress,
} from "./zhihuishu-progress.mjs";

/**
 * 变量别名：同一个东西在不同配方里可能叫 classId / clazzId、
 * knowledgeId / chapterId。回读时两种写法都认，省得用户猜。
 * @type {Record<string,string[]>}
 */
export const VAR_ALIASES = {
  classId: ["classId", "clazzId"],
  clazzId: ["clazzId", "classId"],
  knowledgeId: ["knowledgeId", "chapterId"],
  chapterId: ["chapterId", "knowledgeId"],
  courseId: ["courseId"],
  cpi: ["cpi"],
};

/**
 * 把别名展开成完整变量表。
 *
 * @param {object} vars 原始变量表
 * @returns {object} 补齐别名后的变量表
 */
export function resolveVars(vars) {
  const src = vars || {};
  const out = Object.assign({}, src);
  for (const key of Object.keys(VAR_ALIASES)) {
    if (out[key] !== undefined) continue;
    for (const alt of VAR_ALIASES[key]) {
      if (src[alt] !== undefined) { out[key] = src[alt]; break; }
    }
  }
  return out;
}

/**
 * 从配方里找出回读端点。
 *
 * @param {object} recipe 配方
 * @returns {{url:string, endpoint:string, parser:string, referer:string}|null}
 */
export function readbackSpec(recipe) {
  const v = (recipe && recipe.video) || {};
  // 抓包模式：请求体是平台加密的（secretStr），我们不自己拼 —— 让平台自己发。
  const cap = captureSpec(recipe);
  if (cap) {
    return {
      mode: "capture",
      url: cap.pageUrl,
      parser: v.readbackParser || "zhihuishu",
      referer: v.readbackReferer || "",
      capture: cap,
    };
  }
  const endpoint = v.readbackEndpoint
    || (recipe && recipe.endpoints && recipe.endpoints.readVideoProgress
      ? recipe.endpoints.readVideoProgress.path : "");
  if (!endpoint) return null;
  return {
    mode: "request",
    url: endpoint,
    parser: v.readbackParser || "mArg",
    referer: v.readbackReferer || "",
  };
}

/**
 * 算出这次该请求哪个地址、还缺哪些变量。
 *
 * **变量没填满就不发请求** —— 否则打出去的必然是 404，
 * 而「端点不存在」这个结论是错的（和 classcope check 同一条纪律）。
 *
 * @param {object} recipe 配方
 * @param {object} [vars] 变量表
 * @returns {{ok:boolean, url:string, missing:string[], parser:string, referer:string, reason:string}}
 */
export function planReadback(recipe, vars) {
  const spec = readbackSpec(recipe);
  if (!spec) {
    return { ok: false, url: "", missing: [], parser: "", referer: "", mode: "",
      reason: "这个配方里没有回读端点（video.readbackEndpoint）" };
  }
  const rv = resolveVars(vars);
  const missing = pendingVars(spec.url, rv);
  const referer = spec.referer ? renderPath(spec.referer, rv) : "";
  if (missing.length) {
    return { ok: false, url: "", missing: missing, parser: spec.parser, referer: referer,
      mode: spec.mode || "request",
      reason: "变量没填满：缺 " + missing.map((m) => "--var " + m + "=<值>").join(" ") };
  }
  return {
    ok: true,
    url: renderPath(spec.url, rv),
    missing: [],
    parser: spec.parser,
    referer: referer,
    mode: spec.mode || "request",
    reason: "",
  };
}

/**
 * 从浏览器里取会话 cookie（已登录的页面才有）。
 *
 * 为什么不走命令行：cookie 属于凭据，**不进命令行、不进日志、不落盘**。
 *
 * @param {object} [opts] 选项
 * @param {number} [opts.port] 调试端口
 * @param {string} [opts.match] url 子串，用来挑标签页
 * @param {string} [opts.domain] 只取这个域名后缀的 cookie
 * @returns {Promise<string>} cookie 串
 */
export async function cookiesFromCdp(opts) {
  const o = opts || {};
  const cdp = await connectCdp({ port: Number(o.port || 9222), match: o.match, network: false });
  try {
    const r = await cdp.send("Network.getAllCookies");
    // 匹配方向别搞反：cookie 的 domain 是「它适用于哪些主机」，
    // 父域 cookie（.chaoxing.com）**适用**于 mooc1.chaoxing.com。
    // 反过来写会把登录态全滤掉 —— 症状是「请求成功但拿不到内容」。
    const host = o.domain ? String(o.domain).replace(/^\./, "").toLowerCase() : "";
    const jar = (r.cookies || [])
      .filter((c) => {
        if (!host) return true;
        const d = String(c.domain || "").replace(/^\./, "").toLowerCase();
        return host === d || host.endsWith("." + d);
      })
      .map((c) => c.name + "=" + c.value);
    return jar.join("; ");
  } finally {
    cdp.close();
  }
}

/**
 * 按配方声明的解析器把响应体解析成进度条目。
 *
 * @param {string} body 响应体
 * @param {string} parser 解析器名
 * @returns {{items:Array<object>, note:string}}
 */
export function parseReadback(body, parser) {
  const text = String(body || "");
  if (parser === "zhihuishu" || parser === "zhihuishuLessons") {
    const role = parser === "zhihuishu" ? "study" : "lessons";
    const v = parseCaptured(text, role);
    const items = Array.isArray(v) ? v : Object.keys(v).map((k) => v[k]);
    return { items: items, note: items.length ? "" : "响应里没找到 " + role + " 数据" };
  }
  if (parser === "json") {
    let j = null;
    try { j = JSON.parse(text); } catch (e) { return { items: [], note: "响应不是合法 JSON" }; }
    const arr = Array.isArray(j) ? j
      : (Array.isArray(j && j.data) ? j.data
        : (Array.isArray(j && j.list) ? j.list
          : (Array.isArray(j && j.rows) ? j.rows : [])));
    return { items: arr, note: arr.length ? "" : "JSON 里没找到数组" };
  }
  const items = readVideoProgress(text);
  return {
    items: items,
    note: items.length ? "" : "响应里没找到 mArg（或这个配方不适用 mArg 解析）",
  };
}

/**
 * 执行一次回读。
 *
 * @param {object} recipe 配方
 * @param {object} [opts] 选项
 * @param {object} [opts.vars] 变量表
 * @param {string} [opts.cookies] 会话 cookie
 * @param {Function} [opts.fetchImpl] 自定义 fetch（测试用）
 * @param {string} [opts.userAgent] UA
 * @returns {Promise<object>} 结果
 */
export async function readProgress(recipe, opts) {
  const o = opts || {};
  const plan = planReadback(recipe, o.vars);
  if (!plan.ok) {
    return { ok: false, status: 0, items: [], url: "", missing: plan.missing,
      parser: plan.parser, reason: plan.reason, note: "" };
  }
  const headers = {
    "User-Agent": o.userAgent || "Mozilla/5.0 (compatible; classcope/0.1)",
    "Accept": "*/*",
  };
  if (o.cookies) headers.Cookie = o.cookies;
  if (plan.referer) headers.Referer = plan.referer;

  // 防缓存：实测不加 &_dc 会读到旧值
  const url = plan.url + (plan.url.indexOf("?") >= 0 ? "&" : "?") + "_dc=" + Date.now();
  const doFetch = o.fetchImpl || fetch;
  let res = null;
  try {
    res = await doFetch(url, { headers: headers });
  } catch (e) {
    return { ok: false, status: 0, items: [], url: url, missing: [],
      parser: plan.parser, reason: "请求失败：" + ((e && e.message) || e), note: "" };
  }
  const body = await res.text();
  const parsed = parseReadback(body, plan.parser);
  return {
    ok: true,
    status: Number(res.status || 0),
    items: parsed.items,
    url: url,
    missing: [],
    parser: plan.parser,
    reason: "",
    note: parsed.note,
    bodyLength: body.length,
  };
}

/**
 * 取 URL 里的主机名。
 * @param {string} u URL
 * @returns {string} 主机名
 */
export function hostOf(u) {
  try { return new URL(String(u)).hostname; } catch (e) { return ""; }
}

/**
 * 从标签页列表里挑一个「与目标同源」的页面。
 *
 * 为什么强调同源：跨源 fetch 会被 CORS 拦掉，响应体读不到。
 * 同源页面里发请求，浏览器会自己带上这个 profile 的 cookie ——
 * 这比在 Node 侧导出 cookie 可靠得多（实测踩过：浏览器有多个 profile，
 * 挑错标签页就会拿到另一个 profile 的 cookie，症状是「请求成功但内容是登录页」）。
 *
 * @param {Array<object>} pages CDP /json/list 的页面数组
 * @param {string} host 目标主机名
 * @returns {object|null} 选中的页面
 */
export function pickPage(pages, host) {
  const list = (pages || []).filter((p) => p && p.type === "page");
  const h = String(host || "").toLowerCase();
  if (!h) return list[0] || null;
  return list.find((p) => hostOf(p.url).toLowerCase() === h)
    || list.find((p) => String(p.url || "").indexOf("." + h) >= 0)
    || null;
}

/**
 * 判断响应是不是登录页。
 *
 * @param {string} text 响应体
 * @returns {boolean}
 */
export function looksLikeLoginPage(text) {
  const t = String(text || "");
  if (t.indexOf('{"hiddenConfig"') >= 0) return false;
  if (/login\.zhihuishu\.com/.test(t) && /登录中心/.test(t)) return true;
  return /passport2\.chaoxing\.com/.test(t) && (/用户登录/.test(t) || /fanyalogin/.test(t));
}

/**
 * 让浏览器页面自己去请求目标地址（同源），把响应体带回来。
 *
 * @param {object} opts 选项
 * @param {number} opts.port 调试端口
 * @param {string} opts.url 目标地址
 * @param {string} opts.host 目标主机名
 * @param {string} [opts.referer] Referer
 * @returns {Promise<{ok:boolean, status:number, text:string, reason:string, pageUrl:string}>}
 */
export async function fetchInPage(opts) {
  const o = opts || {};
  const port = Number(o.port || 9222);
  const base = "http://127.0.0.1:" + port;
  let pages = [];
  try {
    const r = await fetch(base + "/json/list");
    pages = await r.json();
  } catch (e) {
    return { ok: false, status: 0, text: "", reason: "连不上 127.0.0.1:" + port + "（浏览器没带 --remote-debugging-port=" + port + " 启动？）", pageUrl: "" };
  }
  const target = pickPage(pages, o.host);
  if (!target) {
    return { ok: false, status: 0, text: "", reason: "浏览器里没有 " + (o.host || "目标站点") + " 的页面 —— 先在该站点打开一个标签页再试", pageUrl: "" };
  }
  const cdp = await connectCdp({ port: port, targetId: String(target.id) });
  try {
    const expr = "(async () => {"
      + " const r = await fetch(" + JSON.stringify(String(o.url)) + ", { credentials: 'include' });"
      + " const t = await r.text();"
      + " return { status: r.status, text: t, title: document.title, href: location.href };"
      + " })()";
    const res = await cdp.send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }, 30000);
    const v = res && res.result ? res.result.value : null;
    if (!v) return { ok: false, status: 0, text: "", reason: "页面里没跑出结果（页面可能被弹窗挡住了）", pageUrl: String(target.url || "") };
    return { ok: true, status: Number(v.status || 0), text: String(v.text || ""), reason: "", pageUrl: String(v.href || target.url || "") };
  } catch (e) {
    return { ok: false, status: 0, text: "", reason: "页面内请求失败：" + ((e && e.message) || e), pageUrl: String(target.url || "") };
  } finally {
    cdp.close();
  }
}

/**
 * 旁听平台自己的回读请求（智慧树模式）。
 *
 * 为什么不像学习通那样自己发：智慧树的请求体是 secretStr 加密的，密钥跟着会话走，
 * 自己拼必然失败。改成「让平台自己发，我们只解析响应」—— 这条纪律是学习通那边定的：
 * 优先点页面，而不是自己构造请求。
 *
 * @param {object} recipe 配方
 * @param {object} [opts]
 * @param {object} [opts.vars] 变量表
 * @param {number} [opts.port] 调试端口
 * @returns {Promise<object>} 与 readProgress 同构的结果
 */
export async function readProgressByCapture(recipe, opts) {
  const o = opts || {};
  const spec = captureSpec(recipe);
  if (!spec) {
    return { ok: false, status: 0, items: [], url: "", missing: [], parser: "",
      reason: "这个配方里没有回读抓包配置（video.readbackCapture）", note: "" };
  }
  const rv = resolveVars(o.vars);
  const missing = pendingVars(spec.pageUrl, rv);
  if (missing.length) {
    return { ok: false, status: 0, items: [], url: "", missing: missing, parser: "capture",
      reason: "变量没填满：缺 " + missing.map((m) => "--var " + m + "=<值>").join(" "), note: "" };
  }
  const pageUrl = renderPath(spec.pageUrl, rv);
  const host = hostOf(pageUrl);
  const port = Number(o.port || 9333);
  const base = "http://127.0.0.1:" + port;
  let pages = [];
  try {
    const r = await fetch(base + "/json/list");
    pages = await r.json();
  } catch (e) {
    return { ok: false, status: 0, items: [], url: pageUrl, missing: [], parser: "capture",
      reason: "连不上 127.0.0.1:" + port + "（浏览器没带 --remote-debugging-port=" + port + " 启动？）",
      note: "", pageUrl: "" };
  }
  const target = pickPage(pages, host);
  if (!target) {
    return { ok: false, status: 0, items: [], url: pageUrl, missing: [], parser: "capture",
      reason: "浏览器里没有 " + host + " 的页面 —— 先在课程页打开一个标签页再试",
      note: "", pageUrl: "" };
  }
  const cdp = await connectCdp({ port: port, targetId: String(target.id) });
  const bodies = {};
  const statuses = {};
  const seen = {};
  const pending = [];

  // URL 命中哪个模式 → 归到哪个 role（第一个命中的说了算）
  const roleOf = (u) => matchRole(spec.patterns, u);

  /**
   * 取响应体。
   *
   * **必须等 Network.loadingFinished 之后再调** —— 在 responseReceived 里
   * 直接取会拿到 "No data found for resource with given identifier"。
   * 那是竞态（响应还没落定），**不是端点不存在**（实测踩过，误判过一次）。
   */
  const grab = (role, requestId) => {
    if (!requestId) return;
    pending.push(cdp.send("Network.getResponseBody", { requestId: requestId })
      .then((r) => {
        const body = String((r && r.body) || "");
        if (body) bodies[role] = body;
      })
      .catch(() => { /* 取不到就留空，稍后按 requestId 重试 */ }));
  };

  try {
    cdp.on("Network.responseReceived", (p) => {
      const u = String((p.response && p.response.url) || "");
      const role = roleOf(u);
      if (!role || seen[role]) return;
      seen[role] = { requestId: String(p.requestId || ""), url: u };
      statuses[role] = Number((p.response && p.response.status) || 0);
    });
    cdp.on("Network.loadingFinished", (p) => {
      const rid = String(p.requestId || "");
      for (const role of Object.keys(seen)) {
        if (seen[role].requestId === rid && !bodies[role]) grab(role, rid);
      }
    });
    if (spec.trigger === "reload") {
      await cdp.send("Page.reload", { ignoreCache: false });
    }
    const deadline = Date.now() + spec.timeoutSeconds * 1000;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 400));
      if (spec.patterns.every((p) => bodies[p.role])) break;
    }
    // 兜底：没等到 loadingFinished 的（比如走了缓存），按 requestId 再补取一次
    for (const pat of spec.patterns) {
      if (!bodies[pat.role] && seen[pat.role]) grab(pat.role, seen[pat.role].requestId);
    }
    await Promise.all(pending);
    const missingRoles = spec.patterns.filter((p) => !bodies[p.role]).map((p) => p.role);
    const study = parseCaptured(bodies.study || "", "study");
    const lessons = parseCaptured(bodies.lessons || "", "lessons");
    const items = joinProgress(study, lessons, {
      thresholdPercent: (recipe && recipe.video && recipe.video.passThresholdPercent) || 0,
    });
    let href = pageUrl;
    try {
      const ev = await cdp.send("Runtime.evaluate", { expression: "location.href", returnByValue: true });
      href = String((ev.result && ev.result.value) || pageUrl);
    } catch (e) { /* 页面可能正在跳转，拿不到就沿用原地址 */ }
    const status = statuses.study || statuses.lessons || 0;
    return {
      ok: true,
      status: status,
      items: items,
      url: pageUrl,
      missing: [],
      parser: "zhihuishu",
      reason: "",
      note: items.length ? ""
        : (missingRoles.length
          ? "没抓到 " + missingRoles.join("/") + " 的响应体（页面可能没登录、或者接口名变了）"
          : "响应抓到了，但没解析出课时"),
      loginPage: /login\.zhihuishu\.com/.test(href),
      pageUrl: href,
      bodyLength: Object.keys(bodies).map((k) => bodies[k].length).reduce((a, b) => a + b, 0),
    };
  } finally {
    cdp.close();
  }
}


/**
 * 借浏览器的登录态做一次回读（页面自己发请求）。
 *
 * @param {object} recipe 配方
 * @param {object} [opts] 选项
 * @param {object} [opts.vars] 变量表
 * @param {number} [opts.port] 调试端口
 * @returns {Promise<object>} 与 readProgress 同构的结果
 */
export async function readProgressInBrowser(recipe, opts) {
  const o = opts || {};
  const plan = planReadback(recipe, o.vars);
  if (!plan.ok) {
    return { ok: false, status: 0, items: [], url: "", missing: plan.missing,
      parser: plan.parser, reason: plan.reason, note: "" };
  }
  if (plan.mode === "capture") {
    return readProgressByCapture(recipe, { vars: o.vars, port: o.port });
  }
  const url = plan.url + (plan.url.indexOf("?") >= 0 ? "&" : "?") + "_dc=" + Date.now();
  const got = await fetchInPage({ port: Number(o.port || 9222), url: url, host: hostOf(plan.url) });
  if (!got.ok) {
    return { ok: false, status: 0, items: [], url: url, missing: [], parser: plan.parser,
      reason: got.reason, note: "", pageUrl: got.pageUrl };
  }
  const parsed = parseReadback(got.text, plan.parser);
  const login = looksLikeLoginPage(got.text);
  return {
    ok: true,
    status: got.status,
    items: parsed.items,
    url: url,
    missing: [],
    parser: plan.parser,
    reason: "",
    note: parsed.note,
    loginPage: login,
    pageUrl: got.pageUrl,
    bodyLength: got.text.length,
  };
}
