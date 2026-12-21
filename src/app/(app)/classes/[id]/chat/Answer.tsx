"use client";
import { Component, useId, type ReactNode } from "react";
import Markdown from "react-markdown";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import type { ChatCitation } from "@/lib/api/chatStream";
import "katex/dist/katex.min.css";
import styles from "./chat.module.css";

type Node = { type: string; value?: string; url?: string; children?: Node[] };
function citationLinks(citations: ChatCitation[], prefix: string) {
  const numbers = new Set(citations.map((c) => c.number));
  return () => (tree: Node) => {
    function visit(node: Node) {
      if (
        [
          "code",
          "inlineCode",
          "math",
          "inlineMath",
          "html",
          "link",
          "image",
        ].includes(node.type) ||
        !node.children
      )
        return;
      node.children = node.children.flatMap((child) => {
        if (child.type !== "text" || !child.value) {
          visit(child);
          return [child];
        }
        const value = child.value;
        const result: Node[] = [];
        let start = 0;
        for (const match of value.matchAll(/\[(\d+)\]/g)) {
          const number = Number(match[1]);
          if (!numbers.has(number)) continue;
          if (match.index > start)
            result.push({
              type: "text",
              value: value.slice(start, match.index),
            });
          result.push({
            type: "link",
            url: `#${prefix}-${number}`,
            children: [{ type: "text", value: `[${number}]` }],
          });
          start = match.index + match[0].length;
        }
        if (start < value.length)
          result.push({ type: "text", value: value.slice(start) });
        return result.length ? result : [child];
      });
    }
    visit(tree);
  };
}
export function sourceDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat("en-US", {
        month: "short",
        day: "numeric",
        timeZone: "UTC",
      }).format(date);
}
class MathFallback extends Component<
  { children: ReactNode; text: string },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? <p>{this.props.text}</p> : this.props.children;
  }
}
export function Answer({
  text,
  citations,
}: {
  text: string;
  citations: ChatCitation[];
}) {
  const prefix = `citation-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const unique = citations.filter(
    (citation, index, all) =>
      all.findIndex((c) => c.number === citation.number) === index,
  );
  return (
    <div className={styles.answer}>
      <MathFallback key={text} text={text}>
        <Markdown
          skipHtml
          remarkPlugins={[remarkMath, citationLinks(unique, prefix)]}
          rehypePlugins={[
            [
              rehypeKatex,
              { throwOnError: false, strict: "ignore", trust: false },
            ],
          ]}
          components={{
            img: () => null,
            a: ({ href, children }) =>
              href?.startsWith(`#${prefix}-`) ? (
                <a
                  className={styles.citationBadge}
                  href={href}
                  aria-label={`Go to citation ${href.split("-").at(-1)}`}
                >
                  {children}
                </a>
              ) : (
                <a href={href} rel="noreferrer noopener">
                  {children}
                </a>
              ),
          }}
        >
          {text}
        </Markdown>
      </MathFallback>
      {unique.length > 0 && (
        <ol className={styles.citations} aria-label="Sources">
          {unique.map(({ number, label, date }) => (
            <li key={number} id={`${prefix}-${number}`} tabIndex={-1}>
              <span className={styles.sourceNumber}>{number}</span> {label},{" "}
              <time dateTime={date}>{sourceDate(date)}</time>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
