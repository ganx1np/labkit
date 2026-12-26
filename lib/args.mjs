/**
 * 命令行参数解析（独立成模块，才能被单测覆盖）。
 *
 * 踩过的坑：可重复参数（--option）的首次出现曾被塞进一个 undefined 占位，
 * 于是选项数组多出一个空洞，模型答案映射到字母时整体偏移一位——
 * 「选 B」会变成「C」。真实端点实测才发现，单测覆盖不到。
 *
 * @module lib/args
 */

/** 可重复出现的参数名。 */
const MULTI = new Set(["option", "options", "bank", "var"]);

/**
 * 解析命令行参数。
 * @param {string[]} args 参数数组（不含命令名）
 * @returns {{_:string[], flags:object}} 解析结果
 */
export function parseArgs(args) {
  const out = { _: [], flags: {} };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith("--")) {
      const name = a.slice(2);
      if (name.startsWith("no-")) {
        out.flags[name.slice(3)] = false;
        continue;
      }
      const next = args[i + 1];
      let value;
      if (next === undefined || next.startsWith("--")) value = true;
      else { value = next; i++; }
      if (MULTI.has(name)) {
        if (!Array.isArray(out.flags[name])) out.flags[name] = [];
        out.flags[name].push(value);
      } else {
        out.flags[name] = value;
      }
    } else {
      out._.push(a);
    }
  }
  return out;
}

/**
 * 取选项文本（--option 可重复；--options 用 || 分隔）。
 * @param {object} flags 参数解析结果
 * @returns {string[]} 选项（已去掉空项，避免字母映射错位）
 */
export function splitOptions(input) {
  // 两种调用形态都要吃：传 parseArgs 的完整结果，或只传 flags
  const f = (input && input.flags) ? input.flags : (input || {});
  const out = [];
  const one = f.option;
  if (Array.isArray(one)) out.push(...one.map((x) => String(x === undefined || x === null ? "" : x)));
  else if (one) out.push(String(one));
  const many = f.options;
  if (many) {
    const arr = Array.isArray(many) ? many : [String(many)];
    for (const m of arr) {
      for (const part of String(m).split("||")) {
        if (part.trim()) out.push(part.trim());
      }
    }
  }
  return out.filter((s) => s.length > 0);
}

/**
 * 解析 --var k=v（可重复）。
 *
 * 为什么单独放这里：多个平台命令都要传变量表，
 * 解析规则只有一份，别在各个命令里各写一遍。
 *
 * @param {*} v 参数值（字符串或数组）
 * @returns {object} 变量表
 */
export function parseVars(v) {
  const out = {};
  const list = Array.isArray(v) ? v : (v === undefined || v === null || v === true ? [] : [String(v)]);
  for (const one of list) {
    const i = String(one).indexOf("=");
    if (i > 0) out[String(one).slice(0, i).trim()] = String(one).slice(i + 1);
  }
  return out;
}
