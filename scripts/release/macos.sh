#!/usr/bin/env bash
set -euo pipefail
umask 077
: "${APPLE_CERTIFICATE:?Missing base64 Developer ID Application .p12}"
: "${APPLE_CERTIFICATE_PASSWORD:?Missing certificate password}"
: "${APPLE_TEAM_ID:?Missing Apple team ID}"
: "${APPLE_ID:?Missing Apple ID}"
: "${APPLE_PASSWORD:?Missing app-specific Apple password}"
: "${UPDATE_FILE:?Missing updater file path}"
app=src-tauri/target/release/bundle/macos/WDHD.app
node="$app/Contents/Resources/resources/node"
work=$(mktemp -d "$RUNNER_TEMP/wdhd-sign.XXXXXX")
keychain="$work/signing.keychain-db"
cleanup() {
  security delete-keychain "$keychain" >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT
password=$(openssl rand -hex 32)
security create-keychain -p "$password" "$keychain"
security set-keychain-settings -lut 7200 "$keychain"
security unlock-keychain -p "$password" "$keychain"
printf '%s' "$APPLE_CERTIFICATE" | base64 -D > "$work/id.p12"
security import "$work/id.p12" -k "$keychain" -P "$APPLE_CERTIFICATE_PASSWORD" -T /usr/bin/codesign
security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$password" "$keychain" >/dev/null
identity=$(security find-identity -v -p codesigning "$keychain" | awk -v team="($APPLE_TEAM_ID)" '/Developer ID Application:/ && index($0,team) {print $2; exit}')
: "${identity:?No Developer ID Application identity for this team}"
sign=(codesign --force --options runtime --timestamp --keychain "$keychain" --sign "$identity")
"${sign[@]}" --entitlements scripts/release/node.entitlements.plist "$node"
"${sign[@]}" "$app"
codesign --verify --strict --deep "$app"
"$node" -e "require('node:sqlite'); console.log(process.arch)"
ditto -c -k --keepParent "$app" "$work/notarize.zip"
xcrun notarytool submit "$work/notarize.zip" --apple-id "$APPLE_ID" --password "$APPLE_PASSWORD" --team-id "$APPLE_TEAM_ID" --wait --output-format json > "$work/result.json"
if ! jq -e '.status=="Accepted"' "$work/result.json" >/dev/null; then
  jq '{status,id,message}' "$work/result.json"
  exit 1
fi
xcrun stapler staple "$app"
xcrun stapler validate "$app"
spctl --assess --type execute "$app"
ditto -c -k --keepParent "$app" "${UPDATE_FILE%.app.tar.gz}.zip"
COPYFILE_DISABLE=1 tar -czf "$UPDATE_FILE" -C "$(dirname "$app")" WDHD.app
