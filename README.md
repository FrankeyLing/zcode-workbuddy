# ZCode WorkBuddy

在智谱 ZCode 的输入框旁查看 WorkBuddy 剩余积分。点击积分就能打开侧栏，切换账号、管理签到、查看积分到期时间，也可以按倍率和活动搜索模型。

**[下载 Windows 安装包](https://github.com/FrankeyLing/zcode-workbuddy/releases/latest/download/ZCode-WorkBuddy.zip)**　·　[使用说明](使用说明.md)　·　[版本与校验文件](https://github.com/FrankeyLing/zcode-workbuddy/releases)

这是一个社区插件，适用于 Windows 上的 ZCode 本机会话。ZCode 会按需启动本机服务，所以日常使用时可以关闭 DeepSeek Harness 窗口。请保留 DeepSeek Harness 和模型插件的安装目录，本机服务会从中加载运行组件。

## 安装

1. 安装 [ZCode](https://zcode.z.ai/) 和 [Node.js](https://nodejs.org/)，并确认 Microsoft Edge 能正常打开。请用当前 Windows 用户启动一次 ZCode，完成首次设置。
2. 如果这台电脑尚未安装 DeepSeek Harness 和国内通道插件，可以在 PowerShell 中运行下面两条命令。已有兼容版本时可以跳过这一步。请将插件安装到 `web` 配置中，安装程序会从这个目录查找插件。

   ```powershell
   npm.cmd install --global @deepseek-ai/dsh@0.3.0-rc.3
   dsh.cmd plugin --profile web add dsh-connect-workbuddy@5.43.1
   ```

3. 解压 [ZCode-WorkBuddy.zip](https://github.com/FrankeyLing/zcode-workbuddy/releases/latest/download/ZCode-WorkBuddy.zip) 后双击 `Install.cmd`。安装程序会注册当前用户的本地插件市场，添加 WorkBuddy 模型和会话启动钩子。如果 ZCode 提示扩展权限，请核对来源和权限后再自行启用插件。
4. 在 ZCode 中新建本机会话，点击输入框旁的积分或侧栏的 **WorkBuddy**，选择 **添加账号**，然后在 Edge 中登录并授权。授权后可以在模型菜单的 **WorkBuddy** 分组选择模型。如果插件入口没有出现，可以在插件市场点击 **刷新**。

安装程序按[默认路径](使用说明.md#重装)查找组件。开发和验证使用了 ZCode 4.2.1、Node.js 26.13.1 和上面列出的两个版本。安装脚本要求 Node.js 24.2 或更高版本。上面指定的 DeepSeek Harness 版本要求 Node.js 24 系列至少为 24.22.3，或使用 26.13.1 及以上版本。

## 账号和模型

| 入口 | 用法 |
| --- | --- |
| 输入框旁的积分 | 最近一批积分将在 72 小时内到期时，插件会显示“临期”。悬停可以查看金额和时间。 |
| 积分与账号 | 点击目标账号即可切换。当前 Windows 用户下的所有本机 WorkBuddy 会话都会从下一次调用起使用这个账号。生成回复期间无法切换。 |
| 自动签到 | 默认开启。服务会为已通过面板授权的个人账号尝试签到。桌面端已有的登录仅供查询，企业账号不参加签到。 |
| 原生模型菜单 | 模型名称会附上积分倍率和活动文字，例如“快速 · x0.15 · fast-model”。 |
| 模型目录 | 侧栏会显示彩色活动标签、繁忙程度、视觉能力、上下文长度和思考强度。倍率和活动会随上游目录更新。 |

ZCode 完全退出两三分钟后，本机服务通常会停止，签到和提醒也会暂停。当天如果一直没有启动服务，就可能错过签到。

如果 Edge 没有弹出标签页，可以在面板中点击 **重新打开登录页**。如果授权后模型列表为空，请进入 **模型目录** 并点击刷新。

## 数据与卸载

本机服务只监听 `127.0.0.1`。选择 WorkBuddy 模型时，服务会通过模型插件把请求所需的对话、工具定义和附件发送给 WorkBuddy。用量记录包含模型、时间、token 数量、耗时和结果。图片会使用本机附件存储。

双击 `WorkBuddy.cmd` 可以查看用量或管理连接。选择 **6** 并确认后，程序会停止服务并移除插件、专用本地市场、模型配置和会话启动钩子。程序文件、账号配置和用量记录会保留在 `%USERPROFILE%\.zcode\workbuddy-local`。这个目录可能包含登录信息，请勿在公开问题中上传它或个人用量报表。

## 从源码构建

测试和打包只使用 Node.js 内置模块。进入仓库根目录后运行以下命令即可。

```powershell
npm.cmd run check
```

这个命令会运行离线测试、合并面板资源，再按文件清单生成 `dist/ZCode-WorkBuddy.zip` 和同名的 `.sha256` 校验文件。源码压缩包不含构建后生成的本地插件市场，直接安装请使用发行包。

| 目录 | 内容 |
| --- | --- |
| `plugin/` | ZCode 插件清单、输入框状态和侧栏面板 |
| `src/` | 本机服务、账号与模型目录、消息转换和 ZCode 配置 |
| `scripts/` | 面板资源合并、版本检查和发行包构建 |
| `test/` | 账号、模型、配置、消息转换和面板通信测试 |

## 依赖与许可

本项目按 [MIT(麻省理工学院许可证, Massachusetts Institute of Technology License, 允许在保留版权和许可声明的条件下使用、修改和分发代码)](LICENSE) 发布。

发行包不含下列第三方实现。各项目的许可和使用说明见各自仓库。

- [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 提供模型运行环境。
- [dsh-connect-workbuddy](https://github.com/dingminhua/dsh-connect-workbuddy) 提供默认国内通道、账号管理和签到功能。
- [@axiaohungry/dsh-llm-workbuddy](https://github.com/Axiaohungry/dsh-llm-workbuddy) 提供可选的登录账号和开发密钥通道。切换到这两个通道后，积分面板会停用。
