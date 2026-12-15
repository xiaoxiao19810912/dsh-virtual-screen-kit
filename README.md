# DSH Virtual Screen Kit

针对 DeepSeek Harness（DSH）虚拟屏/桌面自动化任务的两个轻量 Host 插件：

1. **`dsh-fixed-screen-flows`**：把固定虚拟屏流程编译成一个确定性的 `cua_run_code` 程序，减少模型来回看屏、推理和复制大段程序的开销。
2. **`dsh-screen-cost-optimizer`**：读取本机会话投影，审计真实 token 与费用，并启用更早的自动压缩和超大工具输出裁剪。

两个包都是纯 ESM、零运行时依赖、无需构建步骤；不读取凭据，不发遥测，不访问网络。

## 特点

### 固定虚拟屏流程

- **一次规划，一次执行**：`screen_flow(action="program", ...)` 返回一个很短的 `cua_run_code` 程序；解释器随插件本地安装，不重复塞进每次回答。实测 `window-diagnostics` 编译后的程序仅 902 个字符、4 行。
- **写入确认闸门**：流程一旦包含 `click`、`typeText` 或 `pressKey`，未显式 `confirm=true` 就拒绝编译，不会意外操作。
- **截图只落盘**：`screenshot` 步骤只把路径、宽高写进紧凑回执，不调用 `inspect` 把图片重新送回模型。只有最终 `inspect(__receipt)` 会打印文本回执。
- **精确窗口选择**：`getWindow` 必须恰好匹配一个窗口；0 个或多个都失败，不猜测。
- **可复用变量与循环**：支持默认输入、`{{name}}` 占位符、`forEach`、等待和断言。支持 `getCapabilities/getApp/getWindow/click/typeText/pressKey/wait/screenshot/set/assert/forEach`。
- **定时任务配方**：`screen_flow(action="schedule", name=...)` 返回一段很短的定时任务提示词，建议 `target=new`，把任务绑定到一次性会话。

### Token 成本优化

- **真实用量审计**：`screen_cost_audit` 读取 DSH 的 `tokenUsage`、`sessionStats`、`contextPressure`、`contextBreakdown`，按 `deepseek-flash` 高峰/空闲刊例价估算费用。
- **直接指出浪费来源**：报告缓存重放占比、消息/工具/截图占比、上下文压力和每轮模型步数，并给出可执行建议。
- **冷/热缓存预算**：比较继承长会话的冷启动、热缓存，以及每次新建约 2 万 tokens 短会话的差异。
- **更早的保险丝**：安装时一并启用 `compaction-basic`（`thresholdRatio=0.4`、`retainRatio=0.08`）与 `tool-result-pruner`（4096/2048/1024），避免长任务到默认 0.8 阈值才压缩。
- **按会话范围降低推理档位**：当 DSH 定时任务用 `target:new` 创建新会话，且任务标题以 `虚拟屏自动化` 开头时，在首轮开始前把该新会话的 `reasoningEffort` 从默认值切换为 `low`。普通对话和标题不带该前缀的定时任务不受影响。

> 自动压缩只在触发时产生作用，不能替代“每个任务新建短会话”。真正省钱的主力是会话隔离、降低推理输出和减少回传截图。

## 安装

从 GitHub Release 的预构建包安装（二选一或都装）：

```sh
dsh plugin add https://github.com/xiaoxiao19810912/dsh-virtual-screen-kit/releases/download/v0.2.0/dsh-fixed-screen-flows.tgz
dsh plugin add https://github.com/xiaoxiao19810912/dsh-virtual-screen-kit/releases/download/v0.2.0/dsh-screen-cost-optimizer.tgz
```

也可克隆仓库后，在桌面版 **插件 → 添加插件** 选择 `packages/` 下的包目录，或把 Release 的 `.tgz` 地址交给插件管理器。

## 用法

### 1. 编译并执行固定流程

```text
screen_flow(action="list")
screen_flow(action="program", name="window-diagnostics")
```

把返回的 `program` 原样传给 `cua_run_code`。典型回执：

```json
{"flow":"window-diagnostics","ok":true,"steps":5,"screenshots":[{"label":"window","path":"/…/attachment","width":1024,"height":980}]}
```

`ok=true` 只证明指定动作已派发并执行完，不证明 UI 语义目标已达成；写入流程仍应在关键处保存截图并核验。固定坐标会随 UI 改版变化，本插件不会用 OCR 猜测坐标。

自定义流程是普通 JSON 对象，例如循环发送前必须确认：

```json
{
  "description": "我的固定流程",
  "mutating": true,
  "defaults": {"items": ["甲"], "text": "你好"},
  "steps": [
    {"op": "getApp", "as": "app", "id": "com.example.app"},
    {"op": "getWindow", "app": "app", "as": "win", "pick": {"title": "窗口", "isOnScreen": true}},
    {"op": "forEach", "in": "items", "as": "item", "steps": [
      {"op": "click", "window": "win", "x": 100, "y": 200},
      {"op": "typeText", "app": "app", "text": "{{text}} / {{item}}"},
      {"op": "screenshot", "window": "win", "label": "{{item}}"}
    ]}
  ]
}
```

### 2. 审计与预算

```text
screen_cost_audit()
screen_cost_audit(mode="offpeak")
```

默认读取当前会话投影，也可传 `sessionId` 或 `projectionPath`；工具的规范输出是完整 JSON，包含 token 占比、费用组成、上下文构成、问题列表与 24 次触发的粗预算。

## 实测

- `npm test`：8/8 通过，覆盖计费公式、成本预算、确认闸门、非法操作拒绝、循环与占位符、磁盘截图回执、新会话实时事件回退，以及低推理只应用于调度创建的目标会话。
- 本机 DSH `0.3.0-rc.2` / macOS：两个 bundle 均已通过 `plugin_manager` 安装并激活。
- `dsh-fixed-screen-flows`：真实调用 `screen_flow` 后在真实 CUA 上执行只读的 `window-diagnostics`，`ok=true`、5 步、窗口标题“微信”，只返回 1024×980 截图的磁盘路径，没有返回图片 token。
- `dsh-screen-cost-optimizer`：真实读取当前 DSH 投影并输出用量、费用与上下文构成；`compaction-basic` 和 `tool-result-pruner` 的配置状态由 `inactive` 变为生效的 `schema`。
- **端到端定时新会话实测**：创建带 `虚拟屏自动化` 标题前缀的一次性 `target:new` 任务；调度器在 2026-12-15 09:57 创建独立会话。会话日志显示 `model/selection.reasoningEffort=low`；第一轮两步骤共 35,526 计费 tokens，按高峰价约 ¥0.043。新会话尚无投影缓存时，审计工具从实时事件得到正数用量并返回 `SELFTEST_OK totalTokens=17248`。一次性测试任务随后已删除，个人每周期的真实任务未被改动。
- 成本模型来自本机实测：一次完整三好友发送用了 17 个模型步骤、约 214.7 万计费 tokens；其中 98% 以上是缓存命中的历史重放。改用约 2 万 tokens 的短会话模型后，乐观估算每次约 52.5 万计费 tokens、高峰约 ¥0.15、空闲约 ¥0.08。

## 边界与安全

- **不自带虚拟屏**。它不创建虚拟机或显示器，也不绕过 DSH CUA 的权限与审计；执行仍由已授权的 CUA 完成。
- **不是零模型方案**。仍需一次模型调用选择流程、一次执行调用和短回执；收益来自更少的步骤、更短的上下文和更少的图片回传。
- **估算不是账单**。费用按公开 Flash 刊例价和实测样本推算；实际账单受账号优惠、缓存是否过期、输出长度和重试影响。
- **自动压缩会改变发给模型的历史**。原会话日志仍保留，但后续上下文是摘要加近期消息；依赖极早细节的长流程应先保存关键状态到磁盘。
- **低推理是标题前缀选择加入机制**。若你自行把普通会话改名为“虚拟屏自动化…”且存在活动 Agent，也会被视作选择加入；不给标题该前缀即可。需要详细排查时可在该会话重新选择推理档位。
- `dsh-screen-cost-optimizer` 安装时会覆盖 `compaction-basic` 与 `tool-result-pruner` 两个已有条目；如不想启用压缩，请不要安装它。

## 开发

```sh
npm test
npm run pack    # 生成 release/*.tgz
```

许可证 MIT。
