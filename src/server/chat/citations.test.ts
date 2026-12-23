import { expect, it } from "vitest";
import { presentCitation } from "./citations";
it("uses the same privacy-safe presentation for live and historical sources", () => {
  const source = {
    number: 2,
    fileName: "Jane-Doe-private.pdf",
    uploadedBy: "other",
    professorReleased: false,
    kind: "lecture_notes",
    date: new Date("2026-11-01"),
  };
  expect(presentCitation(source, "me")).toEqual({
    number: 2,
    label: "a classmate's lecture notes",
    date: "2026-11-01",
  });
  expect(presentCitation(source, "other").label).toBe("Jane-Doe-private.pdf");
  expect(
    presentCitation({ ...source, professorReleased: true }, "me").label,
  ).toBe("a classmate's lecture notes");
  expect(
    presentCitation({ ...source, professorReleased: true }, "other").label,
  ).toBe("Jane-Doe-private.pdf");
});
