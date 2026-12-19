# Security policy

## Reporting a vulnerability

Please report security issues privately, not in a public issue or discussion.

- **GitHub:** open a report through [private vulnerability reporting](https://github.com/remcostoeten/dora/security/advisories/new) on this repository.
- **Email:** send the details to [remcostoeten@hotmail.com](mailto:remcostoeten@hotmail.com) if you cannot use GitHub.

Include the Dora version (Settings > About), your operating system and install method, the steps to reproduce, and what an attacker gains. A proof of concept helps but is not required.

Reports are acknowledged as soon as possible. Once a fix ships, the advisory is published with credit to you unless you prefer to stay anonymous. Please give us a reasonable window to release the fix before disclosing it yourself.

## Supported versions

Only the latest release receives security fixes. Dora checks for updates and offers to install them, so the fix reaches you by updating to the newest version in the app, from [doradb.app/downloads](https://doradb.app/downloads) or through your package manager.

| Version | Supported |
| --- | --- |
| Latest release | Yes |
| Any older release | No |

## Scope

In scope:

- The desktop app and its Rust backend (`apps/desktop`), including credential storage, SSH tunnels, provider integrations, the updater and the file and Docker access it exposes to the interface.
- The browser studio at [doradb.app/app](https://doradb.app/app) and the marketing site.
- The packages and installers we publish (Homebrew, winget, Scoop, AUR, APT, DNF, Flatpak, Snap, Nix).

### MCP server

Dora ships a local MCP server in the same binary, started by a coding agent over stdio with `dora --mcp-stdio`. It has no network listener. An agent reaches only the connections you grant in **Settings > Agent access**, with the permission you chose for each: read, propose, or read and write. Destructive statements always become a proposal that you approve in Dora.

In scope for the MCP server:

- Reaching a connection that was not granted, or acting beyond the permission it was granted.
- Running a destructive statement without the approval step.
- Reading stored credentials, provider tokens or SSH keys through the server.
- Anything that lets the server be reached from another machine or another local user.

Out of scope:

- What an agent does with access you granted it, including writes on a connection granted read and write.
- Prompt injection through data that a granted connection returns to the agent; treat a connection's contents as untrusted input to your agent.
- Issues in the agent or MCP client itself (Claude Code, Cursor and others).

Also out of scope: findings that need an attacker who already controls your user account or operating system, missing hardening headers on the marketing site without a concrete impact, and denial of service against your own local app.
