# Security Policy

## Supported versions

Only the latest release receives security fixes. The app updates itself automatically
unless automatic updates are turned off in Settings.

## Reporting a vulnerability

Please **do not** open a public issue for security problems.

Report them privately through GitHub:
**Security → Report a vulnerability** on
<https://github.com/umutberke1/RelodyStudio/security/advisories/new>.

Include the version, steps to reproduce and the impact you expect. You should get a first
reply within 7 days. Once a fix is released, the advisory is published and you are credited
unless you ask otherwise.

## Security model

- The interface runs in a sandboxed renderer with context isolation, no Node.js access and a
  strict Content Security Policy. It talks to the main process only through a small preload
  API, and every IPC call checks that it comes from the app's own origin.
- Pages can only be served from the app folder and the user's library; path traversal is
  rejected. Links open in the system browser only if they are `https:` addresses.
- Downloaded separation models are pinned to a fixed revision and verified by size and
  SHA-256 before use.
- Updates are downloaded from this repository's GitHub Releases over HTTPS and verified by
  the SHA-512 checksum in the release metadata.
- Release builds disable Electron's `RunAsNode`, `NODE_OPTIONS` and `--inspect` fuses,
  enable ASAR integrity validation, and ignore developer-only environment variables.
- No analytics or crash reports are sent; logs stay on the user's computer.

## Known limitations

- Release builds are not yet code-signed, so Windows SmartScreen may warn on first install.
- Build-time tooling (electron-builder and its dependencies) may report advisories in
  `npm audit`; these packages are not shipped in the app. Run `npm audit --omit=dev` to
  check the shipped dependencies.
