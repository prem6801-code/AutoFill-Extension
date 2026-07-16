// ==============================
// Job Form Autofill — Greenhouse
// ==============================

function normalizeLabel(text = "") {
  return text
    .toLowerCase()
    .replace(/\*/g, "")
    .replace(/[^\w\s]/g, "")
    .replace(/\s+/g, "_")
    .replace(/^_+|_+$/g, "")
    .trim();
}

function createQuestionKey(label = "") {
  const normalized = normalizeLabel(label);
  return normalized || "custom_question";
}

function getProfileCompletion(profile = {}) {
  const required = ["firstName", "lastName", "email", "phone"];
  const missing = required.filter((key) => !String(profile[key] || "").trim());

  return {
    complete: missing.length === 0,
    missing,
    percent: Math.round(((required.length - missing.length) / required.length) * 100),
  };
}

const DEFAULT_PROFILE = {
  firstName: "",
  lastName: "",
  email: "",
  phone: "",
  linkedin: "",
  website: "",
  answers: {},
};

const STANDARD_KEYS = new Set(["first_name", "last_name", "email", "phone", "full_name"]);

function getProfile() {
  return new Promise((resolve) => {
    chrome.storage.local.get("profile", (res) => {
      resolve({ ...DEFAULT_PROFILE, ...(res.profile || {}) });
    });
  });
}

function saveProfile(profile) {
  return new Promise((resolve) => {
    chrome.storage.local.set({ profile }, () => resolve());
  });
}

function setNativeValue(el, value) {
  const proto = Object.getPrototypeOf(el);
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  const valueSetter = Object.getOwnPropertyDescriptor(el, "value")?.set;

  if (setter && setter !== valueSetter) {
    setter.call(el, value);
  } else {
    el.value = value;
  }

  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

function highlightField(el, color = "#4ade80") {
  if (!el) return;
  el.style.outline = `2px solid ${color}`;
  el.style.outlineOffset = "2px";
  setTimeout(() => {
    el.style.outline = "";
    el.style.outlineOffset = "";
  }, 1800);
}

function flagUnknownField(el) {
  if (!el) return;
  el.style.outline = "2px dashed #f59e0b";
  el.style.outlineOffset = "2px";
}

function ensurePromptStyle() {
  if (document.getElementById("gh-autofill-styles")) return;
  const style = document.createElement("style");
  style.id = "gh-autofill-styles";
  style.textContent = `
    .gh-autofill-note {
      margin-top: 6px;
      padding: 8px 10px;
      border-radius: 6px;
      background: #111827;
      color: #e2e8f0;
      border: 1px solid #334155;
      font-size: 12px;
      line-height: 1.4;
    }
  `;
  document.head.appendChild(style);
}

function showPrompt(field) {
  if (!field?.input) return;
  if (field.input.dataset.promptShown === "true") return;

  ensurePromptStyle();
  const note = document.createElement("div");
  note.className = "gh-autofill-note";
  note.innerHTML = "<strong>Answer this once</strong><br />We’ll save this response and reuse it for future Greenhouse applications.";
  field.input.parentElement?.appendChild(note);
  field.input.dataset.promptShown = "true";
  setTimeout(() => note.remove(), 4000);
}

function fillStandardFields(profile) {
  const map = {
    first_name: profile.firstName,
    last_name: profile.lastName,
    email: profile.email,
    phone: profile.phone,
  };

  let filled = 0;
  for (const [id, value] of Object.entries(map)) {
    if (!value) continue;
    const el =
      document.getElementById(id) ||
      document.querySelector(`input[name*="${id}"]`) ||
      document.querySelector(`input[autocomplete*="${id.replace("_", "-")}"]`);
    if (el) {
      setNativeValue(el, value);
      highlightField(el);
      filled += 1;
    }
  }
  return filled;
}

function getAllQuestionFields() {
  const fields = [];
  const seen = new Set();
  const LABEL_SELECTOR = "label, legend";

  document.querySelectorAll(LABEL_SELECTOR).forEach((label) => {
    const forId = label.getAttribute("for");
    let input = forId ? document.getElementById(forId) : null;

    if (!input) {
      input = label.querySelector("input, textarea, select");
    }

    if (!input) {
      const container = label.closest("div, fieldset, section, form, li") || label.parentElement;
      input = container?.querySelector("input:not([type='hidden']):not([type='submit']):not([type='button']), textarea, select");
    }

    if (!input) {
      input = label.nextElementSibling?.querySelector?.("input, textarea, select") || null;
    }

    if (
      input &&
      !seen.has(input) &&
      input.type !== "hidden" &&
      input.type !== "file" &&
      input.type !== "submit" &&
      input.type !== "button"
    ) {
      seen.add(input);
      fields.push({
        label: label.textContent.trim() || input.getAttribute("placeholder") || input.getAttribute("aria-label") || "Untitled question",
        input,
        type:
          input.tagName.toLowerCase() === "select"
            ? "select"
            : input.tagName.toLowerCase() === "textarea"
              ? "textarea"
              : input.type || "text",
      });
    }
  });

  return fields;
}

function fillSelect(select, answer) {
  const target = answer.toLowerCase().trim();
  for (const opt of select.options) {
    if (opt.text.toLowerCase().trim() === target) {
      select.value = opt.value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    }
  }

  for (const opt of select.options) {
    if (opt.text.toLowerCase().includes(target) && target.length > 1) {
      select.value = opt.value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    }
  }
  return false;
}

function applyStoredAnswer(field, answer) {
  if (field.type === "select") {
    fillSelect(field.input, answer);
    return;
  }

  if (field.type === "checkbox" || field.type === "radio") {
    const normalized = answer.toLowerCase();
    const label = field.label.toLowerCase();
    if (normalized && label.includes(normalized)) {
      field.input.checked = true;
      field.input.dispatchEvent(new Event("change", { bubbles: true }));
    }
    return;
  }

  setNativeValue(field.input, answer);
}

async function processCustomQuestions(profile) {
  const fields = getAllQuestionFields();
  const completion = getProfileCompletion(profile);

  for (const field of fields) {
    const key = createQuestionKey(field.label);
    if (!key || STANDARD_KEYS.has(key)) continue;

    const stored = profile.answers[key];

    if (stored && stored.answer) {
      applyStoredAnswer(field, stored.answer);
      highlightField(field.input);
    } else {
      flagUnknownField(field.input);
      showPrompt(field);
      watchForAnswer(field, key);
    }
  }
}

function watchForAnswer(field, key) {
  const isChoice = field.type === "checkbox" || field.type === "radio";
  const eventName = isChoice ? "change" : "blur";

  const handler = async () => {
    let value = "";
    if (isChoice) {
      value = field.input.checked ? field.label : "";
    } else {
      value = field.input.value.trim();
    }

    if (!value) return;

    const profile = await getProfile();
    profile.answers[key] = {
      label: field.label,
      answer: value,
      fieldType: field.type,
      seenOn: ["greenhouse"],
      lastUpdated: Date.now(),
    };

    await saveProfile(profile);
    highlightField(field.input, "#4ade80");
  };

  field.input.addEventListener(eventName, handler);
}

let hasRun = false;

async function run() {
  if (hasRun) return;
  hasRun = true;

  const profile = await getProfile();
  const filled = fillStandardFields(profile);
  await processCustomQuestions(profile);
  console.log(`[Job Autofill] Filled ${filled} standard fields.`);
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.action === "autofill") {
    hasRun = false;
    run().then(() => sendResponse({ ok: true }));
    return true;
  }
});

function formPresent() {
  return document.querySelector(
    "form#application_form, form[action*='application'], form[action*='apply'], #application-form"
  );
}

function waitForForm() {
  if (formPresent()) {
    run();
    return;
  }

  const observer = new MutationObserver(() => {
    if (formPresent()) {
      observer.disconnect();
      run();
    }
  });

  observer.observe(document.body, { childList: true, subtree: true });

  setTimeout(() => {
    observer.disconnect();
    run();
  }, 5000);
}

waitForForm();
