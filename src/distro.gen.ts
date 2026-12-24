import type { Gen } from '@fuzdev/gro';
import { hash_sha256 } from '@fuzdev/fuz_util/hash.ts';

import { BASE_URL, LOCAL_URL, DOWNLOAD_FILES } from './config.ts';
import {
	generate_mozilla_sources,
	generate_mozilla_pin,
	generate_policies_json
} from './mozilla.ts';
import { generate_setup_nvidia, generate_setup_zap } from './setup.ts';
import { generate_post_install } from './post_install.ts';
import { generate_verify } from './verify.ts';
import { generate_preseed } from './preseed.ts';

export const gen: Gen = async () => {
	// Generate all file contents.
	const contents: Record<string, string> = {
		'post-install.sh': generate_post_install(),
		'debgno-setup-nvidia.sh': generate_setup_nvidia(),
		'debgno-setup-zap.sh': generate_setup_zap(),
		'debgno-verify.sh': generate_verify(),
		'mozilla.sources': generate_mozilla_sources(),
		'mozilla-pin': generate_mozilla_pin(),
		'policies.json': generate_policies_json()
	};

	// Compute SHA256 hashes for files in the download manifest.
	const hashes = Object.fromEntries(
		await Promise.all(
			DOWNLOAD_FILES.map(async (f) => [f.name, await hash_sha256(contents[f.name])] as const)
		)
	);

	const preseed = generate_preseed({ name: 'preseed.cfg', base_url: BASE_URL, hashes });
	const preseed_local = generate_preseed({
		name: 'preseed-local.cfg',
		base_url: LOCAL_URL,
		hashes
	});
	const preseed_test = generate_preseed({
		name: 'preseed-test.cfg',
		base_url: LOCAL_URL,
		hashes,
		test: true
	});

	return [
		{ filename: '../distro/preseed.cfg', content: preseed, format: false },
		{ filename: '../distro/preseed-local.cfg', content: preseed_local, format: false },
		{ filename: '../distro/preseed-test.cfg', content: preseed_test, format: false },
		...Object.entries(contents).map(([name, content]) => ({
			filename: `../distro/${name}`,
			content,
			format: false
		}))
	];
};
