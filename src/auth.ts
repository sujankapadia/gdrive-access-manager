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

const BASE_CONFIG_DIR = path.join(
  process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"),
  "gdrive-access-manager"
);

export function validateProfileName(profile: string): void {
  if (!/^[a-zA-Z0-9_-]+$/.test(profile)) {
    throw new Error(
      "Profile name must contain only alphanumeric characters, hyphens, and underscores"
    );
  }
}

export function getProfilesParentDir(): string {
  return path.join(BASE_CONFIG_DIR, "profiles");
}

export function getProfileDir(profile: string): string {
  validateProfileName(profile);
  return path.join(BASE_CONFIG_DIR, "profiles", profile);
}

export function getTokenPath(profile: string): string {
  return path.join(getProfileDir(profile), "token.json");
}

export function getCredentialsPath(profile: string): string {
  return (
    process.env.GOOGLE_CREDENTIALS_PATH ||
    path.join(getProfileDir(profile), "credentials.json")
  );
}

export function getDefaultKeyDir(profile: string): string {
  return path.join(getProfileDir(profile), "keys");
}

async function loadSavedToken(profile: string): Promise<OAuth2Client | null> {
  try {
    const content = await fs.readFile(getTokenPath(profile), "utf8");
    const credentials = JSON.parse(content);
    return google.auth.fromJSON(credentials) as OAuth2Client;
  } catch {
    return null;
  }
}

async function saveToken(client: OAuth2Client, profile: string): Promise<void> {
  const credentialsContent = await fs.readFile(getCredentialsPath(profile), "utf8");
  const keys = JSON.parse(credentialsContent);
  const key = keys.installed || keys.web;

  const payload = JSON.stringify({
    type: "authorized_user",
    client_id: key.client_id,
    client_secret: key.client_secret,
    refresh_token: client.credentials.refresh_token,
  });

  const profileDir = getProfileDir(profile);
  await fs.mkdir(profileDir, { recursive: true, mode: 0o700 });
  await fs.writeFile(getTokenPath(profile), payload, { mode: 0o600 });
}

export async function getAuthClient(profile: string): Promise<OAuth2Client> {
  const saved = await loadSavedToken(profile);
  if (saved) return saved;

  const client = await authenticate({
    scopes: SCOPES,
    keyfilePath: getCredentialsPath(profile),
  });

  if (client.credentials) {
    await saveToken(client, profile);
  }

  return client;
}
