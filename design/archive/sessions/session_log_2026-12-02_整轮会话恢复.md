# 整轮会话恢复（2026-12-02）

## 根因与此前判断纠正

用户截图中一次游戏请求的过程叙述逐段带点赞/复制栏，工具卡消失。安装包与当次构建二进制均为 SHA256 `9851154c6a36a9b63214445b691c0d2ab2f80aa1d191fd89ab2d6ef9016c5549`，不是装了另一份构建。

只读检查游戏会话 `mx5rauw1d3e8`：85 条 transcript 事件仍在，截图前三段为序号 4/14/16，各带 tool_calls；工具结果也在。实际 dist 的 UQ 调 conversation_rendered_put 保存整轮 HTML，qVn 调 conversation_rendered_load 加载，失败后 WQ 每条 assistant 调 d1(settled:true) 重画。Rust 壳未实现/注册两命令，数据库无 rendered 表。因此生成过程中正常不等于重开正常。

对照本机另一客户端仅查表结构：有 conversation_rendered_runs / conversation_rendered_runs_z。此前记录中“同源前端、reasoning 消费逻辑存在，所以排除了前端/壳/网关”的结论不成立，存在代码不代表接口接通。检索到的上一轮会话记录实际上注明未根治、仅当轮未复现。

## 修复

- conversation_store.rs/lib.rs：补 rendered put/load 并注册，同库加密保存，区间加载返回完整轮次；修改、截断、删除会话时清理失效快照。
- ol_replay.js：无快照旧会话按真实用户/响应边界恢复，系统静默插话不拆轮；恢复真实工具参数与结果，保留末条操作栏、思考及附件。工具内容使用 textContent。
- patch_replay.py/prepare_dist.sh：定点接入实际发布 dist，加载 helper；检查壳注册、补丁完整性、脚本一致性与加载顺序。每次打包执行恢复与合同测试。

## 实测

恢复 JS 11/11、合同 Python 2/2、Rust conversation_store 11/11，cargo check 与正式构建成功。移除注册、错改窗口边界、漏截断清理、恢复明文兜底或去掉工具卡循环，相关守卫分别失败。独立复核未发现新增可复现缺陷。全量 npm test 3955/3956，唯一失败仍为既有 truthfulness 旧规则路径断言，不是本轮恢复改动。

正式包已装入 ~/Applications/OpenLumind.app，SHA256 `a7154961173a1fb48e5ef3ecd1b6b8b87e21cc3fe8b048a8b293fb1cdce40193`。旧游戏会话从原事件恢复，工具详情可展开，切换会话返回仍保持。

新验收会话 `mx5t7tkcqxxw` 从真实输入框请求两次只读调用 list_dir/read_file；生成完成后 conversation_rendered 存 [4,8]，HTML 29511 字节，含两工具和最终文本，精确 msg__acts 类名只有 1 个。原进程 43003 已结束，新进程 82498 从安装路径启动；重开后的完整可访问性树和窗口截图显示两工具、思考、最终文本与唯一操作栏。中间遇到锁屏和 USER_ACTIVE_IN_APP，未绕过输入保护。

验收步骤已沉淀到[开发手册 06](../development/06_测试守卫与验收.md)，存取契约见[开发手册 05](../development/05_客户端执行面与浏览器桥.md)；本机操作细节另记 .mrdayone/verify.md。用户历史 transcript 未手工改写。

## 验证边界与归档

旧会话可以恢复实际保存的文字、思考及工具结果，不能补出未被上游返回的思考，也不承诺复原已经丢失的临时交互状态。新快照超出 4 MiB 会明确返回错误，再由原事件恢复；不截断后假装存储成功。

本轮发布接线守卫覆盖实际 dist 和壳注册，JS 恢复测试用简化的 Markdown 渲染器隔离分组行为，真实 Markdown/工具卡效果另由安装包验收覆盖。这两类证据不能互相代替。

代码、文档与索引按本轮主题提交至 `feat/local-client-runtime`；未合并 main，未推送远端。
