# Testing

## Prerequisites

- QEMU/KVM with OVMF (UEFI firmware)
- Debian 13 (Trixie) **stable** netinst ISO — download from https://www.debian.org/distrib/netinst
  - **Do NOT use the testing/weekly ISO** — testing is now Forky (Debian 14) which will cause package conflicts
- For NVIDIA testing: real hardware or GPU passthrough

## Testing Strategy

Install uses `--no-install-recommends` so every package is an explicit choice. Testing verifies both that everything works **and** that nothing unwanted snuck in.

1. **QEMU test** — run installer, verify boot, run package audit
2. **Fix missing functionality** — if something is broken (e.g., no trash support, no thumbnails), identify which missing recommend is needed, add it to `PACKAGES` in `src/config.ts`, re-test
3. **Fix unwanted packages** — if the audit finds unexpected packages, investigate why they were pulled in and whether they can be avoided
4. **Repeat** until the package list is clean and the desktop is functional
5. **Hardware test** — real machines (ThinkPad, NVIDIA desktop/laptop)

## Automated Install (QEMU/KVM)

`test/auto-install.sh` runs a full install with no prompts, then boots the result and
runs `debgno-verify.sh` inside it:

```bash
gro gen
test/auto-install.sh /path/to/debian-13.X.Y-amd64-netinst.iso
```

It serves the repo on `127.0.0.1:8000`, boots the installer kernel from the ISO with
`distro/preseed-test.cfg` (the local preseed plus answers for every prompt: unencrypted
LVM on `/dev/vda`, user `tester` / password `debgno-test`), and installs a first-boot
unit that writes the verification output to the serial console and powers off. It
prints that output and ends with PASS or FAIL. Logs (`install.log`, `boot.log`) and
the VM disk land in `test/auto/` (gitignored); the disk is recreated each run.

It doesn't cover what needs a person: the partitioning menu and its default, an
encrypted install (the passphrase prompt at boot), the desktop checklists below.
Boot the leftover disk for a look:

```bash
qemu-system-x86_64 -machine q35 -enable-kvm -cpu host -m 4096 -smp 4 \
    -drive if=pflash,format=raw,readonly=on,file=/usr/share/OVMF/OVMF_CODE_4M.fd \
    -drive if=pflash,format=raw,file=test/auto/OVMF_VARS.fd \
    -drive file=test/auto/disk.qcow2,format=qcow2,if=virtio
```

(The first-boot unit powers off again after verifying; it's a test-only unit, so
disable it first if you want to stay: `sudo systemctl disable debgno-test-verify`.)

## Base Install (QEMU/KVM)

Interactive install, the way a user runs it.

### Setup

Run from the project root; the VM artifacts live in `test/` (gitignored, see `test/CLAUDE.md`).

```bash
# Create VM disk (20G sparse, only uses space as needed)
qemu-img create -f qcow2 test/debian-test.qcow2 20G

# Copy writable UEFI vars (each VM needs its own copy)
cp /usr/share/OVMF/OVMF_VARS_4M.fd test/OVMF_VARS.fd

# Serve project files locally (keep running in a separate terminal)
python3 -m http.server 8000

# Boot installer with SSH port forwarding (host:2222 → guest:22)
qemu-system-x86_64 \
    -machine q35 \
    -enable-kvm \
    -m 4G \
    -cpu host \
    -drive if=pflash,format=raw,readonly=on,file=/usr/share/OVMF/OVMF_CODE_4M.fd \
    -drive if=pflash,format=raw,file=test/OVMF_VARS.fd \
    -drive file=test/debian-test.qcow2,format=qcow2 \
    -cdrom /path/to/debian-13.X.Y-amd64-netinst.iso \
    -nic user,hostfwd=tcp::2222-:22
```

> **Note:** `-machine q35` matters: on QEMU's default i440fx machine the installer didn't find the ISO on the IDE CD-ROM ("installation media couldn't be mounted"). The pflash approach (vs `-bios`) is required for UEFI variable persistence, which GRUB EFI installation needs. The OVMF_VARS.fd copy is per-VM and writable. SSH forwarding enables `ssh -p 2222 user@localhost` for copy-paste access to the guest.

At the GRUB menu: select Install, press `e`, append to the `linux` line:

```
auto=true priority=high preseed/url=http://10.0.2.2:8000/distro/preseed-local.cfg
```

Then `Ctrl+X` to boot. The installer prompts for locale, timezone, keyboard,
hostname, username, password, partitioning method (default unencrypted LVM) and disk,
and a LUKS passphrase if encrypted LVM was chosen — everything else is preseeded.
Test both the default and encrypted LVM.

### Local Testing (without pushing to GitHub)

The setup above uses `preseed-local.cfg`, which rewrites all GitHub raw URLs to
`http://10.0.2.2:8000/` (QEMU's address for the host). The HTTP server serves
files directly from the project directory, so edits are picked up immediately.

`preseed-local.cfg` is generated automatically by `gro gen` alongside the production
`preseed.cfg`. Both share the same SHA256 hashes since the downloaded files are identical.

### SSH Access (optional)

SSH is not installed by default. To enable copy-paste access from the host:

```bash
# In the VM
sudo apt install openssh-server

# The firewall blocks inbound by default — add an SSH rule (lost on reboot;
# see docs/security.md to make it permanent)
sudo nft add rule inet filter input tcp dport 22 accept

# From the host
ssh -p 2222 user@localhost
```

### Checklist

- [ ] Installer boots in UEFI mode
- [ ] Preseed URL is accepted
- [ ] Prompted for: locale, timezone, keyboard, hostname, username, password, partitioning method (defaults to LVM, unencrypted), disk, LUKS passphrase (encrypted LVM only)
- [ ] Installation completes without errors
- [ ] System boots to GDM login screen
- [ ] GNOME Wayland session available (check gear icon at login)
- [ ] Desktop loads successfully

### Verify Packages

```bash
# Should be installed
dpkg -l | grep -E '^ii.*(gdm3|gnome-session|gnome-shell|nautilus|gnome-console|gnome-text-editor)'

# Audio stack should be installed
dpkg -l | grep -E '^ii.*(pipewire|pipewire-pulse|wireplumber)'

# Wayland integration
dpkg -l | grep -E '^ii.*(xdg-desktop-portal-gnome|switcheroo-control)'

# Security packages should be installed
dpkg -l | grep -E '^ii.*nftables'

# Should NOT be installed
dpkg -l | grep -E '^ii.*(gnome-software|snapd|flatpak|gnome-calendar|gnome-weather)'
```

### Package Audit

Every package on the system should be intentional. Run the full audit after install to catch anything unwanted that was pulled in as a dependency.

#### Step 1: Capture full package list

```bash
# All installed packages, sorted by name
dpkg-query -W -f='${Package}\n' | sort > /tmp/installed-packages.txt
wc -l /tmp/installed-packages.txt
```

#### Step 2: Check for known unwanted packages

`sudo debgno-verify.sh` checks the blocklist (`UNWANTED_PACKAGES` in `src/config.ts`)
in its "Unwanted Packages" section, and that the file indexer's services are masked.

#### Step 3: Review GNOME-related packages

```bash
# Show all GNOME packages — review each one
dpkg -l | grep -E '^ii' | grep -i gnome
```

Checklist for this output:
- [ ] No gnome-software or gnome-packagekit
- [ ] No gnome-remote-desktop
- [ ] No gnome-calendar, gnome-weather, gnome-maps, gnome-contacts
- [ ] No gnome-music, gnome-photos, totem/showtime
- [ ] No orca (screen reader — large dependency tree)
- [ ] No evolution (email client)
- [ ] localsearch (file indexer — CPU/battery hog) not running: `systemctl --user status localsearch-3` shows masked
- [ ] No rygel (media server)
- [ ] No gnome-user-share (WebDAV sharing)
- [ ] No cheese/snapshot (webcam)
- [ ] Every gnome-* package present is accounted for in `PACKAGES` or as a dependency of one

#### Step 4: Review all non-library packages

```bash
# Non-lib packages are the user-facing ones — easier to audit
dpkg-query -W -f='${Package}\n' | grep -v '^lib' | sort
```

- [ ] Review this list — every entry should be either a base system package, an explicit install from `PACKAGES`, or a necessary dependency of one

#### Step 5: Check for listening services

```bash
# Nothing unexpected should be listening (TCP) or bound (UDP)
sudo ss -tulnp
```

- [ ] Only expected services (GDM, possibly NetworkManager's DNS) are listening
- [ ] No remote desktop, file sharing, or media server ports

#### Step 6: Save audit snapshot

```bash
# Save for comparison after future changes
cp /tmp/installed-packages.txt ~/package-audit-$(date +%Y%m%d).txt
```

### Verify Audio

```bash
# PipeWire should be running
systemctl --user status pipewire pipewire-pulse wireplumber

# Test audio output (if speakers/headphones connected)
speaker-test -c 2 -t wav -l 1
```

### Verify Firefox

```bash
# Check version (should be mainline, not ESR)
firefox --version

# Check policies are applied
# Open Firefox, navigate to about:policies
# Should show: DisableTelemetry, DisablePocket, DNSOverHTTPS, SearchEngines, AIControls, etc.

# Default search engine should be DuckDuckGo (Settings -> Search); no Google/Amazon/Bing/eBay/Perplexity (Wikipedia kept)

# Check the new tab page (open a new tab)
# Should show: search and shortcuts (3 rows) plus bookmarks (up to 4 rows) under Recent activity
# Off by default but user-toggleable: widgets (lists/timer), "Support Firefox" messages
# Force-disabled (locked): weather, sponsored shortcuts, sponsored stories, recommended stories (Pocket)
# Recent activity shows bookmarks only — no visited pages or downloads
```

### Verify Security

```bash
# nftables installed
dpkg -l | grep -E '^ii.*nftables'

# Mozilla signing key integrity
sha256sum /etc/apt/keyrings/packages.mozilla.org.asc
# Should match: 3ecc63922b7795eb23fdc449ff9396f9114cb3cf186d6f5b53ad4cc3ebfbb11f
```

### Verify Encryption (encrypted LVM installs)

```bash
# Should show LUKS volume
lsblk -f | grep crypto_LUKS
```

### Functional Smoke Tests

These catch missing recommends that `--no-install-recommends` may have skipped. If any fail, identify the missing package and add it to `PACKAGES`.

**Nautilus:**
- [ ] Open file manager
- [ ] Trash works (delete a file, check Trash in sidebar)
- [ ] USB drive mounts when plugged in
- [ ] Can browse network locations (sidebar > Other Locations)
- [ ] Thumbnails appear for images
- [ ] Search finds files by name (the indexer is masked, so this is nautilus's own crawler)

**GNOME Settings:**
- [ ] Opens without errors
- [ ] Wi-Fi panel shows networks (if WiFi hardware present)
- [ ] Display settings work (resolution, scaling)
- [ ] Power panel shows power mode selector (power-profiles-daemon)
- [ ] Users panel loads

**Screen sharing (Wayland portals):**
- [ ] Open Firefox, go to a WebRTC test page (e.g., `https://webrtc.github.io/samples/src/content/getusermedia/gum/`)
- [ ] Camera/mic permission prompt appears
- [ ] Screen sharing prompt works (portal dialog, not just a blank selector)

**General desktop:**
- [ ] Notifications work (try `notify-send "test"` from terminal — may need `libnotify-bin`)
- [ ] Screenshot works (Print Screen key)
- [ ] Night Light toggle works in Settings > Display
- [ ] Suspend and resume work (close lid or `systemctl suspend`)
- [ ] Logout and re-login work
- [ ] GNOME text editor opens files

### Automated Verification

Run `debgno-verify.sh` (installed to `/usr/local/bin/` during install):

```bash
sudo debgno-verify.sh
```

Should report all passed, 0 failed.

### Post-Install Check Verification

- [ ] `/var/lib/post-install-complete` exists
- [ ] `/var/log/post-install.log` exists and shows no errors
- [ ] `sudo apt-get update` runs clean after first boot (sqv signature warnings about "Not live until" are a benign clock skew issue — NTP corrects this on first boot; re-run if you see them)

## NVIDIA Testing (Real Hardware)

Requires actual NVIDIA GPU. Cannot be fully tested in VM without GPU passthrough.

### After Base Install

1. Boot into the base system (uses nouveau)
2. Verify desktop works with nouveau
3. Run NVIDIA setup:
   ```bash
   sudo debgno-setup-nvidia.sh
   ```
4. Reboot
5. If system hangs after LUKS decrypt (or early boot, unencrypted), recover and re-run with `--late-modeset`:
   ```bash
   # Recovery: from GRUB, press 'e', change 'ro quiet' to 'rw init=/bin/bash', Ctrl+X
   apt purge 'nvidia-*' && update-initramfs -u && sync && reboot -f
   # After reboot, re-run:
   sudo debgno-setup-nvidia.sh --late-modeset
   ```

### Checklist

- [ ] debgno-setup-nvidia.sh completes without errors
- [ ] Pre-reboot checks all pass (printed by script)
- [ ] System reboots successfully
- [ ] GDM offers "GNOME on Wayland" session (not just Xorg)
- [ ] NVIDIA driver loaded:
  ```bash
  nvidia-smi
  lsmod | grep nvidia
  ```
- [ ] VRAM preserved across suspend:
  ```bash
  grep PreserveVideoMemoryAllocations /proc/driver/nvidia/params  # should show 1
  ```
- [ ] Nouveau blacklisted:
  ```bash
  lsmod | grep nouveau  # should return nothing
  ```
- [ ] VA-API working (hardware video decode):
  ```bash
  vainfo  # should show NVDEC driver with decode entrypoints
  ```
- [ ] Suspend/resume works (close lid or `systemctl suspend`)
- [ ] Graphics performance reasonable (no obvious stuttering)
- [ ] Chromium GPU acceleration (if installed):
  - `chrome://gpu` shows "Video Decode: Hardware accelerated"
  - GL_RENDERER shows NVIDIA

### Troubleshooting

If the system **hangs after reboot** (after LUKS decrypt or early boot, before login screen):
this is a known NVIDIA driver timing bug with `nvidia-drm.modeset=1` as a kernel
parameter. Recover and re-run with `--late-modeset` (see step 5 above).

If GDM only offers Xorg:

```bash
# Check modeset is enabled
cat /sys/module/nvidia_drm/parameters/modeset
# Should show: Y

# Check PreserveVideoMemoryAllocations
cat /proc/driver/nvidia/params | grep PreserveVideoMemoryAllocations
# Should show: PreserveVideoMemoryAllocations: 1

# Check systemd services
systemctl status nvidia-suspend nvidia-hibernate nvidia-resume
```

## Hardware Matrix

| GPU | Expected Result |
|-----|-----------------|
| Intel (integrated) | Works with base install (mesa) |
| AMD (integrated/discrete) | Works with base install (mesa/amdgpu) |
| NVIDIA (nouveau) | Works with base install, no acceleration |
| NVIDIA (open kernel module) | Requires debgno-setup-nvidia.sh (Turing+), full Wayland support |

### Target Test Machines

| Machine | GPU | Driver | Status | Notes |
|---------|-----|--------|--------|-------|
| ThinkPad L14 (2023) | Ryzen 5 PRO 7530U + Radeon 520 | mesa/amdgpu | Untested | All-AMD, no NVIDIA setup needed |
| NVIDIA desktop | RTX 3060 (GA106 Ampere) | nvidia 550.163.01 | **Tested 2026-04-06** (proprietary module) | Requires `--late-modeset` (timing bug). Full Wayland + VA-API + Chromium HW decode working. Not yet retested since the switch to the open module (`nvidia-open-kernel-dkms`). |
| NVIDIA laptop | Intel iGPU + NVIDIA dGPU | mesa (Intel) + nvidia-driver | Untested | Hybrid/Optimus — tests switcheroo offload |
