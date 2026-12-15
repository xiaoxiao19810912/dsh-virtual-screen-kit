# dsh-screen-cost-optimizer

虚拟屏任务的 Token 成本优化器（DSH Host 插件）。注册工具 `screen_cost_audit`，并附带经过实测的压缩参数覆盖：

- `compaction-basic`：`auto: true`、`thresholdRatio: 0.4`、`retainRatio: 0.08`、`headroomTokens: 65536`。
- `tool-result-pruner`：`thresholdChars: 4096`、`headChars: 2048`、`tailChars: 1024`。

`screen_cost_audit` 的默认模式为高峰价，可选 `offpeak`，可传 `sessionId` 或 `projectionPath`。输出包括累计用量、各类 token/费用占比、上下文构成、问题与建议，以及冷/热缓存、24 次触发的预算模型。

它只读本地投影，不联网、不读取密钥、不发遥测。费用为按 `deepseek-flash` 公开刊例价的估算，不是账单。安装前请知悉：本插件会覆盖上述两个全局压缩条目的配置。MIT。
