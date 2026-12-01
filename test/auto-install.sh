#!/usr/bin/env bash
# Unattended QEMU test of the debgno install, end to end:
#   1. installs from the netinst ISO with distro/preseed-test.cfg (no prompts)
#   2. boots the result; a first-boot unit runs debgno-verify.sh to the serial
#      console and powers the VM off
# Logs and VM artifacts land in test/auto/ (gitignored). Needs KVM and OVMF.
#
# Usage: test/auto-install.sh path/to/debian-13.X.Y-amd64-netinst.iso
#
# Serves the repo on 127.0.0.1:8000 (QEMU user networking maps 10.0.2.2 to the
# host's loopback), so run `gro gen` first and stop any other server on 8000.

set -euo pipefail

cd "$(dirname "$0")/.."

ISO=${1:?usage: test/auto-install.sh path/to/debian-13.X.Y-amd64-netinst.iso}
WORK=test/auto
OVMF_CODE=/usr/share/OVMF/OVMF_CODE_4M.fd
OVMF_VARS_TEMPLATE=/usr/share/OVMF/OVMF_VARS_4M.fd
INSTALL_TIMEOUT=${INSTALL_TIMEOUT:-90m}
BOOT_TIMEOUT=${BOOT_TIMEOUT:-15m}

mkdir -p "$WORK"

python3 -m http.server 8000 --bind 127.0.0.1 > "$WORK/http.log" 2>&1 &
HTTP_PID=$!
trap 'kill "$HTTP_PID" 2>/dev/null || true' EXIT

# The installer kernel and initrd come from the ISO so the kernel command line
# can carry the preseed URL (no GRUB editing).
xorriso -osirrox on -indev "$ISO" \
	-extract /install.amd/vmlinuz "$WORK/vmlinuz" \
	-extract /install.amd/initrd.gz "$WORK/initrd.gz" > "$WORK/xorriso.log" 2>&1
chmod u+w "$WORK/vmlinuz" "$WORK/initrd.gz"

# Fresh disk and UEFI variables every run
rm -f "$WORK/disk.qcow2" "$WORK/OVMF_VARS.fd"
qemu-img create -q -f qcow2 "$WORK/disk.qcow2" 20G
cp "$OVMF_VARS_TEMPLATE" "$WORK/OVMF_VARS.fd"

# q35, not QEMU's default i440fx: the installer didn't find the ISO on
# i440fx's IDE CD-ROM ("installation media couldn't be mounted"); q35's SATA works.
QEMU_COMMON=(
	qemu-system-x86_64 -machine q35 -enable-kvm -cpu host -m 4096 -smp 4
	-drive "if=pflash,format=raw,readonly=on,file=$OVMF_CODE"
	-drive "if=pflash,format=raw,file=$WORK/OVMF_VARS.fd"
	-drive "file=$WORK/disk.qcow2,format=qcow2,if=virtio"
	-nic user,model=virtio-net-pci
	-display none -no-reboot
)

# Locale, keymap, and hostname are asked before the preseed is fetched, so they
# go on the command line; priority=critical leaves every other answer to the file.
APPEND="auto=true priority=critical preseed/url=http://10.0.2.2:8000/distro/preseed-test.cfg"
APPEND+=" locale=en_US.UTF-8 keymap=us hostname=debgno-test domain="
APPEND+=" console=ttyS0,115200n8 DEBIAN_FRONTEND=text"

echo "=== Installing (log: $WORK/install.log, timeout $INSTALL_TIMEOUT) ==="
timeout "$INSTALL_TIMEOUT" "${QEMU_COMMON[@]}" \
	-cdrom "$ISO" -kernel "$WORK/vmlinuz" -initrd "$WORK/initrd.gz" -append "$APPEND" \
	-serial "file:$WORK/install.log"

echo "=== Booting the installed system (log: $WORK/boot.log, timeout $BOOT_TIMEOUT) ==="
timeout "$BOOT_TIMEOUT" "${QEMU_COMMON[@]}" -serial "file:$WORK/boot.log"

if ! grep -q 'DEBGNO-TEST-END' "$WORK/boot.log"; then
	echo "FAIL: first-boot verification never finished — see $WORK/boot.log"
	exit 1
fi

# Print the verification section without the terminal noise
sed -n '/DEBGNO-TEST-BEGIN/,/DEBGNO-TEST-END/p' "$WORK/boot.log" | tr -d '\r'

if grep -q 'DEBGNO-VERIFY-EXIT=0' "$WORK/boot.log"; then
	echo "=== PASS ==="
else
	echo "=== FAIL: debgno-verify.sh reported failures ==="
	exit 1
fi
