#!/bin/sh
# Install the polkit policy so the killswitch prompt explains itself.
# Without it pkexec still asks, but with the generic prompt text.
set -e

for dir in /opt/iprotate/resources /opt/iprotate-desktop/resources; do
  policy="$dir/com.iprotate.desktop.policy"
  if [ -f "$policy" ] && [ -d /usr/share/polkit-1/actions ]; then
    install -m 644 "$policy" /usr/share/polkit-1/actions/com.iprotate.desktop.policy || true
  fi
done

exit 0
