# dsh-fixed-screen-flows

固定虚拟屏流程的 DSH Host 插件。注册单一工具 `screen_flow`：

- `action=program`：按内置或临时 `definition` 编译成一个自包含的确定性 `cua_run_code` 程序。生成程序仅导入本包的纯函数解释器，不把解释器源码重复发给模型。
- `action=list`：列出可用流程和是否包含写入动作。
- `action=schedule`：返回适用于 DSH 定时任务的精简提示词，推荐投递目标 `new`。

安全默认：包含 `click/typeText/pressKey` 的流程必须 `confirm=true`；窗口匹配必须唯一；截图仅写盘不返回图片，最终只 `inspect(__receipt)`。`ok=true` 表示步骤执行完，不证明业务语义一定正确，调用方仍应核验关键截图。

支持的步骤：`getCapabilities/getApp/getWindow/click/typeText/pressKey/wait/screenshot/set/assert/forEach`。流程用 `{{var}}` 读取默认值或 `inputs`，`forEach` 最多嵌套两层，最多 80 步。坐标或窗口匹配不中会失败，不会猜测。

详见仓库根目录 README。MIT。
