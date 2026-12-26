
# 抓包交互向导（CAPTURE WIZARD）

> **一句话**：把「我不会抓包」变成「按提示点几下」。
>
> 命令：§classcope capture --live§

---

## 0 为什么要有它

原来只有一条路：自己开 DevTools → Network → 干完一整套操作 → 导出 HAR →
喂给 §classcope capture§。这条路对会抓包的人很顺，对不会的人是天堑。

而**「接一个陌生平台」这件事的第一步恰恰是抓包**。
所以本项目的核心链路要能被**没有抓包经验的人**走通。

向导做的事：接上你的浏览器 → 一步步提示你该点什么 → 边提示边收请求 →
命中信号就往下走 → 收网出草稿 + 人工确认清单。

---

## 1 准备

浏览器要用调试端口启动（这是**你自己**的浏览器，工具只是挂上去看）：

~~~bash
# Windows（Edge / Chrome 都行）
msedge.exe --remote-debugging-port=9333 --user-data-dir="%TEMP%\classcope-edge"

# macOS / Linux
google-chrome --remote-debugging-port=9333 --user-data-dir=/tmp/classcope-chrome
~~~

> 用独立的 §--user-data-dir§ 是为了**不打扰你日常浏览器的会话**。
> 第一次在这个新 profile 里要重新登录一次 —— 正常，就当是顺手把这个平台的账号登了。

---

## 2 两种用法

### 交互模式（推荐给第一次用的人）

~~~bash
node bin/classcope.mjs capture --live --port 9333 --new-tab
~~~

向导会一步步提示你，**回车可以跳过当前步**。

### 定时模式（脚本 / CI / 复现）

~~~bash
node bin/classcope.mjs capture --live --port 9333 --new-tab --url <页面地址> --seconds 30 \
  --id <配方id> --name "平台名" --out lib/recipes/<id>.json
~~~

| 参数 | 作用 |
|---|---|
| §--port§ | 调试端口（默认 9222） |
| §--new-tab§ | **新开一个标签页**抓 —— 不动你正在用的页面，结束自动关掉 |
| §--url§ | 新标签页的初始地址 |
| §--seconds§ | 总抓包时长（不给就是交互模式） |
| §--match§ | 按 url 子串挑标签页 |
| §--id§ / §--name§ / §--family§ | 配方草稿的 id / 平台名 / 家族 |
| §--out§ | 草稿输出路径 |

---

## 3 五步在做什么

| 步 | 标题 | 你要做的 | 信号（抓到它就说明这步做成了） |
|---|---|---|---|
| w1 | 接上浏览器 | 确认标签页对不对 | 自动 |
| w2 | 登录（你来做） | 手工登录；**人机验证你自己过** | login / passport / auth |
| w3 | 首页 / 课程列表 | 点开列表页 | courselist / catalog / course |
| w4 | 进入考试 / 测验 | 点到看见题目为止 | exam / paper / question |
| w5 | 作答并保存一次（可选） | 答一题并保存；**会真的写平台** | submit / save / handin |

> **w5 会写入平台**，所以向导明确写出来。不愿意就回车跳过 ——
> 少一条端点而已，不影响前面的链路。

---

## 4 出稿与人工确认清单

收网之后你会拿到三样东西：

1. **本次看到的接口路径表** —— 全量，不是自动归类后的。
   *自动归类会漏*，而漏掉的那些常常正是最有价值的那条；
2. **端点草稿** —— 自动归类出来的槽位（fetchBank / submitAnswer / …），
   §verified§ 一律 false；
3. **人工确认清单** —— 明确告诉你哪里还要人来判断。

清单长这样：

~~~text
必须  平台身份          id=xxx / name=xxx / family=xxx —— 这三项是猜的，必须改成真实平台名
必须  置信度            confidence=low —— 确认每个端点都实测过之后才能升到 mid / high
必须  端点 fetchBank    GET https://…/getPaper（参数：paperId、courseId）—— verified 还是 false
必须  端点 fetchBank 的参数值  参数名记下来了，值要自己填（hidden input / 列表页 onclick）
必须  题型字段          kind 候选是空的 —— 数字码是私有约定，别硬编码
必须  人机验证          auth.mode / auth.captcha 还是 TODO
建议  已知坑            knownTraps 现在是空的 —— 把这次踩到的坑写下来
必须  入库前检查        classcope check <id> --base-url <站点>
~~~

**草稿不是配方。** 它是配方的工作单。

---

## 5 隐私保证

向导看得到你的请求，但它**不会把凭据写进任何文件**：

| 东西 | 怎么处理 |
|---|---|
| Cookie / Authorization / token 类请求头 | **直接丢弃**，连头名都不留 |
| URL 的 query **参数值** | 全部丢掉 —— 草稿的 path 只留路径 |
| URL 的 query **参数名** | 单独记在端点的 §params§ 里（§["courseId","paperId"]§ 这种），不含任何取值 |
| 响应体 | 只抽**字段名**，不抽取值 |

所以草稿**可以直接进公开仓库**（原始 HAR 不行，§.gitignore§ 已排除 §*.har§）。

§test/capture-wizard.test.mjs§ 里有一条断言专门守着这条线：
Cookie 值、会话串、query 参数值，**一个都不许出现在草稿里**。

---

## 6 与离线模式、与 §classcope exam§ 的关系

~~~text
离线：HAR 文件 ──► classcope capture <file> ──┐
                                           ├──► 配方草稿 ──► 人工确认 ──► 配方库
在线：向导看着你的浏览器 ─────────────────┘
~~~

两条路出的草稿是**同一个形状**，人工确认清单也是**同一份**。

更妙的是：草稿端点里的 §params§（参数**名**）
**就是 §classcope exam§ 的 §--var§ 参数**：

~~~bash
# 草稿里写着 GET /getPaper，params: ["paperId"]
node bin/classcope.mjs exam <platform> --var paperId=123456 --plan answers.json
~~~

---

## 7 踩过的坑（都是实测出来的）

1. **新开标签页后，必须先挂监听器、再重载**。
   反过来的话，标签页在我们接上之前就开始加载了，主文档请求一条都抓不到 ——
   实测踩过：重载放在监听器之前，结果整轮只抓到 0 条请求。
2. **§/json/new§ 现在要 PUT**（旧版 Chrome 接受 GET）。
   工具两个都试，先 PUT 失败再退回 GET。
3. **CDP 的 §type§ 是大写**（XHR / Fetch / Document），
   而 HAR 里的 §_resourceType§ 是小写（xhr / fetch / document）——
   不统一就会把接口请求全当成静态资源丢掉（学习通那次只留下 6 条就是这么来的）。
4. **响应体要等 §loadingFinished§ 才能取**，
   在 §responseReceived§ 时取会报 *No resource with given identifier*。

---

## 8 边界

- 向导**只看不碰**：所有点击都由你完成，人机验证当然也得你来；
- 向导**不替你登录**，也不保存任何凭据；
- 草稿的 §confidence§ 永远是 §low§、§verified§ 永远是 §false§ ——
  **只有人能把它变成 true**；
- 使用边界：仅用于本人自有账号的协议研究，遵守平台条款与院校学术诚信规定。

相关文档：抓包手册 **[RECIPE-CAPTURE.md](RECIPE-CAPTURE.md)**、
平台差异 **[PLATFORM-LANDSCAPE.md](PLATFORM-LANDSCAPE.md)**、
考试闭环 **[EXAM-PIPELINE.md](EXAM-PIPELINE.md)**。
