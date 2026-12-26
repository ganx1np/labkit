/**
 * 适配器契约的校验与加载。
 *
 * 契约（见 docs/ADAPTER-CONTRACT.md）：
 *   必需：login / fetchBank / verify
 *   可选：submitAnswer / readProgress / pushProgress / readExam
 *
 * 能力等级由 capabilities.json 的 caps 推导；
 * **声明了能力却没实现函数 = 契约错误**（不做假成功）。
 *
 * @module lib/adapter
 */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { levelOf } from "./caps.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));

/**
 * 包根目录。
 * 适配器这类**仓库内资源**一律按它解析，不看当前工作目录 ——
 * 否则从别的目录执行 `classcope probe` 就会说「未发现适配器目录」。
 */
export const ROOT = path.join(HERE, "..");

/** 必需函数。 */
export const REQUIRED_FNS = ["login", "fetchBank", "verify"];

/** 可选函数（决定能力等级）。 */
export const OPTIONAL_FNS = ["submitAnswer", "readProgress", "pushProgress", "readExam"];

/** 能力项 -> 实现函数名。 */
const CAP_TO_FN = {
  "write-back": "submitAnswer",
  "progress-read": "readProgress",
  "progress-write": "pushProgress",
  "exam-read": "readExam"
};

/**
 * 校验一个适配器是否满足契约。
 * @param {object|null} mod adapter.mjs 的导出
 * @param {object|null} caps capabilities.json 的内容
 * @returns {{ok:boolean, missing:string[], optional:string[], level:string, errors:string[]}} 校验结果
 */
export function validateAdapter(mod, caps) {
  const errors = [];
  const declared = (caps && caps.caps) || {};
  if (!mod) {
    return {
      ok: false,
      missing: REQUIRED_FNS.slice(),
      optional: [],
      level: levelOf(declared),
      errors: ["缺少 adapter.mjs（只有能力声明，没有实现）"]
    };
  }
  const missing = REQUIRED_FNS.filter((fn) => typeof mod[fn] !== "function");
  const optional = OPTIONAL_FNS.filter((fn) => typeof mod[fn] === "function");
  if (missing.length) errors.push("缺少必需函数：" + missing.join(", "));
  for (const cap of Object.keys(CAP_TO_FN)) {
    if (declared[cap] && typeof mod[CAP_TO_FN[cap]] !== "function") {
      errors.push("声明了能力 " + cap + "，但没有实现 " + CAP_TO_FN[cap] + "()");
    }
  }
  return {
    ok: missing.length === 0 && errors.length === 0,
    missing: missing,
    optional: optional,
    level: levelOf(declared),
    errors: errors
  };
}

/**
 * 适配器目录。
 * @param {string} [cwd] 工作目录
 * @returns {string} 目录绝对路径
 */
export function adaptersDir(cwd) {
  return path.join(cwd || ROOT, "adapters");
}

/**
 * 列出所有适配器（连同契约校验结果）。
 * @param {string} [cwd] 工作目录
 * @returns {Array<object>} 适配器清单
 */
export function listAdapters(cwd) {
  const dir = adaptersDir(cwd);
  let names = [];
  try {
    names = fs.readdirSync(dir).filter((d) => {
      try { return fs.statSync(path.join(dir, d)).isDirectory(); } catch (e) { return false; }
    });
  } catch (e) {
    return [];
  }
  return names.sort().map((name) => {
    const base = path.join(dir, name);
    let caps = null;
    let capError = null;
    try {
      caps = JSON.parse(fs.readFileSync(path.join(base, "capabilities.json"), "utf8"));
    } catch (e) {
      capError = String((e && e.message) || e);
    }
    const hasAdapter = fs.existsSync(path.join(base, "adapter.mjs"));
    const hasNotes = fs.existsSync(path.join(base, "NOTES.md"));
    return {
      name: name,
      dir: base,
      caps: caps,
      capError: capError,
      hasAdapter: hasAdapter,
      hasNotes: hasNotes,
      level: caps ? levelOf(caps.caps) : "L0"
    };
  });
}

/**
 * 加载一个适配器（动态 import adapter.mjs）。
 * @param {string} name 适配器名
 * @param {string} [cwd] 工作目录
 * @returns {Promise<{name:string, mod:object, caps:object|null, level:string, check:object}>}
 */
export async function loadAdapter(name, cwd) {
  const base = path.join(adaptersDir(cwd), name);
  const file = path.join(base, "adapter.mjs");
  let caps = null;
  try {
    caps = JSON.parse(fs.readFileSync(path.join(base, "capabilities.json"), "utf8"));
  } catch (e) {
    caps = null;
  }
  let mod = null;
  try {
    mod = await import(pathToFileURL(file).href);
  } catch (e) {
    mod = null;
  }
  return {
    name: name,
    mod: mod,
    caps: caps,
    level: caps ? levelOf(caps.caps) : "L0",
    check: validateAdapter(mod, caps)
  };
}