/**
 * 阶段契约测试：s0~s9 的顺序、门禁与否决权。
 *
 * @module test/phases
 */
import { PHASES, STATUS, getPhase, evaluatePhases } from "../lib/phases.mjs";

let checks = 0;
function ok(cond, msg) {
  checks++;
  if (!cond) {
    console.error("FAIL: " + msg);
    process.exitCode = 1;
  }
}

// —— 结构 ——
ok(PHASES.length === 10, "阶段链应有 10 段");
ok(PHASES[0].id === "s0" && PHASES[9].id === "s9", "首尾应为 s0 / s9");
ok(PHASES.every((p, i) => p.id === "s" + i), "阶段 id 应连续 s0..s9");
ok(PHASES.every((p) => Array.isArray(p.requires) && Array.isArray(p.produces)), "每段都要有 requires/produces");
ok(PHASES.every((p) => typeof p.verdict === "string" && p.verdict.length > 0), "每段都要有裁决信号");
ok(PHASES.filter((p) => p.skippable).length === 1, "只有一段允许跳过");
ok(PHASES.find((p) => p.skippable).id === "s8", "可跳过的是 s8 视频支线");
ok(getPhase("s7") && getPhase("s7").name.indexOf("回读") >= 0, "s7 是回读校验");
ok(getPhase("nope") === null, "查不到该阶段应返回 null");

// —— 顺序门禁 ——
const empty = evaluatePhases({});
ok(empty.phases[0].status === STATUS.READY, "空状态下 s0 应可执行");
ok(empty.phases[1].status === STATUS.BLOCKED, "s1 必须等 s0");
ok(empty.next === "s0", "下一步应是 s0");

const s0 = evaluatePhases({ doctor: true });
ok(s0.phases[1].status === STATUS.READY, "s0 完成后 s1 可执行");
ok(s0.phases[2].status === STATUS.BLOCKED, "s2 仍被 s1 挡着");

// —— 失败即阻断 ——
const s0bad = evaluatePhases({ doctor: false });
ok(s0bad.phases[0].status === STATUS.BLOCKED, "s0 失败应标 blocked");
ok(s0bad.blocked.indexOf("s0") >= 0, "s0 失败应进 blocked 列表");
ok(s0bad.next === null, "s0 失败时不应给下一步");

// —— 回读握否决权 ——
const noVerify = evaluatePhases({ doctor: true, session: true, detected: true, recipe: true, bank: true, answered: true, submitted: true });
ok(noVerify.phases[7].id === "s7", "s7 是回读段");
ok(noVerify.phases[7].status === STATUS.READY, "s7 应可执行");
ok(noVerify.phases[8].id === "s8", "s8 是视频支线");
ok(noVerify.phases[8].status === STATUS.READY, "s8 只依赖 s4，应可执行（可跳过分支）");

const verifyFail = evaluatePhases({ doctor: true, session: true, detected: true, recipe: true, bank: true, answered: true, submitted: true, verified: false, progress: true });
ok(verifyFail.phases[9].id === "s9", "s9 是归档段");
ok(verifyFail.phases[9].status === STATUS.BLOCKED, "回读失败时 s9 必须被阻断");
ok(verifyFail.phases[9].reason.indexOf("回读失败") >= 0, "阻断原因要写明是回读失败");

const verifySoft = evaluatePhases({ doctor: true, session: true, detected: true, recipe: true, bank: true, answered: true, submitted: true, verified: "needsReview" });
ok(verifySoft.phases[9].status === STATUS.BLOCKED, "needsReview 也不许归档为成功");
ok(verifySoft.warnings.length > 0, "needsReview 必须产生告警");

// —— 全闭环 ——
const full = evaluatePhases({
  doctor: true, session: true, detected: true, recipe: true, bank: true,
  answered: true, submitted: true, verified: true, progress: true, archived: true
});
ok(full.allDone === true, "全链完成后 allDone 应为 true");
ok(full.verdict.indexOf("闭环") >= 0, "闭环结论要写明");
ok(full.next === null, "全部完成后没有下一步");

// —— v2：已知平台直连模式（s2/s3 显式跳过，而不是假装「没做」）——
const known = evaluatePhases({ doctor: true, session: true }, { mode: "known", platform: "example" });
ok(known.phases[2].status === STATUS.SKIPPED, "known 模式下 s2 应显式跳过");
ok(known.phases[3].status === STATUS.SKIPPED, "known 模式下 s3 应显式跳过");
ok(known.phases[2].reason.indexOf("未做侦测") >= 0, "跳过原因要标明未做侦测");
ok(known.phases[4].status === STATUS.READY, "known 模式下 s4 应可执行");
ok(known.mode === "known" && known.platform === "example", "评估结果要带回模式与平台");

// —— v2：重做策略（不必整链重跑）——
const failS7 = evaluatePhases({
  doctor: true, session: true, detected: true, recipe: true, bank: true,
  answered: true, submitted: true, verified: false
});
ok(failS7.retryFrom === "s6", "s7 失败应从 s6 重做（不用重抽题重作答）");
ok(failS7.phases[7].status === STATUS.BLOCKED, "s7 失败应阻断后续");
ok(failS7.blockedAt === "s7", "被阻断的阶段应单独报出");
ok(failS7.next === null, "主链被阻断时 next 应为空（支线不算下一步）");
ok(failS7.nextAction.indexOf("从 s6 重做") >= 0, "下一步应带重做起点");
ok(failS7.phases[7].reason.indexOf("从 s6 重做") >= 0, "失败原因要给出重做起点");
ok(getPhase("s7").retryFrom === "s6", "s7 的 retryFrom 应为 s6");
ok(getPhase("s9").retryFrom === "s7", "s9 的 retryFrom 应为 s7");

// —— v2：可执行的下一步 ——
const fresh = evaluatePhases({});
ok(fresh.nextAction && fresh.nextAction.indexOf("doctor") >= 0, "空状态下下一步应是 doctor");
ok(getPhase("s5").nextAction.indexOf("真实点击") >= 0, "s5 的下一步要强调真实点击");

console.log("phase tests: OK (" + checks + " checks)");
