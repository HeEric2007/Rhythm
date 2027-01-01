#!/bin/bash
# Installs the app the way a player does and photographs every step. For the guide-pictures workflow.
set -x
mkdir -p shots
DMG=release/Rhythm-Mac.dmg
# What a browser adds to a download, so that macOS treats it as one.
xattr -w com.apple.quarantine "0081;$(printf %x "$(date +%s)");Safari;$(uuidgen)" "$DMG"
osascript -e 'tell application "System Events" to tell appearance preferences to set dark mode to false'
open "$DMG"; sleep 12
screencapture -x shots/1-drag.png
ditto /Volumes/Rhythm*/Rhythm.app /Applications/Rhythm.app
xattr -w com.apple.quarantine "0081;$(printf %x "$(date +%s)");Safari;$(uuidgen)" /Applications/Rhythm.app
osascript -e 'tell application "Finder" to close every window'
open /Applications/Rhythm.app &
# macOS checks the whole app first, which takes a while.
for _ in $(seq 60); do
  osascript -e 'tell application "System Events" to exists button "Done" of window 1 of process "CoreServicesUIAgent"' | grep -q true && break
  sleep 2
done
sleep 1
screencapture -x shots/2-blocked.png
osascript -e 'tell application "System Events" to click button "Done" of window 1 of process "CoreServicesUIAgent"' \
  || osascript -e 'tell application "System Events" to key code 53'
sleep 3
open "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Security"; sleep 12
screencapture -x shots/3-allow.png
osascript <<'EOF'
tell application "System Events" to tell process "System Settings"
  repeat with e in (entire contents of window 1)
    try
      if (name of e is "Open Anyway") or (description of e is "Open Anyway") then
        click e
        exit repeat
      end if
    end try
  end repeat
end tell
EOF
sleep 4
screencapture -x shots/4-confirm.png
exit 0
