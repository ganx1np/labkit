# 智慧树 踩坑笔记（哪里会骗你）

> 全部来自实战留痕（workspace/zhihuishu/）。

## 1. 两个 API 域，别搞混

~~~text
试卷 / 考试   https://taurusexam-api.zhihuishu.com/taurusExam/gateway/t/v1/
作答 / 答案   https://studentexam-api.zhihuishu.com/studentExam/gateway/t/v1/answer/
前端页面      https://onlineexamh5new.zhihuishu.com
~~~

## 2. 落库接口就是页面自己调的那个

`answer/saveStudentAnswer`，逐题保存。实测逐题调用**全部返回 200**，
响应形如 `{ status: "200", msg: "请求成功", rt: { statu: "1" } }`。

## 3. 首选「点页面」而不是「构造请求」

实战用的是：点真实 radio / checkbox → **页面自己发 saveStudentAnswer**。
这样平台的前端一致性校验会一起跑（题目是否已答、是否重复提交等）。
适配器里的 `submitAnswer()` 走的是同一接口，适合无浏览器环境的批量补写；
有浏览器时，**优先用点页面**。

## 4. 校验金标准：刷新页面读服务端恢复的选中态

不要只看接口返回 200。**刷新页面，看平台把我们选的答案恢复出来**，
再与答案表逐题比对——这是唯一可信的裁决信号。

## 5. 人机验证必须交还用户

扫码登录 + 图形验证码。适配器的 `login()` 只做会话复用，
拿不到会话就 `ctx.human(...)` 把控制权交回给人。

## 6. 题型与分值

`type` 是中文题型（单选 / 多选 / 判断），分值在 `answer_fields.questionScore`。
试卷里**没有答案字段**，答案要靠权威检索优先、教材语境兜底，逐题标置信度与依据。

## 7. 成绩不即时出

需老师批改后发放。所以 `readExam()` 返回 pending——平台不给分就不编分。
