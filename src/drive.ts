import { google } from "googleapis";
import { OAuth2Client } from "google-auth-library";

const drive = google.drive("v3");

export type DriveRole = "reader" | "writer" | "commenter";

export interface GrantResult {
  permissionId: string;
  email: string;
  fileId: string;
  role: DriveRole;
}

export async function grantAccess(
  auth: OAuth2Client,
  fileId: string,
  email: string,
  role: DriveRole
): Promise<GrantResult> {
  const response = await drive.permissions.create({
    auth,
    fileId,
    supportsAllDrives: true,
    sendNotificationEmail: false,
    requestBody: {
      type: "user",
      role,
      emailAddress: email,
    },
  });

  return {
    permissionId: response.data.id!,
    email,
    fileId,
    role,
  };
}

export async function revokeAccess(
  auth: OAuth2Client,
  fileId: string,
  permissionId: string
): Promise<void> {
  await drive.permissions.delete({
    auth,
    fileId,
    permissionId,
    supportsAllDrives: true,
  });
}

export async function listPermissions(
  auth: OAuth2Client,
  fileId: string
): Promise<
  Array<{ id: string; email: string; role: string; type: string }>
> {
  const response = await drive.permissions.list({
    auth,
    fileId,
    supportsAllDrives: true,
    fields: "permissions(id,emailAddress,role,type)",
  });

  return (response.data.permissions || []).map((p) => ({
    id: p.id!,
    email: p.emailAddress || "",
    role: p.role!,
    type: p.type!,
  }));
}

export async function getFileName(
  auth: OAuth2Client,
  fileId: string
): Promise<string> {
  const response = await drive.files.get({
    auth,
    fileId,
    supportsAllDrives: true,
    fields: "name",
  });
  return response.data.name || fileId;
}
