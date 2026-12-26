/**
 * 引擎与端口的契约测试。
 *
 * 覆盖三条主线：
 *   1. lookup —— 没有 AI 的电脑也能检索出答案与置信度；
 *   2. byok   —— 用户自带 Key 的转发链路（Key 注入、模型不可用时回退本地）；
 *   3. serve  —— 本地端口的路由、鉴权，以及「绝不回显 Key」。
 *
 * 全程不连外网：BYOK 用本地 mock OpenAI 兼容端点验证。
 */
import assert from "node:assert";
import http from "node:http";
import { loadBank, lookup, splitAnswer, normStem, normKind } from "../lib/bank.mjs";
import {
  createLookupEngine, createByokEngine, createHybridEngine, mapToLetters, extractJson
} from "../lib/engine.mjs";
import { startServer } from "../lib/server.mjs";
import { parseArgs, splitOptions } from "../lib/args.mjs";

let passed = 0;
function ok(cond, msg) {
  assert.ok(cond, msg);
  passed += 1;
}

/**
 * 起一个本地 mock 模型端点（OpenAI 兼容）。
 * @param {string} reply 固定回复内容
 * @param {{status?:number}} [opts] 可选：强制返回错误状态
 * @returns {Promise<{state:object, port:number, close:Function}>}
 */
async function startMockModel(reply, opts) {
  const o = opts || {};
  const state = { calls: 0, auth: "", body: null };
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const c of req) body += c;
    state.calls += 1;
    state.auth = req.headers["authorization"] || "";
    state.body = body ? JSON.parse(body) : null;
    if (o.status && o.status !== 200) {
      res.writeHead(o.status, { "content-type": "text/plain" });
      res.end("mock error");
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ choices: [{ message: { content: reply } }] }));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  return { state, port, close: () => new Promise((r) => server.close(r)) };
}

/**
 * 带上下文的请求封装：失败时直接报出是哪一个 URL，避免只看到 ECONNRESET。
 * @param {string} url 地址
 * @param {object} [opts] fetch 选项
 * @returns {Promise<Response>} 响应
 */
async function call(url, opts) {
  try {
    return await fetch(url, opts);
  } catch (e) {
    const code = e && e.cause && e.cause.code ? " (" + e.cause.code + ")" : "";
    throw new Error("请求失败 " + url + code + " " + ((e && e.message) || e));
  }
}

/**
 * 起一个本地 mock Anthropic 风格端点：响应里故意先塞一个 thinking 块，
 * 用来验证「只取 type==text 的块」这条规则真的生效。
 * @param {object|string} payload 模型回复内容
 * @returns {Promise<{state:object, port:number, close:Function}>}
 */
async function startMockAnthropic(payload) {
  const state = { calls: 0, auth: "", body: null };
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const c of req) body += c;
    state.calls += 1;
    state.auth = req.headers["authorization"] || "";
    state.body = body ? JSON.parse(body) : null;
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({
      id: "msg_test", type: "message", role: "assistant", model: "m",
      content: [
        { type: "thinking", thinking: "先想一下再作答", signature: "sig" },
        { type: "text", text: typeof payload === "string" ? payload : JSON.stringify(payload) }
      ]
    }));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  return { state, port, close: () => new Promise((r) => server.close(r)) };
}

const bank = loadBank(["data/demo-bank.json"]);
ok(bank.list.length === 15, "演示题库应有 15 题（含多选/判断/填空）");
ok(normStem("电气设备着火时，首先应该？") === normStem("电气设备着火时首先应该"), "归一化应去掉标点空白");

// ---------- 1. lookup：没有 AI 的路径 ----------
const r1 = lookup(bank, { stem: "电气设备着火时，首先应该？" });
ok(r1.hit === true, "精确题干应命中");
ok(r1.confidence === "high", "精确命中应为 high 置信度");
ok(r1.method === "fingerprint", "精确命中应走指纹通道");
ok(r1.answer.join("") === "A", "demo-2 答案应为 A");
ok(String(r1.evidence[0].ref).indexOf("demo-2") >= 0, "证据应指向 demo-2");

const r2 = lookup(bank, { stem: "电气设备着火时，首先应该?" });
ok(r2.hit === true && r2.confidence === "high", "半角问号应归一化后命中");

const r3 = lookup(bank, { stem: "电气设备着火时首先应该做的是" });
ok(r3.hit === true, "近似题干应模糊命中");
ok(r3.method === "similarity", "近似命中应走相似度通道");
ok(r3.confidence !== "high", "近似命中不应标 high（证据强度不足）");

const r4 = lookup(bank, { stem: "完全无关的一道量子力学题" });
ok(r4.hit === false, "无关题干不应命中");
ok(r4.answer === null, "未命中不得给出答案");

ok(splitAnswer("AB").join("") === "AB", "多选答案应拆成字母数组");
ok(splitAnswer(["A", "C"]).join("") === "AC", "数组答案应归一");
ok(splitAnswer("正确").length === 0, "非字母答案应为空（不臆造）");

// ---------- 2. 答案映射 ----------
ok(mapToLetters("B", ["x", "y"]).join("") === "B", "字母应直接映射");
ok(mapToLetters("切断电源", ["切断电源", "用水扑救"]).join("") === "A", "选项文本应映射回字母");
const fence = String.fromCharCode(96, 96, 96);
ok(extractJson(fence + "json\n" + JSON.stringify({ answer: "A" }) + "\n" + fence).answer === "A",
  "应能从代码围栏中抠出 JSON");

// ---------- 3. lookup 引擎 ----------
const le = createLookupEngine(bank);
const lr = await le.answer({ stem: "电气设备着火时，首先应该？" });
ok(lr.engine === "lookup" && lr.needsReview === false, "lookup 命中后无需人工复核");
ok(lr.evidence.length > 0, "lookup 必须给出依据");

// ---------- 4. byok：用户自带 Key ----------
const mock = await startMockModel(JSON.stringify({
  answer: "B", confidence: "high", evidence: "教材第3章"
}));
const be = createByokEngine({
  baseUrl: "http://127.0.0.1:" + mock.port + "/v1",
  apiKey: "sk-test-key", model: "mock-model", bank
});
const br = await be.answer({
  stem: "电气设备着火时，首先应该？",
  options: ["切断电源", "用水扑救", "用手直接拉扯电线", "继续工作"]
});
ok(br.answer.join("") === "B", "BYOK 应采用模型给出的答案");
ok(br.confidence === "high", "BYOK 必须带置信度");
ok(br.evidence.length > 0, "BYOK 必须带依据");
ok(mock.state.calls === 1, "BYOK 应调用模型一次");
ok(mock.state.auth === "Bearer sk-test-key", "BYOK 应注入用户自己的 Key");
ok(mock.state.body.model === "mock-model", "应使用配置的模型名");

// 模型给不出可用答案 → 回退本地检索
const mock2 = await startMockModel("我不知道");
const be2 = createByokEngine({
  baseUrl: "http://127.0.0.1:" + mock2.port + "/v1", apiKey: "sk-x", model: "m", bank
});
const br2 = await be2.answer({ stem: "电气设备着火时，首先应该？", options: ["切断电源"] });
ok(br2.method === "byok->lookup-fallback", "模型答不出可用答案时应回退本地检索");
ok(br2.answer.join("") === "A", "回退后应给出本地答案");
ok(br2.needsReview === true, "回退结果应标记需要复核");

// ---------- 5. hybrid：本地优先 ----------
const mock3 = await startMockModel(JSON.stringify({ answer: "C", confidence: "high", evidence: "x" }));
const he = createHybridEngine({
  bank,
  byok: createByokEngine({
    baseUrl: "http://127.0.0.1:" + mock3.port + "/v1", apiKey: "k", model: "m", bank
  })
});
const hr = await he.answer({ stem: "电气设备着火时，首先应该？" });
ok(hr.answer.join("") === "A", "hybrid 本地命中应返回本地答案");
ok(mock3.state.calls === 0, "hybrid 本地命中不应调用模型（省 token）");

const mock4 = await startMockModel(JSON.stringify({ answer: "D", confidence: "mid", evidence: "推断" }));
const he2 = createHybridEngine({
  bank,
  byok: createByokEngine({
    baseUrl: "http://127.0.0.1:" + mock4.port + "/v1", apiKey: "k", model: "m", bank
  })
});
const hr2 = await he2.answer({ stem: "完全无关的一道量子力学题" });
ok(mock4.state.calls === 1, "hybrid 本地未命中才调用模型");
ok(hr2.answer.join("") === "D", "hybrid 未命中应采用模型答案");
ok(hr2.confidence === "mid", "模型自评置信度应被保留");

// ---------- 6. 本地端口 ----------
const srv = await startServer({ bank, port: 0, host: "127.0.0.1" });
const base = "http://127.0.0.1:" + srv.port;

const h = await call(base + "/health");
const hj = await h.json();
ok(h.status === 200, "健康检查应 200");
ok(hj.mode === "lookup", "健康检查应报告当前模式");
ok(hj.keyPresent === false, "未注入 Key 时 keyPresent 应为 false");
ok(JSON.stringify(hj).indexOf("sk-") < 0, "健康检查绝不能回显 Key");

const a = await call(base + "/answer", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    stem: "电气设备着火时，首先应该？",
    options: ["切断电源", "用水扑救", "用手直接拉扯电线", "继续工作"]
  })
});
const aj = await a.json();
ok(aj.answer.join("") === "A", "端口 /answer 应返回本地检索答案");
ok(aj.confidence === "high", "端口 /answer 应带置信度");
ok(Array.isArray(aj.evidence) && aj.evidence.length > 0, "端口 /answer 应带依据");

// Windows PowerShell 5.1 的 Invoke-RestMethod 默认用系统 ANSI（本机 936 / GBK）发 body，
// 中文题干会变乱码 —— 服务端必须容错解码，否则「本地检索」在 Windows 上形同虚设。
const gbkHex = "7b,22,73,74,65,6d,22,3a,22,b5,e7,c6,f8,c9,e8,b1,b8,d7,c5,bb,f0,ca,b1,a3,ac,ca,d7,cf,c8,d3,a6,b8,c3,a3,bf,22,7d";
const gbkBuf = Buffer.from(gbkHex.split(",").map((h) => parseInt(h, 16)));
const gbkRes = await call(base + "/answer", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: gbkBuf
});
const gbkJ = await gbkRes.json();
ok(gbkJ.answer.join("") === "A", "GBK(ANSI) 编码的中文 body 也应被正确解码并命中");

const e = await call(base + "/engine", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    mode: "hybrid",
    baseUrl: "http://127.0.0.1:" + mock4.port + "/v1",
    apiKey: "sk-secret-value",
    model: "m"
  })
});
const ej = await e.json();
ok(ej.mode === "hybrid", "注入后模式应切到 hybrid");
ok(ej.keyPresent === true, "注入后 keyPresent 应为 true");
ok(JSON.stringify(ej).indexOf("sk-secret-value") < 0, "引擎状态绝不能回显 Key");

const c = await call(base + "/v1/chat/completions", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ model: "m", messages: [{ role: "user", content: "hi" }] })
});
const cj = await c.json();
ok(String(cj.choices[0].message.content).indexOf("answer") >= 0, "透传应返回上游内容");
ok(mock4.state.auth === "Bearer sk-secret-value", "透传应注入用户自己的 Key");

const nf = await call(base + "/nope");
const nfj = await nf.json();
ok(nf.status === 404, "未知路由应 404");
ok(Array.isArray(nfj.routes) && nfj.routes.length > 0, "404 应列出可用路由");

const home = await call(base + "/");
ok(home.status === 200 && String(await home.text()).indexOf("classcope") >= 0, "根路径应返回接口说明页");

srv.server.closeAllConnections && srv.server.closeAllConnections();
srv.server.close();

// ---------- 7. 端口鉴权 ----------
const srv2 = await startServer({ bank, port: 0, host: "127.0.0.1", token: "tok-123" });
const b2 = "http://127.0.0.1:" + srv2.port;
const noTok = await call(b2 + "/health");
ok(noTok.status === 401, "设了令牌时未授权应 401");
const withTok = await call(b2 + "/health", { headers: { authorization: "Bearer tok-123" } });
ok(withTok.status === 200, "带 Bearer 令牌应放行");
const viaQuery = await call(b2 + "/health?token=tok-123");
ok(viaQuery.status === 200, "?token= 也应放行");
srv2.server.closeAllConnections && srv2.server.closeAllConnections();
srv2.server.close();

await mock.close();
await mock2.close();
await mock3.close();
await mock4.close();

// ---------- 8. 题型支持：多选 / 判断 / 填空 ----------
ok(normKind("多选") === "multi" && normKind("判断题") === "judge"
  && normKind("填空") === "blank" && normKind("单选题") === "single", "题型别名应归一");
ok(normKind("1") === "single", "平台私有数字码不得硬编码映射（未知数字按单选兜底）");
const tMulti = lookup(bank, { stem: "下列哪些属于实验室个人防护装备？" });
ok(tMulti.hit === true && tMulti.answer.join("") === "ABC", "多选题应返回多个字母");
const tJudge = lookup(bank, { stem: "进入实验室必须佩戴护目镜。" });
ok(tJudge.hit === true && tJudge.answer.join("") === "A", "判断题（正确，选项为正确/错误）应归一到 A");
const tJudge2 = lookup(bank, { stem: "实验室内可以随意倾倒废液。" });
ok(tJudge2.hit === true && tJudge2.answer.join("") === "B", "判断题（错误，选项为对/错）应归一到 B");
const tBlank = lookup(bank, { stem: "电气设备着火时应首先____电源。" });
ok(tBlank.hit === true && tBlank.answerText === "切断", "填空题应返回答案文本");
ok(tBlank.answer === null, "填空题不应硬凑字母");

// ---------- 9. Anthropic 风格端点 ----------
const anth = await startMockAnthropic({ answer: "B", confidence: "high", evidence: "教材第3章" });
const ae = createByokEngine({
  baseUrl: "http://127.0.0.1:" + anth.port + "/v1", apiKey: "k-anthropic",
  model: "m", protocol: "anthropic", bank
});
const ar = await ae.answer({ stem: "电气设备着火时，首先应该？", options: ["切断电源", "用水扑救"] });
ok(ar.answer.join("") === "B", "Anthropic 风格端点应能取到答案（且不能取成 thinking 块）");
ok(anth.state.calls === 1, "Anthropic 风格只应调用一次");
ok(anth.state.auth === "Bearer k-anthropic", "Anthropic 风格同样要注入 Key");
ok(anth.state.body.max_tokens > 0, "Anthropic 风格必须带 max_tokens");

// ---------- 10. 端口把 Anthropic 响应翻成 OpenAI 风格 ----------
const srv3 = await startServer({
  bank, port: 0, host: "127.0.0.1", mode: "byok", protocol: "anthropic",
  baseUrl: "http://127.0.0.1:" + anth.port + "/v1", apiKey: "k-anthropic", model: "m"
});
const pr = await call("http://127.0.0.1:" + srv3.port + "/v1/chat/completions", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ model: "m", messages: [{ role: "user", content: "hi" }] })
});
const pj = await pr.json();
ok(pj.choices && pj.choices[0].message.content.indexOf("answer") >= 0,
  "端口应把 Anthropic 响应翻成 OpenAI 兼容格式");
ok(pj.object === "chat.completion", "翻出来的对象类型应为 chat.completion");
srv3.server.closeAllConnections && srv3.server.closeAllConnections();
srv3.server.close();
await anth.close();

// ---------- 11. CLI 参数解析与字母映射（真实端点实测抓到的错位 bug 的回归测试） ----------
const pa = parseArgs(["--option", "甲", "--option", "乙", "--option", "丙"]);
ok(Array.isArray(pa.flags.option) && pa.flags.option.length === 3, "重复参数不应产生空占位");
ok(pa.flags.option[0] === "甲", "第一个重复参数就是第一个值");
ok(splitOptions(pa.flags).join("|") === "甲|乙|丙", "选项序列应与命令行顺序一致");
const pa2 = parseArgs(["--options", "甲||乙"]);
ok(splitOptions(pa2.flags).join("|") === "甲|乙", "--options 应按 || 拆分");
const pa3 = parseArgs(["--stem", "题干", "--json"]);
ok(pa3.flags.stem === "题干" && pa3.flags.json === true, "布尔开关与字符串参数应分开处理");
ok(mapToLetters("先切断电源", ["", "先切断电源", "用水扑救"]).join("") === "A",
  "选项含空占位时字母映射不得整体偏移");
ok(mapToLetters("B", ["甲", "乙", "丙", "丁"]).join("") === "B", "模型直接给字母时应原样保留");
// CLI 里既可能传完整解析结果，也可能只传 flags，两种都要拿到同样的选项
ok(splitOptions(pa).join("|") === "甲|乙|丙", "splitOptions 应同时吃解析结果与 flags");
ok(splitOptions(pa.flags).join("|") === "甲|乙|丙", "splitOptions 应同时吃解析结果与 flags");

console.log("engine tests: OK (" + passed + " checks)");
