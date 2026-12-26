/**
 * doctor —— 环境自检实现。
 *
 * 设计原则（大众化产品的第一原则）：
 *   1. 用户不该需要读懂你的错误栈，他只需要知道「下一步敲哪条命令」；
 *   2. 每条检查都必须能给出「状态 + 详情 + 可复制的修复动作」；
 *   3. 探测失败不等于工具坏了——很多是环境不满足，要说清楚是哪种。
 *
 * 四层检查：
 *   L0 运行时   Node 版本 / 目录可写 / 磁盘空间
 *   L1 浏览器   浏览器可执行文件 / Playwright 依赖 / 已有 CDP 会话
 *   L2 登录态   storage_state 是否存在且新鲜
 *   L3 平台     目标站点可达（HEAD 探测；403 视为「可达但需浏览器」）
 *
 * @module lib/doctor
 */
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import net from "node:net";
import https from "node:https";
import { URL } from "node:url";
import { createRequire } from "node:module";
import { evaluatePhases, STATUS } from "./phases.mjs";

const require = createRequire(import.meta.url);

/** 状态枚举。PASS 通过；WARN 可用但有风险；FAIL 阻断；SKIP 未检测/按需跳过。 */
export const P = { ok: "PASS", warn: "WARN", fail: "FAIL", skip: "SKIP" };

/**
 * 构造一条检查结果。
 * @param {"L0"|"L1"|"L2"|"L3"} level 所属检查层
 * @param {string} name 检查项名称
 * @param {"PASS"|"WARN"|"FAIL"|"SKIP"} status 状态
 * @param {string} [detail] 详情（版本号、路径、错误码…）
 * @param {string} [fix] 可复制的修复动作
 * @returns {{level:string,name:string,status:string,detail:string,fix:string}}
 */
function row(level, name, status, detail, fix) {
  return { level, name, status, detail: detail || "", fix: fix || "" };
}

/** L0：Node 运行时版本（>= 18.15，需 fs.statfsSync 等 API）。 */
function checkNode() {
  const v = process.versions.node.split(".").map(Number);
  const ok = v[0] > 18 || (v[0] === 18 && v[1] >= 15);
  return row("L0", "Node.js 运行时", ok ? P.ok : P.fail,
    "v" + process.versions.node + " on " + process.platform + "/" + process.arch,
    ok ? "" : "安装 Node >= 18.15：https://nodejs.org");
}

/** L0：当前目录可写（要落 state/ 与 artifacts/）。 */
function checkWritable() {
  try {
    const f = path.join(process.cwd(), ".classcope-write-test");
    fs.writeFileSync(f, "x");
    fs.unlinkSync(f);
    return row("L0", "工作目录可写", P.ok, process.cwd(), "");
  } catch (e) {
    return row("L0", "工作目录可写", P.fail, e.message, "换到有写权限的目录执行");
  }
}

/** L0：磁盘剩余空间（浏览器缓存 + 音视频素材）。 */
function checkDisk() {
  try {
    const st = fs.statfsSync(process.cwd());
    const free = Math.floor((st.bavail * st.bsize) / 1024 / 1024);
    const ok = free > 512;
    return row("L0", "磁盘可用空间", ok ? P.ok : P.warn, free + " MB",
      ok ? "" : "浏览器与音视频缓存建议预留 2GB 以上");
  } catch (e) {
    return row("L0", "磁盘可用空间", P.skip, "无法探测（" + e.code + "）", "");
  }
}

/**
 * L1：探测本机可用的浏览器可执行文件（跨平台候选路径）。
 * @returns {{level:string,name:string,status:string,detail:string,fix:string}}
 */
function checkBrowser() {
  const cands = [];
  if (process.platform === "win32") {
    const pf = process.env["ProgramFiles"] || "C:\\Program Files";
    const pf86 = process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)";
    const la = process.env["LOCALAPPDATA"] || "";
    cands.push(
      path.join(pf, "Microsoft", "Edge", "Application", "msedge.exe"),
      path.join(pf86, "Microsoft", "Edge", "Application", "msedge.exe"),
      path.join(pf, "Google", "Chrome", "Application", "chrome.exe"),
      path.join(pf86, "Google", "Chrome", "Application", "chrome.exe"),
      path.join(la, "Google", "Chrome", "Application", "chrome.exe")
    );
  } else if (process.platform === "darwin") {
    cands.push("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge");
  } else {
    cands.push("/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/microsoft-edge");
  }
  const found = cands.filter((p) => { try { return fs.existsSync(p); } catch (e) { return false; } });
  return found.length
    ? row("L1", "浏览器可执行文件", P.ok, found.length + " 个：" + found.map((p) => path.basename(p)).join(", "), "")
    : row("L1", "浏览器可执行文件", P.fail, "未找到 Chrome/Edge",
        "安装 Chrome 或 Edge；或 npx playwright install chromium");
}

/**
 * L1：Playwright 是否可用（doctor 本身不需要；已实现的命令当前也不依赖它）。
 * @returns {{level:string,name:string,status:string,detail:string,fix:string}}
 */
function checkPlaywright() {
  try {
    require.resolve("playwright");
    return row("L1", "Playwright 依赖", P.ok, "已安装", "");
  } catch (e) {
    return row("L1", "Playwright 依赖", P.warn, "未安装（doctor 不需要；已实现的命令当前都不依赖它）",
      "npm i -D playwright && npx playwright install chromium");
  }
}

/**
 * L1：检测是否已有常驻 CDP 会话（可复用，避免反复登录触发风控）。
 * @param {number} port CDP 端口
 * @returns {Promise<object>} 检查结果
 */
function checkCdp(port) {
  return new Promise((resolve) => {
    const s = net.connect({ host: "127.0.0.1", port: port }, () => {
      s.destroy();
      resolve(row("L1", "已有 CDP 会话 :" + port, P.ok, "可复用常驻浏览器", ""));
    });
    s.setTimeout(1500);
    s.on("timeout", () => {
      s.destroy();
      resolve(row("L1", "已有 CDP 会话 :" + port, P.skip, "未检测到（正常，可用 --launch 自动拉起）", ""));
    });
    s.on("error", () => resolve(row("L1", "已有 CDP 会话 :" + port, P.skip,
      "未检测到（正常，可用 --launch 自动拉起）", "")));
  });
}

/**
 * L3：HTTPS HEAD 探测站点可达性。
 * 注意：很多平台会拒绝 HEAD（返回 403），这不代表站点不可达——
 *      403 应判为 WARN（可达但需真实浏览器访问），只有超时/解析失败才是 FAIL。
 * @param {string} url 站点地址
 * @returns {Promise<{ok:boolean,code:string|number}>}
 */
function head(url) {
  return new Promise((resolve) => {
    const u = new URL(url);
    const req = https.request(u, {
      method: "HEAD",
      timeout: 8000,
      headers: { "User-Agent": "classcope-doctor" }
    }, (res) => {
      res.resume();
      resolve({ ok: res.statusCode < 400, code: res.statusCode });
    });
    req.on("timeout", () => { req.destroy(); resolve({ ok: false, code: "TIMEOUT" }); });
    req.on("error", (e) => resolve({ ok: false, code: e.code || "ERR" }));
    req.end();
  });
}

/** 已知平台清单（站点与显示名）。 */
export const PLATFORMS = {
  itest: { name: "iTEST 智能测评云", host: "https://itestcloud.unipus.cn" },
  zhihuishu: { name: "智慧树 在线学堂", host: "https://onlineexamh5new.zhihuishu.com" },
  example: { name: "范例平台（校级学习系统）", host: "https://portal.example.edu" }
};

/**
 * L3：批量探测各平台可达性并给出可操作的结论。
 * @returns {Promise<object[]>} 检查结果数组
 */
async function checkPlatforms() {
  const out = [];
  for (const key of Object.keys(PLATFORMS)) {
    const p = PLATFORMS[key];
    const r = await head(p.host);
    let status = r.ok ? P.ok : (r.code === "TIMEOUT" || r.code === "ENOTFOUND" ? P.fail : P.warn);
    let detail = p.host + " -> " + r.code;
    let fix = "";
    if (status === P.fail) {
      detail = p.host + " -> " + r.code + "（可能需要校园网/VPN，或该平台仅限内网）";
      fix = "确认校园网/VPN，或用 --skip-network 跳过该层";
    } else if (status === P.warn) {
      detail = p.host + " -> HTTP " + r.code + "（可达但拒绝 HEAD，需真实浏览器访问）";
    }
    out.push(row("L3", "平台可达：" + p.name, status, detail, fix));
  }
  return out;
}

/**
 * L2：探测本地是否已有落盘的登录态（storage_state）。
 * @returns {{level:string,name:string,status:string,detail:string,fix:string}}
 */
function checkState() {
  const dirs = [path.join(process.cwd(), "state"), path.join(os.homedir(), ".classcope")];
  const found = [];
  for (const d of dirs) {
    try {
      for (const f of fs.readdirSync(d)) {
        if (!f.endsWith(".json")) continue;
        const st = fs.statSync(path.join(d, f));
        const ageH = Math.round((Date.now() - st.mtimeMs) / 3600000);
        found.push(f + " (" + ageH + "h 前)");
      }
    } catch (e) { /* 目录不存在即视为无登录态 */ }
  }
  return found.length
    ? row("L2", "登录态文件", P.ok, found.join("; "), "")
    : row("L2", "登录态文件", P.warn, "未发现 storage_state（首次使用需登录一次）",
        "仓库暂无 login 子命令：用 classcope capture --live 连上你手动登录的浏览器；或自行把 storage_state 放进 state/ 目录");
}

/**
 * 读取阶段状态快照。
 * @param {string} [file] 状态文件路径
 * @returns {object|null} 状态对象；读不到返回 null
 */
export function readPhaseState(file) {
  if (!file) return null;
  try {
    const s = JSON.parse(fs.readFileSync(file, "utf8"));
    return (s && typeof s === "object") ? s : null;
  } catch (e) {
    return null;
  }
}

/**
 * 把阶段链渲染成 L4 检查行。
 *
 * 这样 doctor 不只是「环境好不好」，而是「**现在该做哪一步、缺哪个前置**」。
 * @param {object|null} state 阶段状态快照
 * @param {{mode?:string, platform?:string}} [opts] 评估选项
 * @returns {{rows:object[], ev:object}|null}
 */
export function phaseRows(state, opts) {
  if (!state) return null;
  const ev = evaluatePhases(state, opts);
  const rows = [];
  for (const p of ev.phases) {
    let status;
    if (p.status === STATUS.DONE) status = P.ok;
    else if (p.status === STATUS.SKIPPED) status = P.skip;
    else if (p.status === STATUS.READY) status = P.ok;
    else status = P.fail;
    const tag = p.status === STATUS.DONE ? "已完成"
      : p.status === STATUS.READY ? "可执行"
      : p.status === STATUS.SKIPPED ? "已跳过" : "被阻断";
    const detail = tag + " · " + (p.reason || p.verdict);
    const fix = p.status === STATUS.READY ? p.nextAction
      : p.status === STATUS.BLOCKED ? (p.nextAction + "（从 " + p.retryFrom + " 重做）")
      : "";
    rows.push(row("L4", "阶段 " + p.id + " " + p.name, status, detail, fix));
  }
  return { rows: rows, ev: ev };
}

/**
 * 执行完整自检。
 * @param {{skipNetwork?:boolean, cdpPort?:number, stateFile?:string, phaseMode?:string, platform?:string}} [opts]
 * @returns {Promise<{rows:object[],summary:Record<string,number>,generatedAt:string,phase:object|null}>}
 */
export async function runDoctor(opts) {
  const opts2 = opts || {};
  const rows = [];
  rows.push(checkNode());
  rows.push(checkWritable());
  rows.push(checkDisk());
  rows.push(checkBrowser());
  rows.push(checkPlaywright());
  rows.push(await checkCdp(opts2.cdpPort || 9333));
  rows.push(checkState());
  if (!opts2.skipNetwork) {
    for (const r of await checkPlatforms()) rows.push(r);
  } else {
    rows.push(row("L3", "平台可达性", P.skip, "已按 --skip-network 跳过", ""));
  }
  // L4：阶段进度（把 s0~s9 契约接进 doctor）
  const state = readPhaseState(opts2.stateFile);
  let phase = null;
  if (state) {
    const pr = phaseRows(state, { mode: opts2.phaseMode, platform: opts2.platform });
    for (const r of pr.rows) rows.push(r);
    phase = pr.ev;
  } else {
    rows.push(row("L4", "阶段 s0~s9 进度", P.skip,
      opts2.stateFile ? ("读不到状态文件：" + opts2.stateFile) : "未提供状态快照（--state <file>）",
      "classcope phases --state classcope.state.json"));
  }
  const summary = { PASS: 0, WARN: 0, FAIL: 0, SKIP: 0 };
  for (const r of rows) summary[r.status] = (summary[r.status] || 0) + 1;
  return { rows, summary, generatedAt: new Date().toISOString(), phase: phase };
}
