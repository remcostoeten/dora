# Release checklist

What to check in an installed build before a release. Riskiest first. Every item belongs to a pull request that was only reasoned through and checked by CI. The plan behind it is [level-up-plan.md](level-up-plan.md).

## Before you start

1. Close Dora.
2. Back up your saved connections, because a branch build uses the same data as your installed app: `cp -a ~/.config/dora ~/dora-config-backup`. The encryption key is in your system keyring, or in `~/.config/dora/encryption.key` when no keyring was available.
3. Keep that backup until you go back to the released version. A newer build can upgrade the storage file, and an older version then refuses to open it. To go back, close Dora and restore the backup.
4. Use a test database for every step that writes.

## Checks

No pull request is ready to check yet.

## Always check

| Step | Expected |
| --- | --- |
| Start the new build over your existing data | All saved connections, snippets and AI keys are still there |
| Connect to Postgres, MySQL and a local SQLite file | Tables appear and the first table opens |
| Edit a cell, reload the table | The new value is still there |
| Connect to Neon with an API key and open a table on a branch that is not the default | The rows of that branch appear |
