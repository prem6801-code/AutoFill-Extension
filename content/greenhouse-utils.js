export function normalizeLabel(text = "") {
  return text
    .toLowerCase()
    .replace(/\*/g, "")
    .replace(/[^\w\s]/g, "")
    .replace(/\s+/g, "_")
    .replace(/^_+|_+$/g, "")
    .trim();
}

export function createQuestionKey(label = "") {
  const normalized = normalizeLabel(label);
  return normalized || "custom_question";
}

export function getProfileCompletion(profile = {}) {
  const required = ["firstName", "lastName", "email", "phone"];
  const missing = required.filter((key) => !String(profile[key] || "").trim());

  return {
    complete: missing.length === 0,
    missing,
    percent: Math.round(((required.length - missing.length) / required.length) * 100),
  };
}
