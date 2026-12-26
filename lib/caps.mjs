/**
 * 能力等级（Capability Levels）与能力项（Capability Items）定义。
 *
 * 设计意图：不同学校/平台的接口、鉴权、是否可写回、是否给判分反馈差异极大，
 * 无法用一套「万能脚本」覆盖。解法是「能力声明 + 最小契约」：
 *   - 适配器声明自己支持到哪一级（LEVELS），框架据此决定 UI 展示与可执行动作；
 *   - 没实现的能力显式声明为 false，绝不做「假成功」。
 *
 * @module lib/caps
 */

/**
 * 能力等级定义。等级是单调的：实现更高等级必然实现更低等级。
 * @type {{id:string,name:string,desc:string,needs:string[]}[]}
 */
export const LEVELS = [
  {
    id: "L0",
    name: "只读速刷",
    desc: "抽取题面与答案，仅在本地练习，不写回平台",
    needs: []
  },
  {
    id: "L1",
    name: "带落库速刷",
    desc: "逐题提交练习，练习状态计入平台学情",
    needs: ["write-back"]
  },
  {
    id: "L2",
    name: "进度闭环",
    desc: "推进学习进度并回读校验",
    needs: ["write-back", "progress-read"]
  },
  {
    id: "L3",
    name: "考试闭环",
    desc: "交互式作答考试并回读成绩",
    needs: ["write-back", "exam-read"]
  }
];

/**
 * 能力项清单：适配器的 capabilities.json 用这些 key 声明支持情况。
 * @type {{key:string,label:string}[]}
 */
export const CAPS = [
  { key: "login", label: "登录/会话复用" },
  { key: "scan-login", label: "扫码登录" },
  { key: "captcha", label: "图形验证码" },
  { key: "bank-fetch", label: "题库抽取" },
  { key: "write-back", label: "练习写回" },
  { key: "grade-feedback", label: "服务端判分反馈" },
  { key: "progress-read", label: "学习进度回读" },
  { key: "progress-write", label: "学习进度推进" },
  { key: "exam-read", label: "考试作答/成绩回读" },
  { key: "certificate", label: "证书/结业材料" }
];

/**
 * 根据能力声明推算该适配器达到的最高等级。
 * @param {Record<string, boolean>|undefined} caps 能力声明
 * @returns {"L0"|"L1"|"L2"|"L3"} 能力等级
 */
export function levelOf(caps) {
  const has = (k) => Boolean(caps && caps[k]);
  if (has("exam-read")) return "L3";
  if (has("progress-write") && has("progress-read")) return "L2";
  if (has("write-back")) return "L1";
  return "L0";
}
