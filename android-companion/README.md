# NEXUS Android Companion

Frozen thin shell (Kotlin, minSdk 26, targetSdk 35, package
`com.nexus.companion`, version 1.0.0). No chat database, no file storage:
the only persisted value is the device token in EncryptedSharedPreferences
backed by the Android Keystore. Policy is fetched on connect and kept in
RAM only.

## Pairing

1. Start Android pairing in NEXUS on the web to get a 6-character code.
2. Tap the `nexus://pair?code=XXXXXX&host=nexus-api.crazzyjadu.workers.dev`
   link, or open the app and type the code.
3. The app posts to `POST /api/android/pair/complete`, stores the returned
   device token encrypted, fetches `GET /api/android/config`, and starts
   the driver once the permission checklist is green.

Host-locked: pairing and all traffic only ever use
`nexus-api.crazzyjadu.workers.dev` over HTTPS/WSS.

## Permissions

- Accessibility service: reads the screen structure and performs
  tap/type/scroll for the paired session.
- Display over other apps: gradient border, control pill, tap ripples.
- Notifications: the foreground-service notification while connected.

## Safety

- Blocked packages (authenticators, password managers, banking apps, plus
  the server policy list) are never read or controlled; the command
  returns `HUMAN_TAKEOVER_REQUIRED` and the border turns amber.
- Password field text is redacted in screen trees; typing into a password
  field is refused.
- Our own package and system Settings are never blocked, so the user can
  always reach the stop controls.
- The bottom pill offers Pause/Resume, Take Over/Hand Back and Stop.
  Pressing Volume Down while the driver is active stops it instantly.
  A user pause/takeover/stop cannot be undone by the server.

## Protocol v1

WebSocket `wss://<host>/api/device/ws?device=android` with
`Authorization: Bearer <device token>` and subprotocol `nexus-device`.
Inbound `{"type":"command","id","action","payload"}`, outbound
`{"type":"command-result","id","ok","result"|"error","code"}`.
Actions: `get_screen_tree`, `open_url`, `launch_app`, `click_ref`,
`click_xy`, `type_ref` (optional `submit`), `scroll`, `global_action`
(BACK/HOME/RECENTS), `wait_for`, `set_overlay_state`.

## Build

CI: `.github/workflows/build-android-apk.yml` runs unit tests, lint and
`assembleDebug`, builds a signed release when the `ANDROID_KEYSTORE_B64`
secret (plus password/alias secrets) is present, and uploads
`nexus-companion-v1.apk` as an artifact (attached to the GitHub release
on `v*` tags).

Locally: `./gradlew testDebugUnitTest lintDebug assembleDebug`
(Java 17, Android SDK platform 35).
