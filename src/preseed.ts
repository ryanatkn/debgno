import { DOWNLOAD_FILES, POST_INSTALL_LOG, type FileHashes } from './config.ts';

export interface PreseedConfig {
	/** The file's name under `base_url`, for its usage comment. */
	name: string;
	base_url: string;
	hashes: FileHashes;
	/**
	 * Generate the unattended QEMU test variant: answers every prompt (wiping
	 * `/dev/vda`, with a known password) and installs a first-boot unit that runs
	 * `debgno-verify.sh` to the serial console, then powers off. Never for real hardware.
	 */
	test?: boolean;
}

// First-boot unit for the test variant. Output goes to the serial console, which
// `test/auto-install.sh` captures; the VM powers off when it's done.
const TEST_VERIFY_UNIT = [
	'[Unit]',
	'Description=debgno test: verify on first boot, then power off',
	'After=graphical.target',
	'[Service]',
	'Type=oneshot',
	`ExecStart=/bin/sh -c "sleep 20; { echo DEBGNO-TEST-BEGIN; /usr/local/bin/debgno-verify.sh; echo DEBGNO-VERIFY-EXIT=$$?; systemctl is-active gdm; systemctl --failed --no-legend; resolvectl status; resolvectl query debian.org; tail -n 30 ${POST_INSTALL_LOG}; echo DEBGNO-TEST-END; } > /dev/ttyS0 2>&1; systemctl poweroff"`,
	'[Install]',
	'WantedBy=graphical.target'
];

const generate_late_command = (config: PreseedConfig): string => {
	// Collect unique parent directories that need to be created.
	const dirs = [
		...new Set(
			DOWNLOAD_FILES.map((f) => f.dest.replace(/\/[^/]+$/, '')).filter(
				(d) => d !== '/target/tmp' && d !== '/target/usr/local/bin'
			)
		)
	];
	const mkdirs = dirs.map((d) => `    mkdir -p ${d};`).join(' \\\n');

	// Generate wget + sha256sum for each file.
	const downloads = DOWNLOAD_FILES.map(
		(f) =>
			`    wget -O ${f.dest} ${config.base_url}/${f.name} || { echo "FATAL: failed to download ${f.name}"; exit 1; }; \\\n` +
			`    echo "${config.hashes[f.name]}  ${f.dest}" | sha256sum -c - || { echo "FATAL: SHA256 mismatch for ${f.name}"; exit 1; };`
	).join(' \\\n');

	// chmod +x for executable files.
	const executables = DOWNLOAD_FILES.filter((f) => f.executable)
		.map((f) => f.dest)
		.join(' ');

	const parts = ['    set -e;'];
	if (mkdirs) parts.push(mkdirs);
	parts.push(downloads);
	parts.push(`    chmod +x ${executables};`);
	parts.push(
		config.test ? '    in-target /tmp/post-install.sh;' : '    in-target /tmp/post-install.sh'
	);
	if (config.test) {
		const unit = TEST_VERIFY_UNIT.map((line) => `'${line}'`).join(' ');
		parts.push(
			`    printf '%s\\n' ${unit} > /target/etc/systemd/system/debgno-test-verify.service;`,
			'    in-target systemctl enable debgno-test-verify.service'
		);
	}
	return parts.join(' \\\n');
};

export const generate_preseed = (
	config: PreseedConfig
): string => `# ${config.name} — Debian 13 (Trixie) minimal GNOME installer
#
# Usage: Boot netinst ISO, press 'e' at GRUB, add to linux line:
#   auto=true priority=high preseed/url=${config.base_url}/${config.name}
#
# Priority 'high' (not 'critical') ensures locale/timezone/keyboard prompts appear.

# --- Locale, timezone, keyboard: prompt user ---
# (left unpreseeded so installer prompts)

# --- Network ---
d-i netcfg/choose_interface select auto
# Hostname: prompt user (no default preseeded)

# --- Mirror ---
d-i mirror/country string manual
d-i mirror/http/hostname string deb.debian.org
d-i mirror/http/directory string /debian
d-i mirror/http/proxy string
d-i mirror/suite string trixie

# --- Archive areas ---
d-i apt-setup/non-free-firmware boolean true
d-i apt-setup/non-free boolean true
d-i apt-setup/contrib boolean true

# --- Account: no root, prompt for user ---
d-i passwd/root-login boolean false
# Username and password: prompt user (no defaults preseeded)

# --- Partitioning: guided, full disk, user picks the method ---
# The partitioning-method menu is still shown, defaulting to unencrypted LVM:
# "seen false" turns the preseeded value into the default instead of the answer.
# Encrypted LVM, plain partitions, and manual stay one selection away. (Values are
# partman's "<plugin dir>__________<method>" keys; partman-auto/method would skip the menu.)
d-i partman-auto/init_automatically_partition select 60some_device_lvm__________lvm
d-i partman-auto/init_automatically_partition seen false
d-i partman-lvm/device_remove_lvm boolean true
d-i partman-md/device_remove_md boolean true
d-i partman-lvm/confirm boolean true
d-i partman-lvm/confirm_nooverwrite boolean true
d-i partman-auto-lvm/guided_size string max
d-i partman-auto/choose_recipe select atomic
d-i partman-partitioning/confirm_write_new_label boolean true
d-i partman/choose_partition select finish
d-i partman/confirm boolean true
d-i partman/confirm_nooverwrite boolean true
# Skip the pre-encryption pass that overwrites the whole disk with random data:
# it can take hours on a large disk. Trade-off in docs/security.md.
d-i partman-auto-crypto/erase_disks boolean false
# Disk selection: unpreseeded — always asked (critical priority), even with one disk;
# the boot USB isn't offered. The confirmations above are preseeded, so the chosen
# disk is written without another "are you sure" prompt.

# --- Package selection: minimal ---
# Empty multiselect deselects every task (including "standard system utilities"),
# and pkgsel/include adds nothing — post-install.sh installs the explicit package
# set instead, so nothing sneaks in via tasksel.
tasksel tasksel/first multiselect
d-i pkgsel/include string
d-i pkgsel/upgrade select full-upgrade
popularity-contest popularity-contest/participate boolean false

# --- Bootloader ---
d-i grub-installer/only_debian boolean true
d-i grub-installer/bootdev string default

# --- late_command: fetch and run post-install ---
# SHA256 hashes are computed at generation time and baked in for integrity verification.
# Download manifest is defined in DOWNLOAD_FILES (src/config.ts).
d-i preseed/late_command string \\
${generate_late_command(config)}

# --- Finish ---
d-i finish-install/reboot_in_progress note
${config.test ? TEST_ANSWERS : ''}`;

// Appended to the test variant: later preseed lines override earlier ones.
// Locale, keymap, and hostname are asked before the preseed loads, so
// test/auto-install.sh also passes them on the kernel command line.
const TEST_ANSWERS = `
# --- Test automation (preseed-test.cfg only) ---
# Answers every prompt so QEMU installs run unattended (test/auto-install.sh).
# NEVER use on real hardware: it wipes /dev/vda without asking and sets a known password.
d-i debian-installer/locale string en_US.UTF-8
d-i keyboard-configuration/xkb-keymap select us
d-i time/zone string UTC
d-i clock-setup/utc boolean true
d-i netcfg/get_hostname string debgno-test
d-i netcfg/get_domain string
d-i passwd/user-fullname string debgno tester
d-i passwd/username string tester
d-i passwd/user-password password debgno-test
d-i passwd/user-password-again password debgno-test
d-i user-setup/allow-password-weak boolean true
d-i partman-auto/method string lvm
d-i partman-auto/disk string /dev/vda
d-i grub-installer/force-efi-extra-removable boolean true
`;
