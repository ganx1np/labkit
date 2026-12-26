/**
 * 智慧树（studyvideoh5.zhihuishu.com）学习进度：回读位解析。
 *
 * 2026-12-24 的结论（抓包实测 + 前端包静态还原）：
 *
 *   回读位（累计已看）
 *     POST /gateway/t/v1/learning/queryStuyInfo
 *       → data.lesson[lessonId] = { studyTotalTime, watchState }
 *       studyTotalTime = 该课时的**累计已看秒数**（可以超过视频时长，说明反复看过）。
 *
 *   课时清单（时长与完成状态）
 *     POST /gateway/t/v1/learning/videolist
 *       → data.videoChapterDtos[].videoLessons[] = { id, name, videoSec, isStudiedLesson }
 *
 * 两个端点的请求体都是**加密的**（secretStr + dateFormate，密钥跟着会话走），
 * 所以我们**不自己拼请求** —— 让平台自己发，我们只旁听并解析。
 * 这条纪律在学习通那边已经定过：「优先点页面，而不是自己构造请求」。
 *
 * @module lib/zhihuishu-progress
 */

/**
 * 解析 queryStuyInfo 的响应：课时 → 累计已看秒数。
 *
 * @param {string} body 响应体
 * @returns {object} { lessonId: { lessonId, studyTotalTime, watchState } }
 */
export function parseStudyMap(body) {
  let j = null;
  try { j = JSON.parse(String(body || "")); } catch (e) { return {}; }
  const lesson = (j && j.data && j.data.lesson) || {};
  const out = {};
  for (const id of Object.keys(lesson)) {
    const v = lesson[id] || {};
    out[id] = {
      lessonId: String(id),
      studyTotalTime: Number(v.studyTotalTime || 0),
      watchState: v.watchState === undefined ? null : Number(v.watchState),
    };
  }
  return out;
}

/**
 * 解析 videolist 的响应：课时清单（时长、完成状态、章节）。
 *
 * @param {string} body 响应体
 * @returns {Array<object>} 每个课时一条
 */
export function parseLessonList(body) {
  let j = null;
  try { j = JSON.parse(String(body || "")); } catch (e) { return []; }
  const data = (j && j.data) || {};
  const chapters = data.videoChapterDtos || data.chapterDtos || [];
  const out = [];
  for (const ch of chapters) {
    const groups = [
      { kind: "video", list: ch.videoLessons || [] },
      { kind: "small", list: ch.videoSmallLessons || [] },
    ];
    for (const g of groups) {
      for (const l of g.list || []) {
        out.push({
          lessonId: String(l.id || ""),
          name: l.name || "",
          kind: g.kind,
          videoSec: Number(l.videoSec || 0),
          isStudiedLesson: l.isStudiedLesson === undefined ? null : Number(l.isStudiedLesson),
          chapterId: l.chapterId === undefined ? "" : String(l.chapterId),
          videoId: l.videoId === undefined ? "" : String(l.videoId),
          teacherName: l.teacherName || "",
        });
      }
    }
  }
  return out;
}

/**
 * 把「累计已看」和「课时清单」合成一条条可读进度。
 *
 * isStudiedLesson 的语义（来自前端 computeProgree）：
 *   1 = 平台判定**已完成**；2 = 学到时长够了但没过线；0 = 未标记完成。
 *   判定条件：totalStudyTime >= 时长 && playTimes > 5 && percentage >= 81。
 *
 * **2026-12-25 在线实测的修正**：服务端 videolist 的 isStudiedLesson
 * 在一整个 115 课时的课程里**恒为 0** —— 哪怕累计已看秒数已经超过视频时长。
 * 所以这个字段**不能单独当「学完」判据**（当成"未知"更糟，会把已看完的课显示成没数据）。
 * 真正的判据是 studyTotalTime ÷ videoSec，本地按 81% 阈值算 meetsThreshold。
 *
 * @param {object} studyMap parseStudyMap 的结果
 * @param {Array<object>} lessons parseLessonList 的结果
 * @param {object} [opts]
 * @param {number} [opts.thresholdPercent] 通过线（智慧树 81%），给了就算 meetsThreshold
 * @returns {Array<object>}
 */
export function joinProgress(studyMap, lessons, opts) {
  const o = opts || {};
  const threshold = Number(o.thresholdPercent || 0);
  const study = studyMap || {};
  const out = [];
  for (const l of lessons || []) {
    const s = study[l.lessonId];
    const watched = s ? Number(s.studyTotalTime || 0) : 0;
    const duration = Number(l.videoSec || 0);
    const raw = duration ? (watched / duration) * 100 : null;
    const platform = l.isStudiedLesson;
    out.push({
      lessonId: l.lessonId,
      name: l.name,
      type: l.kind === "small" ? "video-small" : "video",
      watchedSeconds: watched,
      durationSeconds: duration,
      percent: raw === null ? null : Math.round(raw * 10) / 10,
      // 1 = 已完成；0 / 2 = 未完成（2 是「时长够了但没过 81%」）；字段缺失才是 null
      isPassed: platform === 1 ? true
        : (platform === 0 || platform === 2 ? false : null),
      // 本地按阈值算的够不够线 —— 比服务端那个恒为 0 的字段可靠
      meetsThreshold: threshold > 0 && raw !== null ? raw >= threshold : null,
      platformState: platform,
      watchState: s ? s.watchState : null,
      chapterId: l.chapterId,
      videoId: l.videoId,
    });
  }
  return out;
}

/**
 * 按 URL 找出它属于哪个抓包 role。
 *
 * 规则：**第一个命中的模式说了算**（配方里顺序即优先级）。
 * 抽出来是为了能离线测 —— 抓包模式里这段逻辑决定「哪个响应体归谁」。
 *
 * @param {Array<object>} patterns 模式列表 [{role, urlContains}]
 * @param {string} url 请求 URL
 * @returns {string} role 名；没命中返回空串
 */
export function matchRole(patterns, url) {
  const u = String(url || "");
  for (const pat of patterns || []) {
    if (u.indexOf(String(pat.urlContains || "")) >= 0) return pat.role || "";
  }
  return "";
}

/**
 * 从配方里取「回读抓包」配置。
 *
 * 为什么要抓包而不是自己发：智慧树两个回读端点的请求体是加密的，
 * 密钥跟着会话走 —— 自己拼必然失败，而且会演变成「绕过平台机制」，
 * 那条线我们不碰。
 *
 * @param {object} recipe 配方
 * @returns {object|null}
 */
export function captureSpec(recipe) {
  const v = (recipe && recipe.video) || {};
  const cap = v.readbackCapture;
  if (!cap || !cap.pageUrl || !Array.isArray(cap.patterns) || !cap.patterns.length) return null;
  return {
    pageUrl: cap.pageUrl,
    trigger: cap.trigger || "reload",
    timeoutSeconds: Number(cap.timeoutSeconds || 45),
    patterns: cap.patterns.map((p) => ({
      role: p.role || p.urlContains,
      urlContains: p.urlContains,
      parser: p.parser || "json",
    })),
  };
}

/**
 * 按 role 解析抓到的响应体。
 *
 * @param {string} body 响应体
 * @param {string} role study / lessons
 * @returns {object} study → 时长映射；lessons → 课时数组
 */
export function parseCaptured(body, role) {
  if (role === "study") return parseStudyMap(body);
  if (role === "lessons") return parseLessonList(body);
  return [];
}