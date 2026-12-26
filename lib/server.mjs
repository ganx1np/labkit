/**
 * 本地端口（HTTP 服务）：让没有 AI 的电脑也能用，也让有 AI 的电脑接入自己的 Key。
 *
 * 路由：
 *   GET  /                       人类可读的接口说明页（public/index.html）
 *   GET  /health                 健康检查 + 引擎状态（绝不回显 Key）
 *   GET  /engine                 当前引擎配置
 *   POST /engine                 切换引擎 / 注入 baseUrl+apiKey+model（Key 只在内存）
 *   POST /answer                 核心：给一道题，返回答案 + 置信度 + 依据
 *   POST /v1/chat/completions    OpenAI 兼容透传（把本机当模型网关）
 *
 * 安全：默认只绑 127.0.0.1；对外暴露时必须配 token；Key 不落盘、不写日志、不回显。
 *
 * @module lib/server
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createLookupEngine, createByokEngine, createHybridEngine } from "./engine.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));

/**
 * 去掉结尾的斜杠（避免写成正则，省得转义出错）。
 * @param {string} s 原始地址
 * @returns {string} 去掉尾部斜杠后的地址
 */
function trimSlash(s) {
  let out = String(s || "");
  while (out.endsWith("/")) out = out.slice(0, -1);
  return out;
}

/**
 * 解码请求体。
 *
 * 为什么需要这一步：Windows PowerShell 5.1 的 Invoke-RestMethod 默认用系统 ANSI
 * 编码（本机是 936 / GBK）发请求体，中文题干会变成乱码，服务端按 UTF-8 解出来
 * 就是一堆替换字符，检索必然落空。
 *
 * 解码策略：
 *   1. Content-Type 里有 charset -> 严格按它解码；
 *   2. 否则先按 UTF-8 解，出现 U+FFFD 替换字符 -> 判定为非 UTF-8，改用 GBK 重解。
 *
 * @param {Buffer} buf 原始字节
 * @param {string} contentType Content-Type 头
 * @returns {string} 文本
 */
function decodeBody(buf, contentType) {
  const cs = /charset=([\w-]+)/i.exec(contentType || "");
  if (cs) {
    try {
      return new TextDecoder(cs[1].toLowerCase()).decode(buf);
    } catch (e) {
      // 未知编码，继续走自动判定
    }
  }
  const utf8 = new TextDecoder("utf-8", { fatal: false }).decode(buf);
  if (utf8.indexOf("\uFFFD") >= 0) {
    try {
      return new TextDecoder("gbk").decode(buf);
    } catch (e) {
      return utf8;
    }
  }
  return utf8;
}

/**
 * 读取请求体（上限 1MB）。
 * @param {http.IncomingMessage} req 请求
 * @returns {Promise<string>} 已解码的文本体
 */
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > 1024 * 1024) {
        reject(new Error("payload too large"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      resolve(decodeBody(Buffer.concat(chunks), req.headers["content-type"] || ""));
    });
    req.on("error", reject);
  });
}

/**
 * 发送 JSON 响应。
 * @param {http.ServerResponse} res 响应
 * @param {number} code HTTP 状态码
 * @param {object} obj 响应体
 */
function json(res, code, obj) {
  const body = JSON.stringify(obj, null, 2);
  res.writeHead(code, {
    "content-type": "application/json; charset=utf-8",
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "content-type, authorization",
    "access-control-allow-methods": "GET, POST, OPTIONS"
  });
  res.end(body);
}

/**
 * 启动本地服务。
 * @param {{bank:object, port?:number, host?:string, token?:string, mode?:string,
 *         baseUrl?:string, apiKey?:string, model?:string}} cfg 配置
 * @returns {Promise<{server:http.Server, port:number, describe:Function}>}
 */
export function startServer(cfg) {
  // 注意：port=0 是合法值（临时端口），不能用 || 兜底，否则会被吞成默认端口
  const wantPort = (cfg.port === undefined || cfg.port === null) ? 8787 : cfg.port;
  let actualPort = wantPort;
  const state = {
    mode: cfg.mode || "lookup",
    baseUrl: cfg.baseUrl || null,
    apiKey: cfg.apiKey || null,
    model: cfg.model || null,
    protocol: cfg.protocol || "auto",
    bank: cfg.bank
  };

  const build = () => {
    const lookupE = createLookupEngine(state.bank);
    const byokE = createByokEngine({
      baseUrl: state.baseUrl, apiKey: state.apiKey, model: state.model,
      protocol: state.protocol, bank: state.bank
    });
    if (state.mode === "byok") return byokE;
    if (state.mode === "hybrid") return createHybridEngine({ bank: state.bank, byok: byokE });
    return lookupE;
  };

  const describe = () => Object.assign(build().describe(), {
    port: actualPort,
    host: cfg.host || "127.0.0.1",
    tokenRequired: Boolean(cfg.token),
    protocol: state.protocol,
    // 只报「有没有 Key」，绝不报 Key 本身
    keyPresent: Boolean(state.apiKey),
    keyPolicy: "仅内存，不落盘、不回显"
  });

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    if (req.method === "OPTIONS") { json(res, 200, { ok: true }); return; }

    if (cfg.token) {
      const h = String(req.headers["authorization"] || "");
      const bearer = h.indexOf("Bearer ") === 0 ? h.slice(7) : "";
      const q = url.searchParams.get("token") || "";
      if (bearer !== cfg.token && q !== cfg.token) {
        json(res, 401, { error: "需要访问令牌：Authorization: Bearer <token> 或 ?token=" });
        return;
      }
    }

    try {
      if (req.method === "GET" && url.pathname === "/") {
        const html = fs.readFileSync(path.join(HERE, "..", "public", "index.html"), "utf8");
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(html);
        return;
      }
      if (req.method === "GET" && (url.pathname === "/health" || url.pathname === "/engine")) {
        json(res, 200, describe());
        return;
      }
      if (req.method === "POST" && url.pathname === "/engine") {
        const body = JSON.parse((await readBody(req)) || "{}");
        if (body.mode) state.mode = body.mode;
        if (body.baseUrl !== undefined) state.baseUrl = body.baseUrl;
        if (body.apiKey !== undefined && body.apiKey !== null) state.apiKey = String(body.apiKey);
        if (body.model !== undefined) state.model = body.model;
        if (body.protocol !== undefined) state.protocol = String(body.protocol);
        json(res, 200, describe());
        return;
      }
      if (req.method === "POST" && url.pathname === "/answer") {
        const body = JSON.parse((await readBody(req)) || "{}");
        const engine = build();
        const out = await engine.answer({
          stem: body.stem,
          options: body.options || [],
          kind: body.kind,
          questionId: body.questionId
        });
        json(res, 200, out);
        return;
      }
      if (req.method === "POST" && url.pathname === "/v1/chat/completions") {
        if (!state.baseUrl || !state.apiKey) {
          json(res, 400, { error: "未配置 AI：先 POST /engine 注入 baseUrl 与 apiKey" });
          return;
        }
        const raw = await readBody(req);
        if (state.protocol === "anthropic") {
          // 上游是 Anthropic 风格：把 OpenAI 风格请求翻过去，再把响应翻回来，
          // 这样任何 OpenAI 兼容客户端都能对接一个 Anthropic 风格的模型端点。
          let body;
          try { body = JSON.parse(raw || "{}"); } catch (e) { body = {}; }
          const upstream = await fetch(trimSlash(state.baseUrl) + "/messages", {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "authorization": "Bearer " + state.apiKey,
              "x-api-key": state.apiKey,
              "anthropic-version": "2023-06-01"
            },
            body: JSON.stringify({
              model: body.model || state.model || "MiniMax-M3.1-Flash",
              max_tokens: body.max_tokens || 2048,
              messages: Array.isArray(body.messages)
                ? body.messages.map((m) => ({ role: m.role, content: m.content }))
                : []
            })
          });
          const j = await upstream.json().catch(() => ({}));
          const text = (Array.isArray(j.content) ? j.content : [])
            .filter((b) => b && b.type === "text")
            .map((b) => b.text)
            .join("");
          res.writeHead(upstream.status, { "content-type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({
            id: j.id || "classcope",
            object: "chat.completion",
            created: Date.now(),
            model: j.model || body.model || state.model,
            choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: "stop" }],
            usage: j.usage || null
          }));
          return;
        }
        const upstream = await fetch(trimSlash(state.baseUrl) + "/chat/completions", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "authorization": "Bearer " + state.apiKey
          },
          body: raw
        });
        const txt = await upstream.text();
        res.writeHead(upstream.status, { "content-type": "application/json; charset=utf-8" });
        res.end(txt);
        return;
      }
      json(res, 404, {
        error: "not found",
        routes: ["GET /", "GET /health", "POST /engine", "POST /answer", "POST /v1/chat/completions"]
      });
    } catch (e) {
      json(res, 500, { error: String((e && e.message) || e) });
    }
  });

  return new Promise((resolve) => {
    server.listen(wantPort, cfg.host || "127.0.0.1", () => {
      actualPort = server.address().port;
      resolve({ server, port: actualPort, describe });
    });
  });
}
