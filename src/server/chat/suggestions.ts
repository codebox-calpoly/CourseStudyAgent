import "server-only";
import type { ChatDependencies, Usage } from "./types";

export const SUGGESTION_TIMEOUT_MS = 3_000;

/** Best-effort only: never delay done indefinitely or invalidate a saved answer. */
export async function suggestTip(
  deps: ChatDependencies,
  message: string,
  classId: string,
  userId: string,
  requestSignal: AbortSignal,
) {
  if (!deps.detectSignal || !message.trim() || requestSignal.aborted)
    return null;
  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal, requestSignal]);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let listener: (() => void) | undefined;
  let tokens: { inputTokens: number | null; outputTokens: number | null } = {
    inputTokens: null,
    outputTokens: null,
  };
  let outcome: Usage["outcome"] = "error";
  try {
    const cancelled = new Promise<never>((_, reject) => {
      listener = () => reject(signal.reason);
      signal.addEventListener("abort", listener, { once: true });
      timer = setTimeout(
        () =>
          controller.abort(
            new DOMException("Suggestion timed out", "TimeoutError"),
          ),
        SUGGESTION_TIMEOUT_MS,
      );
    });
    const tip = await Promise.race([
      deps.detectSignal(message, {
        abortSignal: signal,
        onUsage: (usage) => {
          tokens = usage;
        },
      }),
      cancelled,
    ]);
    signal.throwIfAborted();
    outcome = "success";
    return tip;
  } catch {
    outcome = controller.signal.aborted ? "timeout" : "error";
    return null;
  } finally {
    clearTimeout(timer);
    if (listener) signal.removeEventListener("abort", listener);
    try {
      deps.logUsage({
        model: deps.primaryModel,
        ...tokens,
        estimatedCostUsd:
          tokens.inputTokens === null || tokens.outputTokens === null
            ? null
            : deps.estimateCost(
                deps.primaryModel,
                tokens.inputTokens,
                tokens.outputTokens,
              ),
        classId,
        userId,
        outcome,
      });
    } catch {
      /* Logging is best-effort; the committed answer must still arrive. */
    }
  }
}
