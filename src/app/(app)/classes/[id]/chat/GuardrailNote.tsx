import styles from "./chat.module.css";
export function normalizeLabel(label?: string) {
  return label === "hint_only" ||
    label === "embargoed" ||
    label === "confidential"
    ? label
    : "answer";
}
const notes = {
  hint_only: [
    "Hints only",
    "This looks like graded work, so I'll help you work through it without giving the solution.",
  ],
  embargoed: [
    "Exam content unavailable",
    "I can't discuss exam contents before the exam window closes.",
  ],
  confidential: [
    "Private material",
    "I can't share another student's private notes. I can still help explain a concept.",
  ],
};
export function GuardrailNote({ label }: { label?: string }) {
  const normalized = normalizeLabel(label);
  if (normalized === "answer") return null;
  const [title, description] = notes[normalized];
  return (
    <div
      className={
        normalized === "hint_only" ? styles.hintNote : styles.refusalNote
      }
      role="note"
    >
      <strong>{title}</strong>
      <p>{description}</p>
    </div>
  );
}
