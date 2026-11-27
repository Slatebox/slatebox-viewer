#!/bin/zsh -l
# Android emulator proof on the build Mac: sign in, view, present, then edit the slate on the web and
# watch the open slate redraw (live), including an edit held while presenting.
#   ACCOUNT=<account.json from account.mjs create> OUT=<screenshot dir> PLAYWRIGHT=<playwright> \
#     scripts/proof/run-android.sh
# Needs a booted emulator with a Release build installed (a debug build's development banners sit over
# the toolbar and take its taps). The SDK, JDK and Maestro come from ~/slatebox-viewer-tools
# (android-env.sh; portable, nothing installed system-wide).
set -e
here=${0:A:h}
tools=${TOOLS:-$HOME/slatebox-viewer-tools}
source $tools/android-env.sh
export PATH=$tools/maestro/bin:$PATH
export MAESTRO_CLI_NO_ANALYTICS=1 MAESTRO_CLI_ANALYSIS_NOTIFICATION_DISABLED=true
read_acct() { python3 -c 'import json,sys;a=json.load(open(sys.argv[1]));print(eval(sys.argv[2]))' $ACCOUNT "$1" }
email=$(read_acct 'a["email"]')
password=$(read_acct 'a["password"]')
server=$(read_acct 'a["origin"].replace("https://","")')
slate=$(read_acct 'a["shareIds"][0]')
mkdir -p $OUT
cd $OUT
flows=$here/maestro/android
run() { maestro --device ${SERIAL:-emulator-5554} test -e EMAIL=$email -e PASSWORD=$password -e SERVER=$server -e SLATE_ID=$slate "$@" --test-output-dir $OUT/maestro }
edit() { SLATEBOX_ORIGIN=https://$server node $here/account.mjs edit $ACCOUNT "$1" }

run $flows/sign-in-and-present.yaml
# Live, not presenting: an edit on the web redraws the open slate in place.
edit "Edited on the web, live"
sleep 12
run -e SHOT=a10-live-update-drawn $flows/live-check.yaml
# Live while presenting: the edit waits for Done.
run $flows/present-start.yaml
edit "Edited while presenting"
run $flows/present-held.yaml
echo "proof screenshots in $OUT"
