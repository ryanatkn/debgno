# debgno

> minimal Debian 13 desktop with GNOME and Wayland

- every package is an explicit choice

## Architecture

All installer files are generated from TypeScript source: `src/distro.gen.ts` writes everything in
`distro/` (committed, do not edit directly). The shared constants (paths, package lists, the Mozilla
key hash, the GRUB timeout) and `DOWNLOAD_FILES`, the manifest of files downloaded during install,
live in `src/config.ts`.

**SHA256 integrity**: `distro.gen.ts` computes hashes of all files in `DOWNLOAD_FILES` and bakes
them into preseed.cfg's late_command. Each downloaded file is verified before execution. If a hash
doesn't match, the install aborts.

## Install Flow

The Debian installer (d-i) loads preseed.cfg, which answers installer questions and defines a
`late_command` that runs after packages are installed but before first boot.

```
1. User boots netinst ISO, enters preseed URL at GRUB
2. d-i loads preseed.cfg, runs automated install
3. late_command executes (installer environment, NOT the target system):
   a. wget downloads all files in DOWNLOAD_FILES manifest
   b. Each file is SHA256-verified against hashes baked into preseed.cfg
   c. `in-target /tmp/post-install.sh` runs post-install inside the target chroot
4. post-install.sh (inside chroot):
   a. Installs GNOME, audio, security packages
   b. Sets up Mozilla APT repo + Firefox (soft failure — doesn't block install)
   c. Configures firewall, DNS-over-TLS, zram swap, GRUB timeout, GNOME defaults, masks the file indexer
   d. Writes /var/lib/post-install-complete marker
5. First boot → GDM login → GNOME Wayland session
```

**Three preseed variants**: `preseed.cfg` (production, GitHub URLs), `preseed-local.cfg`
(testing, 10.0.2.2:8000 URLs), and `preseed-test.cfg` (local URLs plus answers for every
prompt and a first-boot verify unit, for `test/auto-install.sh`). All come from the same
`preseed.ts`. The downloaded files and their hashes are identical. Never use `preseed-test.cfg` on
real hardware: it wipes `/dev/vda` without asking and sets a known password.

**Key distinction**: `late_command` runs in the installer environment where files are at
`/target/...`. `in-target` runs commands inside the chroot where `/target` becomes `/`.
Files downloaded to `/target/tmp/` are accessible as `/tmp/` inside `in-target`.

## Shell Scripting Constraints

`post-install.sh` runs inside the Debian installer chroot (`in-target`), which has limitations:

- **No `pipefail`** — triggers [Debian bug #969949](https://bugs-devel.debian.org/969949) with ucf. Use `set -eu` only.
- **No process substitution** — `exec > >(tee ...)` breaks in chroot. Use simple `exec >` redirect.
- **No CD-ROM apt source** — must `sed` remove before `apt-get update` (not accessible in chroot).
- **DEBIAN_FRONTEND=noninteractive** — required to prevent interactive prompts during `apt-get install`.
- **Busybox utilities in `late_command`** — the d-i environment outside the chroot uses busybox, not GNU coreutils. Use short flags only (e.g., `sha256sum -c -` not `sha256sum -c --quiet -`). Inside the chroot, the target's GNU tools are available.

**Post-boot scripts** (`debgno-setup-nvidia.sh`, `debgno-setup-zap.sh`, `debgno-verify.sh`) run on the fully installed system, not
in the chroot, so they can use `set -euo pipefail` and other bash features safely. The setup scripts
do; `debgno-verify.sh` uses `set -u` only, so one failed check doesn't stop the rest.

## Workflow

1. Edit source files in `src/`
2. Run `gro gen` to regenerate all output files
3. Run `gro check`, the gate: it typechecks `src/`, checks its formatting, and fails when `distro/`
   doesn't match `src/`. The repo has no unit tests, and the gate doesn't run the installer;
   `test/auto-install.sh` does (see Testing).
4. Commit both source and generated output

**Never edit generated files directly** — changes will be overwritten by `gro gen`.

## Security

See ./docs/security.md for the full security overview including:

- SHA256 integrity verification
- Default deny-inbound firewall (nftables)
- Firefox hardening policies (uBlock Origin, AI disabled, telemetry disabled, DoH)
- Known limitations (bootstrap problem, GitHub trust anchor)

**Firefox policies** are generated from `src/mozilla.ts`. The `Preferences` section uses
two formats: `{Value, Status: 'locked'}` for prefs that must stay as set, such as security-relevant
prefs that shouldn't be re-enabled by updates, sponsored content, and the new tab weather (where
`Status: 'default'` doesn't stick), and `{Value, Status: 'default'}` for personal preferences the
user may want to change.

## Minimal GNOME Design

The install avoids `gnome-core` (which pulls gnome-software, calendar, weather, maps, and other
unwanted apps) and instead installs individual packages with `--no-install-recommends`. This means
every package on the system is an explicit choice — nothing sneaks in as a recommend, except through
the Firefox step, which runs `apt-get install` without the flag.

The trade-off: `--no-install-recommends` can skip packages needed for full functionality. The
approach is to start minimal, test, and add back specific missing recommends as explicit installs.
Hard dependencies still come in: nautilus depends on `gvfs-backends` and on the `localsearch` file
indexer, so the indexer is installed and its user services are masked instead (`MASKED_USER_UNITS`).

To add a package: add it to `PACKAGES` in `src/config.ts` and run `gro gen`. `post-install.sh`
installs it and `debgno-verify.sh` checks it. `UNWANTED_PACKAGES` in the same file is the blocklist
`debgno-verify.sh` checks.

## Key Decisions

- **UEFI only** — no BIOS support
- **Secure Boot disabled for NVIDIA** — the modules aren't signed with a key the firmware trusts (Intel/AMD work with Secure Boot enabled)
- **Trixie (Debian 13, stable release)** — gets security updates, 5-year support
- **Base install = mesa/nouveau** — works on Intel/AMD/NVIDIA
- **NVIDIA open kernel module = optional** — user runs `debgno-setup-nvidia.sh` after first boot (installs `nvidia-open-kernel-dkms`; Turing or newer GPUs only)
- **Dev environment = optional** — user runs `debgno-setup-zap.sh` to build [zap](https://zap.fuz.dev) from source (`fuzdev/zap`, beside `fuzdev/fuz`), then builds `gro` and runs their own zap config
- **Network fetch** — scripts fetched via wget from GitHub raw URLs with SHA256 verification
- **Firewall on by default** — nftables deny-inbound, allow established/related + loopback + ICMP

## Testing

See ./docs/testing.md for the full testing guide including QEMU setup,
checklists, package audit, NVIDIA testing, and hardware matrix. QEMU artifacts
(disk image, UEFI vars) live in `test/`. Use the Trixie **stable** netinst ISO (not
testing/weekly — that's Forky/Debian 14).

**Automated**: `gro gen && test/auto-install.sh path/to/netinst.iso` — unattended install,
then `debgno-verify.sh` on first boot; prints PASS/FAIL.

**Interactive**: follow § Base Install in ./docs/testing.md. Edits to `src/` are picked up after
`gro gen` — the HTTP server serves directly from the project directory.

## References

- [Debian Preseed Docs](https://www.debian.org/releases/trixie/amd64/apbs05.en.html)
- [Mozilla Policy Templates](https://mozilla.github.io/policy-templates/)
- [Mozilla APT Install Guide](https://support.mozilla.org/en-US/kb/install-firefox-linux)
- [Debian Wiki - NVIDIA](https://wiki.debian.org/NvidiaGraphicsDrivers)
- [Debian Wiki - Gnome](https://wiki.debian.org/Gnome)
