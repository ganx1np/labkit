
/**
 * 抓包交互向导的契约测试（离线）。
 *
 * 覆盖：
 *   1. 步骤表的形状与信号的准确性（信号不能乱命中）；
 *   2. 只读监听器：只收接口请求、响应体能取回、凭据一律不落盘；
 *   3. 路径汇总与端点模板（**参数值绝不出现**）；
 *   4. 人工确认清单：该喊出来的必须喊出来。
 *
 * @module test/capture-wizard
 */
import {
  WIZARD_STEPS, createWatcher, matchesSignal, summarizePaths, buildChecklist
} from "../lib/capture-wizard.mjs";
import { buildDraftFrom, templatizeEndpoint, isApiEntry } from "../lib/capture.mjs";

let checks = 0;
function ok(cond, msg) {
  checks++;
  if (!cond) {
    console.error("FAIL: " + msg);
    process.exitCode = 1;
  }
}

// —— 假 CDP：能收事件，能回响应体 ——
function fakeCdp() {
  const handlers = {};
  const bodies = {};
  const calls = [];
  return {
    on(m, h) { if (!handlers[m]) handlers[m] = []; handlers[m].push(h); },
    send(method, params) {
      calls.push({ method: method, params: params });
      if (method === "Network.getResponseBody") {
        return Promise.resolve({ body: bodies[params.requestId] === undefined ? "{}" : bodies[params.requestId] });
      }
      return Promise.resolve({});
    },
    fire(m, p) { for (const h of (handlers[m] || [])) h(p); },
    bodies: bodies,
    calls: calls
  };
}

// ================================================================ 步骤表
ok(WIZARD_STEPS.length === 5, "向导应有五步");
ok(WIZARD_STEPS[0].id === "w1" && WIZARD_STEPS[0].auto === true, "第一步是自动的（接上浏览器）");
ok(WIZARD_STEPS.every((s) => s.id && s.title && s.prompt), "每一步都要有 id / title / prompt");
ok(WIZARD_STEPS.slice(1).every((s) => s.signal instanceof RegExp), "人工步骤都要有信号");
ok(WIZARD_STEPS.every((s) => !/绕过验证|跳过验证|skip the captcha|disable captcha/i.test(s.prompt)), "步骤提示里不该出现『绕过验证』这类指令");
ok(WIZARD_STEPS[1].prompt.indexOf("人机验证") >= 0, "登录一步必须点名人机验证");

// —— 信号匹配：命中该命中的，不命中不该命中的 ——
const loginStep = WIZARD_STEPS[1];
const examStep = WIZARD_STEPS[3];
ok(matchesSignal(loginStep, [{ url: "https://x.test/passport2/fanyalogin" }]), "登录信号应命中登录地址");
ok(!matchesSignal(loginStep, [{ url: "https://x.test/static/app.js" }]), "登录信号不该命中静态资源");
ok(!matchesSignal(loginStep, []), "空列表不该命中");
ok(!matchesSignal(WIZARD_STEPS[0], [{ url: "https://x.test/a" }]), "自动步骤没有信号，不该命中");
ok(matchesSignal(examStep, [{ url: "https://x.test/exam-ans/exam/test/look" }]), "考试信号应命中考试地址");

// ================================================================ 只读监听器
const cdp = fakeCdp();
const watcher = createWatcher(cdp);

cdp.fire("Network.requestWillBeSent", {
  requestId: "1", type: "XHR",
  request: {
    method: "POST", url: "https://x.test/api/save?courseId=123",
    headers: { Cookie: "SESSION=secret-value", "Content-Type": "application/json" },
    postData: JSON.stringify({ q: 1 })
  }
});
cdp.fire("Network.responseReceived", {
  requestId: "1", response: { status: 200, mimeType: "application/json" }
});
cdp.bodies["1"] = JSON.stringify({ data: [{ questionId: 9, stem: "题干", options: ["A"] }] });
cdp.fire("Network.loadingFinished", { requestId: "1" });

cdp.fire("Network.requestWillBeSent", {
  requestId: "2", type: "Image",
  request: { method: "GET", url: "https://x.test/img/logo.png", headers: {} }
});
cdp.fire("Network.responseReceived", { requestId: "2", response: { status: 200, mimeType: "image/png" } });

cdp.fire("Network.requestWillBeSent", {
  requestId: "3", type: "Fetch",
  request: { method: "GET", url: "https://x.test/api/bank?paperId=88", headers: {} }
});
cdp.fire("Network.responseReceived", { requestId: "3", response: { status: 200, mimeType: "application/json" } });
cdp.bodies["3"] = JSON.stringify({ questions: [{ id: "q1", stem: "题面", options: [{ key: "A" }] }] });
cdp.fire("Network.loadingFinished", { requestId: "3" });

await watcher.drain();

ok(watcher.entries.length === 3, "应收到 3 条请求");
ok(watcher.api().length === 2, "只有 xhr / fetch 算接口请求");
ok(watcher.api()[0].status === 200, "状态码应被记下");
ok(watcher.api()[0].resBody && watcher.api()[0].resBody.data, "响应体应被解析出来");
ok(watcher.api()[0].reqBody && watcher.api()[0].reqBody.q === 1, "请求体应被解析出来");
ok(watcher.api()[1].resBody && watcher.api()[1].resBody.questions, "第二个响应体也应取回");
ok(!isApiEntry(watcher.entries[1]), "图片请求不算接口请求");

// ================================================================ 端点模板：参数值绝不出现
const t1 = templatizeEndpoint("https://x.test/api/save?courseId=100000001&token=abc123");
ok(t1.indexOf("courseId={{courseId}}") >= 0, "参数名要保留并变成占位符");
ok(t1.indexOf("100000001") < 0, "**参数值绝不能出现在模板里**");
ok(t1.indexOf("abc123") < 0, "token 值绝不能出现");
ok(templatizeEndpoint("https://x.test/api/x").indexOf("?") < 0, "没有 query 就不该加问号");
ok(templatizeEndpoint("https://x.test/api/123456789/x").indexOf("{{id}}") >= 0, "长数字段应模板化");

// ================================================================ 路径汇总
const sum = summarizePaths(watcher.api());
ok(sum.length === 2, "两条接口路径应汇总成两组");
ok(sum[0].count === 1, "每组都该记次数");
ok(sum[0].host === "x.test", "汇总要记 host");
ok(sum[0].template.indexOf("courseId={{courseId}}") >= 0, "汇总里的模板不该带参数值");
ok(sum[0].status === 200, "汇总要记状态码");

// ================================================================ 出稿：凭据不落盘
const draft = buildDraftFrom({ entries: watcher.api() }, null, { id: "demo", name: "演示" });
const dumped = JSON.stringify(draft);
ok(dumped.indexOf("secret-value") < 0, "**Cookie 值绝不能进草稿**");
ok(dumped.indexOf("100000001") < 0, "query 参数值不能进草稿");
ok(dumped.indexOf("?") < 0, "草稿里不该有 query 串（只留路径，参数名单独记在 params 里）");
ok(Array.isArray(draft.endpoints.fetchBank ? draft.endpoints.fetchBank.params : null), "参数名应单独记在 params 里");
ok(!/"cookie"\s*:/i.test(dumped), "Cookie 头不该出现在草稿的证据里");
ok(dumped.indexOf("SESSION=") < 0, "会话串不该出现在草稿里");
ok(draft.confidence === "low", "草稿置信度必须低");
ok(draft.auth.mode === "TODO", "人机验证必须留 TODO 等人工填");
ok(draft.fieldMap.stem.length > 0, "题干字段候选应从响应体里抽出来");
ok(draft.evidence.hosts.indexOf("x.test") >= 0, "证据里应有 host");

// ================================================================ 人工确认清单
const cl = buildChecklist(draft, { paths: sum });
ok(cl.length > 0, "清单不能是空的");
ok(cl.some((i) => i.level === "must" && i.title.indexOf("平台身份") >= 0), "必须提醒改平台身份");
ok(cl.some((i) => i.level === "must" && i.title.indexOf("人机验证") >= 0), "必须提醒写人机验证");
ok(cl.some((i) => i.level === "must" && i.title.indexOf("题型") >= 0), "必须提醒填题型字段");
ok(cl.some((i) => i.level === "must" && i.title.indexOf("端点") >= 0), "必须逐个端点确认");
ok(cl.some((i) => i.level === "should" && i.title.indexOf("已知坑") >= 0), "应该提醒写已知坑");
ok(cl.every((i) => i.title && i.detail), "每条清单都要有标题和说明");

const emptyDraft = buildDraftFrom({ entries: [] }, null, { id: "empty" });
const cl2 = buildChecklist(emptyDraft, { paths: [] });
ok(cl2.some((i) => i.title.indexOf("一个端点都没归类出来") >= 0), "没归类出端点时要明确说");

console.log("capture wizard tests: OK (" + checks + " checks)");
