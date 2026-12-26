
# 五段式考试闭环（EXAM PIPELINE）

> 这份文档讲的是 classcope 最有野心的一条命令：
> **把「考试」这件事，从一堆脚本，变成一条可执行、可校验、有否决权的流水线。**
>
> 命令：§classcope exam <platform>§

---

## 0 为什么是「五段」

国内高校学习平台的考试链路，接口千差万别，但**骨架高度一致**：

~~~text
会话 → 抽题 → 作答写入 → 落库提交 → 回读校验
~~~

五个动作里，真正决定成败的只有一个：

> **回读校验。** 写入成功 ≠ 状态成立。

所以 classcope 的考试命令不是「把答案填进去」，而是**把这条链路的每一步的裁决信号都拿到手**，
并按 **s0~s9 阶段契约**（见 [PHASES.md](PHASES.md)）顺序执行，不许跳段。

---

## 1 三条铁律与一条门禁

这四条不是文档口号，**是代码路径**（[lib/exam.mjs](../lib/exam.mjs)）：

| 编号 | 铁律 | 代码位置 | 违反时会发生什么 |
|---|---|---|---|
| **R1** | 只用**实测过**的端点 | §checkSlots()§ | 端点 §verified≠true§ 或 path 还是 §TODO§ → 整条链在 s3 停住，一个请求都不发 |
| **R2** | 写完**立刻**回读 | §s5§ | 页面态与答案表不一致 → 立刻判失败，不再往下走 |
| **R3** | **回读握否决权** | §s7 / s9§ | 回读不一致 → 整体判失败，**归档被阻断**（§phaseEval§ 里 s9 = blocked） |
| **R4** | 人机验证**交还用户** | §humanGate§ | 配方声明了 §humanGate§ 而用户没放行 → 停在门口，退出码 3 |

外加一条工程纪律：

> **没有答案就不交卷。**
> 答案表与抽到的题目没对齐时，管线停在 s5 之前，**绝不提交一张残卷**。

---

## 2 怎么跑

### 2.1 离线演练（不需要平台、不需要浏览器）

~~~bash
node bin/classcope.mjs exam chaoxing --driver fixture --fixture data/exam-fixture.json
~~~

输出：

~~~text
  阶段    名称          结果    裁决信号
  s1      会话建立      通过    会话可用（status 200）
  s3      配方检查      通过    槽位均已实测：fetchBank, readAnswer, saveAnswer, submitAnswer
  s4      题面抽取      通过    抽到 3 题
  s5      作答写入      通过    3 题逐题写入并回读一致
  s6      落库提交      通过    提交响应 status 200 {"status":"submitted"}
  s7      回读校验      通过    服务端恢复态与答案表逐题一致
  s9      交付归档      通过    归档完整，入库数据过了双路一致性 / 判分反馈 / 留痕三道闸门
~~~

**为什么要有演练驱动**：两个理由，都是真的 ——
① 「clone 下来就能跑」必须可验证，否则大家看到的只是文档；
② 「回读不一致就判失败」必须能写成**可回归的断言**，否则它只是口号。

演练数据里可以故意写坏，用来演示否决权：

~~~json
{
  "answers": { "demo-1": "B" },
  "readBack": { "demo-1": "A" }
}
~~~

~~~bash
node bin/classcope.mjs exam chaoxing --driver fixture --fixture 坏数据.json
# → s7 未通过 · s9 已阻断 · 退出码 1
~~~

### 2.2 真实平台（CDP 驱动）

~~~bash
# 1) 用带调试端口的浏览器打开考试页面，并手工通过人机验证
# 2) 填端点模板里的变量（来自考试列表页 / 章节页的 hidden input，别猜）
node bin/classcope.mjs exam chaoxing \
  --port 9333 \
  --var courseId=100000001 --var classId=200000002 \
  --var examId=300000003 --var examAnswerId=400000004 \
  --var cpi=xxx --var openc=xxx \
  --plan answers.json \
  --human-ok
~~~

- 端点模板里还差变量时，命令会**在动手之前**把缺哪几个 §--var§ 列出来；
- §--dry-run§：只抽题，不作答不提交；
- §--human-ok§：表示「我已经在浏览器里手工通过了人机验证」——**工具不绕过人机验证**。

### 2.3 答案表的三种写法

~~~json
[{"id": "100000001", "answer": "A"}]
{"answers": {"100000001": "A", "100000002": "B"}}
~~~

纯文本也行（可以直接把 markdown 表格粘过来）：

~~~text
100000001  A
100000002  B
100000003  C
~~~

---

## 3 驱动契约：六个动作

[lib/driver.mjs](../lib/driver.mjs) 是执行器与平台之间**唯一的接缝**。
驱动只做动作，**不做裁决** —— 驱动永远不会说「成了」，那是回读的活。

| 动作 | 职责 | 关键约定 |
|---|---|---|
| §probe§ | 会话探活 | 拿到业务响应才算通过；401/403 = 会话没了 |
| §fetchBank§ | 抽题面 | 返回原始题数组 |
| §writeAnswer§ | 作答写入 | 返回**页面态**，供 R2 立刻回读 |
| §save§ | 暂存 / 翻页 | 平台自己的暂存请求要发出去 |
| §submit§ | 交卷 | 返回平台响应体 |
| §readBack§ | 回读 | 返回 §{题号: 服务端恢复态}§，**唯一的裁决依据** |

三种实现：

| 驱动 | 用在哪 | 依赖 |
|---|---|---|
| §createMemoryDriver§ | 单测与编排演练 | 无 |
| §createFixtureDriver§ | 离线演练（本次新增） | 一份本地 JSON |
| §createCdpDriver§ | 真实平台 | **Node 内置 WebSocket 直连 CDP，零第三方依赖** |
| §createHttpDriver§ | 「接口就是 JSON」的平台（库级，CLI 未开放） | 内置 fetch + cookie |

> **CDP 驱动为什么自己写**：整个项目只用 Node 内置模块，零第三方运行时依赖。
> 用内置 §WebSocket§ 直连 DevTools 协议，比引入 Playwright 更符合这条约束，也更轻。

---

## 4 差异是数据，不是代码

同一条管线，跑学习通和跑别的平台，**代码一行都不用改**。差异全在配方里：

| 差异项 | 配方字段 | 学习通长什么样 |
|---|---|---|
| 端点 | §endpoints.*§ | §reVersionSubmitTestNew?tempSave=true/false§ |
| DOM 选择器 | §dom.*§ | §div.questionLi[data=qid]§ → §h3.mark_name p§ → §div.stem_answer > div§ |
| 选项键 | §dom.optionKey§ | §span.num_option[data=A]§ |
| 题型映射 | §fieldMap§ | §kind_dictText§ 优先（数字题型码是私有约定） |
| 人机验证 | §humanGate§ | 超星滑块（captcha.chaoxing.com） |
| 已知坑 | §cadence.knownTraps§ | 20 条，见配方 |

所以「接一个新平台」= **一次抓包 + 一份配方**，不是写一个驱动。

---

## 5 学习通实战记录（2026-12-24 实测，数值已脱敏）

这是这套管线**唯一一次完整的线上闭环**（数字已脱敏）：

| 环节 | 端点 | 结果 |
|---|---|---|
| 抽题 | 答题页 HTML（服务端渲染，**没有独立抽题 XHR**） | 逐题翻页抽取 |
| 作答写入 | 页面自己的 §addChoice§（点选项） | 逐题写入，页面态即时回读 |
| 暂存 | §reVersionSubmitTestNew?tempSave=true§ | 每次翻题自动发一次 |
| 交卷 | §reVersionSubmitTestNew?tempSave=false§ | §status: submitted§ |
| 回读 | 重载答题页读 §#answer{qid}§ | 全卷逐题一致 |
| 成绩 | §/exam/test/look§ | 回读到本次成绩（示例数值略） |

四个真坑（已写进配方 §knownTraps§，每一个都咬过人）：

1. **§addChoice§ 是开关式的** —— 点已选中的选项会把它取消。改答案必须**先点掉旧的**，
   否则会变成 AB 两个都选。
2. **DOM 里根本没有 §input[type=radio]§** —— 超星用 div/span 伪装选项，
   真状态在 §span.check_answer§ 类 + §#answer{qid}§ 隐藏域。
3. **翻下一题是整页跳转**（§getTheNextQuestion=1&start=N§），不是前端路由 ——
   脚本必须等导航完成，否则 §evaluate§ 会抛 *Execution context was destroyed*。
4. **同一时刻 DOM 里只有当前题** —— 要拿全卷必须逐题翻页；抽完还得**回到第一题**。

> 这四条坑对「通用管线」的意义：§driver.mjs§ 的写入动作是**先点掉不在目标里的已选项、
> 再点目标选项**，写完立刻读 §#answer{qid}§ 回读 —— 就是被这四条坑逼出来的。

---

## 6 智慧树为什么还会被拦住（诚实版）

§classcope exam zhihuishu§ 目前会在 **s3 配方检查**停住，原因是铁律 R1 生效：

| 槽位 | 状态 | 说明 |
|---|---|---|
| §fetchBank§ | ✅ verified | §student/getStudentFinalExam§ 实测 200 |
| §saveAnswer§ | ✅ verified | §answer/saveStudentAnswer§ 实测逐题保存全 200 |
| §submitAnswer§ | ❌ verified=false | §answer/submit§ **只留下路径末段，完整 URL 没进留痕** |
| §readAnswer§ | ❌ verified=false | §answer/hasAnswer§ 同上 |

**为什么不凭末段拼一个 URL 出去用**：因为拼出来的地址可能不是那个接口，
而 R1 的全部意义就是「只用**确定**的端点」。宁可停住，也不制造一次假成功。

另外，所测账号**已经无可开考试**（期末与章节测试均已截止
并全部已提交），所以五段式链路在智慧树侧**至今没有一次完整的线上复验**。

> 等一次真实开考 + 一次带完整 URL 的交卷抓包，这两个槽位才允许变成 true。
> **这是设计意图，不是 bug。**

---

## 7 边界与红线

classcope 是**技术分享项目，不是产品**。这条命令的边界写死在代码里：

| 不做 | 为什么 |
|---|---|
| 不伪造播放进度 / 心跳 | 那是向平台提交不实数据 |
| 不代替用户完成人机验证 | 滑块、易盾 —— **交还用户**（R4） |
| 不调用越权管理端接口 | 权限控制不是 bug |
| 不伪造机构发证记录 / 工单 | 同上 |
| 不提交残卷 | 宁可停在 s5 之前 |

使用边界：仅用于**本人自有账号**的学习辅助与协议研究。
请遵守所在平台的使用条款与所在院校的学术诚信规定。

---

## 8 退出码

| 码 | 含义 |
|---|---|
| 0 | 闭环成功（或 dry-run 抽题成功） |
| 1 | 失败（端点未实测 / 写入不一致 / 回读不一致 / 提交失败） |
| 2 | 用法错误（缺参数、端点模板变量没填全） |
| 3 | 被人机验证拦住 —— 手工通过后加 §--human-ok§ |
| 4 | 需要人工复核（拿不到裁决信号，不下结论） |

---

## 9 代码地图

~~~text
lib/driver.mjs       驱动层：六个动作 + 三种实现（memory / fixture / cdp / http）
lib/exam.mjs         五段式管线：四条铁律 + 报告结构
lib/cli-exam.mjs     classcope exam 命令：模板填充 / 答案表解析 / 报告渲染
test/exam.test.mjs   84 项断言：把「回读握否决权」变成可回归的测试
data/exam-fixture.json 自造演练数据（仓库不含任何平台真实内容）
lib/recipes/*.json   配方：端点 + DOM 块 + 题型映射 + 已知坑 + 人机验证门禁
~~~

阶段契约见 [PHASES.md](PHASES.md)，平台差异见 [PLATFORM-LANDSCAPE.md](PLATFORM-LANDSCAPE.md)，
抓包方法见 [RECIPE-CAPTURE.md](RECIPE-CAPTURE.md)。
