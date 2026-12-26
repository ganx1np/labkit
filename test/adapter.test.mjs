/**
 * 适配器契约与动作原语的契约测试。
 *
 * 覆盖：
 *   1. 缺函数 / 声明与实现不一致，必须被判定为不通过；
 *   2. 三个动作原语在能力不足时的降级行为；
 *   3. 题目归一（尤其 kind_dictText 优先于私有数字码）。
 */
import assert from "node:assert";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { validateAdapter, REQUIRED_FNS, listAdapters } from "../lib/adapter.mjs";
import { collectQuestions, submitAnswers, verifyState } from "../lib/actions.mjs";
import { normalizeQuestion, normKind } from "../lib/bank.mjs";

let passed = 0;
function ok(cond, msg) {
  assert.ok(cond, msg);
  passed += 1;
}

// ---------- 1. 契约校验 ----------
const empty = validateAdapter(null, null);
ok(empty.ok === false, "没有 adapter.mjs 必须判定为不通过");
ok(empty.missing.length === REQUIRED_FNS.length, "缺失函数应列出全部必需项");

const partial = validateAdapter({ login: async () => {} }, { caps: {} });
ok(partial.ok === false, "只实现一个函数不通过");
ok(partial.missing.indexOf("fetchBank") >= 0 && partial.missing.indexOf("verify") >= 0,
  "缺失的必需函数应被点名");

const lying = validateAdapter(
  { login: async () => {}, fetchBank: async () => {}, verify: async () => {} },
  { caps: { "write-back": true } }
);
ok(lying.ok === false, "声明了能力却没实现函数必须不通过");
ok(lying.errors.join("").indexOf("write-back") >= 0, "错误信息应指出是哪项能力");

const good = validateAdapter(
  { login: async () => {}, fetchBank: async () => {}, verify: async () => {}, submitAnswer: async () => {} },
  { caps: { "write-back": true } }
);
ok(good.ok === true, "契约齐备且声明与实现一致时应通过");
ok(good.optional.indexOf("submitAnswer") >= 0, "已实现的可选动作应被识别");

const noCaps = validateAdapter(
  { login: async () => {}, fetchBank: async () => {}, verify: async () => {} },
  { caps: {} }
);
ok(noCaps.level === "L0", "没声明任何能力就是 L0");

// ---------- 2. 动作原语的降级 ----------
const bare = { login: async () => {}, fetchBank: async () => {}, verify: async () => {} };
const noSubmit = await submitAnswers(bare, {}, [{ questionId: "q1", answer: "A" }]);
ok(noSubmit.ok === false, "没实现 submitAnswer 时不能假装成功");
ok(noSubmit.submitted === 0 && noSubmit.errors.length === 1, "应明确报出能力不足");

const noVerify = await verifyState({ fetchBank: async () => ({}) }, {});
ok(noVerify.ok === false, "没有 verify 就不能给结论（铁律 3）");
ok(noVerify.mismatches[0].type === "no-verify", "降级原因应是 no-verify");

const collected = await collectQuestions(
  { fetchBank: async () => ({ questions: [
    { id: "1", kind_dictText: "判断题", stem: "题干甲", optiona: "正确", optionb: "错误", correctAnswer: "B" },
    { id: "2", stem: "题干乙", options: ["甲", "乙"], answer: "A" },
    { nope: true }
  ] }) },
  {}
);
ok(collected.count === 2, "抽题应归一成功两条，缺题干的被丢掉");
ok(collected.skipped === 1, "缺题干的题应被计入 skipped");
ok(collected.questions[0].kind === "judge", "kind_dictText 优先于私有数字码");
ok(collected.questions[0].answer.join("") === "B", "判断题答案应保持字母");
ok(collected.questions[1].kind === "single", "没给题型时按单选兜底");

const submitted = await submitAnswers(
  { submitAnswer: async (ctx, item) => ({ ok: item.answer === "A", serverFeedback: { score: 1 } }) },
  {},
  [{ questionId: "q1", answer: "A" }, { questionId: "q2", answer: "B" }]
);
ok(submitted.submitted === 2, "两题都应提交");
ok(submitted.ok === false, "有一题被平台判失败时整体不应算成功");
ok(submitted.feedback[0].serverFeedback.score === 1, "服务端判分反馈必须带回");

// ---------- 3. 仓库里的适配器 ----------
const list = listAdapters();
ok(list.length >= 4, "仓库里应有至少 4 个适配器目录");
ok(list.some((a) => a.name === "_template"), "应保留 _template");

// —— 从仓库外目录执行 CLI 也要能找到适配器：目录按包根解析，不看 cwd ——
const HERE = path.dirname(fileURLToPath(import.meta.url));
const BIN = path.join(HERE, "..", "bin", "classcope.mjs");
const cwd0 = process.cwd();
process.chdir(os.tmpdir());
let probeCli = "";
let probeErr = null;
try {
  probeCli = execFileSync(process.execPath, [BIN, "probe"], { cwd: process.cwd(), encoding: "utf8" });
} catch (e) {
  probeErr = e;
} finally {
  process.chdir(cwd0);
}
ok(probeErr === null
  && /平台能力矩阵/.test(probeCli)
  && probeCli.indexOf("未发现适配器目录") < 0
  && ["itest", "example", "zhihuishu"].every((n) => probeCli.indexOf(n) >= 0)
  && listAdapters().length >= 4,
  "从仓库外目录执行 classcope probe 应正常列出适配器（回归：cwd bug）");
ok(list.every((a) => a.caps || a.capError), "每个适配器都应能读到能力声明或给出错误");

ok(normKind("判断题") === "judge" && normKind("多选题") === "multi"
  && normKind("单选题") === "single" && normKind("填空题") === "blank",
  "题型中文名应归一");
const nq = normalizeQuestion({ id: "x", kind: "1", kind_dictText: "判断题", stem: "题干", correctAnswer: "A" });
ok(nq.kind === "judge", "kind_dictText 必须优先于数字题型码");

console.log("adapter tests: OK (" + passed + " checks)");