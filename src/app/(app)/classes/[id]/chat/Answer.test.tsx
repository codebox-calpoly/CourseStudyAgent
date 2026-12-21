// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { Answer } from "./Answer";
import { GuardrailNote } from "./GuardrailNote";
afterEach(cleanup);
it("renders Markdown, math and styled code", () => {
  const { container } = render(
    <Answer
      text={"**Important**\n\n$x^2$\n\n```js\nconst x = 2;\n```"}
      citations={[]}
    />,
  );
  expect(screen.getByText("Important").tagName).toBe("STRONG");
  expect(container.querySelector(".katex")).toBeInTheDocument();
  expect(container.querySelector("pre code")).toHaveTextContent("const x = 2;");
});
it("never renders raw HTML or remote images", () => {
  const { container } = render(
    <Answer
      text={
        '<script>alert(1)</script>\n\n<img src="https://evil.test" />\n\n![track](https://evil.test/a.png)\n\nSafe'
      }
      citations={[]}
    />,
  );
  expect(container.querySelector("script,img")).toBeNull();
  expect(screen.getByText("Safe")).toBeVisible();
});
it("links citation 2, leaves missing citations plain, and ignores extra fields", () => {
  const citation = {
    number: 2,
    label: "a classmate's notes",
    date: "2026-11-12",
    fileName: "SECRET.pdf",
    uploader: "SECRET PERSON",
    quote: "SECRET QUOTE",
  };
  const { container } = render(
    <Answer text="Result [2]. Missing [7]." citations={[citation]} />,
  );
  const link = screen.getByRole("link", { name: "Go to citation 2" });
  const id = link.getAttribute("href")!.slice(1);
  expect(document.getElementById(id)).toHaveTextContent(
    "a classmate's notes, Nov 12",
  );
  expect(container).toHaveTextContent("[7]");
  expect(
    screen.queryByRole("link", { name: "Go to citation 7" }),
  ).not.toBeInTheDocument();
  expect(container.textContent).not.toContain("SECRET");
});
it("does not create citation badges in code or math and uses distinct IDs per answer", () => {
  render(
    <>
      <Answer
        text="`[2]` and [2]"
        citations={[{ number: 2, label: "notes", date: "2026-11-12" }]}
      />
      <Answer
        text="Again [2]"
        citations={[{ number: 2, label: "notes", date: "2026-11-12" }]}
      />
    </>,
  );
  const links = screen.getAllByRole("link");
  expect(links).toHaveLength(2);
  expect(links[0].getAttribute("href")).not.toBe(links[1].getAttribute("href"));
});
it("shows malformed math as text without crashing", () => {
  const { container } = render(
    <Answer text={"$\\unknowncommand{x}$"} citations={[]} />,
  );
  expect(container).toHaveTextContent("\\unknowncommand{x}");
});
it.each([
  ["hint_only", "Hints only"],
  ["embargoed", "Exam content unavailable"],
  ["confidential", "Private material"],
])("explains %s in plain language", (label, title) => {
  render(<GuardrailNote label={label} />);
  expect(screen.getByRole("note")).toHaveTextContent(title);
});
it.each(["answer", "unknown", undefined])(
  "uses neutral display for %s",
  (label) => {
    render(<GuardrailNote label={label} />);
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
  },
);
