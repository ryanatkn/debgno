# test/

QEMU/KVM test artifacts for local installs (gitignored), and `auto-install.sh`, the
unattended install + verify run (see `../docs/testing.md` § Automated Install), whose
artifacts and logs go in `auto/`.

## Files

### `OVMF_VARS.fd`

Writable copy of the OVMF UEFI variable store. Created by copying the system template:

```sh
cp /usr/share/OVMF/OVMF_VARS_4M.fd test/OVMF_VARS.fd
```

QEMU writes UEFI variables (boot entries, Secure Boot state) here during the VM lifecycle. The read-only firmware code comes from `/usr/share/OVMF/OVMF_CODE_4M.fd` (not copied, referenced directly).

### `debian-test.qcow2`

Virtual disk image for the test VM. Created with:

```sh
qemu-img create -f qcow2 test/debian-test.qcow2 20G
```

Thin-provisioned — starts small on disk and grows as the install writes data.

## Running a test install

See `../docs/testing.md` § Base Install for the QEMU command (UEFI pflash, SSH port
forwarding) and the preseed URL to enter at GRUB.

## Resetting

Delete both files and recreate them to start fresh.
