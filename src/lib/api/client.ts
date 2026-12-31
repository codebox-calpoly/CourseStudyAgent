import { apiRequest } from "./chatTransport";
import type { operations } from "./types";

export { ApiError } from "./chatTransport";

type Body<K extends keyof operations> = operations[K] extends {
  requestBody: { content: { "application/json": infer T } };
}
  ? T
  : never;

type Result<
  K extends keyof operations,
  S extends number = 200,
> = operations[K] extends {
  responses: Record<S, { content: { "application/json": infer T } }>;
}
  ? T
  : never;

async function json<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await apiRequest(path, init);
  return response.json() as Promise<T>;
}

function jsonBody(method: "POST" | "PUT", body: unknown): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

function classPath(classId: string): string {
  return `/api/classes/${encodeURIComponent(classId)}`;
}

export function getMe(): Promise<Result<"getMe">> {
  return json("/api/me");
}

export function listClasses(): Promise<Result<"listClasses">> {
  return json("/api/classes");
}

export function createClass(
  body: Body<"createClass">,
): Promise<Result<"createClass", 201>> {
  return json("/api/classes", jsonBody("POST", body));
}

export function joinClass(code: string): Promise<Result<"joinClass">> {
  const body: Body<"joinClass"> = { code };
  return json("/api/classes/join", jsonBody("POST", body));
}

export function getClass(classId: string): Promise<Result<"getClass">> {
  return json(classPath(classId));
}

export function createUpload(
  classId: string,
  body: Body<"createUpload">,
): Promise<Result<"createUpload", 201>> {
  return json(`${classPath(classId)}/uploads`, jsonBody("POST", body));
}

export async function completeUpload(
  classId: string,
  fileId: string,
): Promise<void> {
  await apiRequest(
    `${classPath(classId)}/uploads/${encodeURIComponent(fileId)}/complete`,
    { method: "POST" },
  );
}

export function listFiles(classId: string): Promise<Result<"listFiles">> {
  return json(`${classPath(classId)}/files`);
}

export async function deleteFile(
  classId: string,
  fileId: string,
): Promise<void> {
  await apiRequest(
    `${classPath(classId)}/files/${encodeURIComponent(fileId)}`,
    { method: "DELETE" },
  );
}

export function listConversations(
  classId: string,
): Promise<Result<"listConversations">> {
  return json(`${classPath(classId)}/conversations`);
}

export function listConversationMessages(
  conversationId: string,
): Promise<Result<"listConversationMessages">> {
  return json(
    `/api/conversations/${encodeURIComponent(conversationId)}/messages`,
  );
}

export function createSignal(
  classId: string,
  body: Body<"createSignal">,
): Promise<Result<"createSignal", 201>> {
  return json(`${classPath(classId)}/signals`, jsonBody("POST", body));
}

export function listSignals(classId: string): Promise<Result<"listSignals">> {
  return json(`${classPath(classId)}/signals`);
}

export function voteOnSignal(
  signalId: string,
  value: Body<"voteOnSignal">["value"],
): Promise<Result<"voteOnSignal">> {
  const body: Body<"voteOnSignal"> = { value };
  return json(
    `/api/signals/${encodeURIComponent(signalId)}/vote`,
    jsonBody("PUT", body),
  );
}

export function listPrerequisites(
  classId: string,
): Promise<Result<"listPrerequisites">> {
  return json(`${classPath(classId)}/prerequisites`);
}
