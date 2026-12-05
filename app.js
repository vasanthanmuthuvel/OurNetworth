const ENTRY_COLUMNS = "id, name, category, entry_type, value, updated_at, source_kind, source_owner_id";
const REFRESH_INTERVAL_MS = 30_000;

const categoryConfig = {
  "Mutual Funds": { kind: "asset", color: "#4b9a71", icon: "M" },
  Stocks: { kind: "asset", color: "#6699c2", icon: "S" },
  "Fixed Deposits": { kind: "asset", color: "#ddac64", icon: "F" },
  Insurance: { kind: "asset", color: "#a28bc5", icon: "I" },
  "Real Estate": { kind: "asset", color: "#4daea3", icon: "R" },
  Gold: { kind: "asset", color: "#d17d69", icon: "G" },
  Cash: { kind: "asset", color: "#b8c5bd", icon: "₹" },
  Loans: { kind: "liability", color: "#d69b5a", icon: "L" },
  Other: { kind: "asset", color: "#92a39a", icon: "•" },
};

const formatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0,
});
const dateFormatter = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  year: "numeric",
});

const elements = {
  app: document.querySelector("#app-shell"),
  authGate: document.querySelector("#auth-gate"),
  authForm: document.querySelector("#auth-form"),
  authEmail: document.querySelector("#auth-email"),
  authPassword: document.querySelector("#auth-password"),
  authSubmit: document.querySelector("#auth-submit"),
  authMessage: document.querySelector("#auth-message"),
  authTitle: document.querySelector("#auth-title"),
  authDescription: document.querySelector("#auth-description"),
  authLinks: document.querySelector("#auth-links"),
  authModeToggle: document.querySelector("#auth-mode-toggle"),
  forgotPassword: document.querySelector("#forgot-password"),
  authPending: document.querySelector("#auth-pending"),
  authSetup: document.querySelector("#auth-setup"),
  resetForm: document.querySelector("#password-reset-form"),
  body: document.querySelector("#holdings-body"),
  dialog: document.querySelector("#entry-dialog"),
  form: document.querySelector("#entry-form"),
  type: document.querySelector("#entry-type"),
  category: document.querySelector("#entry-category"),
  formNote: document.querySelector("#form-note"),
  toast: document.querySelector("#toast"),
  search: document.querySelector("#search-input"),
};

let supabaseClient = null;
let entries = [];
let currentUser = null;
let householdId = null;
let activeView = "all";
let hiddenBalances = false;
let editingId = null;
let authMode = "signin";
let toastTimer;
let refreshTimer;
let refreshInProgress = false;
let refreshRequestId = 0;
let sessionGeneration = 0;
let membershipCheckUserId = null;

function formatMoney(value) {
  return formatter.format(value);
}

function entryFromRow(row) {
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    type: row.entry_type,
    value: Number(row.value),
    updated: row.updated_at ? dateFormatter.format(new Date(row.updated_at)) : "Not updated",
    sourceKind: row.source_kind || "manual",
    sourceOwnerId: row.source_owner_id,
  };
}

function setAuthMessage(message = "", isError = false) {
  elements.authMessage.textContent = message;
  elements.authMessage.hidden = !message;
  elements.authMessage.classList.toggle("error", isError);
}

function showAuthScreen(mode = "signin") {
  elements.app.hidden = true;
  elements.authGate.hidden = false;
  elements.authForm.hidden = mode !== "signin" && mode !== "signup";
  elements.authLinks.hidden = mode !== "signin" && mode !== "signup";
  elements.authPending.hidden = mode !== "pending";
  elements.authSetup.hidden = mode !== "setup";
  elements.resetForm.hidden = mode !== "recovery";
  if (mode === "recovery") {
    elements.authTitle.textContent = "Choose a new password";
    elements.authDescription.textContent = "Set a new password to secure your account.";
  }
  if (mode === "signin" || mode === "signup") setAuthMode(mode);
}

function setAuthMode(mode) {
  authMode = mode;
  const isSignup = mode === "signup";
  elements.authTitle.textContent = isSignup ? "Create your account" : "Welcome back";
  elements.authDescription.textContent = isSignup
    ? "Create your individual account. The household owner must grant access before portfolio data is available."
    : "Sign in to securely view and update your shared portfolio.";
  elements.authSubmit.textContent = isSignup ? "Create account" : "Sign in";
  elements.authPassword.autocomplete = isSignup ? "new-password" : "current-password";
  elements.authModeToggle.textContent = isSignup ? "Back to sign in" : "Create an account";
  elements.forgotPassword.hidden = isSignup;
  setAuthMessage("");
}

function showPendingMessage(title, description, errorMessage = "") {
  showAuthScreen("pending");
  document.querySelector("#pending-title").textContent = title;
  document.querySelector("#pending-description").textContent = description;
  setAuthMessage(errorMessage, Boolean(errorMessage));
}

function showToast(message) {
  window.clearTimeout(toastTimer);
  elements.toast.textContent = message;
  elements.toast.classList.add("visible");
  toastTimer = window.setTimeout(() => elements.toast.classList.remove("visible"), 3200);
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);
}

function getTotals() {
  const assets = entries.reduce((sum, entry) => sum + (entry.type === "asset" ? entry.value : 0), 0);
  const liabilities = entries.reduce((sum, entry) => sum + (entry.type === "liability" ? entry.value : 0), 0);
  return { assets, liabilities, netWorth: assets - liabilities };
}

function updateSummary() {
  const totals = getTotals();
  document.querySelectorAll('[data-value="assets"]').forEach((el) => { el.textContent = formatMoney(totals.assets); });
  document.querySelectorAll('[data-value="liabilities"]').forEach((el) => { el.textContent = formatMoney(totals.liabilities); });
  document.querySelectorAll('[data-value="netWorth"]').forEach((el) => { el.textContent = formatMoney(totals.netWorth); });

  const assetEntries = entries.filter((entry) => entry.type === "asset");
  const liabilityCount = entries.filter((entry) => entry.type === "liability").length;
  document.querySelector("#asset-count").textContent = String(assetEntries.length);
  document.querySelector("#asset-summary-count").textContent = `Across ${new Set(assetEntries.map((entry) => entry.category)).size} categories`;
  document.querySelector("#liability-summary-count").textContent = `Across ${liabilityCount} ${liabilityCount === 1 ? "entry" : "entries"}`;

  document.querySelectorAll(".money").forEach((el) => {
    if (hiddenBalances) {
      el.textContent = "••••••••";
    } else if (el.dataset.value) {
      el.textContent = formatMoney(totals[el.dataset.value]);
    }
  });
  renderAllocation(totals.assets);
}

function renderAllocation(totalAssets) {
  const grouped = entries.reduce((result, entry) => {
    if (entry.type === "asset") result.set(entry.category, (result.get(entry.category) || 0) + entry.value);
    return result;
  }, new Map());
  const categories = [...grouped.entries()].sort((a, b) => b[1] - a[1]);
  const chart = document.querySelector("#donut-chart");
  const segments = [];
  let stop = 0;

  categories.forEach(([category, value]) => {
    const end = totalAssets ? stop + (value / totalAssets) * 100 : stop;
    const color = categoryConfig[category]?.color || categoryConfig.Other.color;
    segments.push(`${color} ${stop}% ${end}%`);
    stop = end;
  });
  chart.style.background = segments.length ? `conic-gradient(${segments.join(", ")})` : "#edf1ee";
  chart.setAttribute("aria-label", totalAssets ? `Asset allocation across ${categories.length} categories` : "No assets to display");

  const legend = document.querySelector("#allocation-legend");
  if (!categories.length) {
    legend.innerHTML = '<span class="legend-empty">Add assets to see your allocation.</span>';
    return;
  }
  legend.innerHTML = categories.slice(0, 6).map(([category, value]) => {
    const color = categoryConfig[category]?.color || categoryConfig.Other.color;
    return `<div class="legend-item"><span class="legend-swatch" style="background:${color}"></span><span class="legend-label">${escapeHtml(category)}</span><span class="legend-value">${Math.round((value / totalAssets) * 100)}%</span></div>`;
  }).join("");
}

function getVisibleEntries() {
  const query = elements.search.value.trim().toLocaleLowerCase();
  return entries.filter((entry) => {
    const matchesType = activeView === "all" ||
      (activeView === "assets" && entry.type === "asset") ||
      (activeView === "liabilities" && entry.type === "liability");
    const matchesSearch = !query || `${entry.name} ${entry.category} ${entry.type}`.toLocaleLowerCase().includes(query);
    return matchesType && matchesSearch;
  });
}

function renderTable() {
  const visible = getVisibleEntries().sort((a, b) => b.value - a.value);
  elements.body.innerHTML = visible.map((entry) => {
    const category = categoryConfig[entry.category] || categoryConfig.Other;
    const categoryIndex = Object.keys(categoryConfig).indexOf(entry.category);
    const iconClass = `color-${Math.max(0, categoryIndex) % 7}`;
    const rowActions = entry.sourceKind === "zerodha"
      ? '<span class="readonly-label" title="Imported from Zerodha; refresh it from the broker">Read-only</span>'
      : `<span class="row-actions">
        <button class="row-action" type="button" data-edit="${escapeHtml(entry.id)}" aria-label="Edit ${escapeHtml(entry.name)}" title="Edit entry"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14 5 5 5M4 20l4.5-.9L19 8.6a2.1 2.1 0 0 0-3-3L5.5 16.1 4 20Z"/></svg></button>
        <button class="row-action delete" type="button" data-delete="${escapeHtml(entry.id)}" aria-label="Delete ${escapeHtml(entry.name)}" title="Delete entry"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 7h15m-13.5 0 .8 13h10.4L18 7M9 7V4h6v3m-5 4v5m4-5v5"/></svg></button>
      </span>`;
    return `<tr>
      <td><span class="holding-name"><span class="holding-icon ${iconClass}" aria-hidden="true">${escapeHtml(category.icon)}</span>${escapeHtml(entry.name)}</span></td>
      <td class="category-cell">${escapeHtml(entry.category)}</td>
      <td><span class="type-badge ${entry.type}">${entry.type === "asset" ? "Asset" : "Liability"}</span></td>
      <td class="updated-cell">${escapeHtml(entry.updated || "Not updated")}</td>
      <td class="amount-cell ${entry.type === "liability" ? "liability-amount" : ""}">${hiddenBalances ? "••••••••" : formatMoney(entry.value)}</td>
      <td>${rowActions}</td>
    </tr>`;
  }).join("");

  const empty = visible.length === 0;
  document.querySelector("#empty-state").hidden = !empty;
  document.querySelector("table").hidden = empty;
  document.querySelector("#table-count").textContent = `${visible.length} ${visible.length === 1 ? "entry" : "entries"}`;
}

function render() {
  updateSummary();
  renderTable();
}

function updateCategoryOptions(selectedCategory = "") {
  const type = elements.type.value;
  const available = Object.entries(categoryConfig).filter(([, config]) => config.kind === type);
  elements.category.innerHTML = available.map(([category]) => `<option value="${escapeHtml(category)}">${escapeHtml(category)}</option>`).join("");
  if (available.some(([category]) => category === selectedCategory)) elements.category.value = selectedCategory;
  elements.formNote.textContent = type === "asset"
    ? "For insurance, enter the current surrender value—not the sum assured."
    : "Enter the remaining amount you owe, not the original loan amount.";
}

function openDialog(entry = null) {
  editingId = entry?.id || null;
  elements.form.reset();
  elements.type.value = entry?.type || "asset";
  updateCategoryOptions(entry?.category || "");
  if (entry) {
    elements.form.elements.name.value = entry.name;
    elements.form.elements.value.value = entry.value;
  }
  document.querySelector("#dialog-title").textContent = entry ? "Edit entry" : "Add an entry";
  document.querySelector("#save-entry-button").textContent = entry ? "Save changes" : "Save entry";
  elements.dialog.showModal();
  elements.form.elements.name.focus();
}

function closeDialog() {
  elements.dialog.close();
}

function setSyncStatus(message, failed = false) {
  const status = document.querySelector(".updated-label");
  status.innerHTML = `<span class="status-dot${failed ? " status-error" : ""}"></span> ${escapeHtml(message)}`;
}

async function loadEntriesFromCloud() {
  if (!supabaseClient || !householdId || refreshInProgress) return;
  refreshInProgress = true;
  const requestId = ++refreshRequestId;
  const generation = sessionGeneration;
  const requestedHouseholdId = householdId;
  let result;
  try {
    result = await supabaseClient
      .from("portfolio_entries")
      .select(ENTRY_COLUMNS)
      .eq("household_id", requestedHouseholdId)
      .order("updated_at", { ascending: false });
  } catch (error) {
    if (requestId === refreshRequestId && generation === sessionGeneration) {
      refreshInProgress = false;
      console.error("Could not sync portfolio entries.", error);
      setSyncStatus("Sync issue", true);
      showToast("Could not sync your portfolio. Check your connection and try again.");
    }
    return false;
  }
  if (requestId !== refreshRequestId || generation !== sessionGeneration || requestedHouseholdId !== householdId) return false;
  refreshInProgress = false;

  const { data, error } = result;
  if (error) {
    console.error("Could not sync portfolio entries.", error);
    setSyncStatus("Sync issue", true);
    showToast("Could not sync your portfolio. Check your connection and try again.");
    return false;
  }
  entries = data.map(entryFromRow);
  setSyncStatus("Synced to household");
  render();
  return true;
}

async function handleSession(session) {
  if (!session) {
    sessionGeneration += 1;
    refreshRequestId += 1;
    currentUser = null;
    householdId = null;
    entries = [];
    refreshInProgress = false;
    membershipCheckUserId = null;
    window.clearInterval(refreshTimer);
    showAuthScreen("signin");
    return;
  }

  if (currentUser?.id === session.user.id && householdId && !elements.app.hidden) {
    return loadEntriesFromCloud();
  }
  if (membershipCheckUserId === session.user.id) return;
  if (currentUser?.id !== session.user.id) {
    sessionGeneration += 1;
    refreshRequestId += 1;
    refreshInProgress = false;
    currentUser = session.user;
    entries = [];
  }
  const generation = sessionGeneration;
  membershipCheckUserId = session.user.id;
  householdId = null;
  showPendingMessage("Checking household access…", "Your portfolio is only loaded after access is verified.");

  const { data: membership, error } = await supabaseClient
    .from("household_members")
    .select("household_id, role")
    .maybeSingle();
  if (membershipCheckUserId === session.user.id) membershipCheckUserId = null;
  if (generation !== sessionGeneration || currentUser?.id !== session.user.id) return;
  if (error) {
    console.error("Could not verify household membership.", error);
    showPendingMessage(
      "Could not verify household access.",
      "Check that the Supabase database setup is complete, then try signing in again.",
      error.message,
    );
    return;
  }
  if (!membership) {
    showPendingMessage(
      "This account is not part of the household yet.",
      "Ask the household owner to add this email in Supabase. No portfolio data is available until access is granted.",
    );
    return;
  }

  householdId = membership.household_id;
  document.querySelector(".profile-text strong").textContent = session.user.email || "Household member";
  document.querySelector(".profile-text small").textContent = membership.role === "owner" ? "Household owner" : "Household member";
  document.querySelector(".avatar").textContent = (session.user.email || "U").slice(0, 1).toUpperCase();
  document.querySelector("#date-label").textContent = dateFormatter.format(new Date()).toLocaleUpperCase();
  const loaded = await loadEntriesFromCloud();
  if (!loaded) {
    householdId = null;
    showPendingMessage("Could not load your portfolio.", "Check your connection and try signing in again.");
    return;
  }
  await updateKiteConnectionStatus();
  elements.authGate.hidden = true;
  elements.app.hidden = false;
  window.clearInterval(refreshTimer);
  refreshTimer = window.setInterval(() => {
    if (document.visibilityState === "visible") loadEntriesFromCloud();
  }, REFRESH_INTERVAL_MS);
  handleKiteCallbackResult();
}

function handleKiteCallbackResult() {
  const url = new URL(window.location.href);
  const result = url.searchParams.get("kite");
  if (!result) return;
  url.searchParams.delete("kite");
  window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
  if (result === "connected") {
    showToast("Zerodha account connected. Click Sync stocks to import holdings.");
    updateKiteConnectionStatus();
  } else {
    showToast("Zerodha connection did not complete. Try connecting again.");
  }
}

async function updateKiteConnectionStatus() {
  if (!supabaseClient || !currentUser || !householdId) return;
  const { data, error } = await supabaseClient.functions.invoke("kite-status", { body: {} });
  if (error) {
    console.warn("Could not check Zerodha connection status.", error);
    return;
  }
  document.querySelector("#kite-connect-button").hidden = data?.connected === true;
  document.querySelector("#kite-sync-button").hidden = data?.connected !== true;
}

async function connectZerodha() {
  const button = document.querySelector("#kite-connect-button");
  button.disabled = true;
  const { data, error } = await supabaseClient.functions.invoke("kite-auth-start", { body: {} });
  button.disabled = false;
  if (error || !data?.loginUrl) {
    console.error("Could not start Zerodha sign-in.", error || data);
    showToast(data?.error || "Could not start Zerodha sign-in. Check the Edge Function setup.");
    return;
  }
  window.location.assign(data.loginUrl);
}

async function syncZerodha() {
  const button = document.querySelector("#kite-sync-button");
  button.disabled = true;
  button.textContent = "Syncing…";
  const { data, error } = await supabaseClient.functions.invoke("kite-sync", { body: {} });
  button.disabled = false;
  button.textContent = "Sync stocks";
  if (error || data?.error) {
    console.error("Could not sync Zerodha holdings.", error || data);
    if (data?.code === "KITE_NOT_CONNECTED" || data?.code === "KITE_REAUTH_REQUIRED") {
      document.querySelector("#kite-connect-button").hidden = false;
      document.querySelector("#kite-sync-button").hidden = true;
    }
    showToast(data?.error || "Could not sync Zerodha holdings. Check the Edge Function setup.");
    return;
  }
  await loadEntriesFromCloud();
  showToast(`${data.synced} Zerodha ${data.synced === 1 ? "holding" : "holdings"} synced at last traded prices.`);
}

async function initialize() {
  const config = window.OUR_NET_WORTH_CONFIG || {};
  if (!config.supabaseUrl || !config.supabaseAnonKey || !window.supabase?.createClient) {
    showAuthScreen("setup");
    return;
  }

  supabaseClient = window.supabase.createClient(config.supabaseUrl, config.supabaseAnonKey);
  const { data, error } = await supabaseClient.auth.getSession();
  if (error) {
    console.error("Could not restore the sign-in session.", error);
    showAuthScreen("signin");
    setAuthMessage("Could not restore your sign-in session. Reload the page and try again.", true);
    return;
  }
  if (data?.session) await handleSession(data.session);
  else showAuthScreen("signin");

  supabaseClient.auth.onAuthStateChange((event, session) => {
    window.setTimeout(() => {
      if (event === "PASSWORD_RECOVERY") {
        showAuthScreen("recovery");
        setAuthMessage("Choose a new password for your account.");
      } else {
        handleSession(session).catch((error) => {
          console.error("Could not restore household access.", error);
          showPendingMessage("Could not verify household access.", "Try signing out and signing in again.", error.message);
        });
      }
    }, 0);
  });
}

async function saveEntry(entry) {
  const payload = {
    household_id: householdId,
    name: entry.name,
    category: entry.category,
    entry_type: entry.type,
    value: entry.value,
  };
  const query = editingId
    ? supabaseClient.from("portfolio_entries").update(payload).eq("id", editingId).eq("household_id", householdId)
    : supabaseClient.from("portfolio_entries").insert(payload);
  const { error } = await query;
  if (error) {
    console.error("Could not save portfolio entry.", error);
    showToast("Could not save this entry. Check your connection and try again.");
    return false;
  }
  return await loadEntriesFromCloud() ? "saved" : "refresh-failed";
}

async function deleteEntry(id, name) {
  if (!window.confirm(`Delete "${name}" from your shared portfolio?`)) return;
  const { error } = await supabaseClient
    .from("portfolio_entries")
    .delete()
    .eq("id", id)
    .eq("household_id", householdId);
  if (error) {
    console.error("Could not delete portfolio entry.", error);
    showToast("Could not delete this entry. Check your connection and try again.");
    return;
  }
  const refreshed = await loadEntriesFromCloud();
  showToast(refreshed ? "Entry deleted." : "Entry deleted, but the latest portfolio could not be loaded. Reload to verify.");
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  const source = text.replace(/^\uFEFF/, "");

  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (quoted) {
      if (char === '"' && source[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
    } else if (char === '"' && field.length === 0) {
      quoted = true;
    } else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && source[index + 1] === "\n") index += 1;
      row.push(field);
      if (row.some((cell) => cell.trim())) rows.push(row);
      row = [];
      field = "";
    } else {
      field += char;
    }
  }
  if (quoted) throw new Error("The CSV file contains an unclosed quoted field.");
  row.push(field);
  if (row.some((cell) => cell.trim())) rows.push(row);
  return rows;
}

async function importCsvFile(file) {
  if (file.size > 5 * 1024 * 1024) {
    showToast("CSV files must be smaller than 5 MB.");
    return;
  }
  let rows;
  try {
    rows = parseCsv(await file.text());
  } catch (error) {
    showToast(error.message);
    return;
  }
  const headers = rows.shift()?.map((header) => header.trim().toLocaleLowerCase()) || [];
  const columns = {
    name: headers.indexOf("name"),
    type: headers.indexOf("type"),
    category: headers.indexOf("category"),
    value: headers.indexOf("current value (inr)"),
  };
  if (Object.values(columns).some((column) => column < 0)) {
    showToast("This CSV is missing OurNetWorth columns. Export a CSV from the previous app and try again.");
    return;
  }

  const imported = [];
  for (const [index, row] of rows.entries()) {
    const name = row[columns.name]?.trim();
    const type = row[columns.type]?.trim().toLocaleLowerCase();
    const category = row[columns.category]?.trim();
    const value = Number(row[columns.value]?.replaceAll(",", "").trim());
    if (!name || (type !== "asset" && type !== "liability") ||
      categoryConfig[category]?.kind !== type || !Number.isFinite(value) || value <= 0) {
      showToast(`CSV row ${index + 2} has an invalid name, category, type, or value. Nothing was imported.`);
      return;
    }
    imported.push({
      household_id: householdId,
      name,
      category,
      entry_type: type,
      value,
    });
  }
  if (!imported.length) {
    showToast("This CSV contains no entries to import.");
    return;
  }
  if (!window.confirm(`Import ${imported.length} entries into the shared household portfolio? This adds a copy; it does not replace existing entries.`)) return;

  const { error } = await supabaseClient.from("portfolio_entries").insert(imported);
  if (error) {
    console.error("Could not import CSV entries.", error);
    showToast("Import failed. No entries were added; check the CSV and try again.");
    return;
  }
  const refreshed = await loadEntriesFromCloud();
  showToast(refreshed
    ? `${imported.length} ${imported.length === 1 ? "entry" : "entries"} imported.`
    : "Entries were imported, but the latest portfolio could not be loaded. Reload to verify.");
}

document.querySelectorAll(".nav-item").forEach((button) => {
  button.addEventListener("click", () => {
    activeView = button.dataset.view;
    document.querySelectorAll(".nav-item").forEach((item) => {
      item.classList.toggle("active", item.dataset.view === activeView);
    });
    const headings = {
      all: ["Overview", "Your portfolio", "Everything you own and owe, all in one place."],
      assets: ["My assets", "Your assets", "Everything you own, across your portfolio."],
      liabilities: ["Liabilities", "Your liabilities", "The outstanding balances you owe."],
    };
    const [crumb, title, description] = headings[activeView];
    document.querySelector("#page-crumb").textContent = crumb;
    document.querySelector("#holdings-title").textContent = title;
    document.querySelector("#holdings-description").textContent = description;
    renderTable();
    document.querySelector("#holdings-section").scrollIntoView({ behavior: "smooth", block: "start" });
  });
});

["#add-asset-top", "#quick-add-button", "#holdings-add-button", "#empty-add-button"].forEach((selector) => {
  document.querySelector(selector).addEventListener("click", () => openDialog());
});
document.querySelector("#view-assets-button").addEventListener("click", () => {
  document.querySelector('.nav-item[data-view="assets"]').click();
});
document.querySelector("#kite-connect-button").addEventListener("click", connectZerodha);
document.querySelector("#kite-sync-button").addEventListener("click", syncZerodha);
document.querySelector("#close-dialog").addEventListener("click", () => elements.dialog.close());
document.querySelector("#cancel-dialog").addEventListener("click", () => elements.dialog.close());
elements.type.addEventListener("change", () => updateCategoryOptions());
elements.search.addEventListener("input", renderTable);
elements.dialog.addEventListener("click", (event) => {
  if (event.target === elements.dialog) elements.dialog.close();
});

elements.form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const data = new FormData(elements.form);
  const entry = {
    name: String(data.get("name")).trim(),
    category: String(data.get("category")),
    type: String(data.get("type")),
    value: Number(data.get("value")),
  };
  if (!entry.name || entry.name.length > 60 || !Number.isFinite(entry.value) || entry.value <= 0 ||
    categoryConfig[entry.category]?.kind !== entry.type) {
    showToast("Enter a name, category, and value greater than zero.");
    return;
  }
  const button = document.querySelector("#save-entry-button");
  button.disabled = true;
  const saved = await saveEntry(entry);
  button.disabled = false;
  if (!saved) return;
  elements.dialog.close();
  showToast(saved === "refresh-failed"
    ? "Entry saved, but the latest portfolio could not be loaded. Reload to verify."
    : (editingId ? "Entry updated." : "Entry added."));
  editingId = null;
});

elements.body.addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button) return;
  if (button.dataset.edit) {
    const entry = entries.find((item) => item.id === button.dataset.edit);
    if (entry) openDialog(entry);
  }
  if (button.dataset.delete) {
    const entry = entries.find((item) => item.id === button.dataset.delete);
    if (entry) deleteEntry(entry.id, entry.name);
  }
});

document.querySelector("#balance-toggle").addEventListener("click", (event) => {
  hiddenBalances = !hiddenBalances;
  const button = event.currentTarget;
  button.setAttribute("aria-label", hiddenBalances ? "Show balances" : "Hide balances");
  button.title = hiddenBalances ? "Show balances" : "Hide balances";
  render();
});

document.querySelector("#privacy-info").addEventListener("click", () => {
  showToast("Only accounts in your Supabase household can access these entries. Zerodha tokens stay server-side.");
});

document.querySelector("#export-button").addEventListener("click", () => {
  const rows = [["Name", "Type", "Category", "Current value (INR)", "Last updated", "Source"]];
  entries.forEach((entry) => rows.push([
    entry.name, entry.type, entry.category, String(entry.value), entry.updated || "",
    entry.sourceKind === "zerodha" ? "Zerodha" : "Manual",
  ]));
  const csv = rows.map((row) => row.map((field) => `"${String(field).replaceAll('"', '""')}"`).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "our-net-worth-portfolio.csv";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast("Portfolio exported as CSV.");
});

document.querySelector("#import-button").addEventListener("click", () => {
  document.querySelector("#import-file").click();
});
document.querySelector("#import-file").addEventListener("change", (event) => {
  const [file] = event.target.files;
  if (file) importCsvFile(file);
  event.target.value = "";
});

document.querySelector("#sign-out-button").addEventListener("click", async () => {
  const { error: signOutError } = await supabaseClient.auth.signOut();
  if (signOutError) {
    console.error("Could not sign out.", signOutError);
    showToast("Could not sign out. Try again.");
  }
});
document.querySelector("#pending-sign-out").addEventListener("click", async () => {
  const { error } = await supabaseClient.auth.signOut();
  if (error) setAuthMessage("Could not sign out. Try again.", true);
});

elements.authModeToggle.addEventListener("click", () => {
  showAuthScreen(authMode === "signin" ? "signup" : "signin");
});

elements.authForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!supabaseClient) return;
  const email = elements.authEmail.value.trim();
  const password = elements.authPassword.value;
  elements.authSubmit.disabled = true;
  setAuthMessage("");
  const result = authMode === "signup"
    ? await supabaseClient.auth.signUp({ email, password, options: { emailRedirectTo: window.location.href } })
    : await supabaseClient.auth.signInWithPassword({ email, password });
  elements.authSubmit.disabled = false;
  if (result.error) {
    setAuthMessage(result.error.message, true);
    return;
  }
  if (authMode === "signup" && !result.data.session) {
    setAuthMessage("Account created. Check your email to confirm it, then sign in.");
  } else if (result.data.session) {
    await handleSession(result.data.session);
  } else {
    setAuthMessage("Sign-in completed, but no session was returned. Try signing in again.", true);
  }
});

elements.forgotPassword.addEventListener("click", async () => {
  if (!supabaseClient) return;
  const email = elements.authEmail.value.trim();
  if (!email) {
    setAuthMessage("Enter your email address first.");
    elements.authEmail.focus();
    return;
  }
  const { error } = await supabaseClient.auth.resetPasswordForEmail(email, { redirectTo: window.location.href });
  if (error) {
    setAuthMessage(error.message, true);
    return;
  }
  setAuthMessage("If an account exists for that email, a password reset link has been sent.");
});

elements.resetForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const password = document.querySelector("#new-password").value;
  const confirmation = document.querySelector("#confirm-password").value;
  if (password !== confirmation) {
    setAuthMessage("The passwords do not match.", true);
    return;
  }
  const { error } = await supabaseClient.auth.updateUser({ password });
  if (error) {
    setAuthMessage(error.message, true);
    return;
  }
  const { error: signOutError } = await supabaseClient.auth.signOut();
  if (signOutError) {
    setAuthMessage("Password updated, but sign-out failed. Sign out manually before closing this device.", true);
    return;
  }
  showAuthScreen("signin");
  setAuthMessage("Password updated. Sign in with your new password.");
});

window.addEventListener("focus", () => {
  if (currentUser && householdId) loadEntriesFromCloud();
});

initialize().catch((error) => {
  console.error("Could not initialize OurNetWorth.", error);
  showAuthScreen("setup");
  setAuthMessage("Could not initialize sign-in. Check the Supabase configuration and reload.", true);
});
