/**
 * workflow YAML 的语法自检（纯 Node，零依赖）。
 *
 * 为什么需要这道防线（2026-12-25 实踩）：
 * GitHub 解析 workflow 文件失败时**不会**给你一行日志 —— 只报一句
 * `Invalid workflow file`，run 立刻 failure，而且**一个 job 都不起**。
 *
 * 更要命的是：**workflow 坏了，CI 里就没有任何 job 能跑** ——
 * 指望 CI 自己发现是死循环。所以这道检查必须发生在**提交之前**。
 *
 * 守的规则（YAML 1.2 block context）：
 *   ① plain scalar 里不能出现 ": "（冒号+空格）—— 会被当成 mapping；
 *   ② Tab 不能用于缩进。
 *
 * 规则来自实测校准（PyYAML 6.0.2 逐条对照），不是拍脑袋。
 */
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, "..");
const WF_DIR = path.join(ROOT, ".github", "workflows");
const COPY = path.join(ROOT, "ci", "github-actions.yml");

// 引号用码点构造：避免本文件自己被引号嵌套绊倒（今天就绊过一次）
const Q = String.fromCharCode(34);
const AP = String.fromCharCode(39);

let passed = 0;
function ok(cond, msg) { assert.ok(cond, msg); passed += 1; }
function eq(a, b, msg) { assert.deepEqual(a, b, msg); passed += 1; }

/** plain scalar 的起始特殊字符：出现这些就不是 plain scalar，不用查 ": "。 */
const SPECIAL = [AP, Q, "|", ">", "[", "{", "#", "&", "*", "!", "%", "@", "`"];

/**
 * 找出一段 YAML 里的语法雷。
 * @param {string} text 文件内容
 * @returns {Array<{line:number, why:string, text:string}>}
 */
export function findYamlHazards(text) {
  const problems = [];
  const lines = String(text || "").split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    if (raw.indexOf("\t") >= 0) {
      problems.push({ line: i + 1, why: "Tab 缩进", text: trimmed });
      continue;
    }
    const m = raw.match(/^(\s*)(-\s+)?([A-Za-z0-9_.\-]+):\s+(.*)$/);
    if (!m) continue;
    let value = m[4].trim();
    if (!value) continue;
    if (SPECIAL.indexOf(value[0]) >= 0) continue;
    const cut = value.indexOf(" #");
    if (cut >= 0) value = value.slice(0, cut);
    if (value.indexOf(": ") >= 0) {
      problems.push({ line: i + 1, why: "plain scalar 里含 ': '（YAML 会当成 mapping）", text: trimmed });
    }
  }
  return problems;
}

// 1) 自检器本身不能是摆设：它必须能抓到害人的那一句
const BROKEN_LINE = "        run: node -e " + Q + "console.log(" + AP + "runtime dependencies: 0" + AP + ")" + Q;
const BROKEN = [
  "name: ci",
  "jobs:",
  "  test:",
  "    steps:",
  "      - name: 零运行时依赖",
  BROKEN_LINE,
].join("\n");
const bad = findYamlHazards(BROKEN);
eq(bad.length, 1, "自检器要能抓到 plain scalar 里的 ': '");
eq(bad[0].line, 6, "报出行号");
ok(bad[0].why.indexOf(": ") >= 0, "要说清原因");

// 2) 合法写法不该被误报
const GOOD = [
  "name: ci",
  "on:",
  "  push:",
  "    branches: [main]",
  "jobs:",
  "  test:",
  "    name: node ${{ matrix.node }}",
  "    runs-on: ubuntu-latest",
  "    steps:",
  "      - uses: actions/checkout@v4",
  "      - name: 零运行时依赖",
  "        run: node --version && echo " + Q + "runtime dependencies = 0" + Q,
].join("\n");
eq(findYamlHazards(GOOD).length, 0, "合法写法不该被误报");
eq(findYamlHazards("      - name: x\n        run: " + AP + "node -e " + Q + "a: b" + Q + AP).length, 0,
  "单引号包裹是安全的");
eq(findYamlHazards("      - name: x\n        run: |\n          echo " + Q + "a: b" + Q).length, 0,
  "块标量是安全的");
eq(findYamlHazards("      - name: x\n        run: echo " + Q + "a:b" + Q).length, 0,
  "冒号后不跟空格是安全的");

// 3) 仓库里的 workflow 真的过了
ok(fs.existsSync(WF_DIR), "有 .github/workflows 目录");
const files = fs.readdirSync(WF_DIR).filter((f) => /\.ya?ml$/.test(f));
ok(files.length >= 1, "至少有一个 workflow");
for (const f of files) {
  const text = fs.readFileSync(path.join(WF_DIR, f), "utf8");
  const probs = findYamlHazards(text);
  eq(probs.length, 0, f + " 不该有 YAML 语法雷：" + JSON.stringify(probs));
  ok(text.indexOf("jobs:") >= 0, f + " 有 jobs");
  ok(/runs-on:/.test(text), f + " 有 runs-on");
  ok(text.indexOf("npm test") >= 0, f + " 跑了测试");
}

// 4) ci/ 副本已于 2026-12-25 删除（它存在的唯一理由是「App 推不进 .github/workflows/」，
//    用途是给「人」复制粘贴；网页会话路线验证可用之后，这理由就不成立了）。
//    现在正式位置是唯一来源，所以这条断言把「仓库里只有一份 workflow」变成硬规则：
//    将来若有人再把副本加回来、或拿副本去覆盖正式文件，CI 会当场拦住。
ok(!fs.existsSync(COPY),
  "ci/github-actions.yml 副本必须已删除：workflow 只保留 .github/workflows/ 下一份");

console.log("workflow-yaml tests: OK (" + passed + " checks)");