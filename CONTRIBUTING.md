# 贡献指南

## 新增平台适配器

1. `cp -r adapters/_template adapters/<platform>`
2. 填 `capabilities.json`：名称、站点、**caps 能力声明**、notes
3. 实现 `adapter.mjs` 的三个函数：`login` / `fetchBank` / `verify`
4. 写 `NOTES.md`：把「哪里会骗你」记下来（这是最有价值的部分）
5. 本地跑 `classcope probe`，确认矩阵里该平台亮起来
6. 提 PR，CI 会跑 doctor + 契约测试

## 提交规范

- 适配器必须**声明**支持级别，不允许假成功；未实现的能力写 false；
- `verify` 必须回读平台状态，不能只信写入返回值；
- 任何答案入库必须过三道闸门（双路一致性 / 判分反馈 / 置信度留痕）；
- 不得提交任何凭据、token、cookie、学号、身份证号；
- 不得实现绕过身份校验、监考、考场纪律的能力。