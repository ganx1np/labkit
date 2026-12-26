/**
 * 待复验清单的契约测试（离线）。
 *
 * 守两条：
 *   1. 每个 verified=false 的槽位都必须写清「缺什么条件 / 怎么复验 / 复验后改哪一处」；
 *   2. 清单本身不能漏项、不能出现没写条件的条目。
 *
 * 第 1 条的价值：以后有人新增一个 verified=false 却忘了写复验条件，测试立刻挂 ——
 * 而不是等到半年后有人问「这格为什么是空的」。
 */
import assert from "node:assert";
import { loadRecipes, getRecipe } from "../lib/recipes.mjs";
import {
  collectReverify,
  collectRecipeSlots,
  summarizeReverify,
  findIncomplete,
  REVERIFY_STATUS,
} from "../lib/reverify.mjs";
import { renderReverify, statusLabel } from "../lib/cli-reverify.mjs";

let passed = 0;
function ok(cond, msg) { assert.ok(cond, msg); passed += 1; }
function eq(a, b, msg) { assert.deepEqual(a, b, msg); passed += 1; }

const recipes = loadRecipes();
const entries = collectReverify(recipes);

// 1) 清单收集
ok(entries.length >= 6, "至少有六条待复验槽位");
eq(findIncomplete(entries).length, 0, "每条都写清了复验条件");

// 2) 统计
const sum = summarizeReverify(entries);
eq(sum.total, entries.length, "统计总数一致");
eq(sum.unspecified, 0, "没有「未写条件」的条目");
ok(sum.blocked >= 1, "有「缺条件」的条目");
ok(sum.notApplicable >= 1, "有「不适用」的条目");

// 3) 智慧树：四个槽位
const Z = getRecipe("zhihuishu");
const zs = collectRecipeSlots(Z);
eq(zs.length, 4, "智慧树四个待复验槽位");
const vid = zs.find((s) => s.path === "video");
ok(vid, "有 video 槽位");
eq(vid.status, REVERIFY_STATUS.BLOCKED, "视频槽位是「缺条件」");
ok(vid.condition.indexOf("studyStatus") >= 0, "条件里点明 studyStatus");
ok(vid.steps.length >= 3, "步骤不少于三条");
ok(vid.evidence.indexOf("URL") >= 0, "证据要求完整 URL");
ok(vid.onVerified.indexOf("verified") >= 0, "复验后要改 verified");
const sub = zs.find((s) => s.path === "endpoints.submitAnswer");
ok(sub && sub.steps.length >= 2, "交卷槽位有步骤");
ok(sub && sub.evidence.indexOf("URL") >= 0, "交卷槽位要求完整 URL");

// 4) 判定为不适用的槽位
const I = getRecipe("itest");
const is = collectRecipeSlots(I);
eq(is.length, 1, "iTEST 一个待复验槽位");
eq(is[0].status, REVERIFY_STATUS.NOT_APPLICABLE, "iTEST 判定不适用");
const G = getRecipe("generic");
const gs = collectRecipeSlots(G);
eq(gs[0].status, REVERIFY_STATUS.NOT_APPLICABLE, "兜底配方不适用");

// 5) 渲染
const lines = renderReverify(entries).join("\n");
ok(lines.indexOf("zhihuishu") >= 0, "渲染里有平台名");
ok(lines.indexOf("endpoints.submitAnswer") >= 0, "渲染里有槽位路径");
ok(statusLabel(REVERIFY_STATUS.BLOCKED).text.length > 0, "状态标签有文字");

console.log("reverify tests: OK (" + passed + " checks)");