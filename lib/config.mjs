/**
 * 配置装载：一份可提交的配置文件 + 一组只活在内存里的环境变量。
 *
 * 分工很关键：
 *   - classcope.config.json  可以进 GitHub：模式、端点、模型名、题库路径、端口；
 *   - 环境变量            只在本机：API Key、端口访问令牌。
 *
 * 为什么 Key 不写进配置文件：配置文件会被提交、被复制、被误发。
 * Key 只从 CLASSCOPE_API_KEY 读，只在进程内存里活一次，进程退出即消失。
 *
 * @module lib/config
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** 包根目录：配置找不到时回落到这里。 */
export const ROOT = path.join(HERE, "..");

/** 默认配置（没有配置文件时使用）。 */
export const DEFAULT_CONFIG = {
  engine: { mode: "lookup", baseUrl: "", model: "", protocol: "auto" },
  server: { port: 8787, host: "127.0.0.1", token: "" },
  bank: ["data/demo-bank.json"]
};

/**
 * 配置文件路径。
 * @param {string} [cwd] 工作目录
 * @returns {string} 绝对路径
 */
export function configPath(cwd) {
  return path.join(cwd || process.cwd(), "classcope.config.json");
}

/**
 * 实际要读的配置：先看工作目录，再回落到包根目录。
 * 这样从任何目录执行 classcope 都能找到同一份配置。
 * @param {string} [cwd] 工作目录
 * @returns {string} 绝对路径
 */
export function resolveConfigPath(cwd) {
  const local = configPath(cwd);
  if (fs.existsSync(local)) return local;
  return path.join(ROOT, "classcope.config.json");
}

/**
 * 装载配置：文件 → 环境变量覆盖 → 内存态密钥。
 * @param {string} [cwd] 工作目录
 * @returns {object} 配置对象（含 apiKey，仅存在于内存）
 */
export function loadConfig(cwd) {
  const base = JSON.parse(JSON.stringify(DEFAULT_CONFIG));
  const p = resolveConfigPath(cwd);
  let exists = false;
  let error = null;
  try {
    const raw = JSON.parse(fs.readFileSync(p, "utf8"));
    exists = true;
    if (raw.engine) base.engine = Object.assign({}, base.engine, raw.engine);
    if (raw.server) base.server = Object.assign({}, base.server, raw.server);
    if (Array.isArray(raw.bank) && raw.bank.length) base.bank = raw.bank.slice();
  } catch (e) {
    error = String((e && e.message) || e);
  }
  if (process.env.CLASSCOPE_BASE_URL) base.engine.baseUrl = process.env.CLASSCOPE_BASE_URL;
  if (process.env.CLASSCOPE_MODEL) base.engine.model = process.env.CLASSCOPE_MODEL;
  if (process.env.CLASSCOPE_PROTOCOL) base.engine.protocol = process.env.CLASSCOPE_PROTOCOL;
  if (process.env.CLASSCOPE_PORT_TOKEN) base.server.token = process.env.CLASSCOPE_PORT_TOKEN;
  const key = process.env.CLASSCOPE_API_KEY || "";
  base.engine.apiKey = key;
  base.engine.apiKeyPresent = Boolean(key);
  base.configPath = p;
  base.configDir = path.dirname(p);
  base.configExists = exists;
  base.configError = error;
  return base;
}

/**
 * 去掉配置里的密钥，得到「可以写回磁盘」的干净副本。
 * @param {object} cfg 配置
 * @returns {object} 不含 apiKey 的副本
 */
export function safeConfig(cfg) {
  const out = JSON.parse(JSON.stringify({
    engine: cfg.engine,
    server: cfg.server,
    bank: cfg.bank
  }));
  if (out.engine) {
    delete out.engine.apiKey;
    delete out.engine.apiKeyPresent;
  }
  return out;
}

/**
 * 把题库路径解析成绝对路径（相对当前工作目录）。
 * @param {string[]} files 题库路径
 * @param {string} [cwd] 工作目录
 * @returns {string[]} 绝对路径列表
 */
export function resolveBankFiles(files, cwd) {
  const base = cwd || process.cwd();
  return (files || []).map((f) => (path.isAbsolute(f) ? f : path.join(base, f)));
}

/**
 * 写配置文件（永远不写 apiKey）。
 * @param {object} cfg 配置
 * @param {string} [cwd] 工作目录
 * @returns {string} 写入的路径
 */
export function saveConfig(cfg, cwd) {
  const p = configPath(cwd);
  const clean = safeConfig(cfg);
  clean._note = "apiKey 不写进本文件：只走环境变量 CLASSCOPE_API_KEY，或运行时 POST /engine 注入。";
  fs.writeFileSync(p, JSON.stringify(clean, null, 2) + "\n", "utf8");
  return p;
}
