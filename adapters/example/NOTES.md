# 范例平台适配笔记（中性范例 · 原始踩坑全记录）

> 这是 `adapters/example` 的中性范例笔记：由一次真实校级平台适配脱敏整理而来，
> 不含学校标识与个人数据。换一所学校时，从 `adapters/_template` 复制起步、
> 用抓包生成配方；需要完整参考时，对照这里的接口组织与踩坑记录。
>
> 这份笔记是 classcope 里最有价值的一类文件：**每个平台适配器都应该有**。
> 它记录的不是"怎么做"，而是"哪里会骗你"。

## 1 鉴权
- token 在 localStorage 的 pro__Access-Token，值是 JSON 包装：{"value": "<JWT>"}；
- 取值必须 getItem("键名")，写成 getItem(索引) 会拿到 null，报「Token失效」；
- 只需 x-access-token + tenant-id: 0；x-sign / x-timestamp 服务端不校验；
- base URL 取 window._CONFIG.domianURL（示例占位：https://portal.example.edu/api/jeecg-boot）。

## 2 题库与索引
- GET /questions/queryListByType?ids=<typeId>&startNum=1&endNum=<总数>：一次拉全，分页会漏；
- 双路校验：按 questionId 命中 + 按题干归一化文本命中，冲突数必须为 0；
- 归一化：NFKC + 去空白 + 去标点 + 小写，否则同一题会算出两个指纹。

## 3 章节练习（这是校准答案的 oracle）
- queryCourseQuestionRelaByMainId 必须传**视频节点 key**，传章节 key 返回 []；
- submitAnswer 有服务端限流：退避 1s/2s/4s，被限流的响应不参与判分；
- getById 的 q=该视频答对题数、unCorrect=答错数；Δq=0 且 Δu=0 时不可下结论。

## 4 视频进度
- 前端仅在整数秒落在 10 的倍数时上报 finishRate，增量固定 10 秒；
- 服务端是后写覆盖：SPA 自带上报在高倍速下跳步且滞后，会盖掉我们写入的高值；
- 正确顺序：播完 -> 静默 2.5s -> 回读服务端实际值 -> 逐级 +10 -> finish -> 回读复核；
- 倍速：rate=3/4 稳定，rate>=5 时 SPA 上报链跳步断链；rate=8 每次推进 2.0s 不触发防快进护栏；
- 实测高倍速下多数视频需要第二轮补齐（平台后写覆盖会盖掉高值）。

## 5 考试（最反直觉的一段）
- 键 = 考生记录 id（records[i].id，不是 questionId），值 = 选项字母；
- body 必须是扁平 map（数组体会被服务端 JSON parse error 拒绝）；
- 提交按钮文字是「提 交」，中间有空格（antd 对双汉字按钮自动插空格）；
- 批量构造字典 + 直接调 API 会让服务端判分一直为 0；
- **逐题真实点击 radio + 平台自身提交按钮 -> 一次通过服务端判分并回读到结果**（具体成绩不保留）；
- 结果/证书查询：GET /jcedutec/h5/queryCertificate -> cert 路径；图片在 api/jeecg-boot/temp/<file>。

## 6 顺带发现的平台越权（只报告，不使用）
- 学生账号可访问 /students/certIssue 与 /jcedutec/certReexamine/{add,edit,delete}；
- 该接口可写证书编号/颁发机构/有效期等机构签发信息，应限制为管理端角色。