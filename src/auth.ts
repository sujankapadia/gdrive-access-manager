import { google } from "googleapis";
import { authenticate } from "@google-cloud/local-auth";
import { OAuth2Client } from "google-auth-library";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import * as os from "node:os";

const SCOPES = [
  "https://www.googleapis.com/auth/cloud-platform", // IAM service account management
  "https://www.googleapis.com/auth/drive", // Drive permission management
];

const CONFIG_DIR = path.join(
  process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"),
  "gdrive-access-manager"
);
const TOKEN_PATH = path.join(CONFIG_DIR, "token.json");

function getCredentialsPath(): string {
  return (
    process.env.GOOGLE_CREDENTIALS_PATH ||
    path.join(CONFIG_DIR, "credentials.json")
  );
}

async function loadSavedToken(): Promise<OAuth2Client | null> {
  try {
    const content = await fs.readFile(TOKEN_PATH, "utf8");
    const credentials = JSON.parse(content);
    return google.auth.fromJSON(credentials) as OAuth2Client;
  } catch {
    return null;
  }
}

async function saveToken(client: OAuth2Client): Promise<void> {
  const credentialsContent = await fs.readFile(getCredentialsPath(), "utf8");
  const keys = JSON.parse(credentialsContent);
  const key = keys.installed || keys.web;

  const payload = JSON.stringify({
    type: "authorized_user",
    client_id: key.client_id,
    client_secret: key.client_secret,
    refresh_token: client.credentials.refresh_token,
  });

  await fs.mkdir(CONFIG_DIR, { recursive: true, mode: 0o700 });
  await fs.writeFile(TOKEN_PATH, payload, { mode: 0o600 });
}

export async function getAuthClient(): Promise<OAuth2Client> {
  const saved = await loadSavedToken();
  if (saved) return saved;

  const client = await authenticate({
    scopes: SCOPES,
    keyfilePath: getCredentialsPath(),
  });

  if (client.credentials) {
    await saveToken(client);
  }

  return client;
}
