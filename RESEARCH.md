# Research: Alternatives & Evaluation

## The Problem

Google Cloud's `gcloud` CLI manages GCP IAM resources (service accounts, keys) but has no commands for Google Drive. To grant a service account access to a Drive folder, you need the Drive API — which `gcloud` doesn't cover.

This utility (`gdrive-access-manager`) combines both IAM and Drive operations into a single CLI.

## Alternative: Google Workspace CLI (`gws`)

In March 2026, Google published the [Google Workspace CLI](https://github.com/googleworkspace/cli) (`gws`). It dynamically generates commands from Google's Discovery Service, covering Drive, Gmail, Calendar, Sheets, Docs, Chat, Admin, and more.

### Key Facts

- **Install:** `npm install -g @googleworkspace/cli`
- **Org:** Hosted under the `googleworkspace` GitHub org (Google-controlled)
- **Support status:** "This is **not** an officially supported Google product" — no SLA, no guaranteed maintenance. Likely a 20% project or DevRel initiative.
- **Auth:** Supports OAuth, service account keys (`GOOGLE_WORKSPACE_CLI_CREDENTIALS_FILE`), and pre-obtained tokens
- **Command pattern:** `gws <service> <resource> <method>` (e.g., `gws drive permissions create`)
- **Scope:** Workspace APIs only — does **not** cover GCP IAM (service account creation/deletion)

### What `gws` Covers

- Drive file operations (list, upload, move, copy, search)
- Drive permissions (create, delete, list)
- Sheets, Docs, Gmail, Calendar, Chat, Admin

### What `gws` Does Not Cover

- GCP IAM service account creation/deletion
- GCP IAM key management
- Any combined lifecycle (create account + share folder in one step)

## Comparison: Three Approaches

### Approach 1: `gcloud` + `gws` (6 commands + manual lookup)

```bash
# 1. Create service account
gcloud iam service-accounts create agent-research \
  --display-name="Research agent" \
  --project=my-gcp-project

# 2. Download key
gcloud iam service-accounts keys create ~/.config/gdrive-keys/agent-research.json \
  --iam-account=agent-research@my-gcp-project.iam.gserviceaccount.com

# 3. Share a Drive folder with the service account
gws drive permissions create \
  --fileId 1aBcDeFgHiJkLmNoPqRsT \
  --supportsAllDrives true \
  --sendNotificationEmail false \
  --body '{"type":"user","role":"reader","emailAddress":"agent-research@my-gcp-project.iam.gserviceaccount.com"}'

# 4. Use it with google-docs-mcp
# SERVICE_ACCOUNT_PATH=~/.config/gdrive-keys/agent-research.json

# 5. Revoke Drive access (requires finding the permission ID first)
gws drive permissions list \
  --fileId 1aBcDeFgHiJkLmNoPqRsT \
  --supportsAllDrives true \
  --fields "permissions(id,emailAddress,role)"

gws drive permissions delete \
  --fileId 1aBcDeFgHiJkLmNoPqRsT \
  --permissionId 1234567890 \
  --supportsAllDrives true

# 6. Teardown
gcloud iam service-accounts delete \
  agent-research@my-gcp-project.iam.gserviceaccount.com \
  --project=my-gcp-project

rm ~/.config/gdrive-keys/agent-research.json
```

### Approach 2: `gcloud` + `curl` (same as above but replace `gws` with raw API calls)

```bash
# Share folder via Drive API
curl -X POST \
  "https://www.googleapis.com/drive/v3/files/FOLDER_ID/permissions?supportsAllDrives=true&sendNotificationEmail=false" \
  -H "Authorization: Bearer $(gcloud auth print-access-token)" \
  -H "Content-Type: application/json" \
  -d '{
    "role": "reader",
    "type": "user",
    "emailAddress": "agent-research@my-gcp-project.iam.gserviceaccount.com"
  }'
```

Same number of steps, but requires managing bearer tokens manually.

### Approach 3: `gdrive-access-manager` (2 commands)

```bash
# Create service account + download key + share folder
gdrive-access-manager create \
  -p my-gcp-project \
  -n agent-research \
  -f 1aBcDeFgHiJkLmNoPqRsT \
  -r reader

# Revoke permission + delete account + delete key
gdrive-access-manager revoke \
  -p my-gcp-project \
  -n agent-research \
  -f 1aBcDeFgHiJkLmNoPqRsT \
  --delete-account \
  --delete-key
```

## Library Support Comparison

### `gdrive-access-manager` dependencies

| Library | Maintainer | Official Google Support |
|---|---|---|
| `googleapis` | Google (`googleapis` GitHub org) | Yes — SLA-backed for Cloud customers |
| `google-auth-library` | Google (`googleapis` GitHub org) | Yes — SLA-backed for Cloud customers |
| `@google-cloud/local-auth` | Google (`googleapis` GitHub org) | Yes — official, though a thin convenience wrapper |
| `yargs` | Community (open source) | N/A |

### `gws` CLI

| Aspect | Status |
|---|---|
| Publisher | Google (`googleworkspace` GitHub org) |
| Official support | **No** — "not an officially supported Google product" |
| Maintenance guarantee | None — could be deprecated without notice |

## Could `gws` Replace the google-docs-mcp Server?

The google-docs-mcp MCP server provides 50 tools for reading, editing, and formatting Google Docs, Sheets, and Drive files. Since `gws` dynamically generates commands from Google's Discovery Service, it covers the same underlying APIs:

```bash
# Reading a doc
gws docs documents get --documentId abc123

# Editing a doc (raw batchUpdate)
gws docs documents batchUpdate --documentId abc123 --body '{
  "requests": [{"insertText": {"location": {"index": 1}, "text": "Hello"}}]
}'
```

### Why You Might Want This

The MCP server authenticates once at startup via `SERVICE_ACCOUNT_PATH`. To switch service accounts, the server must be restarted. With `gws` as a CLI, you can switch per-command:

```bash
GOOGLE_WORKSPACE_CLI_CREDENTIALS_FILE=./agent-a.json gws docs documents get --documentId abc123
GOOGLE_WORKSPACE_CLI_CREDENTIALS_FILE=./agent-b.json gws docs documents get --documentId xyz789
```

No server restart, no session-level lock-in. This is a significant advantage for multi-agent workflows where different agents need different access scopes.

### Why It's Harder

The MCP server abstracts away the complexity of Google Docs API batch update requests. For example, inserting bold text with a link requires constructing a multi-step `batchUpdate` with `insertText`, `updateTextStyle`, and `updateParagraphStyle` requests, calculating byte offsets, and ordering operations correctly.

With `gws`, the agent would need to construct these raw request bodies itself. The Docs API batch update format is verbose and error-prone — offset miscalculations silently corrupt documents.

### Verdict

`gws` is a viable alternative to the MCP server if per-request auth switching is more important than developer experience. For simple operations (read a doc, list files, manage permissions), `gws` works well. For complex document editing (formatting, tables, markdown conversion), the MCP server's abstractions are worth the auth inflexibility.

A hybrid approach is also possible: use the MCP server for document editing and `gws` for Drive operations where per-request auth matters.

## Decision

`gdrive-access-manager` is worth keeping because:

1. **Combined lifecycle** — one command to create + share, one to revoke + teardown
2. **Built on officially supported libraries** — `googleapis` and `google-auth-library` have Google SLAs
3. **No dependency on unsupported tools** — doesn't rely on `gws` which could be abandoned
4. **Agent-friendly** — an agent can learn the 4 commands from `--help` output and manage the full lifecycle without orchestrating multiple CLIs
