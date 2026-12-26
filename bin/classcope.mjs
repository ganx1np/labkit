#!/usr/bin/env node
/**
 * classcope —— 实验室 / 高校学习平台自动化研究工具包（CLI 入口）。
 *
 * 设计约束：只用 Node 内置模块，零第三方运行时依赖，
 * 因此 clone 下来就能 node bin/classcope.mjs 直接跑。
 *
 * 命令面：
 *   doctor      四层环境自检（运行时 / 浏览器 / 登录态 / 平台可达）
 *   probe       平台能力矩阵（L0~L3）
 *   platforms   已知平台与站点
 *   bank        题库统计 / 本地检索（不需要任何 AI）
 *   answer      让引擎回答一道题（lookup / byok / hybrid）
 *   exam        五段式考试闭环（抽题 → 作答 → 落库 → 回读，回读握否决权）
 *   reverify    待复验清单：还没实测的槽位，缺什么条件、怎么补
 *   engine      查看或设置引擎配置（Key 只走环境变量）
 *   serve       启动本地端口，供其他电脑 / 其他工具接入
 *
 * @module bin/classcope
 */
import { runDoctor, PLATFORMS } from "../lib/doctor.mjs";
import { levelOf, LEVELS, CAPS } from "../lib/caps.mjs";
import { loadBank, lookup } from "../lib/bank.mjs";
import { createLookupEngine, createByokEngine, createHybridEngine } from "../lib/engine.mjs";
import { startServer } from "../lib/server.mjs";
import { loadConfig, saveConfig, resolveBankFiles } from "../lib/config.mjs";
import { parseArgs, splitOptions } from "../lib/args.mjs";
import { listAdapters, loadAdapter, adaptersDir } from "../lib/adapter.mjs";
import { cmdDetect, cmdCheck } from "../lib/cli-detect.mjs";
import { cmdCapture } from "../lib/cli-capture.mjs";
import { cmdExam } from "../lib/cli-exam.mjs";
import { cmdProgress } from "../lib/cli-progress.mjs";
import { cmdReverify } from "../lib/cli-reverify.mjs";
import { PHASES, evaluatePhases, STATUS } from "../lib/phases.mjs";
import fs from "node:fs";
import path from "node:path";

const C = {
  reset: "\u001b[0m", dim: "\u001b[2m", bold: "\u001b[1m",
  red: "\u001b[31m", green: "\u001b[32m", yellow: "\u001b[33m", cyan: "\u001b[36m"
};

function paint(status, text) {
  if (status === "PASS") return C.green + text + C.reset;
  if (status === "WARN") return C.yellow + text + C.reset;
  if (status === "FAIL") return C.red + text + C.reset;
  return C.dim + text + C.reset;
}

function pad(s, n) {
  const len = [...String(s)].reduce((a, ch) => a + (ch.charCodeAt(0) > 255 ? 2 : 1), 0);
  return String(s) + " ".repeat(Math.max(0, n - len));
}

function confColor(c) {
  if (c === "high") return C.green;
  if (c === "mid") return C.yellow;
  return C.red;
}

/**
 * 取本次要用的题库文件列表。
 * @param {object} f 参数解析结果
 * @param {object} cfg 配置
 * @returns {string[]} 题库文件（相对路径）
 */
function pickBankFiles(f, cfg) {
  const b = f.flags.bank;
  if (Array.isArray(b)) return b.map(String);
  if (typeof b === "string") return b.split(",").map((s) => s.trim()).filter(Boolean);
  return cfg.bank || [];
}

/**
 * 按模式构造答案引擎。
 * @param {string} mode lookup / byok / hybrid
 * @param {object} p 部件
 * @returns {object} 引擎
 */
function buildEngine(mode, p) {
  if (mode === "byok") {
    return createByokEngine({
      baseUrl: p.baseUrl, apiKey: p.apiKey, model: p.model,
      protocol: p.protocol, bank: p.bank
    });
  }
  if (mode === "hybrid") {
    const byok = createByokEngine({
      baseUrl: p.baseUrl, apiKey: p.apiKey, model: p.model,
      protocol: p.protocol, bank: p.bank
    });
    return createHybridEngine({ bank: p.bank, byok: byok });
  }
  return createLookupEngine(p.bank);
}

// ---------------------------------------------------------------- doctor

async function cmdDoctor(args) {
  const f = parseArgs(args);
  const defaultState = path.join(process.cwd(), "classcope.state.json");
  const stateFile = f.flags.state ? String(f.flags.state)
    : (fs.existsSync(defaultState) ? defaultState : "");
  const res = await runDoctor({
    skipNetwork: args.includes("--skip-network"),
    cdpPort: 9333,
    stateFile: stateFile,
    phaseMode: f.flags.mode ? String(f.flags.mode) : undefined,
    platform: f.flags.platform ? String(f.flags.platform) : undefined
  });
  if (args.includes("--json")) {
    console.log(JSON.stringify(res, null, 2));
    return res.summary.FAIL > 0 ? 1 : 0;
  }
  console.log("");
  console.log(C.bold + "classcope doctor" + C.reset + C.dim + "  环境自检（先自检，再速刷）" + C.reset);
  console.log(C.dim + "生成时间 " + res.generatedAt + C.reset);
  console.log("");
  console.log("  " + C.bold + "层级  检查项" + C.reset + "                " + C.bold + "状态" + C.reset + "  详情");
  console.log("  " + C.dim + "-".repeat(78) + C.reset);
  for (const r of res.rows) {
    console.log("  " + pad(r.level, 5) + " " + pad(r.name, 22) + " " + paint(r.status, pad(r.status, 6)) + " " + r.detail);
    if (r.fix) console.log("        " + C.cyan + "修复：" + r.fix + C.reset);
  }
  console.log("");
  const s = res.summary;
  const verdict = s.FAIL > 0 ? C.red + "环境不满足：先修 FAIL 项再继续" + C.reset
    : (s.WARN > 0 ? C.yellow + "环境基本满足：WARN 项可能导致部分平台不可用" + C.reset
    : C.green + "环境满足：可以进入 probe -> bank -> answer" + C.reset);
  console.log("  结论：" + verdict);
  console.log("  统计：PASS " + s.PASS + " / WARN " + s.WARN + " / FAIL " + s.FAIL + " / SKIP " + s.SKIP);
  if (res.phase) {
    console.log("  阶段：" + C.cyan + res.phase.verdict + C.reset);
    console.log("  下一步：" + (res.phase.nextAction || "—"));
    if (res.phase.blocked.length && res.phase.retryFrom) {
      console.log("  重做：" + C.yellow + "从 " + res.phase.retryFrom + " 重做即可，不必整链重跑" + C.reset);
    }
  }
  console.log("");
  return s.FAIL > 0 ? 1 : 0;
}

// ---------------------------------------------------------------- probe

function cmdProbe(args) {
  const dir = adaptersDir();
  let names = [];
  try {
    names = fs.readdirSync(dir).filter((d) => {
      try { return fs.statSync(path.join(dir, d)).isDirectory(); } catch (e) { return false; }
    }).filter((d) => d !== "_template");
  } catch (e) { }
  if (!names.length) {
    console.log("未发现适配器目录：" + dir);
    return 0;
  }
  console.log("");
  console.log(C.bold + "平台能力矩阵（声明级别，非实时探测）" + C.reset);
  console.log("");
  const head = "  " + pad("平台", 14) + pad("级别", 8) + "能力";
  console.log(head);
  console.log("  " + C.dim + "-".repeat(74) + C.reset);
  for (const n of names) {
    try {
      const cfg = JSON.parse(fs.readFileSync(path.join(dir, n, "capabilities.json"), "utf8"));
      const lv = levelOf(cfg.caps);
      const on = CAPS.filter((c) => cfg.caps && cfg.caps[c.key]).map((c) => c.label).join("、");
      console.log("  " + pad(n, 14) + C.cyan + pad(lv + " " + (LEVELS.find((l) => l.id === lv) || {}).name, 8) + C.reset + (on || "无"));
    } catch (e) {
      console.log("  " + pad(n, 14) + C.red + "读取失败" + C.reset + " " + e.message);
    }
  }
  console.log("");
  console.log(C.dim + "提示：L0 只读速刷 / L1 带落库 / L2 进度闭环 / L3 考试闭环" + C.reset);
  console.log("");
  return 0;
}

// ---------------------------------------------------------------- bank

/**
 * 打印一次检索结果。
 * @param {object} r lookup 结果
 */
function printLookup(r) {
  const ans = r.answer && r.answer.length ? r.answer.join("") : "—";
  console.log("");
  console.log("  " + C.bold + "答案" + C.reset + "  " + C.green + ans + C.reset
    + "   " + confColor(r.confidence) + "置信度 " + r.confidence + C.reset
    + C.dim + "  相似度 " + r.score + C.reset);
  console.log("  " + C.bold + "方式" + C.reset + "  " + r.method);
  for (const ev of r.evidence || []) {
    console.log("  " + C.bold + "依据" + C.reset + "  " + C.dim + ev.type + C.reset + "  " + ev.ref);
  }
  if (!r.hit) {
    console.log("");
    console.log("  " + C.yellow + "题库未命中 —— 换 hybrid 模式可让模型兜底（但模型只给建议）" + C.reset);
  }
  console.log("");
}

async function cmdBank(args) {
  const f = parseArgs(args);
  const cfg = loadConfig();
  const files = resolveBankFiles(pickBankFiles(f, cfg), cfg.configDir || process.cwd());
  const bank = loadBank(files);
  const stem = f.flags.stem;

  if (stem) {
    const r = lookup(bank, { stem: String(stem), options: splitOptions(f) });
    if (f.flags.json) {
      console.log(JSON.stringify(r, null, 2));
    } else {
      printLookup(r);
    }
    return r.hit ? 0 : 1;
  }

  const sources = new Map();
  const kinds = new Map();
  for (const q of bank.list) {
    sources.set(q.source, (sources.get(q.source) || 0) + 1);
    if (q.kind) kinds.set(q.kind, (kinds.get(q.kind) || 0) + 1);
  }
  if (f.flags.json) {
    console.log(JSON.stringify({
      files: files, questions: bank.list.length,
      uniqueFingerprints: bank.byFp.size,
      sources: Object.fromEntries(sources), kinds: Object.fromEntries(kinds)
    }, null, 2));
    return 0;
  }

  console.log("");
  console.log(C.bold + "classcope bank" + C.reset + C.dim + "  本地题库（不需要任何 AI）" + C.reset);
  console.log("");
  console.log("  " + pad("题库文件", 42) + pad("题目数", 10));
  for (const file of files) {
    const one = loadBank([file]);
    console.log("  " + pad(path.basename(file), 42) + pad(String(one.list.length), 10));
  }
  console.log("");
  console.log("  " + pad("题目总数", 12) + bank.list.length);
  console.log("  " + pad("去重指纹", 12) + bank.byFp.size);
  console.log("  " + pad("来源分布", 12) + (sources.size ? "" : "—"));
  for (const [k, v] of sources) console.log("    " + pad(String(k), 24) + v + " 题");
  console.log("");
  console.log(C.dim + "检索用法：classcope bank --stem \"题干\"" + C.reset);
  console.log(C.dim + "引擎用法：classcope answer --stem \"题干\" --mode lookup|byok|hybrid" + C.reset);
  console.log("");
  return 0;
}

// ---------------------------------------------------------------- answer

async function cmdAnswer(args) {
  const f = parseArgs(args);
  const cfg = loadConfig();
  const stem = f.flags.stem;
  if (!stem) {
    console.log(C.red + "缺少题干：请用 --stem \"题干\"" + C.reset);
    return 2;
  }
  const mode = String(f.flags.mode || cfg.engine.mode || "lookup");
  if (!["lookup", "byok", "hybrid"].includes(mode)) {
    console.log(C.red + "未知模式：" + mode + "（可用：lookup / byok / hybrid）" + C.reset);
    return 2;
  }
  const baseUrl = String(f.flags["base-url"] || cfg.engine.baseUrl || "");
  const model = String(f.flags.model || cfg.engine.model || "");
  const protocol = String(f.flags.protocol || cfg.engine.protocol || "auto");
  const apiKey = cfg.engine.apiKey || "";

  if (mode !== "lookup" && (!baseUrl || !apiKey)) {
    console.log("");
    console.log(C.yellow + "  " + mode + " 模式需要你自己的 AI 端点与 Key：" + C.reset);
    console.log("    端点：--base-url https://your-endpoint/v1  （或写进 classcope.config.json）");
    console.log("    Key ：只从环境变量读，不落盘、不进命令行参数");
    console.log("    Windows PowerShell：$env:CLASSCOPE_API_KEY = \"sk-...\"");
    console.log("");
    console.log(C.dim + "  没有 AI 也可以用：--mode lookup（纯本地检索）" + C.reset);
    console.log("");
    return 2;
  }

  const bank = loadBank(resolveBankFiles(pickBankFiles(f, cfg), cfg.configDir || process.cwd()));
  const engine = buildEngine(mode, { bank, baseUrl, apiKey, model, protocol });
  const out = await engine.answer({
    stem: String(stem),
    options: splitOptions(f),
    kind: f.flags.kind ? String(f.flags.kind) : undefined,
    questionId: f.flags.id ? String(f.flags.id) : undefined
  });

  if (f.flags.json) {
    console.log(JSON.stringify(out, null, 2));
    return out.needsReview ? 1 : 0;
  }
  console.log("");
  console.log("  " + C.bold + "题目" + C.reset + "  " + String(stem));
  const ans = out.answer && out.answer.length ? out.answer.join("") : "—";
  const shown = (out.answerText && out.answerText.length) ? out.answerText : ans;
  console.log("  " + C.bold + "答案" + C.reset + "  " + (out.answerText ? C.green + shown + C.reset : (out.answer && out.answer.length ? C.green + ans + C.reset : C.red + ans + C.reset))
    + "   " + confColor(out.confidence) + "置信度 " + out.confidence + C.reset
    + (out.score !== undefined ? C.dim + "  相似度 " + out.score + C.reset : ""));
  console.log("  " + C.bold + "引擎" + C.reset + "  " + out.engine + " / " + out.method);
  for (const ev of out.evidence || []) {
    console.log("  " + C.bold + "依据" + C.reset + "  " + C.dim + ev.type + C.reset + "  " + ev.ref);
  }
  console.log("  " + C.bold + "状态" + C.reset + "  "
    + (out.needsReview ? C.yellow + "需人工复核（模型只是建议，回读才是裁决）" + C.reset
      : C.green + "可直接采用" + C.reset));
  console.log("");
  return out.needsReview ? 1 : 0;
}

// ---------------------------------------------------------------- engine

async function cmdEngine(args) {
  const f = parseArgs(args);
  const cfg = loadConfig();
  const changed = [];
  if (f.flags["set-mode"]) { cfg.engine.mode = String(f.flags["set-mode"]); changed.push("mode=" + cfg.engine.mode); }
  if (f.flags["set-base-url"]) { cfg.engine.baseUrl = String(f.flags["set-base-url"]); changed.push("baseUrl=" + cfg.engine.baseUrl); }
  if (f.flags["set-model"]) { cfg.engine.model = String(f.flags["set-model"]); changed.push("model=" + cfg.engine.model); }
  if (f.flags["set-protocol"]) { cfg.engine.protocol = String(f.flags["set-protocol"]); changed.push("protocol=" + cfg.engine.protocol); }
  if (changed.length) {
    const p = saveConfig(cfg);
    console.log("");
    console.log(C.green + "已写入 " + p + C.reset);
    console.log("  " + changed.join("   "));
    console.log(C.dim + "  apiKey 不会被写进文件：只走 CLASSCOPE_API_KEY 或运行时 POST /engine 注入" + C.reset);
  }

  console.log("");
  console.log(C.bold + "classcope engine" + C.reset + C.dim + "  引擎配置（Key 只在内存）" + C.reset);
  console.log("");
  console.log("  " + pad("配置文件", 14) + (cfg.configExists ? cfg.configPath : C.dim + "（未创建，用默认值）" + C.reset));
  console.log("  " + pad("模式", 14) + cfg.engine.mode);
  console.log("  " + pad("端点", 14) + (cfg.engine.baseUrl || C.dim + "（未配置）" + C.reset));
  console.log("  " + pad("模型", 14) + (cfg.engine.model || C.dim + "（未配置）" + C.reset));
  console.log("  " + pad("协议", 14) + cfg.engine.protocol + C.dim + "  (auto=OpenAI 优先，失败转 Anthropic)" + C.reset);
  console.log("  " + pad("Key", 14) + (cfg.engine.apiKeyPresent ? C.green + "已配置（来自环境变量，不落盘）" + C.reset : C.dim + "未配置" + C.reset));
  console.log("  " + pad("端口", 14) + cfg.server.host + ":" + cfg.server.port + (cfg.server.token ? C.yellow + "  令牌已启用" + C.reset : ""));

  const port = cfg.server.port;
  try {
    const res = await fetch("http://127.0.0.1:" + port + "/health");
    const j = await res.json();
    console.log("  " + pad("运行中", 14) + C.green + "是" + C.reset + "  模式 " + j.mode
      + "  AI " + (j.ai ? "已配置 " + j.model : "未配置")
      + "  题库 " + j.questions + " 题");
  } catch (e) {
    console.log("  " + pad("运行中", 14) + C.dim + "否（classcope serve 可启动本地端口）" + C.reset);
  }
  console.log("");
  return 0;
}

// ---------------------------------------------------------------- serve

async function cmdServe(args) {
  const f = parseArgs(args);
  const cfg = loadConfig();
  const host = String(f.flags.host || cfg.server.host || "127.0.0.1");
  const port = f.flags.port !== undefined ? Number(f.flags.port) : (cfg.server.port || 8787);
  const token = String(f.flags.token || cfg.server.token || "");
  const mode = String(f.flags.mode || cfg.engine.mode || "lookup");
  const protocol = String(f.flags.protocol || cfg.engine.protocol || "auto");
  const bank = loadBank(resolveBankFiles(pickBankFiles(f, cfg), cfg.configDir || process.cwd()));

  let s;
  try {
    s = await startServer({
      bank, port, host,
      token: token || undefined,
      mode,
      baseUrl: cfg.engine.baseUrl,
      apiKey: cfg.engine.apiKey,
      model: cfg.engine.model,
      protocol: protocol
    });
  } catch (e) {
    console.log(C.red + "端口启动失败：" + ((e && e.message) || e) + C.reset);
    return 1;
  }

  const d = s.describe();
  console.log("");
  console.log(C.bold + "classcope serve" + C.reset + C.dim + "  本地端口已启动" + C.reset);
  console.log("");
  console.log("  " + C.bold + "监听" + C.reset + "    http://" + host + ":" + s.port);
  const aiDesc = d.ai ? ("已配置 " + d.model) : ("未配置" + (mode === "lookup" ? "，lookup 仍可用" : ""));
  console.log("  " + C.bold + "模式" + C.reset + "    " + d.mode + "（AI " + aiDesc + "）");
  console.log("  " + C.bold + "题库" + C.reset + "    " + d.questions + " 题");
  console.log("  " + C.bold + "令牌" + C.reset + "    " + (token ? C.yellow + "已启用（对外暴露请务必带上）" + C.reset : C.dim + "未启用（仅本机可访问）" + C.reset));
  console.log("");
  console.log("  " + C.bold + "路由" + C.reset);
  console.log("    GET  /                        接口说明页");
  console.log("    GET  /health                  引擎状态（不回显 Key）");
  console.log("    POST /engine                  注入你自己的 baseUrl / apiKey / model / protocol");
  console.log("    POST /answer                  给一道题，拿答案 + 置信度 + 依据");
  console.log("    POST /v1/chat/completions     OpenAI 兼容透传（当模型网关用）");
  console.log("");
  console.log("  " + C.dim + "示例：" + C.reset);
  console.log(C.dim + "    curl -X POST http://127.0.0.1:" + s.port + "/answer -H \"content-type: application/json\" \\" + C.reset);
  console.log(C.dim + "      -d \"{\\\"stem\\\":\\\"电气设备着火时，首先应该？\\\"}\"" + C.reset);
  console.log("");
  console.log(C.dim + "  按 Ctrl+C 停止" + C.reset);
  console.log("");

  const stop = () => {
    console.log("");
    console.log(C.dim + "classcope serve 已停止" + C.reset);
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  return new Promise(() => { });
}

/**
 * 适配器契约自检：每个适配器是否满足 login / fetchBank / verify 三件套。
 * @param {string[]} args 参数（可指定适配器名）
 * @returns {Promise<number>} 退出码
 */
async function cmdAdapter(args) {
  const list = listAdapters();
  if (!list.length) {
    console.log("未发现适配器目录：adapters/<platform>/");
    return 0;
  }
  const only = args.filter((a) => !a.startsWith("--"));
  if (only.length) {
    const item = list.find((a) => a.name === only[0]);
    if (!item) {
      console.log(C.red + "没有这个适配器：" + only[0] + C.reset);
      return 1;
    }
    const loaded = await loadAdapter(item.name);
    const ck = loaded.check;
    console.log("");
    console.log(C.bold + "适配器 " + loaded.name + C.reset + C.dim + "  契约自检" + C.reset);
    console.log("");
    console.log("  " + pad("能力等级", 14) + loaded.level);
    console.log("  " + pad("必需函数", 14) + (ck.missing.length ? C.red + ck.missing.join(", ") + C.reset : C.green + "齐全" + C.reset));
    console.log("  " + pad("可选动作", 14) + (ck.optional.length ? ck.optional.join(", ") : C.dim + "无（只读 L0）" + C.reset));
    console.log("  " + pad("NOTES.md", 14) + (item.hasNotes ? "有" : C.yellow + "缺（踩坑笔记）" + C.reset));
    for (const err of ck.errors) console.log("  " + C.red + "✗ " + err + C.reset);
    console.log("");
    return ck.ok ? 0 : 1;
  }

  console.log("");
  console.log(C.bold + "classcope adapter" + C.reset + C.dim + "  适配器契约自检" + C.reset);
  console.log("");
  console.log("  " + pad("平台", 14) + pad("级别", 8) + pad("契约", 12) + "说明");
  console.log("  " + C.dim + "-".repeat(74) + C.reset);
  let bad = 0;
  for (const item of list) {
    const loaded = await loadAdapter(item.name);
    const ck = loaded.check;
    if (!ck.ok) bad += 1;
    const status = ck.ok ? C.green + "通过" + C.reset : C.red + "不通过" + C.reset;
    const note = ck.ok
      ? ("实现 " + ck.optional.length + " 个可选动作" + (item.hasNotes ? "，含踩坑笔记" : "，缺 NOTES.md"))
      : (ck.errors[0] || "");
    console.log("  " + pad(item.name, 14) + pad(loaded.level, 8) + pad(status, 12) + note);
  }
  console.log("");
  console.log("  " + (bad ? C.red + bad + " 个适配器未满足契约" + C.reset : C.green + "全部适配器满足契约" + C.reset));
  console.log(C.dim + "  契约：login / fetchBank / verify 必需 —— 见 docs/ADAPTER-CONTRACT.md" + C.reset);
  console.log("");
  return bad ? 1 : 0;
}
// ---------------------------------------------------------------- 分发

const args = process.argv.slice(2);
/**
 * phases：打印 s0~s9 阶段契约；给了状态文件就评估当前走到哪一步。
 * @param {object} f 参数解析结果
 * @returns {number} 退出码
 */
function cmdPhases(f) {
  console.log("");
  console.log(C.bold + "classcope phases" + C.reset + C.dim + "  s0~s9 操作阶段契约（顺序固定，不许跳段）" + C.reset);
  console.log("");
  let state = null;
  if (f.flags.state) {
    try {
      state = JSON.parse(fs.readFileSync(String(f.flags.state), "utf8"));
    } catch (e) {
      console.log("  " + C.red + "读不到状态文件：" + e.message + C.reset);
      return 1;
    }
  }
  const ev = evaluatePhases(state, { mode: f.flags.mode ? String(f.flags.mode) : undefined, platform: f.flags.platform ? String(f.flags.platform) : undefined });
  console.log("  " + pad("阶段", 8) + pad("名称", 12) + pad("状态", 10) + "裁决信号");
  console.log("  " + C.dim + "-".repeat(100) + C.reset);
  for (const p of ev.phases) {
    const label = p.status === STATUS.DONE ? "完成" : (p.status === STATUS.READY ? "可执行" : (p.status === STATUS.SKIPPED ? "已跳过" : "阻断"));
    const color = p.status === STATUS.DONE ? C.green : (p.status === STATUS.READY ? C.cyan : C.red);
    const tail = p.branch === "video" ? C.dim + "  [支线，可跳过]" + C.reset : "";
    console.log("  " + pad(p.id, 8) + pad(p.name, 12) + color + pad(label, 10) + C.reset + C.dim + p.verdict + C.reset + tail);
    if (p.status !== STATUS.READY && p.reason) console.log("        " + C.yellow + p.reason + C.reset);
  }
  console.log("");
  console.log("  " + C.bold + "结论：" + C.reset + ev.verdict);
  if (ev.nextAction) console.log("  " + C.bold + "下一步：" + C.reset + ev.nextAction);
  if (ev.retryFrom && ev.blocked.length) console.log("  " + C.yellow + "重做：从 " + ev.retryFrom + " 开始，不必整链重跑" + C.reset);
  for (const w of ev.warnings) console.log("  " + C.yellow + "告警：" + w + C.reset);
  console.log("");
  console.log("  " + C.dim + "阶段是数据（lib/phases.mjs），不是文档口号——顺序由测试守着。" + C.reset);
  console.log("");
  return 0;
}

/** 已实现的子命令（帮助与「未知命令」提示共用一份，避免两处漂移）。 */
const COMMANDS = [
  "doctor", "probe", "platforms", "bank", "answer", "engine", "serve",
  "adapter", "detect", "check", "capture", "phases", "exam", "progress", "reverify"
];

/**
 * 尚未实现的占位命令：程序里**没有**这四个子命令。
 *
 * 敲了会提示「未知命令」并以非零退出 —— 不再静默打印帮助然后退出 0。
 * README 与 --help 都按这份名单标注，免得被当成现成的主流程。
 */
const PLACEHOLDERS = ["login", "sync", "drill", "record"];

const cmd = args[0] || "help";
const rest = args.slice(1);

if (cmd === "doctor") {
  process.exit(await cmdDoctor(rest));
} else if (cmd === "probe") {
  process.exit(cmdProbe(rest));
} else if (cmd === "platforms") {
  for (const k of Object.keys(PLATFORMS)) console.log("  " + pad(k, 14) + PLATFORMS[k].name + "  " + PLATFORMS[k].host);
  process.exit(0);
} else if (cmd === "bank") {
  process.exit(await cmdBank(rest));
} else if (cmd === "answer") {
  process.exit(await cmdAnswer(rest));
} else if (cmd === "engine") {
  process.exit(await cmdEngine(rest));
} else if (cmd === "phases") {
  process.exit(cmdPhases(parseArgs(rest)));
} else if (cmd === "detect") {
  process.exit(cmdDetect(parseArgs(rest)));
} else if (cmd === "check") {
  process.exit(await cmdCheck(parseArgs(rest), rest));
} else if (cmd === "capture") {
  process.exit(await cmdCapture(parseArgs(rest), rest));
} else if (cmd === "exam") {
  process.exit(await cmdExam(parseArgs(rest), rest));
} else if (cmd === "progress") {
  process.exit(await cmdProgress(parseArgs(rest), rest));
} else if (cmd === "reverify") {
  process.exit(cmdReverify(parseArgs(rest)));
} else if (cmd === "adapter") {
  process.exit(await cmdAdapter(rest));
} else if (cmd === "serve") {
  process.exit(await cmdServe(rest));
} else if (cmd === "help" || cmd === "--help" || cmd === "-h") {
  console.log("classcope —— 实验室/高校学习平台自动化研究工具包");
  console.log("");
  console.log("  classcope doctor            环境自检（四层：运行时/浏览器/登录态/平台可达）");
  console.log("  classcope probe             平台能力矩阵");
  console.log("  classcope platforms         已知平台与站点");
  console.log("  classcope bank              题库统计（--stem \"题干\" 直接检索，不需要 AI）");
  console.log("  classcope answer            引擎作答（--mode lookup|byok|hybrid）");
  console.log("  classcope engine            查看/设置引擎配置（--set-mode / --set-base-url / --set-model）");
  console.log("  classcope serve             启动本地端口（--port / --host / --token）");
  console.log("  classcope adapter           适配器契约自检（login / fetchBank / verify）");
  console.log("  classcope detect            平台指纹侦测（离线打分，排出候选配方）");
  console.log("  classcope check <recipe>    检查配方的端点是否真的存在（需 --base-url）");
  console.log("  classcope capture <抓包>    抓包 → 配方草稿（--live 是交互向导）");
  console.log("  classcope phases            打印 s0~s9 操作阶段契约（--state <file> 评估当前进度）");
  console.log("  classcope exam <platform>    五段式考试闭环（--driver cdp|fixture --plan <答案表>）");
  console.log("  classcope progress <platform> 学习进度回读（--var k=v --port 9333，只读）");
  console.log("  classcope reverify          待复验清单：verified=false 的槽位缺什么条件、怎么复验");
  console.log("");
  console.log("  " + C.yellow + "未实现的占位命令（当前不可用，敲了会提示「未知命令」并非零退出）：" + C.reset);
  console.log("    login    登录并落盘会话（待接扫码/验证码交互）");
  console.log("    sync     同步题库到本地（待接题库抽取与入库闸门）");
  console.log("    drill    本地速刷面板（待接独立发布）");
  console.log("    record   录制回放素材（待接 trace / 视频 / 计时）");
  console.log("");
  console.log("  典型顺序：doctor -> probe -> detect -> check -> phases -> exam（先 --driver fixture 离线演练）-> bank -> answer");
  console.log("  考试闭环：exam（抽题 -> 作答写入 -> 落库提交 -> 回读校验，回读握否决权）");
  console.log("");
  console.log("  操作秩序：s0~s9 阶段契约见 classcope phases —— 顺序固定，回读握否决权");
  console.log("");
  console.log("  三种引擎：lookup（纯本地，无需 AI）/ byok（你自己的 Key）/ hybrid（本地优先）");
  process.exit(0);
} else {
  // 未知命令：给出提示并以非零退出。
  // 原来这里静默打印帮助还退出 0 —— 调用方以为命令跑成功了，其实什么都没干。
  console.log("");
  if (String(cmd).startsWith("-")) {
    console.log(C.red + "未知选项：" + cmd + C.reset);
  } else {
    console.log(C.red + "未知命令：" + cmd + C.reset
      + (PLACEHOLDERS.indexOf(cmd) >= 0
        ? C.yellow + "（这是尚未实现的占位命令，当前不可用）" + C.reset : ""));
  }
  console.log("");
  console.log("  已实现的命令：");
  console.log("    " + COMMANDS.join(" / "));
  console.log("");
  console.log(C.dim + "  完整说明：classcope --help" + C.reset);
  console.log("");
  process.exit(2);
}
