# 改 GitHub Actions 的 workflow（仓库所有者网页提交）

## 现在是什么状态

**已启用，而且跑绿了。**

| | 位置 | 状态 |
|---|---|---|
| workflow | `.github/workflows/ci.yml` | ✅ 已在远端；2026-12-25 run #4，node 18/20/22 三格全绿 |
| 副本 | `ci/github-actions.yml` | ✅ 已删除（2026-12-25） |

当前 CI：**node 18 / 20 / 22** 三格矩阵 + **零运行时依赖**（不需要 `npm install`），
每格 8 个实质步骤：checkout → setup-node → 零依赖自检 → `doctor --skip-network` →
`probe` → `reverify` → `npm test`（13 个测试文件 / 592 项断言）。

验证：

~~~bash
mcode-tools connector call connector__github__actions_list \
  --args '{"owner":"ganx1np","repo":"classcope","method":"list_workflow_runs"}'
~~~

预期：`list_workflows → total_count: 1`；`list_workflow_runs` 里最新一条
`conclusion: success`；`list_workflow_jobs → total_count: 3`（node 18 / 20 / 22 各一）。

## 为什么改 workflow 仍要你本人来（权限实测）

用来推送的 GitHub App **没有** `.github/workflows/` 的写权限。两条路都实测过：

~~~text
POST https://api.github.com/repos/ganx1np/classcope/git/trees
403 Resource not accessible by integration

PUT https://api.github.com/repos/ganx1np/classcope/contents/.github/workflows/ci.yml
403 Resource not accessible by integration
~~~

GitHub 对 `.github/workflows/` 单独设限：普通 contents 权限写不进去，
需要 workflow 权限（或仓库所有者本人）。

**正确做法只有一条：由你本人（仓库所有者）在 GitHub 网页上提交。**
你是所有者，你的账号有 workflow 权限，网页提交不受那个 App 的限制。

### 为什么不绕

- 用脚本 / 换 App 绕开这个写权限 → 那是在钻平台权限控制的空子，**不做**；
- 改用 Travis / CircleCI → 违背「只用 GitHub」的项目约定，也多一份配置要维护。

> 2026-12-25 实测：网页路线完全走得通 —— 改文件、提交、35 秒跑完三格全绿。

## 怎么改（网页，3 分钟）

1. 直接打开编辑页：
   <https://github.com/ganx1np/classcope/edit/main/.github/workflows/ci.yml>
   （不用再走 Add file → Create new file —— 文件已经在正式位置了）
2. 改内容。**改完先自查**（见下一节），别把 YAML 改坏了再提交。
3. 页面底部 **Commit changes**：
   - 选 **Commit directly to the main branch**（**不要**开 PR —— workflow 在 PR 里不会生效）；
   - commit message 写清楚改了什么。
4. 提交后 10~30 秒看 **Actions** 标签页：node 18 / 20 / 22 **三格都绿**才算成功。

## ⚠️ 第一课：一行 YAML 能让整个 workflow 失效（2026-12-25 实踩）

如果你看到 run **秒红且一个 job 都没有**，多半是 workflow 文件没被解析通过 ——
GitHub **不会**给你一行日志，只报一句 `Invalid workflow file`。

| 现象 | 含义 |
|---|---|
| run 的 `created_at` == `run_started_at` == `updated_at`（秒级相同） | 压根没开跑 |
| `list_workflow_jobs → total_count: 0` | 0 个 job = 文件没解析通过 |

本次实踩的原因：**plain scalar 里出现了 `: `**（冒号+空格）。

~~~yaml
# ❌ 非法：值里有 ": "，YAML 会把它当成 mapping
- name: 零运行时依赖
  run: node -e "console.log('runtime dependencies: 0')"

# ✅ 三种合法写法任选
- name: 零运行时依赖
  run: node --version && echo "runtime dependencies = 0"
- name: 零运行时依赖
  run: 'node -e "console.log('runtime dependencies: 0')"'
- name: 零运行时依赖
  run: |
    node -e "console.log('runtime dependencies: 0')"
~~~

规则（YAML 1.2 block context）：**plain scalar 里不能出现 `: `**；
冒号后面不跟空格（`a:b`）是安全的；引号包裹、块标量（`|`、`>`）也安全。

### 提交前怎么自查（30 秒）

~~~bash
# 1) 本地全量自检（里面有 workflow 语法守卫）
npm test

# 2) 想要真正的 YAML 解析器（runner 上通常自带 PyYAML）
python3 -c "import yaml; yaml.safe_load(open('.github/workflows/ci.yml')); print('YAML_OK')"
~~~

> 为什么不能靠 CI 自己发现？**workflow 坏了就没有任何 job 能跑** —— 死循环。
> 所以这道防线必须放在**提交之前**（本地 `npm test`），
> 这也是仓库里 `test/workflow-yaml.test.mjs` 存在的理由。

---

## 怎么确认 CI 是绿的

~~~bash
# 网页：Actions 标签页 → 看到 ci 工作流 + 一条绿色 run
# 命令行（装了 GitHub CLI 的情况）
gh workflow list
gh run list --limit 5
~~~

也可以让我来查（我用 GitHub 连接器读 Actions 状态）：

~~~bash
mcode-tools connector call connector__github__actions_list \
  --args '{"owner":"ganx1np","repo":"classcope","method":"list_workflows"}'
~~~

## 跑红了先看哪一格

| 现象 | 多半原因 | 怎么办 |
|---|---|---|
| Actions 里根本没有 ci | workflow 文件路径写错（不在 `.github/workflows/` 下） | 挪到 `.github/workflows/ci.yml` 再提交 |
| 出现 `install` 步骤 | 用了旧版 CI（含 `npm install` + playwright） | 用仓库现版 `.github/workflows/ci.yml` 全文覆盖 |
| run 秒红、0 个 job | **workflow 文件 YAML 没解析通过** | 看下面「第一课」，重点查 plain scalar 里的 `: ` |
| node 18 那格红了 | **真·版本问题**：某处用了 18 没有的 API | 把 `package.json` 的 `engines` 收紧到 `>=20` —— 这是真发现，不是 CI 配错 |
| doctor 那格红了 | runner 上没有 Chrome/Edge | ubuntu-latest 自带 Chrome；仍红就说明 doctor 里有环境假设，值得单独修 |

> 注：CDP 相关命令（`progress` / `capture`）需要 **Node ≥ 22** ——
> 全局 `WebSocket` 从 22 才默认开启，18/20 需要 `--experimental-websocket`。
> 测试套件本身在 18+ 都能跑，所以矩阵里三格都该是绿的。

## 副本去哪了

`ci/github-actions.yml` 这份副本**已于 2026-12-25 删除**。

它当初存在的唯一理由是「App 推不进 `.github/workflows/`」—— 用途是给**人**复制粘贴。
网页提交路线验证可用之后，这个理由就不成立了；留着它，公开仓库里会有两份 workflow，
读者不知道哪份才是真的。现在仓库里只有正式位置一份。

守卫测试 `test/workflow-yaml.test.mjs` 里的第 4 条也跟着改了：现在守的是
「**若仓库里再出现 workflow 副本，它必须与正式位置一致**」——
防止有人拿旧副本去覆盖正式文件，重演那次秒红。

## 顺便看一眼 CI 都跑些什么

~~~yaml
- name: 环境自检（离线，不碰任何平台）
  run: node bin/classcope.mjs doctor --skip-network
- name: 平台能力矩阵
  run: node bin/classcope.mjs probe
- name: 待复验清单完整性（新增 verified=false 必须写复验条件）
  run: node bin/classcope.mjs reverify
- name: 契约测试（13 个文件 / 592 项断言）
  run: npm test
~~~

**没有 `npm install`** —— 这个项目零运行时依赖，
`playwright` 只是 devDependency，**仓库代码并不 import 它**（浏览器相关命令走 Node 内置
WebSocket 直连 DevTools）；测试根本不需要它。
所以 CI 又快又不会因为装浏览器而红。