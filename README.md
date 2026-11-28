# Daozai Agent Approvals Bridge

本机 Node 桥接服务，把 Codex、ZCode、Qoder CN、DSH 和 OpenCode 的 Agent 审批信息写入岛仔插件可读的 JSON 快照。本仓库不包含 exe，也不会静默批准任何请求。

## 适用环境

- Windows 10 / 11 x64
- Node.js 20 或更新版本
- 岛仔 v0.6.70 或更新版本
- 已从岛仔插件集市安装并启用「审批中心」

## 一键安装

1. 安装 Node.js，并确认终端运行 `node --version` 返回 v20 或更高版本。
2. 下载或克隆本仓库。
3. 双击 `install.cmd`。
4. 打开岛仔「设置 → 插件 → 已安装 → 审批中心」。
5. 在「授权数据源」选择：

```text
%LOCALAPPDATA%\DaozaiAgentApprovals\approvals.json
```

安装程序只检测并修改已经存在的 Harness 配置。若只想手动指定来源，可运行：

```powershell
.\install.ps1 -Harness Qoder
.\install.ps1 -Harness Codex,ZCode
```

## 启动、状态和卸载

```powershell
.\start.cmd
.\status.cmd
.\uninstall.cmd
```

`status.cmd` 检查桥接进程与快照新鲜度；插件记录需由岛仔集市安装，安装脚本不会替用户生成插件或越过数据源授权。

## 开发校验

```powershell
npm install --ignore-scripts
npm test
node src/service.mjs status
```

本仓库没有运行时第三方依赖。

## Harness 支持范围

| Harness | 当前状态 | 说明 |
|---|---|---|
| Codex | 协议级闭环 | PermissionRequest 审批与 Stop 完成通知均已接入 |
| ZCode | 协议级闭环 | PermissionRequest 审批与 Stop 完成通知均已接入；配置更新后必须完整退出并重启 ZCode 桌面端 |
| Qoder CN | 协议级闭环 | PreToolUse 提供 call id，PermissionRequest 仅在唯一候选匹配时接管；Stop 完成通知已接入 |
| DSH | 已安装适配与单元测试 | 需要一次真实待审批会话才能称为真机闭环 |
| OpenCode | API 轮询已实现 | 默认权限策略可能直接 allow，不保证产生待审批 |
| WorkBuddy / MiMo / Hermes | 未附着 | 没有可附着既有桌面会话的稳定接口 |

## 安全设计

- 不自动允许任何操作。
- 审批绑定 Harness、session、call、tool、完整操作哈希和有效期。
- 无法确认完整调用时只显示拒绝或交回客户端，不显示允许。
- 桥接不可用、快照过期或候选无法唯一匹配时，回退 Harness 原生审批。
- OpenCode 提交结果不确定时标记 degraded，不自动重试。
- 数据只写入当前用户目录 `%LOCALAPPDATA%\DaozaiAgentApprovals`。
- 服务仅监听当前用户可访问的 Windows named pipe，不开放网络端口。

## 常见问题

### 桥接显示已启动，但审批中心仍离线

确认已授权 `approvals.json`，文件未被其他程序锁定，并且快照生成时间早于 5 分钟。

### ZCode 审批仍走原生弹窗

ZCode 主进程可能加载的是安装 hooks 前的配置。完全退出 ZCode，再重新打开；只新建窗口不够。

### OpenCode 不出现待审批

其默认权限策略可能直接放行。桥接不会自动收紧 OpenCode 权限，也不会在结果不确定时重试提交。

### 只想临时停用

可在岛仔设置中停用「审批中心」，或保持插件启用但结束桥接进程。需要彻底移除 hooks 和桥接程序时运行 `.\uninstall.cmd`；审计数据会保留。
