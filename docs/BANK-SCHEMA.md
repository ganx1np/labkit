# 通用题库导入格式（BANK SCHEMA v1.1）

> 一份 JSON，任何学校平台导出后转成这个格式，就能被 classcope 的检索引擎直接用。
> 目标：**换学校不用改代码，只换数据**。

---

## 1 文件结构

~~~json
{
  "version": "1.1",
  "platform": "某某学习平台",
  "generatedAt": "2026-12-22T00:00:00Z",
  "questions": [
    {
      "id": "平台内唯一ID（没有就留空）",
      "kind": "single",
      "stem": "题干（必填）",
      "options": ["选项A", "选项B", "选项C", "选项D"],
      "answer": "A",
      "source": "出处：第3章 实验室安全",
      "evidence": "依据原文或知识点",
      "confidence": "high"
    }
  ]
}
~~~

顶层也可以直接是一个数组（`[ {...}, {...} ]`），两种都能读。

## 2 字段说明

| 字段 | 必填 | 说明 |
|---|---|---|
| `stem` | ✅ | 题干。检索只认它，指纹由它算 |
| `kind` | | 题型：`single` / `multi` / `judge` / `blank`。认不出来按 `single` 处理 |
| `options` | 选择题必填 | 选项文本，顺序即 A B C D。填空题给 `[]` |
| `answer` | 建议填 | 答案：选择题给字母（`"A"` / `"AB"`），判断题给 `正确`/`错误`，填空题给答案文本 |
| `id` | | 平台内 ID；不填则用题干指纹 |
| `source` | | 出处，检索命中时会显示在「依据」里 |
| `evidence` | | 依据原文/知识点。**强烈建议填**——这是社区众包数据能用的前提 |
| `confidence` | | `high` / `mid` / `low`，你自己的把握 |

### 2.1 v1.1 附加字段（可选，但强烈建议填）

v1.0 解决「能不能被检索到」；v1.1 解决「能不能被**组织与筛选**」。
下面这些字段全部可选，缺失不影响检索；填了就能按章节 / 知识点 / 难度归档。

| 字段 | 说明 | 导入时自动认的平台别名 |
|---|---|---|
| `score` | 分值 | `scoreValue` / `totalScore` / `points` |
| `chapter` | 所属章节 | `chapterName` / `courseName` / `section` / `unit` |
| `knowledge` | 知识点 | `knowledgePoint` / `point` / `knowledgeName` |
| `difficulty` | 难度 | `degree_dictText` / `degree` / `level` |
| `image` | 配图地址 | `picUrl` / `imgUrl` / `pic` |
| `analysis` | 解析 / 答案讲解 | `explanation` / `answerAnalysis` / `parse` |
| `tags` | 标签（数组或逗号串） | `labels` / `tag` |
| `updatedAt` | 更新时间 | `updateTime` / `modifiedAt` |

> **别名机制**：导入时按上表逐个尝试，第一个取到非空值的胜出。
> 所以从平台导出的原始 JSON 往往**不用改字段名**就能直接用。
>
> 注意 `difficulty` 的别名里有 `degree_dictText` —— 部分校级平台把难度放在
> 「字典翻译字段」里，和题型（`kind_dictText`）是同一个套路。

### 2.2 一个填满的完整例子

~~~json
{
  "id": "q-3-17",
  "kind": "single",
  "stem": "电气设备着火时，首先应该？",
  "options": ["切断电源", "用水扑救", "用手直接拉扯电线", "继续工作"],
  "answer": "A",
  "source": "第3章 实验室安全 · 第17题",
  "evidence": "教材 3.2 节：电气火灾应先断电再灭火",
  "confidence": "high",
  "score": 2,
  "chapter": "第3章 实验室安全",
  "knowledge": "电气火灾处置",
  "difficulty": "简单",
  "image": "",
  "analysis": "带电灭火会触电；水导电；不得徒手拉扯。",
  "tags": ["实验室安全", "消防"],
  "updatedAt": "2026-12-22T00:00:00Z"
}
~~~

## 3 四种题型怎么写

### 3.1 单选（single）

~~~json
{ "kind": "single", "stem": "电气设备着火时，首先应该？",
  "options": ["切断电源", "用水扑救", "用手直接拉扯电线", "继续工作"],
  "answer": "A" }
~~~

### 3.2 多选（multi）

~~~json
{ "kind": "multi", "stem": "下列哪些属于实验室个人防护装备？",
  "options": ["护目镜", "防护手套", "实验服", "拖鞋"],
  "answer": "ABC" }
~~~

> `answer` 支持 `"A、B"`、`"A,C"`、`["A","B"]` 等写法，导入时统一拆成字母数组。
> 单选题如果误填成多个字母，**只取第一个**（宁可少也不要错）。

### 3.3 判断（judge）

~~~json
{ "kind": "judge", "stem": "进入实验室必须佩戴护目镜。",
  "options": ["正确", "错误"],
  "answer": "正确" }
~~~

判断题的答案可以写 `正确/错误`、`对/错`、`是/否`、`true/false`、`√/×`。
导入时会**按选项文本匹配**落到字母上：

- 选项是 `["正确","错误"]` → 正确 = A，错误 = B；
- 选项是 `["对","错"]` → 对 = A，错 = B；
- 完全没有选项 → 按约定：正确 = A，错误 = B。

> 这样处理是因为各平台判断题的选项顺序不一样，**不能写死**。

### 3.4 填空（blank）

~~~json
{ "kind": "blank", "stem": "灭火器压力表指针指向绿色区域表示压力____。",
  "options": [],
  "answer": "正常" }
~~~

填空题答案就是一段文本，检索命中时原样返回（引擎不会把它硬凑成字母）。

## 4 兼容旧格式

为了不逼人重导数据，以下写法仍然能读：

~~~json
{ "id": "q1", "stem": "题干", "correctAnswer": "A",
  "optiona": "甲", "optionb": "乙", "optionc": "丙", "optiond": "丁" }
~~~

- 答案字段：`correctAnswer` 或 `answer` 都认；
- 选项字段：`options` 数组，或 `optiona`..`optiond`（大小写都认）；
- 题型字段：`kind` / `questionType` / `type` 都认。

## 5 怎么用

~~~bash
# 直接检索（不需要任何 AI）
node bin/classcope.mjs bank --bank ./我的题库.json --stem "电气设备着火时，首先应该？"

# 多份题库一起检索（指纹自动去重）
node bin/classcope.mjs bank --bank ./期中.json --bank ./期末.json --stem "题干"

# 或者写进 classcope.config.json 的 bank 数组
~~~

## 6 入库三道闸门（写进来的数据也要过）

1. **双路一致性**：同一题由两个独立来源给出且不冲突；
2. **判分反馈**：平台回读确认过（判分接口 / 刷新后恢复态 / 提交后分数）；
3. **留痕**：`confidence` + `evidence` 可被第三方复核。

> 这三条不是形式主义：一批答案之所以敢直接用，
> 就是因为被服务端判分反馈校准过（章节题全对、双路冲突 0）。