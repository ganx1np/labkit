/**
 * s0~s9 操作阶段契约（v2）。
 *
 * 把「操作秩序」从文档里的描述变成**可校验的数据**：
 * 每个阶段都有明确的前置条件、产出物、裁决信号与可跳过性；
 * 顺序固定，不允许跳段执行。
 *
 * v2 相对 v1 的三处改善（都来自真实痛点）：
 *
 *   1. **已知平台直连模式**（mode: "known"）：
 *      三场实战里 s2 侦测 / s3 检查本来就是空的——因为平台已知。
 *      v1 只能让它们显示「阻断」，看起来像缺东西；
 *      v2 让它们**显式跳过**并标注「已知平台，未做侦测」，
 *      记录里就不会把「没做」和「漏做」混为一谈。
 *
 *   2. **重做策略**（retryFrom）：
 *      早期实战曾出现批量构造提交字典后交卷判分一直为 0 的情况——那种情况不该重抽题重作答，
 *      只需要重做 s6 落库并重做 s7 回读。
 *      v2 给每个阶段声明「失败后从哪一段重做」，避免整链重跑。
 *
 *   3. **可执行的下一步**（nextAction）：
 *      阻断时直接给出该敲的命令，而不是只说「前置未完成」。
 *
 * 与三场实战留痕（A~F / zh_00~zh_32 / 视频支线）的对应关系见 docs/PHASES.md。
 *
 * @module lib/phases
 */

/** 阶段状态。 */
export const STATUS = {
  DONE: "done",
  READY: "ready",
  BLOCKED: "blocked",
  SKIPPED: "skipped"
};

/** 阶段分组。 */
export const GROUPS = {
  pre: ["s0", "s1", "s2", "s3"],
  core: ["s4", "s5", "s6", "s7"],
  post: ["s8", "s9"]
};

/**
 * 阶段链。顺序即执行顺序，不可重排。
 * @type {Array<object>}
 */
export const PHASES = [
  {
    id: "s0", name: "环境自检", group: "pre",
    purpose: "四层体检：运行时 / 浏览器 / 登录态 / 平台可达",
    requires: [], produces: ["doctor.report"], skippable: false, stateKey: "doctor",
    verdict: "FAIL = 0 才允许进入 s1（WARN 可继续但要在记录里留痕）",
    nextAction: "classcope doctor --skip-network",
    retryFrom: "s0"
  },
  {
    id: "s1", name: "会话建立", group: "pre",
    purpose: "建立或复用平台会话；扫码 / 验证码 / 授权交还用户",
    requires: ["s0"], produces: ["storage_state", "sessionPath"], skippable: false, stateKey: "session",
    verdict: "会话可用（探活拿到业务响应，而不是 401/403）",
    nextAction: "classcope capture --live：你在浏览器里手动登录（扫码/验证码交还用户），后续命令复用同一会话",
    retryFrom: "s1"
  },
  {
    id: "s2", name: "平台侦测", group: "pre",
    purpose: "用证据给配方库打分，排出候选平台",
    requires: ["s1"], produces: ["detect.ranked"], skippable: false, stateKey: "detected",
    verdict: "最高分候选 > 0，且命中理由不为空（泛化后缀不算证据）",
    nextAction: "classcope detect --url <地址> --storage-key <键名>",
    retryFrom: "s2"
  },
  {
    id: "s3", name: "配方检查", group: "pre",
    purpose: "逐个探测候选配方的端点，区分「没登录」与「端点不存在」",
    requires: ["s2"], produces: ["probe.checks"], skippable: false, stateKey: "recipe",
    verdict: "至少一个候选返回 ok 或 needsAuth（401/403 = 配方对，只是没会话）",
    nextAction: "classcope check <recipe> --base-url <站点>",
    retryFrom: "s3"
  },
  {
    id: "s4", name: "题面抽取", group: "core",
    purpose: "抽题面：接口 JSON 优先，DOM 兜底；音视频地址取自接口响应",
    requires: ["s3"], produces: ["bank.questions"], skippable: false, stateKey: "bank",
    verdict: "题目数 > 0 且题干非空",
    nextAction: "classcope exam <platform> 的 s4 阶段抽题面（离线演练：--driver fixture --fixture <演练数据>）",
    retryFrom: "s4"
  },
  {
    id: "s5", name: "作答写入", group: "core",
    purpose: "**让页面自己写状态**：点 radio / checkbox、键入富文本、填填空槽",
    requires: ["s4"], produces: ["page.state"], skippable: false, stateKey: "answered",
    verdict: "页面态与答案表逐题一致（这一步不做，后面全是假的）",
    nextAction: "逐题真实点击页面控件；不要构造提交体",
    retryFrom: "s5"
  },
  {
    id: "s6", name: "落库提交", group: "core",
    purpose: "先暂存 → 再提交 → 处理二次确认弹窗",
    requires: ["s5"], produces: ["server.stored"], skippable: false, stateKey: "submitted",
    verdict: "落库响应成功。注意：**返回 200 不等于已判分**（限流会吃掉响应）",
    nextAction: "点平台自己的提交按钮，并处理二次确认弹窗",
    retryFrom: "s6"
  },
  {
    id: "s7", name: "回读校验", group: "core",
    purpose: "刷新读服务端恢复态 / 判分接口 / 成绩接口",
    requires: ["s6"], produces: ["verify.mismatches"], skippable: false, stateKey: "verified",
    verdict: "mismatches 为空；拿不到回读信号就降级为 needsReview，不下结论",
    nextAction: "刷新页面读服务端恢复的选中态，与答案表逐题比对",
    retryFrom: "s6"
  },
  {
    id: "s8", name: "进度闭环", group: "post", branch: "video",
    purpose: "视频支线：心跳上报 + 显式 finish + 回读复核",
    requires: ["s4"], produces: ["progress.state"], skippable: true, stateKey: "progress",
    verdict: "回读值与目标一致；写入成功 ≠ 状态成立",
    nextAction: "按 docs/VIDEO-DRILL.md：播完 → 静默 2.5s → 回读 → 逐级 +10 → finish → 回读复核",
    retryFrom: "s8"
  },
  {
    id: "s9", name: "交付归档", group: "post",
    purpose: "留痕归档：脱敏截图 / 请求响应 / 计时 / 题库入库三道闸门",
    requires: ["s7"], produces: ["archive.bundle", "bank.ingested"], skippable: false, stateKey: "archived",
    verdict: "归档完整，入库数据过了双路一致性 / 判分反馈 / 留痕三道闸门",
    nextAction: "classcope exam <platform> 的 s9 归档（报告即归档包）；入库前过三道闸门",
    retryFrom: "s7"
  }
];

/**
 * 状态键 -> 阶段 id。
 * @type {Record<string, string>}
 */
export const STATE_KEYS = PHASES.reduce((m, p) => { m[p.stateKey] = p.id; return m; }, {});

/**
 * 取某个阶段。
 * @param {string} id 阶段 id（如 s7）
 * @returns {object|null} 阶段
 */
export function getPhase(id) {
  return PHASES.find((p) => p.id === id) || null;
}

/**
 * 评估阶段链。
 *
 * 状态键取值约定：
 *   true            已完成且裁决通过
 *   false           已尝试但**失败**（会阻断后续）
 *   "needsReview"   拿不到裁决信号，只能给建议（不阻断，但必须标注）
 *   undefined       尚未开始
 *
 * @param {object} [state] 状态快照
 * @param {{mode?:string, platform?:string}} [opts] mode="known" 时跳过 s2/s3（已知平台直连）
 * @returns {object} 评估结果
 */
export function evaluatePhases(state, opts) {
  const st = state || {};
  const o = opts || {};
  const mode = o.mode || st.mode || "auto";
  const platform = o.platform || st.platform || "";
  const knownSkip = mode === "known" && Boolean(platform);

  const done = new Set();
  const blocked = [];
  const warnings = [];
  const rows = [];

  for (const p of PHASES) {
    const v = st[p.stateKey];
    const isSkippableKnown = knownSkip && (p.id === "s2" || p.id === "s3");
    const unmet = p.requires.filter((r) => {
      const rp = getPhase(r);
      if (rp && rp.skippable && st[rp.stateKey] === undefined) return false;
      return !done.has(r);
    });
    let status;
    let reason = "";

    if (isSkippableKnown) {
      status = STATUS.SKIPPED;
      reason = "已知平台「" + platform + "」直连：跳过侦测与检查（记录里会标明未做侦测）";
      done.add(p.id);
    } else if (v === true) {
      status = STATUS.DONE;
      done.add(p.id);
    } else if (v === false) {
      status = STATUS.BLOCKED;
      blocked.push(p.id);
      reason = "本阶段裁决失败：" + p.verdict + "｜从 " + p.retryFrom + " 重做即可，不必整链重跑";
    } else if (unmet.length) {
      status = STATUS.BLOCKED;
      blocked.push(p.id);
      reason = "前置未完成：" + unmet.join(", ");
    } else {
      status = STATUS.READY;
      reason = p.verdict;
    }

    // 回读握否决权：s7 没通过，s9 不许归档为成功
    if (p.id === "s9" && st.verified !== true && st.verified !== undefined) {
      status = STATUS.BLOCKED;
      if (blocked.indexOf(p.id) < 0) blocked.push(p.id);
      reason = st.verified === false
        ? "回读失败：不得归档为成功（写入成功 ≠ 状态成立）｜从 s7 重做回读"
        : "回读只有 needsReview：归档必须标注「未验证」，不得声称已完成";
    }
    if (st[p.stateKey] === "needsReview") {
      warnings.push(p.id + " 只有建议，没有裁决信号");
    }
    rows.push({
      id: p.id, name: p.name, status: status, reason: reason,
      skippable: p.skippable, branch: p.branch || "main", group: p.group,
      requires: p.requires, produces: p.produces, verdict: p.verdict,
      nextAction: p.nextAction, retryFrom: p.retryFrom
    });
  }

  // 三件事要分清，不能混成一个「下一步」：
  //   pending   = 主链上第一个「还没做完」的阶段（支线不算，否则 s8 会顶掉 s7）
  //   next      = pending 若可执行；被阻断时为 null（此时该修的是 pending）
  //   blockedAt = pending 若被阻断（要修的是它）
  const pendingRow = rows.find((r) => r.branch === "main"
    && r.status !== STATUS.DONE && r.status !== STATUS.SKIPPED);
  const readyRow = pendingRow && pendingRow.status === STATUS.READY ? pendingRow : null;
  const blockedRow = pendingRow && pendingRow.status === STATUS.BLOCKED ? pendingRow : null;
  const mainNext = readyRow ? readyRow.id : null;
  const blockedAt = blockedRow ? blockedRow.id : null;
  const allDone = rows.filter((r) => r.branch === "main")
    .every((r) => r.status === STATUS.DONE || r.status === STATUS.SKIPPED);

  let verdict;
  if (allDone) verdict = "主链已闭环：s0~s7 与 s9 全部裁决通过";
  else if (blocked.length) verdict = "被阻断于 " + blocked.join(", ") + "：先解决前置或裁决失败，不要跳段执行";
  else verdict = "下一步：" + (mainNext || "（无）");

  const retryFrom = blockedRow ? (getPhase(blockedRow.id) || {}).retryFrom || null : null;
  const nextAction = pendingRow
    ? (blockedRow
      ? blockedRow.nextAction + "（从 " + blockedRow.retryFrom + " 重做）"
      : pendingRow.nextAction)
    : null;

  return {
    phases: rows, next: mainNext, blocked: blocked, warnings: warnings,
    verdict: verdict, allDone: allDone, mode: mode, platform: platform,
    blockedAt: blockedAt,
    retryFrom: retryFrom,
    nextAction: nextAction
  };
}
