# 学习通抓包操作清单（照着做，5 分钟）

> 这是 **docs/RECIPE-CAPTURE.md** 的学习通专用实例。
> 目标不是「把网抓下来」，是**把学习通变成一份配方数据**。

---

## 0. 准备

- 浏览器：Chrome / Edge 都行（DevTools 一致）
- 登录：能进 **i.chaoxing.com** 的校内账号
- 工具（已装好）：

~~~bash
node bin/classcope.mjs detect --capture <你的>.har     # 先看这份抓包像不像学习通
node bin/classcope.mjs capture <你的>.har --out lib/recipes/chaoxing.json --name "学习通"
~~~

---

## 1. 开 DevTools，勾上「保留日志」

1. 打开 `https://i.chaoxing.com` 并登录
2. 按 **F12**（或右键 → 检查）打开 DevTools
3. 切到 **Network** 面板
4. 右上角齿轮 / 面板设置里勾上 **Preserve log**（保留日志）
   —— 不勾的话跳转页面后记录就没了
5. 点 **🚫（清空）** 把之前的噪音清掉

---

## 2. 抓「登录会话」段（可选，但很有价值）

在 Network 面板的 **Fetch/XHR** 过滤器下，**退出再重新登录一次**。
你会看到一条 `fanyalogin`（或类似 `login` / `signin`）的 POST。

**记下三件事**：

| 看什么 | 为什么 |
|---|---|
| 请求 URL 的完整域名 | 配方的主 host |
| 请求头里有没有 `x-*` 的自定义头 | 侦测用的「请求头特征」 |
| 响应体长什么样（成功/失败的形状） | 登录槽位的 `expect.okIn` |

> 登录过一次后，**不要退出**，继续下一步。

---

## 3. 抓「抽题」段（关键）

1. 进任意一门**有章节作业 / 测验**的课
2. 点开那个作业，进入答题页
3. **等页面把题目渲染出来**（题目、选项都要显示）

在 Network 里找那条**返回题目数组**的请求。识别特征：

- 响应里能看到 **题干 / 选项文字**（一长串中文）
- 响应大小通常是**几 KB 到几十 KB**
- URL 里可能带 `courseId` / `workId` / `chapterId`

**这是整份抓包里最重要的一条。** 找不到就换一门课试试。

---

## 4. 抓「落库提交」段（关键）

1. 在答题页**随便选一个答案**（不提交）
2. 点 **提 交** / **交卷** / **确定**

⚠️ **提交按钮有时是「提 交」**（antd 组件会在文字里插空格），别当成没找到。

提交后 Network 里会冒出一条 POST，路径常带
`submit` / `answer` / `save` / `handin` / `commit` / `work` / `dowork` 之类。

---

## 5. 抓「回读校验」段

交卷后页面通常会刷新一次，去看**重新读取结果**的那条 GET。
它应该能看出成绩 / 正确率 / 已答题列表。

**这一步决定「答案引擎」能不能自验** —— 没有回读就只能盲写，不可靠。

---

## 6. 抓「视频心跳」段（如果这课有视频）

1. 播放视频 **60 秒以上**（别跳过）
2. Network 里会周期性出现进度上报请求（通常 10~30 秒一次）

记下：

- 进度端点的路径
- 上报间隔（这是 `cadence.heartbeatSeconds`）
- 每次上报的**增量**（固定 +10 秒？还是按实际播放时长？）

---

## 7. 导出 HAR

Network 面板 → 右键空白处 → **Save all as HAR with content**

⚠️ **一定要带 with content** —— 不带响应体的话，工具扫不出字段。

存到：

~~~
<仓库目录>/captures/chaoxing.har
~~~

> **`.gitignore` 已经排除了 `*.har`** —— 原始 HAR 不会被提交进仓库。
> 但它里面带着你的 Cookie / token / 学号，**别单独发给别人**。
> 生成的**配方草稿**是干净的（工具会把凭据剔掉），可以公开。

---

## 8. 跑起来

~~~bash
# 先判定平台
node bin/classcope.mjs detect --capture captures/chaoxing.har

# 再生成配方草稿
node bin/classcope.mjs capture captures/chaoxing.har \
  --out lib/recipes/chaoxing.json --name "学习通（超星）" --family chaoxing
~~~

期望输出（大致）：

~~~text
  主域名  mooc1-api.chaoxing.com

  槽位              方法      路径
  fetchBank         GET       /mycourse/backCourseAjax
  submitAnswer      POST      /mooc-ans/work/dowork
  readProgress      GET       /...

  字段候选  题干 title　答案 answer　选项 ...
  节奏      心跳中位数 10 秒
~~~

---

## 9. 人工确认（这一步不能省）

草稿是**数据**，但还是**草稿**。逐条核对：

- [ ] `id` / `name` / `family` 改成真实平台名
- [ ] `evidence.hosts` 只留主域名（`mooc1-api.chaoxing.com`），**别填 `.edu.cn`**
- [ ] `evidence.pathPrefixes` 挑 2~3 个有辨识度的（`/mycourse/`、`/mooc-ans/`）
- [ ] `evidence.headers` 填真实的有辨识度的请求头
- [ ] `endpoints.*.expect` 改成真实返回形状
- [ ] `fieldMap.stem/answer/options/kind` 核对（`kind` 最容易错）
- [ ] `cadence.heartbeatSeconds` 和抓包对一遍
- [ ] `cadence.knownTraps` 写这次踩到的坑（**最有价值的一段**）
- [ ] `confidence` 从 `low` 改成 `mid` / `high`
- [ ] `verifiedAt` 改成今天

然后验证：

~~~bash
node bin/classcope.mjs check chaoxing --base-url https://mooc1-api.chaoxing.com
~~~

401 = 端点存在但没登录；404 = 端点不对（回去改 path）。

---

## 附：抓不到怎么办

| 现象 | 处理 |
|---|---|
| Network 里全是图片 / js | 过滤器选 **Fetch/XHR**，并勾 Preserve log |
| 跳转页面后记录清空 | 同上，Preserve log 没勾 |
| 找不到返回题目的请求 | 这门课可能用 iframe 加载，换一门 |
| 提交后没有 POST | 页面可能在内存里改状态、提交才发；看提交按钮有没有真的点到 |
| 题目是图片 | `fieldMap.image` 记下来，走 OCR 路线 |

## 10 学习通考试链路补充（2026-12-24 实测）

抓包走到「考试」这一段时，多三件事要抓 —— 而且**顺序有讲究**：

| 段 | 怎么触发 | 抓什么 |
|---|---|---|
| 重考确认页 | 考试列表点「重考」，URL 带 `&reset=true` | `examnotes` 的响应 + `#startBtn` 的 `data` 属性（就是答题页 URL） |
| 人机验证 | 点「开始重考」→「确定重考」 | `captcha.chaoxing.com` 的取图接口与脚本；**只记录，不尝试生成校验值** |
| 重置记录 | 滑块通过之后才会发 | `reVersionReTest` 的 URL 与 `{status,msg}` |
| 成绩回读 | 交卷后刷新 | `/exam/test/look`：分数、提交方式、**允许重考 N 次·已重考 M 次** |

⚠ **两个坑**：

1. `examnotes` 不带 `reset` 会被路由到已交卷详情页，带了才到重考确认页。
2. **滑块在重置记录之前**：验证码没过 = 成绩与重考次数原封不动。
   所以「卡在人机验证」是安全的，不必为「怕重置」而不敢做。

⚠ **重考会覆盖上一次成绩**（教师设置「取最后一次成绩为最终成绩」）。
**先回读存档，再动重考。**

详细时序见 `docs/PLATFORM-LANDSCAPE.md` `7.2–`7.4。

