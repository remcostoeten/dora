# Release checklist

What to check in an installed build before a release. Riskiest first. Every item belongs to a pull request that was only reasoned through and checked by CI. The plan behind it is [level-up-plan.md](level-up-plan.md).

## Before you start

1. Close Dora.
2. Back up your saved connections, because a branch build uses the same data as your installed app: `cp -a ~/.config/dora ~/dora-config-backup`. The encryption key is in your system keyring, or in `~/.config/dora/encryption.key` when no keyring was available.
3. Keep that backup until you go back to the released version. A newer build can upgrade the storage file, and an older version then refuses to open it. To go back, close Dora and restore the backup.
4. Use a test database for every step that writes.

## Checks

### SQL result edits, [#350](https://github.com/remcostoeten/dora/pull/350), [#372](https://github.com/remcostoeten/dora/pull/372)

| Step | Expected |
| --- | --- |
| Neon or Supabase through the pooled address: run `SELECT * FROM users`, edit a cell, delete a row, run it again | Both are saved |
| Do the same on Turso and on Cloudflare D1 | Both are saved |
| Run a query, change a cell in another client, then edit that cell in the old result | An error says the row changed. The old value stays |
| Edit a cell twice quickly on a slow connection, then delete the row | The row is gone, and no edit comes back |
| Run `INSERT INTO t ...; SELECT * FROM t`, then edit a cell in the result | No second insert |
| Run `SELECT manager_id AS id, name FROM employees` | Cells are read-only, with a reason |
| Postgres table view: type `abcdef` in a `varchar(3)` column | An error, and the value stays |
| MySQL or D1: run a query with more than 500 rows and scroll down | The row count is right, and no rows are blank |
| Edit and delete in a result on doradb.app/app | Both work |

### Table view: saving and undo, [#354](https://github.com/remcostoeten/dora/pull/354), [#376](https://github.com/remcostoeten/dora/pull/376)

| Step | Expected |
| --- | --- |
| Postgres table without a sort: start typing in a cell while another client changes a row | The editor stays on its row, and the value is saved there |
| Hide the `id` column and do the same | The same |
| Tick three rows, visit another table, come back, sort another way | The same rows are ticked, or none |
| Make two quick changes, then press Ctrl+Z twice quickly | Both are undone, the last one first |
| Edit two cells quickly, the first with a value the column rejects | Only the first goes back, and the error says why |
| Tick two rows, delete one of them in another client, then delete both in Dora | "1 of 2 rows deleted", without an undo |
| Dry run: change a key to one that exists, edit another cell of that row, Apply | The cell is saved on the right row. The key change stays staged with an error |
| Paste into several rows with one invalid value | Postgres and SQLite save nothing. MySQL says part may have been saved, and the table shows what is |
| Undo an edit after switching to another table | The undo applies to the first table only |

### Saved connections and keys, [#369](https://github.com/remcostoeten/dora/pull/369)

| Step | Expected |
| --- | --- |
| Start the build over your existing data | Connections, AI keys and snippets are unchanged |
| Lock the keyring, start Dora, rename a connection and change its color | It stays in the list, with a message when you open it |
| Edit that connection while the keyring is locked, and switch to "Connection string" | The address is empty, not `localhost`. Saving asks for the details |
| Unlock the keyring and open the connections again | All of them work, with the new name and color |
| Settings, switch to another storage database and back | No hang. Your connections come back |

### Neon, [#356](https://github.com/remcostoeten/dora/pull/356)

| Step | Expected |
| --- | --- |
| Add a personal Neon API key | Your organizations appear and the projects load |
| Pick a branch, database and read-only role that are not the default, choose Direct | `select current_user` shows that role, and the host has no `-pooler` |
| Do the same with Pooled | The host has `-pooler` |
| Click Create, then pick another branch right away | Nothing is saved for the first choice |
| Submit a key and disconnect while it is checked | Dora stays disconnected |
| Open a project whose compute is suspended | A plain message, and it works after Retry |
| Use an expired key | A plain message asks for a new key |

### CSV import and test data, [#362](https://github.com/remcostoeten/dora/pull/362)

| Step | Expected |
| --- | --- |
| Import 5,000 rows where line 3,000 breaks a constraint | The line is named, and saved, failed, unknown and not attempted add up |
| Cancel an import halfway | The write that is already on its way finishes, then it stops and says how many rows were saved |
| Turn off the network during an import | It stops, and the dialog can be closed |
| Seed data into a table with a required foreign key | The key points to existing rows. With an empty parent table, a message says what to add first |

### Work after a write, [#366](https://github.com/remcostoeten/dora/pull/366)

| Step | Expected |
| --- | --- |
| Run an `INSERT`, `DELETE` and `TRUNCATE` in the SQL console | The count in the sidebar follows each one |
| Postgres: run `SELECT * INTO copy FROM users` | `copy` appears in the sidebar |
| Postgres table with millions of rows: run `INSERT ... ON CONFLICT DO UPDATE`, then another query | The second query does not wait |

### Query states and cancel, [#357](https://github.com/remcostoeten/dora/pull/357), [#370](https://github.com/remcostoeten/dora/pull/370)

| Step | Expected |
| --- | --- |
| Run `SELECT pg_sleep(40)` | The old result stays, a notice appears after 30 seconds, Cancel works |
| Start queries in two tabs, cancel one right away | The other tab's query keeps running |
| Start a slow query and cancel it at once, several times | It always ends as "Query cancelled" |

### Desktop build contents, [#351](https://github.com/remcostoeten/dora/pull/351), [#352](https://github.com/remcostoeten/dora/pull/352)

| Step | Expected |
| --- | --- |
| Compare the deb size in the branch build summary with 44.11 MB | It is several MB smaller |
| Open the app without internet | Inter and JetBrains Mono are used. Other font pairs in Appearance work |

### Keyboard and dialogs, [#364](https://github.com/remcostoeten/dora/pull/364)

| Step | Expected |
| --- | --- |
| Press Ctrl+K in the SQL console, then Escape | The AI box opens and closes, and focus returns to the editor |
| Open New container in Docker, then Escape | The panel closes and focus returns |
| Tab onto a foreign key cell, press Tab, then Enter | The referenced row opens |
| Turn on reduced motion in the system settings | Panels and the schema view stop animating |

### Look, [#359](https://github.com/remcostoeten/dora/pull/359), [#360](https://github.com/remcostoeten/dora/pull/360)

| Step | Expected |
| --- | --- |
| Go through every theme | Secondary text, errors and borders are readable. The look is still Dora |
| Tab through the sidebar with the stronger tints | Focus is easy to see and not too heavy |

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
