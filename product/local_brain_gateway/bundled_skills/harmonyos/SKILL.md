---
name: harmonyos
description: "做鸿蒙（HarmonyOS NEXT）应用、或把已有 App 移植到鸿蒙时读，在说定技术栈之前读：「做个鸿蒙 App」「ArkTS / ArkUI 怎么写」「鸿蒙编译报错」「适配纯血鸿蒙」。讲工程结构和配置文件、ArkTS 比 TypeScript 严的地方（编译报错多半出在这）、ArkUI 的状态管理和常用组件、权限和网络、用命令行编译、装到模拟器或真机、截图和看日志。用 Flutter / React Native / uni-app 出鸿蒙版也读。"
---

# HarmonyOS apps (鸿蒙 / HarmonyOS NEXT): ArkTS and ArkUI

Use this when the user wants an app for HarmonyOS — new, ported from Android / iOS / the web, or a build error to fix. HarmonyOS NEXT (HarmonyOS 5 and later) runs only native HarmonyOS apps, not Android APKs. Native means ArkTS (a stricter TypeScript) with the ArkUI declarative framework on the Stage model, built with DevEco Studio's toolchain. The platform moves quickly: when an API, decorator or flag below does not exist in the user's SDK, look it up on developer.huawei.com (web_search / web_fetch) rather than guessing.

## Tooling — check before you plan
- DevEco Studio carries the SDK, `hvigorw` (build), `ohpm` (packages), `hdc` (device bridge) and the emulator. Find them: `command -v hvigorw ohpm hdc`; otherwise search the DevEco Studio install (macOS: `find /Applications/DevEco-Studio.app -name hvigorw -o -name ohpm -o -name hdc 2>/dev/null`; Windows: under its install folder) and call them by full path.
- Nothing installed → ask the user to install DevEco Studio (a Huawei developer account is needed for signing and the emulator). You can write code before that, but you cannot say it compiles.

## Project layout (Stage model)
- `AppScope/app.json5` — `bundleName` (reverse domain, unique), `versionCode`, `versionName`, `icon`, `label`.
- `entry/src/main/module.json5` — `name: "entry"`, `type: "entry"`, `mainElement`, `abilities` (the `EntryAbility`, with `exported` and the launcher `skills` entity/action), `pages: "$profile:main_pages"`, `requestPermissions`.
- `entry/src/main/ets/entryability/EntryAbility.ets` — `onWindowStageCreate(windowStage) { windowStage.loadContent('pages/Index'); }`.
- `entry/src/main/ets/pages/*.ets` — every page marked `@Entry` must be listed in `entry/src/main/resources/base/profile/main_pages.json` (`{ "src": ["pages/Index", "pages/Detail"] }`), or it never loads.
- Resources: `resources/base/element/string.json`, `color.json`, `float.json`; images in `resources/base/media/`; referenced as `$r('app.string.title')`, `$r('app.media.logo')`. Everything referenced must exist under `base`.
- `build-profile.json5` (products, `signingConfigs`, modules), `hvigorfile.ts`, `oh-package.json5` (dependencies from ohpm, e.g. `ohpm install @ohos/axios`).
- Starting fresh with DevEco Studio installed: ask the user to create an "Empty Ability" project (one click) and work inside it — hand-written build files are where new projects fail first. Without it, write all the files above, with names that match each other.

## ArkTS is stricter than TypeScript — most build errors are these
The compiler names the rule (`arkts-no-…`). Fix the types; never silence the error.
- No `any` / `unknown`: declare interfaces or classes and annotate.
- Object literals need a declared type: `const p: Point = { x: 1, y: 2 }` with `interface Point { x: number; y: number }`. Untyped literals and inline object types are rejected.
- No destructuring (declarations or assignments), no object spread (spread works for arrays), no `var`, no `for … in`, no `delete`, no adding properties at runtime, no indexing objects by string (`obj['k']`) — use `Record<string, T>` or `Map`.
- Use arrow functions instead of function expressions; initialize class fields; unrelated classes are not interchangeable even if their shapes match; only a few utility types exist (Partial, Required, Readonly, Record).
- `JSON.parse` gives an untyped value: assign it to a declared type explicitly (`const u = JSON.parse(text) as User`) and check the fields you rely on.
- Imports come from Kits: `import { router, promptAction } from '@kit.ArkUI'`, `import { http } from '@kit.NetworkKit'`, `import { preferences, relationalStore } from '@kit.ArkData'`, `import { abilityAccessCtrl, common } from '@kit.AbilityKit'`, `import { BusinessError } from '@kit.BasicServicesKit'`.

## ArkUI
- A component is a `struct` with `@Component` (pages add `@Entry`) and a `build()` with exactly one root container: `Column`, `Row`, `Stack`, `Flex`, `RelativeContainer`, `List`/`ListItem`, `Grid`/`GridItem`, `Scroll`, `Tabs`/`TabContent`, `Navigation`. Leaves: `Text`, `Image`, `Button`, `TextInput`, `TextArea`, `Toggle`, `Slider`, `Progress`, `LoadingProgress`. Style with chained attributes (`.width('100%').padding(16).fontSize(16).backgroundColor($r('app.color.bg'))`); events like `.onClick(() => { … })`.
- State, V1 decorators (the most common in existing code): `@State` owned by the component; `@Prop` a one-way copy from the parent; `@Link` two-way (the parent passes `this.value`; older code writes `$value`); `@Provide` / `@Consume` across levels; an `@Observed` class with `@ObjectLink` for nested objects; `@StorageLink` / `@StorageProp` for app-wide `AppStorage`; `@Watch` to react to changes. V2 (`@ComponentV2`, `@Local`, `@Param`, `@Event`, `@ObservedV2` + `@Trace`, `@Monitor`, `@Computed`) is newer. Follow what the project already uses and never mix V1 and V2 decorators in one component.
- Lists: `ForEach(this.items, (item: Item) => { ListItem() { … } }, (item: Item) => item.id)` — always pass the key function; long or paged data uses `LazyForEach` with an `IDataSource`.
- Navigation: `Navigation` + `NavDestination` driven by a `NavPathStack` is the current way; `router.pushUrl({ url: 'pages/Detail' })` still works for pages listed in main_pages.json.
- Phones, foldables and tablets: lay out with `GridRow` / `GridCol` breakpoints or `mediaquery`; size in `vp` and percentages, fonts in `fp`; no fixed pixel widths for full-screen layouts.

## Permissions, network, storage
- Internet access needs `"requestPermissions": [{ "name": "ohos.permission.INTERNET" }]` in module.json5. Permissions the user grants (camera, location, microphone, photos) also need `reason` (a string resource) and `usedScene`, plus a request at runtime: `abilityAccessCtrl.createAtManager().requestPermissionsFromUser(context, ['ohos.permission.CAMERA'])`.
- HTTP: `const req = http.createHttp(); const res = await req.request(url, { method: http.RequestMethod.POST, header: { 'Content-Type': 'application/json' }, extraData: body, expectDataType: http.HttpDataType.STRING }); req.destroy();` then parse `res.result` into a declared type.
- Small key-value data: `preferences.getPreferences(context, 'settings')`; files under `context.filesDir`; structured data: `relationalStore`.

## Build, install, run, look — from the command line
- `ohpm install` once, then build: `hvigorw assembleHap --mode module -p product=default --no-daemon` (add `-p module=entry@default` for one module). The HAP lands in `entry/build/default/outputs/default/`; it is `*-signed.hap` only when signing is configured.
- Signing: emulators and phones install only signed HAPs. The quickest way: DevEco Studio → File → Project Structure → Signing Configs → Automatically generate signature. The user logs in with their Huawei account — that step is theirs. It writes `signingConfigs` into build-profile.json5, and the command-line build signs from then on.
- Device: start an emulator from DevEco Studio's Device Manager, or connect a phone with developer mode and USB debugging on; `hdc list targets` must show it.
- Install and launch: `hdc install -r <path>.hap`, then `hdc shell aa start -a EntryAbility -b <bundleName>`.
- Look: `hdc shell snapshot_display -f /data/local/tmp/s.jpeg`, `hdc file recv /data/local/tmp/s.jpeg ./s.jpeg`, then view_image. Logs: `hdc shell hilog`, filtered with grep by your log tag; crashes appear as `jscrash` / `cppcrash` entries.
- Simple input: `hdc shell uitest uiInput click <x> <y>`; the UI tree: `hdc shell uitest dumpLayout` (it prints where it saved the JSON; fetch it with `hdc file recv`). If the device's uitest lacks a command, fall back to screenshots and ask the user to tap.
- This app's mobile tool drives iOS simulators and Android, not HarmonyOS — use the hdc commands above through bash.

## Porting and cross-platform
- From Android or iOS: nothing runs the old code; screens and logic are rewritten in ArkTS / ArkUI. List the old app's screens as pages first and agree on that list with the user.
- Flutter, React Native and uni-app each have a HarmonyOS route kept by their communities or vendors (the OpenHarmony Flutter SDK, React Native for OpenHarmony, uni-app's app-harmony target). Versions and plugin coverage change fast: check the framework's own HarmonyOS guide and the plugins this app needs before you promise anything.

## Before you say it works
It built, installed and launched, you looked at every screen you changed (screenshot), and hilog shows no new errors. When a step could not happen (no DevEco Studio, no signing, no device), say exactly which one.
