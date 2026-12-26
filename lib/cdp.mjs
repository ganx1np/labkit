
/**
 * Chrome DevTools Protocol 客户端（零第三方依赖）。
 *
 * 为什么自己写：整个项目只用 Node 内置模块，不引入 Playwright。
 * Node 18+ 自带全局 WebSocket，直接连 DevTools 协议就够了，
 * 而且比引入一整套浏览器自动化框架更轻、更好审计。
 *
 * 这个模块只做三件事：
 *   1. 找到目标标签页（按 url 子串匹配，或取第一个 page）；
 *   2. 收发 CDP 消息（请求-响应 + 事件订阅）；
 *   3. 把连接的生命周期管起来（close）。
 *
 * **它不做平台判断，也不做业务解释** —— 那是上层的事。
 *
 * @module lib/cdp
 */

/**
 * 在调试端口上开一个新标签页。
 *
 * 为什么需要它：抓包时**不该动用户正在用的标签页** ——
 * 新开一个、只在新开的那一页里抓、结束就关掉。
 *
 * @param {number} port 调试端口
 * @param {string} [url] 初始地址
 * @returns {Promise<object>} 新标签页描述
 */
export async function openCdpTab(port, url) {
  const base = "http://127.0.0.1:" + Number(port || 9222);
  const suffix = url ? ("/json/new?" + encodeURIComponent(url)) : "/json/new";
  let r = null;
  try {
    r = await fetch(base + suffix, { method: "PUT" });
  } catch (e) {
    r = null;
  }
  if (!r || !r.ok) {
    try { r = await fetch(base + suffix); } catch (e) { r = null; }
  }
  if (!r || !r.ok) throw new Error("CDP：开不了新标签页（端口 " + port + "）");
  return await r.json();
}

/**
 * 连上一个浏览器标签页。
 *
 * @param {object} [opts] 选项
 * @param {number} [opts.port] 调试端口（默认 9222）
 * @param {string} [opts.match] url 子串，用它挑目标标签页
 * @param {number} [opts.timeoutMs] 单条命令超时
 * @param {boolean} [opts.network] 是否立刻打开 Network 域（抓包要，单纯操作不要）
 * @returns {Promise<object>} 连接句柄
 */
export async function connectCdp(opts) {
  const o = opts || {};
  const port = Number(o.port || 9222);
  const base = "http://127.0.0.1:" + port;
  const timeoutMs = Number(o.timeoutMs || 45000);

  let list = null;
  try {
    const r = await fetch(base + "/json/list");
    list = await r.json();
  } catch (e) {
    throw new Error("CDP：连不上 127.0.0.1:" + port
      + "（浏览器没带 --remote-debugging-port=" + port + " 启动？）");
  }

  const pages = (list || []).filter((t) => t.type === "page");
  const target = o.targetId
    ? pages.find((t) => String(t.id) === String(o.targetId))
    : (o.match ? pages.find((t) => String(t.url).indexOf(o.match) >= 0) : pages[0]);
  if (!target) {
    throw new Error("CDP：端口 " + port + " 上没找到可接管的页面"
      + (o.match ? "（匹配 " + o.match + " 失败）" : ""));
  }
  if (!target.webSocketDebuggerUrl) throw new Error("CDP：目标没有 webSocketDebuggerUrl");

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.addEventListener("open", res, { once: true });
    ws.addEventListener("error", rej, { once: true });
  });

  let seq = 0;
  const pending = new Map();
  const listeners = new Map();

  ws.addEventListener("message", (ev) => {
    let msg = null;
    try { msg = JSON.parse(String(ev.data)); } catch (e) { return; }
    if (!msg) return;
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message || "CDP 错误"));
      else p.resolve(msg.result);
      return;
    }
    if (msg.method) {
      const hs = listeners.get(msg.method);
      if (!hs) return;
      for (const h of hs) {
        try { h(msg.params || {}); } catch (e) { /* 监听器出错不该拖垮主流程 */ }
      }
    }
  });

  /**
   * 发一条 CDP 命令。
   * @param {string} method 方法名
   * @param {object} [params] 参数
   * @returns {Promise<object>} 结果
   */
  function send(method, params, timeoutOverride) {
    const id = ++seq;
    const limit = Number(timeoutOverride || timeoutMs);
    return new Promise((resolve, reject) => {
      // 超时定时器必须在命令**结算时清掉**。
      // 不清的话，每个命令都会留一个定时器把事件循环吊住 —— 命令早就返回了，
      // 进程却要再等 timeoutMs 才肯退出（实测：向导跑完要干等一分钟）。
      const timer = setTimeout(() => {
        if (pending.has(id)) {
          pending.delete(id);
          reject(new Error("CDP 超时：" + method));
        }
      }, limit);
      pending.set(id, {
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); }
      });
      try {
        ws.send(JSON.stringify({ id: id, method: method, params: params || {} }));
      } catch (e) {
        pending.delete(id);
        clearTimeout(timer);
        reject(e);
        return;
      }
    });
  }

  /**
   * 订阅一个 CDP 事件。
   * @param {string} method 事件名（如 Network.responseReceived）
   * @param {Function} handler 回调
   */
  function on(method, handler) {
    if (!listeners.has(method)) listeners.set(method, []);
    listeners.get(method).push(handler);
  }

  await send("Page.enable");
  await send("Runtime.enable");

  // 原生弹窗（alert / confirm / beforeunload）会**卡住导航** ——
  // Page.navigate 迟迟不返回。自动接受掉，否则工具会莫名其妙挂住。
  if (o.autoDialog !== false) {
    on("Page.javascriptDialogOpening", () => {
      send("Page.handleJavaScriptDialog", { accept: true }).catch(() => { /* 关不掉就算了 */ });
    });
  }
  if (o.network !== false) {
    try { await send("Network.enable"); } catch (e) { /* 抓包不是必需 */ }
  }

  return {
    port: port,
    targetUrl: String(target.url || ""),
    targetId: String(target.id || ""),
    send: send,
    on: on,
    close() { try { ws.close(); } catch (e) { /* 忽略 */ } }
  };
}
