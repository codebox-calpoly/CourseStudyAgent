"use client";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from "react";
import { createPortal } from "react-dom";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  sendChat,
  ApiError,
  type ChatInput,
  type ChatEvent,
  type ChatCitation,
} from "@/lib/api/chatStream";
import {
  listConversations,
  loadConversation,
  type Conversation,
} from "@/lib/api/chatHistory";
import { Answer } from "./Answer";
import { GuardrailNote, normalizeLabel } from "./GuardrailNote";
import { APP_NAME } from "./brand";
import styles from "./chat.module.css";

type Message = {
  id: string;
  role: "user" | "assistant";
  text: string;
  citations: ChatCitation[];
  label?: string;
  suggestion?: Extract<ChatEvent, { type: "suggestion" }>["data"];
};
type Pending = { input: ChatInput; userId: string; assistantId: string };
export function chatError(error: unknown) {
  if (error instanceof ApiError) {
    switch (error.status) {
      case 400:
        return "That question couldn't be sent. Please start a new chat and try again.";
      case 401:
        return "Please sign in again to continue.";
      case 403:
        return "You no longer have access to this class or conversation.";
      case 409:
        return "This request key was already used for a different question. Start a new chat to continue.";
      case 429:
        return "Slow down a bit, then retry your question.";
      case 503:
        return "The assistant is unavailable. Please try again.";
      case 502:
        return "The response ended unexpectedly. Retry to recover your answer.";
    }
  }
  return "Couldn't connect. Check your connection and retry.";
}
// #95 can provide this slot without importing or owning the chat implementation.
function getSlot() {
  return document.getElementById("chat-personal-topics");
}
function subscribeToSlot(callback: () => void) {
  const observer = new MutationObserver(callback);
  observer.observe(document.body, { childList: true, subtree: true });
  return () => observer.disconnect();
}
export function ChatScreen({ classId }: { classId: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const selectedId = search.get("c") ?? undefined;
  const [messages, setMessages] = useState<Message[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [listState, setListState] = useState<"loading" | "ready" | "error">(
    "loading",
  );
  const [historyState, setHistoryState] = useState<
    "loading" | "ready" | "error"
  >("ready");
  const [historyError, setHistoryError] = useState("");
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState<Pending>();
  const sidebarSlot = useSyncExternalStore(
    subscribeToSlot,
    getSlot,
    () => null,
  );
  const activeId = useRef<string | undefined>(selectedId);
  const loadedId = useRef<string | undefined | null>(null);
  const revision = useRef(0);
  const inFlight = useRef(false);
  const controller = useRef<AbortController | null>(null);
  const listController = useRef<AbortController | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const refreshList = useCallback(async () => {
    listController.current?.abort();
    const current = new AbortController();
    listController.current = current;
    try {
      const rows = await listConversations(classId, current.signal);
      if (current.signal.aborted) return;
      setConversations(rows);
      setListState("ready");
    } catch {
      if (!current.signal.aborted) setListState("error");
    }
  }, [classId]);
  useEffect(() => {
    // Fetching synchronizes this component with the external history API.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refreshList();
    return () => {
      listController.current?.abort();
      controller.current?.abort();
      // Strict Mode re-runs effects after cleanup; cancelled loads must restart.
      loadedId.current = null;
    };
  }, [refreshList]);
  const changeUrl = useCallback(
    (id?: string) => {
      const params = new URLSearchParams(search.toString());
      if (id) params.set("c", id);
      else params.delete("c");
      router.push(`${pathname}${params.size ? `?${params}` : ""}`, {
        scroll: false,
      });
    },
    [pathname, router, search],
  );
  const openConversation = useCallback(async (id?: string) => {
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    const version = ++revision.current;
    inFlight.current = false;
    setBusy(false);
    setPending(undefined);
    setError("");
    setDraft("");
    setMessages([]);
    activeId.current = id;
    loadedId.current = id;
    setHistoryError("");
    if (!id) {
      setHistoryState("ready");
      return;
    }
    setHistoryState("loading");
    try {
      const rows = await loadConversation(id, current.signal);
      if (current.signal.aborted || version !== revision.current) return;
      setMessages(
        rows.map((row) => ({
          id: row.messageId,
          role: row.role,
          text: row.content,
          citations: row.citations,
        })),
      );
      setHistoryState("ready");
    } catch (e) {
      if (current.signal.aborted || version !== revision.current) return;
      setHistoryState("error");
      setHistoryError(
        e instanceof ApiError && e.status === 404
          ? "Conversation not found. It may have been removed or belong to someone else."
          : "Couldn't load this conversation. Please retry.",
      );
    }
  }, []);
  useEffect(() => {
    if (loadedId.current !== selectedId) void openConversation(selectedId);
  }, [selectedId, openConversation]);
  useEffect(() => {
    bottom.current?.scrollIntoView?.({ block: "nearest" });
  }, [messages, busy]);
  function chooseConversation(id?: string) {
    void openConversation(id);
    changeUrl(id);
    inputRef.current?.focus();
  }
  async function perform(task: Pending) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    setPending(task);
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    const version = ++revision.current;
    const valid = () => !current.signal.aborted && version === revision.current;
    setMessages((rows) => rows.filter((row) => row.id !== task.assistantId));
    try {
      await sendChat(task.input, {
        signal: current.signal,
        onEvent(event) {
          if (!valid()) return;
          if (event.type === "message")
            setMessages((rows) => [
              ...rows,
              {
                id: task.assistantId,
                role: "assistant",
                text: event.data.text,
                citations: [],
              },
            ]);
          if (event.type === "citations")
            setMessages((rows) =>
              rows.map((row) =>
                row.id === task.assistantId
                  ? { ...row, citations: event.data.citations }
                  : row,
              ),
            );
          if (event.type === "suggestion")
            setMessages((rows) =>
              rows.map((row) =>
                row.id === task.assistantId
                  ? { ...row, suggestion: event.data }
                  : row,
              ),
            );
          if (event.type === "done") {
            activeId.current = event.data.conversationId;
            loadedId.current = event.data.conversationId;
            setMessages((rows) =>
              rows.map((row) =>
                row.id === task.assistantId
                  ? { ...row, label: event.data.label }
                  : row,
              ),
            );
            changeUrl(event.data.conversationId);
          }
        },
      });
      if (!valid()) return;
      setPending(undefined);
      void refreshList();
    } catch (e) {
      if (valid()) setError(chatError(e));
    } finally {
      if (valid()) {
        inFlight.current = false;
        setBusy(false);
        inputRef.current?.focus();
      }
    }
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || inFlight.current || pending || historyState !== "ready")
      return;
    const key = crypto.randomUUID();
    const task = {
      input: {
        classId,
        message: text,
        idempotencyKey: key,
        ...(activeId.current ? { conversationId: activeId.current } : {}),
      },
      userId: `user-${key}`,
      assistantId: `assistant-${key}`,
    };
    setMessages((rows) => [
      ...rows,
      { id: task.userId, role: "user", text, citations: [] },
    ]);
    setDraft("");
    void perform(task);
  }
  const topics = (
    <nav className={styles.topics} aria-label="Personal conversations">
      <h2>Personal</h2>
      <button
        type="button"
        className={styles.newTopic}
        onClick={() => chooseConversation()}
        aria-label="New chat"
      >
        ＋ New topic
      </button>
      {listState === "loading" && <p role="status">Loading topics…</p>}
      {listState === "error" && (
        <div role="alert">
          <p>Couldn&apos;t load your topics.</p>
          <button type="button" onClick={() => void refreshList()}>
            Retry topics
          </button>
        </div>
      )}
      {listState === "ready" && !conversations.length && (
        <p>No conversations yet.</p>
      )}
      <ul>
        {conversations.map((c) => (
          <li key={c.id}>
            <button
              type="button"
              aria-current={selectedId === c.id ? "page" : undefined}
              onClick={() => chooseConversation(c.id)}
              title={c.preview || "Untitled conversation"}
            >
              {c.preview || "Untitled conversation"}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
  return (
    <div className={styles.workspace}>
      {sidebarSlot ? (
        createPortal(topics, sidebarSlot)
      ) : (
        <aside className={styles.topicRail}>
          <div className={styles.brand}>
            <span aria-hidden="true">✳</span> {APP_NAME}
          </div>
          {topics}
        </aside>
      )}
      <section className={styles.chat} aria-label={`${APP_NAME} chat`}>
        <header className={styles.header}>
          <h1>
            {conversations.find((c) => c.id === selectedId)?.preview ||
              "Let's work through it."}
          </h1>
          <p>Your personal study space</p>
        </header>
        <div
          className={styles.messageList}
          aria-label="Messages"
          aria-busy={busy || historyState === "loading"}
        >
          {historyState === "loading" && (
            <p role="status">Loading conversation…</p>
          )}
          {historyState === "error" && (
            <div role="alert">
              <p>{historyError}</p>
              <button
                type="button"
                onClick={() => void openConversation(selectedId)}
              >
                Retry conversation
              </button>
            </div>
          )}
          {historyState === "ready" && !messages.length && (
            <div className={styles.empty}>
              <span aria-hidden="true">✳</span>
              <h2>What are you studying today?</h2>
              <p>Ask a question about your class material.</p>
            </div>
          )}
          {messages.map((message) => (
            <article
              key={message.id}
              aria-label={
                message.role === "user" ? "Your question" : "Clove answer"
              }
              className={
                message.role === "user" ? styles.question : styles.response
              }
              data-guardrail={
                message.role === "assistant"
                  ? normalizeLabel(message.label)
                  : undefined
              }
            >
              {message.role === "user" ? (
                <p>{message.text}</p>
              ) : (
                <>
                  <span className={styles.cloveMark} aria-hidden="true">
                    ✳
                  </span>
                  <div>
                    <GuardrailNote label={message.label} />
                    <Answer text={message.text} citations={message.citations} />
                    {message.suggestion && (
                      <aside
                        className={styles.suggestion}
                        aria-label="Suggested tip"
                      >
                        <strong>A tip you could share</strong>
                        <p>{message.suggestion.content}</p>
                        <small>
                          Only you can see this suggestion. Nothing has been
                          shared.
                        </small>
                      </aside>
                    )}
                  </div>
                </>
              )}
            </article>
          ))}
          {busy && (
            <p className={styles.thinking} role="status">
              {APP_NAME} is thinking…
            </p>
          )}
          {error && (
            <div className={styles.error} role="alert">
              <p>{error}</p>
              <button
                type="button"
                onClick={() => pending && void perform(pending)}
              >
                Retry question
              </button>
            </div>
          )}
          <div ref={bottom} />
        </div>
        <form className={styles.composer} onSubmit={submit}>
          <label className={styles.srOnly} htmlFor="chat-question">
            Your question
          </label>
          <textarea
            ref={inputRef}
            id="chat-question"
            placeholder="Ask a question…"
            value={draft}
            maxLength={20000}
            disabled={busy || !!pending || historyState !== "ready"}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing
              ) {
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }
            }}
          />
          <button
            type="submit"
            disabled={
              !draft.trim() || busy || !!pending || historyState !== "ready"
            }
          >
            Send <span aria-hidden="true">↗</span>
          </button>
        </form>
        <p className={styles.footer}>
          Check the sources. {APP_NAME} helps you learn.
        </p>
      </section>
    </div>
  );
}
