# DFQ Companion App

This Expo / React Native project lives beside the `dfq-core` WordPress plugin. It is a separate project and must not be included in the plugin ZIP.

## Local development

```powershell
npm install
npx expo prebuild
npx expo run:android
```

Health Connect and HealthKit use native modules, so Expo Go is not supported. Use a development build on a physical device with health data available. Android builds need Android SDK tooling. iOS native builds and HealthKit capability signing require macOS with Xcode; this Windows development environment cannot produce an iOS build.

## Account connection and sync

1. The app connects to the DFQ site configured in `src/api.ts`; members do not enter a website address.
2. Sign in with a WordPress account that has Fitness access using its email and password. The password is used for sign-in only and is not saved.
3. Grant only the health categories you want DFQ to read, then tap **Sync now / allow health access** for the first sync.
4. The app reads up to the last 14 days and sends supported daily measurements and workouts to the plugin's `/wp-json/dfq-core/v1/health/sync` route.
5. OS-managed background syncing is best-effort and runs when the phone permits background activity and has internet access.

The device token is held in Expo SecureStore. The WordPress site stores a one-way hash of the token. Disconnecting revokes the server token; it does not delete records already synced to the site.

## Current scope and limitations

- Background syncing is best-effort; the operating system may defer runs. Incremental change tokens, retry queues, and history pagination are not implemented.
- Only readings present in HealthKit / Health Connect and explicitly shared by the member can be synced. A missing metric is not inferred or fabricated.
- iOS and Android results need validation on physical devices with representative health records; browser previews cannot validate native permissions or sensors.
- Health data is sensitive. Before distributing the app, publish a privacy policy that covers collection, purpose, retention, deletion, and sharing; complete Apple's HealthKit and Google Play Health Connect declarations; and test the site's account deletion and retention flows.
- Google Play may require Health Connect data-access approval. App-store approvals and production signing are separate from local development.

## Checks

```powershell
npx tsc --noEmit
npx expo config --type public
```
