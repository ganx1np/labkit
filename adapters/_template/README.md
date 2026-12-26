# 适配器模板：<平台名>

复制这个目录改成你的平台：

~~~bash
cp -r adapters/_template adapters/<your-platform>
~~~

## 你只需要实现三个函数

| 函数 | 职责 | 关键要求 |
|---|---|---|
| `login(ctx)` | 会话复用入口 | 需要扫码/验证码时用 `ctx.human()` 交还用户，不要尝试绕过 |
| `fetchBank(ctx)` | 抓题面/选项/候选答案 | 接口优先、DOM 次之；每题带 confidence 与 evidence |
| `verify(ctx)` | 回读平台状态 | **必须回读**，不能只信写入返回值；这是唯一裁决者 |

## 再填一份 capabilities.json

- `caps`：逐项声明支持与否（没实现的写 false）；
- `level`：由 `lib/caps.mjs` 的 `levelOf()` 推导，不要手写；
- `notes`：**这里最值钱**——把「哪里会骗你」记下来。

## 写一份 NOTES.md

参考 `adapters/example/NOTES.md` 的结构：鉴权 / 题库 / 判分反馈 / 进度 / 考试 / 越权发现。
`adapters/example` 是仓库里的中性范例（由一次真实校级平台适配脱敏整理，不含学校标识），
换一所学校时可以对照它的 `adapter.mjs` 与 `NOTES.md`，从本模板复制出自己的适配器。
每一代适配器都应该是「给下一个人省一小时」的东西。

## 换一所学校怎么做（范例路径）

1. **先抓包出配方**：按 `docs/RECIPE-CAPTURE.md` 导出 HAR → `classcope capture` 生成草稿；
   暂时识别不了平台时，`lib/recipes/generic.json` 会兜底回落 DOM 抽取并提示继续生成配方草稿。
2. **套不上配方再写适配器**：`cp -r adapters/_template adapters/<your-platform>`，
   实现 `login` / `fetchBank` / `verify` 三个必需函数；需要完整参考时看 `adapters/example/adapter.mjs`。
3. **声明与笔记**：在 `capabilities.json` 写清能力（没实现就写 false），
   在 `NOTES.md` 写下「哪里会骗你」。
4. **自检**：`classcope adapter`（契约）→ `classcope probe`（矩阵）→ `classcope detect/check`（配方）。