/**
 * 适配器模板：照抄这个去适配一个新平台。
 *
 * 契约见 docs/ADAPTER-CONTRACT.md；题目格式见 docs/BANK-SCHEMA.md。
 *
 * 三个必需函数：login / fetchBank / verify
 * 可选函数（决定能力等级）：submitAnswer / readProgress / pushProgress / readExam
 *
 * ctx 里有什么：
 *   ctx.log(msg)        写一行进度（会被 record 模式录进素材）
 *   ctx.human(reason)   需要扫码/验证码时交还控制权
 *   ctx.sessionPath     会话落盘位置
 *   ctx.state           已加载的 storage_state
 *   ctx.engine          答案引擎 answer({stem, options, kind})
 *   ctx.config          该平台的配置节
 *
 * @module adapters/_template/adapter
 */

/**
 * 登录与会话复用。
 * @param {object} ctx 上下文
 * @returns {Promise<{ok:boolean, sessionPath?:string}>}
 */
export async function login(ctx) {
  // 1) 优先复用已有会话（ctx.state 已经有就直接用）
  // 2) 需要扫码 / 验证码 / 授权时：await ctx.human("请用手机扫码登录")
  // 3) 会话落盘到 ctx.sessionPath
  throw new Error("适配器未实现 login：请补这个平台的登录与会话落盘逻辑");
}

/**
 * 抽题。
 *
 * 返回 { questions: [...], meta: {...} }，题目结构见 docs/BANK-SCHEMA.md：
 *   { id, kind: "single|multi|judge|blank", stem, options: [...],
 *     answer, source, evidence, confidence }
 *
 * 抓题顺序：**接口优先，DOM 次之**。
 * 音视频地址要取自接口响应，不要从 DOM 里抠（实战踩过）。
 *
 * @param {object} ctx 上下文
 * @returns {Promise<{questions:object[], meta:object}>}
 */
export async function fetchBank(ctx) {
  throw new Error("适配器未实现 fetchBank：请补这个平台的题面抓取逻辑");
}

/**
 * 回读平台状态并给出不一致清单。**这是唯一的裁决者。**
 *
 * 返回 { ok, mismatches, detail }；
 * 拿不到回读信号时返回 ok:false 并说明原因——只给建议，不下结论。
 *
 * @param {object} ctx 上下文
 * @returns {Promise<{ok:boolean, mismatches:object[], detail:object}>}
 */
export async function verify(ctx) {
  throw new Error("适配器未实现 verify：请补这个平台的状态回读逻辑");
}

/**
 * 可选：实现它，能力等级才能到 L1（带落库速刷）。
 * 服务端判分反馈是入库的第二道闸门，务必把 serverFeedback 带回。
 * @param {object} ctx 上下文
 * @param {{questionId:string, answer:string, kind?:string}} item 待提交项
 * @returns {Promise<{ok:boolean, serverFeedback:object}>}
 */
// export async function submitAnswer(ctx, item) {
//   const res = await request(ctx, "POST", "/some/submit", { id: item.questionId, option: item.answer });
//   return { ok: Boolean(res && res.success !== false), serverFeedback: res };
// }