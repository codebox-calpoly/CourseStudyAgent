import type { Citation } from "./types";

/** Shared by live chat, retry replay and history; never return source ownership. */
export function presentCitation(
  source: {
    number: number;
    fileName: string;
    uploadedBy: string;
    professorReleased: boolean;
    kind: string;
    date: Date | string;
  },
  viewerId: string,
): Citation {
  return {
    number: source.number,
    label:
      source.uploadedBy === viewerId || source.professorReleased
        ? source.fileName
        : `a classmate's ${source.kind.replaceAll("_", " ")}`,
    date:
      source.date instanceof Date
        ? source.date.toISOString().slice(0, 10)
        : source.date,
  };
}
