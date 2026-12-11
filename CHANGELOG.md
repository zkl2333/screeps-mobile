# Changelog

This file documents user-facing changes for **Terminal for Screeps**. Both Android and iOS release pipelines automatically extract the matching version section to populate GitHub Releases, the Android in-app update manifest (`android-latest.json`), and iOS TestFlight beta notes.

## [0.1.0-b4] - 2026-12-11

#### Align market catalog with official client and highlight NPC highway orders
- **Full official market catalog baseline**: Always render the complete official resource catalog (account items omitted by default on Season shards) and overlay live `orders-index` stats, fixing empty market catalogs on Season shards and preserving server-returned extras.
- **Official MMO & private-server stats semantics**: Display 14-day average price and volume for official MMO shards (using last-entry deduplication for repeated account records) and buy/sell order counts on private servers.
- **NPC highway order badge & smart order-book side**: Automatically detect highway intersection rooms (`E0/10/20… N0/10/20…`) and tag their orders with an `NPC` badge, and default the order book to the Buy tab when no sell orders exist.

## [0.1.0-b3] - 2026-12-11

#### Fix stronghold container artifacts, remove persistent live-room footer, and tighten Android tab bar
- **Fix stronghold & special-room container white-pillar artifact**: Added `renderer-metadata-patch` and bridge handling to eliminate abnormal bright white pillar rendering on containers and overlays in Invader strongholds and similar rooms.
- **Remove persistent live-room footer bar**: Removed the bottom status strip overlaying the live room canvas to maximize vertical viewport space; object details are now presented solely via the tap-to-inspect drawer.
- **Compact 5-tab Android bottom navigation**: Reworked Android tab bar height, icon/label sizing, and bottom safe-area spacing across Overview, World, Console, Market, and Account to eliminate crowding on narrow screens.

## [0.1.0-b2] - 2026-12-11

#### Initial automated signed Android release pipeline and zero-GMS in-app updater
- **Monotonic cloud Android signing & release pipeline**: Added strict remote tag discovery, monotonic `versionCode` bumping, release signing certificate fingerprint verification, and automated publishing of signed `arm64-v8a` APKs and `android-latest.json` with live endpoint validation.
- **Zero-GMS in-app update check & SHA-256 verified install**: Added native Android updater module and upgrade modal with automatic launch checks, manual check in Account, streaming download progress, serialized cancel/restart lifecycle protection, and local `SHA-256` verification before launch.
- **Core Screeps mobile client baseline**: Offline official renderer for live rooms and history replay, seamless world map, multi-shard overview and live console, cross-shard market, Power Creep management, and multi-account switching across Official, Season, and private servers.
