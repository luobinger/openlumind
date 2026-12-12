---
name: macos-app-location-permission
description: 关闭或核验 macOS 上指定应用的定位服务/隐私权限时读；关键词：关闭某 App 定位、定位权限、Location Services、System Settings、locationd clients.plist、bundle id。
---

# macOS 应用定位权限关闭与核验

## Prerequisites
- macOS；提供目标应用路径或能识别出 `.app`。
- 用 `$APP_NAME` / `$APP_PATH` / `$BUNDLE_ID` 表示参数，替换成实际值；不要把示例值当通用值。

## Steps
1. 找出 app 路径并读取 bundle id/name：
```bash
APP_NAME='Gemini'
APP_PATH='/Applications/Gemini.app'
setopt +o nomatch 2>/dev/null || true
ls -1 /Applications | grep -i -- "$APP_NAME"
/usr/libexec/PlistBuddy -c 'Print CFBundleIdentifier' "$APP_PATH/Contents/Info.plist"
/usr/libexec/PlistBuddy -c 'Print CFBundleName' "$APP_PATH/Contents/Info.plist"
BUNDLE_ID='<printed bundle id>'
```
2. 记录当前 locationd 状态；目标记录通常含 `Authorized = true`：
```bash
sudo -n plutil -p /var/db/locationd/clients.plist
plutil -p /var/db/locationd/clients.plist 2>/dev/null | grep -E -i -A 16 -B 2 -- "$BUNDLE_ID|$APP_NAME"
```
3. 打开定位隐私页：
```bash
open 'x-apple.systempreferences:com.apple.preference.security?Privacy_LocationServices'
```
如果深链没落到定位服务页，手动进入 `System Settings -> Privacy & Security -> Location Services`。
4. 在系统设置里用可访问性读取列表，找到目标 app 行，把定位开关从 On 切到 Off。只操作目标 app 行，不碰最上面的系统总开关。
5. 核验：UI 开关应为 Off；再次运行第 2 步的 grep，目标记录应为 `Authorized = false`。确认其他应用记录和总开关没有被改动。

## Pitfalls
- 不要直接编辑 `/var/db/locationd/clients.plist`；它是核验/观察点，真正改动应通过 System Settings/TCC 完成，直接改可能被覆盖或破坏隐私数据库。
- 如果自动化工具报告 System Settings 正在前台且用户正在使用，不要继续后台点击/滚动/按键；等待、改做非 UI 步骤，或让用户自己操作，避免和用户输入打架。
- 用 bundle id + app path/name 双重匹配目标；不要凭模糊显示名切换其他应用的定位权限。
