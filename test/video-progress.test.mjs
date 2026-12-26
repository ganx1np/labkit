
/**
 * 视频进度回读（mArg.playTime）的契约测试（离线）。
 *
 * 覆盖：mArg 抽取（括号配对 / 字符串里的花括号 / 转义引号）、
 * 附件进度归一化、按 objectId/jobid 选取、防缓存参数。
 *
 * 契约要点（2026-12-24 学习通实测）：
 *   - 回读位是**明文**，在服务端渲染的 mArg 里，不在被混淆的 DOM 里；
 *   - playTime 单位是**毫秒**，是**当前播放位置**，不是单调累计值；
 *   - 读回值滞后一个回写窗口（约 2 分钟），不能当即时裁决信号。
 */
import assert from "node:assert";
import {
  bustCache,
  extractMArg,
  pickProgress,
  readVideoProgress
} from "../lib/video-progress.mjs";

let passed = 0;
function ok(cond, msg) { assert.ok(cond, msg); passed += 1; }
function eq(a, b, msg) { assert.deepEqual(a, b, msg); passed += 1; }

// ---- 夹具：仿 cards 接口返回的页面（自造数据，不含任何真实平台内容）----
const PAGE = [
  "<html><body>",
  "<script>(function(){ mArg = ",
  JSON.stringify({
    hiddenConfig: false,
    isMirror: false,
    attachments: [
      {
        headOffset: 2042000,
        otherInfo: "nodeId_100000001-cpi_200000002-rt_d-ds_1-ff_1-be_0_0-vt_1-v",
        isPassed: true,
        mid: "9000000000000000000000001",
        type: "video",
        topicList: [
          { name: "示例知识点 A {备注}", id: 1001 },
          { name: "示例知识点 B", id: 1002 }
        ],
        begins: 0,
        jobid: "1000000000000001",
        property: {
          jobid: "1000000000000001",
          module: "insertvideo",
          name: "示例视频.mp4",
          mid: "9000000000000000000000001",
          objectid: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
        },
        playTime: 1863000,
        attDuration: 2042,
        headOffsetVersion: 0,
        objectId: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
      },
      {
        headOffset: 0,
        type: "document-",
        jobid: "1000000000000002",
        property: { jobid: "1000000000000002", name: "示例文档.pptx" },
        playTime: 0,
        attDuration: 0,
        objectId: ""
      }
    ],
    coursename: "示例课程",
    mooc2: 1,
    defaults: {
      reportTimeInterval: 60,
      reportUrl: "https://mooc1.example.com/mooc-ans/multimedia/log/a/1"
    },
    knowledgename: "示例章节",
    ut: "s"
  }),
  ";})();</script>",
  "</body></html>"
].join("");

// 1) 抽不到就是 null，不许瞎编
eq(extractMArg("<html><body>没有 mArg 的页面</body></html>"), null, "没有 mArg 时应返回 null");
eq(extractMArg(""), null, "空串应返回 null");
eq(extractMArg(null), null, "null 应返回 null");
eq(readVideoProgress("<html>乱码</html>"), [], "没有 mArg 时进度列表应为空数组");

// 2) 能抽出 mArg
const arg = extractMArg(PAGE);
ok(arg && typeof arg === "object", "应抽出 mArg 对象");
eq(arg.hiddenConfig, false, "hiddenConfig 应解析为 false");
eq(arg.coursename, "示例课程", "coursename 应解析");
eq(arg.knowledgename, "示例章节", "knowledgename 应解析");
eq(arg.defaults.reportTimeInterval, 60, "心跳间隔应能从 mArg 里读到");

// 3) 字符串里的花括号 / 数组里的对象不能把括号配对带偏
eq(arg.attachments.length, 2, "附件数应为 2");
eq(arg.attachments[0].topicList[0].name, "示例知识点 A {备注}", "字符串里的花括号不应破坏配对");

// 4) 进度归一化
const list = readVideoProgress(PAGE);
eq(list.length, 2, "进度列表长度应为 2");
const v = list[0];
eq(v.objectId, "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "objectId 应取出");
eq(v.jobid, "1000000000000001", "jobid 应取出");
eq(v.name, "示例视频.mp4", "视频名应取出");
eq(v.type, "video", "类型应取出");
eq(v.playTimeMs, 1863000, "playTime 原值（毫秒）应保留");
eq(v.watchedSeconds, 1863, "已看秒数 = 毫秒 / 1000");
eq(v.headOffsetMs, 2042000, "headOffset 毫秒应保留");
eq(v.durationSeconds, 2042, "时长秒数应由 headOffset 推得");
eq(v.attDurationSeconds, 2042, "attDuration 秒数应保留");
eq(v.isPassed, true, "isPassed 应取出");
eq(v.percent, 91.2, "占比应算成 91.2%");

// 5) 文档附件：没时长就不许编占比
const d = list[1];
eq(d.type, "document-", "文档类型应取出");
eq(d.playTimeMs, 0, "文档 playTime 应为 0");
eq(d.durationSeconds, 0, "文档时长应为 0");
eq(d.percent, null, "没有时长时占比应是 null 而不是 0 或 NaN");
eq(d.isPassed, null, "没有 isPassed 时应是 null");

// 6) 选取
eq(pickProgress(list, "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"), v, "按 objectId 应能取到");
eq(pickProgress(list, "1000000000000001"), v, "按 jobid 应能取到");
eq(pickProgress(list, "不存在的id"), null, "取不到应返回 null");
eq(pickProgress([], "x"), null, "空列表应返回 null");

// 7) 防缓存参数：实测不加会读到旧值
const u = "https://mooc1.example.com/mooc-ans/knowledge/cards?clazzid=1&knowledgeid=2";
eq(bustCache(u, 1700000000000), u + "&_dc=1700000000000", "已有 query 时应追加 &");
eq(bustCache("https://x.example.com/a", 1700000000000), "https://x.example.com/a?_dc=1700000000000", "没有 query 时应加 ?");
ok(bustCache(u).indexOf("_dc=") > 0, "不传时间戳也应自动带 _dc");

// 8) 边界：附件不是数组 / mArg 被截断
ok(Array.isArray(readVideoProgress("<script>mArg = {\"hiddenConfig\":false}")), "没有 attachments 时应返回空数组");
eq(extractMArg('<script>mArg = {"hiddenConfig":false,"attachments":[{"a":1'), null, "截断的 JSON 不该被当成合法结果");

console.log("video progress tests: OK (" + passed + " checks)");
