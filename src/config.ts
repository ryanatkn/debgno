export const BASE_URL = 'https://raw.githubusercontent.com/ryanatkn/debgno/main/distro';
export const LOCAL_URL = 'http://10.0.2.2:8000/distro';
export const MOZILLA_KEY_HASH = '3ecc63922b7795eb23fdc449ff9396f9114cb3cf186d6f5b53ad4cc3ebfbb11f';
export const GRUB_TIMEOUT = 3;

// Packages explicitly installed during post-install.
export const PACKAGES = [
	'gdm3',
	'gnome-session',
	'gnome-control-center',
	'nautilus',
	'gnome-console',
	'gnome-keyring',
	'gnome-disk-utility',
	'gnome-tweaks',
	'network-manager',
	'pipewire',
	'pipewire-pulse',
	'pipewire-alsa',
	'wireplumber',
	'xdg-desktop-portal-gnome',
	'switcheroo-control',
	'gnome-text-editor',
	'power-profiles-daemon',
	'systemd-zram-generator',
	'nftables',
	'systemd-timesyncd',
	'systemd-resolved',
	'git',
	'curl',
	'wget',
	'ca-certificates',
	'openssh-client',
	// what Firefox recommends, for H.264 and AAC; a new Debian release changes the number
	'libavcodec61'
];

// Expected dependencies not explicitly installed but verified.
export const VERIFY_EXTRA_PACKAGES = ['gnome-shell'];

// Packages that should never be present.
export const UNWANTED_PACKAGES = [
	'gnome-software',
	'gnome-packagekit',
	'gnome-calendar',
	'gnome-weather',
	'gnome-maps',
	'gnome-contacts',
	'gnome-music',
	'gnome-photos',
	'totem',
	'showtime',
	'shotwell',
	'cheese',
	'gnome-snapshot',
	'gnome-remote-desktop',
	'gnome-user-share',
	'rygel',
	'orca',
	'evolution',
	'flatpak',
	'snapd'
];

// User services masked for every user. The localsearch file indexer can't be left
// uninstalled (nautilus hard-depends on it), so its services are masked instead.
export const MASKED_USER_UNITS = [
	'localsearch-3.service',
	'localsearch-control-3.service',
	'localsearch-writeback-3.service'
];

// Staging directory for files fetched by late_command (used by post-install.sh, cleaned up after).
export const STAGING_DIR = '/tmp/debgno';

// Paths shared between post-install and verify.
export const POST_INSTALL_LOG = '/var/log/post-install.log';
export const POST_INSTALL_MARKER = '/var/lib/post-install-complete';
export const MOZILLA_KEY_PATH = '/etc/apt/keyrings/packages.mozilla.org.asc';
export const FIREFOX_POLICIES_PATH = '/etc/firefox/policies/policies.json';
export const GRUB_CONFIG_PATH = '/etc/default/grub.d/boot-speed.cfg';
export const ZRAM_CONFIG_PATH = '/etc/systemd/zram-generator.conf';
export const DOT_CONFIG_PATH = '/etc/systemd/resolved.conf.d/dot.conf';

export const to_dir = (path: string): string => path.slice(0, path.lastIndexOf('/'));

// Files downloaded during install via late_command.
// Each is wget'd, SHA256-verified, and placed at dest on /target.
export interface DownloadFile {
	name: string;
	dest: string;
	executable: boolean;
}

export const DOWNLOAD_FILES: Array<DownloadFile> = [
	{ name: 'post-install.sh', dest: '/target/tmp/post-install.sh', executable: true },
	{
		name: 'debgno-setup-nvidia.sh',
		dest: '/target/usr/local/bin/debgno-setup-nvidia.sh',
		executable: true
	},
	{
		name: 'debgno-setup-zap.sh',
		dest: '/target/usr/local/bin/debgno-setup-zap.sh',
		executable: true
	},
	{ name: 'debgno-verify.sh', dest: '/target/usr/local/bin/debgno-verify.sh', executable: true },
	{ name: 'mozilla.sources', dest: `/target${STAGING_DIR}/mozilla.sources`, executable: false },
	{ name: 'mozilla-pin', dest: `/target${STAGING_DIR}/mozilla-pin`, executable: false },
	{ name: 'policies.json', dest: `/target${STAGING_DIR}/policies.json`, executable: false }
];

export type FileHashes = Record<string, string>;
