/**
 * 抓包 → 证据 / 配方草稿 的契约测试（离线）。
 *
 * 覆盖：HAR 自动识别、HAR → 条目转换、端点模板化、字段扫描、
 * 静态资源剔除、密钥与个人信息不进草稿。
 */
import assert from "node:assert";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  buildDraft,
  buildDraftFrom,
  evidenceFromEntries,
  harToEntries,
  looksLikeHar,
  isApiEntry,
  normalizeCapture,
  parseBodyText,
  parseHtmlFields,
  readCapture,
  safeHeaderValue,
  templatize
} from "../lib/capture.mjs";

let passed = 0;
function ok(cond, msg) { assert.ok(cond, msg); passed += 1; }

const har = {
  log: {
    entries: [
      {
        startedDateTime: "2026-12-24T10:00:00.000Z",
        _resourceType: "xhr",
        request: {
          method: "GET",
          url: "https://mooc1-api.chaoxing.com/mycourse/backCourseAjax?courseId=202600000000&token=secret",
          headers: [
            { name: "User-Agent", value: "Mozilla/5.0" },
            { name: "Cookie", value: "UID=123;SESSION=abc" },
            { name: "x-api-version", value: "2" },
            { name: "Authorization", value: "Bearer TESTKEY01" }
          ]
        },
        response: {
          status: 200,
          content: {
            mimeType: "application/json",
            text: JSON.stringify({ result: { list: [{ chapterId: 999, title: "第1章" }] } })
          }
        }
      },
      {
        startedDateTime: "2026-12-24T10:00:30.000Z",
        _resourceType: "xhr",
        request: {
          method: "POST",
          url: "https://mooc1-api.chaoxing.com/mooc-ans/work/dowork",
          headers: [{ name: "x-api-version", value: "2" }],
          postData: { mimeType: "application/x-www-form-urlencoded", text: "answer=A&workId=202600000000" }
        },
        response: {
          status: 200,
          content: {
            mimeType: "application/json",
            text: JSON.stringify({ result: { ok: true, answer: "A", questionId: 1 } })
          }
        }
      },
      {
        startedDateTime: "2026-12-24T10:00:31.000Z",
        _resourceType: "script",
        request: { method: "GET", url: "https://cdn.example.com/static/app.js", headers: [] },
        response: { status: 200, content: { mimeType: "application/javascript", text: "var a=1" } }
      }
    ]
  }
};

// ---------- 1. 格式识别 ----------
ok(looksLikeHar(har), "标准 HAR 应被识别");
ok(!looksLikeHar([{ url: "x" }]), "数组不应被当成 HAR");
ok(!looksLikeHar({ entries: [] }), "简化 JSON 不应被当成 HAR");
ok(normalizeCapture(har).format === "har", "HAR 格式标记正确");
ok(normalizeCapture([{ url: "x" }]).format === "json-array", "数组格式标记正确");
ok(normalizeCapture({ entries: [] }).format === "json-entries", "entries 格式标记正确");

// ---------- 2. HAR → 条目 ----------
const entries = harToEntries(har);
ok(entries.length === 3, "HAR 应转出 3 条条目，实际 " + entries.length);
ok(entries[0].method === "GET", "方法应转对");
ok(entries[0].t === Date.parse("2026-12-24T10:00:00.000Z"), "时间戳应转对");
ok(entries[0].resBody && entries[0].resBody.result.list.length === 1, "响应体应解析成对象");
ok(entries[1].reqBody && entries[1].reqBody.answer === "A", "表单请求体应解析成对象");
ok(entries[0]._headers["x-api-version"] === "2", "请求头应小写归一");
ok(entries[0]._resourceType === "xhr", "资源类型应保留");

// ---------- 3. 静态资源剔除 ----------
const norm = normalizeCapture(har);
ok(norm.entries.length === 2, "脚本请求应被剔除，实际保留 " + norm.entries.length);
ok(norm.dropped === 1, "应记录剔除数量");
ok(norm.entries.every((e) => e.url.indexOf("app.js") < 0), "静态脚本不应留下");

// ---------- 4. 抓包 → 证据 ----------
const ev = evidenceFromEntries(norm.entries);
ok(ev.hosts.indexOf("mooc1-api.chaoxing.com") >= 0, "证据应含主 host");
ok(ev.hosts.indexOf("cdn.example.com") < 0, "静态资源 host 不应进证据");
ok(ev.apiPaths.indexOf("/mycourse/") >= 0, "证据应含路径前缀");
ok(ev.headers["x-api-version"] === "2", "证据应含有辨识度的请求头");
ok(ev.headers["cookie"] === undefined, "Cookie 不应进证据");
ok(ev.headers["authorization"] === undefined, "Authorization 不应进证据");

// ---------- 5. 草稿生成 ----------
const draft = buildDraftFrom(har, null, { id: "chaoxing", name: "学习通", family: "chaoxing" });
ok(draft.id === "chaoxing", "id 应可用选项覆盖");
ok(draft.name === "学习通", "name 应可用选项覆盖");
ok(draft.family === "chaoxing", "family 应可用选项覆盖");
ok(draft.confidence === "low", "草稿置信度必须是 low");
ok(draft.evidence.hosts.indexOf("mooc1-api.chaoxing.com") >= 0, "应提取 host");
ok(draft.evidence.hosts.indexOf("cdn.example.com") < 0, "静态资源 host 不应进证据");
ok(draft.evidence.pathPrefixes.indexOf("/mycourse/") >= 0, "应提取路径前缀");
ok(draft.endpoints.fetchBank, "应有 fetchBank 槽位");
ok(draft.endpoints.submitAnswer, "应有 submitAnswer 槽位");
ok(draft.fieldMap.stem.indexOf("title") >= 0, "应扫出题干字段");
ok(draft.fieldMap.answer.indexOf("answer") >= 0, "应扫出答案字段");
ok(draft.cadence.heartbeatSeconds === 30, "心跳中位数应为 30 秒，实际 " + draft.cadence.heartbeatSeconds);
ok(draft.evidence.headers["x-api-version"] === "2", "有辨识度的请求头应进证据");
ok(draft.evidence.headers["cookie"] === undefined, "Cookie 头不应进证据");
ok(draft.evidence.headers["authorization"] === undefined, "Authorization 头不应进证据");
ok(draft.evidence.headers["user-agent"] === undefined, "常见头不应进证据");

// ---------- 6. 密钥与个人信息不进草稿 ----------
const dump = JSON.stringify(draft);
ok(dump.indexOf("TESTKEY-0123456789ABCDEF0123456789") < 0, "Authorization 值不应出现在草稿");
ok(dump.indexOf("UID=123") < 0, "Cookie 值不应出现在草稿");
ok(dump.indexOf("202600000000") < 0, "学号不应出现在草稿");
ok(dump.indexOf("secret") < 0, "query 里的 token 不应出现在草稿");
ok(dump.indexOf("?") < 0, "草稿里不该有 query 串");
ok(JSON.stringify(ev).indexOf("secret") < 0, "证据里不该有 query token");
ok(JSON.stringify(ev).indexOf("UID=123") < 0, "证据里不该有 Cookie 值");

// ---------- 7. 辅助函数 ----------
ok(templatize("/a/123456789/b") === "/a/{{id}}/b", "长数字段应模板化");
ok(templatize("/a/b?x=1") === "/a/b", "query 应被剥掉");
ok(parseBodyText("{\"a\":1}") && parseBodyText("{\"a\":1}").a === 1, "JSON 应解析");
ok(parseBodyText("a=1&b=2", "application/x-www-form-urlencoded").b === "2", "表单应解析");
ok(parseBodyText("<html></html>") === null, "非结构化文本应丢弃");
ok(safeHeaderValue("0") === true, "短值应可用");
ok(safeHeaderValue("") === false, "空值不可用");
ok(safeHeaderValue("eyJTESTonly.abc") === false, "JWT 形状不可用");

// ---------- 8. 文件入口 ----------
const tmp = path.join(os.tmpdir(), "classcope-capture-test.har");
fs.writeFileSync(tmp, JSON.stringify(har), "utf8");
try {
  const d2 = buildDraft(tmp, null, { id: "fromfile" });
  ok(d2.id === "fromfile", "从文件生成草稿应可用");
  ok(Object.keys(d2.endpoints).length >= 2, "从文件生成草稿应有端点");
  const rc = readCapture(tmp);
  ok(rc.format === "har", "readCapture 应识别 HAR");
  ok(rc.entries.length === 2, "readCapture 应剔除静态资源");
} finally {
  try { fs.unlinkSync(tmp); } catch (e) { /* 临时文件清理失败不影响结论 */ }
}


// ---------- 9. 学习通实战形态：HTML 响应 + entry 顶层 resourceType ----------
const htmlHar = {
  log: { entries: [{
    startedDateTime: '2026-12-24T10:00:00.000Z',
    _resourceType: 'xhr',
    request: {
      method: 'POST',
      url: 'https://mooc2-ans.chaoxing.com/mooc2-ans/visit/courselistdata',
      headers: [{ name: 'X-Requested-With', value: 'XMLHttpRequest' }],
      postData: { mimeType: 'application/x-www-form-urlencoded', text: 'courseType=1&fid=' }
    },
    response: {
      status: 200,
      content: {
        mimeType: 'text/html;charset=UTF-8',
        text: '<div class="course clearfix" id="c_100000001">' +
          '<input type="hidden" class="clazzId" name="clazzId" value="200000002"/>' +
          '<input type="hidden" class="courseId" name="courseId" value="100000001"/>' +
          '</div>'
      }
    }
  }] }
};
const hEntries = harToEntries(htmlHar);
ok(hEntries.length === 1, 'HTML 响应条目应转出');
ok(hEntries[0]._resourceType === 'xhr', 'entry 顶层的 _resourceType 应被读到');
ok(hEntries[0].resBody && hEntries[0].resBody.courseId === '100000001', 'HTML 片段应解析出 hidden 字段');
ok(hEntries[0].resBody.clazzId === '200000002', 'HTML 片段应解析出 clazzId');
ok(isApiEntry(hEntries[0]), '返回 HTML 的 xhr 仍算接口请求');
ok(normalizeCapture(htmlHar).entries.length === 1, 'HTML 接口不应被当静态资源剔掉');
ok(parseHtmlFields('<input name="a" value="1"/>').a === '1', 'parseHtmlFields 应抽 hidden 字段');
ok(parseHtmlFields('<div>no inputs</div>').a === undefined, '无 input 时应返回空');
console.log("抓包工具契约 " + passed + " 项全部通过");
