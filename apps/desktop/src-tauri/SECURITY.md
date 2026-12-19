# Tauri Security Notes

## Content Security Policy

The desktop app sets a non-null CSP in `tauri.conf.json` so injected markup does
not get unrestricted script, network, or embedding permissions.

`script-src` is `'self'` only; nothing in the bundle evaluates strings as
code. Monaco is bundled as ESM with Vite-built language workers (`worker-src
blob:`), so it does not need `'unsafe-eval'`, which only its old AMD loader did.
The Drizzle and Prisma runners parse queries instead of evaluating them. Before
adding a dependency, grep the built `dist/assets` for `new Function(`, `eval(`
and `WebAssembly.instantiate`: WebKit blocks all three under this policy. The
app also allows inline
styles for the current React styling stack, Tauri IPC endpoints, the telemetry
ingestion endpoint, local asset protocol images, and `data:`/`blob:` images used
by the UI.

## macOS Private API

`macOSPrivateApi` remains enabled because the macOS window setup in
`src/init.rs` uses a transparent frameless window, overlay title bar, window
background effects, hidden title, and custom traffic-light positioning. Those
native chrome customizations depend on Tauri's `macos-private-api` feature in
`Cargo.toml`.

This blocks Mac App Store distribution and should be revisited before any App
Store release target. For direct beta distribution, keep it enabled unless the
macOS chrome is simplified to standard decorations without overlay traffic-light
positioning or background effects.
