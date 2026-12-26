
/**
 * 五段式考试闭环的契约测试（离线，不碰网络、不碰浏览器）。
 *
 * 覆盖六件事：
 *   1. 驱动契约：六个动作缺一不可；
 *   2. 铁律 R1 —— 未实测的端点一律不许调用；
 *   3. 铁律 R2/R3 —— 写完必回读，回读不一致 → 判失败且归档被阻断；
 *   4. 铁律 R4 —— 人机验证交还用户；
 *   5. 没有答案就不交卷（绝不提交一张残卷）；
 *   6. CLI 的模板填充 / 答案表解析。
 *
 * @module test/exam
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runExam, checkSlots, normQuestion, normAnswer, EXAM_PHASES } from "../lib/exam.mjs";
import { DRIVER_ACTIONS, checkDriver, createMemoryDriver, createFixtureDriver } from "../lib/driver.mjs";
import {
  fillTemplate, unfilledVars, parseVars, normPlanRow, loadPlan, resolveRecipe, EXAM_EXIT
} from "../lib/cli-exam.mjs";
import { getRecipe } from "../lib/recipes.mjs";

let checks = 0;
function ok(cond, msg) {
  checks++;
  if (!cond) {
    console.error("FAIL: " + msg);
    process.exitCode = 1;
  }
}

// —— 演练用的配方与数据 ——
const RECIPE = {
  id: "demo",
  name: "演练平台",
  endpoints: {
    fetchBank: { method: "GET", path: "https://demo.test/bank", verified: true },
    saveAnswer: { method: "POST", path: "https://demo.test/save", verified: true },
    submitAnswer: { method: "POST", path: "https://demo.test/submit", verified: true },
    readAnswer: { method: "GET", path: "https://demo.test/read", verified: true },
    readExamResult: { method: "GET", path: "https://demo.test/score", verified: true }
  },
  fieldMap: { stem: ["stem"], kind: ["kind"], options: ["options", "opts"], answer: ["answer"] }
};

const FIXTURE = {
  questions: [
    { id: "q1", stem: "题干一", kind: "single", options: [{ key: "A", text: "甲" }, { key: "B", text: "乙" }] },
    { id: "q2", stem: "题干二", kind: "multi", options: [{ key: "A", text: "甲" }, { key: "B", text: "乙" }, { key: "C", text: "丙" }] },
    { id: "q3", stem: "题干三", kind: "judge", options: [{ key: "A", text: "正确" }, { key: "B", text: "错误" }] }
  ],
  answers: { q1: "B", q2: ["A", "C"], q3: "正确" }
};

/**
 * 造一份答案表行（与 CLI 内部一致）。
 * @param {object} fixture 演练数据
 * @param {object} recipe 配方
 * @returns {object} 答案表行数组
 */
function planOf(fixture, recipe) {
  const out = [];
  for (const q of fixture.questions) {
    const raw = fixture.answers[q.id];
    out.push({ id: q.id, answer: raw });
  }
  return out;
}

/**
 * 算出「答完之后平台侧应该是什么」—— 演练驱动用它当回读金标准。
 * @param {object} fixture 演练数据
 * @param {object} recipe 配方
 * @returns {object} id -> 答案键
 */
function expectedOf(fixture, recipe) {
  const exp = {};
  for (const p of planOf(fixture, recipe)) {
    const q = fixture.questions.filter((x) => x.id === p.id)[0];
    const nq = normQuestion(q, recipe);
    const a = normAnswer(p, nq);
    if (a.key) exp[p.id] = a.key;
  }
  return exp;
}

// ================================================================ 驱动契约
ok(DRIVER_ACTIONS.length === 6, "驱动契约应有 6 个动作");
ok(DRIVER_ACTIONS.indexOf("readBack") >= 0, "契约里必须有 readBack（回读）");
ok(DRIVER_ACTIONS.indexOf("submit") >= 0, "契约里必须有 submit（交卷）");
ok(checkDriver({}).missing.length === 6, "空驱动应缺 6 个动作");
ok(checkDriver({}).ok === false, "空驱动不该通过契约");
const mem = createMemoryDriver({});
ok(checkDriver(mem).ok, "内存驱动应满足契约");
ok(checkDriver(createFixtureDriver(FIXTURE, { expected: expectedOf(FIXTURE, RECIPE) })).ok, "演练驱动应满足契约");
ok(mem.state.writes.length === 0 && mem.state.submits === 0, "新驱动不该有副作用");

// ================================================================ 铁律 R1
const good = checkSlots(RECIPE, ["fetchBank", "saveAnswer", "submitAnswer", "readAnswer"]);
ok(good.ok, "全部实测的槽位应通过");
ok(good.bad.length === 0, "通过时不该有坏槽位");
const badRecipe = { endpoints: { fetchBank: { path: "https://x/bank", verified: false } } };
const bad = checkSlots(badRecipe, ["fetchBank"]);
ok(!bad.ok, "verified≠true 的端点必须被拒");
ok(bad.bad[0].indexOf("verified") >= 0, "拒绝理由要写明 verified");
const todoRecipe = { endpoints: { fetchBank: { path: "TODO", verified: true } } };
const todo = checkSlots(todoRecipe, ["fetchBank"]);
ok(!todo.ok, "path 还是 TODO 必须被拒");
ok(checkSlots({}, ["fetchBank"]).bad[0].indexOf("没有这个槽位") >= 0, "缺槽位要单独报出来");
ok(checkSlots(RECIPE, ["fetchBank", "nonexistent"]).ok === false, "不存在的槽位应被拒");

// —— 真实配方：学习通全绿，智慧树被 R1 拦住 ——
const cx = getRecipe("chaoxing");
ok(!!cx, "学习通配方应存在");
ok(checkSlots(cx, ["fetchBank", "saveAnswer", "submitAnswer", "readAnswer"]).ok, "学习通四个槽位应全部实测");
ok(!!cx.dom && cx.dom.question.indexOf("questionLi") >= 0, "学习通配方应带 DOM 块");
ok(!!cx.humanGate, "学习通配方应声明人机验证门禁");
const zh = getRecipe("zhihuishu");
ok(!!zh, "智慧树配方应存在");
ok(!checkSlots(zh, ["fetchBank", "readAnswer"]).ok, "智慧树回读槽位未实测 → R1 必须拦下");

// ================================================================ 归一
const nq = normQuestion({ qid: "x1", title: "题干", kind: "多选题", opts: [{ key: "A", text: "甲" }] }, RECIPE);
ok(nq.id === "x1", "题号应能落到 id");
ok(nq.kind === "multi", "题型别名应归一（多选题 → multi）");
ok(nq.options.length === 1 && nq.options[0].key === "A", "选项应归一成 key/text");
const single = normAnswer({ answer: "B" }, { kind: "single", options: [{ key: "A", text: "甲" }, { key: "B", text: "乙" }] });
ok(single.key === "B", "单选按字母取键");
const byText = normAnswer({ answer: "乙" }, { kind: "single", options: [{ key: "A", text: "甲" }, { key: "B", text: "乙" }] });
ok(byText.key === "B", "单选按选项文本也能落到键");
const multi = normAnswer({ answer: ["A", "C"] }, { kind: "multi", options: [{ key: "A", text: "甲" }, { key: "C", text: "丙" }] });
ok(multi.key === "A,C", "多选答案应拼接");
const judge = normAnswer({ answer: "正确" }, { kind: "judge", options: [{ key: "A", text: "正确" }, { key: "B", text: "错误" }] });
ok(judge.key === "A", "判断题应按真值落到选项键");
ok(normAnswer(null, { kind: "single", options: [] }).key === null, "没有答案时键应为空");
ok(normAnswer({ answer: "X" }, { kind: "single", options: [{ key: "A", text: "甲" }] }).key === "X", "认不出的答案不该被编造成别的键");

// ================================================================ 闭环（成功路径）
const exp = expectedOf(FIXTURE, RECIPE);
const plan = planOf(FIXTURE, RECIPE);
const okRun = await runExam({
  recipe: RECIPE,
  driver: createFixtureDriver(FIXTURE, { expected: exp }),
  plan: plan
});
ok(okRun.verdict === "ok", "全部一致时应判 ok");
ok(okRun.mismatches.length === 0, "一致时不该有不一致项");
ok(okRun.archive && okRun.archive.ok === true, "回读通过时归档应放行");
ok(okRun.stages.map((s) => s.id).join(",") === "s1,s3,s4,s5,s6,s7,s9", "阶段顺序应为 s1→s3→s4→s5→s6→s7→s9");
ok(okRun.stages.every((s) => s.ok), "成功路径每一段都该通过");
ok(okRun.questions.length === 3, "三道题都该被归一");
ok(EXAM_PHASES.join(",") === "s1,s3,s4,s5,s6,s7,s9", "EXAM_PHASES 应与实际走的段一致");

// ================================================================ R2：写完立刻回读
const writeBad = await runExam({
  recipe: RECIPE,
  driver: createFixtureDriver(Object.assign({}, FIXTURE, { writeBack: { q1: "A" } }), { expected: exp }),
  plan: plan
});
ok(writeBad.verdict === "fail", "页面态不一致时应判 fail");
ok(writeBad.mismatches.some((m) => m.stage === "s5"), "s5 的不一致要被记下来");
ok(writeBad.archive.ok === false, "写完回读不一致 → 归档必须被阻断");
ok(writeBad.stages.find((s) => s.id === "s6") === undefined, "s5 没过就不许往下走到 s6");

// ================================================================ R3：回读握否决权
const readBad = await runExam({
  recipe: RECIPE,
  driver: createFixtureDriver(Object.assign({}, FIXTURE, { readBack: { q2: "B" } }), { expected: exp }),
  plan: plan
});
ok(readBad.verdict === "fail", "服务端恢复态不一致时应判 fail");
ok(readBad.mismatches.some((m) => m.stage === "s7"), "s7 的不一致要被记下来");
ok(readBad.archive.ok === false, "回读不一致 → 归档必须被阻断");
ok(readBad.stages.find((s) => s.id === "s7").ok === false, "s7 应判未通过");

// —— 读不到回读信号 → needsReview，不下结论 ——
const readMissing = await runExam({
  recipe: RECIPE,
  driver: createMemoryDriver({
    fetchBank: () => ({ questions: FIXTURE.questions }),
    readBack: () => ({ restored: {} })
  }),
  plan: plan
});
ok(readMissing.verdict === "needsReview", "读不到回读信号时应降级为 needsReview");
ok(readMissing.archive.ok === false, "needsReview 也不许归档为成功");

// ================================================================ 没有答案就不交卷
const partial = createFixtureDriver(FIXTURE, { expected: exp });
const partialRun = await runExam({
  recipe: RECIPE,
  driver: partial,
  plan: plan.slice(0, 2)
});
ok(partialRun.verdict === "needsReview", "答案表不全时应判 needsReview");
ok(partial.state.submits === 0, "没有答案时绝不提交");
ok(partialRun.stages.find((s) => s.id === "s6") === undefined, "没有答案就不该走到交卷段");

// ================================================================ 铁律 R4：人机验证
const gated = await runExam({
  recipe: Object.assign({}, RECIPE, { humanGate: "滑块验证码" }),
  driver: createFixtureDriver(FIXTURE, { expected: exp }),
  plan: plan
});
ok(gated.verdict === "needsHuman", "人机验证门禁应拦住整条链");
ok(gated.needsHuman === true, "报告要标出 needsHuman");
ok(gated.archive && gated.archive.ok === false, "被人机验证拦住时归档必须仍是阻断");
const cleared = await runExam({
  recipe: Object.assign({}, RECIPE, { humanGate: "滑块验证码" }),
  driver: createFixtureDriver(FIXTURE, { expected: exp }),
  plan: plan,
  humanCleared: true
});
ok(cleared.verdict === "ok", "用户手工通过后应能继续跑完整条链");

// ================================================================ 会话探活失败
const dead = await runExam({
  recipe: RECIPE,
  driver: createMemoryDriver({ probe: () => ({ status: 403, ok: false }) }),
  plan: plan
});
ok(dead.verdict === "fail", "会话探活失败应判 fail");
ok(dead.stages.find((s) => s.id === "s1").ok === false, "s1 应判未通过");
ok(dead.stages.find((s) => s.id === "s4") === undefined, "会话不通就不该抽题");

// ================================================================ dry-run
const dry = createFixtureDriver(FIXTURE, { expected: exp });
const dryRun = await runExam({ recipe: RECIPE, driver: dry, plan: plan, dryRun: true });
ok(dryRun.verdict === "dryRun", "dry-run 的结论应是 dryRun");
ok(dry.state.writes.length === 0, "dry-run 不许写");
ok(dry.state.submits === 0, "dry-run 不许交卷");
ok(dryRun.questions.length === 3, "dry-run 也要把题抽出来");

// ================================================================ 提交失败
const submitFail = await runExam({
  recipe: RECIPE,
  driver: createMemoryDriver({
    fetchBank: () => ({ questions: FIXTURE.questions }),
    submit: () => ({ status: 500, body: { status: "fail" } })
  }),
  plan: plan
});
ok(submitFail.verdict === "fail", "提交失败应判 fail");
ok(submitFail.stages.find((s) => s.id === "s6").ok === false, "s6 应判未通过");
ok(submitFail.archive && submitFail.archive.ok === false, "提交失败时归档必须仍是阻断");

// ================================================================ CLI 小工具
ok(fillTemplate("a/{{x}}/b", { x: "1" }) === "a/1/b", "模板占位符应被替换");
ok(fillTemplate("a/{{x}}", {}) === "a/{{x}}", "没给的变量应原样留着");
ok(unfilledVars("?a={{x}}&b={{y}}", { x: "1" }).join(",") === "y", "未填变量要被认出来");
ok(unfilledVars("?a=1", {}).length === 0, "没有占位符时不该报错");
ok(parseVars(["a=1", "b=2"]).b === "2", "--var 要能重复解析");
ok(parseVars("a=1").a === "1", "单个 --var 也要能解析");
ok(normPlanRow({ qid: "123", correctAnswer: "A" }).id === "123", "答案表行要认 qid");
ok(normPlanRow({ id: "1", answer: "A" }).answer === "A", "答案表行要认 answer");
ok(normPlanRow({ id: "1" }) === null, "没有答案的行要被丢掉");
ok(normPlanRow(null) === null, "空行要被丢掉");
ok(EXAM_EXIT.ok === 0 && EXAM_EXIT.fail === 1 && EXAM_EXIT.usage === 2, "退出码表要对");

// —— 配方解析：填变量 + 报缺口 ——
const tpl = {
  id: "t",
  endpoints: {
    fetchBank: { path: "https://x/bank?cpi={{cpi}}", verified: true },
    readAnswer: { path: "https://x/read?enc={{enc}}", verified: true }
  }
};
const res = resolveRecipe(tpl, { cpi: "9" });
ok(res.recipe.endpoints.fetchBank.path.indexOf("{{cpi}}") < 0, "已给的变量应被填进配方");
ok(res.recipe.endpoints.fetchBank.path.indexOf("cpi=9") >= 0, "填进去的值要对");
ok(res.unfilled.length === 1 && res.unfilled[0].slot === "readAnswer", "缺变量的槽位要报出来");
ok(res.unfilled[0].vars.join(",") === "enc", "缺哪个变量要说清楚");
ok(tpl.endpoints.fetchBank.path.indexOf("{{cpi}}") >= 0, "原配方不能被就地改坏");

// —— 答案表文件：JSON 与纯文本两种 ——
const tmp = path.join(os.tmpdir(), "classcope-exam-plan-" + process.pid + ".json");
const tmpTxt = path.join(os.tmpdir(), "classcope-exam-plan-" + process.pid + ".txt");
fs.writeFileSync(tmp, JSON.stringify({ answers: { 100000001: "A", 100000002: "B" } }), "utf8");
fs.writeFileSync(tmpTxt, "100000001  A\n100000002  B\n100000003  C\n", "utf8");
const jPlan = loadPlan(tmp);
ok(jPlan.length === 2, "JSON 答案表应读到两行");
ok(jPlan[0].id === "100000001" && jPlan[0].answer === "A", "JSON 答案表要映射成 id/answer");
const tPlan = loadPlan(tmpTxt);
ok(tPlan.length === 3, "文本答案表应读到三行");
ok(tPlan[2].id === "100000003" && tPlan[2].answer === "C", "文本答案表要按题号解析");
try { fs.unlinkSync(tmp); fs.unlinkSync(tmpTxt); } catch (e) { /* 临时文件，忽略 */ }

console.log("exam tests: OK (" + checks + " checks)");
