#!/usr/bin/env node

import yargs from "yargs";
import { hideBin } from "yargs/helpers";
import { getAuthClient, getDefaultKeyDir } from "./auth.js";
import { createServiceAccount, deleteServiceAccount, listServiceAccounts } from "./iam.js";
import { grantAccess, revokeAccess, listPermissions, getFileName, type DriveRole } from "./drive.js";
import { createProfile, listProfiles, deleteProfile, showProfile } from "./profile.js";
import * as path from "node:path";
import * as fs from "node:fs/promises";

function resolveEmail(argv: { email?: string; name?: string; project?: string }): string {
  if (argv.email) return argv.email;
  if (argv.name && argv.project) {
    return `${argv.name}@${argv.project}.iam.gserviceaccount.com`;
  }
  throw new Error("Provide --email or both --name and --project");
}

yargs(hideBin(process.argv))
  .scriptName("gdrive-access-manager")
  .usage("$0 <command> [options]")
  .option("profile", {
    type: "string",
    default: "default",
    describe: "Named profile for multi-account support (stores separate tokens/credentials)",
  })

  // ── create ──────────────────────────────────────────────────────────
  .command(
    "create",
    "Create a service account and grant it access to a Drive folder/file",
    (y) =>
      y
        .option("project", {
          alias: "p",
          type: "string",
          demandOption: true,
          describe: "GCP project ID",
        })
        .option("name", {
          alias: "n",
          type: "string",
          demandOption: true,
          describe: "Service account ID (6-30 chars, lowercase alphanumeric/hyphens)",
        })
        .option("display-name", {
          type: "string",
          describe: "Human-readable display name",
        })
        .option("folder", {
          alias: "f",
          type: "string",
          array: true,
          describe: "Drive folder/file ID(s) to grant access to",
        })
        .option("role", {
          alias: "r",
          type: "string",
          choices: ["reader", "writer", "commenter"] as const,
          default: "reader" as const,
          describe: "Permission role",
        })
        .option("key-dir", {
          type: "string",
          defaultDescription: "~/.config/gdrive-access-manager/profiles/<profile>/keys",
          describe: "Directory to save the service account key",
        }),
    async (argv) => {
      const auth = await getAuthClient(argv.profile);
      const keyDir = argv.keyDir ?? getDefaultKeyDir(argv.profile);
      const displayName = argv.displayName || argv.name;

      console.log(`Creating service account "${argv.name}"...`);
      const sa = await createServiceAccount(
        auth,
        argv.project,
        argv.name,
        displayName,
        keyDir
      );
      console.log(`  Email: ${sa.email}`);
      console.log(`  Key:   ${sa.keyFilePath}`);

      if (argv.folder && argv.folder.length > 0) {
        for (const fileId of argv.folder) {
          const fileName = await getFileName(auth, fileId);
          console.log(`\nGranting ${argv.role} access to "${fileName}" (${fileId})...`);
          const grant = await grantAccess(auth, fileId, sa.email, argv.role as DriveRole);
          console.log(`  Permission ID: ${grant.permissionId}`);
        }
      }

      console.log("\nDone. Use the key with google-docs-mcp:");
      console.log(`  SERVICE_ACCOUNT_PATH=${sa.keyFilePath}`);
    }
  )

  // ── revoke ──────────────────────────────────────────────────────────
  .command(
    "revoke",
    "Revoke Drive access and delete a service account",
    (y) =>
      y
        .option("project", {
          alias: "p",
          type: "string",
          demandOption: true,
          describe: "GCP project ID",
        })
        .option("name", {
          alias: "n",
          type: "string",
          describe: "Service account ID (used with --project to build the email)",
        })
        .option("email", {
          alias: "e",
          type: "string",
          describe: "Service account email (alternative to --name)",
        })
        .check((argv) => {
          if (!argv.email && !argv.name) {
            throw new Error("Provide --email or --name");
          }
          return true;
        })
        .option("folder", {
          alias: "f",
          type: "string",
          array: true,
          describe: "Drive folder/file ID(s) to revoke access from",
        })
        .option("delete-account", {
          type: "boolean",
          default: false,
          describe: "Also delete the service account from GCP",
        })
        .option("delete-key", {
          type: "boolean",
          default: false,
          describe: "Also delete the local key file",
        })
        .option("key-dir", {
          type: "string",
          defaultDescription: "~/.config/gdrive-access-manager/profiles/<profile>/keys",
          describe: "Directory where key files are stored",
        }),
    async (argv) => {
      const auth = await getAuthClient(argv.profile);
      const keyDir = argv.keyDir ?? getDefaultKeyDir(argv.profile);
      const email = resolveEmail(argv);

      if (argv.folder && argv.folder.length > 0) {
        for (const fileId of argv.folder) {
          const fileName = await getFileName(auth, fileId);
          console.log(`Revoking access to "${fileName}" (${fileId})...`);

          const perms = await listPermissions(auth, fileId);
          const match = perms.find((p) => p.email === email);
          if (match) {
            await revokeAccess(auth, fileId, match.id);
            console.log(`  Revoked permission ${match.id}`);
          } else {
            console.log(`  No permission found for ${email}`);
          }
        }
      }

      if (argv.deleteAccount) {
        console.log(`\nDeleting service account ${email}...`);
        await deleteServiceAccount(auth, argv.project, email);
        console.log("  Deleted.");
      }

      if (argv.deleteKey) {
        const accountId = email.split("@")[0];
        const keyPath = path.join(keyDir, `${accountId}.json`);
        try {
          await fs.unlink(keyPath);
          console.log(`  Deleted key file: ${keyPath}`);
        } catch {
          console.log(`  Key file not found: ${keyPath}`);
        }
      }

      console.log("\nDone.");
    }
  )

  // ── grant ───────────────────────────────────────────────────────────
  .command(
    "grant",
    "Grant an existing service account access to a Drive folder/file",
    (y) =>
      y
        .option("project", {
          alias: "p",
          type: "string",
          describe: "GCP project ID (used with --name to build the email)",
        })
        .option("name", {
          alias: "n",
          type: "string",
          describe: "Service account ID (used with --project to build the email)",
        })
        .option("email", {
          alias: "e",
          type: "string",
          describe: "Service account email (alternative to --name + --project)",
        })
        .check((argv) => {
          if (!argv.email && !(argv.name && argv.project)) {
            throw new Error("Provide --email or both --name and --project");
          }
          return true;
        })
        .option("folder", {
          alias: "f",
          type: "string",
          array: true,
          demandOption: true,
          describe: "Drive folder/file ID(s)",
        })
        .option("role", {
          alias: "r",
          type: "string",
          choices: ["reader", "writer", "commenter"] as const,
          default: "reader" as const,
          describe: "Permission role",
        }),
    async (argv) => {
      const auth = await getAuthClient(argv.profile);
      const email = resolveEmail(argv);

      for (const fileId of argv.folder) {
        const fileName = await getFileName(auth, fileId);
        console.log(`Granting ${argv.role} access to "${fileName}" (${fileId})...`);
        const grant = await grantAccess(auth, fileId, email, argv.role as DriveRole);
        console.log(`  Permission ID: ${grant.permissionId}`);
      }

      console.log("\nDone.");
    }
  )

  // ── list ────────────────────────────────────────────────────────────
  .command(
    "list",
    "List service accounts or permissions on a Drive resource",
    (y) =>
      y
        .option("project", {
          alias: "p",
          type: "string",
          describe: "GCP project ID (to list service accounts)",
        })
        .option("prefix", {
          type: "string",
          describe: "Filter service accounts by email prefix",
        })
        .option("folder", {
          alias: "f",
          type: "string",
          describe: "Drive folder/file ID (to list permissions)",
        }),
    async (argv) => {
      const auth = await getAuthClient(argv.profile);

      if (argv.project) {
        console.log(`Service accounts in ${argv.project}:\n`);
        const accounts = await listServiceAccounts(auth, argv.project, argv.prefix);
        if (accounts.length === 0) {
          console.log("  (none)");
        }
        for (const sa of accounts) {
          const status = sa.disabled ? " [disabled]" : "";
          console.log(`  ${sa.email}${status}`);
          if (sa.displayName) console.log(`    Display name: ${sa.displayName}`);
        }
      }

      if (argv.folder) {
        const fileName = await getFileName(auth, argv.folder);
        console.log(`\nPermissions on "${fileName}" (${argv.folder}):\n`);
        const perms = await listPermissions(auth, argv.folder);
        if (perms.length === 0) {
          console.log("  (none)");
        }
        for (const p of perms) {
          console.log(`  ${p.email || "(anyone)"} — ${p.role} (${p.type}, id: ${p.id})`);
        }
      }

      if (!argv.project && !argv.folder) {
        console.log("Provide --project to list service accounts, --folder to list permissions, or both.");
      }
    }
  )

  // ── profile ─────────────────────────────────────────────────────────
  .command(
    "profile",
    "Manage authentication profiles",
    (y) =>
      y
        .command(
          "create <name>",
          "Create a new profile and authenticate it",
          (yy) =>
            yy
              .positional("name", {
                type: "string",
                demandOption: true,
                describe: "Profile name (alphanumeric, hyphens, underscores)",
              })
              .option("credentials", {
                type: "string",
                demandOption: true,
                describe: "Path to OAuth client credentials JSON file",
              })
              .option("force", {
                type: "boolean",
                default: false,
                describe: "Overwrite an existing profile",
              })
              .option("authenticate", {
                type: "boolean",
                default: true,
                describe: "Run the OAuth flow immediately after copying credentials",
              }),
          async (argv) => {
            await createProfile(argv.name, argv.credentials, {
              force: argv.force,
              authenticate: argv.authenticate,
            });
          }
        )
        .command(
          "list",
          "List all profiles",
          (yy) => yy,
          async () => {
            const profiles = await listProfiles();
            if (profiles.length === 0) {
              console.log("No profiles found.");
              return;
            }
            for (const p of profiles) {
              const auth = p.authenticated ? "authenticated" : "not authenticated";
              console.log(`  ${p.name} — ${auth}, ${p.keyCount} key(s)`);
            }
          }
        )
        .command(
          "delete <name>",
          "Delete a profile and its local credentials/keys",
          (yy) =>
            yy
              .positional("name", {
                type: "string",
                demandOption: true,
                describe: "Profile name to delete",
              })
              .option("force", {
                type: "boolean",
                default: false,
                describe: "Delete even if the profile contains service account keys",
              }),
          async (argv) => {
            await deleteProfile(argv.name, { force: argv.force });
          }
        )
        .command(
          "show <name>",
          "Show details about a profile",
          (yy) =>
            yy.positional("name", {
              type: "string",
              demandOption: true,
              describe: "Profile name",
            }),
          async (argv) => {
            await showProfile(argv.name);
          }
        )
        .demandCommand(1, "Specify a profile subcommand: create, list, delete, or show")
  )

  .demandCommand(1, "Specify a command: create, revoke, grant, list, or profile")
  .strict()
  .help()
  .parse();
