<img src="./assets/images/icon.png" width="72" alt="Terminal for Screeps" />

# Terminal for Screeps

**Links:** [Website](https://zkl2333.github.io/screeps-mobile/) · [App Store (iOS)](https://apps.apple.com/app/id6845443325) · [Android APK (GitHub Releases)](https://github.com/zkl2333/screeps-mobile/releases/latest) · [Privacy Policy](https://zkl2333.github.io/screeps-mobile/privacy.html) · [Support & FAQ](https://zkl2333.github.io/screeps-mobile/support.html)

An independent, open-source **iOS and Android third-party mobile client for Screeps**, built with Expo 58, React Native 0.88, React 19, and TypeScript. It bundles an offline build of the open-source `@screeps/renderer` engine and connects directly from your device to the Official server, Season server, or custom private servers—with zero developer backend and zero third-party tracking.

## Screenshots

<table>
  <tr>
    <td align="center"><img src="./site/assets/screenshots/overview.png" width="230" alt="Multi-Shard Overview & Bookmarks" /><br /><sub><b>Overview &amp; Bookmarks</b></sub></td>
    <td align="center"><img src="./site/assets/screenshots/recipes.png" width="230" alt="Interactive Production Chains & Recipe Tree" /><br /><sub><b>Production Chains &amp; Recipes</b></sub></td>
    <td align="center"><img src="./site/assets/screenshots/market.png" width="230" alt="Market Order Book & 14-Day Trends" /><br /><sub><b>Market Order Book &amp; Trends</b></sub></td>
  </tr>
  <tr>
    <td align="center"><img src="./site/assets/screenshots/live-room.png" width="230" alt="Live Room Renderer & Inspector" /><br /><sub><b>Live Room &amp; Inspector</b></sub></td>
    <td align="center"><img src="./site/assets/screenshots/world-map.png" width="230" alt="World Map with Room Skins" /><br /><sub><b>World Map &amp; Skins</b></sub></td>
    <td align="center"><img src="./site/assets/screenshots/console.png" width="230" alt="Real-Time Console" /><br /><sub><b>Live Console</b></sub></td>
  </tr>
</table>

## Downloads & Updates

- **iOS**: Available on the **[App Store](https://apps.apple.com/app/id6845443325)** across 174 countries and regions (excluding Mainland China / `CHN`).
- **Android**: Download the signed `arm64-v8a` APK from **[GitHub Releases](https://github.com/zkl2333/screeps-mobile/releases/latest)** for fresh installation or in-place upgrades. Includes a zero-GMS in-app updater that checks `android-latest.json`, verifies the APK `SHA-256` locally, and launches system installation.
- **Demo Mode**: No Screeps account required—tap **Explore with Demo Data** on the Sign In screen to explore every tab and tool offline with bundled sample data.
- **OTA Updates**: Both iOS and Android automatically sync `0.3.0` JS/UI/renderer patches over the `production` Expo Updates channel (silent background sync on next launch for iOS; in-app updater + OTA patches for Android).

## Features

- **Multi-Shard Overview, Room Bookmarks & Web Shortcuts**: Aggregated GCL / GPL progress, CPU allocation bar, bucket telemetry, multi-shard interval charts (`1h / 24h / 7d`), real-time `roomMap2` previews with per-account **Room Bookmarks**, and global **Web Shortcuts** with an embedded cookie-retaining WebView.
- **Live Room Rendering, Tools & History Replay**: Offline-bundled `@screeps/renderer` pipeline supporting room decorations, interactive object & Creep body-part inspection (`T1 / T2 / T3` boost tiers), flag placement/editing, 16-structure construction placement, structure/unit actions, and tick history replay with independent DPR (`1×–3×`) and FPS (`20 / 30 / 60 / Native`) controls.
- **Seamless World Map & Terminal Nodes Topology**: Pan and zoom across Official MMO, Season, and private-server world maps with 512×512 room skins, Owner/Minerals/Terminal Network (`terminal0`) topology, Novice & Respawn zones, MapVisual overlays, 21 statistical heatmaps, player/random room search, and persistent tile caching.
- **Market, Resource Recipe Tree & Console**: Cross-shard virtualized order books, freight-adjusted pricing, Credits ledger receipts, standalone **Resource Detail** pages with interactive `×1 / ×10 / ×100` Lab & Factory recipe trees, and a real-time multi-shard Console with command execution.
- **Power Creeps, Multi-Account & Local Security**: Power Creep management, code branch inspection, leaderboards, and in-game messages, with credentials stored exclusively on-device in system secure storage (`iOS Keychain` / `Android Keystore`) via `expo-secure-store`.

## Project Structure

- `src/`: Mobile UI and navigation layer covering the 5 primary tabs (Overview, World, Console, Market, Account), live room and secondary screens, shared components, Zustand stores, and theming.
- `core/`: UI-agnostic core logic covering Screeps HTTP/WebSocket protocols, renderer bridge and metadata patches, world map synchronization, in-app update verification, and `core/__tests__/` unit tests.
- `renderer-web/` & `assets/official-renderer.html`: Source and single-file offline bundle for the bundled `@screeps/renderer` room engine.
- `modules/android-app-updater/`: Native Android zero-GMS downloader and `SHA-256` verifying installer Expo module.
- `plugins/` & `scripts/`: Expo native build/signing config plugins, renderer bundler, and Android / iOS automated release scripts.
- `site/`: Static bilingual portal (`index.html`, `privacy.html`, `support.html`) published via GitHub Pages.

## Prerequisites

Node.js 22+ and npm are required. Building native binaries locally also requires Android Studio (JDK 17 / Android SDK) or Xcode (macOS / CocoaPods).

## Local Development

```sh
npm install
npm start

# Rebuild the bundled offline renderer
npm run build:renderer

# TypeScript typecheck and unit tests
npm run typecheck
npm test

# Build and run native clients locally
npm run android
npm run ios
```

## Feedback & Issues

Bug reports, compatibility notes, and feature ideas are welcome on **[GitHub Issues](https://github.com/zkl2333/screeps-mobile/issues)** ([Report a Bug](https://github.com/zkl2333/screeps-mobile/issues/new?template=bug_report.yml) · [Request a Feature](https://github.com/zkl2333/screeps-mobile/issues/new?template=feature_request.yml)).

## License

Licensed under [AGPL-3.0](./LICENSE). See [NOTICE](./NOTICE) for Apple TestFlight / App Store distribution permissions, non-affiliation disclaimer, and third-party notices for `@screeps/renderer` (ISC).
