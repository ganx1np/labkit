# classcope

> **classcope = class + telescope（课程望远镜）**
> 把学习平台当作**研究对象**，用抓包、配方与离线侦测看清接口与机制；
> 同时也内置 `exam` 自动作答/交卷命令、L2/L3 写回能力声明与学习进度上报端点配置。

实验室 / 高校学习平台的自动化工具与机制研究工具包。**技术分享项目，非商业产品。**

目标：把「环境自检 -> 平台能力探测 -> 配方检查 -> 本地速刷」这条链路做成
**任何人 clone 下来就能跑**的工程，并让任何人用**最小代价**接一个陌生平台。

**这个项目的主路径不是「给每个平台手写一个适配器」，
而是「研究透各平台的共同点与差异点，然后让程序自己侦测出自己身处哪个平台」。**
端口与速刷面板都是辅助；真正让 classcope 覆盖「所有学校」的是这条链路：

~~~text
抓包 → 配方草稿 → 人工确认 → 进配方库
                        ↓
              侦测 detect → 检查 check → 选择
                        ↓
                新平台接入成本趋近于零
~~~

> 想直接上手：**[docs/RECIPE-CAPTURE.md](docs/RECIPE-CAPTURE.md)**（抓包手册，核心）

> **能力与风险（如实说明）**：本仓库包含面向真实学习平台的自动化能力——
> `exam` 五段式考试闭环可以对真实考试**自动作答并交卷**（学习通侧历史实测已跑通完整闭环，具体成绩不保留）；
> 适配器与配方中还包含 L1 练习写回、L2 学习进度推进（`pushProgress` 实现与学习通视频进度
> 上报端点参数）以及 L3 考试作答/成绩回读。这些能力可能违反平台使用条款、破坏学校考试纪律，
> 带来成绩作废、账号封禁、纪律处分或法律责任。本项目只做能力与风险的事实说明，
> 不鼓励也不背书任何替考、刷课或伪造学习记录的行为；使用者需自行确认授权与合规边界并承担全部后果。

---

## 30 秒上手

~~~bash
git clone https://github.com/ganx1np/classcope.git
cd classcope
node bin/classcope.mjs doctor   # 第一步永远是自检：环境不满足就别往下走
~~~

> **环境要求**：**Node ≥ 18.15**（`package.json` 的 `engines`；CI 在 node 18 / 20 / 22 上跑测试）。
> 要接浏览器或真实平台的命令（`capture --live` / `progress` / `exam --driver cdp`）需要 **Node ≥ 22** ——
> 全局 `WebSocket` 从 Node 22 才有（`lib/cdp.mjs` 用它直连 DevTools 协议，仍然零第三方依赖）。

> **零运行时依赖**：不需要 `npm install` 就能跑。
> 只有需要连真实浏览器的命令（如 `capture --live` / `progress` / `exam --driver cdp`）才依赖外部浏览器；
> `doctor` 会提示安装 Chrome/Edge 或 `playwright`（devDependency）。

## 第一版状态（诚实版）

| 能力 | 状态 | 说明 |
|---|---|---|
| 版本 | ✅ **v1.0.0** | 见 [CHANGELOG.md](CHANGELOG.md)：v0.1.0 骨架 → v0.6.0 学习通考试闭环（自动作答/交卷）跑通 → v0.9.0 推翻自己的结论 → v1.0.0 改名 classcope；后续文档如实化与 cwd 回归测试见「未发布」 |
| `doctor` | ✅ 跑通 | 四层自检：运行时 / 浏览器 / 登录态 / 平台可达 |
| `probe` | ✅ 跑通 | 能力矩阵（当前读适配器声明，非实时探测） |
| `platforms` | ✅ 跑通 | 已知平台与站点 |
| 契约测试 | ✅ 跑通 | `node test/doctor.test.mjs`（13 项断言） |
| `login` | ⬜ **未实现（占位）** | 没有这个命令：待接扫码/验证码交互 |
| `sync` | ⬜ **未实现（占位）** | 没有这个命令：待接题库抽取与三道入库闸门 |
| `drill` | ⬜ **未实现（占位）** | 没有这个命令：可复用独立发布的题库速刷面板 |
| `record` | ⬜ **未实现（占位）** | 没有这个命令：待接 trace / 视频 / 计时 |
| `bank` | ✅ 跑通 | 本地题库统计与检索（零 AI 依赖） |
| `answer` | ✅ 跑通 | lookup / byok / hybrid 三引擎作答 |
| `engine` | ✅ 跑通 | 查看与设置引擎配置（Key 只走环境变量） |
| `serve` | ✅ 跑通 | 本地端口：其他电脑接入 / 本机当模型网关 |
| 引擎契约测试 | ✅ 跑通 | `node test/engine.test.mjs`（76 项断言） |
| `adapter` | ✅ 跑通 | 适配器契约自检（缺哪个函数、哪项能力不一致） |
| 适配器实现 | ✅ 3/3 | iTEST / 智慧树 / 范例平台（example）均有实现，契约自检全通过 |
| 题库格式 | ✅ 跑通 | 单选 / 多选 / 判断 / 填空 四种题型统一导入 |
| 协议支持 | ✅ 跑通 | OpenAI 风格 + Anthropic 风格自动切换 |
| 适配器契约测试 | ✅ 跑通 | `node test/adapter.test.mjs`（27 项断言） |
| 侦测与配方测试 | ✅ 跑通 | `node test/detect.test.mjs`（24 项断言） |
| 阶段契约测试 | ✅ 跑通 | `node test/phases.test.mjs`（44 项断言） |
| 配方库 | ✅ 跑通 | 5 份配方；chaoxing 已按脱敏抓包重建，40+ 端点实测 200 |
| `detect` | ✅ 跑通 | 平台指纹侦测：证据加权打分，**离线不发请求** |
| `check` | ✅ 跑通 | 配方端点检查：401=没登录 / 404=端点不存在 |
| `phases` | ✅ 跑通 | s0~s9 操作阶段契约：顺序门禁 + 回读否决权 + 重做起点 |
| `exam` | ✅ 跑通 | 五段式考试闭环：抽题 → 作答 → 落库 → **交卷** → 回读，**回读握否决权**；支持真实平台（`--driver cdp` + 答案表）自动作答并交卷，属高风险能力 |
| 考试闭环测试 | ✅ 跑通 | `node test/exam.test.mjs`（84 项断言） |
| `capture --live` | ✅ 跑通 | 抓包交互向导：接浏览器 → 五步提示 → 出草稿 + 人工确认清单 |
| 抓包向导测试 | ✅ 跑通 | `node test/capture-wizard.test.mjs`（46 项断言） |
| CLI 入口冒烟测试 | ✅ 跑通 | `node test/cli-smoke.test.mjs`（39 项断言）：从 `bin/classcope.mjs` 实际执行 `exam --driver fixture` 离线演练（退出码 0）、未知命令非零退出、阶段下一步的命令名不能拼错；单测只 import lib/ 时抓不到命令分发层的错 |
| 视频进度上报 | ✅ 端点抓实 | 学习通真播 75 秒实测节奏与裁决信号；上报端点与参数保存在配方 `pushProgress`（`verified=true`），可用于向平台上报学习进度（非只读能力，见下方风险说明） |
| 视频进度回读 | ✅ 跑通 | 回读位定位：cards 接口 `mArg.attachments[].playTime`（明文、毫秒） |
| `progress` 命令 | ✅ 跑通 | 借浏览器会话读回学习进度：配方驱动、该命令本身只回读、变量缺失不发请求（仓库另含 L2 写回配方与 `example` 适配器的 `pushProgress()` 实现） |
| 智慧树进度支线 | ✅ 回读跑通 | 前端包还原四个计时器 / 两个上报端点 / **81% 通过线**；回读**在线实测**（HTTP 200）；**播完不上报**、**倍速上限 1.8** 均已实测；写回的真开关是**课程级 `studyStatus`**（不是时间窗口，见 [docs/VIDEO-DRILL.md](docs/VIDEO-DRILL.md) §12.6） |
| `doctor --state` | ✅ 跑通 | L4 阶段层：现在该做哪一步、缺哪个前置 |
| 题库格式 v1.1 | ✅ 跑通 | 增加分值 / 章节 / 知识点 / 难度 / 图片 / 解析 / 标签 |
| CI | ✅ 已启用并跑绿 | node 18/20/22 矩阵 + **零依赖**；远端 workflow 解析正常，最近几次 run 全绿（**踩过一次坑：一行 YAML 让整个 workflow 静默失效**，见 [docs/CI-ENABLE.md](docs/CI-ENABLE.md)） |

> `login` / `sync` / `drill` / `record` **尚未实现**：程序里没有这四个子命令，
> 敲了会打印「未知命令 X」并以**非零退出码**结束。下文「命令面」一节按同一口径标注。

> 数据来源 / 驱动源 / 依赖 / 持续动力：见 **docs/DATA-AND-DRIVERS.md**

## 命令面

| 命令 | 作用 | 失败时给什么 |
|---|---|---|
| `classcope doctor` | 四层环境自检：运行时 / 浏览器 / 登录态 / 平台可达 | 精确到命令的修复建议 |
| `classcope doctor --state <file>` | 在四层自检后追加 L4 阶段层 | 现在该做哪一步、从哪重做 |
| `classcope platforms` | 已知平台与站点 | - |
| `classcope probe` | 平台能力矩阵（L0~L3） | 哪个平台支持到哪一级一目了然 |
| `classcope bank [--stem "题干"]` | 本地题库统计 / 检索（零 AI 依赖） | 没命中就直说没命中 |
| `classcope answer --stem "题干"` | 引擎作答（lookup / byok / hybrid） | 答案 + 置信度 + 依据 |
| `classcope engine` | 查看 / 设置引擎配置 | 只报「有没有 Key」，不回显 Key |
| `classcope serve [--port] [--token]` | 启动本地端口，供其他电脑接入 | 401（缺令牌时） |
| `classcope adapter` | 适配器契约自检 | 哪个平台还缺什么，一目了然 |
| `classcope detect --url <地址>` | 平台指纹侦测（离线打分，不发请求） | 最像哪个平台 + 命中理由 |
| `classcope check <配方>` | 检查配方端点是否真的存在、返回形状对不对 | 401=没登录 / 404=端点不存在 / 变量没填→先填再探 |
| `classcope detect --capture <抓包文件>` | 直接吃一份 HAR 判定平台 | 主域名 + 路径前缀 + 请求头证据 |
| `classcope capture <抓包文件>` | 抓包 → 配方草稿 | 端点、字段候选、心跳间隔 + 人工确认清单 |
| `classcope capture --live` | 抓包交互向导：一步步带你抓（--port / --new-tab / --url / --seconds） | 接口路径全表 + 端点草稿 + 人工确认清单 |
| `classcope phases [--state <file>]` | 打印 s0~s9 阶段契约 / 评估当前走到哪一步 | 哪个阶段被阻断、缺哪个前置 |
| `classcope phases --mode known --platform <p>` | 已知平台直连：显式跳过 s2/s3 | 标注「未做侦测」，不留缺口 |
| `classcope exam <platform>` | 五段式考试闭环（--driver cdp\|fixture --plan <答案表>） | 回读不一致 → 判失败并阻断归档 |
| `classcope progress <platform>` | 学习进度回读（--var k=v --port 9333，只读） | 缺哪些变量 / 会话是否失效，都说清楚 |
| `classcope reverify` | 待复验清单：哪些槽位还没在线实测 | 缺什么条件 / 怎么复验 / 复验后改哪里 |

### 未实现的占位命令

下面四个命令**程序里没有实现**（早期计划里列过，一直是占位）：现在敲它们会打印
「未知命令 X」并以**非零退出码**结束，不会静默打印帮助。相近的**已实现**能力在别处：

| 命令（未实现） | 计划中的作用 | 现在用什么 |
|---|---|---|
| `classcope login <platform>` | 登录并落盘会话（扫码/验证码交还用户） | `classcope capture --live` 连上你手动登录的浏览器；`classcope progress` / `classcope exam --driver cdp` 复用同一会话 |
| `classcope sync <platform>` | 同步题库到本地（只读增量） | `classcope exam <platform>` 的 s4 阶段抽题面（离线演练：`--driver fixture`） |
| `classcope drill <platform>` | 本地速刷（题面 + 答案 + 置信度 + 依据） | `classcope bank` 检索 + `classcope answer` 作答 |
| `classcope record <platform>` | 录制回放素材（trace / 视频 / 请求响应 / 计时） | `classcope exam` 的五段式报告（各阶段裁决信号 + 归档结论） |

**典型顺序：doctor -> probe -> detect -> check -> phases -> exam（先 `--driver fixture` 离线演练）-> bank -> answer**

## 为什么先 doctor

这套链路上 90% 的失败不是逻辑错，而是环境不满足：
Node 版本不对、没装浏览器、平台站点在校外网打不开、登录态过期、需要扫码。
`doctor` 把这些一次性列出来并给出可直接复制的修复命令，避免在错误环境里反复试。

## 答案从哪来：三种引擎 + 一个本地端口

**这是本项目的核心：让「没有 AI 的电脑」也能用，让「有 AI 的电脑」用自己的 Key。**

| 引擎 | 需要 AI | 行为 |
|---|---|---|
| `lookup` | 否 | 纯本地检索：题面指纹 → 归一化题干 → bigram 相似度（Dice ≥ 0.82），逐级降级 |
| `byok` | 是（**你自己的** Key） | 调 OpenAI 兼容端点；输出必须带置信度与依据 |
| `hybrid` | 按需 | 本地先查（命中即返回，省 token 且稳定），未命中再问模型 |

~~~bash
# 没有 AI 的电脑：纯本地检索
node bin/classcope.mjs bank --stem "电气设备着火时，首先应该？"

# 有自己 Key 的电脑（Key 只走环境变量，不落盘）
$env:CLASSCOPE_API_KEY = "sk-..."
node bin/classcope.mjs answer --stem "..." --mode hybrid

# 让别的电脑接入你的题库（或把本机当模型网关）
node bin/classcope.mjs serve --port 8787
~~~

端口契约：

| 方法 | 路径 | 作用 |
|---|---|---|
| GET | `/` | 接口说明页 |
| GET | `/health` | 引擎状态（**绝不回显 Key**） |
| POST | `/engine` | 注入你自己的 baseUrl / apiKey / model（Key 只存内存） |
| POST | `/answer` | 给一道题，拿答案 + 置信度 + 依据 |
| POST | `/v1/chat/completions` | OpenAI 兼容透传 |

> 实测踩坑已写进文档：Windows PowerShell 5.1 默认用 ANSI(GBK) 发请求体，
> 中文题干会变乱码导致检索全空 —— 服务端已内置 GBK 容错解码。

详见 **docs/ENGINE-AND-PORT.md**。

## 核心：抓包 → 配方 → 自动侦测

所有国内高校学习平台，**接口千差万别，但链路骨架高度一致**：
登录会话 → 抽题 → 作答写入 → 落库提交 → 回读校验（视频进度是另一条支线）。
真正因平台而异的只有四类东西：**证据、端点、字段映射、节奏**。

所以本项目把这四类东西做成**数据（配方）**，而不是代码：

~~~text
证据        host / 路径前缀 / localStorage 键名 / 全局变量 / 请求头特征
端点        fetchBank / submitAnswer / readProgress / readExam
字段映射    题干 / 答案 / 选项 / 题型 各叫什么
节奏        心跳间隔 / 增量 / 退避 / 并发上限 / 已知坑
~~~

程序据此**自己认出自己身处哪个平台**：

~~~text
① 侦测 detect   给每份配方按证据打分（host +5 / 存储键 +4 / 路径前缀 +3 …）
② 检查 check    逐个探测候选配方的端点：401=没登录，404=端点不存在
③ 选择 select   得分最高且探测通过者胜出；全不通过 → 回落 DOM 抽取 + 生成配方草稿
~~~

~~~bash
node bin/classcope.mjs detect --url "https://portal.example.edu/api/jeecg-boot/x" --storage-key pro__Access-Token
node bin/classcope.mjs check example --base-url https://portal.example.edu
~~~

**新平台的正确打开方式不是写代码，是抓包**：

~~~bash
node bin/classcope.mjs capture capture.har --out lib/recipes/<id>.json --name "平台名"
~~~

**Chrome DevTools 导出的 .har 直接就能用**（不用手工转格式）：

~~~bash
node bin/classcope.mjs capture capture.har --out lib/recipes/<id>.json --name "平台名"
node bin/classcope.mjs detect --capture capture.har     # 先看这份抓包像哪个平台
~~~

工具会从抓包里提取端点、字段候选与心跳间隔，**不猜**：认不出来的留空标 TODO，
人工确认后进配方库即可。

> **抓包里可能有你的 Cookie / token / 学号。** 工具本身会把这些从草稿里剔掉
> （Cookie、Authorization、token 类请求头直接丢弃，URL 只取 path 不取 query），
> 但**原始 HAR 绝对不要提交进仓库**——`.gitignore` 已经排除了 `*.har`。

完整流程见 **docs/RECIPE-CAPTURE.md**。

> 通用骨架与差异矩阵见 **docs/PLATFORM-LANDSCAPE.md**；
> 视频进度机制见 **docs/VIDEO-DRILL.md**。

## 换学校不用改代码：通用题库格式 + 适配器契约

**普适性 = 数据格式统一 + 适配器只写三个函数。**

| 题型 | 怎么写 | 说明 |
|---|---|---|
| 单选 `single` | `"answer": "A"` | |
| 多选 `multi` | `"answer": "AB"` | 也认 `"A、B"`、`["A","B"]` |
| 判断 `judge` | `"answer": "正确"` | 按**选项文本**落到字母；没有选项时约定 正确=A 错误=B |
| 填空 `blank` | `"answer": "切断"` | 答案就是文本，不硬凑字母 |

完整格式见 **docs/BANK-SCHEMA.md**；同时兼容旧写法（`correctAnswer` + `optiona..d`）。

适配器只要三个函数：

~~~javascript
export async function login(ctx)     { /* 会话复用；扫码/验证码交给 ctx.human() */ }
export async function fetchBank(ctx) { /* 抽题，返回 BANK SCHEMA 的题目数组 */ }
export async function verify(ctx)    { /* 回读平台状态，唯一裁决者 */ }
~~~

可选实现 `submitAnswer` / `readProgress` / `pushProgress` / `readExam`，
实现哪个就支持到哪一级。**声明了能力却没实现 = 契约不通过**，不做假成功。

~~~bash
node bin/classcope.mjs adapter        # 契约自检：哪个平台还缺什么，一目了然
~~~

细节见 **docs/ADAPTER-CONTRACT.md**。

### 换一所学校怎么做（范例路径）

仓库里的 `adapters/example` 是一个**中性范例**（由一次真实校级平台适配脱敏整理，不含学校标识与个人信息），`adapters/_template` 是新适配器的起点，`lib/recipes/generic.json` 是未命中任何配方时的兜底。换一所学校时按这条路径走：

1. **先抓包出配方**：按 [docs/RECIPE-CAPTURE.md](docs/RECIPE-CAPTURE.md) 导出 HAR → `classcope capture` 生成草稿 → 人工确认后放进 `lib/recipes/`；不确定能不能套用已有配方时，`generic` 会回落到 DOM 抽取并提示继续生成配方草稿。
2. **对照范例填四类数据**：把 `lib/recipes/example.json` 当结构参照（证据 / 端点 / 字段映射 / 节奏），换成你自己的抓包证据。
3. **配方描述不了再写适配器**：`cp -r adapters/_template adapters/<your-platform>`，按 [docs/ADAPTER-CONTRACT.md](docs/ADAPTER-CONTRACT.md) 实现 `login` / `fetchBank` / `verify`；需要完整参考时看 `adapters/example/adapter.mjs` 与 `adapters/example/NOTES.md` 的组织方式。
4. **自检**：`classcope adapter`、`classcope detect`、`classcope check <id>`、`classcope probe` 全过后再提交。

## 能力等级（平台普适性的核心）

| 级别 | 含义 | 典型动作 |
|---|---|---|
| **L0** | 只读速刷 | 抽题面 + 答案，仅本地练习，不写回平台 |
| **L1** | 带落库速刷 | 逐题提交练习，练习状态写入平台学情（写回） |
| **L2** | 进度闭环 | 向平台写回/推进学习进度并回读校验（写回） |
| **L3** | 考试闭环 | 自动作答、保存、交卷并回读校验（写回；高风险） |

每个适配器**声明**自己支持到哪一级；没实现的直接声明为不支持，
UI 按探测结果显示「这个平台目前支持到 L1」，而不是整卡死。

> **如实说明（写回与考试能力）**：仓库内三个适配器（iTEST / 智慧树 / 范例平台 `example`）均声明到 L3。
> `example` 适配器实现了 `submitAnswer()` 与 `pushProgress()`（POST `/jcedutec/courseSource/finishRate`
> 写入学时），`zhihuishu` 适配器实现了 `submitAnswer()`，学习通配方包含 `submitAnswer` 与
> `pushProgress` 槽位（均为 `verified=true`）。`exam` 命令可在真实考试页面自动选择答案并交卷；
> 这类能力存在违反平台条款与考试纪律的风险，不应被用于未经授权的真实考试或学习记录造假。

## 抓包交互向导：不会抓包也能接新平台

接一个陌生平台的第一步是抓包，而抓包对新手是天堑。
`classcope capture --live` 把这一步变成**按提示点几下**：

~~~text
w1 接上浏览器 → w2 登录（你来做）→ w3 首页/列表 → w4 进考试 → w5 作答保存
~~~

每一步都有**信号**：抓到该抓的请求就往下走；回车可以跳过当前步。

~~~bash
# 浏览器带 --remote-debugging-port=9333 启动后
node bin/classcope.mjs capture --live --port 9333 --new-tab
~~~

收网后拿到三样东西：

| 产出 | 是什么 |
|---|---|
| **接口路径全表** | 本次看到的每一条接口路径 —— 自动归类会漏，全表才不漏 |
| **端点草稿** | 自动归类出的槽位，`verified` 一律 false |
| **人工确认清单** | 哪里还要人判断，写得明明白白（含"必须 / 建议"两级） |

> **凭据不落盘**：Cookie / Authorization / token 类请求头直接丢弃；
> URL 的 query 只留**参数名**，参数值全部换成 `{{var}}` —— 草稿可以直接进公开仓库。
>
> 向导**只看不碰**：所有点击都由你完成，人机验证你自己过 —— 这是原则，不是限制。

详见 **docs/CAPTURE-WIZARD.md**。

## 五段式考试闭环：回读握否决权

`classcope exam` 把「考试」变成一条**可执行、可校验、有否决权**的流水线：

~~~text
会话 s1 → 配方检查 s3 → 抽题 s4 → 作答写入 s5 → 落库提交 s6 → 回读校验 s7 → 归档 s9
~~~

四条铁律写死在代码里，不是文档口号：

| 铁律 | 含义 | 违反时 |
|---|---|---|
| **R1 只用实测端点** | 配方里 `verified≠true` 或 path 还是 `TODO` 的端点，一个请求都不发 | s3 停住 |
| **R2 写完必回读** | 每题写完立刻读一次页面态 | 对不上就停 |
| **R3 回读握否决权** | 回读不一致 → 整体判失败，**归档被阻断** | 写入成功 ≠ 状态成立 |
| **R4 人机验证交还用户** | 滑块 / 易盾 → 停在门口交还用户 | 工具不绕过 |

外加一条纪律：**没有答案就不交卷** —— 答案表没对齐时停在 s5 之前，绝不提交一张残卷。

~~~bash
# 离线演练：不需要平台、不需要浏览器
node bin/classcope.mjs exam chaoxing --driver fixture --fixture data/exam-fixture.json

# 真实平台：手工过了人机验证之后
node bin/classcope.mjs exam chaoxing --port 9333 --var courseId=... --plan answers.json --human-ok
~~~

学习通侧已经跑通过一次完整闭环（**自动作答并交卷**，具体成绩不保留）；
智慧树侧仍被 R1 拦着（交卷与回读端点没有完整 URL 留痕）——**这是设计意图，不是 bug**。
细节见 **docs/EXAM-PIPELINE.md**。

> ⚠️ **风险提示**：`exam` 会按答案表在真实考试页面上自动选择选项、保存并交卷。
> 用它参加真实考试可能构成学术不端，并违反平台条款；相关后果由使用者自行承担。

## 视频进度上报：端点与参数已抓实（仓库保留写回配置）

视频进度是独立于考试的一条支线。公开资料里那个 `post_video_status` **根本不存在**
—— 现行版本真实端点是：

~~~text
GET https://mooc1.chaoxing.com/mooc-ans/multimedia/log/a/{cpi}/{dtoken}
    ?clazzId=…&playingTime=…&duration=…&clipTime=0_2042&objectId=…
    &courseId=…&jobid=…&userid=…&isdrag=…&view=pc&enc=…&rt=0.9&dtype=Video
    &attDuration=…&attDurationEnc=…&videoFaceCaptureEnc=…
→ {isPassed, videoTimeLimit, hasJobLimit}
~~~

### 节奏：`isdrag` 是一台状态机

**真播 75 秒**测节奏，再**真播到结尾**（2042 s 内容，2 倍速，995 s 墙钟）—— 共 18 次上报，**全部同一个端点**：

| 类型 | 次数 | 时刻 | playingTime | `isdrag` |
|---|---|---|---|---|
| 起播 | 1 | +1.1s | 58（续播位置） | **3** |
| 心跳 | 16 | 每 60.0~60.3s | 每次 +120s（2 倍速） | **0** |
| **收尾** | 1 | +994.7s | **2042 = 总时长** | **4** |

> **没有独立的收尾端点** —— 播完就是同一条上报，靠 `isdrag=4` 区分。
> 收尾与心跳的参数差异只有 `playingTime` / `isdrag` / `enc` / `_t`，响应一模一样。
>
> **倍速只改变进度斜率，不改变心跳节奏**：1 倍速与 2 倍速下心跳间隔都是 60 秒，
> 只是 `playingTime` 增量从 +60 秒变成 +120 秒（`rt` 两种倍速下都是 `0.9`，不是倍速标记）。

`playingTime` 是**真实播放位置（秒）**，不是固定增量。

三个「哪里会骗你」：

1. **`enc` 每次调用都变** —— 页面 JS 生成的签名，所以这个端点**不能自己拼 URL 调**，只能让页面自己发；
2. **`dtoken` 来自 `/ananas/status/{objectId}`** —— 少一步就拿不到路径里那一段；
3. **播放期间平台在做跟学习无关的事** —— 请求带 `videoFaceCaptureEnc`（人脸采集），
   还打 `robot-lc` 数智人互动接口。这是监考/防作弊的一部分 —— **不绕过**。

裁决信号是响应里的 **`isPassed`** —— 「这段视频算不算学完」要问服务端。
和本项目铁律一致：**写入成功 ≠ 状态成立**。

### 回读位：不是读 DOM，是读服务端渲染的 JSON

页面上的数字是**运行时混淆**的（DOM 里是 `18bd4d14` 这种十六进制串），读 DOM 只能拿到乱码。
真正的回读位在章节卡片接口返回的 **`mArg`** 里 —— 那里是明文：

~~~text
GET /mooc-ans/knowledge/cards?clazzid=..&courseid=..&knowledgeid=..&num=0&ut=s&cpi=..
→ HTML 内联 mArg = { attachments: [ { playTime, headOffset, attDuration, isPassed, jobid, objectId } ] }
~~~

| 回读字段 | 含义 |
|---|---|
| `playTime`（毫秒） | **已看位置 / 时长** ★回读位 |
| `headOffset` / `attDuration` | 总时长（毫秒 / 秒） |
| `isPassed` | 平台判定的「算不算学完」（实测通过线在 90% 附近） |
| `jobid` / `objectId` | 任务点 id / 媒体 id |

实测同一课程的多个附件：多数视频 `playTime` 等于总时长（100%），略低于 100% 仍可能判 `isPassed=true`。

> ⚠️ **`playTime` 不是单调的累计已看，是「当前播放位置」**：新会话从 0 起播会把它归零，
> 服务器约每 **2 分钟**才回写一次（心跳是 60 秒一次），所以**读回值天然滞后一个回写窗口**
> —— 实测读回值明显滞后于上报。读的时候记得加 `&_dc=<时间戳>` 防缓存。
> 平台**会续播**：起播上报的 `playingTime` 实测可能从非 0 位置继续。

> **这条支线的实际情况（如实版）**：历史实测只记录了页面自然发出的上报，没有主动 seek
> 或篡改参数（挂机验证用了平台自己开放的 2 倍速，属受控变量，已记录）。
> 但仓库**并未移除写回能力**：`lib/recipes/chaoxing.json` 的 `pushProgress` 槽位
> （`verified: true`）保存了完整的上报端点与参数，`example` 适配器实现了 `pushProgress()`
> 向 `/jcedutec/courseSource/finishRate` 写入学时，能力等级包含 L2「进度闭环」。
> 这些配置与代码可被用于向平台上报/推进学习进度，存在伪造或刷学习时长的风险；
> 若用于真实课程，请自行确认合规性并承担后果。
>
> 还没验证的（诚实版）：1.5 / 4 倍速的上报差异（只测了 1.0x 与 2.0x）、服务端是否后写覆盖。

详见 **docs/VIDEO-DRILL.md**。

### 回读位接进 CLI：`classcope progress`

回读能力做成了独立命令，**不塞进 `drill`** —— 一个在本地做题，一个问平台「我学了多少」，
混在一起失败原因就没法分辨。

~~~bash
# 借浏览器的登录态，读回某个章节的进度（该命令只回读；仓库另含写回配方）
node bin/classcope.mjs progress chaoxing \
  --var courseId=100000001 --var classId=200000002 \
  --var knowledgeId=300000003 --var cpi=400000004 --port 9333
~~~

示例输出（数值为占位）：

~~~text
  附件                              类型       已看      时长      占比     平台判定
  示例视频.mp4                     video      12m00s    12m00s    100%     已通过
~~~

三个设计决定：

1. **配方驱动**：端点、解析器（`mArg` / `json`）、需要的变量、Referer 全在配方里，
   代码只提供通用链路 —— **换平台不用改代码**；
2. **变量没填满就不发请求**：带着 `{{cpi}}` 打过去必然 404，
   而「端点不存在」是**错的**结论；
3. **会话靠页面自己带**：命令把请求交给浏览器页面里发（同源 fetch），
   cookie 不导出、不落盘、不进命令行。
   > 实测踩过的坑：浏览器有多个 profile，挑错标签页就会拿到另一个 profile 的 cookie，
   > 症状是「请求成功但内容是登录页」—— 所以命令会按**同源**挑页面。

变量支持别名：`classId` / `clazzId`、`knowledgeId` / `chapterId` 两种写法都认。
`--json` 输出机器可读格式。

### 智慧树：请求体是加密的 → 改成「旁听平台自己的请求」

智慧树两个回读端点的请求体都是 `secretStr`（密钥跟着会话走），**自己拼必然失败**。
所以同一个命令换了个模式：**让平台自己发，我们只解析响应**（配方里是 `video.readbackCapture`）。

~~~bash
# 浏览器里先打开课程页 studyvideoh5.zhihuishu.com/stuStudy?recruitAndCourseId=…，再：
node bin/classcope.mjs progress zhihuishu \
  --var recruitAndCourseId=<从课程页 URL 复制> --port 9222
~~~

机制见 **docs/VIDEO-DRILL.md §11**：四个计时器（1990ms / 4990ms / 180s / 300s）、
两个上报端点（`saveCacheIntervalTimeV2` / `saveDatabaseIntervalTimeV2`）、
**81%** 的通过线，以及回读位 `data.lesson[lessonId].studyTotalTime`（明文、累计已看秒数）。

> 上报端点目前是**前端包静态还原**的结果，还没有在线实测留痕 → 配方里 `verified=false`，
> 按铁律 R1 不允许拿它们去发请求。这不是 bug，是设计意图。
**2026-12-25 登录态恢复后的在线实测**（详见 **docs/VIDEO-DRILL.md §12**）：

- **写回的开关是课程级 `studyStatus`** —— 真播 157 秒 + 观察 234 秒，**零写回**；根因是平台那个「学习时间已经结束, 观看视频将不再计进度 请知晓」的开关（**不是「没到 180 秒窗口」**）。
- **播完本身不上报** —— `onComplete` 是空函数；真正触发上报的是**暂停**（onPause → 立即落库）、**过 81% 线**、**离开页面**。
- **平台倍速上限 1.8**，超过会被判「异常脚本」：暂停 + 弹窗 + 3 秒后跳回首页。研究时保持 1 倍速。
- **服务端 `isStudiedLesson` 恒为 0** —— 不能当「学完」判据，判据是 `studyTotalTime ÷ videoSec`。
- 两个上报端点**仍无在线实测**：所测课程的学习期已结束（写回链整体关闭），而把进度条拖回去就是 seek（红线）→ `verified=false`，**故意不凑**。

## 代码地图（每个文件为什么存在）

~~~text
bin/classcope.mjs        CLI 入口：命令分发 + 表格渲染（无依赖）
lib/doctor.mjs        四层环境自检；每条检查都带「状态 + 详情 + 修复命令」
lib/caps.mjs          能力等级 L0-L3 与能力项定义；levelOf() 由 caps 推导等级
lib/bank.mjs          本地题库索引与检索（无 AI 路径）：指纹 / 归一化 / bigram-Dice
lib/engine.mjs        三引擎 lookup / byok / hybrid；模型输出必须带置信度与依据
lib/server.mjs        本地端口：/answer /engine /v1/chat/completions；Key 只存内存
lib/config.mjs        配置装载：可提交的文件 与 只在本机的环境变量（Key）分离
lib/args.mjs          命令行参数解析（独立成模块，才可能被单测覆盖）
lib/adapter.mjs       适配器契约校验：必需函数 + 声明与实现是否一致
lib/actions.mjs       三个动作原语：抽题 / 落库 / 回读
lib/detect.mjs        ① 侦测：证据加权打分（host / 路径 / 存储键 / 全局变量 / 请求头）
lib/probe.mjs         ② 检查：探测配方端点是否存在、返回形状是否对（变量没填先拦下）
lib/select.mjs        ③ 选择：侦测 → 检查 → 选出配方，否则回落 DOM 抽取
lib/recipes.mjs       配方库装载
lib/cli-detect.mjs    CLI 的 detect / check 两个命令
lib/phases.mjs        s0~s9 阶段契约（数据）：前置 / 产出 / 裁决信号 / 重做起点
lib/driver.mjs        驱动层：六个动作（探活/抽题/写入/暂存/交卷/回读）+ 四种实现
lib/exam.mjs          五段式管线：四条铁律 + 报告结构（回读不一致 → 归档阻断）
lib/cli-exam.mjs      classcope exam 命令：端点模板填充 / 答案表解析 / 报告渲染
lib/cdp.mjs          共享 CDP 客户端（Node 内置 WebSocket 直连 DevTools，零依赖）
lib/video-progress.mjs  视频进度回读：从服务端渲染的 mArg 里取出已看时长（明文、毫秒）
lib/zhihuishu-progress.mjs 智慧树进度回读：queryStuyInfo/videolist 解析 + 抓包模式配置
lib/progress.mjs      进度回读核心（配方驱动）：填变量 → 借会话 → 发请求 → 按配方解析
lib/cli-progress.mjs  classcope progress 命令：学习进度回读（只读）
lib/reverify.mjs      待复验清单：verified=false 的槽位 → 缺什么条件 / 怎么复验
lib/cli-reverify.mjs  classcope reverify 命令：把清单打成一张表
lib/capture-wizard.mjs 抓包交互向导：五步提示 / 信号匹配 / 出稿 / 人工确认清单
config/classcope.state.example.json  阶段状态快照样例（doctor --state 用）
lib/recipes/*.json    配方（数据）：证据 + 端点 + 字段映射 + 节奏
lib/capture.mjs            HAR / 抓包 JSON → 证据 + 配方草稿
tools/capture-to-recipe.mjs  同上的命令行外壳
public/index.html     端口的接口说明页（浏览器打开即用）
data/demo-bank.json   自造演示题库（仓库不含任何平台真实内容）
data/exam-fixture.json 自造演练数据（离线跑通五段式链路，不含任何平台真实内容）
adapters/<p>/capabilities.json  能力声明（决定这个平台支持到哪一级）
adapters/<p>/adapter.mjs        适配器实现（只需 login / fetchBank / verify）
adapters/<p>/NOTES.md           踩坑笔记：哪里会骗你（最有价值的一类文件）
adapters/_template/  新适配器模板：照抄即可起步
docs/ARCHITECTURE.md 架构与设计取舍
docs/BANK-SCHEMA.md 通用题库导入格式（单选/多选/判断/填空）
docs/ADAPTER-CONTRACT.md 适配器契约：三个函数 + 能力声明
docs/PLATFORM-LANDSCAPE.md 平台协议图谱：共同骨架 + 差异矩阵
docs/EXAM-PIPELINE.md 五段式考试闭环（命令用法 + 四条铁律 + 学习通实战记录）
docs/CAPTURE-WIZARD.md 抓包交互向导（新手怎么接新平台 + 隐私保证 + 踩坑）
docs/PHASES.md         s0~s9 操作阶段契约（秩序，不是骨架）
docs/RECIPE-CAPTURE.md  抓包 → 配方的完整操作手册（**核心**）
docs/VIDEO-DRILL.md      视频进度机制研究与实测记录
docs/DATA-AND-DRIVERS.md 数据来源 / 驱动源 / 依赖 / 持续动力 / 诚实现状
docs/series/         技术分享系列（每期一个真实问题）
test/                契约测试
~~~

## 目录结构

~~~text
classcope/
  bin/classcope.mjs         CLI 入口
  lib/doctor.mjs         环境自检实现
  lib/caps.mjs           能力等级与能力项定义
  lib/bank.mjs           本地题库索引与检索（无 AI 路径）
  lib/engine.mjs         三引擎 lookup / byok / hybrid
  lib/server.mjs         本地端口（其他电脑接入 / 模型网关）
  lib/config.mjs         配置装载（文件 + 环境变量）
  lib/args.mjs           命令行参数解析
  lib/adapter.mjs        适配器契约校验
  lib/actions.mjs        动作原语：抽题 / 落库 / 回读
  lib/detect.mjs         ① 侦测：证据加权打分
  lib/probe.mjs          ② 检查：探测配方端点
  lib/select.mjs         ③ 选择：侦测 → 检查 → 选择
  lib/recipes.mjs        配方库装载
  lib/cli-detect.mjs     CLI 的 detect / check
  lib/phases.mjs         s0~s9 阶段契约
  lib/driver.mjs         驱动层（六个动作 + memory/fixture/cdp/http 四种实现）
  lib/exam.mjs           五段式考试管线（四条铁律）
  lib/cli-exam.mjs       classcope exam 命令
  lib/cdp.mjs           共享 CDP 客户端
  lib/video-progress.mjs  视频进度回读（mArg → playTime）
  lib/progress.mjs      进度回读核心（配方驱动）
  lib/cli-progress.mjs  classcope progress 命令
  lib/reverify.mjs      待复验清单（配方 → 清单）
  lib/cli-reverify.mjs  classcope reverify 命令
  lib/capture-wizard.mjs 抓包交互向导
  lib/recipes/*.json     配方库（数据）
  lib/capture.mjs            HAR / 抓包 JSON → 证据 + 配方草稿
  tools/capture-to-recipe.mjs  同上的命令行外壳
  public/index.html      端口接口说明页
  data/demo-bank.json    自造演示题库
  data/exam-fixture.json 自造演练数据（五段式链路）
  config/                配置样例
  adapters/<platform>/   平台适配器（capabilities.json + adapter.mjs + NOTES.md）
  adapters/_template/    新适配器模板（照抄这个）
  docs/ARCHITECTURE.md   架构与设计取舍
  docs/BANK-SCHEMA.md    通用题库导入格式
  docs/ADAPTER-CONTRACT.md 适配器契约
  docs/PLATFORM-LANDSCAPE.md 平台协议图谱（共同点与差异点）
  docs/EXAM-PIPELINE.md 五段式考试闭环（命令用法 + 铁律 + 实战记录）
  docs/CAPTURE-WIZARD.md 抓包交互向导
  docs/PHASES.md         s0~s9 操作阶段契约
  docs/RECIPE-CAPTURE.md  抓包手册（核心）
  docs/VIDEO-DRILL.md      视频进度机制研究
  docs/REVERIFY-CHECKLIST.md 待复验清单（verified=false 的槽位缺什么条件）
  docs/CI-ENABLE.md      改 workflow 的步骤（所有者网页提交）+ CI 踩坑记
  CHANGELOG.md           版本线（v0.1.0 → v1.0.0，每版一句话结论）
  
  docs/DATA-AND-DRIVERS.md 数据来源/驱动源/依赖/持续动力
  docs/series/           技术分享系列（每期一个真实问题）
  test/                  自检、引擎与端口、适配器契约测试
  test/zhihuishu-progress.test.mjs  智慧树进度回读契约（92 项断言）
  test/reverify.test.mjs   待复验清单契约（21 项断言）
~~~

## 新增一个平台（两条路，先选对）

### 路 A：抓包出配方（推荐，零代码）

适合「接口长什么样还不确定」的新平台。抓一次包 → 生成草稿 → 人工确认 → 进配方库。
详见 **docs/RECIPE-CAPTURE.md**。

### 路 B：手写适配器（适合逻辑复杂的平台）

适配器是**手写扩展点**，不是唯一入口。只有当「配方描述不了这个平台」时才走这条。

只需要三件事，其余框架全包：

1. **会话复用入口**：怎么登录、怎么落盘会话；
2. **题面抓取**：接口优先，DOM 次之；
3. **能力声明**：capabilities.json 里的 caps。

抄 `adapters/_template/` 起步，然后跑 `classcope adapter` 看契约是否通过、
`classcope probe` 看矩阵是否亮起来。

契约：

- **必需**：`login` / `fetchBank` / `verify`；
- **可选**：`submitAnswer` / `readProgress` / `pushProgress` / `readExam`；
- **声明了能力却没实现 = 契约不通过**（不做假成功）。

题面统一用 **docs/BANK-SCHEMA.md** 的格式（单选 / 多选 / 判断 / 填空），
框架负责归一，适配器只管把平台的数据吐成这个结构。
Issue 模板里有「新平台适配请求」，点一下就能生成骨架。

## 数据来源与质量闸门

任何答案入库前必须过三道闸门：

1. **双路一致性**：同一题由两个独立来源给出且不冲突；
2. **判分反馈**：平台回读（判分接口 / 刷新后恢复态 / 提交后分数）确认过；
3. **留痕**：置信度（高/中/低）+ 依据出处可复核。

这三条同时也是社区众包数据能用的前提。

## 隐私

- 凭据只存在本机（建议系统钥匙串 / DPAPI），`state/` 已在 .gitignore 中；
- 工具不向第三方上传遥测数据；但 `exam` / `progress` / `check` 等命令会按设计直接向目标学习平台发送作答、交卷或查询请求；
- 日志与截图导出前自动脱敏（token / cookie / 手机号 / 学号）；
- **API Key 只在内存**：只从环境变量 `CLASSCOPE_API_KEY` 读，或运行时 `POST /engine` 注入；
  不落盘、不进命令行参数、不写日志、不在任何响应里回显；配置文件里根本没有 apiKey 字段。

## CI 说明

CI **已在远端启用并跑绿**：node 18 / 20 / 22 三格矩阵 + **零依赖**
（不需要 `npm install`），含 `npm test`（14 个测试文件 / 636 项断言）。
三格跑的是测试套件；**接浏览器的命令要 Node ≥ 22**（全局 `WebSocket` 从 22 才有）。
远端 `.github/workflows/ci.yml` 已引用 `bin/classcope.mjs`；兼容入口 `bin/labkit.mjs`
在确认远端 workflow 更新后已删除。

要**改** workflow 仍需仓库所有者本人网页提交 —— 用来推送的 GitHub App 没有
`.github/workflows/` 的写权限（`POST /git/trees` 与 `PUT /contents/...` 实测均
`403 Resource not accessible by integration`）。GitHub 对这个目录单独设限。

> **改 workflow 的流程**（约 3 分钟）：网页打开
> <https://github.com/ganx1np/classcope/edit/main/.github/workflows/ci.yml> →
> 改 → **Commit directly to the main branch**。
> 完整步骤、验证方法与排错表见 **docs/CI-ENABLE.md**。

> 不绕这条路是有意的：用脚本绕开 workflow 写权限 = 钻平台权限控制的空子，**不做**。

> ⚠️ 顺带一个真实教训：一行 YAML 里出现了 `: `（冒号+空格），
> 整个 workflow 就解析失败、run 秒红且**一个 job 都不起** —— CI 自己发现不了。
> 修好后加了 `test/workflow-yaml.test.mjs`（14 项断言）做**提交前**守卫。

## License

MIT
