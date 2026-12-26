/**
 * ① 侦测：给每个配方打分。
 *
 * 打分只看**证据**，不看猜测：host、接口路径前缀、存储键名、页面全局变量、请求头特征。
 * 证据越硬权重越高；出现互相冲突的证据要减分。
 *
 * @module lib/detect
 */

/**
 * 泛化后缀：几乎所有高校站点都匹配，**不能当识别证据**。
 * 教训：写死 §.edu.cn§ 会让任何学校站点都被认成某个具体平台。
 */
export const GENERIC_SUFFIXES = [".edu.cn", ".ac.cn", ".com", ".cn", ".net", ".org", ".edu", ".gov.cn"];

/** 证据权重。 */
export const WEIGHTS = {
  hostExact: 5,
  hostSuffix: 4,
  storageKey: 4,
  pathPrefix: 3,
  global: 2,
  header: 1
};

/**
 * 从 URL 里取 host。
 * @param {string} url 地址
 * @returns {string} host（小写）
 */
export function hostOf(url) {
  const s = String(url || "");
  const m = s.match(/^[a-z]+:\/\/([^/:?#]+)/i);
  return m ? m[1].toLowerCase() : s.toLowerCase();
}

/**
 * 从 URL 里取路径。
 * @param {string} url 地址
 * @returns {string} 路径
 */
export function pathOf(url) {
  const s = String(url || "");
  const m = s.match(/^[a-z]+:\/\/[^/]+(\/[^?#]*)/i);
  return m ? m[1] : "";
}

/**
 * 侦测：把证据与配方库比对，输出按分数排序的候选。
 * @param {{url?:string,host?:string,path?:string,apiPaths?:string[],storageKeys?:string[],globals?:string[],headers?:object}} evidence 证据
 * @param {object[]} recipes 配方列表
 * @returns {Array<{id:string,name:string,score:number,reasons:string[],conflicts:string[]}>} 候选（按分降序）
 */
export function detect(evidence, recipes) {
  const ev = evidence || {};
  const host = String(ev.host || hostOf(ev.url) || "").toLowerCase();
  const paths = [];
  // 没显式给路径时，从 URL 里推出来（不然 URL 证据只用到 host，浪费一半）
  const urlPath = ev.path || (ev.url ? pathOf(ev.url) : "");
  if (urlPath) paths.push(String(urlPath));
  if (ev.apiPaths) for (const p of ev.apiPaths) paths.push(String(p));
  const keys = ev.storageKeys || [];
  const globals = ev.globals || [];
  const headers = ev.headers || {};

  const scored = [];
  for (const r of recipes || []) {
    const e = r.evidence || {};
    let score = 0;
    const reasons = [];
    const conflicts = [];

    const hosts = e.hosts || [];
    const suffixes = e.hostSuffixes || [];
    if (host) {
      if (hosts.some((h) => String(h).toLowerCase() === host)) {
        score += WEIGHTS.hostExact;
        reasons.push("host 完全匹配 " + host);
      } else if (suffixes.some((s) => host.endsWith(String(s).toLowerCase()))) {
        const weak = suffixes.find((s) => host.endsWith(String(s).toLowerCase()) && GENERIC_SUFFIXES.indexOf(String(s).toLowerCase()) >= 0);
        if (!weak) {
          score += WEIGHTS.hostSuffix;
          reasons.push("host 后缀匹配 " + host);
        } else {
          conflicts.push("泛化后缀 " + weak + " 不作为识别证据");
        }
      }
    }

    for (const p of paths) {
      const hit = (e.pathPrefixes || []).find((pre) => p.indexOf(pre) >= 0 || p.lastIndexOf(pre, 0) === 0);
      if (hit) {
        score += WEIGHTS.pathPrefix;
        reasons.push("路径前缀命中 " + hit);
        break;
      }
    }

    for (const k of keys) {
      const hit = (e.storageKeys || []).find((sk) => sk === k);
      if (hit) {
        score += WEIGHTS.storageKey;
        reasons.push("存储键命中 " + hit);
        break;
      }
    }

    for (const g of globals) {
      const hit = (e.globals || []).find((sg) => String(g).indexOf(sg) >= 0 || String(sg).indexOf(String(g)) >= 0);
      if (hit) {
        score += WEIGHTS.global;
        reasons.push("全局变量命中 " + hit);
        break;
      }
    }

    for (const h of Object.keys(headers)) {
      const want = (e.headers || {})[h];
      if (want !== undefined && String(want) === String(headers[h])) {
        score += WEIGHTS.header;
        reasons.push("请求头特征 " + h + ": " + headers[h]);
        break;
      }
    }

    scored.push({ id: r.id, name: r.name, score: score, reasons: reasons, conflicts: conflicts, _recipe: r });
  }

  // 冲突消解：更强的证据指向别的配方时，本配方减 1 分
  const strong = scored.filter((s) => s.score >= WEIGHTS.storageKey);
  if (strong.length > 1) {
    const best = strong.reduce((a, b) => (a.score > b.score ? a : b));
    for (const s of scored) {
      if (s !== best && s.score > 0 && s.score < best.score) {
        s.conflicts.push("更强的证据指向 " + best.id);
        s.score -= 1;
      }
    }
  }
  for (const s of scored) {
    if (s.score === 0) s.conflicts.push("未命中任何证据");
  }

  return scored.sort((a, b) => b.score - a.score);
}