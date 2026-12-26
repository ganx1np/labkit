/**
 * 智慧树学习进度回读（抓包模式）的契约测试（离线）。
 *
 * 覆盖：回读位解析（queryStuyInfo）、课时清单解析（videolist）、两者合并、
 * 抓包配置、配方自检，以及「变量没填满就不发请求」这条纪律。
 *
 * 契约要点（2026-12-24 实测 + 前端包还原）：
 *   - 回读位是**明文**的 studyTotalTime（秒，累计已看，可以超过视频时长）；
 *   - 通过线是 **81%**（computeProgree 里 percentage >= 0x51 才算学完）；
 *   - 请求体是 secretStr 加密的 → **不自己拼请求**，让平台自己发、我们只解析。
 */
import assert from "node:assert";
import fs from "node:fs";
import {
  captureSpec,
  joinProgress,
  matchRole,
  parseCaptured,
  parseLessonList,
  parseStudyMap,
} from "../lib/zhihuishu-progress.mjs";
import { planReadback, readbackSpec, parseReadback, looksLikeLoginPage } from "../lib/progress.mjs";
import { getRecipe } from "../lib/recipes.mjs";

let passed = 0;
function ok(cond, msg) { assert.ok(cond, msg); passed += 1; }
function eq(a, b, msg) { assert.deepEqual(a, b, msg); passed += 1; }

// ---- 夹具：自造数据，不含任何真实平台内容 ----
const STUDY = JSON.stringify({
  code: 0,
  data: {
    lesson: {
      "100000001": { studyTotalTime: 800, watchState: 1 },
      "100000002": { studyTotalTime: 600, watchState: 1 },
      "100000003": { studyTotalTime: 1500, watchState: 1 },
    },
  },
});

const LESSONS = JSON.stringify({
  code: 0,
  data: {
    videoChapterDtos: [{
      chapterId: "c1",
      videoLessons: [
        { id: 100000001, name: "1.1 示例视频", videoSec: 900, isStudiedLesson: 1, chapterId: "c1", videoId: "v1" },
        { id: 100000002, name: "1.2 未看完的视频", videoSec: 1000, isStudiedLesson: 2, chapterId: "c1", videoId: "v2" },
        { id: 100000003, name: "1.3 反复看过的视频", videoSec: 1000, isStudiedLesson: 1, chapterId: "c1", videoId: "v3" },
      ],
    }],
  },
});

// 1) 回读位解析
const study = parseStudyMap(STUDY);
eq(Object.keys(study).length, 3, "三个课时");
eq(study["100000001"].studyTotalTime, 800, "累计已看秒数");
eq(study["100000001"].watchState, 1, "watchState");
eq(parseStudyMap("不是 JSON"), {}, "坏 JSON 不该炸");
eq(parseStudyMap(JSON.stringify({ data: {} })), {}, "没有 lesson 就是空");

// 2) 课时清单解析
const lessons = parseLessonList(LESSONS);
eq(lessons.length, 3, "三个课时条目");
eq(lessons[0].lessonId, "100000001", "lessonId");
eq(lessons[0].name, "1.1 示例视频", "课时名");
eq(lessons[0].durationSeconds || lessons[0].videoSec, 900, "视频时长");
eq(lessons[1].isStudiedLesson, 2, "平台状态 2 = 学到时长够了");
eq(parseLessonList("{}"), [], "空响应是空数组");

// 3) 合并：占比与平台判定
const items = joinProgress(study, lessons);
eq(items.length, 3, "合并后仍是三条");
eq(items[0].watchedSeconds, 800, "已看秒数");
eq(items[0].durationSeconds, 900, "总时长");
eq(items[0].percent, 88.9, "占比 88.9%");
eq(items[0].isPassed, true, "isStudiedLesson=1 → 已完成");
eq(items[1].isPassed, false, "isStudiedLesson=2 → 未完成");
eq(items[2].percent, 150, "累计已看可以超过时长（反复看过）");
ok(items[2].percent > 100, "超过 100% 不是 bug");
eq(joinProgress({}, []).length, 0, "空输入是空结果");

// 4) 抓包配置
eq(captureSpec({ video: {} }), null, "没有抓包配置就是 null");
eq(captureSpec(null), null, "没有配方就是 null");
const SPEC_RECIPE = {
  video: {
    readbackCapture: {
      pageUrl: "https://study.example.com/stuStudy?recruitAndCourseId={{recruitAndCourseId}}",
      patterns: [{ role: "study", urlContains: "/learning/queryStuyInfo" }],
    },
  },
};
const spec = captureSpec(SPEC_RECIPE);
eq(spec.trigger, "reload", "默认触发方式是重载");
eq(spec.patterns.length, 1, "一个抓包模式");
eq(spec.patterns[0].role, "study", "role");
eq(captureSpec({ video: { readbackCapture: { patterns: [] } } }), null, "空模式不算");

// 5) 配方自检：真实配方里的智慧树抓包配置
const R = getRecipe("zhihuishu");
ok(!!R, "智慧树配方在");
eq(R.video.readbackParser, "zhihuishu", "解析器名");
eq(R.video.readbackCapture.patterns.length, 2, "两个抓包端点");
ok(R.video.readbackCapture.patterns[0].urlContains.indexOf("queryStuyInfo") >= 0, "回读端点");
ok(R.video.readbackCapture.patterns[1].urlContains.indexOf("videolist") >= 0, "清单端点");
eq(R.video.intervalSeconds, 180, "缓存上报 180 秒");
eq(R.video.intervalSecondsDatabase, 300, "落库上报 300 秒");
eq(R.video.passThresholdPercent, 81, "通过线 81%");
ok(R.video.statusEndpoint.indexOf("saveDatabaseIntervalTimeV2") > 0, "落库端点");
ok(R.video.cacheEndpoint.indexOf("saveCacheIntervalTimeV2") > 0, "缓存端点");
eq(R.video.verified, false, "上报端点没有在线实测 → 必须 verified=false");

// 6) 变量没填满就不发请求
const plan = planReadback(R, {});
eq(plan.ok, false, "缺变量时不该通过");
ok(plan.missing.indexOf("recruitAndCourseId") >= 0, "应指出缺哪个变量");
ok(plan.reason.indexOf("--var recruitAndCourseId") >= 0, "理由里应给出补法");
const okPlan = planReadback(R, { recruitAndCourseId: "abc" });
eq(okPlan.ok, true, "变量齐了应通过");
eq(okPlan.mode, "capture", "智慧树走抓包模式");
eq(readbackSpec(R).mode, "capture", "配方解析出抓包模式");

// 7) 解析器入口
eq(parseReadback(STUDY, "zhihuishu").items.length, 3, "zhihuishu 解析");
eq(parseReadback(LESSONS, "zhihuishuLessons").items.length, 3, "zhihuishuLessons 解析");
ok(parseReadback(STUDY, "zhihuishu").note === "", "解析成功不该有提示");
ok(parseReadback("{}", "zhihuishu").note.length > 0, "没数据要给提示");
eq(parseCaptured(STUDY, "study")["100000001"].studyTotalTime, 800, "parseCaptured(study)");
eq(parseCaptured(LESSONS, "lessons").length, 3, "parseCaptured(lessons)");

// 8) 登录页识别（智慧树是 login.zhihuishu.com）
ok(looksLikeLoginPage("<title>登录中心</title>https://login.zhihuishu.com/?origin=zhs"), "智慧树登录页应被识别");
ok(!looksLikeLoginPage(STUDY), "正常 JSON 不是登录页");

// 9) 服务端 isStudiedLesson 恒为 0 —— 不能单独当「学完」判据（2026-12-25 在线实测）
const ZERO_LESSONS = JSON.stringify({
  code: 0,
  data: {
    videoChapterDtos: [{
      chapterId: "c1",
      videoLessons: [
        { id: 1, name: "看完但服务端没标记", videoSec: 1000, isStudiedLesson: 0, chapterId: "c1", videoId: "v1" },
        { id: 2, name: "时长够了没过线", videoSec: 100, isStudiedLesson: 2, chapterId: "c1", videoId: "v2" },
        { id: 3, name: "没有这个字段", videoSec: 100, chapterId: "c1", videoId: "v3" },
      ],
    }],
  },
});
const ZERO_STUDY = JSON.stringify({
  code: 0,
  data: {
    lesson: {
      "1": { studyTotalTime: 850, watchState: 1 },
      "2": { studyTotalTime: 90, watchState: 1 },
      "3": { studyTotalTime: 10, watchState: 0 },
    },
  },
});
const zitems = joinProgress(parseStudyMap(ZERO_STUDY), parseLessonList(ZERO_LESSONS), { thresholdPercent: 81 });
eq(zitems.length, 3, "三条");
eq(zitems[0].isPassed, false, "isStudiedLesson=0 → 未完成（不是未知）");
eq(zitems[0].percent, 85, "850/1000 = 85%");
eq(zitems[0].meetsThreshold, true, "85% ≥ 81% → 本地判定够线");
eq(zitems[1].isPassed, false, "isStudiedLesson=2 → 未完成");
eq(zitems[1].meetsThreshold, true, "90/100 = 90% → 够线");
eq(zitems[2].isPassed, null, "字段缺失才是未知");
eq(zitems[2].meetsThreshold, false, "10/100 = 10% → 不够线");
eq(joinProgress(study, lessons)[0].meetsThreshold, null, "不给阈值就不算 meetsThreshold");

// 10) 抓包模式：URL → role 的归属规则
const PATS = [
  { role: "study", urlContains: "/learning/queryStuyInfo" },
  { role: "lessons", urlContains: "/learning/videolist" },
];
eq(matchRole(PATS, "https://x/learning/queryStuyInfo?a=1"), "study", "命中 study");
eq(matchRole(PATS, "https://x/learning/videolist"), "lessons", "命中 lessons");
eq(matchRole(PATS, "https://x/other"), "", "没命中返回空串");
eq(matchRole([], "https://x"), "", "没有模式返回空串");
eq(matchRole([{ role: "a", urlContains: "/x" }, { role: "b", urlContains: "/x" }], "https://h/x"), "a", "第一个命中的模式说了算");

// 11) 取响应体的时序（回归守卫）
//
// 踩过的坑：在 Network.responseReceived 里就调 Network.getResponseBody，
// 会拿到 "No data found for resource with given identifier" ——
// 那是**竞态**（响应体还没落定），不是端点不存在（误判过一次）。
const SRC = fs.readFileSync(new URL("../lib/progress.mjs", import.meta.url), "utf8");
const RESP_AT = SRC.indexOf('cdp.on("Network.responseReceived"');
const FIN_AT = SRC.indexOf('cdp.on("Network.loadingFinished"');
const RELOAD_AT = SRC.indexOf('if (spec.trigger === "reload")');
ok(RESP_AT > 0, "抓包模式里监听了 responseReceived");
ok(FIN_AT > RESP_AT, "也监听了 loadingFinished");
ok(RELOAD_AT > FIN_AT, "两个监听器都在重载之前挂上");
ok(SRC.slice(RESP_AT, FIN_AT).indexOf("getResponseBody") < 0, "responseReceived 里绝不能取响应体");
ok(SRC.slice(FIN_AT, RELOAD_AT).indexOf("grab(") >= 0, "loadingFinished 里才取响应体");
ok(SRC.indexOf("missingRoles") > 0, "缺哪个 role 要能说清楚");

// 12) 配方里的 2026-12-25 结论
eq(R.video.clientSpeedLimit, 1.8, "平台倍速上限 1.8");
eq(R.video.uploadOnComplete, false, "播完不触发上报");
eq(R.video.writeBackWindowSeconds.cache, 180, "缓存写回窗口 180 秒");
eq(R.video.writeBackWindowSeconds.database, 300, "落库写回窗口 300 秒");
eq(R.video.platformCompletionField.trustworthy, false, "服务端完成标记不可信");
ok(R.video.readbackReliableField.indexOf("studyTotalTime") > 0, "可靠回读位是 studyTotalTime");
ok(R.cadence.knownTraps.some((t) => t.indexOf("seek") >= 0), "knownTraps 要写明不 seek");
ok(R.cadence.knownTraps.some((t) => t.indexOf("loadingFinished") >= 0), "knownTraps 要写明取体时序");

// 13) 写回三道门与触发点（2026-12-25 源码级确证 + 页面弹窗实证）
eq(R.video.writeBackGates.courseStatus.field, "data.studyStatus", "写回总开关是课程级字段");
eq(R.video.writeBackGates.courseStatus.blockedWhen, 1, "studyStatus == 1 就关闭整条链");
ok(R.video.writeBackGates.courseStatus.message.indexOf("学习时间已经结束") >= 0, "平台原文提示语");
eq(R.video.writeBackGates.courseStatus.blocks.length, 3, "三个被直接守住的点");
eq(R.video.writeBackGates.playTimes.threshold, 5, "playTimes 门槛 = 5");
eq(R.video.writeBackGates.threshold.value, 81, "过线门槛 = 81%");
eq(R.video.triggerPoints.length, 5, "五个触发点");
ok(R.video.triggerPoints.some((t) => t.when === "onComplete" && t.does.indexOf("空函数") >= 0), "播完不上报");
ok(R.video.triggerPoints.some((t) => t.when === "onPause"), "暂停即上报");
ok(R.video.triggerPoints.some((t) => t.when === "goBack(返回学堂)"), "离开页面也上报");
ok(R.video.triggerPoints.some((t) => t.when === "onPlay"), "播放起计时器");
ok(R.cadence.knownTraps.some((t) => t.indexOf("studyStatus") >= 0), "knownTraps 要写明课程级开关");
ok(R.cadence.knownTraps.some((t) => t.indexOf("写回是窗口制的") < 0), "过时的「窗口制」说法要清掉");

console.log("zhihuishu-progress: " + passed + " 项断言通过");