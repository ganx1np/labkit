/**
 * 侦测 / 检查 / 选择 的契约测试（离线部分）。
 *
 * 覆盖：证据打分、冲突消解、形状匹配、路径渲染、降级回落。
 */
import assert from "node:assert";
import { detect, hostOf, pathOf } from "../lib/detect.mjs";
import { matchShape, renderPath, buildHeaders } from "../lib/probe.mjs";
import { selectRecipe } from "../lib/select.mjs";
import { loadRecipes, getRecipe } from "../lib/recipes.mjs";

let passed = 0;
function ok(cond, msg) { assert.ok(cond, msg); passed += 1; }

const recipes = loadRecipes();
ok(recipes.length >= 4, "配方库至少应有 4 份配方");
ok(getRecipe("example") !== null, "应能按 id 取到配方");
ok(getRecipe("not-exist") === null, "不存在的配方应返回 null");

// ---------- 1. 侦测打分 ----------
const r1 = detect({ url: "https://portal.example.edu/api/jeecg-boot/jcedutec/exam/myExamList" }, recipes);
ok(r1[0].id === "example", "范例平台的 URL 应识别为 example，实际 " + r1[0].id);
ok(r1[0].score >= 7, "host 命中 + 路径前缀命中，分数应 >= 7");
ok(r1[0].reasons.length >= 2, "应给出至少两条命中理由");

const r2 = detect({ host: "mooc1-api.chaoxing.com", apiPaths: ["/mooc1-api/"] }, recipes);
ok(r2[0].id === "chaoxing", "学习通接口域应识别为 chaoxing，实际 " + r2[0].id);

const r3 = detect({ storageKeys: ["pro__Access-Token"] }, recipes);
ok(r3[0].id === "example", "pro__Access-Token 是 JeecgBoot 系特征");

const r4 = detect({ url: "https://unknown-school.example.edu.cn/x" }, recipes);
ok(r4.every((r) => r.score <= 1), "无关站点不应得高分");
ok(r4.some((r) => r.conflicts.length > 0), "未命中的配方应标注冲突");

const r5 = detect({ host: "portal.example.edu", storageKeys: ["EGG"] }, recipes);
ok(r5[0].id === "example", "多证据时应叠加");

ok(hostOf("https://a.b.cn/x?y=1") === "a.b.cn", "hostOf 应正确取 host");
ok(pathOf("https://a.b.cn/x/y?z=1") === "/x/y", "pathOf 应正确取路径");

// ---------- 2. 形状与路径 ----------
ok(matchShape('{"result":{"a":1}}', { listIn: ["result"] }) === true, "顶层含期望字段即算符合");
ok(matchShape('{"data":1}', { listIn: ["result"] }) === false, "缺字段应算不符合");
ok(matchShape('not json', { listIn: ["result"] }) === false, "非 JSON 不算符合");
ok(matchShape('{}', {}) === true, "没有预期字段时按符合处理");
ok(renderPath("/x?ids={{id}}", { id: "7" }) === "/x?ids=7", "路径模板应渲染");
ok(renderPath("/x?ids={{id}}", {}) === "/x?ids={{id}}", "缺变量时保留占位符（不瞎填）");

const hdr = buildHeaders(getRecipe("example"), { token: "T1" });
ok(hdr["tenant-id"] === "0", "配方声明的请求头应被带上");
ok(hdr["x-access-token"] === "T1", "token 应被注入");

// ---------- 3. 选择与回落 ----------
const sel = await selectRecipe({ url: "https://unknown-school.example.edu.cn/x" }, { baseUrl: "" }, { recipes: recipes, maxProbe: 1 });
ok(sel.chosen === null, "无匹配时应不选任何配方");
ok(sel.fallback && sel.fallback.strategy === "dom", "应回落到 DOM 抽取");
ok(String(sel.fallback.next).indexOf("配方草稿") >= 0, "回落应提示去生成配方草稿");

console.log("detect tests: OK (" + passed + " checks)");