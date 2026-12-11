<img src="./assets/images/icon.png" width="72" alt="Terminal for Screeps" />

# Terminal for Screeps

An independent native **iOS and Android third-party mobile client for Screeps**, built with Expo 58, React Native 0.88, React 19, and TypeScript. It bundles an offline build of the official `@screeps/renderer` engine and connects directly to the Official server, Season server, or custom private servers.

## Downloads & Updates

- **Android**: Download the signed `arm64-v8a` APK from [GitHub Releases](https://github.com/zkl2333/screeps-mobile/releases/latest) for fresh installation or in-place upgrades. The app includes a zero-GMS in-app updater that checks `android-latest.json` on launch (or manually in **Account → Check for Updates**), verifies the APK `SHA-256` locally, and triggers system installation.
- **iOS**: Distributed via Apple **TestFlight** (automatically built, signed, and uploaded to App Store Connect by GitHub Actions).

## Features

- **Official-Grade Live Room & History Replay**: Offline bundled `@screeps/renderer` pipeline with metadata patches, on-demand WebSocket room subscriptions, per-part creep HP and action interpolation, interactive object inspector drawer, overlay toggles, and room tick history replay.
- **Seamless World Map**: Pan and zoom across multi-shard and seasonal dynamic world maps with official display modes, territory/status overlays, and quick room summaries.
- **Multi-Shard Overview & Live Console**: Aggregated GCL / GPL / CPU / bucket telemetry and per-shard room economy charts, paired with a real-time interactive Console supporting rich log rendering and command execution.
- **Market, Power Creeps & Multi-Account Security**: Cross-shard market order books, Power Creep management, code branch inspection, leaderboards, and in-game messages, with credentials stored securely via system keychain (`expo-secure-store`) for fast multi-server / multi-account switching.

## Project Structure

- `src/`: Mobile UI and navigation layer covering the 5 primary tabs (Overview, World, Console, Market, Account), live room and secondary screens, shared components, Zustand stores, and theming.
- `core/`: UI-agnostic core logic covering Screeps HTTP/WebSocket protocols, official renderer bridge and metadata patches, world map synchronization, in-app update verification, and `core/__tests__/` unit tests.
- `renderer-web/` & `assets/official-renderer.html`: Source and single-file offline bundle for the official room renderer.
- `modules/android-app-updater/`: Native Android zero-GMS downloader and `SHA-256` verifying installer Expo module.
- `plugins/` & `scripts/`: Expo native build/signing config plugins, renderer bundler, and Android / iOS automated release scripts.

## Prerequisites

Node.js 22+ and npm are required. Building native binaries locally also requires Android Studio (JDK 17 / Android SDK) or Xcode (macOS / CocoaPods).

## Local Development

```sh
npm install
npm start

# Rebuild the bundled offline official renderer
npm run build:renderer

# TypeScript typecheck and unit tests
npm run typecheck
npm test

# Build and run native clients locally
npm run android
npm run ios
```

## License

Licensed under [AGPL-3.0](./LICENSE). See [NOTICE](./NOTICE) for Apple TestFlight / App Store official distribution permissions, non-affiliation disclaimer, and third-party notices for `@screeps/renderer` (ISC).
