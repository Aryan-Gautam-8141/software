#!/usr/bin/env bash
# Prevents QEMU noVNC / tty1 hangs (Ctrl+S XOFF pause, systemd PID 1 iterate_tty_write deadlock,
# and bochs DRM 1280x800 drm_fb_helper_damage_work CPU stalls) on Ubuntu 24.04 KVM VPS instances.
set -euo pipefail

if [ "$(id -u)" -ne 0 ]; then
  echo "Run as root (sudo bash $0)" >&2
  exit 1
fi

echo "[1/4] Configuring systemd to log to journal instead of blocking on /dev/console..."
mkdir -p /etc/systemd/system.conf.d
cat <<'EOF' > /etc/systemd/system.conf.d/no-console.conf
[Manager]
ShowStatus=no
LogTarget=journal
EOF

echo "[2/4] Disabling software flow control (IXON / Ctrl+S pause) on tty1..."
mkdir -p /etc/systemd/system/getty@tty1.service.d
cat <<'EOF' > /etc/systemd/system/getty@tty1.service.d/no-ixon.conf
[Service]
ExecStartPost=-/bin/sh -c 'sleep 3; stty -F /dev/tty1 -ixon -ixoff'
EOF
echo '[ -t 0 ] && stty -ixon -ixoff 2>/dev/null || true' > /etc/profile.d/99-no-ixon.sh
chmod 644 /etc/profile.d/99-no-ixon.sh

systemctl daemon-reload
systemctl restart getty@tty1 || true
stty -F /dev/tty1 -ixon -ixoff || true

echo "[3/4] Checking GRUB cmdline for nomodeset systemd.show_status=false..."
if [ -f /etc/default/grub ]; then
  CUR_DEFAULT="$(grep -E '^GRUB_CMDLINE_LINUX_DEFAULT=' /etc/default/grub | head -n1 | cut -d= -f2- | tr -d '"')"
  NEW_DEFAULT="$CUR_DEFAULT"
  for flag in nomodeset systemd.show_status=false; do
    case " $NEW_DEFAULT " in
      *" $flag "*) ;;
      *) NEW_DEFAULT="${NEW_DEFAULT:+$NEW_DEFAULT }$flag" ;;
    esac
  done
  if [ "$NEW_DEFAULT" != "$CUR_DEFAULT" ]; then
    sed -i "s|^GRUB_CMDLINE_LINUX_DEFAULT=.*|GRUB_CMDLINE_LINUX_DEFAULT=\"$NEW_DEFAULT\"|" /etc/default/grub
  fi
  update-grub
fi

echo "[4/4] Verification summary:"
echo "  tty1 flow control: $(stty -F /dev/tty1 -a | grep -oE '(-)?ixon|(-)?ixoff' | tr '\n' ' ')"
grep -m1 'root=UUID=' /boot/grub/grub.cfg || true
echo "Done. Reboot once to activate nomodeset (80x25 VGA text mode) and systemd.show_status=false."
