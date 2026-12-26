/**
 * CLI 入口冒烟测试（离线：不联网、不碰真实平台、不碰浏览器）。
 *
 * 为什么需要这道防线（2026-12-26 实踩）：
 *   597 项断言全绿，`classcope exam` 却一敲就崩 ——
 *   lib/cli-exam.mjs 只写了 `export { parseVars } from "./args.mjs"`，
 *   那是「再导出」，**不产生局部绑定**；cmdExam 一用 parseVars 就抛
 *   ReferenceError: parseVars is not defined。
 *
 *   根因不是逻辑错，是**测试从没从命令入口真的跑过一条命令**：
 *   所有单测都直接 import lib/*.mjs，绕开了 bin/classcope.mjs 的分发层。
 *   这道测试补的就是那个洞 —— 从 bin/classcope.mjs 实际起进程执行子命令，
 *   断言退出码与关键输出，让 CI 以后能抓到这类问题。
 *
 * 覆盖四件事：
 *   1. `exam --driver fixture` 从命令入口跑通整条五段式链路，退出码 0；
 *   2. 未知命令给出提示并以非零退出（不再静默打印帮助然后退出 0）；
 *   3. login / sync / drill / record 四个占位命令同样非零退出；
 *   4. --help 把这四个占位命令标成「未实现」。
 *
 * @module test/cli-smoke
 */
import assert from "node:assert";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, "..");
const CLI = path.join(ROOT, "bin", "classcope.mjs");
const FIXTURE = path.join(ROOT, "data", "exam-fixture.json");

let passed = 0;
function ok(cond, msg) { assert.ok(cond, msg); passed += 1; }
function eq(a, b, msg) { assert.deepEqual(a, b, msg); passed += 1; }

/**
 * 真的起一个进程跑一条 CLI 命令（不 mock）。
 * @param {string[]} argv 命令与参数
 * @returns {{code:number|null, out:string}} 退出码与合并后的输出
 */
function run(argv) {
  const r = spawnSync(process.execPath, [CLI].concat(argv), {
    cwd: ROOT,
    encoding: "utf8",
    timeout: 120000
  });
  return {
    code: r.status,
    out: String(r.stdout || "") + String(r.stderr || "")
  };
}

// —— 1. exam 离线演练：从命令入口跑通整条链路 ——
const exam = run(["exam", "chaoxing", "--driver", "fixture", "--fixture", FIXTURE]);
eq(exam.code, 0, "exam 离线演练应退出码 0（实际 " + exam.code + "）\n" + exam.out);
ok(exam.out.indexOf("ReferenceError") < 0, "exam 不该抛 ReferenceError");
ok(exam.out.indexOf("离线演练") >= 0, "exam 应走 fixture 驱动（离线演练，不碰网络）");
ok(exam.out.indexOf("闭环成功") >= 0, "exam 应判「闭环成功」");
ok(exam.out.indexOf("允许归档") >= 0, "回读通过后应允许归档");
for (const stage of ["s1", "s3", "s4", "s5", "s6", "s7", "s9"]) {
  ok(exam.out.indexOf(stage) >= 0, "报告里应有阶段 " + stage);
}

// —— 2. 未知命令：提示 + 非零退出 ——
const unknown = run(["这命令不存在"]);
ok(unknown.code !== 0, "未知命令必须非零退出（实际 " + unknown.code + "）");
ok(unknown.out.indexOf("未知命令") >= 0, "未知命令要给出「未知命令」提示");
ok(unknown.out.indexOf("这命令不存在") >= 0, "提示里要带上命令名");

// —— 3. 四个占位命令：未实现，不许静默成功 ——
for (const p of ["login", "sync", "drill", "record"]) {
  const r = run([p]);
  ok(r.code !== 0, p + " 是未实现的占位命令，必须非零退出（实际 " + r.code + "）");
  ok(r.out.indexOf("未知命令") >= 0, p + " 应提示「未知命令」");
}

// —— 4. 帮助：把占位命令标出来 ——
const help = run(["--help"]);
eq(help.code, 0, "--help 应退出码 0");
ok(help.out.indexOf("未实现") >= 0, "帮助里要写明占位命令未实现");
for (const p of ["login", "sync", "drill", "record"]) {
  ok(help.out.indexOf(p) >= 0, "帮助里应点名占位命令 " + p);
}
const noArgs = run([]);
eq(noArgs.code, 0, "无参数应打印帮助并退出码 0");
ok(noArgs.out.indexOf("未实现") >= 0, "无参数时的帮助也要标出占位命令");

// —— 5. 阶段契约里的下一步命令名不能拼错 ——
//
// 踩过的坑：s4 的下一步曾写成「多一个 s」的错拼 —— 新手照抄就找不到命令，
// 而这正是本文件要消灭的那类问题。错拼用码点构造，免得这份源码里留下一个错命令名。
const WRONG = String.fromCharCode(99, 108, 97, 115, 115, 115, 99, 111, 112, 101);
const SHORT = String.fromCharCode(99, 108, 97, 115, 99, 111, 112, 101);
const stateFile = path.join(os.tmpdir(), "classcope-cli-smoke-state-" + process.pid + ".json");
fs.writeFileSync(stateFile, JSON.stringify({
  doctor: true, session: true, detected: true, recipe: true
}), "utf8");
for (const argv of [["phases", "--state", stateFile], ["phases", "--mode", "known", "--platform", "demo", "--state", stateFile]]) {
  const p = run(argv);
  eq(p.code, 0, "phases 应退出码 0：" + argv.join(" "));
  ok(p.out.indexOf("classcope exam") >= 0, "s4 的下一步应给出可执行的 exam 命令：" + argv.join(" "));
  ok(p.out.indexOf(WRONG) < 0, "命令名不能多字母（错拼出现）：" + argv.join(" "));
  ok(p.out.indexOf(SHORT) < 0, "命令名不能少字母：" + argv.join(" "));
}
try { fs.unlinkSync(stateFile); } catch (e) { /* 临时文件，忽略 */ }

console.log("cli-smoke tests: OK (" + passed + " checks)");
