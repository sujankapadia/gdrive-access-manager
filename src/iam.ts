import { google } from "googleapis";
import { OAuth2Client } from "google-auth-library";
import * as fs from "node:fs/promises";
import * as path from "node:path";

const iam = google.iam("v1");

async function retryOn404<T>(fn: () => Promise<T>, maxAttempts = 5): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      const status = (err as { status?: number; code?: number })?.status
        ?? (err as { status?: number; code?: number })?.code;
      if (status !== 404 || attempt === maxAttempts - 1) {
        throw err;
      }
      lastError = err;
      const delayMs = 1000 * Math.pow(2, attempt); // 1s, 2s, 4s, 8s
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastError;
}

export interface CreateServiceAccountResult {
  email: string;
  uniqueId: string;
  keyFilePath: string;
}

export async function createServiceAccount(
  auth: OAuth2Client,
  projectId: string,
  accountId: string,
  displayName: string,
  keyOutputDir: string
): Promise<CreateServiceAccountResult> {
  // Create the service account
  const saResponse = await iam.projects.serviceAccounts.create({
    auth,
    name: `projects/${projectId}`,
    requestBody: {
      accountId,
      serviceAccount: {
        displayName,
      },
    },
  });

  const email = saResponse.data.email!;
  const uniqueId = saResponse.data.uniqueId!;

  // Create and download a key. GCP IAM is eventually consistent: a freshly
  // created service account may not be visible to subsequent API calls for a
  // few seconds, causing keys.create to return 404. Retry with backoff.
  const keyResponse = await retryOn404(() =>
    iam.projects.serviceAccounts.keys.create({
      auth,
      name: `projects/${projectId}/serviceAccounts/${email}`,
      requestBody: {
        privateKeyType: "TYPE_GOOGLE_CREDENTIALS_FILE",
      },
    })
  );

  // privateKeyData is base64-encoded JSON
  const keyData = Buffer.from(
    keyResponse.data.privateKeyData as string,
    "base64"
  ).toString("utf8");

  await fs.mkdir(keyOutputDir, { recursive: true, mode: 0o700 });
  const keyFilePath = path.join(keyOutputDir, `${accountId}.json`);
  await fs.writeFile(keyFilePath, keyData, { mode: 0o600 });

  return { email, uniqueId, keyFilePath };
}

export async function deleteServiceAccount(
  auth: OAuth2Client,
  projectId: string,
  email: string
): Promise<void> {
  await iam.projects.serviceAccounts.delete({
    auth,
    name: `projects/${projectId}/serviceAccounts/${email}`,
  });
}

export async function listServiceAccounts(
  auth: OAuth2Client,
  projectId: string,
  prefix?: string
): Promise<
  Array<{ email: string; displayName: string; disabled: boolean }>
> {
  const response = await iam.projects.serviceAccounts.list({
    auth,
    name: `projects/${projectId}`,
  });

  const accounts = (response.data.accounts || []).map((sa) => ({
    email: sa.email!,
    displayName: sa.displayName || "",
    disabled: sa.disabled || false,
  }));

  if (prefix) {
    return accounts.filter((a) => a.email.startsWith(prefix));
  }

  return accounts;
}
