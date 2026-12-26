
/**
 * 学习进度回读（配方驱动）的契约测试（离线）。
 *
 * 覆盖：变量别名、缺变量就不发请求、端点解析、mArg/JSON 两种解析器、
 * 登录页识别、同源页面挑选、表格渲染，以及 --var 可重复解析。
 */
import assert from "node:assert";
import { parseArgs, parseVars } from "../lib/args.mjs";
import {
  readbackSpec,
  planReadback,
  resolveVars,
  parseReadback,
  looksLikeLoginPage,
  pickPage,
  readProgress,
  hostOf,
} from "../lib/progress.mjs";
import { fmtDuration, renderProgress, verdictOf } from "../lib/cli-progress.mjs";

let passed = 0;
function ok(cond, msg) { assert.ok(cond, msg); passed += 1; }
function eq(a, b, msg) { assert.deepEqual(a, b, msg); passed += 1; }

// ---- 夹具配方（自造，不含真实平台内容）----
const RECIPE = {
  id: "demo",
  video: {
    readbackEndpoint: "https://mooc1.demo.com/mooc-ans/knowledge/cards?clazzid={{classId}}&courseid={{courseId}}&knowledgeid={{knowledgeId}}&cpi={{cpi}}",
    readbackParser: "mArg",
    readbackReferer: "https://mooc1.demo.com/mycourse/studentstudy?chapterId={{knowledgeId}}",
    readbackLagSeconds: 120,
  },
  endpoints: {},
};

const PAGE = [
  "<html><script>mArg = ",
  JSON.stringify({
    hiddenConfig: false,
    attachments: [{
      headOffset: 2042000, type: "video", jobid: "1000000000000001",
      property: { name: "示例视频.mp4", objectid: "00b2aa" },
      playTime: 2042000, attDuration: 2042, objectId: "00b2aa",
    }],
  }),
  ";</script></html>"
].join("");

// 1) 变量别名
eq(resolveVars({ clazzId: "7" }).classId, "7", "clazzId 应能填上 classId");
eq(resolveVars({ classId: "7" }).clazzId, "7", "classId 应能填上 clazzId");
eq(resolveVars({ chapterId: "9" }).knowledgeId, "9", "chapterId 应能填上 knowledgeId");
eq(resolveVars({ knowledgeId: "9" }).chapterId, "9", "knowledgeId 应能填上 chapterId");
eq(resolveVars({ courseId: "3" }), { courseId: "3" }, "没有别名时原样保留");

// 2) 端点来源：优先 video.readbackEndpoint，其次 endpoints.readVideoProgress
eq(readbackSpec(RECIPE).parser, "mArg", "解析器应来自配方");
eq(readbackSpec({ endpoints: { readVideoProgress: { path: "https://x/y" } } }).url, "https://x/y", "应回落到端点槽位");
eq(readbackSpec({ id: "empty" }), null, "没有回读端点时应是 null");

// 3) 缺变量就不发请求
const missing = planReadback(RECIPE, { courseId: "1" });
eq(missing.ok, false, "变量没填满时不应通过");
eq(missing.missing.sort(), ["classId", "cpi", "knowledgeId"], "应列出缺哪些变量");
ok(missing.reason.indexOf("--var classId") >= 0, "理由里应给出补法");
const full = planReadback(RECIPE, { courseId: "1", classId: "2", knowledgeId: "3", cpi: "4" });
eq(full.ok, true, "变量齐了应通过");
ok(full.url.indexOf("clazzid=2") > 0 && full.url.indexOf("knowledgeid=3") > 0, "变量应填进 URL");
ok(full.referer.indexOf("chapterId=3") > 0, "Referer 也应填上变量");
eq(planReadback({ id: "x" }, {}).ok, false, "没有回读端点的配方不该通过");

// 4) 解析器
const m = parseReadback(PAGE, "mArg");
eq(m.items.length, 1, "mArg 解析应得 1 条");
eq(m.items[0].playTimeMs, 2042000, "playTime 毫秒");
eq(m.items[0].watchedSeconds, 2042, "已看秒数");
eq(m.items[0].percent, 100, "占比 100%");
eq(parseReadback(PAGE, "json").note, "响应不是合法 JSON", "mArg 页面当 JSON 解析应给出提示");
eq(parseReadback('{"data":[{"a":1}]}', "json").items.length, 1, "JSON 解析应取 data 数组");
eq(parseReadback('[{"a":1}]', "json").items.length, 1, "JSON 数组也应能解析");
eq(parseReadback("<html>没有</html>", "mArg").items.length, 0, "没有 mArg 时是空数组");

// 5) 登录页识别
ok(looksLikeLoginPage("<title>用户登录</title>https://passport2.chaoxing.com/fanyalogin"), "登录页应被识别");
ok(!looksLikeLoginPage(PAGE), "有 mArg 的页面不是登录页");
ok(!looksLikeLoginPage("普通页面"), "普通页面不是登录页");

// 6) 同源页面挑选
const pages = [
  { type: "page", id: "a", url: "https://passport2.chaoxing.com/login" },
  { type: "page", id: "b", url: "https://mooc1.demo.com/mycourse/studentstudy?chapterId=3" },
  { type: "page", id: "c", url: "https://other.demo.org/" },
];
eq(pickPage(pages, "mooc1.demo.com").id, "b", "应挑同源页面");
eq(pickPage(pages, "nomatch.demo.com"), null, "没有同源页面时应是 null");
eq(hostOf("https://mooc1.demo.com/x?y=1"), "mooc1.demo.com", "取主机名");

// 7) 缺变量时绝不发请求
let called = 0;
const res = await readProgress(RECIPE, {
  vars: { courseId: "1" },
  fetchImpl: async () => { called += 1; return { status: 200, text: async () => PAGE }; },
});
eq(res.ok, false, "缺变量时结果应是失败");
eq(called, 0, "**缺变量时一个请求都不该发**");

// 8) 变量齐了才发，并且防缓存参数要加上
const res2 = await readProgress(RECIPE, {
  vars: { courseId: "1", classId: "2", knowledgeId: "3", cpi: "4" },
  cookies: "UID=fake; pkey=fake",
  fetchImpl: async (url, opts) => {
    called += 1;
    ok(url.indexOf("_dc=") > 0, "请求必须带防缓存参数");
    ok(opts.headers.Cookie.indexOf("UID=fake") >= 0, "cookie 要带上");
    return { status: 200, text: async () => PAGE };
  },
});
eq(called, 1, "变量齐了应发一个请求");
eq(res2.ok, true, "应成功");
eq(res2.items.length, 1, "应解析出 1 条");
eq(res2.status, 200, "状态码应回传");

// 9) --var 可重复（这是修过的真 bug：后一个曾覆盖前一个）
const pa = parseArgs(["--var", "a=1", "--var", "b=2"]);
eq(Array.isArray(pa.flags.var), true, "--var 应被当成多值参数");
eq(parseVars(pa.flags.var), { a: "1", b: "2" }, "多个 --var 都要保留");
eq(parseVars("a=1"), { a: "1" }, "单个 --var 也能用");

// 10) 渲染
eq(fmtDuration(0), "—", "0 时是破折号");
eq(fmtDuration(2042), "34m02s", "2042 秒");
eq(fmtDuration(3661), "1h1m", "3661 秒");
const lines = renderProgress({ items: res2.items }, RECIPE).join("\n");
ok(lines.indexOf("示例视频.mp4") >= 0, "表格里应有视频名");
ok(lines.indexOf("100%") >= 0, "表格里应有占比");
ok(lines.indexOf("滞后") >= 0, "表格里应提醒滞后");
eq(renderProgress({ items: [] }, RECIPE).length > 0, true, "空结果也要有输出");

// 11) 判定结论：平台标记不可信时，用本地阈值
eq(verdictOf({ isPassed: true }).text, "已通过", "平台说通过就是已通过");
eq(verdictOf({ isPassed: false, meetsThreshold: true }, 81).text, "达81%", "平台说没通过但本地够线 → 达阈值");
eq(verdictOf({ isPassed: false, meetsThreshold: false }, 81).text, "未达81%", "本地不够线");
eq(verdictOf({ isPassed: false }).text, "未通过", "没有本地阈值就退回平台结论");
eq(verdictOf({}).text, "—", "什么都不知道就是未知");
const ZS_RECIPE = {
  video: {
    passThresholdPercent: 81,
    platformCompletionField: { label: "isStudiedLesson", observed: "实测全部为 0", trustworthy: false },
  },
};
const zl = renderProgress({ items: [{ name: "示例", percent: 81.9, watchedSeconds: 704, durationSeconds: 860, isPassed: false, meetsThreshold: true }] }, ZS_RECIPE).join("\n");
ok(zl.indexOf("达81%") >= 0, "表格里应显示达阈值");
ok(zl.indexOf("不可信") >= 0, "表格里要说明平台标记不可信");

console.log("progress tests: OK (" + passed + " checks)");
