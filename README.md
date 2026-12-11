<img src="./assets/images/icon.png" width="72" alt="Terminal" />

# Terminal for Screeps

面向 iOS 与 Android 的原生 **Screeps 第三方移动客户端**，基于 Expo 58、React Native 0.88、React 19 与 TypeScript 构建，内嵌离线打包的 `@screeps/renderer` 官方渲染引擎，支持正式服（Official）、赛季服（Season）与自定义私服直连。

## 下载与升级

- **Android**：前往 [GitHub Releases 最新版](https://github.com/zkl2333/screeps-mobile/releases/latest) 下载 `arm64-v8a` 签名 APK 直接安装或覆盖升级。客户端内置零谷歌服务（零 GMS）应用内更新器，支持启动自动巡检或在「账户 → 检查更新」直连 `android-latest.json` 下载，完成本地 `SHA-256` 完整性校验后覆盖安装。
- **iOS**：通过 Apple 官方 `TestFlight` 分发（由 GitHub Actions 自动签名构建并上传至 App Store Connect）。

## 核心能力

- **官方级实时房间与历史回放**：离线内嵌 `@screeps/renderer` 渲染管线与材质元数据补丁，支持按需 WebSocket 房间实时订阅、creep 逐部件血量与动作插值、房间对象详情检视抽屉、覆盖层开关，以及房间历史 tick 回放。
- **无缝世界大地图**：支持多镜面（`shard`）与赛季服动态大地图无缝漫游缩放、官方视觉显示模式切换、领地/状态图层叠加及点选房间详情快览。
- **多镜面总览与实时终端**：聚合呈现 GCL / GPL / CPU / 桶水位与各镜面房间经济趋势图表，提供支持日志富文本解析与命令下发的实时交互式终端（Console）。
- **市场、超能与多账号安全切换**：覆盖跨镜面市场订单簿、超能 creep（Power Creep）状态管理、代码分支查看、排行榜与站内信，凭据基于系统安全存储（`expo-secure-store`）隔离保存并支持多服务器/多账号快速切换。

## 目录结构

- `src/`：移动端界面与交互层，涵盖五大底栏（总览、世界、终端、市场、账户）、实时房间与二级页面、通用组件、Zustand 状态仓库及主题系统
- `core/`：与 UI 解耦的核心逻辑层，涵盖 Screeps HTTP/WebSocket 协议、官方渲染桥接与元数据补丁、无缝大地图同步、应用内更新校验以及 `core/__tests__/` 单元测试
- `renderer-web/` 与 `assets/official-renderer.html`：离线单文件官方渲染包源码与构建产物
- `modules/android-app-updater/`：Android 原生零 GMS 下载与 `SHA-256` 校验安装 Expo 模块
- `plugins/` 与 `scripts/`：Expo 原生瘦身/签名配置插件、官方渲染器打包脚本与 Android / iOS 双端自动化发版脚本

## 环境准备

需要已安装 Node.js 22+ 与 npm；如需本地编译原生工程，还需准备 Android Studio（JDK 17 / Android SDK）或 Xcode（macOS / CocoaPods）。

## 本地开发与校验

```sh
npm install
npm start

# 重新打包离线官方渲染器
npm run build:renderer

# TypeScript 类型检查与单元测试
npm run typecheck
npm test

# 本地编译运行原生客户端
npm run android
npm run ios
```

## 许可证

本项目基于 [AGPL-3.0](./LICENSE) 开源；关于 Apple TestFlight / App Store 官方分发说明、非官方声明及内嵌 `@screeps/renderer`（ISC）第三方组件版权信息，详见 [NOTICE](./NOTICE)。
