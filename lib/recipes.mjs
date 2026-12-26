/**
 * 配方库装载。
 *
 * 配方 = 一个平台的「证据 + 端点 + 字段映射 + 节奏」的数据描述，
 * 不是代码。代码只保留在 adapter.mjs（手写扩展点）里。
 *
 * @module lib/recipes
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));

/**
 * 配方目录。
 * @param {string} [dir] 自定义目录
 * @returns {string} 目录绝对路径
 */
export function recipesDir(dir) {
  return dir || path.join(HERE, "recipes");
}

/**
 * 载入全部配方（坏文件跳过，不让一个错 JSON 拖垮整库）。
 * @param {string} [dir] 配方目录
 * @returns {object[]} 配方数组
 */
export function loadRecipes(dir) {
  const d = recipesDir(dir);
  const out = [];
  let names = [];
  try {
    names = fs.readdirSync(d);
  } catch (e) {
    return out;
  }
  for (const name of names.sort()) {
    if (!name.endsWith(".json")) continue;
    try {
      const r = JSON.parse(fs.readFileSync(path.join(d, name), "utf8"));
      if (r && r.id) out.push(r);
    } catch (e) {
      // 坏配方直接跳过：一条坏数据不该让整个工具不可用
    }
  }
  return out;
}

/**
 * 按 id 取配方。
 * @param {string} id 配方 id
 * @param {string} [dir] 配方目录
 * @returns {object|null} 配方
 */
export function getRecipe(id, dir) {
  return loadRecipes(dir).find((r) => r.id === id) || null;
}