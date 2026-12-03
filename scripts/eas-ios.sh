#!/usr/bin/env bash
# iOS store builds and TestFlight uploads through EAS, with no Apple ID password and no prompts.
#
#   scripts/eas-ios.sh setup     the first build, interactive: EAS makes the distribution certificate and the
#                                App Store profile with the team key (answer yes); later builds reuse them
#   scripts/eas-ios.sh build     eas build -p ios --profile production (EAS makes or reuses the signing)
#   scripts/eas-ios.sh submit    eas submit -p ios --profile production --latest (to TestFlight)
#   scripts/eas-ios.sh <eas args...>  any other eas command with the same credentials loaded
#
# Credentials are read from files and never printed:
#   $PRIVATE/expo-token                  an Expo access token for the slatebox-llc account (EXPO_TOKEN)
#   $PRIVATE/apple/asc-api.json          { keyId, issuerId, teamId } of an App Store Connect team key (App Manager)
#   $PRIVATE/apple/AuthKey_<keyId>.p8    that key
# PRIVATE defaults to ~/.config/slatebox-private.
set -euo pipefail
cd "$(dirname "$0")/.."
PRIVATE="${PRIVATE:-$HOME/.config/slatebox-private}"
ASC_JSON="$PRIVATE/apple/asc-api.json"
[ -r "$PRIVATE/expo-token" ] || { echo "Missing $PRIVATE/expo-token (an Expo access token)." >&2; exit 2; }
[ -r "$ASC_JSON" ] || { echo "Missing $ASC_JSON (App Store Connect API key IDs)." >&2; exit 2; }

field() { node -e 'process.stdout.write(String(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"))[process.argv[2]]??""))' "$ASC_JSON" "$1"; }
KEY_ID="$(field keyId)"
KEY_PATH="$PRIVATE/apple/AuthKey_${KEY_ID}.p8"
[ -r "$KEY_PATH" ] || { echo "Missing $KEY_PATH." >&2; exit 2; }

export EXPO_TOKEN="$(cat "$PRIVATE/expo-token")"
# eas.json submit.production.ios reads these three by name ($EXPO_ASC_...), so no key ID sits in the repo.
export EXPO_ASC_API_KEY_PATH="$KEY_PATH"
export EXPO_ASC_KEY_ID="$KEY_ID"
export EXPO_ASC_ISSUER_ID="$(field issuerId)"
# The App ID prefix Apple shows on the bundle ID (10 characters).
export EXPO_APPLE_TEAM_ID="${EXPO_APPLE_TEAM_ID:-QMC657KC26}"
# INDIVIDUAL until the membership becomes Slatebox LLC's; the team ID stays the same.
export EXPO_APPLE_TEAM_TYPE="${EXPO_APPLE_TEAM_TYPE:-INDIVIDUAL}"

EAS="${EAS:-npx --yes eas-cli@latest}"
case "${1:-}" in
  setup) shift; exec $EAS build -p ios --profile production --no-wait "$@" ;;
  build) shift; exec $EAS build -p ios --profile production --non-interactive --no-wait "$@" ;;
  submit)
    shift
    grep -q '"ascAppId"' eas.json || { echo "eas.json submit.production.ios has no ascAppId: create the app in App Store Connect first (see README)." >&2; exit 2; }
    exec $EAS submit -p ios --profile production --non-interactive "$@" ;;
  *) exec $EAS "$@" ;;
esac
