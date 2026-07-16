const DEFAULT_PROFILE = {
  firstName: "",
  lastName: "",
  email: "",
  phone: "",
  linkedin: "",
  website: "",
  skills: "",
  answers: {},
};

const profileFields = ["firstName", "lastName", "email", "phone", "linkedin", "website", "skills"];
const requiredFields = ["firstName", "lastName", "email", "phone"];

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

function getMissingFields(profile) {
  return requiredFields.filter((key) => !String(profile[key] || "").trim());
}

function setStatus(message, type = "info") {
  const statusEl = document.getElementById("status");
  statusEl.textContent = message;
  statusEl.className = `status ${type}`;
}

function collectProfileFromForm() {
  return profileFields.reduce((acc, key) => {
    acc[key] = document.getElementById(key)?.value?.trim() || "";
    return acc;
  }, { answers: {} });
}

function populateForm(profile) {
  profileFields.forEach((key) => {
    const input = document.getElementById(key);
    if (input) input.value = profile[key] || "";
  });
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\"/g, "&quot;");
}

async function renderAnswers() {
  const profile = await getProfile();
  const list = document.getElementById("answersList");
  const entries = Object.entries(profile.answers || {});

  if (!entries.length) {
    list.innerHTML = '<p class="hint">No custom answers saved yet. Answer a Greenhouse question once and it will appear here.</p>';
    return;
  }

  list.innerHTML = entries
    .map(([key, item]) => {
      return `
        <div class="answer-card">
          <div class="answer-header">
            <strong>${escapeHtml(item.label || key)}</strong>
            <button class="delete-answer" data-key="${escapeHtml(key)}">Delete</button>
          </div>
          <p>${escapeHtml(item.answer || "")}</p>
        </div>
      `;
    })
    .join("");
}

async function saveCurrentProfile() {
  const profile = collectProfileFromForm();
  const existing = await getProfile();
  profile.answers = existing.answers || {};

  const missing = getMissingFields(profile);
  if (missing.length) {
    setStatus(`Please fill in: ${missing.join(", ")}.`, "warning");
    return;
  }

  await saveProfile(profile);
  setStatus("Profile saved. Unknown Greenhouse questions will be learned and reused.", "success");
  await renderAnswers();
}

function setupTabs() {
  document.querySelectorAll(".tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      document.querySelectorAll(".tab").forEach((t) => t.classList.remove("active"));
      document.querySelectorAll(".tab-panel").forEach((panel) => panel.classList.remove("active"));

      tab.classList.add("active");
      document.getElementById(tab.dataset.tab)?.classList.add("active");
    });
  });
}

function sendAutofillToTab(tabId, attempt = 0) {
  return new Promise((resolve) => {
    chrome.tabs.sendMessage(tabId, { action: "autofill" }, () => {
      if (!chrome.runtime.lastError) {
        resolve(true);
        return;
      }

      if (attempt < 3) {
        setTimeout(() => resolve(sendAutofillToTab(tabId, attempt + 1)), 800);
        return;
      }

      resolve(false);
    });
  });
}

async function runAutofill() {
  const profile = await getProfile();
  const missing = getMissingFields(profile);

  if (missing.length) {
    setStatus(`Please finish your profile first. Missing: ${missing.join(", ")}.`, "warning");
    return;
  }

  chrome.tabs.query({ active: true, currentWindow: true }, async (tabs) => {
    const tab = tabs[0];
    if (!tab?.id) {
      setStatus("Open a Greenhouse or Workday application page and try again.", "warning");
      return;
    }

    const delivered = await sendAutofillToTab(tab.id);
    if (!delivered) {
      setStatus("The page did not respond. Reload the extension and try again on the application form.", "warning");
      return;
    }

    setStatus("Autofill started on this page.", "success");
  });
}

async function deleteAnswer(key) {
  const profile = await getProfile();
  delete profile.answers[key];
  await saveProfile(profile);
  await renderAnswers();
  setStatus("Saved answer removed.", "success");
}

async function initializePopup() {
  setupTabs();
  const profile = await getProfile();
  populateForm(profile);
  await renderAnswers();

  const missing = getMissingFields(profile);
  if (missing.length) {
    setStatus(`Start by filling your details below. Missing: ${missing.join(", ")}.`, "warning");
  } else {
    setStatus("Profile ready. You can autofill a Greenhouse page now.", "success");
  }

  document.getElementById("save").addEventListener("click", saveCurrentProfile);
  document.getElementById("autofill").addEventListener("click", runAutofill);

  document.getElementById("answersList").addEventListener("click", (event) => {
    const button = event.target.closest(".delete-answer");
    if (button?.dataset.key) {
      deleteAnswer(button.dataset.key);
    }
  });
}

document.addEventListener("DOMContentLoaded", initializePopup);
