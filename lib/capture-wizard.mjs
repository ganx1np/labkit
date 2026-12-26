
/**
 * 抓包交互向导。
 *
 * 这个模块回答一个很具体的问题：
 * **「我不会抓包，能不能一步步教我？」**
 *
 * 它做的事：
 *   1. 接上你的浏览器（只读观察，不替你操作）；
 *   2. 按「登录 → 首页 → 列表 → 考试 → 保存」一步一步提示你该点什么；
 *   3. 边提示边收请求，命中信号就往下走；
 *   4. 收网后把请求变成**配方草稿 + 人工确认清单**。
 *
 * 三条自我约束：
 *
 *   - **不替你操作**：所有点击都由你在浏览器里完成 —— 人机验证当然也得你来；
 *   - **不记凭据**：请求头里的 Cookie / Authorization / token 一律丢弃，
 *     URL 只保留路径与**参数名**（参数值永远是 {{var}} 占位）；
 *   - **不猜**：认不出来的端点、字段一律留空并进「人工确认清单」，
 *     草稿的 confidence 永远是 low，verified 永远是 false。
 *
 * @module lib/capture-wizard
 */
import fs from "node:fs";
import path from "node:path";
import { connectCdp, openCdpTab } from "./cdp.mjs";
import { buildDraftFrom, isApiEntry, parseBodyText, templatizeEndpoint, pathOf } from "./capture.mjs";

/**
 * 向导的步骤表（数据，不是代码）。
 *
 * 每一步的 signal 是一个**信号**：这一步抓到了匹配的请求，就说明你做到位了。
 * 信号只看**这一步之内**新抓到的请求，不会被前面的步骤误触发。
 *
 * @type {Array<object>}
 */
export const WIZARD_STEPS = [
  {
    id: "w1",
    title: "接上浏览器",
    prompt: "已连接。下面这个标签页就是被观察的对象 —— 你在它里面的一切操作我都会看见。",
    signal: null,
    auto: true
  },
  {
    id: "w2",
    title: "登录（你来做）",
    prompt: "请在浏览器里手工登录。**人机验证（滑块 / 图形验证码 / 扫码）必须你自己过** —— 工具不绕过人机验证，也不会替你登录。",
    signal: /(login|signin|signIn|logon|passport|\/auth|sso|oauth)/i,
    hint: "看到登录请求就算这一步过了"
  },
  {
    id: "w3",
    title: "打开首页 / 课程列表",
    prompt: "请点开平台首页或课程列表页，让页面把课程、章节列表拉下来。",
    signal: /(courselist|catalog|course|mycourse|chapter|lesson)/i,
    hint: "看到列表类请求就算过了"
  },
  {
    id: "w4",
    title: "进入一场考试 / 测验",
    prompt: "请点进任意一场考试或测验，直到屏幕上出现题目。**这一步最重要** —— 题面通常就藏在这个请求的响应里。",
    signal: /(exam|quiz|paper|question|answer|test|survey)/i,
    hint: "看到带题面的请求就算过了"
  },
  {
    id: "w5",
    title: "作答并保存一次（可选）",
    prompt: "如果你愿意：随便作答一题，点一次「保存 / 暂存」。**这一步会真的写平台**（写的是你自己账号的一份记录）。不愿意就直接回车跳过。",
    signal: /(submit|save|handin|handIn|commit|tempSave|collect)/i,
    hint: "看到写入类请求就算过了；跳过也没关系"
  }
];

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

/**
 * 起一个「只读观察」的请求收集器。
 *
 * 它订阅 Network 域的三个事件：请求发起、收到响应、响应体下载完成。
 * 响应体要等 loadingFinished 才能取（过早取会报 "No resource with given identifier"）。
 *
 * @param {object} cdp CDP 连接
 * @returns {{entries:object[], drain:Function, api:Function}} 收集器
 */
export function createWatcher(cdp) {
  const entries = [];
  const byId = new Map();
  const pending = [];

  cdp.on("Network.requestWillBeSent", (params) => {
    const req = (params && params.request) || {};
    const headers = {};
    for (const k of Object.keys(req.headers || {})) {
      headers[String(k).toLowerCase()] = String(req.headers[k]);
    }
    const rec = {
      requestId: String(params.requestId || ""),
      t: Date.now(),
      method: String(req.method || "GET").toUpperCase(),
      url: String(req.url || ""),
      status: 0,
      reqBody: parseBodyText(req.postData || "", headers["content-type"] || ""),
      resBody: null,
      _headers: headers,
      _resourceType: String(params.type || "").toLowerCase(),
      _mimeType: ""
    };
    byId.set(rec.requestId, rec);
    entries.push(rec);
  });

  cdp.on("Network.responseReceived", (params) => {
    const rec = byId.get(String(params.requestId || ""));
    const res = (params && params.response) || {};
    if (!rec) return;
    rec.status = Number(res.status || 0);
    rec._mimeType = String(res.mimeType || "");
  });

  cdp.on("Network.loadingFinished", (params) => {
    const id = String(params.requestId || "");
    const rec = byId.get(id);
    if (!rec) return;
    // 只有接口请求才去取响应体：图片 / 脚本的响应体对配方毫无用处，
    // 而每次多取一个响应体就是多一个可能永远不返回的请求。
    if (!isApiEntry(rec)) return;
    pending.push(
      cdp.send("Network.getResponseBody", { requestId: id }, 5000)
        .then((b) => {
          if (b && b.body !== undefined && b.body !== null) {
            rec.resBody = parseBodyText(String(b.body), rec._mimeType);
          }
        })
        .catch(() => { /* 重定向 / 资源被丢弃 / 超时：拿不到就当没有 */ })
    );
  });

  return {
    entries: entries,
    /**
     * 等所有响应体取完（收网时调用）。
     *
     * **必须有上限**：某些请求（被丢弃的响应体、反复轮询的接口）的
     * getResponseBody 永远不会回来 —— 没有上限的话，向导会在这一步吊死。
     */
    async drain() {
      // 只等**这一批**：等的过程中又冒出来的新轮询请求不再管 ——
      // 那些是尾巴上的心跳，对配方没有价值，却会让收网无限拖下去。
      const batch = pending.splice(0, pending.length);
      if (!batch.length) return;
      await Promise.race([Promise.all(batch), sleep(4000)]);
    },
    /** 只留接口请求（剔除图片 / 脚本 / 文档）。 */
    api() { return entries.filter(isApiEntry); }
  };
}

/**
 * 判断一个步骤的信号是否被命中。
 * @param {object} step 步骤
 * @param {object[]} entries 这一步之内新抓到的条目
 * @returns {boolean} 是否命中
 */
export function matchesSignal(step, entries) {
  if (!step || !step.signal) return false;
  for (const e of entries || []) {
    const u = String(e.url || "");
    const p = pathOf(u);
    if (step.signal.test(u) || step.signal.test(p)) return true;
  }
  return false;
}

/**
 * 把抓到的请求汇总成「路径 → 次数 / 状态」表。
 *
 * 为什么要给全量表而不只给自动归类的槽位：
 * **自动归类会漏**（认不出来的端点一个都不会进槽位），
 * 而漏掉的那些往往正是最有价值的那条。
 *
 * @param {object[]} entries 条目
 * @returns {object[]} 汇总
 */
export function summarizePaths(entries) {
  const map = new Map();
  for (const e of entries || []) {
    let host = "";
    try { host = new URL(e.url).host; } catch (err) { host = "?"; }
    const key = e.method + " " + host + pathOf(e.url);
    const prev = map.get(key);
    if (prev) {
      prev.count++;
      if (!prev.status && e.status) prev.status = e.status;
      if (!prev.template) prev.template = templatizeEndpoint(e.url);
    } else {
      map.set(key, {
        method: e.method,
        host: host,
        path: pathOf(e.url),
        template: templatizeEndpoint(e.url),
        count: 1,
        status: e.status || 0
      });
    }
  }
  return Array.from(map.values()).sort((a, b) => b.count - a.count);
}

/**
 * 生成「人工确认清单」。
 *
 * 草稿最大的价值不是自动填好的部分，而是**明确告诉你哪里还要人来判断**。
 * 这份清单就是草稿的作业单。
 *
 * @param {object} draft 配方草稿
 * @param {object} [opts] 选项
 * @returns {object[]} 清单条目
 */
export function buildChecklist(draft, opts) {
  const o = opts || {};
  const items = [];
  const must = (title, detail) => items.push({ level: "must", title: title, detail: detail });
  const should = (title, detail) => items.push({ level: "should", title: title, detail: detail });

  must("平台身份", "id=" + draft.id + " / name=" + draft.name + " / family=" + draft.family
    + " —— 这三项是猜的，必须改成真实平台名");
  must("置信度", "confidence=" + draft.confidence + " —— 确认每个端点都实测过之后才能升到 mid / high");

  const slots = Object.keys(draft.endpoints || {});
  if (!slots.length) {
    must("一个端点都没归类出来", "自动归类没认出来不等于没有端点 —— 看下面「本次看到的接口路径」表，手工挑几条填进 endpoints");
  }
  for (const s of slots) {
    const e = draft.endpoints[s] || {};
    const ps = (e.params && e.params.length) ? ("（参数：" + e.params.join("、") + "）") : "";
    must("端点 " + s, e.method + " " + e.path + ps
      + " —— verified 还是 false（草稿一律 false）：自己再打一次，确认地址、方法与返回形状");
    if (e.params && e.params.length) {
      must("端点 " + s + " 的参数值", "参数名记下来了，值要自己填（来源：页面 hidden input、列表页 onclick）"
        + " —— 这正是「classcope exam --var」要传的那几个");
    }
    const vars = String(e.path || "").match(/\{\{[^}]+\}\}/g) || [];
    if (vars.length) {
      must("端点 " + s + " 的变量", "路径里有 " + vars.join(" ") + " —— 要换成真实值");
    }
  }

  const fm = draft.fieldMap || {};
  must("题型字段", "kind 候选是空的 —— 平台的题型写法五花八门，数字码是私有约定，别硬编码；优先填 kind_dictText 这类「给人看的名字」");
  if (!fm.stem || !fm.stem.length) {
    must("题干字段", "stem 候选为空 —— 多半是没抓到带题面的那个响应，回去重抓一次考试页");
  }
  must("人机验证", "auth.mode / auth.captcha 还是 TODO —— 有滑块 / 图形验证码就写清楚，并且写明「必须由用户手工通过」");
  should("已知坑", "knownTraps 现在是空的 —— 把这次踩到的坑写下来（哪里会骗你），这是社区最需要的部分");
  should("抓包顺序", "按「登录 → 首页 → 列表 → 考试 → 保存」各点一次，端点链路才完整");
  must("入库前检查", "classcope check <id> --base-url <站点> 确认端点真的存在；再 classcope detect --capture <file> 看像不像已知平台");

  if (o.paths && o.paths.length) {
    should("端点取舍", "本次共看到 " + o.paths.length + " 条接口路径；不相关的（比如统计、埋点、消息轮询）直接删掉");
  }
  return items;
}

/**
 * 跑一次完整向导。
 *
 * @param {object} opts 选项
 * @param {number} [opts.port] 调试端口
 * @param {string} [opts.match] url 子串（挑标签页）
 * @param {boolean} [opts.newTab] 是否新开一个标签页（不动用户正在用的页面）
 * @param {string} [opts.url] 新标签页的初始地址
 * @param {number} [opts.seconds] 总抓包时长（秒）；不给就是交互模式
 * @param {number} [opts.stepTimeoutMs] 交互模式下每步的等待上限
 * @param {string} [opts.out] 草稿输出路径
 * @param {string} [opts.id] 配方 id
 * @param {string} [opts.name] 平台名
 * @param {string} [opts.family] 家族
 * @param {Function} [opts.log] 日志回调
 * @returns {Promise<object>} 向导结果
 */
export async function runWizard(opts) {
  const o = opts || {};
  const log = typeof o.log === "function" ? o.log : function () { };
  const port = Number(o.port || 9222);
  const stepTimeoutMs = Number(o.stepTimeoutMs || 90000);

  let tab = null;
  if (o.newTab) {
    tab = await openCdpTab(port, o.url || "");
    log("已新开标签页：" + (tab && tab.url ? tab.url : "(空白)"));
  }

  const cdp = await connectCdp({
    port: port,
    targetId: tab ? tab.id : undefined,
    match: tab ? undefined : o.match,
    timeoutMs: 60000
  });
  log("已连接：" + cdp.targetUrl);

  // 注意顺序：**先挂监听器，再重载**。
  // 反过来的话，重载触发的请求在监听器挂上之前就发完了，一条都抓不到。
  const watcher = createWatcher(cdp);

  // 新开的标签页在我们接上之前就开始加载了 —— 主文档请求会漏掉。
  // 重新加载一次，整条加载链路（含文档本身）才抓得全。
  //
  // 这里踩过一个坑：**Page.reload 会跟页面自己的加载赛跑** ——
  // 页面还在加载时发重载，Chrome 可能直接忽略，于是整轮一条请求都抓不到。
  // 所以：先等网络域生效 → 重载 → 还没动静就改成重新导航。
  if (tab) {
    await sleep(400);
    try {
      await cdp.send("Page.reload", { ignoreCache: false });
    } catch (e) { /* 忽略，下面还有导航兜底 */ }
    await sleep(1200);
    if (!watcher.entries.length) {
      try {
        await cdp.send("Page.navigate", { url: cdp.targetUrl });
        log("已重新导航，把主文档请求也纳入抓取");
      } catch (e) { /* 实在拿不到就算了 */ }
    } else {
      log("已重载页面，把主文档请求也纳入抓取");
    }
  }
  const steps = [];
  const totalBudget = o.seconds ? Number(o.seconds) * 1000 : 0;
  const t0all = Date.now();
  const perStep = o.seconds
    ? Math.max(1200, Math.floor(totalBudget / WIZARD_STEPS.length))
    : stepTimeoutMs;

  // 交互模式：回车跳过当前步（非 TTY 时自动忽略）
  let enterPressed = false;
  let onEnter = null;
  if (!o.seconds && process.stdin && process.stdin.isTTY) {
    try {
      process.stdin.setEncoding("utf8");
      process.stdin.resume();
      onEnter = () => { enterPressed = true; };
      process.stdin.on("data", onEnter);
    } catch (e) { onEnter = null; }
  }

  try {
    for (const step of WIZARD_STEPS) {
      const mark = watcher.entries.length;
      log("");
      log("── " + step.id + " · " + step.title + " ──");
      log("   " + step.prompt);

      if (step.auto) {
        steps.push({ id: step.id, title: step.title, matched: true, count: watcher.entries.length - mark });
        continue;
      }

      const t0 = Date.now();
      let matched = false;
      while (Date.now() - t0 < perStep) {
        await sleep(250);
        // 信号看**所有**请求（文档跳转也算「你动了」），计数只算接口请求
        if (matchesSignal(step, watcher.entries.slice(mark))) { matched = true; break; }
        if (enterPressed) break;
        if (totalBudget && Date.now() - t0all > totalBudget) break;
      }
      const fresh = watcher.entries.slice(mark);
      const apiFresh = fresh.filter(isApiEntry);
      steps.push({
        id: step.id, title: step.title, matched: matched,
        count: apiFresh.length,
        paths: apiFresh.map((e) => e.method + " " + pathOf(e.url))
      });
      log("   → " + (matched ? "命中信号" : (enterPressed ? "已跳过" : "没等到（超时）"))
        + "，本步抓到 " + apiFresh.length + " 条接口请求（另 " + (fresh.length - apiFresh.length) + " 条非接口）");
    }
  } finally {
    if (onEnter) {
      try { process.stdin.removeListener("data", onEnter); process.stdin.pause(); } catch (e) { /* 忽略 */ }
    }
  }

  await watcher.drain();
  const api = watcher.api();
  const paths = summarizePaths(api);

  const outPath = o.out ? String(o.out) : "";
  const draft = buildDraftFrom({ entries: api }, outPath || null, {
    id: o.id, name: o.name, family: o.family
  });
  const checklist = buildChecklist(draft, { paths: paths });

  try { cdp.close(); } catch (e) { /* 忽略 */ }
  if (tab && tab.id) {
    try {
      await fetch("http://127.0.0.1:" + port + "/json/close/" + tab.id);
    } catch (e) { /* 关不掉就算了，不影响结果 */ }
  }

  return {
    entries: api,
    paths: paths,
    draft: draft,
    checklist: checklist,
    steps: steps,
    outPath: outPath
  };
}
