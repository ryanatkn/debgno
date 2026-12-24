#!/bin/bash
# post-install.sh — Base system setup for Debian 13 minimal GNOME
# Runs inside the target system via preseed late_command (in-target)

set -eu
export DEBIAN_FRONTEND=noninteractive

# Log all output (simple redirect — process substitution breaks in chroot)
exec > /var/log/post-install.log 2>&1

# Show progress on the console (installer screen) while logging full output to file.
# Falls back silently if /dev/console is unavailable.
progress() { echo "debgno: $1" > /dev/console 2>/dev/null || true; echo "=== $1 ==="; }

progress "post-install.sh starting"

# Disable CD-ROM apt source (not accessible inside chroot)
sed -i '/^deb cdrom:/d' /etc/apt/sources.list

# --- 3a. Base packages — Minimal GNOME ---

progress "Installing packages..."

apt-get update

apt-get install -y --no-install-recommends \
    gdm3 \
    gnome-session \
    gnome-control-center \
    nautilus \
    gnome-console \
    gnome-keyring \
    gnome-disk-utility \
    gnome-tweaks \
    network-manager \
    pipewire \
    pipewire-pulse \
    pipewire-alsa \
    wireplumber \
    xdg-desktop-portal-gnome \
    switcheroo-control \
    gnome-text-editor \
    power-profiles-daemon \
    systemd-zram-generator \
    nftables \
    systemd-timesyncd \
    systemd-resolved \
    git \
    curl \
    wget \
    ca-certificates \
    openssh-client \
    libavcodec61

progress "Base packages installed"

# --- 3b. Mozilla APT repo + Firefox ---
# Separated so a Mozilla repo failure doesn't block the desktop install.

progress "Installing Firefox..."

# The block runs as a plain statement with -e lifted around it, not as
# `( ... ) || warn`: bash ignores set -e for everything left of ||, even a
# subshell that sets it again, so any failing step but the last would go unnoticed.
set +e
(
    set -e

    install -d -m 0755 /etc/apt/keyrings

    # Fetch the Mozilla signing key and verify it before it goes in the keyring
    wget -q https://packages.mozilla.org/apt/repo-signing-key.gpg -O /tmp/mozilla-key.gpg

    EXPECTED_HASH="3ecc63922b7795eb23fdc449ff9396f9114cb3cf186d6f5b53ad4cc3ebfbb11f"
    ACTUAL_HASH=$(sha256sum /tmp/mozilla-key.gpg | cut -d' ' -f1)
    if [ "$ACTUAL_HASH" != "$EXPECTED_HASH" ]; then
        echo "ERROR: Mozilla signing key SHA-256 mismatch!"
        echo "  Expected: $EXPECTED_HASH"
        echo "  Got:      $ACTUAL_HASH"
        echo "  The key may have been rotated — update MOZILLA_KEY_HASH in src/config.ts"
        rm -f /tmp/mozilla-key.gpg
        exit 1
    fi
    install -m 0644 /tmp/mozilla-key.gpg /etc/apt/keyrings/packages.mozilla.org.asc
    rm -f /tmp/mozilla-key.gpg

    # Install APT source and pin (fetched by late_command to /tmp/debgno/)
    cp /tmp/debgno/mozilla.sources /etc/apt/sources.list.d/mozilla.sources
    cp /tmp/debgno/mozilla-pin /etc/apt/preferences.d/mozilla

    apt-get update
    apt-get install -y --no-install-recommends firefox

    echo "=== Firefox installed ==="

    # --- 3c. Firefox policies ---

    mkdir -p /etc/firefox/policies
    cp /tmp/debgno/policies.json /etc/firefox/policies/policies.json

    echo "=== Firefox policies installed ==="
)
FIREFOX_STATUS=$?
set -e
if [ "$FIREFOX_STATUS" -ne 0 ]; then
    progress "WARNING: Firefox installation failed. Install manually after boot."
fi

# --- 3d. GRUB timeout ---

cat > /etc/default/grub.d/boot-speed.cfg << 'EOF'
GRUB_TIMEOUT=3
EOF

update-grub

progress "GRUB timeout configured"

# --- 3e. Swap (zram) ---
# systemd-zram-generator creates compressed in-memory swap on boot, but only when
# a config file is present — the package ships no enabled default. This sets
# min(50% RAM, 4GiB) with zstd. Complements the disk swap from the guided recipe.

cat > /etc/systemd/zram-generator.conf << 'EOF'
[zram0]
zram-size = min(ram / 2, 4096)
compression-algorithm = zstd
EOF

progress "zram swap configured"

# --- 3f. Firewall (deny inbound by default) ---

cat > /etc/nftables.conf << 'EOF'
#!/usr/sbin/nft -f
flush ruleset

table inet filter {
    chain input {
        type filter hook input priority filter; policy drop;

        # Drop invalid packets (malformed, out-of-window, etc.)
        ct state invalid drop

        # Allow established/related connections (responses to outbound requests)
        ct state established,related accept

        # Allow loopback (required for desktop apps talking to each other)
        iif "lo" accept

        # Allow ICMP/ICMPv6 (ping, path MTU discovery)
        meta l4proto icmp accept
        meta l4proto ipv6-icmp accept

        # Everything else is dropped by policy
    }

    chain forward {
        type filter hook forward priority filter; policy drop;
    }

    chain output {
        type filter hook output priority filter; policy accept;
    }
}
EOF

systemctl enable nftables

progress "Firewall configured (deny inbound)"

# --- 3g. DNS-over-TLS (system-wide encrypted DNS) ---
# Sends all system DNS queries (apt, curl, wget) to Cloudflare over TLS.
# Domains=~. routes every query to these global servers, so the DHCP-provided
# servers NetworkManager registers on each link are never asked.
# Opportunistic: encrypts when available, falls back to plaintext on restrictive networks.

mkdir -p /etc/systemd/resolved.conf.d
mkdir -p /etc/NetworkManager/conf.d

cat > /etc/systemd/resolved.conf.d/dot.conf << 'EOF'
[Resolve]
DNS=1.1.1.1#cloudflare-dns.com 1.0.0.1#cloudflare-dns.com 2606:4700:4700::1111#cloudflare-dns.com 2606:4700:4700::1001#cloudflare-dns.com
DNSOverTLS=opportunistic
Domains=~.
EOF

cat > /etc/NetworkManager/conf.d/dns.conf << 'EOF'
[main]
dns=systemd-resolved
EOF

ln -sf /run/systemd/resolve/stub-resolv.conf /etc/resolv.conf

systemctl enable systemd-resolved

progress "DNS-over-TLS configured (opportunistic)"

# --- 3h. GNOME defaults ---

mkdir -p /etc/dconf/db/local.d
cat > /etc/dconf/db/local.d/00-debgno << 'EOF'
[org/gnome/desktop/peripherals/touchpad]
disable-while-typing=false
EOF

mkdir -p /etc/dconf/profile
cat > /etc/dconf/profile/user << 'EOF'
user-db:user
system-db:local
EOF

dconf update

# File indexer: nautilus hard-depends on localsearch (packaged in tracker-extract),
# so it can't be left out. Masking its user services stops the indexing; nautilus
# search falls back to its own crawler.
systemctl --global mask localsearch-3.service localsearch-control-3.service localsearch-writeback-3.service

progress "GNOME defaults configured"

# --- 3i. Cleanup ---

apt-get clean
rm -rf /tmp/post-install.sh /tmp/debgno

touch /var/lib/post-install-complete

progress "post-install.sh complete"
