(function () {
  var STORAGE_KEY = 'terminal_screeps_site_lang';
  var SUPPORTED = ['zh-Hans', 'en'];

  var MESSAGES = {
    'zh-Hans': {
      'common.brand': 'Terminal for Screeps',
      'common.nav': '主导航',
      'common.home': '主页',
      'common.privacy': '隐私政策',
      'common.support': '技术支持',
      'common.github': 'GitHub 开源仓库',
      'common.issues': 'GitHub Issues',
      'common.disclaimer': '独立开源第三方 Screeps 客户端，与 Screeps, LLC 无任何隶属、授权或赞助关系。Screeps 是 Screeps, LLC 的商标。',
      'common.footerMeta': 'Terminal for Screeps · iOS / Android · AGPL-3.0 开源',

      'home.title': 'Terminal for Screeps · 独立开源 Screeps 移动客户端',
      'home.description': '面向 Screeps 开发者的原生移动客户端，支持多 Shard 总览与房间收藏、交互式生产链配方树、市场订单簿走势、离线房间渲染与检视、新版世界地图、实时控制台与私服直连。',
      'home.eyebrow': 'OPEN-SOURCE · iOS / ANDROID · v0.3.0',
      'home.heading': '随身掌控你的 Screeps 帝国',
      'home.lead': 'Terminal for Screeps 是一款专为 Screeps 玩家与开发者打造的独立开源第三方原生客户端。直连官方服、赛季服与自建私服，在手机上实时监控 CPU、Bucket、房间战况、世界地图、控制台与市场挂单。',
      'home.ctaAppStore': 'App Store 下载（iOS）',
      'home.ctaAndroid': 'Android APK 下载',
      'home.ctaSupport': '查看技术支持',
      'home.ctaPrivacy': '阅读隐私政策',
      'home.ctaRepo': '浏览 GitHub 源码',
      'home.ctaNote': 'App Store 已覆盖 174 个国家/地区（不含中国大陆区）；Android 提供 GitHub Releases 签名 arm64-v8a APK（内置 SHA-256 校验更新器）；双端均通过 Expo Updates 自动同步 0.3.0 补丁。',
      'home.pill1': '无开发者后端',
      'home.pill2': '零广告与零追踪',
      'home.pill3': '支持离线演示模式',
      'home.pill4': '官方服 / 赛季服 / 私服直连',
      'home.screensTitle': '界面预览',
      'home.screensSubtitle': '基于实机运行截图（演示模式与官方 shard3 公开地图，不包含任何个人账号凭据）。',
      'home.s1Title': '多 Shard 总览与收藏',
      'home.s1Desc': 'GCL / GPL、CPU 配额条与 roomMap2 点阵',
      'home.s2Title': '生产链配方树',
      'home.s2Desc': 'Lab / Factory 多级树、批次倍率与原料汇总',
      'home.s3Title': '市场盘口与走势',
      'home.s3Desc': '14 天均价走势图、卖一买一与含运费比价',
      'home.s4Title': '实时房间与检视',
      'home.s4Desc': '离线渲染、插旗建工地与 Creep / Controller 检视',
      'home.s5Title': '世界地图与皮肤',
      'home.s5Desc': '房间皮肤合成、矿物与 Terminal Nodes',
      'home.s6Title': '实时交互控制台',
      'home.s6Desc': '按 Shard 流式日志与远程指令执行',
      'home.featuresTitle': '核心能力',
      'home.featuresSubtitle': '为日常巡检、应急排障与跨 Shard 运营而设计的移动端工作台。',
      'home.f1Tag': 'OVERVIEW',
      'home.f1Title': '多 Shard 总览、房间收藏与网页快捷方式',
      'home.f1Body': '一屏查看 GCL / GPL、CPU 配额条与多 Shard 趋势图；支持 roomMap2 实时房间点阵、按账号房间收藏与跨账号网页快捷方式内嵌查看。',
      'home.f2Tag': 'LIVE ROOM',
      'home.f2Title': '高帧率离线房间渲染、工具与回放',
      'home.f2Body': '内置离线打包的 @screeps/renderer 渲染管线（ISC 许可），支持插旗、16 种工地建造、单位与 T1–T3 部件检视、独立 DPR/FPS 调节及历史 Tick 回放。',
      'home.f3Tag': 'WORLD MAP',
      'home.f3Title': '新版世界地图与 Terminal Nodes 拓扑',
      'home.f3Body': '支持 512×512 房间皮肤与装饰、Terminal Nodes 网络拓扑、新手/重生区渐变遮罩、21 档统计图层、玩家/随机房搜索及按季自动隔离的瓦片缓存。',
      'home.f4Tag': 'CONSOLE',
      'home.f4Title': '实时交互控制台',
      'home.f4Body': '实时接收多 Shard 日志流、按错误筛选与快捷指令历史，移动端也能快速执行应急脚本或排查报错。',
      'home.f5Tag': 'MARKET & MORE',
      'home.f5Title': '市场行情、资源配方树与 Power Creep',
      'home.f5Body': '浏览跨 Shard 盘口、含运费比价与资金流水，查看 Lab/Factory 交互式配方树，并管理 Power Creep、代码分支、排行榜与游戏内私信。',
      'home.f6Tag': 'DEMO & SECURITY',
      'home.f6Title': '演示模式与本地系统安全存储',
      'home.f6Body': '无需账号即可离线体验全部功能；正式凭据与网页快捷方式均加密存于系统安全存储（iOS Keychain / Android Keystore），支持多服务器快速切换。',
      'home.archTitle': '隐私与架构原则',
      'home.archSubtitle': '客户端直连你的目标服务器，不经手第三方中转。',
      'home.box1Title': '完全直连，无自建后端',
      'home.box1Body': '本应用没有开发者自建后端服务器，不集成第三方广告或数据统计 SDK。所有游戏数据请求仅由你的设备直接发往所选 Screeps 官方服、赛季服或自建私服。',
      'home.box2Title': '独立开源第三方项目',
      'home.box2Body': '代码以 AGPL-3.0 协议在 GitHub 公开，内置开源渲染组件 @screeps/renderer 遵循 ISC 许可。本项目与 Screeps 官方无隶属关系。',

      'privacy.title': '隐私政策 · Terminal for Screeps',
      'privacy.description': 'Terminal for Screeps 隐私政策：无开发者后端、无第三方追踪、本地系统安全存储凭据、仅直连用户选定的 Screeps 服务器。',
      'privacy.heading': '隐私政策',
      'privacy.updated': '生效与更新日期：2026 年 12 月 17 日',
      'privacy.intro': 'Terminal for Screeps 是一款独立的开源第三方 Screeps 移动客户端（与 Screeps, LLC 无任何隶属、授权或赞助关系）。我们重视你的隐私与账号凭据安全，本政策如实说明本应用如何处理你的数据。',
      'privacy.s1Label': '数据收集',
      'privacy.s1Val': '不收集、不追踪、不出售任何个人数据',
      'privacy.s2Label': '开发者后端',
      'privacy.s2Val': '无自建服务器，不中转任何请求',
      'privacy.s3Label': '凭据存储',
      'privacy.s3Val': '仅存本机 iOS Keychain / Android Keystore',
      'privacy.s4Label': '第三方 SDK',
      'privacy.s4Val': '无广告、无分析统计、无行为追踪 SDK',
      'privacy.h1': '1. 我们不收集哪些数据',
      'privacy.p1': 'Terminal for Screeps 没有开发者自建的后端服务器，也不集成任何第三方统计、广告、归因或用户画像追踪 SDK。我们不会收集、上传、共享或出售你的姓名、邮箱、账号凭据、游戏状态、设备标识符或使用行为日志。',
      'privacy.h2': '2. 登录凭据与本地存储',
      'privacy.p2': '你在应用内输入的登录信息（包括 Screeps 官方 Auth Token、私服账号密码、自定义服务器地址与端口）以及应用偏好设置仅保存在你的设备本地：',
      'privacy.liStorage1': '<strong>敏感凭据</strong>：通过操作系统提供的安全存储（iOS Keychain / Android Keystore）加密保存于本机。',
      'privacy.liStorage2': '<strong>本地缓存与偏好</strong>：主题、语言、图层开关及贴图/地图缓存保存在应用本地沙盒目录中，你可以随时在应用内退出登录、删除服务器配置或卸载应用以彻底清除。',
      'privacy.h3': '3. 网络通信与直连说明',
      'privacy.p3': '本应用不经由任何开发者中转服务器。除以下列明的公开静态资源、版本更新检查及你主动打开的网页快捷方式外，所有游戏网络请求均由你的设备直接发往你在登录页选定或填写的目标服务器：',
      'privacy.liNet1': '<strong>Screeps 官方服 / 赛季服</strong>：当你连接官方服务器时，请求直连 <code>screeps.com</code> 相关 API 与 WebSocket 端点，其数据处理受 Screeps 官方隐私政策约束。',
      'privacy.liNet2': '<strong>自建私服</strong>：当你填写自定义 HTTP/HTTPS 地址时，请求仅发往你指定的私有服务器（含局域网地址）。',
      'privacy.liNet3': '<strong>演示模式</strong>：点击「先用演示数据体验」后完全使用内置离线样本数据运行，不要求登录也不发起账号认证请求。',
      'privacy.liNet4': '<strong>游戏公开静态资源</strong>：连接官方或赛季服浏览大地图或房间装饰时，设备会直接拉取游戏官方静态资源域名（如 <code>static.screeps.com</code>）的瓦片与贴图。',
      'privacy.liNet5': '<strong>公开版本与热更新检查</strong>：Android 版会向 GitHub Releases（<code>github.com</code>）检查新版签名 APK，双端会向 Expo Updates（<code>u.expo.dev</code>）检查 <code>0.3.0</code> 补丁；上述请求仅携带基础应用版本信息，不包含用户账号凭据或游戏数据。',
      'privacy.liNet6': '<strong>用户自配网页快捷方式</strong>：仅当你主动添加并点击「网页快捷方式」时，内嵌网页视图才会访问你自行填写的目标网址。',
      'privacy.h4': '4. 设备权限',
      'privacy.p4': '本应用仅使用基础网络访问权限（及在连接局域网私服时所需的本地网络访问）。本应用不请求、也不访问你的相机、麦克风、通讯录、相册或精确地理位置。',
      'privacy.h5': '5. 数据共享与第三方披露',
      'privacy.p5': '由于本应用不向开发者传输或存储你的任何数据，我们不存在向第三方共享、披露或出售用户数据的情形。',
      'privacy.h6': '6. 儿童隐私',
      'privacy.p6': '本应用面向所有年龄段的 Screeps 玩家与开发者，不会有意或无意收集儿童的任何个人信息。',
      'privacy.h7': '7. 政策变更与开源透明度',
      'privacy.p7': 'Terminal for Screeps 为公开源代码项目，你可以在 GitHub 仓库中独立审查所有网络请求与存储逻辑。如本隐私政策有更新，我们将直接更新本页面内容及顶部更新日期。',
      'privacy.h8': '8. 联系我们',
      'privacy.p8': '如果你对本隐私政策有任何疑问或建议，请通过以下方式联系维护者：',

      'support.title': '技术支持 · Terminal for Screeps',
      'support.description': 'Terminal for Screeps 技术支持与常见问题：演示模式体验、官方服与私服连接、凭据安全、429 限流说明及问题反馈渠道。',
      'support.heading': '技术支持与常见问题',
      'support.lead': '关于登录连接、演示模式、私服配置与日常排障的实用说明。',
      'support.callout': 'Terminal for Screeps 是独立开源第三方客户端，与 Screeps, LLC 无隶属关系。如遇 Screeps 官方账号封禁、订阅计费或服务器端故障，请联系 Screeps 官方支持。',
      'support.faqTitle': '常见问题',
      'support.q1': '没有 Screeps 账号可以先体验应用吗？',
      'support.a1': '可以。在登录页底部点击「先用演示数据体验」（英文界面为 Explore with Demo Data），即可立即进入完整演示模式，使用离线示例数据浏览总览仪表盘、世界大地图、实时房间渲染、控制台、市场行情、排行榜、私信与 Power Creep 页面。',
      'support.q2': '如何连接 Screeps 官方服或赛季服？',
      'support.a2': '推荐使用 Screeps 官网账户设置中生成的 Auth Token（建议按需授予读写权限）。在登录页选择官方服（MMO）或赛季服（Season），粘贴 Auth Token 即可直连。凭据仅保存在你的设备系统安全存储中。',
      'support.q3': '如何连接自建私服（Private Server）？',
      'support.a3': '在登录页切换到自定义私服标签，填写你的服务器完整地址（例如 http://192.168.1.10:21025 或 https://screeps.example.com）及该私服对应的凭据（用户名/邮箱与密码，或 Auth Token）。应用支持局域网与公网私服，且可保存多组配置随时切换。',
      'support.q4': '为什么大地图或房间偶尔提示 HTTP 429 限流？',
      'support.a4': 'Screeps 官方 API 对部分接口设有每小时调用配额。当服务器返回真实 HTTP 429 时，应用顶部会显示轻量限流状态条，你可查看冷却倒计时或点击申请官方 2 小时限额解禁；限流解除或窗口过期后会自动恢复，无需重启应用。',
      'support.q5': '支持哪些设备与平台？',
      'support.a5': '支持 iOS（可通过 App Store 下载，覆盖 174 个国家/地区、不含中国大陆区）与 Android（可在 GitHub Releases 下载签名 arm64-v8a APK 并内置 SHA-256 校验更新器）。双端均原生适配中英双语界面与深浅主题，并通过 Expo Updates（production 渠道）自动同步最新 0.3.0 OTA 补丁。',
      'support.q6': '如何清除本机保存的 Token 或退出账号？',
      'support.a6': '前往「账号」页即可退出当前账号或移除已保存的服务器档案；删除后对应的 Token 与私服凭据会立即从设备系统安全存储中清除。',
      'support.contactTitle': '反馈与联系',
      'support.contactLead': '发现 Bug、兼容问题或有功能建议？欢迎通过 GitHub Issues 提交复现信息（如设备型号、系统版本、官方服/私服类型），或直接发送邮件联系维护者。',
      'support.emailTitle': '电子邮件',
      'support.issuesTitle': 'GitHub Issues（推荐提交 Bug 与建议）'
    },
    en: {
      'common.brand': 'Terminal for Screeps',
      'common.nav': 'Primary navigation',
      'common.home': 'Home',
      'common.privacy': 'Privacy Policy',
      'common.support': 'Support',
      'common.github': 'GitHub Repository',
      'common.issues': 'GitHub Issues',
      'common.disclaimer': 'Independent open-source third-party client for Screeps. Not affiliated with, endorsed by, or sponsored by Screeps, LLC. Screeps is a trademark of Screeps, LLC.',
      'common.footerMeta': 'Terminal for Screeps · iOS / Android · Open Source (AGPL-3.0)',

      'home.title': 'Terminal for Screeps · Open-Source Mobile Client for Screeps',
      'home.description': 'Independent native mobile client for Screeps developers featuring multi-shard overview, room bookmarks, interactive production chains, market order books, offline room rendering, upgraded world map, live console, and private server support.',
      'home.eyebrow': 'OPEN-SOURCE · iOS / ANDROID · v0.3.0',
      'home.heading': 'Command your Screeps empire from anywhere',
      'home.lead': 'Terminal for Screeps is an independent, open-source third-party native client built for Screeps players and developers. Connect directly to Official, Season, or self-hosted private servers on iOS and Android to monitor CPU, Bucket, live rooms, world maps, console logs, and market orders.',
      'home.ctaAppStore': 'Download on App Store (iOS)',
      'home.ctaAndroid': 'Download Android APK',
      'home.ctaSupport': 'Support & FAQ',
      'home.ctaPrivacy': 'Privacy Policy',
      'home.ctaRepo': 'View Source on GitHub',
      'home.ctaNote': 'Available on the App Store in 174 territories (excluding Mainland China); Android ships as a signed arm64-v8a APK on GitHub Releases with an in-app SHA-256 updater; both platforms sync 0.3.0 patches via Expo Updates.',
      'home.pill1': 'No Developer Backend',
      'home.pill2': 'Zero Ads or Tracking',
      'home.pill3': 'Built-In Demo Mode',
      'home.pill4': 'Official / Season / Private Servers',
      'home.screensTitle': 'Screens',
      'home.screensSubtitle': 'Captured on real devices using Demo Mode and public official shard3 maps with zero personal credentials.',
      'home.s1Title': 'Overview & Bookmarks',
      'home.s1Desc': 'GCL / GPL, CPU quota bar & live roomMap2 previews',
      'home.s2Title': 'Production Chains & Recipes',
      'home.s2Desc': 'Interactive Lab / Factory trees, batch scaling & base totals',
      'home.s3Title': 'Market Order Book & Trends',
      'home.s3Desc': '14-day price charts, best ask/bid & freight-adjusted orders',
      'home.s4Title': 'Live Room & Inspector',
      'home.s4Desc': 'Offline renderer, flags, build sites & Creep / Controller details',
      'home.s5Title': 'World Map & Skins',
      'home.s5Desc': 'Composited room skins, minerals & Terminal Nodes',
      'home.s6Title': 'Live Console',
      'home.s6Desc': 'Per-shard log stream and command execution',
      'home.featuresTitle': 'Key Capabilities',
      'home.featuresSubtitle': 'A mobile operations workspace tailored for daily checks, rapid incident response, and multi-shard oversight.',
      'home.f1Tag': 'OVERVIEW',
      'home.f1Title': 'Multi-Shard Overview, Room Bookmarks & Web Shortcuts',
      'home.f1Body': 'Track GCL/GPL, CPU allocation bars, and multi-shard interval charts; browse live roomMap2 previews, per-account room bookmarks, and embedded Web Shortcuts.',
      'home.f2Tag': 'LIVE ROOM',
      'home.f2Title': 'High-FPS Offline Room Renderer, Tools & Replay',
      'home.f2Body': 'Bundles the open-source @screeps/renderer engine (ISC license) with flag placement, 16 construction structures, T1–T3 Creep boost inspection, DPR/FPS controls, and tick history replay.',
      'home.f3Tag': 'WORLD MAP',
      'home.f3Title': 'Upgraded World Map & Terminal Nodes Topology',
      'home.f3Body': 'Features 512×512 composited room skins, Terminal Nodes relay topology, feathered Novice/Respawn zones, 21 statistical layers, player/random search, and season-isolated tile caching.',
      'home.f4Tag': 'CONSOLE',
      'home.f4Title': 'Real-Time Interactive Console',
      'home.f4Body': 'Stream multi-shard console logs, filter errors, reuse recent expressions, and execute JavaScript commands directly from your phone.',
      'home.f5Tag': 'MARKET & MORE',
      'home.f5Title': 'Market, Recipe Trees & Power Creeps',
      'home.f5Body': 'Inspect cross-shard order books, freight-adjusted pricing, and Credits receipts, explore interactive Lab/Factory recipe trees, and manage Power Creeps, code branches, leaderboards, and messages.',
      'home.f6Tag': 'DEMO & SECURITY',
      'home.f6Title': 'Demo Mode & On-Device Secure Storage',
      'home.f6Body': 'Try the full UI offline with zero setup. Server tokens and Web Shortcuts stay encrypted in iOS Keychain / Android Keystore with quick multi-server switching.',
      'home.archTitle': 'Privacy & Architecture',
      'home.archSubtitle': 'Direct client-to-server communication with no middleman infrastructure.',
      'home.box1Title': 'Direct Connection, Zero Backend',
      'home.box1Body': 'Terminal for Screeps operates no developer-hosted backend and includes no third-party analytics or ad SDKs. All gameplay traffic goes directly from your device to the Screeps server you choose.',
      'home.box2Title': 'Independent Open-Source Client',
      'home.box2Body': 'Published under AGPL-3.0 on GitHub, bundling @screeps/renderer under the ISC license. This project is independent and not affiliated with Screeps, LLC.',

      'privacy.title': 'Privacy Policy · Terminal for Screeps',
      'privacy.description': 'Privacy Policy for Terminal for Screeps: no developer backend, no third-party tracking, credentials stored locally in system secure storage, direct connection only.',
      'privacy.heading': 'Privacy Policy',
      'privacy.updated': 'Effective & Last Updated: December 17, 2026',
      'privacy.intro': 'Terminal for Screeps is an independent, open-source third-party mobile client for Screeps (not affiliated with, endorsed by, or sponsored by Screeps, LLC). This policy explains plainly how the app handles your information.',
      'privacy.s1Label': 'Data Collection',
      'privacy.s1Val': 'No personal data collected, tracked, or sold',
      'privacy.s2Label': 'Developer Backend',
      'privacy.s2Val': 'None — no relay or proxy servers',
      'privacy.s3Label': 'Credentials',
      'privacy.s3Val': 'Stored locally in iOS Keychain / Android Keystore',
      'privacy.s4Label': 'Third-Party SDKs',
      'privacy.s4Val': 'No ads, analytics, or tracking SDKs',
      'privacy.h1': '1. Information We Do Not Collect',
      'privacy.p1': 'Terminal for Screeps has no developer-operated backend servers and integrates no third-party analytics, advertising, attribution, or tracking SDKs. We do not collect, transmit to ourselves, share, or sell your personal details, credentials, gameplay data, device identifiers, or usage telemetry.',
      'privacy.h2': '2. Credentials & Local Storage',
      'privacy.p2': 'Credentials you enter (including Screeps Auth Tokens, private server credentials, and custom server URLs) along with app settings are stored exclusively on your device:',
      'privacy.liStorage1': '<strong>Sensitive Credentials</strong>: Encrypted and stored on-device via the operating system secure storage (iOS Keychain / Android Keystore).',
      'privacy.liStorage2': '<strong>Local Preferences & Cache</strong>: Theme, language, overlay toggles, and map/texture caches remain inside the local app sandbox. You can sign out, remove saved server profiles, or uninstall the app at any time to delete them.',
      'privacy.h3': '3. Direct Network Communication',
      'privacy.p3': 'The app never routes traffic through any developer intermediary. Aside from the public static assets, release/OTA checks, and user-opened Web Shortcuts noted below, all gameplay requests travel directly from your device to the Screeps server you explicitly select or configure:',
      'privacy.liNet1': '<strong>Official / Season Servers</strong>: Connections go directly to <code>screeps.com</code> HTTP API and WebSocket endpoints and are governed by Screeps’ own privacy policy.',
      'privacy.liNet2': '<strong>Self-Hosted Private Servers</strong>: Custom HTTP/HTTPS endpoints connect strictly to the host you provide (including local network hosts).',
      'privacy.liNet3': '<strong>Demo Mode</strong>: Selecting “Explore with Demo Data” runs entirely on bundled offline sample data with no sign-in required.',
      'privacy.liNet4': '<strong>Public Game Static Assets</strong>: When viewing world maps or room decorations on Official or Season servers, your device fetches map tiles and textures directly from official static asset hosts (such as <code>static.screeps.com</code>).',
      'privacy.liNet5': '<strong>Public Release & OTA Update Checks</strong>: Android checks GitHub Releases (<code>github.com</code>) for newer signed APKs, and both platforms check Expo Updates (<code>u.expo.dev</code>) for <code>0.3.0</code> patches. These requests carry only basic app version metadata—never user credentials or gameplay data.',
      'privacy.liNet6': '<strong>User-Configured Web Shortcuts</strong>: Only when you explicitly add and open a Web Shortcut does the embedded WebView load the URL you entered.',
      'privacy.h4': '4. Device Permissions',
      'privacy.p4': 'The app only requires standard network access (and local network access if you connect to a LAN self-hosted server). It does not request or access your camera, microphone, contacts, photo library, or precise location.',
      'privacy.h5': '5. Data Sharing & Sale',
      'privacy.p5': 'Because the app does not collect or transmit user data to the developer, we never share, disclose, or sell your data to third parties.',
      'privacy.h6': '6. Children’s Privacy',
      'privacy.p6': 'Terminal for Screeps is suitable for all ages and does not knowingly or unknowingly collect personal information from children.',
      'privacy.h7': '7. Policy Updates & Open-Source Transparency',
      'privacy.p7': 'Terminal for Screeps is open source, allowing anyone to inspect its networking and storage code on GitHub. Any updates to this policy will be posted on this page with a revised update date.',
      'privacy.h8': '8. Contact Us',
      'privacy.p8': 'If you have any questions about this Privacy Policy, please reach out to the maintainer:',

      'support.title': 'Support · Terminal for Screeps',
      'support.description': 'Support and FAQ for Terminal for Screeps: Demo Mode, connecting to Official and private servers, credential security, HTTP 429 rate limits, and issue reporting.',
      'support.heading': 'Support & FAQ',
      'support.lead': 'Guides for Demo Mode, server connections, credential management, and troubleshooting.',
      'support.callout': 'Terminal for Screeps is an independent open-source third-party client and is not affiliated with Screeps, LLC. For Screeps account billing, bans, or server-side outages, please contact Screeps support directly.',
      'support.faqTitle': 'Frequently Asked Questions',
      'support.q1': 'Can I explore the app without a Screeps account?',
      'support.a1': 'Yes. On the Sign In screen, tap “Explore with Demo Data” (先用演示数据体验 in Chinese) to launch Demo Mode immediately using bundled offline sample data across Overview, World Map, Live Room, Console, Market, Leaderboard, Messages, and Power Creeps.',
      'support.q2': 'How do I connect to the Official or Season Screeps server?',
      'support.a2': 'Create an Auth Token in your Screeps account settings on screeps.com, select Official (MMO) or Season on the Sign In screen, and paste your token. Credentials are saved exclusively in your device’s system secure storage.',
      'support.q3': 'How do I connect to a self-hosted private server?',
      'support.a3': 'Switch to the Private Server tab on the Sign In screen and enter your server URL (for example http://192.168.1.10:21025 or https://screeps.example.com) along with your credentials or token. Both LAN and public servers are supported, and multiple profiles can be saved for quick switching.',
      'support.q4': 'Why do I occasionally see an HTTP 429 rate-limit indicator?',
      'support.a4': 'The official Screeps API enforces per-endpoint rate limits. When the server responds with HTTP 429, a compact indicator appears in the header showing cooldown details and letting you request the official 2-hour unblock when applicable. The notice clears automatically once lifted.',
      'support.q5': 'Which devices and platforms are supported?',
      'support.a5': 'Terminal for Screeps supports iOS (on the App Store across 174 territories, excluding Mainland China) and Android (signed arm64-v8a APK on GitHub Releases with a built-in SHA-256 updater). Both platforms natively support English and Simplified Chinese, dark/light themes, and automatic 0.3.0 OTA patch syncing via Expo Updates (production channel).',
      'support.q6': 'How do I sign out or clear saved tokens?',
      'support.a6': 'Open the Account tab to sign out or delete any saved server profile. Removing a profile immediately deletes its stored token and credentials from system secure storage.',
      'support.contactTitle': 'Contact & Bug Reports',
      'support.contactLead': 'Found a bug, server compatibility issue, or have a feature suggestion? Open a GitHub Issue with your device model, OS version, and server type, or email the maintainer directly.',
      'support.emailTitle': 'Email Support',
      'support.issuesTitle': 'GitHub Issues (Recommended for Bugs & Requests)'
    }
  };

  function detectInitialLang() {
    try {
      var params = new URLSearchParams(window.location.search);
      var q = params.get('lang');
      if (q === 'en' || q === 'en-US') return 'en';
      if (q === 'zh' || q === 'zh-Hans' || q === 'zh-CN') return 'zh-Hans';
    } catch (e) {}

    try {
      var saved = window.localStorage.getItem(STORAGE_KEY);
      if (SUPPORTED.indexOf(saved) !== -1) return saved;
    } catch (e) {}

    var nav = (navigator.language || '').toLowerCase();
    return nav.indexOf('zh') === 0 ? 'zh-Hans' : 'en';
  }

  function applyLang(lang, persist) {
    if (SUPPORTED.indexOf(lang) === -1) lang = 'zh-Hans';
    var dict = MESSAGES[lang];
    document.documentElement.lang = lang;

    var textNodes = document.querySelectorAll('[data-i18n]');
    for (var i = 0; i < textNodes.length; i++) {
      var el = textNodes[i];
      var key = el.getAttribute('data-i18n');
      if (dict[key] !== undefined) {
        el.textContent = dict[key];
      }
    }

    var htmlNodes = document.querySelectorAll('[data-i18n-html]');
    for (var j = 0; j < htmlNodes.length; j++) {
      var hEl = htmlNodes[j];
      var hKey = hEl.getAttribute('data-i18n-html');
      if (dict[hKey] !== undefined) {
        hEl.innerHTML = dict[hKey];
      }
    }

    var attrNodes = document.querySelectorAll('[data-i18n-attr]');
    for (var k = 0; k < attrNodes.length; k++) {
      var aEl = attrNodes[k];
      var spec = aEl.getAttribute('data-i18n-attr');
      var parts = spec.split(':');
      if (parts.length === 2 && dict[parts[1]] !== undefined) {
        aEl.setAttribute(parts[0], dict[parts[1]]);
      }
    }

    var buttons = document.querySelectorAll('[data-lang-switch]');
    for (var b = 0; b < buttons.length; b++) {
      var btn = buttons[b];
      var isActive = btn.getAttribute('data-lang-switch') === lang;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
    }

    if (persist) {
      try {
        window.localStorage.setItem(STORAGE_KEY, lang);
      } catch (e) {}
    }
  }

  function init() {
    var initial = detectInitialLang();
    applyLang(initial, false);

    var buttons = document.querySelectorAll('[data-lang-switch]');
    for (var i = 0; i < buttons.length; i++) {
      buttons[i].addEventListener('click', function (evt) {
        var nextLang = evt.currentTarget.getAttribute('data-lang-switch');
        applyLang(nextLang, true);
      });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
