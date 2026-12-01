export const generate_setup_nvidia = (): string => `#!/bin/bash
# debgno-setup-nvidia.sh — Optional NVIDIA open kernel module driver + Wayland configuration
# Run manually after first boot: sudo /usr/local/bin/debgno-setup-nvidia.sh
#
# KNOWN ISSUE: On some hardware (confirmed: RTX 3060 + driver 550.x + kernel 6.12, seen
# with the proprietary kernel module — not yet retested with the open module),
# nvidia-drm.modeset=1 as a kernel parameter causes the system to hang during early
# boot — after LUKS decrypt (if encrypted), before the display manager starts. This is an NVIDIA
# driver timing bug where KMS initializes before the GPU firmware is ready.
#
# If the system hangs after reboot:
#   1. From GRUB, press 'e', change 'ro quiet' to 'rw init=/bin/bash', Ctrl+X
#   2. Enter LUKS passphrase (encrypted installs)
#   3. Run: apt purge 'nvidia-*' && update-initramfs -u && sync && reboot -f
#   4. Re-run this script with --late-modeset to use the systemd workaround
#
# The --late-modeset flag skips the GRUB kernel parameter and instead creates a
# systemd service that reloads nvidia-drm with modeset=1 late in boot. This is
# safer but non-standard. Use it only if the default approach hangs.
#
# Troubleshooting: https://github.com/ryanatkn/debgno/blob/main/docs/testing.md#troubleshooting

set -euo pipefail

LATE_MODESET=false
for arg in "\$@"; do
    case "\$arg" in
        --late-modeset) LATE_MODESET=true ;;
        --help|-h)
            echo "Usage: sudo /usr/local/bin/debgno-setup-nvidia.sh [--late-modeset]"
            echo ""
            echo "Options:"
            echo "  --late-modeset  Use systemd service for nvidia-drm.modeset=1 instead of"
            echo "                  GRUB kernel parameter. Use this if the system hangs on boot"
            echo "                  after a normal install (NVIDIA driver timing bug)."
            exit 0
            ;;
        *) echo "Unknown option: \$arg (try --help)"; exit 1 ;;
    esac
done

# --- 4a. Check prerequisites ---

if [ "\$(id -u)" -ne 0 ]; then
    echo "Error: must run as root (sudo /usr/local/bin/debgno-setup-nvidia.sh)"
    exit 1
fi

if ! wget -q --spider https://deb.debian.org 2>/dev/null; then
    echo "Error: no network connection. Connect via Settings > Wi-Fi, then re-run this script."
    exit 1
fi

export DEBIAN_FRONTEND=noninteractive

echo "=== Installing NVIDIA open kernel module driver ==="

# --- 4b. Install kernel headers + NVIDIA packages ---
# Headers are required for DKMS to build the nvidia kernel module.
#
# linux-headers-amd64 is the metapackage, deliberately not linux-headers-\$(uname -r).
# DKMS rebuilds the module from a hook on the headers package, so headers must track
# each new kernel. Pinning to the kernel running at install time means later kernel
# updates land an image with no module behind it — the old kernel still boots, the new
# one hangs before the display manager, and it recurs on every update.
#
# nvidia-open-kernel-dkms builds NVIDIA's official open-source GPU kernel modules
# (github.com/NVIDIA/open-gpu-kernel-modules) instead of the proprietary module. It
# satisfies nvidia-driver's kernel-module dependency via the nvidia-open-kernel-*
# alternative, so the proprietary nvidia-kernel-dkms is never pulled in. The userspace
# driver (nvidia-driver) is identical either way. The open module auto-pulls
# firmware-nvidia-gsp from non-free-firmware (enabled during the debgno install).
#
# Requires a Turing or newer GPU (RTX 20-series / GTX 16-series and up). Pre-Turing
# cards (GTX 10-series Pascal and older) are NOT supported by the open module — those
# need the proprietary nvidia-kernel-dkms instead.
#
# Intentionally no --no-install-recommends: NVIDIA recommends (nvidia-settings,
# nvidia-persistenced, etc.) are useful for a desktop setup.

apt-get update
apt-get install -y \\
    linux-headers-amd64 \\
    nvidia-driver \\
    nvidia-open-kernel-dkms \\
    nvidia-vaapi-driver \\
    vainfo \\
    nvtop

echo "=== NVIDIA packages installed ==="

# --- 4c. Configure nvidia-drm.modeset=1 ---

if [ "\$LATE_MODESET" = true ]; then
    echo "=== Using late-modeset workaround (systemd service) ==="

    # Remove GRUB param if present from a previous attempt
    rm -f /etc/default/grub.d/nvidia-modeset.cfg
    # Remove modprobe.d config if present (gets baked into initramfs, same hang)
    rm -f /etc/modprobe.d/nvidia-drm-modeset.conf

    cat > /etc/systemd/system/nvidia-modeset-fix.service << 'UNIT'
[Unit]
Description=Reload nvidia-drm with modeset=1
Before=display-manager.service
After=systemd-modules-load.service

[Service]
Type=oneshot
ExecStart=/bin/sh -c "modprobe -r nvidia-drm; modprobe nvidia-drm modeset=1"

[Install]
WantedBy=graphical.target
UNIT
    systemctl enable nvidia-modeset-fix.service

    update-grub
else
    # Remove the late-modeset service if present from a previous --late-modeset run
    if [ -f /etc/systemd/system/nvidia-modeset-fix.service ]; then
        systemctl disable nvidia-modeset-fix.service
        rm -f /etc/systemd/system/nvidia-modeset-fix.service
        systemctl daemon-reload
    fi

    cat > /etc/default/grub.d/nvidia-modeset.cfg << 'EOF'
GRUB_CMDLINE_LINUX="\$GRUB_CMDLINE_LINUX nvidia-drm.modeset=1 nvidia-drm.fbdev=1"
EOF
    update-grub
fi

echo "=== Modeset configured ==="

# --- 4d. Configure kernel modules ---

# Preserve VRAM on suspend/resume (prevents GPU state corruption on wake).
# The driver packages ship /etc/modprobe.d/nvidia-options.conf (an alternatives
# symlink) with this commented out, keyed by the renamed module: nvidia-current-open
# for the open module, nvidia-current for the proprietary one. Uncomment it in
# place; --follow-symlinks edits the target instead of replacing the link.
# The target is a dpkg conffile, so a later driver upgrade may ask about it.
# Verified by the pre-reboot checks below.
if [ -e /etc/modprobe.d/nvidia-options.conf ]; then
    sed -i --follow-symlinks -E 's/^#(options nvidia-current(-open)? NVreg_PreserveVideoMemoryAllocations=1)/\\1/' /etc/modprobe.d/nvidia-options.conf
else
    echo "WARNING: /etc/modprobe.d/nvidia-options.conf not found — PreserveVideoMemoryAllocations not set"
fi

# Nouveau blacklist is managed by the nvidia-driver package via alternatives
# (nvidia-blacklists-nouveau.conf). Verify it's in place rather than creating a duplicate.
if ! grep -q 'blacklist nouveau' /etc/modprobe.d/nvidia-blacklists-nouveau.conf 2>/dev/null; then
    echo "WARNING: nvidia-blacklists-nouveau.conf not found — creating fallback"
    cat > /etc/modprobe.d/blacklist-nouveau.conf << 'EOF'
blacklist nouveau
options nouveau modeset=0
EOF
fi

echo "=== Kernel modules configured ==="

# --- 4e. Enable systemd services (required for GDM Wayland + suspend) ---

systemctl enable nvidia-suspend.service
systemctl enable nvidia-hibernate.service
systemctl enable nvidia-resume.service

echo "=== Systemd services enabled ==="

# --- 4f. Chromium hardware acceleration ---
# Native Wayland + VA-API video decode via nvidia-vaapi-driver.
# Note: chrome://flags/#ignore-gpu-blocklist should also be enabled in the browser.

if [ -d /etc/chromium.d ]; then
    cat > /etc/chromium.d/gpu-accel << 'EOF'
# Native Wayland (avoid XWayland overhead)
export CHROMIUM_FLAGS="\$CHROMIUM_FLAGS --ozone-platform=wayland"

# Hardware video decode via VA-API on NVIDIA
export CHROMIUM_FLAGS="\$CHROMIUM_FLAGS --enable-features=VaapiVideoDecodeLinuxGL"
EOF
    echo "=== Chromium GPU acceleration configured ==="
else
    echo "=== Chromium not installed, skipping GPU config ==="
fi

# --- 4g. Pre-reboot safety checks ---

echo ""
echo "=== Pre-reboot checks ==="

CHECKS_OK=true

# Nouveau blacklisted (by the package's nvidia-blacklists-nouveau.conf or our fallback).
# -R, not -r: the package files are alternatives symlinks, which -r skips.
if grep -Rqs 'blacklist nouveau' /etc/modprobe.d/; then
    echo "  [OK] Nouveau blacklisted"
else
    echo "  [FAIL] Nouveau not blacklisted"
    CHECKS_OK=false
fi

# DKMS module built
if dkms status 2>/dev/null | grep -q 'nvidia.*installed'; then
    echo "  [OK] NVIDIA DKMS module installed"
else
    echo "  [FAIL] NVIDIA DKMS module not found"
    CHECKS_OK=false
fi

# VRAM preserved across suspend
if grep -RqsE '^options nvidia-current(-open)? NVreg_PreserveVideoMemoryAllocations=1' /etc/modprobe.d/; then
    echo "  [OK] PreserveVideoMemoryAllocations enabled"
else
    echo "  [FAIL] PreserveVideoMemoryAllocations not enabled"
    CHECKS_OK=false
fi

# Suspend services
for svc in nvidia-suspend nvidia-hibernate nvidia-resume; do
    if systemctl is-enabled "\$svc" > /dev/null 2>&1; then
        echo "  [OK] \$svc enabled"
    else
        echo "  [FAIL] \$svc not enabled"
        CHECKS_OK=false
    fi
done

# Rebuild initramfs
update-initramfs -u

echo ""

if [ "\$CHECKS_OK" = true ]; then
    echo "=== debgno-setup-nvidia.sh complete ==="
    echo "All checks passed. Reboot to use Wayland with NVIDIA."
    if [ "\$LATE_MODESET" = false ]; then
        echo ""
        echo "If the system hangs after reboot, see the recovery instructions at the"
        echo "top of this script, or re-run with: sudo debgno-setup-nvidia.sh --late-modeset"
    fi
else
    echo "=== WARNING: Some checks failed — review output above before rebooting ==="
fi
`;

export const generate_setup_zap = (): string => `#!/bin/bash
# debgno-setup-zap.sh — Build zap (https://github.com/fuzdev/zap) from source for dev environment provisioning
# Run after first boot: /usr/local/bin/debgno-setup-zap.sh [source-dir]
# Does NOT require root — clones fuz + zap side by side into source-dir
# (default ~/dev) and installs the binary to ~/.zap/bin/

set -euo pipefail

# zap installs to ~/.zap/bin/ — running as root would install to /root/.zap/bin/
if [ "\$(id -u)" -eq 0 ]; then
    echo "Error: do not run as root. Run without sudo: /usr/local/bin/debgno-setup-zap.sh"
    exit 1
fi

SRC_DIR="\${1:-\$HOME/dev}"

# zap builds from source with a Rust toolchain (rustup installs the pinned one),
# which links with the system C compiler
for tool in git cc cargo; do
    if ! command -v "\$tool" > /dev/null 2>&1; then
        echo "Error: \$tool not found."
        echo "zap builds from source: install git and a C toolchain"
        echo "(sudo apt install git build-essential), then Rust via rustup (https://rustup.rs),"
        echo "then re-run. Full instructions: https://github.com/fuzdev/zap/blob/main/docs/install.md"
        exit 1
    fi
done

# Check network connectivity
if ! curl -fsSL --head https://github.com > /dev/null 2>&1; then
    echo "Error: cannot reach github.com. Check your network connection and try again."
    exit 1
fi

echo "=== Building zap from source in \$SRC_DIR ==="

# zap depends on crates from the sibling fuz repo, resolved by relative path
mkdir -p "\$SRC_DIR"
for repo in fuz zap; do
    if [ -e "\$SRC_DIR/\$repo/.git" ]; then
        echo "Using existing checkout (not updated): \$SRC_DIR/\$repo"
    else
        git clone "https://github.com/fuzdev/\$repo" "\$SRC_DIR/\$repo"
    fi
done

(cd "\$SRC_DIR/zap" && cargo xtask install)

echo "=== zap installed to ~/.zap/bin/zap ==="
echo ""
echo "Add ~/.zap/bin to your PATH, then build gro (it evaluates zap configs):"
echo "  https://github.com/fuzdev/zap/blob/main/docs/install.md#getting-gro"
echo ""
echo "Run your zap config to provision your dev environment:"
echo "  zap apply <your-config>.ts          # preview (dry run)"
echo "  zap apply <your-config>.ts --wetrun # execute"
`;
