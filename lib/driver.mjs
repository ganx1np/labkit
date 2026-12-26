/**
 * 执行器驱动（driver）—— 五段式链路与平台之间的唯一接缝。
 *
 * 三条设计取舍：
 *
 *   1. **零第三方依赖**。http 驱动用内置 fetch；cdp 驱动用内置 WebSocket
 *      直连 Chrome/Edge 的 DevTools 协议，clone 下来就能跑，不需要 Playwright。
 *   2. **平台差异一律走数据**。端点、字段映射、DOM 选择器全在配方里，
 *      driver 里不出现任何平台名 —— 与「差异应当是数据」的总原则一致。
 *   3. **驱动只做动作，不做裁决**。回读是否通过由 lib/exam.mjs 判定；
 *      驱动永远不能说「成了」。
 *
 * @module lib/driver
 */

import { connectCdp } from "./cdp.mjs";

/** 驱动必须实现的六个动作。 */
export const DRIVER_ACTIONS = ["probe", "fetchBank", "writeAnswer", "save", "submit", "readBack"];

/**
 * 自检一个驱动是否满足契约。
 * @param {object} d 驱动
 * @returns {{ok:boolean, missing:string[]}}
 */
export function checkDriver(d) {
  const missing = DRIVER_ACTIONS.filter((a) => !d || typeof d[a] !== "function");
  return { ok: missing.length === 0, missing: missing };
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

/**
 * 内存驱动：给单测与离线演练用。脚本化、可编排，不碰网络。
 * @param {object} script 脚本（每个动作一个函数）
 * @returns {object} 驱动
 */
export function createMemoryDriver(script) {
  const s = script || {};
  const state = { writes: [], saves: 0, submits: 0, probes: 0 };
  return {
    kind: "memory",
    state: state,
    async probe(url) {
      state.probes++;
      return s.probe ? s.probe(url) : { status: 200, ok: true };
    },
    async fetchBank() {
      return s.fetchBank ? s.fetchBank() : { questions: [] };
    },
    async writeAnswer(q, answer) {
      state.writes.push({ id: q.id, answer: answer });
      return s.writeAnswer ? s.writeAnswer(q, answer) : { written: true };
    },
    async save() {
      state.saves++;
      return s.save ? s.save() : { status: 200, body: { status: "success" } };
    },
    async submit() {
      state.submits++;
      return s.submit ? s.submit() : { status: 200, body: { status: "submitted" } };
    },
    async readBack() {
      return s.readBack ? s.readBack(state) : { restored: {} };
    }
  };
}


/**
 * 演练驱动：拿一份离线 fixture 跑完整条链路。
 *
 * 它解决两个真问题：
 *   1. **「没平台也能跑通」必须可验证** —— 否则大家 clone 下来看到的只是文档；
 *   2. **否决权必须可回归** —— 「回读不一致 → 判失败」要能写成断言，
 *      否则它只是口号。
 *
 * fixture 的形状：
 *   {
 *     "questions": [{"id":"q1","stem":"…","kind":"single","options":[{"key":"A","text":"…"}]}],
 *     "answers":  {"q1": "A"},
 *     "writeBack": {"q1": "B"},   // 可选：伪造「写完页面态就不对」
 *     "readBack":  {"q1": "C"}    // 可选：伪造「服务端恢复态不对」
 *   }
 *
 * @param {object} fixture 离线数据
 * @param {{expected?:object}} [opts] 归一后的答案键（id -> key）
 * @returns {object} 驱动
 */
export function createFixtureDriver(fixture, opts) {
  const f = fixture || {};
  const o = opts || {};
  const qs = Array.isArray(f.questions) ? f.questions : [];
  const expected = o.expected || {};
  const state = { writes: [], saves: 0, submits: 0, probes: 0 };
  return {
    kind: "fixture",
    state: state,
    async probe() {
      state.probes++;
      return { status: 200, ok: true };
    },
    async fetchBank() {
      return { questions: qs };
    },
    async writeAnswer(q, answer) {
      state.writes.push({ id: q.id, answer: answer });
      const forced = f.writeBack ? f.writeBack[String(q.id)] : undefined;
      return { written: true, pageState: forced !== undefined ? String(forced) : String(answer) };
    },
    async save() {
      state.saves++;
      return { status: 200, body: { status: "success" } };
    },
    async submit() {
      state.submits++;
      return { status: 200, body: { status: "submitted" } };
    },
    async readBack() {
      const restored = {};
      for (const q of qs) {
        const id = String(q.id);
        const forced = f.readBack ? f.readBack[id] : undefined;
        const base = expected[id] !== undefined ? expected[id] : "";
        restored[id] = forced !== undefined ? String(forced) : String(base);
      }
      return { restored: restored, count: qs.length };
    }
  };
}

/**
 * HTTP 驱动：cookie + fetch。适合「接口就是 JSON」的平台。
 * @param {{cookies?:string, fetchImpl?:Function}} opts 选项
 * @returns {object} 驱动
 */
export function createHttpDriver(opts) {
  const o = opts || {};
  const doFetch = o.fetchImpl || fetch;
  const headers = { "User-Agent": "Mozilla/5.0 classcope", Accept: "application/json,text/html,*/*" };
  if (o.cookies) headers.Cookie = o.cookies;
  return {
    kind: "http",
    async probe(url) {
      try {
        const r = await doFetch(url, { headers: headers, redirect: "manual" });
        return { status: r.status, ok: r.status !== 401 && r.status !== 403 };
      } catch (e) {
        return { status: 0, ok: false, error: String(e && e.message || e) };
      }
    },
    async fetchBank(endpoint) {
      const r = await doFetch(endpoint.url, { headers: headers });
      const text = await r.text();
      return { status: r.status, body: text, json: (() => { try { return JSON.parse(text); } catch (e) { return null; } })() };
    },
    async writeAnswer(q, answer) {
      const e = q.endpoint || {};
      if (!e.saveAnswer) return { written: false, error: "配方没有 saveAnswer 端点" };
      const r = await doFetch(e.saveAnswer, {
        method: "POST",
        headers: Object.assign({}, headers, { "Content-Type": "application/x-www-form-urlencoded" }),
        body: new URLSearchParams(q.payload || {}).toString()
      });
      const text = await r.text();
      return { written: r.status < 400, status: r.status, body: text };
    },
    async save() { return { status: 200, body: { status: "success" } }; },
    async submit() { return { status: 200, body: { status: "submitted" } }; },
    async readBack() { return { restored: {} }; }
  };
}

/**
 * CDP 驱动：Node 内置 WebSocket 直连浏览器。零第三方依赖。
 *
 * 它做的事只有四件：导航、读页面、按平台自己的控件写状态、读回服务端恢复态。
 * 「点选项」「交卷」都走页面自己的处理器（addChoice / submitForm），
 * 所以状态永远是页面写的，不是我们构造的。
 *
 * @param {{port?:number, recipe:object, match?:string, timeoutMs?:number}} opts 选项
 * @returns {Promise<object>} 驱动
 */
export async function createCdpDriver(opts) {
  const o = opts || {};
  const recipe = o.recipe || {};
  const dom = recipe.dom || {};
  const port = Number(o.port || 9222);
  const timeoutMs = Number(o.timeoutMs || 45000);

  // 共享的 CDP 客户端（抓包向导也用同一个实现，避免两份协议代码各自腐烂）
  const cdp = await connectCdp({ port: port, match: o.match, timeoutMs: timeoutMs });
  const responses = [];
  cdp.on("Network.responseReceived", (params) => {
    const r = (params && params.response) || {};
    responses.push({ url: r.url, status: r.status, requestId: params.requestId });
    if (responses.length > 300) responses.splice(0, 150);
  });

  async function evaluate(expr) {
    const r = await cdp.send("Runtime.evaluate", {
      expression: expr, awaitPromise: true, returnByValue: true
    });
    if (r && r.exceptionDetails) {
      throw new Error("页面求值异常：" + String(JSON.stringify(r.exceptionDetails)).slice(0, 240));
    }
    return r && r.result ? r.result.value : undefined;
  }

  async function waitReady(marker) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      await sleep(350);
      let href = "";
      try {
        href = String(await evaluate("location.href"));
        const rs = String(await evaluate("document.readyState"));
        if (rs === "complete" && (!marker || href.indexOf(marker) >= 0)) { await sleep(700); return href; }
      } catch (e) {
        // 上下文正在切换（整页跳转），继续等
      }
    }
    return href;
  }

  async function navigate(url, marker) {
    await cdp.send("Page.navigate", { url: url });
    return waitReady(marker);
  }

  const Q = dom.question || ".questionLi";
  const STEM = dom.stem || "h3.mark_name p";
  const OPTS = dom.options || ".stem_answer > div";
  const KEY = dom.optionKey || "span.num_option";
  const KEY_ATTR = dom.optionKeyAttr || "data";
  const TEXT = dom.optionText || ".answer_p";
  const ID_ATTR = dom.idAttr || "data";
  const CHK_CLS = dom.checkedClass || "check_answer";
  const CHK_IMG = dom.checkedImg || "";
  const NEXT_LABEL = dom.nextLabel || "下一题";
  const SUBMIT_FN = dom.submitFn || "submitForm";

  const EXTRACT_JS = "(function(){"
    + "var Q=" + JSON.stringify(Q) + ",STEM=" + JSON.stringify(STEM) + ",OPTS=" + JSON.stringify(OPTS) + ";"
    + "var KEY=" + JSON.stringify(KEY) + ",KA=" + JSON.stringify(KEY_ATTR) + ",TXT=" + JSON.stringify(TEXT) + ";"
    + "var IA=" + JSON.stringify(ID_ATTR) + ",CC=" + JSON.stringify(CHK_CLS) + ",CI=" + JSON.stringify(CHK_IMG) + ";"
    + "var qs=Array.prototype.slice.call(document.querySelectorAll(Q));"
    + "return qs.map(function(q){var st=q.querySelector(STEM);"
    + "var os=Array.prototype.slice.call(q.querySelectorAll(OPTS));"
    + "var opts=os.map(function(d){var k=d.querySelector(KEY);var t=d.querySelector(TXT);"
    + "var cn=String(k?k.className||'':'')+' '+String(d.className||'');"
    + "var imgs=Array.prototype.map.call(d.querySelectorAll('img'),function(i){return String(i.src||'').split('/').pop();});"
    + "var ck=cn.indexOf(CC)>=0" + (CHK_IMG ? "||imgs.indexOf(CI)>=0" : "") + ";"
    + "return {key:k?String(k.getAttribute(KA)||''):'',text:t?String(t.innerText||'').replace(/\\s+/g,' ').trim():String(d.innerText||'').replace(/\\s+/g,' ').trim(),checked:ck};});"
    + "return {id:String(q.getAttribute(IA)||''),stem:st?String(st.innerText||'').replace(/\\s+/g,' ').trim():'',"
    + "options:opts,checked:opts.filter(function(o){return o.checked;}).map(function(o){return o.key;})};});})()";

  const NEXT_JS = "(function(){var t=" + JSON.stringify(NEXT_LABEL) + ";"
    + "var els=Array.prototype.slice.call(document.querySelectorAll('button,a,div[class*=btn],span[class*=btn]'));"
    + "for(var i=0;i<els.length;i++){var e=els[i];"
    + "if(String(e.innerText||'').replace(/\\s+/g,'')===t&&e.offsetParent!==null){e.click();return 1;}}return 0;})()";

  // 写答案的页面脚本。
  //
  // 两件事让它比「点一下选项」复杂：
  //   1. **addChoice 是开关式的** —— 点已选项会取消它，所以改答案必须先点掉旧的；
  //   2. **多选题要一次点多个** —— 目标集合与当前集合做差集，先清后补。
  //
  // 返回码：1 = 最终选中态与目标一致；2 = 点了但仍不一致；
  //         -1 = 题目不在页面上；-2 = 选项键找不到。
  function clickOptionsJs(qid, keys) {
    return "(function(){var Q=" + JSON.stringify(Q) + ",OPTS=" + JSON.stringify(OPTS) + ";"
      + "var KEY=" + JSON.stringify(KEY) + ",KA=" + JSON.stringify(KEY_ATTR) + ",IA=" + JSON.stringify(ID_ATTR) + ";"
      + "var CC=" + JSON.stringify(CHK_CLS) + ",CI=" + JSON.stringify(CHK_IMG) + ";"
      + "var want=" + JSON.stringify({ id: String(qid), keys: keys }) + ";"
      + "var qs=Array.prototype.slice.call(document.querySelectorAll(Q));var q=null;"
      + "for(var i=0;i<qs.length;i++){if(String(qs[i].getAttribute(IA)||'')===want.id){q=qs[i];break;}}"
      + "if(!q) return -1;"
      + "var ds=Array.prototype.slice.call(q.querySelectorAll(OPTS));"
      + "function keyOf(d){var k=d.querySelector(KEY);return k?String(k.getAttribute(KA)||''):'';}"
      + "function isChecked(d){var cn=String(d.className||'');"
      + "var imgs=Array.prototype.map.call(d.querySelectorAll('img'),function(i){return String(i.src||'').split('/').pop();});"
      + "return cn.indexOf(CC)>=0||(CI?imgs.indexOf(CI)>=0:false);}"
      + "var ws={};for(var w=0;w<want.keys.length;w++){ws[want.keys[w]]=1;}"
      + "for(var j=0;j<ds.length;j++){var kk=keyOf(ds[j]);"
      + "if(kk&&!ws[kk]&&isChecked(ds[j])){try{ds[j].click();}catch(e){}}}"
      + "for(var m=0;m<want.keys.length;m++){var t=want.keys[m];var hit=null;"
      + "for(var z=0;z<ds.length;z++){if(keyOf(ds[z])===t){hit=ds[z];break;}}"
      + "if(!hit) return -2;"
      + "if(!isChecked(hit)){try{hit.scrollIntoView({block:'center'});}catch(e){}try{hit.click();}catch(e){}}}"
      + "var now=[];for(var p=0;p<ds.length;p++){if(isChecked(ds[p])){var k2=keyOf(ds[p]);if(k2)now.push(k2);}}"
      + "var a=want.keys.slice().sort(),b=now.slice().sort();"
      + "var same=a.length===b.length;for(var y=0;y<b.length&&same;y++){if(a[y]!==b[y])same=false;}"
      + "return same?1:2;})()";
  }

  function readAnswerJs(qid) {
    const tpl = dom.answerInput || "#answer{qid}";
    const sel = String(tpl).replace("{qid}", String(qid));
    return "(function(){var e=document.querySelector(" + JSON.stringify(sel) + ");"
      + "return e?String(e.value||''):null;})()";
  }

  async function extract() {
    const v = await evaluate(EXTRACT_JS);
    return Array.isArray(v) ? v : [];
  }

  async function walk(max) {
    const out = [];
    const seen = {};
    for (let i = 0; i < (max || 400); i++) {
      const qs = await extract();
      if (!qs.length) break;
      const q = qs[0];
      if (!q || !q.id || seen[q.id]) break;
      seen[q.id] = true;
      out.push(q);
      const moved = await evaluate(NEXT_JS);
      if (!moved) break;
      await sleep(600);
    }
    return out;
  }

  return {
    kind: "cdp",
    port: port,
    targetUrl: cdp.targetUrl,
    evaluate: evaluate,
    navigate: navigate,
    async probe(url) {
      try {
        const v = await evaluate("1");
        return { status: 200, ok: v === 1 };
      } catch (e) {
        return { status: 0, ok: false, error: String(e && e.message || e) };
      }
    },
    async fetchBank(endpoint) {
      const url = endpoint && endpoint.url ? endpoint.url : (endpoint && endpoint.path);
      if (!url) return { questions: [], error: "配方没有 fetchBank 端点" };
      await navigate(url, url.split("?")[0]);
      if (dom.walk === false) {
        const qs = await extract();
        return { questions: qs };
      }
      const qs = await walk();
      // 抽完题要回到第一题：答题页一题一页，翻完停在最后一页就没法从第一题开始写
      try { await navigate(url, url.split("?")[0]); } catch (e) { /* 回到首页失败就顺写 */ }
      return { questions: qs };
    },
    async writeAnswer(q, answer) {
      const keys = String(answer === null || answer === undefined ? "" : answer)
        .split(",").map((s) => s.trim()).filter(Boolean);
      const r = await evaluate(clickOptionsJs(q.id, keys));
      await sleep(350);
      const pageState = await evaluate(readAnswerJs(q.id));
      return { written: r === 1, code: r, pageState: pageState === null ? undefined : pageState };
    },
    async save() {
      const moved = await evaluate(NEXT_JS);
      if (moved) await sleep(700);
      return { status: 200, body: { status: moved ? "advanced" : "no-move" } };
    },
    async submit() {
      const before = responses.length;
      const r = await evaluate("(function(){try{if(typeof " + SUBMIT_FN + "==='function'){" + SUBMIT_FN + "(false,false);return 'called';}}catch(e){return 'ERR '+e.message;}return 'nofn';})()");
      await sleep(4000);
      const hit = responses.slice(before).filter((x) => /submit/i.test(x.url));
      let body = "";
      if (hit.length) {
        try {
          const b = await cdp.send("Network.getResponseBody", { requestId: hit[hit.length - 1].requestId });
          body = b && b.body ? String(b.body).slice(0, 600) : "";
        } catch (e) { body = ""; }
      }
      return { status: hit.length ? hit[hit.length - 1].status : 200, body: body, call: r };
    },
    async readBack() {
      const restored = {};
      const url = (recipe.endpoints && recipe.endpoints.readAnswer && recipe.endpoints.readAnswer.path) || "";
      if (url) {
        try {
          await navigate(url, url.split("?")[0]);
        } catch (e) { /* 回读位可能不可达，交给上层判 needsReview */ }
      }
      const qs = dom.walk === false ? await extract() : await walk();
      for (const q of qs) {
        const v = await evaluate(readAnswerJs(q.id));
        restored[q.id] = v === null || v === undefined ? undefined : String(v);
      }
      return { restored: restored, count: qs.length };
    },
    async close() { cdp.close(); }
  };
}
