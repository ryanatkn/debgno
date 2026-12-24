# test/

QEMU/KVM test artifacts for local installs (gitignored), and `auto-install.sh`, the
unattended install + verify run (see `../docs/testing.md` § Automated Install), whose
artifacts and logs go in `auto/`.

The interactive install (`../docs/testing.md` § Base Install) keeps its virtual disk,
`debian-test.qcow2`, and its writable copy of the UEFI variable store, `OVMF_VARS.fd`, in this
directory. Delete both files and recreate them to start fresh, with the commands in that section.
