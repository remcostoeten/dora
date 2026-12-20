# Release checklist

What to check in an installed build before a release. Riskiest first. Every item belongs to a pull request that was only reasoned through and checked by CI. The plan behind it is [level-up-plan.md](level-up-plan.md).

## Before you start

1. Close Dora.
2. Back up your saved connections, because a branch build uses the same data as your installed app: `cp -a ~/.config/dora ~/dora-config-backup`. The encryption key is in your system keyring, or in `~/.config/dora/encryption.key` when no keyring was available.
3. Keep that backup until you go back to the released version. A newer build can upgrade the storage file, and an older version then refuses to open it. To go back, close Dora and restore the backup.
4. Use a test database for every step that writes.

## Checks

### Batch writes, [#347](https://github.com/remcostoeten/dora/pull/347)

| Step | Expected |
| --- | --- |
| Postgres: delete a few hundred rows, then undo | Every row is back, with the same values |
| Postgres: paste several rows where one value has the wrong type, and edit another cell at the same moment | Nothing of the paste is saved, the other edit is |
| Postgres: insert rows through import while a column has a default | Columns you left out get their default |
| Neon through the pooled address: edit a cell, insert a row, duplicate a row | All three are still there after a reload |
| SQLite: duplicate several rows, then undo a delete | The result is correct and the app stays responsive |
| Turso: edit several cells at once | All of them are saved, or none when one fails |

### Branch installer, [#346](https://github.com/remcostoeten/dora/pull/346)

| Step | Expected |
| --- | --- |
| Actions, Linux branch build, Run workflow, pick a branch | One artifact with a deb and an AppImage, and a table with sizes in the summary |
| Open Settings, About | The version shows the commit you built |
| Open a `.duckdb` file | Tables appear, so the packaged helper works |

## Always check

| Step | Expected |
| --- | --- |
| Start the new build over your existing data | All saved connections, snippets and AI keys are still there |
| Connect to Postgres, MySQL and a local SQLite file | Tables appear and the first table opens |
| Edit a cell, reload the table | The new value is still there |
| Connect to Neon with an API key and open a table on a branch that is not the default | The rows of that branch appear |
