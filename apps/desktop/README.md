# Desktop workspace helpers

## Windows Tauri dev

Run `pwsh scripts/tauri-dev-win.ps1` (or `bun run tauri:win` from `apps/desktop`) whenever you want to start the dev build with the exact toolchain we verified. The script configures `PATH`, `CMAKE_GENERATOR`, and `AWS_LC_SYS_CMAKE_GENERATOR` before invoking `bun x tauri dev`.
