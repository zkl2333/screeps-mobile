# Changelog

This file documents user-facing changes for **Terminal for Screeps** in a single bilingual file (`### English` and `### 简体中文` subsections under each version). Release pipelines automatically route the content by platform and locale: GitHub Releases keep the full bilingual Markdown, Android `android-latest.json` writes `localizedNotes` (with English in `notes` for backward compatibility) so the in-app updater displays the active language only, and iOS TestFlight uploads separate `en-US` and `zh-Hans` beta notes.

本文件采用单文件双语分节格式（每个版本下包含 `### English` 与 `### 简体中文` 两个子节）记录 **Terminal for Screeps** 的用户可见变更。发版流水线会自动按平台与语言分流：GitHub Release 保留完整中英对照正文；Android `android-latest.json` 写入 `localizedNotes`（并在 `notes` 保留英文以兼容旧版客户端），App 内更新弹窗仅展示当前语种；iOS TestFlight 分别写入 `en-US` 与 `zh-Hans` 两份测试说明。

## [Unreleased]

### English
- **Android three-button navigation bar & immersive Modals**: Eliminated the translucent white contrast scrim behind Android's traditional three-button navigation bar across the main window and all `<Modal>` dialogs (`AppTheme` and day/night `Theme.FullScreenDialog` via `enforceNavigationBarContrast=false`), added live navigation-bar button polarity and root background syncing (`expo-navigation-bar` + `expo-system-ui` with optional-module fallback for existing `0.3.0` builds), and enabled edge-to-edge translucency (`statusBarTranslucent` / `navigationBarTranslucent`) with safe-area bottom spacing across all 23 modal sheets and dialogs.
- **Two-tier room history disk cache & serialization guard**: Rebuilt the room history replay disk cache (`history-chunks-v2/`) into a lightweight hot manifest index (`index.json`, holding chunk metadata and sparse waveform summaries in memory so buffered segments and waveforms render instantaneously across `500t / 2k / 10k / 30k` windows with `0 MB` resident frame memory) paired with per-chunk raw diff files (`chunks/*.json`, `1×` write amplification, dual-watermark `120 chunks / 32 MB / 7-day` LRU eviction, orphan/corruption self-healing, and automatic legacy `history-chunks-v1.json` cleanup), eliminating `JSON.stringify` string-length `RangeError` crashes during multi-chunk replay caching; also added serialization error recovery with protective eviction to `PersistentJsonCache`.
- **Continuous room history timeline, combat/event waveform & scrub preview**: Replaced the single-chunk 100-Tick replay slider with a continuous sliding-window timeline (`500t / 2k / 10k / 30k`, locked to `300t` in Demo Mode) that advances smoothly across chunk boundaries, pre-warms nearby chunks on entry, debounces unbuffered long-window scrubbing, and provides a one-tap jump-to-latest indicator; added a buffered baseline strip, layered mini waveform bars distinguishing combat/healing/structure hits from low-profile milestone events (new Creep spawns, completed constructions, Controller RCL changes, and non-combat tombstones), and an edge-clamped scrub preview bubble showing target Tick and event summaries.
- **Floating combat damage & heal numbers**: Added per-Tick net damage, heal, and structure-hit floating numbers (`Combat Numbers` toggle in Display Options, enabled by default) across Live Room, Room History replay, and Demo Mode, with same-tile multi-unit offset stacking, camera-zoom tracking, and static freeze inspection while paused.
- **Smart player badge cache refresh**: Replaced 7-day-only badge caching with `user.badge` fingerprint invalidation (immediately refreshing when a player's badge parameters or custom SVG path change), 24-hour stale-while-revalidate background updates (upgrading the cache schema to v2 so legacy cache files refresh cleanly), and pull-to-refresh force reload (with `Cache-Control: no-cache`) on Overview and Player Profile sheets; also fixed `PlayerBadge` and World Map skipping background revalidation for stale cached badges.
- **Fix Season room history replay 404**: Updated the Season (`shardSeason`) room history chunk URL builder to request the root `/room-history/shardSeason/{room}/{base}.json` path instead of the `/season/room-history/...` prefix, resolving HTTP 404 failures when loading Seasonal server replays.
- **Restored 5-tab layout with Account tab, Explore (PvP & Leaderboard) & Terminal Hub**: Kept the familiar 5-tab bottom bar (**Overview**, **World**, **Terminal**, **Market**, **Account** with unread Messages badge) while moving **Explore** (combining the live **PvP** battle feed with time-window/Shard filters and direct room jumps, plus **Leaderboard**) to a dedicated stack screen reachable from **Account** and the World Map PvP button; grouped **Console**, **Branches**, and **Web Shortcuts** into the **Terminal** hub with unified header actions; added an **Assets** shortcut and refined Overview room/bookmark navigation.
- **Console Shard defaults & UX polish**: Improved default target Shard selection in Console (prioritizing active Shards with owned rooms or live CPU allocation instead of stale defaults), refined Terminal, Leaderboard, Messages, and Account & Settings interactions, and unified Overview's top-left avatar, username, and connection status pill into a single entry to **Account & Settings** without a duplicate quick-switch sheet.
- **Fix World Map error when switching servers**: Fixed `Resource can be set only once` errors thrown by PixiJS `BaseTexture` on World Map server switches and asynchronous badge updates by redrawing each tracked badge texture on an isolated offscreen canvas with `baseTexture.update()` (and safely swapping `baseTexture` with listener migration on non-canvas fallbacks), preventing world-data updates from being interrupted.
- **Season World Map tile recovery, viewport abort & boundary sectors**: Fixed external map-tile, badge, and server-capability cache subscriptions (`useSyncExternalStore` with explicit revision/sync keys and immediate disk hydration) being frozen on initial snapshots under React Compiler across World Map, Live Room, and room terrain thumbnails. Added `AbortSignal` cancellation when panning rooms out of the viewport so stalled tile requests immediately release the 8-slot concurrency pool without counting toward failure backoff, added per-source fast fallback to `/api/game/room-terrain` after 3 consecutive tile failures (recovering automatically once a background probe succeeds), and marked omitted non-rectangular Season (`shardSeason`) rooms as `out of borders` so panning across empty corner sectors no longer repeatedly requests `map-stats` or flashes the status indicator.
- **Mid-zoom World Map tile loading & badge-based player colors**: Fixed World Map tile prefetching, the loading progress pill, failed-tile retries, and skinned-room terrain fallback being suppressed at medium zoom (`18–55pt`) by driving all viewport tile gates from a single `wantTerrainTiles` flag emitted by the WebView renderer and included in window deduplication signatures (eliminating duplicate threshold checks and missed triggers when crossing `18pt` on clamped small maps). Unified zoomed-out (`< 18pt`) overview territory fills and fallback initial discs with `roomMap2` unit colors—preserving `user.color` from `map-stats`, defaulting to player badge hues with a brightness floor, and following the **Badge / Classic** units color mode toggle.
- **World Map tile progress indicator & Terminal island link coloring**: Added a lightweight, anti-flash (400 ms delay) viewport tile loading progress pill to the World Map status row that distinguishes active tile loading, terrain-fallback retrying, and retry progress, hiding automatically once ready with zero extra requests. Upgraded the `terminal0` layer with client-side connected-component link coloring—keeping main-network links cyan and assigning distinct link colors to split islands while leaving node icons uncluttered—along with an updated bilingual legend noting loaded-area scope.
- **Reliable tile retry & server capability recovery**: Fixed queued map tile retries beyond the 8-concurrency limit being self-cancelled when `tileRevision` increments, shortened single-tile fetch timeout from 8 s to 5 s, triggered `/api/game/room-terrain` fallback on the first tile failure, and added subscriber-scoped exponential backoff retries (`3 s → 8 s → 20 s → 60 s`) when initial `/api/version` capability discovery fails.
- **Full multiline Controller signs**: Both World Map room sheets and Live Room Controller inspector drawers now display the full Controller sign across multiple lines (preserving line breaks and emoji without truncation), along with the signer's badge, username, and relative sign time resolved from existing room/map data without extra network requests.
- **Compact Credits ledger grouped by date**: Market → Credits ledger rows are now 2 lines, grouped under local date headers (`Today` / `Yesterday` / date). Line 1 shows the resource name × quantity and the signed amount; line 2 shows the counterparty (player avatar + username, `NPC`, or the fee room) with the time, plus the unit price as `xxx Cr/u` (price changes show `old → new Cr`). The `@` prefix is removed, and the full exact balance is now shown in the detail sheet.
- **Transaction detail sheet**: Tap any ledger entry to open a receipt-style detail sheet with the resource icon, signed amount, unit price (up to 8 decimals), exact post-trade balance, full timestamp with Tick, Owner / Dealer / `NPC` counterparties with avatars and shortcuts to player profiles and rooms, Order Book and Resource Guide shortcuts, and a collapsible "More info" section with copyable entry ID, order ID, user IDs, and resource code. Listing-fee refunds are labelled as refunds.
- **Counterparty avatars without 429 bursts**: Usernames and avatars are resolved through the persistent user directory cache with at most 2 concurrent requests, at least 250 ms between requests, up to 16 prefetches per page, and a 60 s cool-down after HTTP 429. Demo Mode resolves them locally with zero network requests.
- **Transaction detail Shard & live-room jumps**: The transaction detail sheet now displays a `Shard` row whenever the entry carries a Shard (including nested `extendOrder` / `changeOrderPrice` payloads) or room reference, while keeping global account-item entries (`Pixel`, `CPU Unlock`, etc.) clean. On multi-Shard servers, entries without an explicit Shard show `Unknown` and disable room jumps instead of silently falling back to the active Market Shard. Tapping a room chip now routes through the World Map seamless jump directly into that Shard's live room, waiting for session readiness, expanding world bounds before focusing, and showing a notice if the target Shard is unavailable on the current server.
- Fixed duplicated parentheses in Simplified Chinese resource names on the detail sheet (e.g. `氧 (Oxygen) (O)`).

### 简体中文
- **根治 Android 三键虚拟导航栏白底并统一弹窗沉浸**：通过 Android Config Plugin 为主窗口（`AppTheme`）与日/夜间 `<Modal>` 独立窗口（`Theme.FullScreenDialog`）关闭系统强制的 90% 白色对比度遮罩（`enforceNavigationBarContrast=false`）并保持导航栏全透明；接入 `expo-navigation-bar` 与 `expo-system-ui` 随 App 内深/浅主题实时同步三键图标亮暗及根窗口背景色（带可选原生模块降级保护，向下兼容旧版 `0.3.0` 安装包接收 OTA），同时为全仓 23 处 `<Modal>` 弹窗与底部抽屉补齐 `statusBarTranslucent` / `navigationBarTranslucent` 及底部安全区间距。
- **房间历史回放双层磁盘缓存重构与序列化防崩**：将房间历史回放磁盘缓存（`history-chunks-v2/`）重构为「轻量热索引 `index.json` + 单分块独立原始 diff 文件 `chunks/*.json`」双层分离架构——热索引仅常驻分块元数据与稀疏波形摘要（帧数据 `0 MB` 常驻内存，进房或切换 `500t / 2k / 10k / 30k` 窗口 `0ms` 即时点亮已缓冲底纹与波形），冷数据按块独立落盘（单次写放大 `1×`，支持 `120 块 / 32 MB / 7 天` 双水位 LRU 自动淘汰、损坏/孤儿文件自愈与旧版单文件 `history-chunks-v1.json` 自动清理），彻底解决多块回放缓存拼接触发的 `JSON.stringify` 超限 `RangeError`；同时为通用 `PersistentJsonCache` 补齐序列化异常捕获与折半保护性淘汰兜底。
- **连续回放时间轴、战斗/里程碑波形与拖动预览气泡**：将原先局限于单块 100 Tick 的回放进度条升级为连续滑动窗口时间轴（支持 `500t / 2k / 10k / 30k` 四档切换，演示模式固定 `300t`），跨分块顺播平滑推进不回弹、进房自动轻量预热邻近分块、大窗口拖动未缓冲区间智能防抖，并提供一键跳回最新 Tick 状态圆点；轨道内置已缓冲淡底纹与分层迷你波形（高柱区分单位交火伤害、治疗与建筑受击，低矮柱标记 Creep 孵化、建筑竣工、Controller RCL 变动与自然死亡墓碑 4 类里程碑事件），手指拖动时实时弹出防越界预览气泡展示目标 Tick 与事件摘要。
- **实时与回放房间伤害/治疗飘字**：在实时房间、历史回放与演示模式中新增每 Tick 净掉血、治疗与建筑受击浮动数值（显示选项新增「伤害/治疗飘字」开关，默认开启），支持同格多单位错位排布、镜头缩放跟随以及回放暂停时原地定格查看。
- **头像缓存智能刷新**：将原先最长 7 天不主动更新的徽章缓存升级为基于 `user.badge` 参数指纹的即时失效机制（玩家修改头像配色、图案或自定义 SVG 路径后立即后台拉新），配合 24 小时 SWR 后台静默更新（缓存结构升至 v2，旧缓存自动平滑重建），并在总览与玩家资料卡接入下拉强制刷新（携带 `Cache-Control: no-cache` 绕过系统 HTTP 缓存）；同时修复 `PlayerBadge` 与世界大地图跳过过期徽章后台刷新的问题。
- **修复赛季服房间回放 404**：修正赛季服（`shardSeason`）房间历史回放分块请求路径，改为直接请求根路径 `/room-history/shardSeason/{room}/{base}.json`（去掉多余的 `/season` 前缀），解决赛季服房间回放拉取返回 HTTP 404 的问题。
- **底栏保持总览/世界/终端/市场/账户，新增 PvP 动态与终端中心**：底部 5 个标签页维持**总览**、**世界**、**终端**、**市场**、**账户**（最右账户保留站内信未读角标），将**探索**（集成实时 **PvP** 战报动态、时间窗口/Shard 筛选与直达房间，以及**排行榜**）作为二级页从**账户**页与世界大地图 PvP 按钮进入；**终端**升级为三段中心，聚合**控制台**、**代码分支**与**常用网页**并统一顶栏操作；总览新增**资产**入口并优化房间/收藏流转。
- **优化控制台默认 Shard 与多页交互细节**：改进控制台默认目标 Shard 选择逻辑（优先匹配当前有房间或活跃 CPU 分配的 Shard），打磨终端、排行榜、站内信与账号设置交互，并将总览顶栏左侧「头像 + 用户名 + 状态胶囊」收口为直达「账号与设置」页的统一入口，移除重复快切弹窗与多余下拉箭头。
- **修复切换服务器后大地图报错**：修复在进入实时房间后切换服务器或异步刷新玩家徽章时，因重复调用 PixiJS `BaseTexture.setResource` 抛出 `Resource can be set only once` 并中断大地图数据更新的问题；现改为每张徽章纹理复用独立离屏画布原地重绘并调用 `baseTexture.update()`（非画布回退路径安全替换 `baseTexture` 并迁移监听）。
- **修复赛季服大地图瓦片焊死、划走即时中断与空洞扇区重复请求**：将服务器能力探测、大地图、实时房间与房间缩略图的外部缓存及徽章订阅全面改为 `useSyncExternalStore` 稳定快照与显式版本键（并挂载即触发磁盘能力缓存水合），修复 React Compiler 编译优化将首帧空瓦片源焊死的问题；为瓦片队列接入 `AbortSignal`，房间划出视口立即中断挂起请求并释放 8 并发槽（不计入失败退避），同一瓦片源连续失败满 3 次后新视口免等 5 秒超时直接快速回退 `/api/game/room-terrain` 并在后台探测成功后自动切回静态瓦片；同时将赛季服（`shardSeason`）非矩形裁剪缺省房间标记为越界（`out of borders`），消除滑过角落空扇区时反复请求 `map-stats` 与状态栏闪烁。
- **修复大地图中景瓦片加载并统一头像配色**：将大地图瓦片预取、顶栏加载进度胶囊、失败重试与皮肤房地形补拉统一改由 WebView 渲染器产出的单一真源 `wantTerrainTiles` 驱动（同步纳入视口去重指纹），修复手机中景缩放（`18–55pt`）下不出瓦片与进度胶囊、以及小尺寸私服地图原地缩放跨过 `18pt` 时的漏推问题；同时在 `map-stats` 解析层保留 `user.color`，将远景总览（`< 18pt`）领地铺色与头像未加载时的首字母圆盘底色统一为与单位像素点同源的头像主色（带亮度托底，并联动图层面板的「头像色 / 经典色」开关）。
- **大地图视口加载进度提示与 Terminal 连通孤岛连线着色**：世界大地图顶栏副行新增轻量瓦片加载进度胶囊（400 ms 防闪延迟，零额外网络请求），清晰区分瓦片加载中、已切地形兜底后台重试与失败重试进度，全部就绪后自动隐藏；`terminal0` 图层升级纯前端连通分量连线着色，主网连线保持青色、分裂孤岛连线自动区分异色（节点图标保持原样不额外套圈），并在图层卡片与顶栏补齐线条图例与「已加载区域」说明。
- **修复大地图瓦片重试自取消与 `/api/version` 失败自动重试**：修复超出 8 并发上限的瓦片重试任务因 `tileRevision` 递增被立刻自取消的问题，单张瓦片请求超时从 8 秒缩短至 5 秒并在首次失败即触发 `/api/game/room-terrain` 地形兜底；同时为 `/api/version` 服务器能力探测补齐按活跃订阅者管理的指数退避自动重试（`3s → 8s → 20s → 60s`）。
- **大地图与实时房间完整展示房间签名**：世界大地图房间卡片与实时房间控制器详情抽屉现改为多行完整展示控制器签名（保留换行与 Emoji，不再截断），并在底部补充展示签名者徽章、用户名与相对时间，复用现有房间与地图数据、不产生额外网络请求。
- **资金流水改为两行并按日期分组**：市场 → 资金流水每条改成 2 行，并按本地日期分组（「今天」「昨天」或日期标题）。第 1 行为资源名 × 数量与红绿变动额；第 2 行为交易方（玩家头像 + 用户名、`NPC` 或手续费房间）加时间，右侧为单价 `xxx Cr/个`（改价显示 `旧价 → 新价 Cr`）。去掉了容易误读的 `@` 前缀，完整精确余额改到详情页查看。
- **新增交易详情页**：点任意一条流水即可打开收据式详情页，展示资源图标与变动额、最多 8 位小数的单价、成交后精确余额、完整时间与 Tick、Owner / Dealer / `NPC` 交易方（带头像，可跳转玩家档案与房间）、查看盘口与资源图鉴入口，以及可折叠的「更多信息」（可复制流水 ID、订单 ID、用户 ID 与资源代码）；挂单手续费退还单独标注为「退费」。
- **交易方头像防 429 限流**：用户名与头像通过持久化用户目录缓存解析，最多 2 个并发、请求间隔不少于 250 ms、每页最多预取 16 个，遇到 HTTP 429 自动冷却 60 秒；演示模式本地解析，零网络请求。
- **交易详情页补齐 Shard 并改跳实时房间**：当流水包含 Shard（兼容嵌套 `extendOrder` / `changeOrderPrice` 字段）或关联房间时，交易详情页明细卡新增 `Shard` 行，纯跨服账号项（如 `Pixel`、`CPU Unlock` 等）保持简洁不展示；多 Shard 服务器下若流水缺失明确 Shard，则显示「未知」并禁用房间跳转，避免误落到市场页当前选中的 Shard。点击房间胶囊现改为经由世界大地图无缝切到目标 Shard 并直达实时房间，同时加固跨 Shard 跳转前的会话就绪等待、世界边界扩展与目标 Shard 不可用提示。
- 修复详情页资源名在简体中文下重复括号的问题（如 `氧 (Oxygen) (O)`）。

## [0.3.0] - 2026-12-19

### English
#### Highlights
- **Market redesign & interactive Production Chains**: Overhauled Market headers, virtualized order books, full-width 3-row Credits ledger receipts, and unit-aware large-number trade inputs; added standalone **Resource Detail** pages with interactive `×1 / ×10 / ×100` Lab & Factory recipe trees and Boost breakdowns.
- **Per-account Room Bookmarks & live `roomMap2` previews**: Bookmark favorite rooms with optional notes across Overview, World Map, Live Room, and History Replay; unified Overview room thumbnails to real-time `roomMap2` dot rendering without losing scroll position when switching tabs.
- **Faster cold start, Overview trends & Web Shortcuts**: Eliminated post-splash cold-start spinners; added global **Web Shortcuts** with an embedded WebView, multi-Shard interval trend lines, and configurable compact number units (`万/亿` or `K/M/B`).
- **Live Room tools, Boosted Creep panel & Controller progress**: Added flag placement/editing, 16-structure construction placement, structure/unit actions, `T1 / T2 / T3` Creep body-part tiers, independent DPR (`1×–3×`) and FPS (`20 / 30 / 60 / Native`) controls, and proper Controller upgrade progress bars (suppressing `Hits 0`).
- **World Map topology, skins & badge loading**: Added the **Terminal Network** topology layer, 512×512 room skins, 21 statistical overlays, player/random search, persistent tile caching, center-out batched badge prefetching, and per-server isolated WebView badge caches.
- **Private servers & performance**: Added rolling session Token refresh and silent re-auth recovery for private servers, fixed custom-server live-room sync and world-bounds probing, eliminated Account tab storage-probe freezes, streamlined the Sign In screen, and added `HH:mm` precision to the read-only Account patch label.

#### Startup & Overview
- Fixed switching between **My Rooms** and **Bookmarks** on Overview jumping back to the top of the screen by removing the active section tab from the `FlashList` remount key and separating owned/bookmark item recycling via `getItemType`.
- Added per-account **Room Bookmarks** stored in isolated user-data storage (`screeps-user-data-v1`), completely separate from cache clearing and SecureStore limits, with automatic Demo Mode sample bookmarks, a **My Rooms / Bookmarks** segmented toggle in Overview sharing Shard filters and Grid/List layouts, on-demand `roomMap2` dot-preview subscriptions for the active tab only, optional single-line notes (up to 40 characters), and a bilingual empty state linking to the World Map.
- Unified Overview room preview thumbnails to real-time `roomMap2` dot rendering (consistent with Player Profile sheets and World Map thumbnails) via an isolated, visibility-gated WebSocket subscription with 500 ms startup delay, 120 ms batch flushing, 24-room sliding-window concurrency, shard-filter prioritization, custom private-server channel fallback, in-memory per-account caching (excluded from disk snapshots), Demo Mode `roomMap2` generation, and seamless fallback to cached `worldMap2` and `miniMap` overlays.
- Overhauled the **Custom Panel (SPP v1)** cross-Shard **All** view layout for readability: capped `stat` cards with per-Shard breakdowns to 2 columns (preventing badge and value clipping) and stacked `delta` captions on a second line, hid redundant Shard badges when all active Shards report identical values so titles span full width, added strict `identical` folding and right-aligned tabular numeric columns for `list` blocks, and aligned per-Shard telemetry breakdown rows into full-width left/center/right columns.
- Upgraded the **Custom Panel (SPP v1)** with a generic cross-Shard **All** aggregation view (defaulting to All on multi-Shard accounts) and a cleaner single-row Overview header: automatically skips Shards without a valid SPP payload, aggregates numeric `stat` values (totals/averages) and `bar` progress entries, tags `alerts`, `list`, and `table` entries with color-coded Shard badges (`S0`, `S1`, ...) while preserving exact source-Shard navigation on duplicate room names, groups `text` notes by Shard, and fixes partial-failure count interpolation and initial-load HTTP 429 empty-state handling.
- Aligned Demo Mode CPU and Memory telemetry to account-level live updates matching standard multi-Shard server payloads (while retaining private-server per-Shard extension compatibility), and fixed English singular/plural noun formatting (`1 room` / `1 creep` / `1 player`) in the Overview Shard breakdown card.
- Shortened the Demo Mode banner copy (`Demo · Local multi-shard simulation`) with multi-line wrapping instead of trailing ellipsis, and simplified the 4th Account Summary KPI title from `Controlled Rooms` to `Rooms` with auto-scaling fit so it never clips beside the `creeps` pill on narrow and large phones alike.
- Fixed `SegmentedControl` `fitContent` buttons clamping to equal widths by explicitly setting `flexBasis: 'auto'`, preventing narrow-screen label truncation on the Overview interval stats selector (`1h / 24h / 7d`).
- Fixed narrow-screen truncation on the Overview interval stats selector (`1h / 24h / 7d`) by letting the interval segmented control size to its label widths.
- Localized Overview chart interval pills (`1h / 24h / 7d`), Shard tick-speed units, power metric units, and SPP Custom Panel demo/settings labels across Simplified Chinese and English.
- Compacted the Overview header by merging the server badge and connection status into a single compact status pill (`Server · Status`) with auto-scaling single-line fit, and placed the official API rate-limit unlock pill directly beneath the header row so it stays full-width and readable without crowding the avatar or right-side action controls.
- Added optional **Custom Panel (SPP v1)** support (disabled by default with zero Overview layout changes and zero extra requests): configure a private RawMemory `Segment` (`0–99`, default `98`) and run on-demand diagnostics under Account → Tools; once enabled, a compact dual-state icon pill in the Overview header switches between **Empire** and **Bot Panel**, rendering telemetry (`CPU`/`Bucket`/`GCL`/`GPL`), grouped alerts with tappable room shortcuts, and all 5 native SPP v1 card primitives (`stat`, `bar`, `list`, `table`, `text`) with 30-second per-Shard caching, zero background polling, and bilingual offline Demo Mode snapshots.
- Eliminated the post-splash loading spinner on cold launch by holding the native splash screen with a smooth 220 ms fade (with a 2 s safety fallback) until local settings and session hydration settle, and preloading both the Overview snapshot and a persistent SWR interval-stats cache before revealing the first screen.

#### Market
- Surfaced owned account-level resource balances (`CPU Unlock`, `Pixel`, `Access Key`, and `token`) directly in Market **All / Account** catalog row subtitles, the Order Book modal header, and standalone Resource Detail pages (falling back to `overview.account.resources` when no route amount is passed) with zero extra network requests.
- Fixed the **Guide** button inside the Market order-book sheet failing to navigate on iOS: retained the last displayed resource across the modal exit animation so native `onDismiss` fires reliably, with an idempotent 450 ms fallback timer and clean teardown on normal dismissal.
- Changed the Market category tab bar to content-sized horizontal scrolling so `Commodities` and neighbor tabs render without truncation across locales, enabled clean wrapping for the Order Book sheet subtitle row beside the `Guide >` pill, and fixed English singular/plural formatting in My Orders group counts (`1 order` vs `N orders`).
- Updated market room-distance and energy-freight estimates to use flat planar room distance without world-edge wraparound, and added dedicated bilingual error messages when a trade fails due to a broken Terminal Node relay chain (`ERR_NO_PATH`).
- Upgraded the Resource Detail page (`/resource/[type]`) with an interactive top-down vertical recipe tree featuring in-card production badges (`Lab · cooldown` and tiered `Lv.0–5 · cooldown`), branch expand/collapse toggles, tap-icon detail navigation, `×1 / ×10 / ×100` batch scaling, and an aggregated raw base-materials summary grid.
- Refined Market catalog rows (removing redundant category prefixes when filtered, shortening category labels, and improving layout balance) and surfaced the associated `Shard` badge directly on Credits ledger entries.
- Added a standalone **Resource Detail** page (`/resource/[type]`) with Lab reaction and Factory production/decompression recipes, downstream usage lookups with multi-level chain navigation, Boost compound effect and per-part cost breakdowns, and live current-Shard Best Ask / Best Bid / average price snapshots with direct links to the Market order book; wired entry points from room inventory slots and Market order books.
- Localized Simplified Chinese short names for `power`, `ops`, `token`, `pixel`, and `accessKey` across Market lists, inventory slots, and trade sheets, unified `Terminal` / `Credits` Chinese terms, and kept Market resource search matching resource codes as well as both active-locale and English names.
- Redesigned the Market Credits ledger into full-width 3-row receipt cards with resource icons (or semantic action badges), localized resource names, full-width unit-price/route/dealer details, and full exact Credits balances without compact truncation; parsed nested listing-fee payloads (`order`, `extendOrder`, `changeOrderPrice`) and replaced the top-bar Shard selector with a static **All Shards** badge on the account-wide **My Orders** and **Ledger** tabs.
- Standardized Simplified Chinese short names for 6 commodities (`metal`, `biomass`, `silicon`, `mist`, `wire`, `switch`) so Market lists, inventory slots, and ledger rows display Chinese names consistently with their detail drawers.
- Fixed high-unit-price layout overflow and truncation in the Market order-book sheet (such as `cpuUnlock` and `token`): stacked the hero latest average price on its own auto-scaling row above the 14-day delta pill and volume, switched `>= 1,000,000 Cr` Best Ask / Best Bid / Spread KPI cards and 14-day low/high chart range readouts to high-precision compact units following the **Number Units** setting, enabled header wrapping, and added flex-shrink guards on order rows.
- Upgraded large-number inputs across Create, Deal, and Manage trade sheets with live thousands separators, BigInt lossless unit-mode selection (`个 / 万 / 亿` or `1 / K / M / B` following the **Number Units** preference), live conversion readouts, unit-aware paste parsing (`k`/`m`/`b`/`千`/`万`/`亿`), one-tap clear buttons, quick additive amount pills (`+1K`–`+100K` / `+1千`–`+50万`, capped by `max` on Deal), and `All Stock` / cached `Current` / `Best Ask` / `Best Bid` shortcuts; also renamed the order-book header metrics to **Best Ask / Best Bid** for clarity.
- Fixed Credits balance displays across Overview, Account, Market header, and trade sheets to follow the **Number Units** setting consistently, and increased balance compact precision (up to 4 decimals for `亿/万亿/B/T` and 3 decimals for `万/K/M` with trailing zeros trimmed).
- Redesigned the Market header, My Orders filterable compact cards, and trade sheets with frameless resource icons, restrained rounded corners, a dedicated resource picker view, a single-screen 3-step create-order flow, and a sticky semantic submit bar.
- Sanitized invalid room names (such as literal `"undefined"`, `"null"`, or placeholder strings) on account items (`pixel`, `cpuUnlock`, `accessKey`, `token`), regular orders, and Credits ledger routes, distinguishing global account items from unknown rooms.
- Browse the full virtualized order book beyond the previous 60-order limit. Prices use thousands separators and cumulative bars show depth. Sort by price in either direction, freight-adjusted price, quantity or distance, and filter by room or order ID.
- Overview snapshots show global holdings and individual Terminal inventories for energy freight estimates. The market caches 14-day average price statistics for 30 minutes without background polling.
- Trade manually or place buy and sell orders with live checks for the 5% listing fee. Copy an order ID, change a price, extend an order or cancel it. All actions also work offline in Demo mode.
- **Market manual refresh syncs account balance**: Pulling to refresh on Market, or manually refreshing the Order Book and Resource Detail views, now also fetches `/api/auth/me` (with in-flight deduplication and 1.5 s throttling) to update Credits and account-level resource balances (`Pixel`, `CPU Unlock`, `Access Key`, `token`) in place without waiting for the 3-minute Overview cache.
- **Android HTTP private server support**: Enabled `android:usesCleartextTraffic="true"` via an Expo Config Plugin so Android release builds can connect to self-hosted HTTP Screeps private servers (LAN IP or public HTTP endpoints) instead of failing with `CLEARTEXT communication not permitted`.

#### Room view
- Fixed the Live Room Inspector showing a meaningless `Hits 0` card and hiding the RCL 1–7 upgrade progress bar when servers send `hits: 0`, `hitsMax: 0`, and `progressTotal: 0` on a `controller` (also suppressing generic `0/0` hits cards while keeping valid `0 / max` durability states such as regrowing `terminalNode` objects), removed the duplicate `Upgrade Progress` row from Controller Details for RCL 1–7 (keeping `Max Level (RCL 8)` for RCL 8), passed the active locale to progress-bar number formatting, and added narrow-screen auto-scaling so large RCL 7 progress values fit cleanly on a single line.
- Added a one-tap bookmark star toggle to the standalone Room History replay header and a **Bookmarks** section to its quick room switcher modal for cross-Shard jumps.
- Fixed real-time WebSocket synchronization on custom private servers: subscribe directly using unprefixed room channels first (falling back to shard-prefixed channels only on explicit channel errors) and accept complete first-frame room snapshots so rooms no longer stall on `Syncing room…` with periodic HTTP fallbacks.
- Unified Demo Mode terrain generation across World Map tiles, Live Room zoom-in, and Room History replay for seamless terrain continuity, and added offline SVG-based Demo Mode room decorations (`floorLandscape`, `wallLandscape`, `wallGraffiti`) driven by the active **Decorations** toggle without remote network requests.
- Added damaged-progress percentages and estimated full-repair / activation countdowns (at `400 hits/tick`) for `StructureTerminalNode` objects in the Live Room Inspector.
- Localized Live Room Inspector titles, detail sections (Lab compounds, Minerals, Deposits, dropped resources, Nuker Ghodium, Power Bank reserves, Power Creep classes, and Spawn fallback labels), TTL subtitles, and Safe Mode duration readouts.
- Unified the Room History jump-to-Tick input with live thousands separators, unit-aware paste cleanup, and a quick clear button.
- Split live-room rendering controls in Display Options into independent **Resolution (DPR)** (`1× / 2× / 3×`, default `3×`) and **Frame Rate (FPS)** (`20 / 30 / 60 / Native`, default `60`) selectors with automatic migration from legacy quality presets, auto-boosting `20/30 FPS` to `60 FPS` during pan/zoom gestures, fixing integer frame-interval truncation in the PixiJS ticker so locked frame rates hold steady across 60–120 Hz displays, and streamlining the performance HUD readout.
- Upgraded the Creep body-parts panel with 30 standard boost compound tiers (`T1 / T2 / T3` color-coded badges and header tier summary), compact per-category stats with effective combat/output breakdown for all 8 part types, cleaner proportional black damage/destroyed overlays, and integer SVG canvas padding to eliminate right/bottom dot edge clipping.
- Guarded room controller safe-mode visual effects when `gameTime` is not yet initialized so safe-mode rings and glow do not flash prematurely.
- Changed default live-room render quality to High (up to native 3× DPR) and dynamically labeled each preset in Display Options with the device's effective DPR and FPS budget.
- Redesigned the Creep body-parts panel with 3-state colored dots (intact, partially filled wounded, and hollow slashed destroyed parts), tappable per-slot inspection with boost hints, and a first-appearance-ordered category breakdown.
- Anchored zoom controls to the bottom-right thumb zone across World Map, Live Room, and Room History replay without layout jump on map-to-room switches, automatically yielding when bottom sheets or tool docks open.
- Creep resource circles now update instantly without bouncing or lagging during repeated transfers. The white background circle appears only when a creep carries resources other than energy or power.
- Toggle Spawn and Creep names separately for your side and enemies. Existing settings carry over, and new configurations show Spawn names while hiding Creep names.
- Repeated RoomVisual commands now layer correctly. Filled polygons keep their default white outline, and text supports legacy `size` values and small fonts.
- Cleared resources stay empty after live updates, even when older resource fields remain. Private servers that send only those fields are still supported.
- Action beam glow filters now render at the active display resolution so laser and action beams stay steady on high-DPI screens without jitter.

#### World map & Leaderboard
- Added one-tap bookmark toggles to the World Map room detail card and the live-room **More (`···`)** menu (with a compact starred indicator next to the live room name), and upgraded the quick-jump drawer into a combined **Bookmarks + My Rooms** sheet supporting pin-to-top, inline note editing, and cross-Shard jumps.
- Improved custom private-server World Map loading: subscribe to `roomMap2` and `mapVisual` channels without shard prefixes first (falling back once to shard-prefixed channels on channel errors), probe asymmetrical private-server world bounds via `POST /api/game/rooms` (with automatic `map-stats` fallback and dynamic bounds expansion for start/owned rooms), load terrain in batches via `POST /api/game/rooms` (falling back to single-room terrain requests on older servers), replace permanent session-wide terrain failure blacklisting with 15-second cooldown retries, and mark rooms absent from valid custom-server `map-stats` responses as out of borders instead of drawing empty sector tiles.
- Calibrated World Map layer geometry and palette across all 14 overlays: restored the flush 1/50-width translucent yellow inner border for Safe Mode rooms with a fully transparent interior, adjusted Owner/Reserved player badges to standard RCL-scaled proportions with a crisp 5% inset pure-black stroke (removing outer backdrops/shadows while preserving 50%-opacity borders on reserved rooms), refined Terminal node/ring/link proportions and dual-state durability arc colors, removed extraneous Novice/Respawn full-cell shading and 1px solid outlines in favor of pure inward-fading boundary gradients, and fine-tuned Power overlay alphas, Stats badge styling, Mineral hues, MapVisual dash/dot ratios, and Available `openTime` precedence; also removed the top-bar collapsible legend bar and redundant color-dot chips from the World Map layer sheet in favor of cleaner mode descriptions.
- Aligned Demo Mode `roomMap2` layouts (`W14N23` and other showcase colonies) with live-room terrain and key anchors, enriched road arteries, core structures, and perimeter ramparts on high-RCL colonies, synchronized shared World Map room skins with Live Room decorations, and relocated the Demo Mode safe-mode highlight to `W15N23` so the purple `W14N23` skin stays clear.
- Reorganized World Map layer controls into **Base Views** (`None`, `Owner`, `Minerals`, `Terminal Network`) and 3-period **Stat Views**, decoupling **Highlight** (`None / Claimable / Power`), **Units Coloring** (`Badge / Hostile`), **Novice & Respawn Zones**, **Map Visuals**, and **Decorations & Room Skins** into independent preference toggles.
- Upgraded World Map rendering quality across all layers: added 512×512 baked room skin compositing with foreground floor textures, wall graffiti tiling/rotation, `#232513` swamp tinting, and high-quality bilinear smoothing for terrain and skins while keeping `roomMap2` unit/structure pixels crisp; removed inter-room grid lines and permanent label clutter; switched **Minerals** to density-scaled dual-layer translucent crystal icons, **Terminal Network** to `terminalNode` SVG icons with damage-only arcs and perimeter-trimmed cyan links, **Novice / Respawn Zones** to 3-stop feathered inner gradients without internal seams, **Stats** badges to linear area-proportional scaling, and **Owner / Reserved** badges to sleeker proportions.
- Added the **Terminal Nodes** network topology layer (`terminal0`) showing active/regrowing hexagon node icons, 20-segment durability rings, orthogonal active-to-active relay links, per-room node status/countdown rows in the room detail card, graceful fallback to basic map view on older private servers, and Demo Mode topology examples; also added 3-period **PvP Damage** heatmaps (`1h / 24h / 7d`) and updated `statsMax` parsing to support keyed object responses alongside legacy numeric values.
- Added a unified persistent map tile cache (stored under `screeps-cache-v1` and integrated into Storage & Cache stats/clearing) shared across Overview room thumbnails and the World Map, with automatic per-server season-change detection and cache reset (clearing stale previous-season tiles and terrain when `/api/version` changes `mapTileBaseUrl` or `seasonN` features), instant zero-network local `terrainCache` fallback rendering, and recoverable retry/timeout handling.
- Hid the Season scoreboard tab on non-seasonal live servers (official, PTR, and non-seasonal custom servers), automatically falling back to the World (GCL) tab in both leaderboard controls and persisted store caches while keeping it available on Season servers and Demo Mode.
- Synced World Map Canvas resolution with the independent `maxDpr` setting (`1× / 2× / 3×`).
- Refined World Map safe-mode indicators to a translucent flush yellow inner border drawn beneath player badges and room labels, and switched Novice/Respawn zone overlays to clean full-cell translucent shading without glowing outer outlines or double-stacking on claimable masks.
- Enabled up to native 3× DPR on the World Map Canvas synced with the active render quality preset, and switched room thumbnail smoothing to physical-pixel thresholds for sharper zoom clarity.
- Restored color legends for the 3 primary World Map layers (Terrain, Controller Level, Mineral) in the layer menu and added a lightweight collapsible legend bar on the map screen.
- Fixed Season server scoreboard parsing, ranking offsets, inline badges, and default score handling; the Season server now opens directly on the Season scoreboard with personal rank lookup and server-side search pagination.
- World map reserved-room player badges now render at clean 50% opacity without stacked dark backdrops.
- Reorganized the World Map layer menu to pin the 3 most common views (None, Controller Level, Mineral) at the top while collapsing advanced statistics overlays by default.

#### Player badges
- Updated World Map badge prefetching to prioritize the selected room owner and rooms closest to the viewport center, skip already cached and cooldown accounts, and fetch remaining visible owners in batches of 64 so players beyond the first 64 owners and `Invader` are no longer dropped when zoomed out.
- Removed the built-in hand-drawn `Invader` fallback SVG so `Invader` and regular players share the standard `/api/user/badge-svg` fetch and cache path, keeping the existing World Map letter-circle fallback while loading or when no SVG is returned.
- Fixed cross-server badge bleed inside the WebView renderer: room Creep badges and World Map player icons now use a unified per-server scoped cache pool (`serverUrl` + Demo Mode isolation), resetting leftover textures to blank immediately on server/mode switches while keeping previously visited servers' decoded badges warm for instant restoration.
- Requested and cached player badges independently per server URL (keeping Main Shards, Seasonal, PTR, and private servers separate) and omitted private auth headers on `/user/badge-svg` requests.
- Visible badges load first when scrolling or switching leaderboards. Custom path badges display immediately, and temporary failures retry automatically. The main, seasonal and PTR servers now share up to 1,000 cached badges.

#### Account, Power Creeps & General
- Included local hour and minute (`HH:mm`) in the read-only Account patch timestamp (`<shortId> · MM-DD HH:mm`) so multiple same-day OTA builds can be distinguished at a glance without adding extra prompts on iOS.
- Added `@screeps/backend` and `screepsmod-auth` rolling session Token support for private servers: continuously refreshes active tokens from HTTP `X-Token` response headers and WebSocket `auth ok <token>` frames through an isolated core session broker (with debounced Keychain/Keystore persistence and zero React/WebSocket identity churn), securely stores password-login credentials on-device for single-flight silent `/api/auth/signin` recovery on HTTP `401` or WebSocket `auth failed`, halts infinite WebSocket reconnect loops when credentials are missing or rejected, and displays an actionable bilingual **Session Expired** banner when manual re-authentication is required.
- Eliminated the short freeze when opening the Account tab: preserved serialized byte counts across clean cold-start cache hydration (`PersistentJsonCache` and `OfficialBadgeCacheStore`), switched storage measurement to lazy byte fallback so known disk sizes skip redundant `JSON.stringify` passes, replaced synchronous image-cache directory recursion with chunked async traversal and a 20 s TTL cache (invalidated on clear/scope reset), added a lightweight `measureStorageTotalBytesFast()` path that avoids forcing full cache hydration/flush on Account focus, and deferred storage probes on Account and Storage screens until after navigation frames settle.
- Guarded `Appearance.setColorScheme` in the root navigator so runtimes that do not expose the method do not throw on startup.
- Fixed iOS status bar contrast (dark text on dark background) by syncing `statusBarStyle` (`light` / `dark`) on the root navigation `<Stack>` with the active theme.
- Integrated the shared `screeps-glossary` terminology source across resources, structures, Power Creep classes, and 19 powers, standardizing Simplified Chinese labels to retain English terms for `Power`, `Ops`, `Subscription Token`, `Pixel`, `Access Key`, `Power Spawn`, `Power Bank`, and `Power Creep`.
- Localized remaining English labels across Account, Leaderboard, Power Creeps (`GPL`, class pill, `TTL`), World live/demo status badges, WebView engine error badges, and default Commander fallback names.

#### Generic Web Shortcuts, Overview interval stats & room-alert refinements, clean login redesign, live room tools, and world-map overlays (0.2.0 OTA updates)
- **Remove false-positive Overview hostile/low-tower alerts & room reordering**: Removed subjective hostile-creep (`attacked` / `Hostile ×N`) and low-tower-energy warnings along with alert-based room list reordering on Overview so passing scouts or allies no longer trigger false alarms or shuffle room cards, while preserving objective incoming-nuke badges (`Nuke ×N`) and mini-map unit dots.
- **Generic Web Shortcuts & embedded viewer**: Added a global cross-account **Web Shortcuts** tool (under Account → Tools) for saving custom `http://` or `https://` dashboards and links with add/edit/delete/reorder management and automatic multi-chunk Keychain/Keystore persistence; stays completely hidden on Overview when empty, opens directly on one shortcut or shows a quick picker sheet when multiple exist, and opens in an embedded WebView retaining cookies/local storage with a progress bar, back navigation, quick-switch pills, reload, system browser launch, and error retry.
- **Overview interval stats fixes: number units, multi-Shard trend lines, in-progress trailing bucket & metric dimensions**: Unified compact number unit thresholds (`K/M/B` from `1,000` vs `万/亿` from `10,000`) and explicitly threaded the user's **Number Units** preference across Overview charts and secondary sheets; upgraded line-chart mode under `All` Shards to plot individual color-coded trend curves per active `Shard` with single-Shard peak Y-axis scaling and synchronized touch breakdown; detected unfinished trailing intervals (`In progress`), rendering them with dashed line segments/hollow markers or translucent dashed bars while excluding incomplete buckets from period averages and latest `±%` deltas; and corrected body-part metric titles (`Parts Produced` / `Parts Lost`) with explicit physical unit labels (`energy` / `parts` / `power`).
- **Clean login screen redesign & open-source trust notice**: Streamlined the login screen to focus solely on server connection (moving multi-account management cleanly to the Account tab), added the real app icon header, an in-page Chinese/English language switcher for unauthenticated users, focused headers and gesture-back state cleanup for add-account/re-authentication flows, unified left-aligned stacked inputs with clear buttons, autofill hints, and Android keyboard avoidance, removed redundant official REST previews and prefilled placeholder private IPs, added one-tap password/token switching and official token shortcut links, auto-selected native password auth when private server probing detects `useNativeAuth`, and placed an open-source direct-connection/no-plaintext-password notice with direct GitHub source and Privacy Policy links right beneath the credentials card.
- **Standardize Chinese mineral & compressed bar labels**: Fixed Chinese mineral labels across Market and World Map so only real elements (`H` Hydrogen, `O` Oxygen) and `X` (Catalyst) are translated while fictional minerals keep their original names and symbols (`Utrium (U)`, `Lemergium (L)`, `Keanium (K)`, `Zynthium (Z)`, `Ghodium (G)`), and aligned base compounds (`ZK`, `UL`) and compressed bars/melt accordingly.
- **Live room tools: flags, construction sites, structure destruction & unit self-destruct**: Upgraded the live room header to a single-row 4-button cluster (`Flag` / `Build` / `Focus` / `More`) with three-state switching (`View` / `Flag` / `Build`), added flag creation/recoloring/relocation/removal, 16-structure construction placement & cancellation, structure destruction, Creep self-destruct, and deployed PowerCreep room self-destruct (returning to respawn cooldown while keeping the account character), complete with same-tick local projection, confirmation alerts with risk details (stored resources, spawning Spawn, last Spawn, linked novice walls), snapshot guards against movement/progress churn, bilingual error feedback, and full Demo Mode support.
- **Room safe-mode indicator & render quality settings**: Added live room safe-mode status and countdown indicators in the room header, plus persistent rendering performance/quality controls in Room Display Options.
- **World-map visual upgrades, 21 statistical overlays & player/random search**: Added world-map safe-mode border highlights, respawn/novice zone overlays with countdowns, removed redundant green ownership rings, and added all 21 statistical map layers alongside player search and random room navigation.
- **Per-account store isolation, shared active Shard persistence & copy consistency**: Isolated private account store state to prevent stale cross-account overwrites during fast account switching, synchronized and persisted the active `Shard` per account across World Map and Market, and standardized `Shard` terminology and Overview room warning visibility across Chinese and English locales.
- **Configurable compact number units & unified formatting**: Added a persistent 3-option **Number Units** setting (`Follow Language` / `万 · 亿` / `K · M · B`) with live preview in Account settings, unified compact large-number formatting across Overview, Market balances/prices, structure hits, and chart axes (supporting `万/亿/万亿` and `K/M/B/T` without mixing unit systems on Chinese axes), while keeping exact transaction ledger figures, file sizes (`KB/MB`), and Tick numbers unchanged.
- **Lower power usage for live room rendering**: Capped room renderer DPR at 2×, disabled default antialiasing and shadows during regular room viewing, and suspended idle WebGL draw loops between frames/gestures to noticeably reduce device heat and battery drain.
- **Fix rapid `powerBank` animation flicker on first frame**: Guarded zero-duration first-frame animations when patching room renderer metadata so `powerBank` objects no longer enter a rapid looping flicker.
- **Remove client-side API quota throttling & align 429 alerts**: Removed local per-hour quota guessing and persisted freeze state in `ApiBudget` (retaining only 4-slot concurrency queuing for short map/room requests) so requests rely strictly on real server HTTP 429 responses; official-server 429s route directly to the unblock pill and auto-clear stale map errors once unlocked or expired, while private-server 429 retries display explicit `Rate limited (429) · Retry` wording.
- **Fix unexpected scroll jump when toggling shard or list filters**: Disabled FlashList v2 default `maintainVisibleContentPosition` anchoring on filtered list screens (Overview, Market catalog, and Leaderboard) so switching shard or category filters keeps the current scroll position steady.
- **Sanitize Demo Mode accounts & sample identities**: Replaced all real community player handles in Demo Mode (Leaderboard, World Map factions, Messages, and compose placeholders) with original fictional identifiers, unified the demo primary account name (`DemoCommander`) across all screens, and normalized demo creep names.
- **Refine update copy & silent iOS background updates**: Removed developer jargon from in-app update prompts across Chinese and English locales, and made iOS apply background updates silently on next launch without surfacing manual update-check rows or restart banners while keeping Android's in-app updater intact.
- **Overview three-tier data visualization & multi-shard chart alignment**: Redesigned the 2×2 account summary cards (dual GCL/GPL progress bars, CPU load badge with full memory readout, tappable Credits card, and empire storage/defense health summary), replaced the truncated horizontal shard strip with a full-width stacked CPU allocation bar and interactive shard filter list, and upgraded the interval stats chart to stacked shard bars with smooth-line toggle, Y-axis scale, average line, touch breakdown bar, and aligned multi-shard time buckets.
- **Larger proportional creep body dots & deduplicated map rate-limit pill**: Scaled creep body part dots proportionally with uniform spacing across live and spawning panels, deduplicated the rate-limit indicator pill on the World Map, and unified rate-limit terminology across Chinese and English locales.
- **Remove legacy room detail modal & focus room route on history replay**: Removed the redundant room detail modal across Overview, World Map, Console, and Power Creeps flows, and streamlined the standalone room route into a dedicated room history replay view.
- **Seamless world-to-room transition handoff & empty-room baseline fixes**: Rebuilt room transition state management around object versions, connection generations, and main-screen draw confirmation across both WebView paths, added shared prewarm/lease/rate-limit coordination and decoration decode budgets, and fixed empty-room baseline handling and first-frame fallback timeout false positives.

### 简体中文
#### 重点更新
- **市场全面翻新与交互式生产链配方树**：重构市场顶栏、全量虚拟化订单簿、全宽三行资金流水账单卡与大数单位直选输入；新增独立**资源详情页**，支持交互式 `×1 / ×10 / ×100` Lab / Factory 纵向配方树与 Boost 消耗速查。
- **全链路房间收藏与总览 `roomMap2` 实时点阵预览**：支持按账号独立收藏房间与填写短备注，打通总览分段切换、世界地图、实时房间与历史回放快切；总览房间缩略图统一为 `roomMap2` 实时点阵渲染，并修复切换分段跳顶问题。
- **冷启动加速、总览趋势与网页快捷入口**：消除冷启动开屏后转圈；新增通用网页快捷入口（内嵌持久化 Cookie 浏览器）、分时段多 Shard 趋势线及可自定义大数单位（`万/亿` 或 `K/M/B`）。
- **实时房间交互工具、Creep 部件升级与控制器进度**：新增插旗、16 种建筑工地放置、拆除与单位自毁工具；升级 Creep 身体部件面板（`T1 / T2 / T3` 强化分级与实战数值折算）；拆分独立分辨率（DPR `1×–3×`）与帧率（FPS `20 / 30 / 60 / Native`）设置；修复 Controller 详情页顶部显示 `Hits 0` 并恢复 RCL 1–7 升级进度条。
- **世界大地图拓扑、皮肤与徽章优化**：新增**终端节点网络（Terminal Network）**拓扑层、512×512 房间皮肤渲染、21 项统计热力层、玩家与随机房搜索、持久化瓦片缓存、视口中心优先分批预取徽章与按服务器隔离的 WebView 徽章缓存池。
- **私服协议兼容与性能打磨**：支持私服 60 秒滚动会话 Token 自动续期与防 WS 断连死循环、修复私服实时同步与边界探测、消除账号页切换卡顿、精简登录页体验，并在账号页只读补丁号中精确展示本地时分（`HH:mm`）。

#### 启动与总览
- 修复总览页切换**「我的房间 / 收藏」**分段时列表整棵重建并跳回顶部的问题：移除 `FlashList` `key` 中的分段状态，并通过 `getItemType` 将两类卡片分池复用以保持当前滚动位置。
- 新增按账号隔离的**房间收藏**功能：用户数据独立持久化于 `screeps-user-data-v1`（不受「清理缓存」与 SecureStore 容量限制影响），演示模式首次进入预置示例收藏；总览页房间区新增**「我的房间 / 收藏」**分段切换并复用 Shard 筛选与网格/列表布局，仅对当前激活分段按需订阅 `roomMap2` 实时点阵预览，支持可选单行短备注（最长 40 字）与一键前往大地图的空态引导。
- 统一总览页房间缩略图预览为 `roomMap2` 实时点阵渲染（与个人主页及大地图缩略图风格一致）：新增独立且受可见态控制的 WebSocket 订阅（支持 500 ms 启动延迟、120 ms 批量节流、24 房滑窗并发、当前 Shard 筛选优先订阅、私服无前缀频道自动回退、按账号内存隔离且不落盘膨胀，以及演示模式 `roomMap2` 生成），并保留大地图缓存 `worldMap2` 与 `miniMap` 作为冷启动无缝兜底。
- 重构**自定义面板（SPP v1）**跨 Shard「全部」视图通用排版：含多 Shard 明细的 `stat` 网格封顶 2 列并加固 Shard 徽章防挤压、将 `delta` 副文分层排布以免挤断主值；全活跃 Shard 同值项隐藏冗余徽章串以释放标题整行；为 `list` 块补齐严格同值（`identical`）折叠回单行及差异行右对齐等宽数字列；并将多 Shard 遥测明细改为全宽左中右对齐行。
- 升级**自定义面板（SPP v1）**，新增通用的跨 Shard **全部（All）**聚合视图（多 Shard 账号默认进入）并收束为单层顶栏：自动跳过未返回合法 SPP 数据的 Shard，按通用语义聚合 `stat` 数值（合计/均值）与 `bar` 进度条，为 `alerts`、`list` 与 `table` 条目补齐分色 Shard 标识（`S0`、`S1` 等）并保留跨 Shard 同名房间的精准来源跳转，按 Shard 折叠展示 `text` 说明；同时修复部分 Shard 加载失败时的计数插值与首轮 429 限流误判为空态的问题。
- 对齐演示模式的 CPU 与内存遥测为账号级实时口径以贴合标准多 Shard 服务器响应（客户端解析层仍保留私服分 Shard 扩展兼容），并修正总览 Shard 分布卡片在英文下的单复数名词显示（`1 room` / `1 creep` / `1 player`）。
- 精简演示模式顶部提示条文案并改为自然折行以消除末尾省略号，同时优化英文账号总览第 4 张 KPI 卡片标题为 `Rooms` 并补齐自动微缩适配，避免右侧 `creeps` 胶囊在窄屏与大屏下挤压标题产生截断。
- 修复 `SegmentedControl` 在 `fitContent` 模式下未显式设置 `flexBasis: 'auto'` 导致窄屏按钮被强行均分截断的问题，确保总览「分时段统计」（`1小时 / 24小时 / 7天`）等控件按文案完整展示。
- 修复总览「分时段统计」在窄屏下 `1小时 / 24小时 / 7天` 三档切换按钮被截断成省略号的问题，改为按文案宽度自然撑开。
- 补齐总览统计图时段切换（`1小时 / 24小时 / 7天`）、Shard 耗时单位（`秒/t`）、Power 统计单位及 SPP 自定义面板设置与演示数据的简体中文表达（统一「仓库 / 存储段 / 信用点 / 终端队列」）。
- 优化总览页顶栏排布：将服务器标签与连接状态合并为单行紧凑状态胶囊（如 `正式服 · 已连接`，支持自动微缩防折行），并将官方 API 限流提醒与「解除限制」胶囊移至顶栏正下方独立左对齐展示，避免右侧动作按钮增多时将顶栏撑成三层或拉歪头像。
- 新增可选的**自定义面板（SPP v1）**支持（默认关闭，普通用户总览零像素变化、零额外请求）：可在「账户 → 工具」配置私有 RawMemory `Segment` 段号（`0–99`，默认 `98`）并按需测试诊断；开启后在总览页顶栏右侧呈现紧凑双态图标胶囊一键切换「帝国总览 / Bot 面板」，原生渲染单卡等分遥测（`CPU`/`Bucket`/`GCL`/`GPL`）、分组告警提醒（房间号可点击直达）及全部 5 种 SPP v1 原语（`stat`、`bar`、`list`、`table`、`text`），按 Shard 缓存 30 秒且零后台轮询，并提供中英双语离线演示数据。
- 消除冷启动开屏后的加载转圈：改由原生开屏画面承接本地配置与会话恢复（含 220 ms 平滑淡出与 2 秒兜底超时），并优先预热总览快照与持久化的分时段统计图缓存（SWR），首屏一步到位直接呈现完整数据。

#### 市场
- 在市场「全部 / 账号」目录行副标题、订单簿弹窗顶部及账号级资源详情页直接展示当前持有的账号级资源余额（`CPU Unlock`、`Pixel`、`Access Key`、`token`），无需再切到特定分类或进入交易弹窗查看，且不增加额外网络请求。
- 修复市场订单簿弹窗点击「图鉴」按钮在 iOS 下无响应的问题：关闭动画期间保留最后展示的资源数据以免 `<Modal>` 提前卸载吞掉原生 `onDismiss` 回调，并补充幂等去重与 450 ms 兜底清理/跳转定时器，确保正常关闭与跳图鉴互不干扰。
- 将市场分类标签栏改为自适应内容宽度的横向滚动排版，确保中英文下 5 项分类完整展示无截断；为盘口抽屉副标题行补充自然折行排版以防被右侧 `Guide >` 胶囊挤占；并修正英文「我的挂单」分组数量的单复数显示（`1 order` 与 `N orders`）。
- 将市场房距与能量运费估算改为平面直线距离（移除世界边界绕边折算），并在交易因终端节点链路中断失败（`ERR_NO_PATH`）时展示清晰的中英双语断链提示。
- 升级资源详情页（`/resource/[type]`）为交互式纵向连线配方树：在节点卡片内嵌 Lab 与分色 Factory 等级/单次冷却角标（`Lab · 冷却` / `Lv.0–5 · 冷却`），支持子树展开收起、点图标跳转对应资源详情、`×1 / ×10 / ×100` 批次倍率缩放，并在下方汇总底层基础原料总需求。
- 优化市场行情目录行排版（精简分类短标并在已筛选分类下省去重复前缀）并在资金流水账单卡中补充展示所属 `Shard` 标签。
- 新增独立**资源详情页**（`/resource/[type]`）：展示 Lab 反应与 Factory 生产/解压配方、上下游原料与产物链式跳转、30 种 Boost 强化化合物的部位倍率与单部件消耗，以及当前 Shard 卖一/买一/历史均价与「在市场查看盘口」直达入口；同时打通房间库存格与市场列表/盘口抽屉点击入口。
- 统一 `power`（`Power`）、`ops`（`Ops`）、`token`（`Token`）、`pixel`（`Pixel`）与 `accessKey`（`Access Key`）的库存与列表短名，规范市场页面与弹窗中的「终端 / 信用点」用词，并支持按资源代码、当前语言名与英文名双向搜索匹配。
- 重构市场资金流水为全宽三行账单卡：左侧展示资源图标（或语义动作图标），第 1 行排布类型短标、本地化资源短名与数量及红绿变化额，第 2 行全宽展示资源代码、挂单方向、单价/调价对比、路线与对手详情，第 3 行展示时间/Tick 与完整精确余额（不缩写防截断）；同步兼容解析 `market.order` / `extendOrder` / `changeOrderPrice` 嵌套挂单手续费明细，并在全账号范围的「我的挂单」与「资金流水」页将多 Shard 顶栏下拉切换改为静态「全部 Shard」胶囊以消除筛选歧义。
- 统一 6 项商品（`metal` 金属、`biomass` 生物质、`silicon` 硅、`mist` 薄雾、`wire` 导线、`switch` 开关）的简体中文短名，使市场列表、仓库格子与资金流水与详情抽屉保持一致的中文主名展示。
- 修复市场详情抽屉在百万/亿级高单价商品（如 `cpuUnlock`、`token`）下的排版溢出与截断问题：将顶部「最新均价」拆分为上下两层（完整精确均价独占一行并按长度阶梯自动缩字，下方一行排布 14 日涨跌胶囊与成交量），三列 KPI 卡（卖一价 / 买一价 / 价差）与 14 天走势高低值在 `≥ 100 万 Cr` 时切换为跟随「大数单位」的高精度紧凑格式，走势头支持折行并为盘口列表列补齐防挤压收缩约束。
- 升级新建挂单、吃单与订单管理弹窗的大数输入体验：支持实时千分位分隔、基于 BigInt 无损换算的输入单位直选（跟随「大数单位」切换 `个 / 万 / 亿` 或 `1 / K / M / B`）、右侧实时换算读数、带单位粘贴清洗（`k`/`m`/`b`/`千`/`万`/`亿`）、一键清空按钮、挂单/吃单/扩量快捷累加条（吃单按最大可成交量夹紧）以及卖单「全库」与改价「现价 / 卖一 / 买一」快捷填入；同时将盘口顶栏文案统一为「卖一价 / 买一价」（`Best Ask / Best Bid`）以消除买卖视角歧义。
- 修复总览页、账号页、市场顶栏及交易弹窗的可用余额单位未完全跟随「大数单位」设置的问题，并提升余额缩写精度（`亿/万亿/B/T` 档最多保留 4 位小数、`万/K/M` 档最多保留 3 位小数，自动去除末尾无效 0）。
- 翻新市场页顶栏、我的挂单交互式筛选与紧凑 2 行卡片，以及新建/吃单/管理弹窗：去除资源图标外框套娃与过圆胶囊，改为二级选资源视图、一屏 3 段式下单流与吸底语义提交栏。
- 清洗跨 Shard 账号物品（`pixel`、`cpuUnlock`、`accessKey`、`token`）、普通挂单与资金流水中的无效房间名（如字面 `undefined`、`null`、`No_ROOM` 与无效房名），并在界面区分全局账号物品与未知房间文案。
- 全量虚拟化盘口移除 60 条上限，显示精确千分位单价与累计深度条。支持单价升降序、含路费单价、数量和距离排序，可按房间名或订单 ID 筛选。
- 复用总览快照展示跨服资产与单房 Terminal 库存，预估能量路费。14 天均价统计缓存 30 分钟，无后台轮询。
- 支持手动吃单、新建买卖挂单，实时计算并校验 5% 挂单手续费。我的订单支持一键复制 ID、改价、扩量与撤单。演示模式可离线体验全部操作。
- **市场手动刷新同步更新余额**：在市场主页下拉刷新，或手动刷新订单簿与资源详情页时，现在会顺带轻量拉取 `/api/auth/me`（带并发复用与 1.5 秒节流），原地更新信用点与账号级资源余额（`Pixel`、`CPU Unlock`、`Access Key`、`Subscription Token`），无需再等待总览 3 分钟缓存过期。
- **修复 Android 正式版连接 HTTP 明文私服受阻**：通过 Expo Config Plugin 为 Android 安装包开启 `android:usesCleartextTraffic="true"`，解决正式版连局域网或自建 HTTP 私服时触发 `CLEARTEXT communication not permitted` 报错的问题。

#### 房间视图
- 修复实时房间检查器在服务端对控制器返回 `hits: 0`、`hitsMax: 0`、`progressTotal: 0` 时错误展示无意义 `Hits 0` 卡片并吞掉 RCL 1–7 升级进度条的问题（同时过滤通用 `0/0` 无效血量卡片，保留 `terminalNode` 再生期等合法 `0 / max` 状态）；移除 RCL 1–7 控制器详情区重复的「升级进度」文本行（RCL 8 保留「已满级 (RCL 8)」）；补齐进度条大数格式化的语言参数透传，并加固窄屏单行防溢出与自动缩字。
- 在独立房间历史回放页顶栏新增一键收藏星标按钮，并在房间快切弹窗中新增**「收藏房间」**分区，支持跨 Shard 快速切换。
- 修复私服实时房间同步停留在「Syncing room…」且仅偶发刷新的问题：改为默认优先订阅无 Shard 前缀的房间频道（仅在收到明确 `channel_error` 时回退带 Shard 前缀频道），并放开兼容服务器首次订阅完整 `objects` 帧的快照接收策略。
- 拉齐演示模式下世界大地图、缩放入实时房间与房间历史回放的地形真源以消除进房地形跳变，并补齐纯离线 SVG 演示房间装饰数据流（支持地面纹理、墙面纹理与涂鸦），随 **装饰层** 开关即时注入或清空且不发起外网请求。
- 在实时房间检查器中为终端节点（`StructureTerminalNode`）补齐受损比例与按 `400/tick` 估算的预计回满/激活倒计时。
- 将实时房间检查器及弹窗接入双语资源与对象字典（覆盖 Lab 化合物、矿物、沉积物、掉落能量/资源、Nuker Ghodium、PowerBank Power 储量、PowerCreep 职业、孵化兜底名称、`剩余寿命` 副标及安全模式倒计时 `时/分/秒`）。
- 统一房间历史回放「跳转至 Tick」输入框，接入实时千分位分隔、粘贴单位清洗与一键清空按钮。
- 将实时房间显示设置拆分为独立的**分辨率（DPR）**（`1× / 2× / 3×`，默认 `3×`）与**帧率上限（FPS）**（`20 / 30 / 60 / 原生`，默认 `60`）两项分段开关，自动迁移旧版画质档位配置；拖拽缩放时自动将 `20/30 FPS` 临时升至 `60 FPS` 保持跟手，修复 PixiJS 渲染时钟整数截断导致的锁帧掉帧问题（60–120 Hz 屏幕全档稳帧），并精简性能监控条展示。
- 升级 Creep 身体部件面板：识别全部 30 种标准强化化合物的 `T1 / T2 / T3` 档位与三色分层，新增顶栏档位摘要、精炼分类统计行及全部 8 类部件的有效实战数值折算（攻伤/破甲/治疗/承伤/容量/疲劳与采建修效率），统一受损与损毁圆点为按真实掉血比例自顶向下覆盖的纯黑遮罩，并采用整数画布留边修复圆点右下边缘轻微裁剪。
- 修复房间控制器安全模式特效在 `gameTime` 尚未就绪时误触发闪现的问题。
- 实时房间默认画质调整为高清（最高原生 3× DPR），并在显示设置弹窗中动态标注当前设备各档位的实际生效 DPR 与帧率上限。
- 重构 Creep 身体部件面板：用三态原色圆点区分完好、受损与损毁部件，支持点选单格查看精确血量与化合物强化提示，并改为按实际承伤顺序排列的带单位分类表。
- 将大地图、实时房间与历史回放页的右侧缩放条统一落至右下角顺手区域，实现大小地图切换零跳变并在底部卡片或工具条弹出时自动让路。
- creep 资源圆随库存即时更新，移除缩放补间，避免连续交接时回弹或滞后；仅在携带能量和 power 以外的资源时显示白色底圈。
- 可分别开关己方和敌方的 Spawn、Creep 名称；已有设置自动迁移，新配置默认显示 Spawn 名称、隐藏 Creep 名称。
- RoomVisual 支持重复绘制叠加，填色多边形保留默认白色描边，文字兼容旧版 `size` 字段和极小字号。
- 修复实时更新清空资源后旧字段导致余量重新出现的问题，继续兼容只发送旧版字段的私服。
- 行动光束的辉光滤镜改为跟随当前屏幕像素密度渲染，消除高分屏上升级、建造、治疗与防御塔光束的边缘抖动。

#### 大地图与排行榜
- 在大地图房间详情卡片与无缝实时房间「更多（···）」菜单新增一键收藏/取消收藏入口（已收藏时在左上角房名旁显示紧凑星标），并将右下角定位抽屉升级为**「收藏房间 + 我的房间」**房间快切，支持置顶、内联编辑备注与跨 Shard 跳转。
- 修复私服大地图实时图层、世界边界与地形加载不全的问题：为 `roomMap2` 与 `mapVisual` 启用无 Shard 前缀优先订阅并在遇到 `channel_error` 时单次双向回退；新增私服非对称世界边界自动探测（优先通过 `POST /api/game/rooms` 粗探与边缘细探，并在旧版私服上回退 `map-stats`，同时对初始房间与己方房间动态扩界）；私服地形兜底优先走 `POST /api/game/rooms` 25 房批量拉取（404/405/501 自动无缝降级单房请求）；将地形失败队列从全会话永久拉黑改为 15 秒冷却重试并自动续传；在私服 `map-stats` 正常回包后将 `stats` 中缺席的未生成房间标记为界外（`out of borders`），避免空白区块误绘为可行走底色并跳过无效地形请求。
- 全面校准大地图 14 层视觉比例与配色规范：将安全模式恢复为贴内边 1/50 格宽的半透明黄色细框并保持房间内部全透明；按标准 RCL 比例放大玩家与预订徽章并改为占直径 5% 的纯黑内缩描边（去除多余外扩黑盘与投影，预订房同步保留 50% 透明黑边）；校准 Terminal 节点图标、进度环与青蓝连线比例及双态受损环色；移除新手区/重生区多余的整格铺底与 1px 实线外框，仅保留干净的向内渐变边界；同步微调 Power 高亮透明度、统计气泡底色与边框、7 种大地图矿物配色、MapVisual 虚点线间隔及未开放房间 `openTime` 优先级；同时移除大地图顶栏常驻「图例」按钮与图层弹窗中的旧色点芯片，改为简明准确的图层文字说明。
- 将演示模式大地图 `roomMap2`（含 `W14N23` 等核心控制房）与实时房间可通行地形及核心坐标锚点对齐，增强高控制等级房间的路网、核心建筑群与 Rampart 分布密度，统一大地图皮肤与实时房间装饰数据源，并将安全模式黄框高亮错开至 `W15N23` 以免遮挡主房 `W14N23` 的紫色皮肤。
- 重整大地图显示模式面板，收口为基础视图（「无 / 势力归属 / 矿物分布 / Terminal 节点网络」）与 3 时段统计视图，并将**高亮**（「无 / 可占领 / Power」）、**单位着色**（「玩家徽章 / 敌我区分」）、**新手与重生区**、**地图可视化**及**装饰层与房间皮肤**拆分为独立偏好开关。
- 全面升级大地图各图层渲染质感：支持 512×512 房间皮肤前景纹理、墙面涂鸦平铺与旋转合成、`#232513` 沼泽着色，以及地形与皮肤的双线性平滑插值（同时保持 `roomMap2` 建筑与单位点阵锐利）；移除跨房网格线与常驻文字遮挡，将**矿物分布**重绘为按储量缩放的双层半透明多面体晶石、**Terminal 节点网络**升级为内置节点图标（满血去外环、受损画进度弧、细青连线止于节点边缘）、**新手/重生区**改为无内缝的三段式羽化边界渐变、**统计徽章**调整为纯线性面积开方缩放，并收敛势力归属与预订徽章比例。
- 新增大地图**终端节点（Terminal Nodes）**拓扑图层（`terminal0`），支持活跃/再生六边形节点图标、20 格耐久进度环、四邻格双活跃正交链路连线、房间详情状态与预计倒计时行、旧版私服自动降级提示及演示模式断链示例；同步新增 3 档 **PvP 伤害**热图（`1小时 / 24小时 / 7天`）并兼容解析对象与数字双格式的 `statsMax`。
- 将地图瓦片纳入统一持久缓存体系（归口 `screeps-cache-v1` 并接入「存储与缓存管理」的瓦片容量统计与清理），总览房间缩略图与世界大地图共享命中；新增按服务器维度的赛季切换自动检测与双清重置（当 `/api/version` 的 `mapTileBaseUrl` 或 `seasonN` 特性变更时自动隔离并清理旧赛季瓦片与地形，杜绝换季串图），并补齐基于本地 `terrainCache` 的零网络秒兜底绘制及可恢复重试/超时降级机制。
- 在非赛季线上服务器（官方服、PTR 及非赛季自定义服务器）的排行榜隐藏「赛季榜」分页，并在界面交互与本地缓存状态层自动兜底回退至 GCL 榜；赛季服与演示模式继续保留赛季榜。
- 大地图 Canvas 同步跟随独立的分辨率（`maxDpr`）设置渲染。
- 优化大地图安全模式提示为贴内边的半透明黄色细框（绘于玩家头像与房间名下方），并将新手区与重生区改为简洁的半透明整格铺底，去除发光外框并避免与可占领高亮遮罩双重叠加。
- 大地图 Canvas 接入画质策略支持最高 3× 原生 DPR，并按实际物理像素阈值关闭房间缩略图模糊插值，提升缩放锐度。
- 在地图显示模式弹窗中恢复纯地形、势力归属与矿物分布 3 项常用图层图例，并在大地图主屏新增轻量可展开的当前图层图例条。
- 修复赛季服积分榜数据解析、1 基排名偏移、内嵌头像与缺省 0 分展示；连接赛季服时默认进入赛季榜，补齐「我的赛季排名」与服务端搜索分页。
- 大地图预订房间玩家头像调整为通透的 50% 半透明效果，移除半透明模式下的多层实黑底叠画。
- 整理大地图图层菜单：将「无 / 控制等级 / 矿物」3 项常用视图置顶，其余高级统计图层默认折叠并在选中高级图层时自动展开。

#### 玩家头像
- 优化大地图徽章预取策略：按选中房房主与视口中心由近到远排序，跳过已命中缓存与冷却中的账号，并按每批 64 人循环补齐拉取，避免视野拉远时漏拉第 64 位之后的玩家与 `Invader` 头像。
- 移除客户端内置的 `Invader` 矢量假图，使 `Invader` 与普通玩家统一走标准 `/api/user/badge-svg` 接口拉取与缓存，并在加载中或服务端未提供 SVG 时保留大地图原有首字母圆兜底。
- 修复 WebView 渲染器内部跨服头像串台问题：实时房间 Creep 与世界大地图玩家头像统一接入按服务器（含演示模式）隔离的徽章缓存池，切服/切模式时立即清理旧服残留贴图并强制全量同步新服用户与徽章数据，切回已访问服务器时可复用对应作用域缓存。
- 按各自服务器地址独立请求并缓存玩家头像（主服、赛季服、PTR 与私服互不串缓存），并在请求 `/user/badge-svg` 时不再附带私人鉴权头。
- 滚动列表或切换排行榜时优先加载可见头像。自定义路径头像可立即显示，临时加载失败后会自动重试。主服、赛季服和 PTR 现在可共享最多 1,000 条头像缓存。

#### 账号、Power 与通用界面
- 将账号页只读补丁时间戳精确到分钟（`<短 ID> · MM-DD HH:mm`），方便同日多次热更新后一眼核对当前运行版本且保持 iOS 静默合规。
- 补齐私服（`@screeps/backend` 与 `screepsmod-auth`）60 秒滚动会话 Token 兼容与断连自愈能力：通过核心层独立会话协调器持续从 HTTP 响应头 `X-Token` 与 WebSocket 握手帧 `auth ok <token>` 滚动刷新活跃 Token 并防抖落盘（保持 React 与 WebSocket 会话句柄稳定，不触发页面与连接反复重建）；密码登录账号在设备原生安全存储（Keychain / Keystore）加密保存凭据，遇 HTTP `401` 或 WebSocket `auth failed` 时以单飞锁静默重签并透明重试一次；凭据缺失或服务端拒绝时彻底停止 WebSocket 无限「重连中」死循环，并在总览与账号页展示可一键重新登录的双语「会话已过期」提示条。
- 消除切入账户页时的短暂卡死与无响应：修复 `PersistentJsonCache` 与 `OfficialBadgeCacheStore` 冷启动 `hydrate()` 误清字节数缓存的问题；将存储统计改为惰性回退，磁盘已有文件体积时直接跳过全量 `JSON.stringify`；将图片磁盘缓存目录扫描改为按事件循环分片的异步非阻塞遍历并增加 20 秒 TTL 缓存（清理与换季重置时立即失效）；为账户页新增不强等全量 hydrate/flush 的轻量总体积直读路径，并将账户页与存储空间页的测量触发时机延后至页面切换动画/首帧空闲之后。
- 为根导航器中的 `Appearance.setColorScheme` 补充函数可用性守卫，防止在未暴露该方法的运行环境下启动报错。
- 修复 iOS 顶部状态栏在深色模式下出现黑底黑字的问题，为根导航 `<Stack>` 补齐随主题同步的 `statusBarStyle`（`light` / `dark`）。
- 接入统一的 `screeps-glossary` 术语词典（覆盖资源、建筑、Power Creep 职业与 19 项技能），并将简体中文文案中的 `Power`、`Ops`、`Subscription Token`、`Pixel`、`Access Key`、`Power Spawn`、`Power Bank` 与 `Power Creep` 统一保留英文原词口径。
- 收口账号页（信用点 / `GCL · Power` / 接口地址）、排行榜分类、Power Creep 页（`GPL`、`Power` 单位、`操作员` 职业胶囊与剩余寿命）、世界页 `实时 / 演示` 状态胶囊、引擎异常标签及默认「指挥官」昵称兜底文案。

#### 通用网页快捷方式、总览分时段统计与房间告警精简、登录页极简改版、实时房间工具及大地图图层升级（0.2.0 热更新批次）
- **移除总览页敌情/塔缺能主观告警与房间列表重排**：移除总览页对非己方过境单位（侦察兵/友军）的「遇袭 / 敌情」与「塔缺能」告警标签、缩略图红黄角标及告警置顶重排，保持房间列表顺序固定、卡片稳定展示储能与 creep 数据，仅在房间确有核弹落点时展示「核弹来袭 / 核弹 ×N」标签（缩略图保留客观单位像素点）。
- **通用网页快捷方式（Web Shortcuts）与内嵌查看**：在「我的 → 工具」中新增全局跨账号共享的「网页快捷方式」管理页，支持添加、编辑、删除与上下排序任意 `http://` 或 `https://` 监控面板与常用网页（长列表自动分块安全持久化）；未配置时在总览页零占位隐藏，配置 1 条时顶栏按钮一步直开、多条时弹出快捷选择面板，内置保留登录态（Cookie / LocalStorage）的全屏内嵌网页查看器，支持细进度条、网页后退、多快捷方式胶囊秒切、刷新、系统浏览器打开及加载失败重试。
- **修复总览分时段统计大数单位跟随、多 Shard 独立趋势线、末尾未完结桶标识与部件量纲**：统一大数缩写起始阈值（`K·M·B` 自 `1,000` 起、`万·亿` 自 `10,000` 起）并在统计图及各详情面板显式透传「大数单位」偏好；在「全部」Shard 折线模式下按活跃 `Shard` 独立绘制同色平滑趋势线并以单 Shard 峰值定轴、支持点选同步高亮；自动识别尚未结束的末尾时间桶并标记为「统计中」（折线末段虚线+空心圆点、柱状图半透明虚线框，均值与最新涨跌幅自动剔除未完结桶防断崖误导）；将身体部件统计口径修正为「部件生产 / 部件损失」，并补齐 7 项统计指标的明确单位标注（`能量` / `部件` / `Power`）。
- **登录页极简纯净版改版与开源透明信任条**：移除登录页冗余的已保存档案区块，将多账号管理统一归口至「我的」页；接入真实应用图标品牌头与未登录态顶栏中/英语言切换，为从「我的」页进入添加账号或重新鉴权提供专注头部与返回/侧滑状态清理（含在途请求取消）；统一表单为上下结构左对齐输入并补齐一键清空、密码管理器自动填充与 Android 键盘避让；官方服隐藏冗余 REST 行并新增官网获取 Token 快捷入口与一键直切账密，私服去除默认假 IP 占位并在测通 `useNativeAuth` 后自动选中账密登录；在凭据区下方新增「开源项目 · 本地钥匙串直连 / 不存明文密码 · 可查阅源码或自行编译」提示卡，附带 GitHub 源码与隐私政策直达链接。
- **统一元素矿与压缩矿中文文案**：修正市场页与世界地图中 5 种游戏虚构矿的中文显示（仅 `H` 氢、`O` 氧、`X` 催化剂使用中文，`U/L/K/Z/G` 统一保留 `Utrium` / `Lemergium` / `Keanium` / `Zynthium` / `Ghodium` 原词与代码，并同步修正 `ZK`/`UL` 合剂与压缩 `U/L/Z/K` 棒、熔融 `G` 文案）。
- **实时房间插旗、建工地、建筑销毁与单位自毁**：将实时房间顶栏升级为单层 4 键工具区（查看 / 插旗 / 建造三态切换，暂停与历史回放收入 `⋯` 菜单），完整支持旗帜新建/改色/移位/删除、16 种建筑工地放置与取消、建筑销毁、Creep 自毁及已部署 PowerCreep 房内自毁（退出房间进入重生冷却，保留账号角色）；支持同 tick 本地即时回显、附带风险明细（存货转废墟、在孵 Spawn、最后一个 Spawn、连带计时墙等）的二次确认弹窗、移动与建造进度防误拦校验、完整双语报错提示及演示模式全流程体验。
- **房间安全模式提示与渲染性能/画质设置**：在实时房间顶栏新增安全模式状态与剩余倒计时提示，并在房间显示设置中新增持久化渲染性能与画质档位开关。
- **大地图视觉升级、21 档统计图层与玩家/随机房间搜索**：在大地图新增安全模式高亮边框、重生/新手区蓝色遮罩与倒计时，移除冗余的绿色控制环，并补齐 21 档统计图层切换、玩家搜索与随机房间定位功能。
- **多账号状态隔离、活跃 Shard 全局持久化与文案规范**：按账号隔离私有 Store 状态防止快速切号时旧请求覆盖，实现世界地图与市场按账号全局共享并持久化记住活跃 Shard，统一中文界面保留 `Shard` 原词并仅在异常时展示总览房间告警。
- **大数单位三档配置与全站格式化统一**：在账号设置页新增持久化「大数单位」三档选项（`跟随语言` / `万·亿` / `K·M·B`）并附带实时示例，统一收口总览、市场余额与单价、建筑血量及图表坐标轴的大数缩写（补齐「万亿」与 `T`，消除中文坐标轴混用「万」与 `M` 的现象），同时保持资金流水明细、结余、文件大小（`KB/MB`）与 Tick 编号原样展示。
- **降低实时房间渲染功耗与发热**：将房间渲染分辨率上限封顶为 2× DPR，常规查看默认关闭抗锯齿与阴影开销，并在无帧更新或手势空闲时暂停 WebGL 空转渲染循环，显著降低长时间看房的电量消耗。
- **修复 `powerBank` 首帧零时长导致的快速闪烁**：修正房间渲染元数据补丁对首帧零时长动画的处理，避免 `powerBank` 动画进入高频重复闪烁。
- **移除客户端本地限流预算并统一真实 429 提示**：砍掉 `ApiBudget` 中的本地配额计数与落盘冻结逻辑（仅保留短请求 4 并发排队），彻底消除客户端误报假 429；官方服触发真实 429 时直通「已限流 · 解除限制」并在解禁或窗口到期后自动清理陈旧错误，私服限流重试文案明确标注为「API 限流 (429) · 重试」。
- **修复点选 Shard 或切换筛选时列表意外跳动**：在总览页、市场目录与排行榜等筛选型列表中关闭 FlashList v2 默认的 `maintainVisibleContentPosition` 锚点补偿，切换 Shard 或分类筛选时保持当前浏览位置不动。
- **清理演示模式账号与示例用户名**：将演示模式排行榜、大地图派系、私信列表及私信输入提示中的真实玩家 ID 全部替换为原创虚构代号，统一各页面演示主账号为 `DemoCommander`，并规范演示 creep 命名。
- **优化更新提示文案与 iOS 端静默更新体验**：清理中英双语界面中的开发者术语，在 iOS 端隐藏手动检查更新入口与重启提示横幅（改为后台静默拉取并在下次打开时自动生效），Android 端保留完整的应用内更新体验。
- **总览页三层数据可视化升级与多 Shard 统计对齐**：重构顶部 2×2 账号概况卡片（GCL/GPL 双进度条、CPU 负载百分比与完整内存展示、Credits 点击直达市场、控制房间汇总总储能与异常状态），将横滑截断的 Shard 区升级为全宽多色堆叠配额条与联动筛选列表，并将分时段统计图升级为支持平滑趋势线切换的 Shard 堆叠柱状图，修复多 Shard 时间桶错位锯齿并补齐 Y 轴刻度、均值虚线与触控明细栏。
- **身体部件圆点比例优化与大地图限流提示去重**：按标准比例放大并等距排版 creep 与母巢面板中的身体部件圆点，去除大地图顶部重复出现的限流胶囊，并统一中英双语的速率限制文案。
- **移除房间详情弹窗并收口独立房间页为纯历史回放**：清理总览、大地图、控制台与 Power Creep 流程中的冗余房间详情弹窗，将独立房间路由收口为纯粹的历史回放页面。
- **重构大地图与实时房切换状态机并修复空房基线误判**：按对象版本、连接代号与主屏首帧绘制结果统一两条 WebView 路径的切房交接，引入共享预热请求、短期租约、限流窗口与装饰解码预算，并修复官方服空房间有效基线及首帧降级误判问题。

## [0.2.0] - 2026-12-11

### English
#### Original vector resource icons, Season server starting-room sync, standard `appVersion` runtime baseline (`0.2.0`), and unified Expo fingerprint release pipeline
- **Full-catalog original vector resource icons**: Added a complete set of original local SVG resource icons covering account items, base resources, raw minerals, debossed compressed bars, neutral commodities, all four factory chains, and tiered boost compounds with dark/light theme adaptation across Market listings, My Orders, Order Book, Resource Inventory grids, and World Map room sheets.
- **Season server default shard & world-map start room sync**: Automatically synchronizes the default shard and world-map starting room position when switching to the Season server, keeping map navigation aligned with the active server context.
- **Standard `appVersion` runtime baseline (`0.2.0`)**: Upgraded `expo-updates` runtime versioning to the standard `{ policy: "appVersion" }` baseline (`0.2.0`) with matching client-side runtime version resolution across iOS and Android.
- **Accurate iOS native build number, clean Account version/patch rows, and simplified endpoint display**: Integrated `expo-application` to read the real installed `CFBundleShortVersionString` and `CFBundleVersion` on iOS (with unified native-module > `expo-application` > `expo-constants` fallback across platforms), formatted app versions cleanly as `0.2.0 (14)` with a conditional sibling **Patch** row (`<shortId> · MM-DD`) shown only when an OTA patch is active, and removed redundant WebSocket URL rows from Account Diagnostics and Login while keeping API endpoint display.
- **Unified release workflow with Expo official fingerprinting**: Added a one-click `Release (Auto OTA / Native)` workflow powered by `expo-updates` official fingerprint and `runtimeversion:resolve` checks to automatically route JS-only changes to EAS OTA and native changes to Android/iOS builds, and enabled TestFlight external beta group distribution by default.

### 简体中文
#### 全品类原创矢量资源图标、赛季服默认起始定位同步、标准 `appVersion` 运行时基线（`0.2.0`）与官方指纹自动分流发布
- **全品类原创矢量资源图标**：新增 100% 本地原创矢量资源图标，完整覆盖账号道具、基础资源、原矿、倒角压铸矿条、中性商品、四条工厂产线与分级强化化合物，自动适配深浅双主题，并接入市场列表、我的挂单、订单簿详情、资源库存网格与世界地图房间面板。
- **切换赛季服自动同步默认 Shard 与起始位置**：切换到赛季服时自动同步默认 Shard 与世界地图起始房间位置，避免停留在旧服 Shard 或空白坐标。
- **升级标准 `appVersion` 运行时版本策略（`0.2.0`）**：将 `expo-updates` 运行时版本统一升级为标准 `{ policy: "appVersion" }` 策略（`0.2.0`），并同步完善双端客户端对对象策略配置的版本解析。
- **修复 iOS 真实 Build 号读取、精简版本/补丁行与连接地址展示**：接入 `expo-application` 直接读取本机实际安装的 iOS `CFBundleShortVersionString` 与 `CFBundleVersion`（统一双端「原生模块 > `expo-application` > `expo-constants`」回退优先级），将版本展示统一为 `0.2.0 (14)` 常规样式并在运行热更新补丁时展示同级「补丁版本」行（`<短 ID> · MM-DD`），同时移除了账户页连接诊断与登录页中的冗余 WebSocket 地址展示并保留 API 地址显示。
- **基于 Expo 官方指纹的一键自动分流发布**：新增统一的 `Release (Auto OTA / Native)` 发布入口，直接基于 `expo-updates` 官方指纹与运行时版本解析结果，自动将纯 JS 改动分流至 EAS 热更新、将原生改动分流至 Android/iOS 双端底座构建，并默认开启 iOS TestFlight 外部测试组分发。

## [0.1.0-b10] - 2026-12-11

### English
#### OTA update foundation, unified in-app update controls, and manual CI release upgrades
- **Over-the-air (OTA) update foundation**: Integrated `expo-updates` (`runtimeVersion: native-1`, `production` channel) with silent background downloading and a non-intrusive restart banner so future JS/UI and renderer updates can ship in under a minute without rebuilding native binaries.
- **Unified Account update status on iOS & Android**: Both platforms now display the app version, native runtime baseline, active bundle/OTA status, and a manual **Check for Updates** action in Account settings, while Android preserves full APK release priority whenever a newer native build exists.
- **Manual release workflows & faster cloud builds**: Added a manual EAS OTA workflow with a native-layer change guard, switched Android full releases to manual-only triggers, enabled Gradle build caching and content-based `ccache`/NDK caching on Android, and decoupled post-upload App Store Connect processing onto a lightweight Linux job on iOS.

### 简体中文
#### 内置热更新底座、双端统一更新入口与全手动 CI 提速
- **内置热更新底座（`expo-updates`）**：接入双端热更新能力（原生底座 `native-1`，绑定 `production` 渠道），支持后台静默下载并在就绪后弹出非阻塞重启轻提示；升级至本底座包后，后续页面、逻辑、翻译与渲染器改动无需重打整包即可快速生效。
- **双端「账号」页统一更新信息**：iOS 与 Android 的「账号」页均展示当前版本、原生底座、内嵌/热更新状态与手动「检查更新」入口；Android 端有更高 `versionCode` 的整包发布时仍优先提示 APK 升级，互不冲突。
- **全手动发版与云端构建提速**：新增带原生变更防呆门禁的手动热更新工作流，关闭 Android 推送自动发版；启用 Android Gradle 构建缓存、基于内容校验的 `ccache` 与 NDK/CMake 缓存，并将 iOS 上传后的 ASC 审核等待与双语测试说明写入拆离至轻量 Linux 任务。

## [0.1.0-b9] - 2026-12-11

### English
#### Refreshed app icons, world-map decorations & MapVisual overlay, and smart starting-room navigation
- **Refreshed app icon suite**: Updated iOS, Android adaptive/monochrome, and splash icons to a unified cosmic indigo-violet terminal theme.
- **Fix large room-decoration textures**: Fixed Base64 chunk misalignment when decoding large room-decoration assets and bumped the local texture cache version so existing devices auto-refresh cleanly.
- **World map decorations, MapVisual overlay, and layer toggles**: Added world-map room decoration rendering, real-time `MapVisual` WebSocket overlay support, reverse-mask shading for claimable room highlighting, and persistent toggles in the map layer sheet (room labels, player units, MapVisuals, decorations, and claimable highlighting).
- **Smart world-map starting shard & room**: Connected `/api/user/world-start-room` on initial load, account switches, and empty-shard switches to center the camera automatically without popping up room cards or overriding manual navigation.

### 简体中文
#### 全新应用图标套件、大地图装饰与 MapVisual 覆盖层及智能默认定位
- **全新应用图标套件**：更新 iOS、Android 自适应/单色与启动页图标为全新的宇宙蓝紫终端视觉风格。
- **修复大图房间装饰贴图错位**：修复较大房间装饰图片 Base64 分块解码导致的画质错位问题，并升级本地贴图缓存版本，旧设备升级后自动刷新生效。
- **大地图房间装饰、`MapVisual` 覆盖层与图层开关**：支持在大地图查看房间装饰主题与实时 `MapVisual` 矢量覆盖层，可占领房间高亮采用柔和反向遮罩方案，并在图层面板提供持久化开关（房间名、玩家单位、`MapVisual`、房间装饰与可占领高亮）。
- **大地图智能默认定位**：冷启、切换账号或切至无房 Shard 时自动通过 `/api/user/world-start-room` 静默居中到合适起始房间，不自动弹出详情卡，且绝不覆盖手动操作与跨页跳转。

## [0.1.0-b8] - 2026-12-11

### English
#### Official room decorations, non-intrusive API rate-limit pill, and official creep body dot styling
- **Official room skins & decorations rendering**: Added support for all 5 official `/api/game/room-decorations` categories (floor landscape, wall landscape, animated wall graffiti, creep skins, and object decorations) with native disk LRU texture caching (`data:` URI inlining to bypass S3 CORS restrictions and sanitize SVGs), safe teardown without room leakage or `wallMask` wall-tint glitches, and synced **Room Decorations** toggles in both the live room display options and the world map layer sheet.
- **Non-intrusive API rate-limit indicator & 2-hour unblock**: Added a compact rate-limit status pill in screen headers that appears on quota pressure or cooldown without blocking navigation, opens a detail sheet with remaining quota and cooldown countdown, and supports one-tap official 2-hour rate-limit unblocking alongside a status card in Account settings.
- **Standard creep body dot styling**: Matched `CreepBodyPanel` dot proportions (`13px` base / `17px` boosted with crisp solid white border, scaled proportionally in embedded Spawn cards) and damaged-part overlays to standard Screeps client display conventions.

### 简体中文
#### 官方房间皮肤与装饰渲染、API 限额状态徽标与原版身体圆点样式
- **官方房间皮肤与装饰渲染**：完整接入 `/api/game/room-decorations` 全部 5 类官方皮肤与装饰（地面皮肤、自然墙皮肤、墙面涂鸦与动画、creep 饰品及建筑装饰），内置原生侧贴图磁盘 LRU 缓存（自动转为离线 `data:` URI 绕开跨域限制并清理 SVG），切房与热关开关严格清理不串房、不变色；同步在实时房「显示设置 → 图层与覆盖层」与世界地图「图层」面板新增联动的「房间装饰层」开关。
- **API 限额状态位小警告与一键解禁**：在顶部栏新增不打断浏览的轻量 API 限额状态徽标，触发配额紧张或冷却时自动提示，点击可查看剩余配额、冷却倒计时并一键申请官方 2 小时限额解禁，同时在「账号」页提供完整限额状态卡片。
- **身体部件圆点适配标准视觉样式**：将 `CreepBodyPanel` 的圆点尺寸（常规 `13px`、强化 `17px` 配纯白实线边框，母巢内嵌区等比缩放）与受损暗遮罩统一兼容 Screeps 客户端展示规范。

## [0.1.0-b7] - 2026-12-11

### English
#### Fix stretched creep body part dots on iOS and Android
- **True circular body part dots**: Replaced `width: '100%'` + `maxWidth` + `aspectRatio: 1` sizing in `CreepBodyPanel` with explicit equal pixel dimensions (`18×18` in creep cards, `16×16` in embedded Spawn cards), eliminating the vertical pill/oval stretching caused by Yoga layout clamping.
- **Pixel-exact inner circles**: Computed explicit square pixel dimensions and radii for damaged health cores and boosted fill rings so every state renders as a crisp centered circle across all screen widths.

### 简体中文
#### 修复身体部件圆点在双端被拉长为竖椭圆的问题
- **固定等宽等高正圆点**：将 `CreepBodyPanel` 中原有的 `width: '100%'` + `maxWidth` + `aspectRatio: 1` 样式替换为明确的等宽等高固定像素尺寸（普通 creep 卡片 `18×18`，母巢内嵌区 `16×16`），彻底消除布局引擎先算高度再截断宽度导致的竖胶囊/竖椭圆变形。
- **受损与强化内圆像素级居中**：同步将受损内圆与强化金环内芯改为按像素计算的精确正方形尺寸与圆角半径，确保所有状态在各种屏幕宽度下均保持正圆。

## [0.1.0-b6] - 2026-12-11

### English
#### Standardize embedded spawn inspector card, 10-column dot body array, and bilingual release notes
- **Embedded Spawn progress card**: Automatically merge a spawning creep on the same tile into its parent Spawn inspector (hiding duplicate switcher pills while keeping active live creeps accessible) and render an embedded `Spawning` block showing remaining/total time, `directions` arrows (`↑ ↗ → ↘ ↓ ↙ ← ↖`), creep name, and inline body parts.
- **10-column dot creep body array**: Replaced rectangular body pills across both live creeps and spawning creeps with a 10-column circular dot grid—showing intact, damaged, destroyed, and boosted (golden ring) states clearly—while retaining compact part-count and boost summary chips underneath.
- **Bilingual release-note routing**: Android in-app update dialogs now render only the active language from `localizedNotes`, TestFlight receives separate `en-US` and `zh-Hans` beta notes, and GitHub Releases preserve the full bilingual changelog.

### 简体中文
#### 优化母巢孵化面板、10 列圆点身体部件阵列与双语更新日志分流
- **母巢内嵌式孵化进度区块**：自动将同格正在孵化的 creep 归并进母巢检视面板（隐藏重复的对象切换标签，普通存活 creep 正常保留），并在母巢详情内直接展示剩余/总时长、孵化方向箭头（`↑ ↗ → ↘ ↓ ↙ ← ↖`）、creep 名称与内嵌部件图，同步修正房间摘要孵化计数去重。
- **全局 10 列正圆点身体部件阵列**：将普通 creep 与母巢孵化中 creep 的身体部件统一升级为 10 列正圆点阵列，清晰区分完好、受损、已损毁与已强化（金色外环）状态，并在下方保留紧凑的部件数量与强化汇总标签。
- **双语版本更新日志按端分流**：Android 应用内更新弹窗按当前语言展示对应版本说明，iOS TestFlight 分别写入英文与简体中文测试说明，GitHub Release 保留完整中英对照正文。

## [0.1.0-b5] - 2026-12-11

### English
#### Full Chinese & English localization and cleaner seamless world map rendering
- **Full bilingual support (English & Simplified Chinese)**: Migrated all core logic, tabs, secondary screens, modals, room inspector, market catalog, and WebView prompts to `i18next` + `react-i18next` with zero new native dependencies; follows the system language by default and adds an instant-apply Language selector (`System` / `简体中文` / `English`) in Account settings alongside iOS `CFBundleLocalizations`.
- **Fix partial world-map terrain fallback**: Unified terrain LOD thresholds (`< 18px` or `> 450` rooms for macro overview), added a 14-concurrent viewport-center-priority PNG tile loader with exponential retry and `tileImageError` fallback wiring, and upgraded Season/private-server fallback terrain fetching to batched viewport continuation.
- **Follow standard world map visual conventions**: Render Novice/Respawn zone boundaries as clean outer perimeters instead of per-room grids, remove full-cell tinted overlays in `owner0` terrain zoom levels to keep native terrain and player badges crisp, and raise room-label/grid-line thresholds for cleaner mid/far zoom readability.

### 简体中文
#### 完整中英双语本地化与更清爽的无缝世界地图渲染
- **完整中英双语支持（简体中文与 English）**：将全部核心逻辑、底部导航页、二级页面、弹窗、房间对象检视、市场资源目录与 WebView 提示迁移至 `i18next` + `react-i18next`，零新增原生依赖；默认跟随系统语言，并在「账号」设置中新增即时生效的语言切换器（`跟随系统` / `简体中文` / `English`），同时配置 iOS `CFBundleLocalizations`。
- **修复世界地图局部地形缺失回退**：统一地形 LOD 切换阈值（单房 `< 18px` 或视口 `> 450` 间房时切入宏观概览），新增 14 并发、视口中心优先的 PNG 缩略图加载器并支持指数退避重试与 `tileImageError` 兜底链路，同时将赛季服与私服的地形回退拉取升级为按视口分批续拉。
- **适配标准世界地图视觉规范**：将新手区与重生区边界改为清爽的整体外轮廓线（不再逐房画网格），移除 `owner0` 地形缩放层级下的整格染色遮罩以保持原生地形与玩家徽章清晰，并提高房间标签与网格线的显示阈值，让中远距缩放更易读。

## [0.1.0-b4] - 2026-12-11

### English
#### Follow standard market catalog conventions and highlight NPC highway orders
- **Full market catalog baseline**: Always render the complete resource catalog (account items omitted by default on Season shards) and overlay live `orders-index` stats, fixing empty market catalogs on Season shards and preserving server-returned extras.
- **MMO & private-server stats semantics**: Display 14-day average price and volume for official MMO shards (using last-entry deduplication for repeated account records) and buy/sell order counts on private servers.
- **NPC highway order badge & smart order-book side**: Automatically detect highway intersection rooms (`E0/10/20… N0/10/20…`) and tag their orders with an `NPC` badge, and default the order book to the Buy tab when no sell orders exist.

### 简体中文
#### 兼容标准市场资源目录口径，新增高速过道 NPC 挂单标识
- **补齐标准市场资源目录基线**：始终展示完整的资源目录（赛季服默认不显示账号物品）并叠加实时 `orders-index` 统计，修复赛季服市场目录空白问题，同时保留服务端返回的额外资源。
- **适配官方服与私服统计口径**：官方 MMO Shard 展示 14 日均价与成交量（对重复账号记录按末条去重），私服展示买单/卖单挂单数量。
- **NPC 过道挂单徽章与智能默认买卖页签**：自动识别高速过道交叉口房间（`E0/10/20… N0/10/20…`）并为对应挂单打上 `NPC` 徽章；当卖单为空时，订单簿默认切至「买入」页签。

## [0.1.0-b3] - 2026-12-11

### English
#### Fix stronghold container artifacts, remove persistent live-room footer, and tighten Android tab bar
- **Fix stronghold & special-room container white-pillar artifact**: Added `renderer-metadata-patch` and bridge handling to eliminate abnormal bright white pillar rendering on containers and overlays in Invader strongholds and similar rooms.
- **Remove persistent live-room footer bar**: Removed the bottom status strip overlaying the live room canvas to maximize vertical viewport space; object details are now presented solely via the tap-to-inspect drawer.
- **Compact 5-tab Android bottom navigation**: Reworked Android tab bar height, icon/label sizing, and bottom safe-area spacing across Overview, World, Console, Market, and Account to eliminate crowding on narrow screens.

### 简体中文
#### 修复入侵者要塞容器白柱异常、移除实时房常驻底条并收紧安卓底栏
- **修复入侵者要塞与特殊房间容器白柱渲染异常**：新增 `renderer-metadata-patch` 与桥接处理，消除入侵者要塞等特殊房间中容器与叠加层出现的异常亮白柱。
- **移除实时房间底部常驻状态条**：移除覆盖在实时房间画布底部的状态栏以释放纵向视野，对象详情统一通过点击弹出检视抽屉展示。
- **紧凑化安卓五栏底部导航**：重新调整「总览」「世界」「控制台」「市场」「账号」五栏底栏高度、图标字号与底部安全区留白，消除窄屏设备的拥挤感。

## [0.1.0-b2] - 2026-12-11

### English
#### Initial automated signed Android release pipeline and zero-GMS in-app updater
- **Monotonic cloud Android signing & release pipeline**: Added strict remote tag discovery, monotonic `versionCode` bumping, release signing certificate fingerprint verification, and automated publishing of signed `arm64-v8a` APKs and `android-latest.json` with live endpoint validation.
- **Zero-GMS in-app update check & SHA-256 verified install**: Added native Android updater module and upgrade modal with automatic launch checks, manual check in Account, streaming download progress, serialized cancel/restart lifecycle protection, and local `SHA-256` verification before launch.
- **Core Screeps mobile client baseline**: Offline official renderer for live rooms and history replay, seamless world map, multi-shard overview and live console, cross-shard market, Power Creep management, and multi-account switching across Official, Season, and private servers.

### 简体中文
#### 首批自动化签名 Android 发版流水线与零 GMS 应用内更新
- **单调递增云端 Android 签名与发版流水线**：新增严格远端 Tag 探测、`versionCode` 单调递增、发布签名证书指纹校验，以及签名 `arm64-v8a` APK 与 `android-latest.json` 的自动发布和线上端点校验。
- **零 GMS 应用内更新检测与 SHA-256 校验安装**：新增原生 Android 更新模块与更新弹窗，支持启动自动检查、账号页手动检查更新、流式下载进度展示、串行化取消/重下生命周期保护，以及拉起安装前的本地 `SHA-256` 校验。
- **Screeps 移动客户端核心基线**：内置离线 `@screeps/renderer` 支持实时房间与历史回放，覆盖无缝世界地图、多 Shard 帝国总览与实时控制台、跨 Shard 市场、Power Creep 管理，以及官方服、赛季服与私服的多账号无缝切换。
