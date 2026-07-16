// ==============================
// Job Form Autofill — Workday
// ==============================

(() => {
  if (typeof chrome === "undefined" || !chrome.runtime || !chrome.storage) {
    return;
  }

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

const STANDARD_KEYS = new Set([
  "first_name",
  "last_name",
  "email",
  "phone",
  "phone_number",
  "linkedin",
  "website",
  "skills",
  "technical_skills",
  "full_name",
]);

function getProfile() {
  return new Promise((resolve) => {
    const storageApi = chrome.storage?.local || window.browser?.storage?.local;
    if (!storageApi) {
      resolve({ ...DEFAULT_PROFILE });
      return;
    }

    storageApi.get("profile", (res) => {
      resolve({ ...DEFAULT_PROFILE, ...(res?.profile || {}) });
    });
  });
}

function saveProfile(profile) {
  return new Promise((resolve) => {
    const storageApi = chrome.storage?.local || window.browser?.storage?.local;
    if (!storageApi) {
      resolve();
      return;
    }

    storageApi.set({ profile }, () => resolve());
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

function findFieldBySelectors(selectors) {
  for (const selector of selectors) {
    const el = document.querySelector(selector);
    if (el) return el;
  }
  return null;
}

function findSkillInput() {
  const selectors = [
    "textarea[name*='skill']",
    "textarea[id*='skill']",
    "input[name*='skill']",
    "input[id*='skill']",
    "input[aria-label*='skill']",
    "input[placeholder*='skill']",
    "textarea[placeholder*='skill']",
    "input[data-automation-id*='skill']",
    "textarea[data-automation-id*='skill']",
  ];

  let input = findFieldBySelectors(selectors);
  if (input) return input;

  const labels = Array.from(document.querySelectorAll("label, span, div")).filter((node) => /skill|technical skill|skills/i.test(node.textContent || ""));
  for (const label of labels) {
    const forId = label.getAttribute("for");
    if (forId) {
      input = document.getElementById(forId);
      if (input) return input;
    }

    input = label.querySelector("input, textarea");
    if (input) return input;

    const container = label.closest("div, section, form") || label.parentElement;
    input = container?.querySelector("input, textarea");
    if (input) return input;
  }

  return null;
}

function findSkillAddButton(input) {
  if (!input) return null;

  const container = input.closest("div, section, form") || document;
  const candidates = Array.from(container.querySelectorAll("button, input[type='button'], input[type='submit']"));

  let best = null;
  let bestScore = 0;

  for (const button of candidates) {
    const text = ((button.textContent || button.value || "") + "").toLowerCase();
    const score =
      (/add|create|enter|apply/.test(text) ? 1 : 0) +
      (/skill|tag|token|item/.test(text) ? 1 : 0);

    if (score > bestScore) {
      bestScore = score;
      best = button;
    }
  }

  return best;
}

function dispatchEnterKey(input) {
  input.focus();
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true }));
  input.dispatchEvent(new KeyboardEvent("keypress", { key: "Enter", code: "Enter", bubbles: true }));
  input.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", code: "Enter", bubbles: true }));
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function findSkillSuggestion(input, skill) {
  if (!input || !skill) return null;

  const normalized = skill.toLowerCase().trim();
  if (!normalized) return null;

  const root = input.closest("div, section, form, li, ul, fieldset") || document;
  const candidates = Array.from(root.querySelectorAll("label, button, [role='option'], li, div, span"));

  for (const el of candidates) {
    const text = ((el.textContent || el.value || el.getAttribute("aria-label") || "") + "").toLowerCase();
    if (!text || !text.includes(normalized)) continue;

    const checkbox = el.matches('input[type="checkbox"], input[type="radio"]')
      ? el
      : el.querySelector('input[type="checkbox"], input[type="radio"]');

    if (checkbox) return checkbox;
    if (el !== input && typeof el.click === "function") return el;
  }

  return null;
}

async function selectSkillSuggestion(input, skill) {
  if (!input || !skill) return false;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const suggestion = findSkillSuggestion(input, skill);
    if (suggestion) {
      suggestion.click();
      return true;
    }

    await sleep(250);
  }

  return false;
}

async function addSkills(skills) {
  if (!skills) return false;

  const values = skills
    .split(/[,\n;]/)
    .map((skill) => skill.trim())
    .filter(Boolean);

  if (!values.length) return false;

  const input = findSkillInput();
  if (!input) return false;

  const addButton = findSkillAddButton(input);
  let added = false;

  for (const skill of values) {
    input.focus();
    setNativeValue(input, skill);
    highlightField(input);
    await sleep(2000);

    const selected = await selectSkillSuggestion(input, skill);

    if (!selected) {
      if (addButton) {
        addButton.click();
      } else {
        dispatchEnterKey(input);
      }
    }

    added = true;
    await sleep(2000);
  }

  return added;
}

async function fillStandardFields(profile) {
  const patterns = [
    [profile.firstName, ["input[name*='firstName']", "input[id*='firstName']", "input[autocomplete*='given-name']", "input[aria-label*='First Name']"]],
    [profile.lastName, ["input[name*='lastName']", "input[id*='lastName']", "input[autocomplete*='family-name']", "input[aria-label*='Last Name']"]],
    [profile.email, ["input[type='email']", "input[name*='email']", "input[id*='email']", "input[autocomplete*='email']"]],
    [profile.phone, ["input[name*='phone']", "input[id*='phone']", "input[autocomplete*='tel']", "input[aria-label*='Phone']"]],
    [profile.linkedin, ["input[name*='linkedin']", "input[id*='linkedin']", "input[aria-label*='LinkedIn']"]],
    [profile.website, ["input[name*='website']", "input[id*='website']", "input[aria-label*='Website']"]],
  ];

  let filled = 0;
  for (const [value, selectors] of patterns) {
    if (!value) continue;
    const el = findFieldBySelectors(selectors);
    if (el) {
      setNativeValue(el, value);
      highlightField(el);
      filled += 1;
    }
  }

  if (profile.skills) {
    const added = await addSkills(profile.skills);
    if (added) filled += 1;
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
      if (completion.complete) {
        showPrompt(field);
      }
      watchForAnswer(field, key);
    }
  }
}

function ensurePromptStyle() {
  if (document.getElementById("wd-autofill-styles")) return;
  const style = document.createElement("style");
  style.id = "wd-autofill-styles";
  style.textContent = `
    .wd-autofill-note {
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
  note.className = "wd-autofill-note";
  note.innerHTML = "<strong>Answer this once</strong><br />We’ll save this response and reuse it on future Workday applications.";
  field.input.parentElement?.appendChild(note);
  field.input.dataset.promptShown = "true";
  setTimeout(() => note.remove(), 4000);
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
      seenOn: ["workday"],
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
  const filled = await fillStandardFields(profile);
  await processCustomQuestions(profile);
  console.log(`[Job Autofill] Workday filled ${filled} standard fields.`);
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.action === "autofill") {
    hasRun = false;
    run().then(() => sendResponse({ ok: true }));
    return true;
  }
});

function formPresent() {
  const candidate = document.querySelector(
    "form, [data-automation-id='application-form'], [data-automation-id='jobApplicationForm'], .application-form, [data-automation-id='job-application-form']"
  );

  if (candidate) return true;

  const hasManyInputs = document.querySelectorAll("input, textarea, select").length >= 3;
  const hasWorkdayMarkers = /workday|application|candidate|resume/i.test(document.body?.innerText || "");

  return hasManyInputs && hasWorkdayMarkers;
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
})();
