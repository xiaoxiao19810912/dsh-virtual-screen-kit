# 虚拟屏 Token 成本优化器

## 为什么需要它

实测一个绑定主对话的定时任务时，98% 以上的计费 tokens 是缓存命中的历史重放；历史消息、工具输出和截图占上下文的九成以上。默认 `compaction-basic` 的触发点约 72.7 万 tokens，而且本机初始配置里压缩与工具结果裁剪都未激活，长任务会一直背历史直到昂贵甚至触顶。

## 工具输出

`screen_cost_audit` 返回紧凑 JSON：

- `usage`、`tokenShares`、`costShares`、`cost`：真实计费口径与高峰/空闲估算。
- `context`、`contextHeuristicSharePercent`：实际压力与系统/工具/消息的近似构成。
- `findings`：`CONTEXT_REPLAY`、`MESSAGE_HEAVY`、`CONTEXT_GROWING`、`MANY_MODEL_STEPS`。
- `savingsProjection`：继承当前大上下文的冷/热首次运行与增长预算，对比每次约 2 万 tokens 的短会话。

## 安装时的配置变更

本包的 `cordis.patch.yml` 除插入审计工具外，还覆盖两个已有条目：

- `compaction-basic`：0.4 阈值触发，保留 0.08 的近期上下文。它会发一次额外摘要请求，压缩后旧前缀的缓存复用会中断，但可避免长会话无限变贵。
- `tool-result-pruner`：在压缩触发时把旧的大段文本工具结果压为头部 2048 + 尾部 1024 字符；原始结果仍在日志。它不裁剪图片。

自动压缩是保险丝，不是第一省钱手段。最优先仍是让每个任务用独立短会话、降低执行推理档位、只把关键截图返回模型。

## 低推理作用域（0.2.0）

插件结合 `agent/created` 与 `session/event`，只在调度器新建的会话被命名为“虚拟屏自动化…”前缀时生效。它读取该 Agent 当前 provider/model，只把 `reasoningEffort` 设为 `low`，不改变模型、其他会话或全局默认值。普通会话和未使用前缀的定时任务完全不变。2026-12-15 09:57 的真实 `target:new` 自检已确认新会话日志记录 `low`，而调用者主对话仍为 `high`。
