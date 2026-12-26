import assert from "node:assert";
import { fileURLToPath } from "node:url";
import { runDoctor } from "../lib/doctor.mjs";
import { levelOf } from "../lib/caps.mjs";

let passed = 0;
function ok(cond, msg) { assert.ok(cond, msg); passed += 1; }
function eq(a, b, msg) { assert.deepEqual(a, b, msg); passed += 1; }

const res = await runDoctor({ skipNetwork: true, cdpPort: 9333 });
ok(Array.isArray(res.rows) && res.rows.length >= 6, "doctor 应至少产出 6 条检查项");
ok(res.rows.some((r) => r.level === "L0"), "应包含 L0 运行时层检查");
ok(res.rows.some((r) => r.level === "L1"), "应包含 L1 浏览器层检查");
ok(res.rows.some((r) => r.level === "L2"), "应包含 L2 登录态层检查");
eq(levelOf({ "exam-read": true }), "L3", "有 exam-read 才是 L3");
eq(levelOf({ "write-back": true }), "L1", "只有 write-back 是 L1");
eq(levelOf({}), "L0", "什么都没有是 L0");

// —— 阶段契约接进 doctor ——
const os2 = await import("node:os");
const path2 = await import("node:path");
const fs2 = await import("node:fs");
const tmp = path2.join(os2.tmpdir(), "classcope-state-test.json");
fs2.writeFileSync(tmp, JSON.stringify({ doctor: true, session: true }), "utf8");
const res2 = await runDoctor({ skipNetwork: true, cdpPort: 9333, stateFile: tmp });
ok(res2.rows.some((r) => r.level === "L4"), "带状态快照时应产出 L4 阶段行");
ok(res2.phase && res2.phase.next === "s2", "阶段评估应指出下一步是 s2");
ok(res2.rows.some((r) => r.level === "L4" && r.name.indexOf("s0") >= 0), "L4 应逐段列出 s0~s9");
try { fs2.unlinkSync(tmp); } catch (e) { /* 临时目录，忽略 */ }

// —— 改名后不许漂移：package.json 的 name / bin 必须和仓库里的入口一致 ——
//    （2026-12-26 从 labkit 改名成 classcope 时加的守卫）
const HERE = path2.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path2.join(HERE, "..");
const pkg = JSON.parse(fs2.readFileSync(path2.join(ROOT_DIR, "package.json"), "utf8"));
eq(pkg.name, "classcope", "package.json 的 name 应该是 classcope");
eq(pkg.bin.classcope, "./bin/classcope.mjs", "bin 键应指向 bin/classcope.mjs");
ok(fs2.existsSync(path2.join(ROOT_DIR, "bin", "classcope.mjs")), "bin/classcope.mjs 必须真实存在");

console.log("doctor tests: OK (" + passed + " checks)");