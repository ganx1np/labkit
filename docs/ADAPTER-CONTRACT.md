# 适配器契约（ADAPTER CONTRACT v1）

> **一份适配器 = 一个目录 + 三个函数 + 一份能力声明。**
> 目标：让「适配所有学校」这件事的成本被压到「填三个函数」。

---

## 1 目录长什么样

~~~text
adapters/<平台名>/
  capabilities.json   能力声明：支持到哪一级（L0~L3）、支持哪些动作
  adapter.mjs         实现：login / fetchBank / verify（+ 可选动作）
  NOTES.md            踩坑笔记：这个平台哪里会骗你（最有价值的一类文件）
~~~

## 2 三个必需函数

~~~javascript
// login(ctx)：会话复用入口。
// 需要扫码 / 验证码 / 人工确认时，调 ctx.human(...) 把控制权交回用户。
export async function login(ctx) {
  return { ok: true, sessionPath: "state/<平台>.json" };
}

// fetchBank(ctx)：抽题。返回的题目必须是 BANK SCHEMA 的结构。
export async function fetchBank(ctx) {
  return { questions: [ /* {stem, kind, options, answer, source, evidence} */ ] };
}

// verify(ctx)：回读平台状态并给出不一致清单。
// 这是唯一的裁决者：写成功不等于状态成立。
export async function verify(ctx) {
  return { ok: true, mismatches: [] };
}
~~~

## 3 可选函数（决定能力等级）

| 函数 | 作用 | 对应能力 |
|---|---|---|
| `submitAnswer(ctx, {questionId, answer})` | 逐题提交练习 | `write-back` → L1 |
| `readProgress(ctx)` | 回读学习进度 | `progress-read` |
| `pushProgress(ctx, {id, seconds})` | 推进学习进度 | `progress-write` |
| `readExam(ctx)` | 考试作答 / 成绩回读 | `exam-read` → L3 |

> 能力等级由 `capabilities.json` 的 `caps` 推导，**没实现就声明 false**，
> 框架不做假成功。等级换算见 `lib/caps.mjs`。

## 4 ctx 里有什么

| 字段 | 说明 |
|---|---|
| `ctx.log(msg)` | 往终端写一行进度（会被 record 模式录进素材） |
| `ctx.human(reason)` | 需要人工介入（扫码、验证码、授权）时交还控制权 |
| `ctx.sessionPath` | 会话文件落盘位置（已自动 gitignore） |
| `ctx.state` | 已加载的 storage_state 对象 |
| `ctx.engine` | 答案引擎（`answer({stem, options, kind})`），适配器**不需要**关心有没有 AI |
| `ctx.config` | 该平台的配置节 |
| `ctx.record` | 录制钩子：trace / 截图 / 请求响应归档 |

## 5 三条铁律（写进适配器之前先看一眼）

1. **模型只提建议**——适配器不要把模型输出直接当答案真源；
2. **回读握否决权**——提交后必须 `verify`，用回读结果判定成败；
3. **没有回读就降级**——拿不到裁决信号时，只输出建议与置信度，不下结论。

## 6 三个动作原语（框架提供，适配器不用自己造）

~~~text
collectQuestions(adapter, ctx)   抽题   → 统一成 BANK SCHEMA 的题目数组
  submitAnswers(adapter, ctx, list)  落库   → 逐题提交并汇总服务端反馈
  verifyState(adapter, ctx)          回读   → 统一的不一致清单
~~~

原语负责**格式归一与错误兜底**，适配器只负责「这个平台怎么做事」。

## 7 自检

~~~bash
node bin/classcope.mjs adapter          # 校验所有适配器是否符合契约
node test/adapter.test.mjs           # 契约测试
~~~

## 8 加一个新平台要写什么

1. 抄 `adapters/_template/`；
2. 填 `login` / `fetchBank` / `verify` 三个函数；
3. 在 `capabilities.json` 里声明 `caps`；
4. 跑 `classcope adapter` 看契约是否通过；
5. 把「哪里会骗你」写进 `NOTES.md`（这是社区最需要的部分）。

## 9 换一所学校怎么做（范例路径）

不知道从哪下手时，按仓库里的中性范例走一遍：

1. 先看 `adapters/example/`：它由一次真实校级平台适配脱敏整理，不含学校标识与个人信息，`NOTES.md` 是踩坑记录的写法样板；
2. 新学校先抓包，能套配方就只改数据：参考 `lib/recipes/example.json` 的四类字段（证据 / 端点 / 字段映射 / 节奏），用 `classcope capture` 生成草稿并人工确认；
3. 配方描述不了再写适配器：`cp -r adapters/_template adapters/<your-platform>`，实现 `login` / `fetchBank` / `verify`；
4. 什么都不匹配时用 `lib/recipes/generic.json` 兜底（DOM 抽取 + 草稿），不要猜端点；
5. 自检：`classcope adapter` → `classcope detect` → `classcope check <id>` → `classcope probe`，把踩坑写进你的 `NOTES.md`。