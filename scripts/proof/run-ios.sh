#!/bin/zsh -l
# Runs the Maestro proof flows against the booted simulator on the build Mac.
#   ACCOUNT=<account.json from account.mjs create> OUT=<screenshot dir> scripts/proof/run-ios.sh [flow.yaml]
# Maestro and a JDK come from ~/slatebox-viewer-tools (portable, nothing installed system-wide).
set -e
here=${0:A:h}
tools=${TOOLS:-$HOME/slatebox-viewer-tools}
export JAVA_HOME=$(ls -d $tools/jdk-*/Contents/Home | head -1)
export PATH=$JAVA_HOME/bin:$tools/maestro/bin:$PATH
export MAESTRO_CLI_NO_ANALYTICS=1 MAESTRO_CLI_ANALYSIS_NOTIFICATION_DISABLED=true
flow=${1:-$here/maestro/sign-in-and-view.yaml}
email=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["email"])' $ACCOUNT)
password=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["password"])' $ACCOUNT)
server=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["origin"].replace("https://",""))' $ACCOUNT)
slate=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["shareIds"][0])' $ACCOUNT)
mkdir -p $OUT
# FRESH_BROWSER=1: sign the simulator's browser out first (removes only Safari's cookies and website
# data on this simulator), so the proof shows the full web sign-in rather than a remembered one.
if [ -n "$FRESH_BROWSER" ]; then
  [ -n "$UDID" ] && [ "$UDID" != booted ] || { echo "FRESH_BROWSER needs UDID"; exit 1; }
  xcrun simctl boot $UDID 2>/dev/null || true; xcrun simctl bootstatus $UDID -b >/dev/null
  safari=$(xcrun simctl get_app_container $UDID com.apple.mobilesafari data)
  xcrun simctl shutdown $UDID 2>/dev/null || true
  rm -rf "$safari/Library/Cookies" "$safari/Library/WebKit/com.apple.SafariViewService/WebsiteData"; mkdir -p "$safari/Library/Cookies"
  xcrun simctl boot $UDID; xcrun simctl bootstatus $UDID -b >/dev/null
fi
cd $OUT
maestro --device ${UDID:-booted} test -e EMAIL=$email -e PASSWORD=$password -e SERVER=$server -e SLATE_ID=$slate --test-output-dir $OUT/maestro $flow
