# EP-02 · GitHub Actions · CI 全红，但一个 job 都没跑 —— 一行 YAML 让整个 workflow 静默失效

> **一句话结论**：GitHub 解析 workflow 失败时**不会**给你一行日志，只报一句
> `Invalid workflow file`，run 立刻红、**一个 job 都不起**。
> 所以「CI 红了」有两种完全不同的含义：**跑失败了**，和 **压根没跑**。
> 后者只能用**症状指纹**认出来 —— `created_at == run_started_at == updated_at`（秒级相同）
> 加上 `list_workflow_jobs → total_count: 0`。

这期的坑是**我自己踩的**：一行 `run:` 里出现了 `": "`（冒号+空格），
YAML 1.2 不允许，于是整个 workflow 静默失效。而 CI 自己**发现不了**——
因为 workflow 坏了就没有任何 job 能跑，**没有任何检查能跑**。死循环。

---

## 0 现象

仓库第一次启用 GitHub Actions。push 之后：

- Actions 标签页出现一条 run，**红色，秒结束**；
- 点进去，**没有 job 列表**；
- 页面只给一句 `Invalid workflow file`——**没有行号，没有原因**。

我的第一反应是一串很正常的猜测：**node 18 装不上？依赖没装？doctor 步骤要浏览器，runner 上没有？**
（doctor 那步确实会探测浏览器，是个合理怀疑。）

但这些猜测有一个共同的毛病：**它们假设 job 跑起来了，只是里面某步失败了**。
而事实是 job **一个都没起**。

### 症状速查（这期最值钱的一张表）

| 现象 | 含义 |
|---|---|
| `created_at` == `run_started_at` == `updated_at`（秒级相同） | **压根没开跑** |
| `list_workflow_jobs → total_count: 0` | 0 个 job = 文件没解析通过 |
| run 的显示名是 `.github/workflows/ci.yml` 而不是 `ci` | 连 `name:` 字段都没解析出来 |
| run 的显示名是 `ci` | YAML 解析通过，问题在 job 内部 |

> 最后一条是本轮意外收获：**workflow 解析失败时，GitHub 只能把文件名当标题**。
> 所以「标题是文件名还是 `ci`」可以直接当成一个探针。

## 1 最小复现

三步，不需要任何环境：

**① 在 `.github/workflows/ci.yml` 的某一步写上这么一行：**

~~~yaml
      - name: 零运行时依赖（所以不需要 npm install）
        run: node -e "console.log('runtime dependencies: 0')"
~~~

**② push。** run 秒红、0 个 job、页面只显示 `Invalid workflow file`。

**③ 把同一行改成不含冒号的写法，再 push：**

~~~yaml
      - name: 零运行时依赖（所以不需要 npm install）
        run: node --version && echo "runtime dependencies = 0"
~~~

→ run 正常开跑，矩阵三格全绿。

**前后对照**（同一天、同一个仓库）：

| run | head | 症状 | 结论 |
|---|---|---|---|
| #1 | `516279fd` | 秒红 + 0 job | failure |
| #2 | `29e55db` | 秒红 + 0 job | failure |
| #3 | `577c6394` | 秒红 + 0 job | failure |
| **#4** | `488b88c0` | **35 秒 / 3 个 job / 每格 8 步全绿** | **success** |

## 2 定位过程

GitHub 不给行号，所以第一步是**先把假设按"job 跑没跑"分两半**：

**A 类假设（job 跑了，步骤失败）—— 全部排除，因为 job 根本没起：**

| # | 假设 | 为什么排除 |
|---|---|---|
| ① | node 18/20/22 装不上 / `actions/setup-node` 失败 | setup-node 一步都没执行过 |
| ② | 缺依赖，得先 `npm install` | workflow 里本来就没有安装依赖这一步；而且 job 没起 |
| ③ | doctor 那步要浏览器，runner 上没有 | doctor 同样没执行；而且 ubuntu-latest 自带 Chrome |

**B 类假设（文件本身没解析过）：**

| # | 假设 | 为什么排除 |
|---|---|---|
| ④ | YAML 里用了 Tab 缩进 | 逐行查过没有 Tab；且 GitHub 对 Tab 的报错文案不一样 |
| ⑤ | 矩阵语法或 `${{ matrix.node }}` 表达式写错 | 单独喂给解析器验过，表达式那行是合法的 |
| ⑥ | **某行 plain scalar 里含 `": "`** | 用 PyYAML 复现，报错行号列号完全对上 → **命中** |

### 定位手段：自己找一个解析器

GitHub 只说 "Invalid workflow file"，但**YAML 解析器会告诉你第几行第几列**：

~~~bash
python3 -c "import yaml; yaml.safe_load(open('.github/workflows/ci.yml')); print('YAML_OK')"
# YAML_ERROR
# mapping values are not allowed here
#   in ".github/workflows/ci.yml", line 29, column 56
~~~

**第 29 行，第 56 列** —— 正是那行 `run:`。

### 规则要用工具校准，不要凭直觉

我对 YAML 的第一反应是"这写法不是挺常见的吗"。
所以我写了 7 个样例，**逐条**喂给 PyYAML 6.0.2 看结果：

| 样例 | 结果 |
|---|---|
| `run: node -e "console.log('runtime dependencies: 0')"` | **INVALID**（plain scalar 含冒号+空格） |
| `run: echo "a: b"` | **INVALID**（同上） |
| `run: 'node -e "a: b"'` | OK（单引号包裹） |
| `run: node --version` | OK（无冒号） |
| `run: \|` + 缩进块 | OK（块标量） |
| `name: node ${{ matrix.node }}` | OK（矩阵表达式） |
| `run: echo "a:b"` | OK（冒号后不跟空格） |

校准脚本留在 `workspace/zhihuishu/zh-calibrate-yaml.py`（7 个样例，逐条打印 OK / INVALID）。

## 3 根因

**YAML 1.2 block context：plain scalar 里不能出现 `": "`（冒号+空格）。**

为什么这一行是 plain scalar？

~~~yaml
run: node -e "console.log('runtime dependencies: 0')"
~~~

`run:` 后面直接跟了一个**没有被引号包裹**的字符串 → 整行是一个 **plain scalar**。
而 plain scalar 里的 `": "`（冒号+空格）是 **mapping 分隔符**，
解析器于是认为你在写 `run: node -e "console.log('runtime dependencies` 这样的键值对，
后面又跟了 `0')"` —— 于是报 `mapping values are not allowed here`。

两条边界要记牢：

- **冒号后必须跟空格**（或行尾）才是分隔符 → `a:b` 安全，`a: b` 非法；
- **加引号或用块标量，整行就按字面取** → 值里有什么都不重要。

三种合法写法任选：

~~~yaml
run: node --version && echo "runtime dependencies = 0"   # ✅ 干脆不含冒号
run: 'node -e "console.log('runtime dependencies: 0')"'  # ✅ 单引号包裹
run: |                                              # ✅ 块标量
  node -e "console.log('runtime dependencies: 0')"
~~~

### 为什么 CI 自己发现不了

这是本集**最值得带走**的结构性问题：

> **workflow 坏了 → 没有任何 job 能跑 → 没有任何检查能跑 → 没人发现 workflow 坏了。**

一个**失效会让自己失效**的检查系统，等于没有检查。
所以这道防线**必须放在提交之前**（本地 `npm test`），而不是放在 CI 里。

## 4 修复 / 绕过

### 4.1 改那一行（不够，但必须先做）

~~~yaml
      - name: 零运行时依赖（所以不需要 npm install）
        run: node --version && echo "runtime dependencies = 0"
~~~

### 4.2 真正的修复：加一道**提交前**的守卫

新增 `test/workflow-yaml.test.mjs`（**14 项断言**），三层：

**① 自检器本身不能是摆设。** 喂它一个坏样本，断言它**报得出来**、**行号报对**、**说清原因**：

~~~js
const BROKEN = ["name: ci", "jobs:", "  test:", "    steps:",
  "      - name: 零运行时依赖",
  "        run: node -e \"console.log('runtime dependencies: 0')\""].join("\n");
const bad = findYamlHazards(BROKEN);
eq(bad.length, 1, "自检器要能抓到 plain scalar 里的 ': '");
eq(bad[0].line, 6, "报出行号");
ok(bad[0].why.indexOf(": ") >= 0, "要说清原因");
~~~

**② 合法写法不能被误报**（误报比漏报更消耗信任）：单引号、块标量、冒号不跟空格，各一条。

**③ 仓库里每个 workflow 都要过**，而且必须真的在跑测试：

~~~js
ok(text.indexOf("jobs:") >= 0, f + " 有 jobs");
ok(/runs-on:/.test(text), f + " 有 runs-on");
ok(text.indexOf("npm test") >= 0, f + " 跑了测试");
~~~

> 这套规则后来还多了一条：**`ci/` 下的 workflow 副本必须已删除**
> —— 仓库里只留 `.github/workflows/` 一份，"该抄哪份"这个问题就不存在了。

### 4.3 顺手把 CI 改强

| 改动 | 为什么 |
|---|---|
| node **18 / 20 / 22** 三格矩阵 | 覆盖不同运行时，别只在最新版本上绿 |
| **去掉 `npm install`**（零运行时依赖） | CI 又快又不会因为装浏览器而红 |
| 加 `doctor --skip-network` / `probe` / `reverify` 三步 | 除了单测，还要查环境和配方完整性 |
| `permissions: contents: read` | CI 不需要写仓库，最小权限 |

### 4.4 最后那一次提交，是**权限边界**而不是技术障碍

改好文件之后，push 的时候撞了墙：

~~~text
POST https://api.github.com/repos/ganx1np/classcope/git/trees
403 Resource not accessible by integration

PUT https://api.github.com/repos/ganx1np/classcope/contents/.github/workflows/ci.yml
403 Resource not accessible by integration
~~~

用来推送的 GitHub App **没有** `.github/workflows/` 的写权限（GitHub 对这个目录单独设限）。

这里有两个选择：**用脚本 / 换 App 绕开这个写权限**，或者**由仓库所有者本人网页提交**。
我们选后者 —— 因为前者是钻平台权限控制的空子。

> 顺带：这条路的**成本也就 3 分钟**。用浏览器会话打开
> `.../edit/main/.github/workflows/ci.yml` → 改 → **Commit directly to the main branch**。
> 提交后 35 秒，三格全绿。

## 5 可迁移原理

四条，别的平台（CI、配置中心、IaC、Markdown 渲染器……）都能用：

1. **「失败」和「没跑」是两回事。**
   症状指纹（秒级相同的时间戳 + 0 个 job + 标题退化成文件名）
   比错误文案更能定位。**先问"它到底跑起来了吗"，再问"它报什么错"。**

2. **平台不给行号，就自己找一个解析器。**
   GitHub 只说 "Invalid workflow file"，但 PyYAML 会精确到第 29 行第 56 列。
   **报错信息越少，越要自己补一个更细的诊断工具。**

3. **规则要用工具校准，不要凭直觉。**
   我以为 `node -e "console.log('a: b')"` 是合法写法（它**在 shell 里完全合法**）。
   7 个样例逐条喂给解析器，才把边界钉死。**"我以为" 和 "验证过" 要分开写。**

4. **当一个系统的失效会让它自己的检查失效，检查就必须前置。**
   workflow 坏了 → CI 跑不了 → CI 发现不了 workflow 坏了。
   **把守卫放在提交之前（本地），而不是放在那个自己可能已经坏掉的系统里。**

## 6 素材清单

| 类型 | 路径 |
|---|---|
| 提交前守卫（14 项断言） | `classcope/test/workflow-yaml.test.mjs` |
| workflow（唯一一份） | `classcope/.github/workflows/ci.yml` |
| 怎么改 + 排错表 + 「第一课」 | `classcope/docs/CI-ENABLE.md` |
| YAML 校验脚本（PyYAML） | `workspace/zhihuishu/zh-validate-yaml.py` |
| 规则校准脚本（7 个样例） | `workspace/zhihuishu/zh-calibrate-yaml.py` |
| 症状查询（只读接口） | `mcode-tools connector call connector__github__actions_list --args-file <json>` → `list_workflows` / `list_workflow_runs` / `list_workflow_jobs` |
| 远端证据 | run #1/#2/#3（秒红 0 job）与 run #4（success，35 秒，3 job × 8 步） |

## 7 风险与边界

- **不绕开平台权限控制**：App 没有 `.github/workflows/` 写权限（实测 403 × 2），
  因此那一次提交由**仓库所有者本人**在网页完成 ——
  **不写脚本批量改 workflow，不换 App 绕**。这跟"用脚本刷学习时长"是同一类红线。
- **CI 权限收紧**：`permissions: contents: read` —— CI 只读，不写仓库。
- **守卫规则本身要经过解析器校准**：否则误报会把开发者逼到"关掉检查"，
  **误报比漏报更消耗信任**。
- **规则有适用范围**：本集结论针对 YAML 1.2 block context；
  引号包裹、块标量、flow context 的规则各不相同 —— 规则要写在注释里，别只留个"感觉"。
- **公开仓库不放密钥**：本集所有命令只用到公开只读的 Actions 查询接口。
- **复盘**：这套守卫是**提交前**的（本地 `npm test`）。
  CI 里那道不是 —— 因为 workflow 坏掉时，CI 里那道根本不会执行。
