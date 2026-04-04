# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What This Is

A TypeScript CLI that combines GCP IAM and Google Drive API operations into single commands. It manages the full lifecycle of granting service accounts access to Drive resources: create account + download key + share folder in one step, and revoke + delete in another.

## Commands

```bash
npm run build        # Compile TypeScript (tsc) → dist/
npm run dev          # Run directly via tsx (no build step)
npm start            # Run compiled output (node dist/index.js)
```

No tests or linter are configured.

## Architecture

Four source files in `src/`, all thin wrappers around Google APIs:

- **index.ts** — CLI entry point using yargs. Defines four commands: `create`, `revoke`, `grant`, `list`. Orchestrates calls to auth, iam, and drive modules.
- **auth.ts** — OAuth2 flow using `@google-cloud/local-auth`. Supports named profiles via `--profile` flag. All path resolution (tokens, credentials, keys) is centralized here. Exports `getAuthClient(profile)` and `getDefaultKeyDir(profile)`.
- **iam.ts** — Wraps `google.iam("v1")` for service account CRUD and key management. Keys are saved with `0o600` permissions.
- **drive.ts** — Wraps `google.drive("v3")` for permissions CRUD. All calls use `supportsAllDrives: true` to work with shared drives.

All modules take an `OAuth2Client` as the first parameter — auth is resolved once in each command handler and threaded through.

## Key Design Decisions

- ESM-only (`"type": "module"` in package.json, `"module": "Node16"` in tsconfig)
- Multi-account support via `--profile` flag (default: "default"). Each profile stores its own `token.json`, `credentials.json`, and `keys/` under `~/.config/gdrive-access-manager/profiles/{name}/`. Auto-migrates legacy flat files into `profiles/default/` on first run.
- Service account email is derived from `--name` + `--project` args (`{name}@{project}.iam.gserviceaccount.com`), or passed directly via `--email`
- The `--folder` flag accepts multiple Drive file/folder IDs (array option)
