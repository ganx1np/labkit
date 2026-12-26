/**
 * 抓包记录 → 配方草稿（命令行外壳）。
 *
 * 用法：
 *   node tools/capture-to-recipe.mjs <capture.har|capture.json> [--out lib/recipes/<id>.json]
 *                                [--name "<平台名>"] [--id <recipe-id>] [--family <family>]
 *
 * 输入自动识别两种格式：
 *   A. Chrome DevTools 导出的标准 HAR（.har）：{ log: { entries: [...] } }
 *   B. 简化 JSON：数组，或 { platform, entries: [{ t, method, url, status, reqBody, resBody }] }
 *
 * 真正的逻辑在 lib/capture.mjs（detect / doctor 也用同一份解析）。
 *
 * **它只做「把观察到的东西整理出来」，不做任何猜测**：
 * 认不出来的字段、猜不出来的端点，一律留空并标 TODO。
 *
 * **它也不会把密钥写进草稿**：Cookie / Authorization / token 类请求头一律丢弃；
 * URL 只取 path 不取 query；响应体只取字段名不取取值。
 *
 * @module tools/capture-to-recipe
 */
import { buildDraft } from "../lib/capture.mjs";

// CLI 入口
if (process.argv[1] && process.argv[1].endsWith("capture-to-recipe.mjs")) {
  const args = process.argv.slice(2);
  const input = args[0];
  if (!input) {
    console.error("用法：node tools/capture-to-recipe.mjs <capture.har|capture.json> [--out <recipe.json>] [--name <平台名>] [--id <id>] [--family <family>]");
    process.exit(2);
  }
  const outIdx = args.indexOf("--out");
  const out = outIdx >= 0 ? args[outIdx + 1] : null;
  const opt = (flag) => {
    const i = args.indexOf(flag);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const draft = buildDraft(input, out, {
    id: opt("--id"),
    name: opt("--name"),
    family: opt("--family")
  });
  console.log(JSON.stringify(draft, null, 2));
}
