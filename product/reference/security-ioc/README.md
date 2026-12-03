# 供应链 IOC：外部 authorized_keys 注入脚本

这里的文件**不是产品代码，禁止执行**。

- `injected-authorized-keys.ioc`：上游样本里的 `server/bt.txt`。执行后会从
  第三方 GitHub 分支下载 `deploy_key.pub`，追加进当前用户的
  `~/.ssh/authorized_keys`，把外部公钥变成登录信任链的一部分。
- `deploy_key.pub.ioc`：该脚本要写入的公钥（`claude-deploy`）。

它们从 `product/server/` 移到这里，原因有两个：

1. 不再位于会被打包或误执行的服务器目录；
2. 公钥本身是有用的检测特征（IOC），保留原文供扫描与取证，但不保留可执行文件名。

`product/recon/hygiene/test_repo_hygiene.py` 会扫描产品树：除本目录外，任何
包含 `authorized_keys` 写入动作的文件都会让测试失败。不要为了让测试变绿而
把规则放宽；如果产品确实需要管理 SSH 信任，应该走显式、可审计的用户操作，
而不是仓库里的脚本。
