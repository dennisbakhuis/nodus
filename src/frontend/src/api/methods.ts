/** Methods API: the process definitions behind the innovation funnel. */

import { ApiError, request } from "./client";
import { buildAuthHeaders } from "../shared/tokenStore";
import type {
  Binding,
  BindingInput,
  MethodDefinition,
  MethodDetail,
  MethodSummary,
  MigrationMapping,
  MigrationPreview,
  MigrationResult,
  PublishInput,
  PublishResult,
  ValidationResult,
  VersionDetail,
  VersionProjects,
} from "../funnel/methodTypes";

const BASE = "/api";

function methodPath(key: string): string {
  return `/methods/${encodeURIComponent(key)}`;
}

function versionPath(key: string, version: number): string {
  return `${methodPath(key)}/versions/${encodeURIComponent(String(version))}`;
}

export function listMethods(
  options: { includeArchived?: boolean } = {},
): Promise<MethodSummary[]> {
  return request<MethodSummary[]>(
    options.includeArchived ? "/methods?include_archived=true" : "/methods",
  );
}

export function archiveMethod(key: string): Promise<MethodDetail> {
  return request<MethodDetail>(`${methodPath(key)}/archive`, {
    method: "POST",
  });
}

export function restoreMethod(key: string): Promise<MethodDetail> {
  return request<MethodDetail>(`${methodPath(key)}/restore`, {
    method: "POST",
  });
}

export function deleteMethod(key: string): Promise<void> {
  return request<void>(methodPath(key), { method: "DELETE" });
}

export function getMethod(key: string): Promise<MethodDetail> {
  return request<MethodDetail>(methodPath(key));
}

export function getPublishedVersion(key: string): Promise<VersionDetail> {
  return request<VersionDetail>(`${methodPath(key)}/published`);
}

export function getVersion(
  key: string,
  version: number,
): Promise<VersionDetail> {
  return request<VersionDetail>(versionPath(key, version));
}

export type ExportedMethod = { blob: Blob; filename: string };

export async function exportVersion(
  key: string,
  version: number,
): Promise<ExportedMethod> {
  const res = await fetch(`${BASE}${versionPath(key, version)}/export`, {
    headers: buildAuthHeaders(),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => undefined);
    throw new ApiError(
      res.status,
      `API error ${res.status}: ${res.statusText}`,
      body,
    );
  }
  return {
    blob: await res.blob(),
    filename: `${key}-v${version}.nodus-method.json`,
  };
}

export function validateMethod(
  definition: MethodDefinition,
): Promise<ValidationResult> {
  return request<ValidationResult>("/methods/validate", {
    method: "POST",
    body: JSON.stringify({ definition }),
  });
}

export function importMethod(
  definition: MethodDefinition,
  publish = false,
): Promise<VersionDetail> {
  return request<VersionDetail>("/methods/import", {
    method: "POST",
    body: JSON.stringify({ definition, publish }),
  });
}

export function saveDraft(
  key: string,
  definition: MethodDefinition,
): Promise<VersionDetail> {
  return request<VersionDetail>(`${methodPath(key)}/draft`, {
    method: "PUT",
    body: JSON.stringify({ definition }),
  });
}

export function deleteDraft(key: string): Promise<void> {
  return request<void>(`${methodPath(key)}/draft`, { method: "DELETE" });
}

export function publishVersion(
  key: string,
  version: number,
  changeSummary?: string,
): Promise<VersionDetail> {
  return request<VersionDetail>(`${versionPath(key, version)}/publish`, {
    method: "POST",
    body: JSON.stringify(
      changeSummary ? { change_summary: changeSummary } : {},
    ),
  });
}

export function listBindings(key: string): Promise<Binding[]> {
  return request<Binding[]>(`${methodPath(key)}/bindings`);
}

export function saveBindings(
  key: string,
  bindings: BindingInput[],
): Promise<Binding[]> {
  return request<Binding[]>(`${methodPath(key)}/bindings`, {
    method: "PUT",
    body: JSON.stringify({ bindings }),
  });
}

export function getPublishPreview(
  key: string,
  version: number,
): Promise<MigrationPreview> {
  return request<MigrationPreview>(
    `${versionPath(key, version)}/publish-preview`,
  );
}

export function publishWithMigration(
  key: string,
  version: number,
  input: PublishInput,
): Promise<PublishResult> {
  return request<PublishResult>(`${versionPath(key, version)}/publish`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function listProjectVersions(key: string): Promise<VersionProjects[]> {
  return request<VersionProjects[]>(`${methodPath(key)}/project-versions`);
}

export function getMigrationPreview(
  key: string,
  version: number,
): Promise<MigrationPreview> {
  return request<MigrationPreview>(
    `${versionPath(key, version)}/migration-preview`,
  );
}

export function migrateVersion(
  key: string,
  version: number,
  mapping?: MigrationMapping,
): Promise<MigrationResult> {
  return request<MigrationResult>(`${versionPath(key, version)}/migrate`, {
    method: "POST",
    body: JSON.stringify(mapping ? { mapping } : {}),
  });
}

export function migrateProject(
  key: string,
  identifier: string,
  mapping?: MigrationMapping,
): Promise<MigrationResult> {
  return request<MigrationResult>(
    `${methodPath(key)}/projects/${encodeURIComponent(identifier)}/migrate`,
    { method: "POST", body: JSON.stringify(mapping ? { mapping } : {}) },
  );
}
