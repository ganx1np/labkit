
/**
 * 视频进度回读 —— 从服务端渲染的页面里抽出「已看时长」。
 *
 * 背景（2026-12-24 学习通实测）：
 *   页面上的数字是**运行时混淆**的（DOM 里是 18bd4d14 这种十六进制串），
 *   所以「读 DOM 找已看秒数」这条路是死的。
 *   真正的回读位在**服务端渲染进 HTML 的 mArg JSON** 里 —— 那里是明文。
 *
 *   mArg 来自 /mooc-ans/knowledge/cards（章节卡片）接口：
 *     mArg.attachments[] —— 本章节的每个附件（视频/文档）
 *       .playTime      已看位置/时长（毫秒）★回读位
 *       .headOffset    媒体总时长（毫秒）
 *       .attDuration   总时长（秒）
 *       .isPassed      平台判定的「算不算学完」
 *       .jobid/.objectId  任务点 id / 媒体 id
 *
 * 两条实测出来的纪律（别踩）：
 *   1) cards 页面可能带缓存 —— 读的时候必须加防缓存参数（_dc=时间戳）；
 *   2) playTime 是**当前播放位置**，不是单调的「累计已看」：
 *      新会话从 0 起播会把它归零，而且服务器约每 2 分钟才回写一次，
 *      所以读回值**天然滞后一个回写窗口**（实测 t=70s 读到 0，
 *      t=131s 才读到 238000）。拿它当裁决信号要等。
 */

/**
 * 从页面 HTML 里抽出 mArg JSON。
 *
 * mArg 的形态是 `mArg = {"hiddenConfig":...}`（对象字面量，不是 JSON.parse(`...`)），
 * 所以不能直接正则抠字符串，得做括号配对。
 *
 * @param {string} html 页面 HTML
 * @returns {object|null} mArg 对象；抽不到返回 null
 */
export function extractMArg(html) {
  const s = String(html || "");
  const key = s.indexOf('{"hiddenConfig"');
  if (key < 0) return null;
  const open = s.indexOf("{", key);
  if (open < 0) return null;

  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = open; i < s.length; i++) {
    const ch = s[i];
    if (inStr) {
      if (esc) { esc = false; continue; }
      if (ch === "\\") { esc = true; continue; }
      if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') { inStr = true; continue; }
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) {
        try { return JSON.parse(s.slice(open, i + 1)); } catch (e) { return null; }
      }
    }
  }
  return null;
}

/**
 * 把 mArg 里的附件整理成「可回读的视频进度」列表。
 *
 * @param {string} html 页面 HTML
 * @returns {Array<object>} 每个附件一条：
 *   {objectId, jobid, name, type, playTimeMs, headOffsetMs, attDurationSeconds,
 *    isPassed, watchedSeconds, durationSeconds, percent}
 */
export function readVideoProgress(html) {
  const arg = extractMArg(html);
  if (!arg || !Array.isArray(arg.attachments)) return [];
  const out = [];
  for (const a of arg.attachments) {
    const head = Number(a.headOffset || 0);
    const att = Number(a.attDuration || 0);
    const durationSeconds = head ? head / 1000 : att;
    const watchedSeconds = Number(a.playTime || 0) / 1000;
    out.push({
      objectId: a.objectId || (a.property && a.property.objectid) || "",
      jobid: a.jobid || (a.property && a.property.jobid) || "",
      name: (a.property && a.property.name) || "",
      type: a.type || "",
      playTimeMs: Number(a.playTime || 0),
      headOffsetMs: head,
      attDurationSeconds: att,
      isPassed: a.isPassed === undefined ? null : a.isPassed,
      watchedSeconds,
      durationSeconds,
      percent: durationSeconds ? Math.round((watchedSeconds / durationSeconds) * 1000) / 10 : null,
    });
  }
  return out;
}

/**
 * 在附件列表里按 objectId / jobid 找一条。
 *
 * @param {Array<object>} list readVideoProgress 的结果
 * @param {string} key objectId 或 jobid
 * @returns {object|null}
 */
export function pickProgress(list, key) {
  const k = String(key || "");
  return (list || []).find((x) => x.objectId === k || x.jobid === k) || null;
}

/**
 * 给 URL 加防缓存参数（实测：不加可能读到旧值）。
 *
 * @param {string} url 原 URL
 * @param {number} [stamp] 时间戳，默认当前时间
 * @returns {string}
 */
export function bustCache(url, stamp) {
  const u = String(url || "");
  const t = stamp === undefined ? Date.now() : stamp;
  return u + (u.indexOf("?") >= 0 ? "&" : "?") + "_dc=" + t;
}
