/**
 * CLI 的抓包 → 配方草稿命令。
 *
 * 抓包是本项目的核心链路（见 docs/RECIPE-CAPTURE.md）：
 * 抓到的东西只要能变成一份**数据**，这个平台就接进来了。
 *
 * @module lib/cli-capture
 */
import { buildDraft, readCapture, evidenceFromEntries } from "./capture.mjs";
import { runWizard, buildChecklist } from "./capture-wizard.mjs";

const C = {
  reset: "\u001b[0m", dim: "\u001b[2m", bold: "\u001b[1m",
  red: "\u001b[31m", green: "\u001b[32m", yellow: "\u001b[33m", cyan: "\u001b[36m"
};

function pad(s, n) {
  const len = [...String(s)].reduce((a, ch) => (ch.charCodeAt(0) > 255 ? 2 : 1), 0);
  return String(s) + " ".repeat(Math.max(0, n - len));
}


/**
 * 打印人工确认清单。
 * @param {object[]} checklist 清单条目
 */
function printChecklist(checklist) {
  console.log("  " + C.bold + "人工确认清单" + C.reset + C.dim + "（草稿不能直接进配方库）" + C.reset);
  for (const it of checklist) {
    const mark = it.level === "must" ? C.red + "必须" + C.reset : C.yellow + "建议" + C.reset;
    console.log("   " + mark + " " + C.bold + it.title + C.reset);
    console.log("        " + C.dim + it.detail + C.reset);
  }
  console.log("");
}

/**
 * 抓包交互向导（live）。
 *
 * 与离线模式（读一份 HAR）的区别：**它不读文件，它看着你的浏览器**。
 * 步骤由向导一步步提示，信号命中就往下走，最后照样出草稿 + 确认清单。
 *
 * @param {object} f 参数解析结果
 * @returns {Promise<number>} 退出码
 */
export async function runLiveWizard(f) {
  const port = Number(f.flags.port || 9222);
  const seconds = f.flags.seconds ? Number(f.flags.seconds) : 0;
  const out = f.flags.out ? String(f.flags.out) : "";

  console.log("");
  console.log(C.bold + "classcope capture --live" + C.reset + C.dim + "  抓包交互向导" + C.reset);
  console.log("");
  console.log("  " + pad("端口", 10) + port);
  console.log("  " + pad("模式", 10) + (seconds
    ? "定时 " + seconds + " 秒（每步 " + Math.max(1, Math.floor(seconds / 5)) + " 秒）"
    : "交互（回车跳过当前步）"));
  console.log("  " + pad("抓取范围", 10) + (f.flags["new-tab"] ? "新开的标签页（不动你正在用的页面）" : "当前匹配到的标签页"));
  console.log("");
  console.log(C.dim + "  下面每一步都要你在浏览器里动手 —— 工具只看不碰。人机验证你自己过。" + C.reset);
  console.log("");

  let res = null;
  try {
    res = await runWizard({
      port: port,
      match: f.flags.match ? String(f.flags.match) : "",
      newTab: Boolean(f.flags["new-tab"]),
      url: f.flags.url ? String(f.flags.url) : "",
      seconds: seconds,
      stepTimeoutMs: f.flags["step-timeout"] ? Number(f.flags["step-timeout"]) * 1000 : undefined,
      out: out,
      id: f.flags.id ? String(f.flags.id) : undefined,
      name: f.flags.name ? String(f.flags.name) : undefined,
      family: f.flags.family ? String(f.flags.family) : undefined,
      log: (m) => console.log(String(m).replace(/\*\*/g, ""))
    });
  } catch (e) {
    console.log(C.red + "向导跑不起来：" + (e && e.message ? e.message : String(e)) + C.reset);
    console.log(C.dim + "  浏览器要带 --remote-debugging-port=" + port + " 启动；换端口用 --port" + C.reset);
    return 1;
  }

  console.log("");
  console.log("  " + C.bold + "本次看到的接口路径" + C.reset + C.dim + "（" + res.paths.length + " 条）" + C.reset);
  console.log("  " + C.dim + "-".repeat(88) + C.reset);
  if (!res.paths.length) {
    console.log("  " + C.yellow + "一条接口请求都没抓到 —— 检查标签页选对没有，或者网络确实没发请求" + C.reset);
  }
  for (const p of res.paths.slice(0, 40)) {
    console.log("  " + pad(String(p.count), 5) + pad("HTTP " + (p.status || "?"), 12) + pad(p.method, 8) + p.template);
  }
  if (res.paths.length > 40) console.log(C.dim + "  …… 另有 " + (res.paths.length - 40) + " 条" + C.reset);

  console.log("");
  console.log("  " + C.bold + "端点草稿" + C.reset + C.dim + "（自动归类的槽位，verified 一律 false）" + C.reset);
  const slots = Object.keys(res.draft.endpoints || {});
  if (!slots.length) console.log("  " + C.yellow + "没有自动归类出槽位 —— 看上面的路径表，手工挑" + C.reset);
  for (const s of slots) {
    const e = res.draft.endpoints[s];
    console.log("  " + pad(s, 16) + pad(e.method, 8) + e.path);
  }

  console.log("");
  printChecklist(res.checklist);
  if (res.outPath) {
    console.log("  " + C.green + "草稿已写入 " + res.outPath + C.reset);
  } else {
    console.log("  " + C.yellow + "没写文件（缺 --out）。草稿内容：" + C.reset);
    console.log(JSON.stringify(res.draft, null, 2));
  }
  console.log("");
  return 0;
}

/**
 * 把一份抓包记录变成配方草稿。
 * @param {object} f 参数解析结果
 * @param {string[]} args 原始参数
 * @returns {Promise<number>} 退出码
 */
export async function cmdCapture(f, args) {
  if (f.flags.live) {
    return await runLiveWizard(f);
  }
  const input = args.filter((a) => !a.startsWith("--"))[0];
  if (!input) {
    console.log(C.yellow + "用法：classcope capture <capture.har|capture.json> [--out <recipe.json>] [--name <平台名>] [--id <id>] [--family <family>]" + C.reset);
    console.log(C.dim + "  离线：读一份 HAR 导出（DevTools → Network → 右键 → Save all as HAR with content）" + C.reset);
    console.log(C.yellow + "      classcope capture --live [--port 9333] [--new-tab] [--url <地址>] [--seconds N] [--out <recipe.json>]" + C.reset);
    console.log(C.dim + "  在线：交互向导一步步带你抓（不替你操作，人机验证你自己过）" + C.reset);
    return 2;
  }
  let draft = null;
  try {
    draft = buildDraft(input, f.flags.out ? String(f.flags.out) : null, {
      id: f.flags.id ? String(f.flags.id) : undefined,
      name: f.flags.name ? String(f.flags.name) : undefined,
      family: f.flags.family ? String(f.flags.family) : undefined
    });
  } catch (e) {
    console.log(C.red + "读不了这个抓包文件：" + input + C.reset);
    console.log(C.dim + "  " + (e && e.message ? e.message : String(e)) + C.reset);
    return 1;
  }

  const norm = readCapture(input);
  const ev = evidenceFromEntries(norm.entries);
  const src = norm.format === "har" ? "HAR" : "JSON";

  console.log("");
  console.log(C.bold + "classcope capture" + C.reset + C.dim + "  抓包 → 配方草稿" + C.reset);
  console.log("");
  console.log("  源文件  " + input + C.dim + "（" + src + "，保留 " + norm.entries.length + " 条接口请求" + (norm.dropped ? "，剔除静态资源 " + norm.dropped + " 条" : "") + "）" + C.reset);
  console.log("  主域名  " + (ev.topHost || "—"));
  if (ev.hosts.length > 1) console.log("  其他域  " + ev.hosts.filter((h) => h !== ev.topHost).join(", "));
  console.log("");
  console.log("  " + pad("槽位", 16) + pad("方法", 8) + "路径");
  console.log("  " + C.dim + "-".repeat(76) + C.reset);
  for (const k of Object.keys(draft.endpoints)) {
    const e = draft.endpoints[k];
    console.log("  " + pad(k, 16) + pad(e.method, 8) + e.path);
  }
  const fields = draft.fieldMap;
  console.log("");
  console.log("  字段候选  题干 " + (fields.stem.join(",") || "—") + C.dim + "　答案 " + (fields.answer.join(",") || "—") + "　选项 " + (fields.options.join(",") || "—") + C.reset);
  console.log("  节奏      心跳中位数 " + (draft.cadence.heartbeatSeconds === null ? "—" : draft.cadence.heartbeatSeconds + " 秒"));
  console.log("");
  if (f.flags.out) {
    console.log("  " + C.green + "草稿已写入 " + String(f.flags.out) + C.reset);
  } else {
    console.log("  " + C.yellow + "没写文件（缺 --out）。草稿内容：" + C.reset);
    console.log(JSON.stringify(draft, null, 2));
  }
  console.log("");
  printChecklist(buildChecklist(draft, { paths: [] }));
  return 0;
}
