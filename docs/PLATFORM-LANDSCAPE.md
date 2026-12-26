# 平台协议图谱：共同点、差异点与「自动侦测—检查—选择」

> 这份文档是本项目的**知识底座**。
> 核心判断：国内高校学习平台**接口千差万别，但链路骨架高度一致**；
> 真正因平台而异的，只有「证据、端点、字段、节奏」四类东西。
> 所以正确做法不是给每个平台写一个适配器，而是——
> **把差异点做成数据（配方），让程序自己认出自己身处哪个平台。**

---

## 1 共同骨架：五段式链路

所有平台都在做同一件事，只是把同一件事拆成了不同的接口：

~~~text
① 登录与会话   账号密码 / 扫码 / 统一认证 / 图形验证码
      ↓        → 产出：Cookie 或 localStorage 里的 token
② 抽题         接口 JSON 优先，DOM 兜底
      ↓        → 产出：题号 → {题型, 题干, 选项, 作答位}
③ 作答写入     点击 radio/checkbox / 键入富文本 / 填空槽位
      ↓        → 产出：页面上的前端状态（不是提交体！）
④ 落库提交     先「暂时保存」→ 再「提交」→ 处理二次确认弹窗
      ↓        → 产出：服务端落库
⑤ 回读校验     刷新读恢复态 / 判分接口 / 成绩接口
               → 产出：唯一的裁决信号

   另一条支线：视频进度（心跳上报，与上面的链路完全解耦）
~~~

### 1.1 为什么「③ 作答写入」不能跳过

这是所有平台共同的**反直觉点**，也是实战里最贵的一课：

- 范例平台（校级）：批量构造提交字典 → 连续多次交卷 **score 全 0**；
  改成**逐题真实点击 radio + 平台自己的「提 交」按钮** → 一次正常判分并回读到结果；
- 学习通：前端 §submitValidate()§ 只在 §/work/validate§ 返回 status 2/3 时才继续，
  直接构造提交体会「点了提交毫无反应」。

**结论**：提交体是页面前端状态组装出来的，**绕过前端 = 绕过平台的一致性校验**。
通用打法因此固定为：**让页面自己写状态 → 让页面自己提交 → 我们只负责点对、填对、回读**。

### 1.2 共同的三个「尖角」

| 尖角 | 表现 | 处理 |
|---|---|---|
| 二次确认弹窗 | antd 给双汉字按钮自动插空格：「提 交」「登 录」 | 用可见文本匹配，别用精确等于 |
| 富文本同步 | UEditor 的答案是 iframe 里的，提交接口只读 textarea | 键入后必须 §editor.sync()§ |
| 「暂时保存」 | 某些版本直接点提交被静默吞掉 | 先保存草稿再提交 |

---

## 2 差异矩阵（维度 × 平台）

> 标「未验证」的格子是真的没验证过，**不猜、不补全**。

| 维度 | 超星学习通 | 智慧树 | 范例平台（校级） | 雨课堂 | 学堂在线 / 学堂云 |
|---|---|---|---|---|---|
| 登录入口 | §passport2.chaoxing.com/fanyalogin§，表单 §fid=-1&uname=<手机号>&password=<base64>&t=true§；老版 §old_sign_in§ 需验证码，新版 §new_sign_in§ 不需要 | 扫码登录 + 图形验证码 | 账号密码登录 | 企业微信/组织扫码 | 院校统一身份认证 |
| 会话载体 | Cookie（登录后带到 §i.chaoxing.com§） | Cookie / token | §localStorage["pro__Access-Token"]§（**JSON 包装，取 .value**）+ 请求头 §x-access-token§、§tenant-id: 0§ | 未验证 | 未验证 |
| 基址来源 | 固定域名 | 固定域名 | §window._CONFIG.domianURL§ → §https://portal.example.edu/api/jeecg-boot§ | 未验证 | 未验证 |
| 题面来源 | §mooc1-api.chaoxing.com§ 等接口 | 试卷 JSON | §GET /questions/queryListByType?ids=<typeId>&startNum=1&endNum=<总数>§（**一次拉全，分页会漏**） | 未验证 | 未验证 |
| 题型编码 | 有 §tiankongsize§（填空位数）等私有字段 | 有 | **§kind§ 是私有数字码，§kind_dictText§ 才是题型名** | 未验证 | 未验证 |
| 作答元素 | radio/checkbox + UEditor iframe | radio/checkbox | radio | 未验证 | 未验证 |
| 落库端点 | 页面 §ready2Submit()§ + §/work/validate§ | §saveStudentAnswer§（逐题） | §submitAnswer§（有限流，需退避） | 未验证 | 未验证 |
| 判分反馈 | 作业状态接口 | **刷新页面读服务端恢复的选中态** | §getById§ 的 §q§ / §unCorrect§ | 未验证 | 未验证 |
| 考试提交 | 未验证 | 未验证 | 键=**考生记录 id**（不是 questionId），body 必须是扁平 map（数组体被 JSON parse error 拒） | 未验证 | 未验证 |
| 视频进度上报 | §post_video_status§（type 区分） | 未验证 | §finishRate§：**只在整数秒为 10 的倍数时上报**，增量固定 10 秒，**服务端后写覆盖** | 未验证 | 未验证 |
| 防作弊侧重点 | 时间自洽性校验 / 行为特征分析 / 事后审计 | 未验证 | 服务端判分信号（Δq=0 且 Δu=0 不可下结论） | 未验证 | 未验证 |

---

## 3 差异点的四个来源（= 配方要记的东西）

把上面的矩阵压一压，所有差异都落在这四类：

~~~text
A. 证据       怎么认出这是哪个平台
               · host 后缀        passport2.chaoxing.com / *.zhiweishu.com / portal.example.edu
               · 接口路径前缀     /mooc1-api/  /base/stu/  /api/jeecg-boot/
               · 存储键名         localStorage["pro__Access-Token"]
               · 页面全局变量     window._CONFIG.domianURL
               · 特有请求头       tenant-id: 0

B. 端点       每个动作打哪个接口、什么方法、什么参数

C. 字段映射   平台字段 → 统一题目结构（BANK SCHEMA）
               平台 correctAnswer / answer / rightAnswer → answer
               平台 kind="1" + kind_dictText="判断题" → kind: "judge"

D. 节奏       上报间隔、增量、退避、并发上限
               范例平台：10 秒倍数 + 固定增量 10 秒 + 限流退避 1s/2s/4s
               学习通：心跳 + 平台侧自洽性校验
~~~

> **配方 = A + B + C + D 的一组数据。**
> 适配器（手写代码）只在 A/B/C/D 都对不上时才需要——它是**兜底**，不是主路径。

---

## 4 「自动侦测 — 检查 — 选择」

~~~text
        证据（URL / host / 存储键 / 请求路径 / 全局变量）
                          ↓
                    ① 侦测 detect
                 给每个配方打分，排出候选
                          ↓
                    ② 检查 probe（CLI 命令名是 check）
            逐个探测候选配方的端点是否真的存在、
            返回形状是否与配方预期一致
                          ↓
                    ③ 选择 select
           得分最高且探测通过者胜出；
           全不通过 → 回落到通用 DOM 抽取，
           同时**生成一份抓包记录 → 配方草稿**
~~~

### 4.1 侦测打分（每条证据加权）

| 权重 | 证据 | 说明 |
|---|---|---|
| +5 | host 完全匹配 | 最硬的证据 |
| +4 | host 后缀匹配 | |
| +4 | 存储键名命中（如 §pro__Access-Token§） | 极硬 |
| +3 | 接口路径前缀命中（§/api/jeecg-boot/§） | 硬 |
| +2 | 页面全局变量命中（§window._CONFIG.domianURL§） | |
| +1 | 请求头/参数特征命中（§tenant-id§） | 弱 |
| −1 | 出现互相冲突的证据 | 减分 |

### 4.2 检查（探测）看什么

不是「能不能连上」，而是**返回形状对不对**：

~~~text
题面端点   → 响应里能不能找到题目数组（questions / records / list / result）
落库端点   → 响应里有没有成功标记（success / code==0 / ok）
回读端点   → 响应里有没有状态字段（score / correct / status）
鉴权       → 401/403 就是没登录，不是「端点不存在」
~~~

**401 与 404 必须分开**：401 说明配方对了只是没会话，404 才说明配方不对。

### 4.3 为什么必须有第 ③ 步的回落

没有匹配的配方时，**不要猜**。正确行为是：

1. 退回通用 DOM 抽取（能抽出题面就够用了）；
2. **把这一轮抓到的请求/响应记成抓包记录**；
3. 用抓包记录**生成配方草稿**，人工确认后进配方库。

> 这条回落路径才是本项目的核心：**不是内置多少平台，而是让新平台的接入成本趋近于零。**

---

## 5 抓包记录 → 配方草稿

一次抓包能直接产出配方的 B（端点）与 D（节奏）：

~~~text
抓包记录（请求 + 响应 + 时间戳）
   ├─ 按路径聚类      → 候选端点
   ├─ 按方法分类      → GET 抽题 / POST 落库
   ├─ 响应形状扫描    → 题目数组？成功标记？状态字段？
   ├─ 时间戳差分      → 心跳间隔、增量、限流窗口
   └─ 字段名映射      → 统一题目结构的字段对照表
~~~

实现见 §lib/capture.mjs§（命令行外壳 §tools/capture-to-recipe.mjs§）；
抓包要点与字段对照见 **docs/RECIPE-CAPTURE.md**。

---

## 6 诚实边界

- 表里标「未验证」的格子是真的没抓过包，**没有用同类平台去推**；
- 通用打法（五段式）来自三个平台的实战 + 公开抓包资料的交叉验证，
  不是所有平台都逐字适用；
- 平台会改版。配方是**会过期的数据**，因此每条配方都带 `verifiedAt` 与 `confidence`，
  探测不通过时**不静默使用**。
## 7 学习通：2026-12-24 端点实测结果

> 这是本项目**最该被记下来的一次探测**：公开资料推来的端点，实测几乎全错。

| 端点 | 探测结果 | 判定 |
|---|---|---|
| `POST passport2.chaoxing.com/fanyalogin` | 200 `{"status":false,"msg2":"用户名或密码错误"}` | ✅ **端点存在**，表单格式正确（用的是假凭据） |
| `GET mooc1-api.chaoxing.com/mooc-ans/work/validate?...` | 302 → 登录页 | ✅ **端点存在**，需登录态 |
| `GET mooc1-api.chaoxing.com/mycourse/backCourseAjax?courseId=1` | 404 | ❌ 公开资料的路径与现行版本不符 |
| `GET mooc1-api.chaoxing.com/mycourse/backChapterAjax?...` | 404 | ❌ 同上 |
| `POST mooc1-api.chaoxing.com/mooc-ans/work/dowork` | 404 | ❌ 同上 |
| `mooc-ans.chaoxing.com` | DNS 解析失败 | ❌ 该 host 不存在 |
| `i.chaoxing.com` | 302 | ✅ 可达 |

**结论**：学习通的配方必须**抓包重建**。现在 `lib/recipes/chaoxing.json` 里，
只有 `fanyalogin` 与 `work/validate` 标了 `verified: true`，其余三条标 `verified: false` + TODO，
配方 `confidence` 降为 **low**。

> 这条记录本身就是「抓包才是核心」的最好论据：
> **凭公开资料拼出来的端点，实测 404；只有真正打过包的才是证据。**

另外，probe 支持了**绝对 URL**（`resolveUrl()`）：学习通是多 host 平台——
登录在 `passport2`、作业在 `mooc-ans`、课程在 `mooc1-api`，每个接口 host 都不同，
硬拼 baseUrl 必然 404。配方里可以直接写完整 URL。

## 7.1 学习通抓包实测（2026-12-24）

> 用测试账号在**某校级示例课程**里跑完一轮，
> 课程「示例课程（示例班级）」（courseId 100000001 / clazzId 200000002），
> 若干任务点、章节与考试。**40 个接口端点实测全部 HTTP 200。**

### 关键结论（推翻公开资料的部分）

| 公开资料的说法 | 实测结论 |
|---|---|
| `mooc1-api.chaoxing.com` 是 API 域 | **该域已废弃**：`/mycourse/backCourseAjax`、`/mycourse/backChapterAjax`、`/mooc-ans/work/dowork` 全部 404 |
| 接口返回 JSON | **大量接口返回 HTML 片段**：`courselistdata` / `studentcourse` / `studentstudyAjax` 的关键 id 藏在 hidden input 里 |
| 单域单角色 | **四域分工**：课程门户 `mooc2-ans`、学习页 `mooc1`、移动端 `mobilelearn`、统计 `stat2-ans` |

### 端点分层

~~~text
登录      POST passport2.chaoxing.com/fanyalogin            表单编码 fid/uname/password(base64)/refer/t
课程列表  POST mooc2-ans/mooc2-ans/visit/courselistdata     表单编码；响应 HTML（hidden input 藏 courseId/clazzId）
章节树    GET  mooc2-ans/mooc2-ans/mycourse/studentcourse     响应 HTML；onclick=toOld(courseid,knowledgeId,clazzid,0)
章节内容  GET  mooc1/mooc-ans/mycourse/studentstudyAjax       响应 HTML；卡片在 iframe mooc-ans/knowledge/cards
任务统计  GET  mooc2-ans/mooc2-ans/mycourse/stu-job-info     JSON {jobArray:[{jobCount,jobFinishCount,jobRate}]}
考试列表  GET  mooc1/exam-ans/mooc2/exam/exam-list           onclick 里带 examId + 考生记录 id + paperId
考试入口  GET  mooc1/exam-ans/exam/test/examcode/examnotes   不带 reset 会路由到已交卷详情；带 reset=true 才进重考确认
成绩回读  GET  mooc1/exam-ans/exam/test/look                 返回交卷成功/成绩/学号/用时
视频元信息 GET mooc1/ananas/status/{objectId}                JSON duration/dtoken/screenshot/thumbnailsEnc
知识点轴  GET  mooc1/ananas/getpoints                       JSON list[{topicid,time,text,type}]
标注列表  GET  mooc1/mooc-ans/chapter-document/marklists     JSON（注意：这是标注，不是播放进度）
~~~

### 还没抓到的（TODO，不猜）

- **抽题接口**：`fetchBank` 仍是 TODO。所测课程章节全是视频+PPT，作业列表 0/0，
  没有测验型任务点 —— 题目接口只在**考试进行页**才发出来，而进那个页面会重置考试记录。
- **交卷写接口**：`submitAnswer` 仍是 TODO。同上。
- **视频进度上报**：`video.statusEndpoint` 仍是 TODO。已抓到视频**元信息**与**知识点轴**，
  但进度上报要真正播放 60 秒以上才发。

### 踩过的坑（已写进配方 knownTraps）

- `examnotes` 不带 `reset` 会被平台路由到已交卷详情页；带 `&reset=true` 才到重考确认页，**而这会重置考试记录**。
- `/exam/lookPaper`（看试卷）返回 `[3004] 本试卷考后不允许查看` —— 平台权限控制，不要绕过。
- 章节树里 `knowledgeId` 是 `toOld()` 的**第二个**参数，别把 `courseid` 当 knowledgeId 用。
- 章节跳转是两步：先 `mooc1/mycourse/transfer?moocId=..&refer=..`，落到 `/mycourse/studentstudy?chapterId=..`。
- `getpoints` 的响应头是 `text/html` 但内容其实是 JSON —— **别信 Content-Type，信内容**。

## 7.2 学习通：考试链路与滑块验证码（2026-12-24 追加）

进考试进行页前有一道**超星自研滑块验证码**，人机验证不绕过，故抽题/交卷的最终写接口保持 TODO。
但**协议链路本身已经读清楚了**（前端源码 + 实测）：

~~~text
确认页      GET  /exam-ans/exam/test/examcode/examnotes?...&reset=true
              → 显示考试时长 / 考试说明 / 「开始重考」
              → 平台按考试状态路由：已交卷则跳 /exam/test/look
重考前置    GET  /exam-ans/exam/test/reVersionReTest?courseId=&classId=&tId=&id=
              → {status, msg}；status 真才继续
进答题页    GET  /exam-ans/exam/test/reVersionTestStartNew?courseId=&classId=&tId=&id=
              &p=1&tag=1&enc=?&cpi=&openc=&newMooc=true
              → #startBtn 的 data 属性原样
验证码      captcha.chaoxing.com/light.js + load-i.min.js
              → #captcha / .cx_imageMargin 拼图滑块；showCXCaptcha()
              → 通过后写 #captchavalidate 才继续
交卷        POST 表单（action 取自 #submitTest 表单）
              → URL 拼 &tempSave=<0|1>&view=json&version=1
              → body = form.serialize() + _csign/_signcode/_signc/_signe/_signk/_cxcid/_cxtime/_signt
              → status: success | submitted | forceSubmitted | stopExam
成绩回读    GET  /exam-ans/exam/test/look?courseId=&classId=&examId=&examAnswerId=&cpi=
~~~

### 考试页上的一整套监考开关

hidden input 里能看到：`webSnapshotMonitor`（网页快照监考）、`electronSnapshotMonitor`（客户端截屏）、
`needFaceRecognition` / `faceRecognitionCompare`（人脸识别）、`forbidMultiterminal`（多端互斥）、
`checkSecondDeviceLive`（第二设备在线检测）、`pcExamClientSign`（客户端签名）、`captchaCheck` / `examCheck`、
`snapshotMonitor` / `webSnapshotMonitor` / `expiredAutoSubmit`（到点自动交卷）、`limitTime`（时长 60）、
`answerMode`（0=答题页 1=预览页）、`proceduralType`（过程型题目）。

> **研究价值**：这些开关就是「考试防作弊」这条产品线的完整清单 ——
> 平台侧检测逻辑在考试入口页就一次性暴露了，不需要抓包也能枚举。

## 7.3 智慧树：会话失效诊断（2026-12-24）

复验前先探活，结果是**网络通、会话死**：

~~~text
HTTP 200  passport.zhihuishu.com/                          登录页正常
HTTP 401  taurusexam-api.zhihuishu.com/.../getStudentFinalExam   API 域拒绝
HTTP 401  studentexam-api.zhihuishu.com/.../answer/hasAnswer      作答域拒绝
HTTP 403  onlineexamh5new.zhihuishu.com/                 前端域拒绝（openresty）
HTTP 200  www.zhihuishu.com/                              官网正常
~~~

结论：**不是平台挂了，是本地会话过期**。智慧树登录是扫码 + 图形验证码（见 adapters/zhihuishu/NOTES.md 第 5 条），
属人机验证，必须交还用户完成。复验前需要重新登录一次。

## 7.6 学习通：考试闭环收官（2026-12-24 实测交卷）

滑块由用户手工通过后，整条五段式链路全部跑通，**交卷成功，并回读到本次成绩**（示例数值略）。

~~~text
① 抽题   GET  /exam-ans/exam/test/reVersionTestStartNew?...&p=1&tag=1&enc=?&cpi=&openc=&newMooc=true
           → 没有独立抽题 XHR：题面是服务端渲染进 HTML 的，一页一题
           → div.questionLi[data=qid] → h3.mark_name p → div.stem_answer > div
           → 选项键在 span.num_option[data=A|B|C|D|true|false]
           → 翻下一题 = 整页跳转 &getTheNextQuestion=1&start=<n>&remainTimeParam=..&enc=..

② 作答写入  POST /exam-ans/exam/test/reVersionSubmitTestNew?...&tempSave=true&view=json&version=1
           → 页面自己的 submitForm(true,...)：**每次翻题自动发一次**
           → body = 当前题 form.serialize() + 签名 _csign/_signcode/_signc/_signe/_signk/_cxcid/_cxtime/_signt

③ 落库提交  POST /exam-ans/exam/test/reVersionSubmitTestNew?...&tempSave=false&view=json&version=1
           → 响应 {status: success|submitted|forceSubmitted|stopExam, msg}
           → 页面函数 submitForm(false,false)，成功后跳 /exam/test/look

④ 回读校验  GET  /exam-ans/exam/test/look?courseId=&classId=&examId=&examAnswerId=&cpi=
           → 交卷成功 / 本次成绩 / 提交方式：学生交卷 / 考试用时
           → 单题回读位：重载答题页读隐藏域 #answer{qid}
~~~

### 这一轮踩的四个坑（都是真 bug，值得写进教程）

1. **`addChoice` 是开关式的**。源码就三行：已选则 `removeClass`，否则先把同 qid 的全 `removeClass` 再 `addClass`，
   最后把勾上的字母拼进 `$('#answer'+qid).val()`。
   —— 想「从 A 改成 B」，**必须先点掉 A**，否则结果是 AB 同时选中。
2. **DOM 里没有 radio**。超星用 `div.answerBg.singleoption` + `span.num_option` 伪装选项，
   `input[type=radio]` 一条都搜不到。真状态在 `span.check_answer` 类 + `#answer{qid}` 隐藏域。
   —— 按 radio 写选择器，写十遍都选不中。
3. **翻题是整页跳转**。URL 从 `...&p=1` 变成 `...&getTheNextQuestion=1&start=N`。
   —— `page.evaluate` 会在导航瞬间抛 `Execution context was destroyed`；脚本必须等导航完成再读 DOM。
4. **同一时刻只有当前题的 form**。`#submitTest` 是**每题一个**，题面服务端渲染。
   —— 想拿全卷必须逐题翻；想确认落库也必须逐题回读一遍。

### 为什么「回读」是这套平台唯一能信的东西

交卷后 `/exam/lookPaper` 返回 `[3004] 本试卷考后不允许查看` —— **平台不给你第二次看卷的机会**。
所以答案表必须在交卷前自己留档；同理，单题答案是否真的落库，只有重载页面读 `#answer{qid}` 算数，
翻页 POST 返回 200 不算数。


## 7.4 学习通：重考时序与「取最后一次成绩」（2026-12-24 追加）

把考试前端的调用链按**真实执行顺序**排开 —— 顺序本身就是知识：

~~~text
点「开始重考」
  → #confirmRetestWin 确认弹窗（教师提示：取最后一次成绩为最终成绩）
  → preEnterExam() → enterExam() → startTest(reset)
  → jumpExam(reset)
      ├─ captchaCheck==1 → showCXCaptcha(cb)      ← 人机验证在这里
      │      captcha.chaoxing.com/light.js + load-i.min.js
      │      取图 GET /captcha/v1/get/verification/image（实测 200）
      │      拼图滑块通过 → onVerify → 写隐藏域 #captchavalidate
      ├─ examCheck==1 || captchaCheck==1 → preCheckAction(cb)
      └─ 回调 cb：
            reset=='true' → reTestAction() → GET /exam/test/reVersionReTest  ← **记录在这里才被重置**
                          → location.href = #startBtn[data]（reVersionTestStartNew）
~~~

两个结论都是**回读证出来的**，不是猜的：

| 结论 | 证据 |
|---|---|
| **滑块在重置之前**：验证码没过 = 成绩与重考次数原封不动 | 滑块没过时回读 `/exam/test/look` 仍是「允许重考 1 次，已重考 0 次」、本次成绩不变 |
| **重考会覆盖上一次成绩** | 确认弹窗原文：「本次考试教师已设置取最后一次考试成绩为最终成绩」 |

所以流程上：**先回读存档 → 再拖滑块 → 再答**。
人机验证仍然不绕过 —— 脚本只负责把页面开到那一步，然后交还用户。

## 7.5 智慧树：闭环复验结论（2026-12-24）

复盘此前那次实战，**闭环其实早就走通了**，只是报告是脏的：

~~~text
saveStudentAnswer  逐题保存   全部 HTTP 200
submit             交卷             HTTP 200 → {msg:提交成功, rt.statu:1}
页面态             「试卷正在批阅中，请耐心等待」
回读               刷新页面读服务端恢复的选中态
~~~

两个必须记下来的坑：

1. **回读比对器要先统一类型**。DOM 里 option id 是字符串、答案表里是数字，
   直接比会全量误报 —— 上一版 `after_reload` 报 `ok: 0`，实际是绝大多数都对上了。
2. **多选题不能按单选填**。单选只有 1 个 `.label`、多选有多个；
   填题脚本按「第一个 label」处理会把多选全勾上 —— 第 1 题就是这么错的。

还有一条容易忽略的：**saveStudentAnswer 返回 200 ≠ 答案写对了**。
落库 200 只说明请求被接受，对不对必须刷新页面读服务端恢复的选中态。

> 这就是「回读握否决权」的具体含义：**写入端的成功状态没有意义，只有回读出来的选中态算数。**

