# 抓包 → 配方：怎么把一个陌生平台变成数据

> 这份文档是本项目的**核心操作手册**。
>
> 端口、速刷面板都是辅助；真正让 classcope 能覆盖「所有学校」的，
> 是这条链路：**抓包 → 配方草稿 → 人工确认 → 进配方库**。
>
> 写适配器是「写代码」，抓包是「抄答案」—— 后者便宜得多，也稳得多。

---

## 1 为什么抓包比写适配器更值钱

| 维度 | 手写适配器 | 抓包出配方 |
|---|---|---|
| 新平台接入成本 | 读 JS、改代码、逐个试错 | 抓 5 分钟请求，生成草稿 |
| 可验证性 | 靠我们自己的假设 | 端点由**抓包原文**给出 |
| 过期风险 | 代码不会自动过期，但没人知道它过期了 | 配方带 `verifiedAt`，探测不通过即降级 |
| 社区贡献门槛 | 要会写 JS | 会用 DevTools 就能提一份草稿 |

所以架构上：**配方（数据）是主路径，适配器（代码）是手写扩展点**。

---

## 2 五段式链路（所有平台的共同骨架）

详见 **docs/PLATFORM-LANDSCAPE.md** §1。抓包要抓的，就是这五段里的接口。

| 段 | 要抓什么 | 典型特征 |
|---|---|---|
| ① 登录会话 | 登录请求、Cookie / token 落在哪 | `login` / `signin` / `auth` |
| ② 抽题 | 返回题目数组的 GET | 响应里有 `questions` / `records` / `list` |
| ③ 作答写入 | 前端点选后**不发请求**（状态在内存） | 只能靠 DevTools 看框架状态 |
| ④ 落库提交 | POST 保存 / 交卷 | `submit` / `save` / `handin` / `commit` |
| ⑤ 回读校验 | 回读状态 / 成绩的 GET | `record` / `status` / `score` / `result` |
| 支线 | 视频心跳 | `progress` / `heartbeat` / `rate` / `finish` |

---

## 3 抓包记录格式（capture JSON）

`classcope capture` 吃两种格式，自动识别：

- **A. Chrome DevTools 导出的标准 HAR**（`.har` 文件）——**推荐，直接导出就行，不用转**；
- **B. 下面这个简化 JSON**——手工整理或脚本产出的记录。

~~~json
{
  "platform": "某某学习平台",
  "entries": [
    {
      "t": 1200000000000,
      "method": "GET",
      "url": "https://x.edu.cn/api/question/list?courseId=88",
      "status": 200,
      "reqBody": null,
      "resBody": { "result": { "records": [] } }
    }
  ]
}
~~~

| 字段 | 必填 | 说明 |
|---|---|---|
| `t` | ✅ | 毫秒时间戳。**节奏（心跳间隔）靠它算出来** |
| `method` | ✅ | GET / POST |
| `url` | ✅ | 完整地址，工具会自己取路径并模板化 |
| `status` | ✅ | HTTP 状态码 |
| `reqBody` | | 请求体（对象或字符串） |
| `resBody` | | 响应体（对象；字段扫描靠它） |

顶层可以直接是一个数组，也可以是 `{ platform, entries: [...] }`。

### 3.1 怎么从 DevTools 导出

DevTools → Network → 右键 → **Save all as HAR with content**（带响应体，字段扫描要用它）。

**HAR 落到本地后直接用，不用手工转格式：**

~~~bash
node bin/classcope.mjs capture capture.har --out lib/recipes/<id>.json --name "平台名"
~~~

工具会自动：识别 HAR → 剔掉静态资源（图片/脚本/样式）→ 抽端点与字段 → 算心跳中位数。

<details>
<summary>想自己转成简化 JSON 的话（一般不用）</summary>

~~~javascript
const har = JSON.parse(harsrc);
const entries = har.log.entries.map((e) => ({
  t: new Date(e.startedDateTime).getTime(),
  method: e.request.method,
  url: e.request.url,
  status: e.response.status,
  reqBody: e.request.postData ? e.request.postData.text : null,
  resBody: e.response.content && e.response.content.text
    ? JSON.parse(e.response.content.text)
    : null
}));
~~~

</details>

> **原始 HAR 不要提交进仓库。** 它带着你的 Cookie / token / 学号。
> `.gitignore` 已经排除了 `*.har`。
>
> 生成的**配方草稿**是可以提交的——工具已经把凭据剔掉了：
> Cookie / Authorization / token 类请求头直接丢弃，URL 只取 path 不取 query，
> 响应体只取字段名不取取值。

---

## 4 一步生成配方草稿

~~~bash
node bin/classcope.mjs capture capture.har --out lib/recipes/<id>.json --name "平台名"
node bin/classcope.mjs detect --capture capture.har     # 先看这份抓包像哪个已知平台
~~~

工具只做四件事：

1. **端点聚类**：按路径归并，长 id / 数字段替换成 `{{id}}` 占位符；
2. **槽位归类**：按方法 + 路径关键词 + 响应形状，落到
   `fetchBank` / `submitAnswer` / `readProgress` / `pushProgress` / `readExam`；
3. **字段扫描**：在响应里找像「题干 / 答案 / 选项 / 列表」的字段名；
4. **节奏统计**：时间戳差分取中位数 → `heartbeatSeconds`。

**它不猜**：认不出来的字段、猜不出来的端点，一律留空并标 TODO。

---

## 5 人工确认清单（草稿 → 正式配方）

草稿**不能直接进配方库**。逐条核对：

- [ ] `id` / `name`：改成真实平台名；
- [ ] `evidence.hosts`：填主域名（如 `portal.example.edu`），**不要填泛化后缀**；
- [ ] `evidence.pathPrefixes`：挑 2-3 个有辨识度的前缀（如 `/api/jeecg-boot/`）；
- [ ] `evidence.storageKeys`：token 在 localStorage 里的键名（如 `pro__Access-Token`）；
- [ ] `evidence.headers`：有辨识度的请求头（如 `tenant-id: 0`）；
- [ ] `endpoints.*.expect`：改成真实的返回形状（`listIn` / `okIn`）；
- [ ] `fieldMap.stem/answer/options/kind`：核对是不是真字段；
- [ ] `cadence.heartbeatSeconds`：和抓包对一遍；
- [ ] `cadence.knownTraps`：把这次踩到的坑写进去（**最有价值的一段**）；
- [ ] `confidence`：从 `low` 改成 `mid` 或 `high`；
- [ ] `verifiedAt`：改成今天。

确认后：

~~~bash
node bin/classcope.mjs detect --url "https://<平台主域名>/<任意路径>"
node bin/classcope.mjs check <id> --base-url https://<平台主域名>
~~~

`check` 全绿 → 进 `lib/recipes/`，提交 PR。

---

## 6 抓包要点（什么才是有效证据）

### 6.1 必须抓到的三样

1. **一次完整的抽题响应**（含题目数组）——字段映射的唯一真源；
2. **一次真实的落库请求**（不是构造的）——端点与请求体的真源；
3. **一次回读**（刷新后服务端恢复的值）——唯一可信的裁决信号。

### 6.2 容易被忽略的

| 现象 | 为什么重要 |
|---|---|
| 请求头里的自定义头（`x-access-token` / `tenant-id`） | 少一个就 401，而且你不知道是少了它 |
| Cookie 的作用域 | 跨子域不生效 →「明明登录了却 401」 |
| 前端先调一个 `validate` 再提交 | 直接构造提交体会「点了没反应」 |
| 分页参数 | 有些平台分页会漏数据（实测：必须 `endNum` 给足一次拉全） |
| 二次确认弹窗 | 提交后还有一步，漏了就以为提交成功 |
| 富文本 iframe | 键入后要 `editor.sync()`，否则提交的是空 |
| 限流 | 返回 200 也可能**不参与判分**；退避 1s / 2s / 4s |

### 6.3 心跳类请求的抓法

~~~text
1. 播 60 秒，记录每个心跳的时间戳与参数增量
2. 调倍速（1.5 / 2 / 4 / 8）各播 60 秒，对比请求序列
3. 播完后再等 30 秒，看有没有收尾请求（finish 语义）
4. 刷新页面，读服务端恢复的值（回读语义）
~~~

得到的是：**节奏（间隔中位数）+ 增量（每次 + 多少）+ 收尾（有没有 finish）+ 覆盖语义（后写覆盖？）**。

> 范例平台的实测结论（详见 **docs/VIDEO-DRILL.md**）：
> 只在整数秒落在 10 的倍数时上报；固定增量 10 秒；服务端后写覆盖；
> 因此「读-改-写 + 逐级 +10 + 显式 finish + 回读复核」是唯一正确顺序。

---

## 7 反模式（别这么抓）

- **别只抓成功的那一次**：要看失败重试与限流返回；
- **别把 token 抓进仓库**：抓包记录先脱敏；
- **别用别的平台的端点去推**：没抓过的格子就是空的；
- **别信前端显示的进度**：那是本地状态，回读才作数；
- **别把「返回 200」当「成功」**：判分要看回读。

---

## 8 一句话总结

~~~text
新平台接入 = 一次抓包 + 一份配方 + 一次人工确认
不是      = 一个适配器 + 一次长时间逆向
~~~
