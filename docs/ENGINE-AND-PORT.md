# 答案引擎与本地端口

> 这份文档回答那个最要紧的问题：**别的电脑上既没有我的 AI、也没有我的 Key，它凭什么还能给出答案？**

---

## 0 一句话

**引擎是本地的，Key 是使用者的，端口是接口的。**

- 没有 AI 的电脑 → `lookup`：本地题库检索，纯离线，零依赖；
- 有 AI 的电脑 → `byok`：注入**他自己的**端点和 Key，Key 只在内存；
- 两者都有 → `hybrid`：先本地后模型，命中即返，省 token。

三种引擎共用同一个接口、输出同一个结构（**答案 + 置信度 + 依据**），
所以适配器根本不需要关心「这台电脑有没有 AI」。

---

## 1 为什么要把「谁来回答」抽成引擎

最初的隐含假设是：跑这个工具的人自己有 AI。
这个假设让工具只能在作者的小圈子里跑——**换一台电脑就废**。

把「谁来回答这道题」抽象成一个可插拔实现之后，三个长期问题一起消失了：

| 原来的问题 | 抽象之后 |
|---|---|
| 没有 AI 怎么办？ | 引擎换成 `lookup`，本地检索，不需要 AI |
| 想用自己的 Key 怎么办？ | 引擎换成 `byok`，端点和 Key 都是使用者的 |
| 适配器要写几套逻辑？ | 只写一套，引擎差异被封装在适配器之外 |

**适配器只管「从平台拿到题」，引擎只管「给题找答案」。** 两者互不知道对方存在。

---

## 2 三种引擎

| 引擎 | 需要 AI | 输入 | 输出 | 典型场景 |
|---|---|---|---|---|
| `lookup` | 否 | 题干 | 答案 + 置信度 + 依据 | 没 Key、没网、只想刷题库 |
| `byok` | 是（你自己的 Key） | 题干 + 选项 | 同上 | 有自己的大模型账号 |
| `hybrid` | 按需 | 题干 + 选项 | 同上 | 本地命中就本地答，没命中才问模型 |

### 2.1 选择规则（写死，不给用户猜）

~~~text
有 baseUrl 且有 Key  →  hybrid
只有 Key（或只有 baseUrl）→ byok
都没有             →  lookup
~~~

`hybrid` 内部还有一条硬规则：**本地相似度 ≥ 0.82 就直接返回，根本不调模型。**
这既是省 token，也是稳定——同一道题在本地库里有答案时，结果不会随模型波动。

### 2.2 lookup 的三级降级检索

~~~text
① 题面指纹一致      sha1(NFKC(去空白/去标点/小写))   → 置信度 high
② 归一化题干一致    同上但不做指纹                  → 置信度 high
③ bigram 相似度命中  Sørensen–Dice ≥ 0.82           → 置信度 mid/low
   都没命中                                              → 不给答案，标 needsReview
~~~

**为什么用 Dice 而不是 Jaccard**（实测踩坑）：
中文短题干加几个字，Jaccard 会被长度差拖垮——11 字变 14 字时相似度只剩 0.77，
直接掉出 0.82 阈值，检索直接失配；Dice 同样是 0.87，仍然命中。
检索是「没有 AI 的电脑」唯一的希望，不能这么脆。

置信度分档：≥0.95 high / ≥0.85 mid / 其余 low。
**命中但置信度不够高照样返回，同时把 `needsReview` 置 true**——不假装确定。

### 2.3 byok 的三条红线

1. **Key 只从环境变量 `CLASSCOPE_API_KEY` 读，或运行时 `POST /engine` 注入**；
2. **Key 只活在进程内存里**：不落盘、不进命令行参数、不写日志、**不在任何响应里回显**；
3. **只报「有没有 Key」**（`keyPresent: true/false`），绝不报 Key 本身。

配置文件 `classcope.config.json` 里**没有 apiKey 这个字段**——写盘的那一步会主动把它剥掉
（`safeConfig()`）。

### 2.4 协议自适应：换厂商不用改代码

不同厂商的端点**说的不是同一种话**：

| 协议 | 路径 | 关键头 | 响应取法 |
|---|---|---|---|
| OpenAI 风格 | `{base}/chat/completions` | `Authorization: Bearer` | `choices[0].message.content` |
| Anthropic 风格 | `{base}/messages` | `anthropic-version` + Bearer | `content[]` 里**只取 type=="text" 的块** |

`protocol` 三档：

- `openai` —— 只用 OpenAI 风格；
- `anthropic` —— 只用 Anthropic 风格；
- `auto`（默认）—— 先试 OpenAI 风格，失败再试 Anthropic 风格。

> Anthropic 风格的响应里会夹着 `thinking` 块（推理模型），
> **取错就会把一段思考过程当成答案**——代码里只取 `type==="text"` 的块。

本地端口也跟协议走：上游是 Anthropic 风格时，
`POST /v1/chat/completions` 会把请求翻过去、再把响应翻成 OpenAI 兼容格式，
这样任何 OpenAI 兼容客户端都能对接一个 Anthropic 风格的端点。

### 2.5 模型只提建议

引擎返回的永远是三件套：**答案 + 置信度 + 依据**。
模型的输出被标注为 `evidence.type = "model"`，不会伪装成「查到的」。
真正说了算的仍然是平台回读——这是实战里用 6 次 score=0 换来的教训。

---

## 3 本地端口契约

`classcope serve` 起一个只绑 127.0.0.1 的本地 HTTP 服务。

| 方法 | 路径 | 作用 |
|---|---|---|
| GET | `/` | 接口说明页（浏览器打开就能看） |
| GET | `/health` | 引擎状态：模式、是否有 AI、题库量、是否有 Key（**不回显 Key**） |
| GET | `/engine` | 同上 |
| POST | `/engine` | 切换模式 / 注入 `baseUrl`、`apiKey`、`model`（Key 只存内存） |
| POST | `/answer` | **核心**：给一道题，拿答案 + 置信度 + 依据 |
| POST | `/v1/chat/completions` | OpenAI 兼容透传（把本机当模型网关） |

### 3.1 两种接入姿势

**姿势 A：别人的电脑没有 AI，但能连你的局域网端口**

~~~bash
# 在有题库的机器上
classcope serve --host 0.0.0.0 --port 8787 --token <令牌>

# 在另一台电脑上
curl -X POST http://<那台机器的IP>:8787/answer \
  -H "authorization: Bearer <令牌>" \
  -H "content-type: application/json" \
  -d '{"stem":"电气设备着火时，首先应该？"}'
~~~

返回：

~~~json
{
  "answer": ["A"],
  "confidence": "high",
  "score": 1,
  "method": "fingerprint",
  "evidence": [{ "type": "bank", "ref": "demo-2 | 演示题库" }],
  "engine": "lookup",
  "needsReview": false
}
~~~

**姿势 B：任何兼容 OpenAI 的工具，把 base_url 指向本机端口**

~~~text
base_url = http://127.0.0.1:8787/v1
api_key  = 你自己的（在这个工具里填）
~~~

请求会被原样透传给你配置的模型端点，并在服务端注入 `Authorization: Bearer <你的 Key>`。
你的 Key 始终不经过第三方工具。

> 对外暴露（`--host 0.0.0.0`）**必须**同时带 `--token`，否则任何人都能用你的 Key。

---

## 4 实测踩坑：Windows PowerShell 的 ANSI 编码陷阱

这一条是真实跑出来的（不是推测）：

~~~powershell
# 首次调用：中文题干查不到任何东西
PS> $body = @{ stem = '电气设备着火时，首先应该？' } | ConvertTo-Json -Compress
PS> Invoke-RestMethod -Uri 'http://127.0.0.1:8787/answer' -Method Post -ContentType 'application/json' -Body $body
{"answer":null,"confidence":"low","method":"none", ... }
~~~

**原因**：Windows PowerShell 5.1 的 `Invoke-RestMethod` 默认用系统 ANSI 编码发请求体，
本机是 **936 / GBK**；服务端按 UTF-8 解出来就是一堆替换字符，检索必然落空。

**修法**（服务端已内置容错，客户端不用改）：

~~~text
读原始字节 → Content-Type 里有 charset 就严格按它解码
           → 否则先按 UTF-8 解
           → 出现 U+FFFD 替换字符 = 判定非 UTF-8 → 改用 GBK 重解
~~~

改完后，**同一条没改过的 PowerShell 命令**直接命中：

~~~json
{"answer":["A"],"confidence":"high","method":"fingerprint","evidence":[{"type":"bank","ref":"demo-2 | 演示题库"}]}
~~~

这条已经写进回归测试（`test/engine.test.mjs`，用 PowerShell 产出的真实 GBK 字节）。
**大众化工具的门槛不在算法，在编码。**

---

## 5 已验证到哪一步

| 项 | 状态 |
|---|---|
| lookup 精确 / 归一化 / 相似 / 未命中 四条路径 | 已断言覆盖 |
| byok 转发、Key 注入、模型不可用回退本地 | 已用本地 mock OpenAI 端点验证 |
| hybrid 本地命中不调模型（省 token） | 已用调用计数断言 |
| 端口全部路由 + 401 鉴权 + 404 路由清单 | 已断言覆盖 |
| 任何响应都不回显 Key | 已断言扫描响应体 |
| GBK 中文 body 容错 | 已用 PowerShell 真实字节回归 |
| Anthropic 风格端点 | ✅ 已用本地 mock 验证（含 thinking 块干扰） |
| 端口把 Anthropic 响应翻成 OpenAI 格式 | ✅ 已断言覆盖 |
| **真实第三方端点** | ✅ **已实测**：单选、多选、填空三种题型全部正确返回 |

不是某个具体厂商的端点。这两件事不一样，不能混为一谈。
不是某个具体厂商的端点。这两件事不一样，不能混为一谈。

---

## 6 铁律（再强调一次）

1. **模型只提建议**：模型的输出必须带置信度和依据，不能当答案真源；
2. **平台回读握否决权**：写入成功 ≠ 状态成立；
3. **没有回读就降级**：拿不到裁决信号时，只输出建议，**不下结论**。

引擎层再加一条：

4. **没有证据就不给答案**：本地未命中且模型没给出可用答案时，返回
   `answer: null` + `needsReview: true`，**绝不猜一个字母填上去**。
