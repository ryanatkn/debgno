# src/

TypeScript source for all generated installer files. The single entry point is `distro.gen.ts`.

## Adding a Generated File

1. Create a generator function in the appropriate module (or a new module)
2. Add the file to `DOWNLOAD_FILES` in `config.ts` if it's fetched during install
3. Add the generator call to the `contents` map in `distro.gen.ts`
4. Run `gro gen` to generate, `gro gen --check` to verify

## Hash Flow

`distro.gen.ts` generates all file contents first, computes SHA256 hashes of every file
in `DOWNLOAD_FILES`, then passes those hashes to `generate_preseed()` which bakes them
into the late_command. This means preseed.cfg always reflects the exact content of the
files it will download.

## Shell Generation Pattern

Generator functions return shell scripts as TypeScript template literals. TypeScript `${}`
interpolation fills in values at generation time (config values, package lists, paths), so
the resulting shell scripts contain only literal values — no runtime variable expansion
needed for config.

This means `<< 'EOF'` heredocs in the output work correctly: TypeScript has already
substituted values before the shell sees the script.

## Shared Values

Generators take only what differs between their outputs (the preseed's `base_url` and `test`) and
the computed `hashes`; shared constants are imported from `config.ts`. Some shared values are
written as literals, so change every copy:

- `MOZILLA_KEY_PATH` in `generate_mozilla_sources()`, and `POST_INSTALL_LOG` in the test preseed's
  first-boot unit (`TEST_VERIFY_UNIT` in `preseed.ts`)
- the directories of `MOZILLA_KEY_PATH` and `FIREFOX_POLICIES_PATH`, which `post_install.ts` creates
- the destinations in `DOWNLOAD_FILES`, which `preseed.ts`, `post_install.ts` and `setup.ts` repeat
  without the `/target` prefix, such as `/tmp/post-install.sh`
- what `post_install.ts` writes and `verify.ts` checks without a constant, such as the paths of
  `boot-speed.cfg`, `zram-generator.conf` and `dot.conf`, and the `DNSOverTLS` and `Domains` lines
  in `dot.conf`
