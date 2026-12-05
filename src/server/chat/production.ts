import "server-only";
import { inArray } from "drizzle-orm";
import { embedTexts, type ModelTokenUsage } from "../ai";
import { EMBEDDING_MODEL } from "@/lib/aiConfig";
import { getChatModelId } from "@/lib/env";
import { requireUser, UnauthorizedError } from "../auth";
import { requireMember, ForbiddenError } from "../membership";
import { classifyQuestion } from "../guardrail";
import { retrieve } from "../searchChunks";
import { detectSignal } from "../detectSignal";
import { getDb } from "../db";
import { files } from "../db/schema";
import { getClassScope } from "../getClassScope";
import { ChatHttpError, createChatHandler } from "./handler";
import { BACKUP_CHAT_MODEL, estimateCost, generateChatAnswer } from "./model";
import { createRateLimiter } from "./rateLimit";
import { createMessageStore } from "./store";
import type { ChatDependencies, Usage } from "./types";

const checkRateLimit = createRateLimiter();
export function logChatUsage(usage: Usage) {
  console.info(JSON.stringify({ event: "chat_model_usage", ...usage }));
}

/** Compose real adapters lazily; overrides allow key-free integration tests. */
export function createProductionChatHandler(
  overrides: Partial<ChatDependencies> = {},
) {
  return async (
    request: Request,
    context: { params: Promise<{ id: string }> },
  ) => {
    let actor = "",
      course = "";
    async function tracked<T>(
      model: string,
      work: (onUsage: (tokens: ModelTokenUsage) => void) => Promise<T>,
    ): Promise<T> {
      let tokens: ModelTokenUsage = { inputTokens: null, outputTokens: null };
      let outcome: Usage["outcome"] = "error";
      try {
        const result = await work((value) => {
          tokens = value;
        });
        outcome = "success";
        return result;
      } finally {
        try {
          deps.logUsage({
            model,
            ...tokens,
            classId: course,
            userId: actor,
            outcome,
            estimatedCostUsd:
              tokens.inputTokens === null || tokens.outputTokens === null
                ? null
                : deps.estimateCost(
                    model,
                    tokens.inputTokens,
                    tokens.outputTokens,
                  ),
          });
        } catch {
          /* Telemetry must not fail an otherwise successful request. */
        }
      }
    }
    const deps: ChatDependencies = {
      async requireUser() {
        try {
          return await requireUser();
        } catch (error) {
          if (error instanceof UnauthorizedError)
            throw new ChatHttpError(401, "Sign in required");
          throw error;
        }
      },
      async isMember(userId, classId) {
        try {
          await requireMember(getDb(), userId, classId);
          return true;
        } catch (error) {
          if (error instanceof ForbiddenError) return false;
          throw error;
        }
      },
      getClassScope,
      checkRateLimit,
      classify: (input) =>
        tracked(getChatModelId(), (onUsage) =>
          classifyQuestion(input, undefined, {
            onUsage,
            abortSignal: request.signal,
          }),
        ),
      async retrieve(classIds, question) {
        if (!classIds.length) return [];
        const sources = await retrieve(classIds, question, {
          embedTexts: (texts) =>
            tracked(EMBEDDING_MODEL, (onUsage) =>
              embedTexts(texts, undefined, {
                onUsage,
                abortSignal: request.signal,
              }),
            ),
        });
        if (!sources.length) return [];
        // #49 does not yet return release metadata. Read it from the trusted DB.
        const metadata = await getDb()
          .select({
            id: files.id,
            classId: files.classId,
            professorReleased: files.professorReleased,
          })
          .from(files)
          .where(
            inArray(
              files.id,
              sources.map((source) => source.fileId),
            ),
          );
        const byId = new Map(metadata.map((file) => [file.id, file]));
        return sources.map((source) => {
          const file = byId.get(source.fileId);
          if (!file || !classIds.includes(file.classId))
            throw new Error("Invalid retrieval scope");
          // The merged schema forbids cross-class citations. Do not weaken it or
          // silently drop sources; keep this unsupported path explicit for review.
          if (file.classId !== classIds[0])
            throw new ChatHttpError(
              503,
              "Prerequisite citation storage is not configured",
            );
          return {
            ...source,
            date: new Date(source.date),
            professorReleased: file.professorReleased,
          };
        });
      },
      answer: generateChatAnswer,
      detectSignal: (message, options) =>
        detectSignal(message, undefined, options),
      saveMessage: (input, respond) => createMessageStore()(input, respond),
      logUsage: logChatUsage,
      estimateCost,
      get primaryModel() {
        return getChatModelId();
      },
      get backupModel() {
        return BACKUP_CHAT_MODEL;
      },
      ...overrides,
    };
    const authenticate = deps.requireUser;
    const membership = deps.isMember;
    deps.requireUser = async (req) => {
      const user = await authenticate(req);
      actor = user?.id ?? "";
      return user;
    };
    deps.isMember = async (userId, classId) => {
      course = classId;
      return membership(userId, classId);
    };
    return createChatHandler(deps)(request, context);
  };
}
