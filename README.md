# Codex 额度状态栏

在 VS Code 右下角直接看 Codex 已用多少、什么时候重置。写代码时扫一眼状态栏就能决定是否继续当前任务。由 **MoYiJiangNan** 独立开发。

![VS Code 右下角的 Codex 周额度和悬停详情，展示已用比例、重置时间及两张重置券的到期日](screenshots/quota-overview.png)

*实际 VS Code 界面，图中额度与重置券为演示数据。*

## 看额度与重置时间

- **状态栏**显示每个额度窗口的已用百分比和本地重置时间。账户同时返回 5 小时和周额度时，两项并排显示。
- **悬停进度条**展示使用比例、周窗口覆盖的日期和星期。周六、周日用红色标出，跨周也方便辨认。
- **额度详情**列出可用重置券张数和每张券的到期时间，最早到期的排在前面。

## 按自己的工作日查看

鼠标移到额度栏，点 **显示星期**，勾选所需日期，按 **Enter** 确认。只勾周一到周五，周五后面就直接接下周一，可见日期等距排列。额度百分比和重置时间始终取自当前账户。

![显示星期选择器，周一至周五已勾选，周六和周日未勾选](screenshots/weekday-picker.png)

## 安装与刷新

1. 在扩展面板搜索 `MoYi.codex-quota-bar` 并安装。
2. 在本机 Codex 客户端使用 ChatGPT 账户登录。扩展优先调用 OpenAI 官方扩展附带的客户端，也支持 PATH 中的原生 `codex` 或 `codex.exe`。
3. 在右下角查看额度。点击状态栏即可手动刷新，悬停后点 **设置** 可调整自动刷新间隔和容错时间。

默认每 **120 秒**刷新一次。临时查询失败时，上一次成功的额度会标记为「缓存」，默认保留 **300 秒**。容错时间设为 0 即可在查询失败时立即隐藏旧值。

## 数据来源

扩展通过本机 Codex App Server 的只读接口 `account/rateLimits/read` 查询额度，由 Codex 客户端处理认证。在远程工作区中，显示的是运行 VS Code 界面的电脑所登录的账户。需要核对接口字段时，点 **完整数据** 可打开省略点数余额的只读 JSON。[Codex App Server 接口文档](https://developers.openai.com/codex/app-server/)

## 源码与许可

使用 Node.js 22 或更新版本运行 `npm test` 可执行自动化测试，`npm run package` 可生成 VSIX 安装包。源代码和问题反馈见 [GitHub 仓库](https://github.com/Dongyifengs/Codex-Usage-dashboard)。

本扩展的原创代码使用 MIT 许可证。Codex 和 OpenAI 标志属于 OpenAI；使用 Codex 服务适用相应的账户和服务条款。状态栏图标由 VS Code 提供，商店图标由本项目单独制作。
