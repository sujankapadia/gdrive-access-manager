import * as fs from "node:fs/promises";
import * as path from "node:path";
import {
  getProfileDir,
  getProfilesParentDir,
  getCredentialsPath,
  getTokenPath,
  getDefaultKeyDir,
  getAuthClient,
} from "./auth.js";

export interface ProfileInfo {
  name: string;
  authenticated: boolean;
  keyCount: number;
}

async function exists(filePath: string): Promise<boolean> {
  return fs.access(filePath).then(() => true, () => false);
}

async function isDirEmpty(dirPath: string): Promise<boolean> {
  try {
    const entries = await fs.readdir(dirPath);
    return entries.length === 0;
  } catch {
    return true;
  }
}

async function listKeyFiles(profile: string): Promise<string[]> {
  try {
    const entries = await fs.readdir(getDefaultKeyDir(profile));
    return entries.filter((e) => e.endsWith(".json"));
  } catch {
    return [];
  }
}

export async function createProfile(
  name: string,
  credentialsSourcePath: string,
  options: { force?: boolean; authenticate?: boolean } = {}
): Promise<void> {
  const profileDir = getProfileDir(name);

  if (await exists(profileDir)) {
    if (!options.force) {
      throw new Error(
        `Profile "${name}" already exists at ${profileDir}. Use --force to overwrite.`
      );
    }
  }

  // Read source credentials before creating anything, so we fail fast
  const credentialsContent = await fs.readFile(credentialsSourcePath, "utf8");

  await fs.mkdir(profileDir, { recursive: true, mode: 0o700 });
  const destCredentials = path.join(profileDir, "credentials.json");
  await fs.writeFile(destCredentials, credentialsContent, { mode: 0o600 });

  console.log(`Created profile "${name}" at ${profileDir}`);
  console.log(`  Credentials: ${destCredentials}`);

  if (options.authenticate !== false) {
    console.log("\nLaunching OAuth flow to authenticate...");
    await getAuthClient(name);
    console.log(`  Token saved to ${getTokenPath(name)}`);
    console.log("\nProfile is ready to use.");
  } else {
    console.log(
      `\nRun any command with --profile ${name} to trigger the OAuth flow.`
    );
  }
}

export async function listProfiles(): Promise<ProfileInfo[]> {
  const parent = getProfilesParentDir();
  let entries: string[];
  try {
    entries = await fs.readdir(parent);
  } catch {
    return [];
  }

  const profiles: ProfileInfo[] = [];
  for (const name of entries) {
    const stat = await fs.stat(path.join(parent, name));
    if (!stat.isDirectory()) continue;
    const authenticated = await exists(getTokenPath(name));
    const keys = await listKeyFiles(name);
    profiles.push({ name, authenticated, keyCount: keys.length });
  }
  return profiles.sort((a, b) => a.name.localeCompare(b.name));
}

export async function deleteProfile(
  name: string,
  options: { force?: boolean } = {}
): Promise<void> {
  const profileDir = getProfileDir(name);
  if (!(await exists(profileDir))) {
    throw new Error(`Profile "${name}" does not exist at ${profileDir}.`);
  }

  const keyFiles = await listKeyFiles(name);
  if (keyFiles.length > 0 && !options.force) {
    const list = keyFiles.map((f) => `    ${f}`).join("\n");
    throw new Error(
      `Profile "${name}" has ${keyFiles.length} service account key(s) in ${getDefaultKeyDir(name)}:\n${list}\n\n` +
        `Deleting this profile will leave those service accounts orphaned in GCP.\n` +
        `Run 'gdrive-access-manager revoke -p <project> -n <name> --delete-account --profile ${name}'\n` +
        `for each service account first, or use --force to delete the local files anyway.`
    );
  }

  await fs.rm(profileDir, { recursive: true, force: true });
  console.log(`Deleted profile "${name}" (${profileDir})`);
}

export async function showProfile(name: string): Promise<void> {
  const profileDir = getProfileDir(name);
  if (!(await exists(profileDir))) {
    throw new Error(`Profile "${name}" does not exist at ${profileDir}.`);
  }

  console.log(`Profile: ${name}`);
  console.log(`Directory: ${profileDir}`);

  const credentialsPath = getCredentialsPath(name);
  if (await exists(credentialsPath)) {
    try {
      const content = await fs.readFile(credentialsPath, "utf8");
      const parsed = JSON.parse(content);
      const key = parsed.installed || parsed.web || {};
      console.log(`Credentials: ${credentialsPath}`);
      if (key.client_id) console.log(`  OAuth client ID: ${key.client_id}`);
      if (key.project_id) console.log(`  GCP project: ${key.project_id}`);
    } catch {
      console.log(`Credentials: ${credentialsPath} (unreadable)`);
    }
  } else {
    console.log(`Credentials: (none)`);
  }

  const tokenPath = getTokenPath(name);
  console.log(`Authenticated: ${(await exists(tokenPath)) ? "yes" : "no"}`);

  const keyDir = getDefaultKeyDir(name);
  const keyFiles = await listKeyFiles(name);
  console.log(`Service account keys: ${keyFiles.length} (in ${keyDir})`);
  for (const f of keyFiles) {
    console.log(`  ${f.replace(/\.json$/, "")}`);
  }
}
