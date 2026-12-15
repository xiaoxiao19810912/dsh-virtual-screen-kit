# dsh-screen-cost-optimizer

虚拟屏任务的 Token 成本优化器（DSH Host 插件）。注册工具 `screen_cost_audit`，并附带经过实测的压缩参数覆盖：

- `compaction-basic`：`auto: true`、`thresholdRatio: 0.4`、`retainRatio: 0.08`、`headroomTokens: 65536`。
- `tool-result-pruner`：`thresholdChars: 4096`、`headChars: 2048`、`tailChars: 1024`。

`screen_cost_audit` 的默认模式为高峰价，可选 `offpeak`，可传 `sessionId` 或 `projectionPath`。输出包括累计用量、各类 token/费用占比、上下文构成、问题与建议，以及冷/热缓存、24 次触发的预算模型。

此外，v0.2.0 起支持低推理作用域：DSH 定时任务用 `target:new` 创建新会话并由调度器把标题设为以 `虚拟屏自动化` 开头时，插件结合 `agent/created` 与 `session/title` 事件，在首个模型请求前把该会话的 `reasoningEffort` 设为 `low`。它不修改全局默认模型、当前主对话或普通新会话。

它只读本地投影，不联网、不读取密钥、不发遥测。费用为按 `deepseek-flash` 公开刊例价的估算，不是账单。安装前请知悉：本插件会覆盖上述两个全局压缩条目的配置。MIT。
