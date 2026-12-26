# s0~s9 操作阶段契约

> 这份文档解释的是**操作秩序**：哪一步必须先做、哪一步缺信号就不许往下走、哪一步可以跳过。
>
> 它和另一份文档讲的是**两件事**：
>
> | 文档 | 讲什么 |
> |---|---|
> | `docs/PLATFORM-LANDSCAPE.md` §1 | **骨架**：五段式链路——所有平台都在做同一件事 |
> | `docs/PHASES.md`（本文） | **秩序**：把这件事拆成十段，每段有前置、产出、裁决信号 |
>
> 秩序不是写在文档里就算数的：它落在 `lib/phases.mjs`（**数据**），
> 由 `test/phases.test.mjs` 守着，`classcope phases` 可直接查看与评估。

---

## 1 阶段表

| 阶段 | 名称 | 前置 | 产出 | 裁决信号 | 可跳过 |
|---|---|---|---|---|---|
| s0 | 环境自检 | — | `doctor.report` | FAIL = 0（WARN 需在记录里留痕） | 否 |
| s1 | 会话建立 | s0 | `storage_state` / `sessionPath` | 会话可用（探活拿到业务响应，不是 401/403） | 否 |
| s2 | 平台侦测 | s1 | `detect.ranked` | 最高分候选 > 0，且命中理由非空 | 否 |
| s3 | 配方检查 | s2 | `probe.checks` | 至少一个候选 ok 或 needsAuth | 否 |
| s4 | 题面抽取 | s3 | `bank.questions` | 题目数 > 0 且题干非空 | 否 |
| s5 | 作答写入 | s4 | `page.state` | 页面态与答案表逐题一致 | 否 |
| s6 | 落库提交 | s5 | `server.stored` | 落库响应成功（**200 ≠ 已判分**） | 否 |
| s7 | 回读校验 | s6 | `verify.mismatches` | mismatches 为空；拿不到就降级 needsReview | 否 |
| s8 | 进度闭环（视频支线） | s4 | `progress.state` | 回读值与目标一致 | **是** |
| s9 | 交付归档 | s7 | `archive.bundle` / `bank.ingested` | 归档完整 + 入库过三道闸门 | 否 |

> s8 是**支线**：视频进度与答题链路完全解耦，只要 s4 完成就能并行做；不做则跳过。

---

## 2 三条硬规则（由代码强制，不是口号）

### 规则一：顺序不可跳

某阶段的前置没完成，它就是 `blocked`，且不会给出「下一步」。
评测逻辑在 `evaluatePhases()` 里：

~~~javascript
const unmet = p.requires.filter((r) => !done.has(r));
if (unmet.length) { status = BLOCKED; reason = "前置未完成：" + unmet.join(", "); }
~~~

### 规则二：失败即阻断

某阶段的裁决信号是**失败**（状态为 `false`）时，后续全部阻断。
「点了一下没反应」「接口返回 200」都不是成功——**没有裁决信号就没有前进**。

### 规则三：回读握否决权

s7（回读校验）是全链唯一的裁决点：

~~~text
s7 = true          → s9 可以归档为成功
s7 = false         → s9 阻断：不得归档为成功
s7 = needsReview   → s9 阻断：归档必须标注「未验证」
~~~

这条规则对应实战里最贵的一课：范例平台曾连续多次交卷全部 `score=0`，
如果当时把「提交接口返回 200」当成「判分成功」，就会一路错到底。

---

## 3 与三场实战留痕的对应

> 这一节是**回填**的：三场实战发生在「配方驱动」重构之前，
> 当时是按平台逐个写的脚本，并没有显式的阶段契约。
|
| s0~s9 | iTEST 留痕 | 智慧树留痕 | 范例平台留痕 |
|---|---|---|---|
| s0 | `itest_common.launch` / doctor | `probe_zh.py` | doctor 四层自检 |
| s1 | `phaseA_login.py`（协议勾选 + 「登 录」） | `zh_captcha.py` + 扫码登录 | 取 `pro__Access-Token` |
| s2 | **无对应**（当时只做一个平台） | **无对应** | **无对应** |
| s3 | **无对应** | **无对应** | **无对应** |
| s4 | `phaseC_extract.py`（DOM + 接口响应双通道） | `zh_paper.json`（试卷接口） | `queryListByType` 一次拉全 |
| s5 | 逐题真实点击 + `phaseD_popup.py` | `zh_click.js` 点 radio | 逐题真实点击 radio |
| s6 | `F_done.py`（点平台自己的交卷按钮） | `saveStudentAnswer`（**页面自己发**） | `submitAnswer` 逐题落库 |
| s7 | 外部定时查分任务 | 刷新页面读服务端恢复的选中态 | `getById` 回读 `watchDuration` |
| s8 | — | — | `finishRate` → `finish` → 回读复核 |
| s9 | `answer_table.md` + 截图留痕 | `zh_answer_report.json` | `chapter_answer_table.md` + 判分回读结果 |

**s2 / s3 在三场实战里是空的，这不是遗漏，是当时不需要**：
三个平台已知，侦测与检查没有意义。
它们的价值只在「**所有学校都能用**」时才出现——面对一个陌生平台时，
程序得先认出自己身处何方，才知道该调哪个端点。

---

## 4 为什么不是「前台挂件」

很多同类工具做成**浏览器插件 / 油猴脚本 / 页面浮层**：
把逻辑塞进别人平台的页面里，用户点一下按钮，脚本就发请求。

这套秩序刻意不走那条路：

| 维度 | 前台挂件 | 本项目 |
|---|---|---|
| 执行位置 | 在目标页面里 | 本机 CLI / 脚本，平台只是被调用的对象 |
| 状态归属 | 挂在页面上，关掉标签页就没了 | 阶段状态是**可校验的数据**，落盘可复查 |
| 顺序保证 | 靠用户点的顺序 | 由 `evaluatePhases()` 强制前置 |
| 裁决信号 | 「请求发出去了」 | 「回读出来对得上」 |
| 换平台 | 换插件 | 换一份**配方 JSON** |
| 出错时 | 面板上飘个红字 | 阶段被阻断，并写明**缺哪个前置** |

**关键的分野在前台挂件最难做到的那一条**：
挂件形态里，「状态」天然寄生在页面上；一旦要跨阶段、跨会话、跨平台复用，
就必须把状态抽出来变成数据。s0~s9 就是这份数据。

> 项目里唯一的前台形态是范例平台的速刷面板（`miniapps/example-quiz` 占位），
> 但它被明确定位为**辅助功能**：真正跑通闭环的是后台的阶段链与回读。

---

## 5 v2：三处来自真实痛点的改进

### 5.1 已知平台直连模式（`--mode known --platform <平台>`）

三场实战里 s2 侦测 / s3 检查本来就是**空的**——平台已知，侦测没有意义。
v1 只能让它们显示「阻断」，看起来像缺东西；v2 让它们**显式跳过**：

~~~text
$ node bin/classcope.mjs phases --mode known --platform example
  s2  平台侦测   已跳过   已知平台「example」直连：跳过侦测与检查（记录里会标明未做侦测）
  s3  配方检查   已跳过   已知平台「example」直连：跳过侦测与检查（记录里会标明未做侦测）
~~~

区别很重要：**「没做」和「漏做」不能混为一谈。**前者是知情选择并留痕，后者是流程缺口。

### 5.2 重做策略（`retryFrom`）

范例平台曾连续多次交卷全部 `score=0`。那几次**不该重抽题重作答**——
只需要重做 s6 落库、然后重做 s7 回读。v2 给每段声明「失败后从哪一段重做」：

| 阶段失败 | 从哪重做 | 理由 |
|---|---|---|
| s5 作答写入 | s5 | 页面态本身就不对 |
| s6 落库提交 | s6 | 重发一次提交 |
| **s7 回读校验** | **s6** | 回读不过，往往是落库没生效——重发再读 |
| s9 交付归档 | s7 | 归档前必须先有裁决信号 |

### 5.3 可执行的下一步（`nextAction`）

阻断时不再只说「前置未完成」，而是直接给出该敲的命令或该做的动作：

~~~text
下一步：刷新页面读服务端恢复的选中态，与答案表逐题比对（从 s6 重做）
重做：从 s6 重做即可，不必整链重跑
~~~

---

## 6 阶段契约接进 doctor

`classcope doctor --state <file>` 会多出 **L4 阶段层**，逐段列出 s0~s9：

~~~text
L4  阶段 s0 环境自检   PASS  已完成 · FAIL = 0 才允许进入 s1
L4  阶段 s7 回读校验   FAIL  被阻断 · 本阶段裁决失败：…｜从 s6 重做即可，不必整链重跑
L4  阶段 s9 交付归档   FAIL  被阻断 · 回读失败：不得归档为成功｜从 s7 重做回读
~~~

结论行之后还会给出**下一步**与**重做起点**：

~~~text
阶段：被阻断于 s7, s9：先解决前置或裁决失败，不要跳段执行
下一步：刷新页面读服务端恢复的选中态，与答案表逐题比对（从 s6 重做）
重做：从 s6 重做即可，不必整链重跑
~~~

没有状态快照时 doctor 仍会提示 `classcope phases --state classcope.state.json`；
样例见 **config/classcope.state.example.json**。

---

## 7 怎么用

~~~bash
# 看契约
node bin/classcope.mjs phases

# 拿一份状态快照评估当前走到哪一步
node bin/classcope.mjs phases --state ./state.json
~~~

状态快照长这样（值语义见 `lib/phases.mjs` 的注释）：

~~~json
{
  "doctor": true, "session": true, "detected": true, "recipe": true,
  "bank": true, "answered": true, "submitted": true,
  "verified": true, "progress": true, "archived": true
}
~~~

~~~text
值            含义
true         已完成且裁决通过
false        已尝试但失败（会阻断后续）
"needsReview"  拿不到裁决信号，只能给建议（不阻断，但必须标注）
不写           尚未开始
~~~
