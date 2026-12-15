# oem/

基于 DeepSeek Harness（DSH）的自有插件和启动脚本。开发规则见 [AGENTS.md](AGENTS.md)，体检插件见 [tender-check/README.md](tender-check/README.md)。

## 双击启动和停止

| 文件 | 作用 |
|---|---|
| `启动DSH.cmd` | 在后台启动原版 DSH（端口 3080），启动完成后自动打开浏览器 |
| `启动DSH-带体检插件.cmd` | 带招标文件体检插件启动（端口 5199）。插件要能用，标智通后端得先启动 |
| `停止DSH.cmd` | 停止上面两个文件启动的全部 DSH |

- 两种模式可以同时运行。已经在运行时再双击启动，只会重新打开浏览器。
- 启动成功后窗口在 3 秒后自动关闭；出错时窗口会停住并显示原因，按任意键关闭。
- 运行状态和日志在 `oem/.run/`（不进 git）：`plain.log`、`bidflow.log` 是 DSH 的输出，启动失败时先看这里。
- 每次同步上游之后，要先在仓库根目录执行一次 `pnpm install` 和 `pnpm run build`，否则启动会失败。
- 这几个文件背后的逻辑在 `launcher/dsh.ps1`。它必须保存为带 BOM 的 UTF-8，否则 Windows PowerShell 5.1 会把中文读成乱码。
