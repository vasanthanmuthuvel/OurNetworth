const ENTRY_COLUMNS = "id, name, holder, category, entry_type, value, quantity_grams, gold_purity_karat, cas_transactions, updated_at, source_kind, source_owner_id";
const REFRESH_INTERVAL_MS = 30_000;
const GOLD_PRICE_URL = "https://www.goodreturns.in/gold-rates/chennai.html";

const categoryConfig = {
  "Mutual Funds": { kind: "asset", color: "#4b9a71", icon: "M" },
  Stocks: { kind: "asset", color: "#6699c2", icon: "S" },
  "Fixed Deposits": { kind: "asset", color: "#ddac64", icon: "F" },
  Insurance: { kind: "asset", color: "#a28bc5", icon: "I" },
  "Real Estate": { kind: "asset", color: "#4daea3", icon: "R" },
  NPS: { kind: "asset", color: "#7189b8", icon: "N" },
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
const textCollator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
const goldCurrencyFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 2,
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
  categoryFilter: document.querySelector("#category-filter"),
  goldWeightField: document.querySelector("#gold-weight-field"),
  goldWeight: document.querySelector("#gold-weight"),
  goldPurityField: document.querySelector("#gold-purity-field"),
  goldPurity: document.querySelector("#gold-purity"),
  goldRatePanel: document.querySelector("#gold-rate-panel"),
  goldRateStatus: document.querySelector("#gold-rate-status"),
  goldRateRefresh: document.querySelector("#gold-rate-refresh"),
  value: document.querySelector("#entry-value"),
  saveEntryButton: document.querySelector("#save-entry-button"),
  mutualFundBulkActions: document.querySelector("#mutual-fund-bulk-actions"),
  mutualFundSelectionCount: document.querySelector("#mutual-fund-selection-count"),
  selectVisibleMutualFunds: document.querySelector("#select-visible-mutual-funds"),
  clearMutualFundSelection: document.querySelector("#clear-mutual-fund-selection"),
  deleteSelectedMutualFunds: document.querySelector("#delete-selected-mutual-funds"),
};

const selectedMutualFundIds = new Set();
let supabaseClient = null;
let entries = [];
let currentUser = null;
let householdId = null;
let mfPortfolioSnapshots = [];
let mfSnapshotStatus = "loading";
let mfSnapshotErrorMessage = "";
let mfSnapshotHouseholdId = null;
let mfSnapshotPayload = null;
let mfSnapshotSyncInProgress = false;
let mfSnapshotSyncRequestId = 0;
let mfSnapshotErrorNotified = false;
let activeView = "all";
let sortColumn = "value";
let sortDirection = "desc";
let hiddenBalances = false;
let mutualFundDeleteInProgress = false;
let goldRatesByPurity = null;
let goldQuoteUpdatedLabel = "";
let goldRateRequestId = 0;
let editingId = null;
let toastTimer;
let refreshTimer;
let refreshInProgress = false;
let refreshRequestId = 0;
let sessionGeneration = 0;
let membershipCheckUserId = null;

function formatMoney(value) {
  return formatter.format(value);
}

function getDefaultHolder() {
  const metadata = currentUser?.user_metadata || {};
  const name = metadata.full_name || metadata.name;
  return String(name || currentUser?.email || "").trim().slice(0, 80) || "Unassigned";
}

function entryFromRow(row) {
  return {
    id: row.id,
    name: row.name,
    holder: row.holder || "Unassigned",
    category: row.category,
    type: row.entry_type,
    value: Number(row.value),
    quantityGrams: row.quantity_grams == null ? null : Number(row.quantity_grams),
    goldPurityKarat: row.gold_purity_karat == null ? null : Number(row.gold_purity_karat),
    casTransactions: Array.isArray(row.cas_transactions) ? row.cas_transactions : [],
    updated: row.updated_at ? dateFormatter.format(new Date(row.updated_at)) : "Not updated",
    updatedTimestamp: row.updated_at ? new Date(row.updated_at).getTime() : 0,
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
  elements.authForm.hidden = mode !== "signin";
  elements.authLinks.hidden = mode !== "signin";
  elements.authPending.hidden = mode !== "pending";
  elements.authSetup.hidden = mode !== "setup";
  elements.resetForm.hidden = mode !== "recovery";
  if (mode === "recovery") {
    elements.authTitle.textContent = "Choose a new password";
    elements.authDescription.textContent = "Set a new password to secure your account.";
  } else if (mode === "signin") {
    elements.authTitle.textContent = "Welcome back";
    elements.authDescription.textContent = "Sign in to securely view and update your shared portfolio.";
    elements.authSubmit.textContent = "Sign in";
    elements.authPassword.autocomplete = "current-password";
  }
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
  chart.style.background = segments.length ? `conic-gradient(${segments.join(", ")})` : "#343a43";
  chart.setAttribute("aria-label", totalAssets ? `Asset allocation across ${categories.length} categories` : "No assets to display");

  const legend = document.querySelector("#allocation-legend");
  if (!categories.length) {
    legend.innerHTML = '<span class="legend-empty">Add assets to see your allocation.</span>';
    return;
  }
  legend.innerHTML = categories.slice(0, 6).map(([category, value]) => {
    const color = categoryConfig[category]?.color || categoryConfig.Other.color;
    const share = totalAssets ? (value / totalAssets) * 100 : 0;
    return `<div class="legend-item">
      <span class="legend-swatch" style="background:${color}"></span>
      <span class="legend-label">${escapeHtml(category)}</span>
      <span class="legend-value">${Math.round(share)}%</span>
      <span class="legend-bar-track" aria-hidden="true"><span class="legend-bar-fill" style="width:${share}%;background:${color}"></span></span>
    </div>`;
  }).join("");
}

function renderTopHoldings() {
  const list = document.querySelector("#holdings-chart-list");
  const description = document.querySelector("#holdings-chart-description");
  const count = document.querySelector("#holdings-chart-count");
  const assets = entries
    .filter((entry) => entry.type === "asset" && Number.isFinite(entry.value) && entry.value > 0)
    .sort((a, b) => b.value - a.value);

  if (!assets.length) {
    count.textContent = "0 ASSETS";
    description.textContent = "Add assets to compare their current values.";
    list.innerHTML = '<li class="holdings-chart-empty">No asset values to chart yet.</li>';
    return;
  }

  const totalAssets = assets.reduce((total, entry) => total + entry.value, 0);
  const topValue = assets[0].value;
  const topAssets = assets.slice(0, 5);
  count.textContent = `TOP ${topAssets.length} OF ${assets.length} ASSETS`;
  description.textContent = "Ranked by current value; this is a snapshot, not historical performance.";
  list.innerHTML = topAssets.map((entry) => {
    const categoryColor = categoryConfig[entry.category]?.color || categoryConfig.Other.color;
    const share = totalAssets ? (entry.value / totalAssets) * 100 : 0;
    const barWidth = (entry.value / topValue) * 100;
    return `<li class="holdings-chart-row">
      <div class="holdings-chart-heading">
        <span class="holdings-chart-name"><span class="holdings-chart-dot" style="background:${categoryColor}"></span>${escapeHtml(entry.name)}</span>
        <strong class="holdings-chart-value">${hiddenBalances ? "••••••••" : formatMoney(entry.value)}</strong>
      </div>
      <div class="holdings-chart-track" aria-hidden="true"><span style="width:${barWidth}%;background:${categoryColor}"></span></div>
      <div class="holdings-chart-meta">${escapeHtml(entry.category)} <span aria-hidden="true">·</span> ${share.toFixed(1)}% of assets</div>
    </li>`;
  }).join("");
}

function getVisibleEntries() {
  const query = elements.search.value.trim().toLocaleLowerCase();
  const selectedCategory = elements.categoryFilter.value;
  return entries.filter((entry) => {
    const matchesType = activeView === "all" ||
      (activeView === "assets" && entry.type === "asset") ||
      (activeView === "liabilities" && entry.type === "liability");
    const matchesSearch = !query || `${entry.name} ${entry.holder} ${entry.category} ${entry.type}`.toLocaleLowerCase().includes(query);
    const matchesCategory = !selectedCategory || entry.category === selectedCategory;
    return matchesType && matchesSearch && matchesCategory;
  });
}

function updateCategoryFilterOptions() {
  const selectedCategory = elements.categoryFilter.value;
  const categories = [...new Set(entries
    .filter((entry) => activeView === "all" ||
      (activeView === "assets" && entry.type === "asset") ||
      (activeView === "liabilities" && entry.type === "liability"))
    .map((entry) => entry.category))]
    .sort(textCollator.compare);
  elements.categoryFilter.innerHTML = '<option value="">All categories</option>' +
    categories.map((category) => `<option value="${escapeHtml(category)}">${escapeHtml(category)}</option>`).join("");
  elements.categoryFilter.value = categories.includes(selectedCategory) ? selectedCategory : "";
}

function compareEntries(left, right) {
  let comparison;
  if (sortColumn === "value") {
    comparison = left.value - right.value;
  } else if (sortColumn === "updated") {
    const leftTime = Number.isFinite(left.updatedTimestamp) ? left.updatedTimestamp : 0;
    const rightTime = Number.isFinite(right.updatedTimestamp) ? right.updatedTimestamp : 0;
    comparison = leftTime - rightTime;
  } else {
    comparison = textCollator.compare(left[sortColumn] || "", right[sortColumn] || "");
  }
  if (comparison === 0) return textCollator.compare(left.name, right.name);
  return comparison * (sortDirection === "asc" ? 1 : -1);
}

function updateMutualFundBulkActions(visibleEntries) {
  const visibleMutualFunds = visibleEntries.filter((entry) =>
    entry.category === "Mutual Funds" && entry.sourceKind !== "zerodha");
  const visibleIds = new Set(visibleMutualFunds.map((entry) => entry.id));
  for (const id of selectedMutualFundIds) {
    if (!visibleIds.has(id)) selectedMutualFundIds.delete(id);
  }

  const selectedCount = selectedMutualFundIds.size;
  elements.mutualFundBulkActions.hidden = visibleMutualFunds.length === 0;
  elements.mutualFundSelectionCount.textContent =
    `${selectedCount} mutual fund${selectedCount === 1 ? "" : "s"} selected`;
  elements.selectVisibleMutualFunds.disabled =
    visibleMutualFunds.length === 0 || mutualFundDeleteInProgress;
  elements.clearMutualFundSelection.hidden = selectedCount === 0;
  elements.clearMutualFundSelection.disabled = mutualFundDeleteInProgress;
  elements.deleteSelectedMutualFunds.disabled =
    selectedCount === 0 || mutualFundDeleteInProgress;
  elements.deleteSelectedMutualFunds.textContent =
    `Delete selected${selectedCount ? ` (${selectedCount})` : ""}`;
  elements.body.querySelectorAll("input[data-select-mutual-fund]").forEach((checkbox) => {
    checkbox.disabled = mutualFundDeleteInProgress;
  });
}

function renderTable() {
  const visible = getVisibleEntries().sort(compareEntries);
  updateMutualFundBulkActions(visible);
  document.querySelectorAll("th[data-sort-column]").forEach((header) => {
    const active = header.dataset.sortColumn === sortColumn;
    header.setAttribute("aria-sort", active
      ? sortDirection === "asc" ? "ascending" : "descending"
      : "none");
    header.querySelector(".sort-indicator").textContent = active
      ? sortDirection === "asc" ? "↑" : "↓"
      : "↕";
  });
  elements.body.innerHTML = visible.map((entry) => {
    const category = categoryConfig[entry.category] || categoryConfig.Other;
    const categoryIndex = Object.keys(categoryConfig).indexOf(entry.category);
    const iconClass = `color-${Math.max(0, categoryIndex) % 7}`;
    const transactions = entry.category === "Mutual Funds" && Array.isArray(entry.casTransactions)
      ? entry.casTransactions
      : [];
    const hasTransactions = transactions.length > 0;
    const transactionsExpanded = hasTransactions && expandedMutualFundIds.has(entry.id);
    const transactionTotal = transactions.reduce((sum, transaction) =>
      sum + (Number.isFinite(transaction.amount) ? transaction.amount : 0), 0);
    const goldDetail = entry.category === "Gold" && entry.quantityGrams != null && entry.goldPurityKarat != null
      ? `<small class="holding-detail">${Number(entry.quantityGrams).toLocaleString("en-IN", { maximumFractionDigits: 3 })} g · ${entry.goldPurityKarat}K</small>`
      : "";
    const entryName = hasTransactions
      ? `<button class="holding-expand-button" type="button" data-toggle-transactions="${escapeHtml(entry.id)}" aria-expanded="${transactionsExpanded}"><span>${escapeHtml(entry.name)}</span><small>${transactions.length} SIP/ISIP transaction${transactions.length === 1 ? "" : "s"}</small></button>`
      : `<span>${escapeHtml(entry.name)}</span>`;
    const selectionControl = entry.category === "Mutual Funds" && entry.sourceKind !== "zerodha"
      ? `<label class="mutual-fund-row-select"><input type="checkbox" data-select-mutual-fund="${escapeHtml(entry.id)}" aria-label="Select ${escapeHtml(entry.name)} for bulk deletion"${selectedMutualFundIds.has(entry.id) ? " checked" : ""}${mutualFundDeleteInProgress ? " disabled" : ""}></label>`
      : "";
    const rowActions = entry.sourceKind === "zerodha"
      ? '<span class="readonly-label" title="Imported from Zerodha; refresh it from the broker">Read-only</span>'
      : `<span class="row-actions">
        ${selectionControl}
        <button class="row-action" type="button" data-edit="${escapeHtml(entry.id)}" aria-label="Edit ${escapeHtml(entry.name)}" title="Edit entry"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14 5 5 5M4 20l4.5-.9L19 8.6a2.1 2.1 0 0 0-3-3L5.5 16.1 4 20Z"/></svg></button>
        <button class="row-action delete" type="button" data-delete="${escapeHtml(entry.id)}" aria-label="Delete ${escapeHtml(entry.name)}" title="Delete entry"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 7h15m-13.5 0 .8 13h10.4L18 7M9 7V4h6v3m-5 4v5m4-5v5"/></svg></button>
      </span>`;
    const entryRow = `<tr>
      <td><span class="holding-name"><span class="holding-icon ${iconClass}" aria-hidden="true">${escapeHtml(category.icon)}</span><span class="holding-name-content">${entryName}${goldDetail}</span></span></td>
      <td class="holder-cell">${escapeHtml(entry.holder)}</td>
      <td class="category-cell">${escapeHtml(entry.category)}</td>
      <td><span class="type-badge ${entry.type}">${entry.type === "asset" ? "Asset" : "Liability"}</span></td>
      <td class="updated-cell">${escapeHtml(entry.updated || "Not updated")}</td>
      <td class="amount-cell ${entry.type === "liability" ? "liability-amount" : ""}">${hiddenBalances ? "••••••••" : formatMoney(entry.value)}</td>
      <td>${rowActions}</td>
    </tr>`;
    if (!transactionsExpanded) return entryRow;

    const transactionRows = transactions.map((transaction) => `<tr>
      <td>${escapeHtml(transaction.date)}</td>
      <td>${escapeHtml(transaction.type)}</td>
      <td class="transaction-amount">${hiddenBalances ? "••••••" : goldCurrencyFormatter.format(transaction.amount)}</td>
      <td>${hiddenBalances ? "••••" : transaction.units == null ? "—" : Number(transaction.units).toLocaleString("en-IN", { maximumFractionDigits: 4 })}</td>
      <td>${hiddenBalances ? "••••" : transaction.nav == null ? "—" : goldCurrencyFormatter.format(transaction.nav)}</td>
    </tr>`).join("");
    const totalText = transactions.some((transaction) => Number.isFinite(transaction.amount))
      ? hiddenBalances ? "••••••" : goldCurrencyFormatter.format(transactionTotal)
      : "Not available";
    return `${entryRow}<tr class="mutual-fund-transactions-row"><td colspan="7">
      <section class="mutual-fund-transactions" id="transactions-${escapeHtml(entry.id)}" aria-label="SIP transactions for ${escapeHtml(entry.name)}">
        <div class="mutual-fund-transactions-heading"><strong>SIP/ISIP transactions</strong><span>${transactions.length} transaction${transactions.length === 1 ? "" : "s"} · total invested ${totalText}</span></div>
        <div class="mutual-fund-transactions-scroll"><table><thead><tr><th>Date</th><th>Transaction</th><th>Amount</th><th>Units</th><th>NAV</th></tr></thead><tbody>${transactionRows}</tbody></table></div>
      </section>
    </td></tr>`;
  }).join("");

  const empty = visible.length === 0;
  document.querySelector("#empty-state").hidden = !empty;
  document.querySelector("table").hidden = empty;
  document.querySelector("#table-count").textContent = `${visible.length} ${visible.length === 1 ? "entry" : "entries"}`;
}

function parseMFTransactionDate(value) {
  const match = String(value).trim().match(/^(\d{1,4})[-/. ]([A-Za-z]{3,9}|\d{1,2})[-/. ](\d{2,4})/);
  if (!match) return null;

  let year;
  let month;
  let day;
  if (match[1].length === 4) {
    year = Number(match[1]);
    month = Number(match[2]) - 1;
    day = Number(match[3]);
  } else {
    day = Number(match[1]);
    year = Number(match[3]);
    if (/^\d+$/.test(match[2])) {
      month = Number(match[2]) - 1;
    } else {
      const monthName = match[2].slice(0, 3).toLowerCase();
      month = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"].indexOf(monthName);
    }
    if (year < 100) year += year < 50 ? 2000 : 1900;
  }

  if (year < 1900 || month < 0 || month > 11 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month && date.getUTCDate() === day
    ? date
    : null;
}

function formatMFInsightDate(date) {
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
}

function getIndiaDateKey(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone: "Asia/Kolkata",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function parseMFHistoryDate(dateKey) {
  const [year, month, day] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

function formatMFHistoryMonth(monthKey) {
  const [year, month] = monthKey.split("-").map(Number);
  return new Intl.DateTimeFormat("en-IN", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, 1)));
}

function formatMFHistoryInterval(startDateKey, endDateKey) {
  const start = parseMFHistoryDate(startDateKey);
  const end = parseMFHistoryDate(endDateKey);
  const days = Math.max(0, Math.round((end.getTime() - start.getTime()) / 86_400_000));
  if (days === 0) return "on the same day";
  if (days < 30) return `${days} ${days === 1 ? "day" : "days"}`;
  return formatElapsedMFTime(start, end);
}

function formatMFValueMilestone(value) {
  const millions = value / 1_000_000;
  return `${formatMoney(value)} (₹${millions}M)`;
}

function formatElapsedMFTime(start, end) {
  const months = Math.max(0, (end.getUTCFullYear() - start.getUTCFullYear()) * 12 + end.getUTCMonth() - start.getUTCMonth());
  if (months === 0) return "less than a month";
  const years = Math.floor(months / 12);
  const remainingMonths = months % 12;
  if (!years) return `${months} ${months === 1 ? "month" : "months"}`;
  if (!remainingMonths) return `${years} ${years === 1 ? "year" : "years"}`;
  return `${years} ${years === 1 ? "year" : "years"} and ${remainingMonths} ${remainingMonths === 1 ? "month" : "months"}`;
}

function getRecordedMFTransactions(fundEntries) {
  const transactions = [];
  let inconsistentTransactionCount = 0;
  fundEntries.forEach((entry) => {
    (Array.isArray(entry.casTransactions) ? entry.casTransactions : []).forEach((transaction) => {
      const date = parseMFTransactionDate(transaction.date);
      if (!date || !Number.isFinite(transaction.amount) || transaction.amount <= 0 ||
        date.getTime() > Date.now() || !["SIP", "ISIP"].includes(transaction.type)) return;
      if (Number.isFinite(transaction.units) && transaction.units > 0 &&
        Number.isFinite(transaction.nav) && transaction.nav > 0) {
        const impliedAmount = transaction.units * transaction.nav;
        const tolerance = Math.max(2, Math.max(transaction.amount, impliedAmount) * 0.02);
        if (!Number.isFinite(impliedAmount) || Math.abs(transaction.amount - impliedAmount) > tolerance) {
          inconsistentTransactionCount += 1;
          return;
        }
      }
      transactions.push({ date, amount: transaction.amount, type: transaction.type, fundName: entry.name });
    });
  });
  return {
    transactions: transactions.sort((a, b) => a.date - b.date),
    inconsistentTransactionCount,
  };
}

function estimateMFMonthsToTarget(currentValue, monthlyContribution, target, annualReturn) {
  if (currentValue >= target) return 0;
  if (currentValue <= 0 && monthlyContribution <= 0) return null;

  const monthlyReturn = Math.pow(1 + annualReturn, 1 / 12) - 1;
  let projectedValue = currentValue;
  for (let month = 1; month <= 480; month += 1) {
    projectedValue += projectedValue * monthlyReturn + monthlyContribution;
    if (projectedValue >= target) return month;
  }
  return null;
}

function getObservedMFMilestones(snapshots, highestValue) {
  const milestones = new Map();
  if (!snapshots.length) return milestones;

  const count = Math.floor(highestValue / 1_000_000);
  for (let index = 1; index <= count; index += 1) {
    const target = index * 1_000_000;
    if (snapshots[0].peakValue >= target) {
      milestones.set(target, { status: "before-tracking" });
      continue;
    }

    const crossingIndex = snapshots.findIndex((snapshot, snapshotIndex) =>
      snapshotIndex > 0 &&
      snapshot.peakValue >= target &&
      snapshots[snapshotIndex - 1].peakValue < target);
    if (crossingIndex >= 0) {
      milestones.set(target, { status: "observed", date: snapshots[crossingIndex].date });
    }
  }
  return milestones;
}

function formatMFValueChange(value) {
  if (hiddenBalances) return "••••••••";
  if (value === 0) return formatMoney(0);
  return `${value > 0 ? "+" : "−"}${formatMoney(Math.abs(value))}`;
}

function renderMFTransactionChart(transactions) {
  const startYear = 2013;
  const currentDateKey = getIndiaDateKey();
  const currentYear = Number(currentDateKey.slice(0, 4));
  const latestTransactionYear = transactions.length
    ? transactions[transactions.length - 1].date.getUTCFullYear()
    : startYear;
  const endYear = Math.max(currentYear, latestTransactionYear);
  const years = Array.from({ length: endYear - startYear + 1 }, (_, index) => startYear + index);
  const annualTotals = new Map(years.map((year) => [year, 0]));
  transactions.forEach((transaction) => {
    const year = transaction.date.getUTCFullYear();
    if (annualTotals.has(year)) annualTotals.set(year, annualTotals.get(year) + transaction.amount);
  });
  const values = years.map((year) => annualTotals.get(year));
  const hasTransactions = values.some((value) => value > 0);
  const scaleMax = Math.max(...values) * 1.12 || 1;
  const plot = { left: 76, right: 746, top: 18, bottom: 151 };
  const plotWidth = plot.right - plot.left;
  const plotHeight = plot.bottom - plot.top;
  const yearRange = endYear - startYear;
  const points = years.map((year) => {
    const x = yearRange ? plot.left + ((year - startYear) / yearRange) * plotWidth : plot.left + plotWidth / 2;
    const y = plot.bottom - (annualTotals.get(year) / scaleMax) * plotHeight;
    return { year, x, y };
  });
  const linePath = points.map((point, index) => `${index ? "L" : "M"}${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(" ");
  const areaPath = `${linePath} L${points[points.length - 1].x.toFixed(1)},${plot.bottom} L${points[0].x.toFixed(1)},${plot.bottom} Z`;
  const tickValues = [scaleMax, scaleMax / 2, 0];
  const compactMoney = (value) => hiddenBalances
    ? "•••"
    : new Intl.NumberFormat("en-IN", { notation: "compact", maximumFractionDigits: 1 }).format(value);
  const yAxis = tickValues.map((value, index) => {
    const y = plot.top + (plotHeight / 2) * index;
    return `<line class="mf-line-grid" x1="${plot.left}" y1="${y}" x2="${plot.right}" y2="${y}"></line>
      <text class="mf-line-axis-label" x="${plot.left - 10}" y="${y + 3}" text-anchor="end">${compactMoney(value)}</text>`;
  }).join("");
  const labelYears = years;
  const xLabels = labelYears.map((year, index) => {
    const x = yearRange ? plot.left + ((year - startYear) / yearRange) * plotWidth : plot.left + plotWidth / 2;
    const anchor = index === 0 ? "start" : index === labelYears.length - 1 ? "end" : "middle";
    const compactClass = index % 2 && year !== endYear ? " mf-line-year-label-compact" : "";
    return `<text class="mf-line-axis-label mf-line-year-label${compactClass}" x="${x}" y="178" text-anchor="${anchor}">${year}</text>`;
  }).join("");
  const pointLabels = points.map((point, index) => {
    const value = annualTotals.get(point.year);
    const label = hiddenBalances
      ? "••••"
      : `₹${new Intl.NumberFormat("en-IN", { notation: "compact", maximumFractionDigits: 1 }).format(value)}`;
    const anchor = index === 0 ? "start" : index === points.length - 1 ? "end" : "middle";
    const x = index === 0 ? point.x + 2 : index === points.length - 1 ? point.x - 2 : point.x;
    const y = Math.max(plot.top + 10, point.y - 8);
    const compactClass = index % 3 && index !== points.length - 1 ? " mf-line-value-label-compact" : "";
    return `<text class="mf-line-value-label${compactClass}" x="${x}" y="${y}" text-anchor="${anchor}">${label}<title>${point.year}: ${hiddenBalances ? "hidden" : formatMoney(value)}</title></text>`;
  }).join("");
  const annualRows = years.map((year) =>
    `<li><strong>${year}</strong><span>${hiddenBalances ? "••••••••" : formatMoney(annualTotals.get(year))}</span></li>`,
  ).join("");

  return `<div class="mf-line-chart-wrap">
    <svg class="mf-line-chart" viewBox="0 0 760 194" role="img" aria-label="Annual recorded MF SIP and ISIP transaction totals from ${startYear} to ${formatMFHistoryMonth(currentDateKey.slice(0, 7))}">
      <defs><linearGradient id="mf-line-area" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#43d2a0" stop-opacity=".26"></stop><stop offset="1" stop-color="#43d2a0" stop-opacity="0"></stop></linearGradient></defs>
      ${yAxis}
      <path class="mf-line-area" d="${areaPath}"></path>
      <path class="mf-line-path" d="${linePath}"></path>
      ${points.map((point) => `<circle class="mf-line-point" cx="${point.x.toFixed(1)}" cy="${point.y.toFixed(1)}" r="3"></circle>`).join("")}
      ${hasTransactions ? pointLabels : ""}
      ${hasTransactions ? "" : '<text class="mf-line-empty-label" x="411" y="88" text-anchor="middle">No recorded SIP/ISIP transactions</text>'}
      ${xLabels}
    </svg>
    <span class="mf-line-caption">Annual recorded SIP/ISIP transaction totals (₹) · ${formatMFHistoryMonth(currentDateKey.slice(0, 7))} year-to-date</span>
  </div>
  <details class="mf-history-details mf-annual-details">
    <summary>Yearly transaction totals <span>${startYear}–${endYear}</span></summary>
    <ol class="mf-annual-list">${annualRows}</ol>
  </details>`;
}

function renderMFHistoryMarkup(transactions, inconsistentTransactionCount) {
  const transactionChart = renderMFTransactionChart(transactions);
  const historyHeading = `<div class="mf-history-heading">
    <div><span class="mf-insight-kicker">MF TRANSACTIONS</span><h3 id="mf-history-title">Annual SIP/ISIP investment trend</h3></div>
    <span class="mf-history-range">2013 – ${formatMFHistoryMonth(getIndiaDateKey().slice(0, 7))}</span>
  </div>`;
  const contributionNote = `<p class="mf-history-disclaimer">Each point is the year's total of recorded SIP/ISIP transaction amounts, not portfolio market value, profit, or return. CAS transaction history may be incomplete; years without recorded transactions appear as zero.</p>`;
  const transactionWarning = inconsistentTransactionCount
    ? `<p class="mf-history-empty">${inconsistentTransactionCount} SIP/ISIP transaction${inconsistentTransactionCount === 1 ? " was" : "s were"} excluded because the amount differs from units × NAV by more than 2%. Review the fund transaction details against the CAS statement.</p>`
    : "";
  if (mfSnapshotStatus === "error") {
    return `<section class="mf-history-section" aria-labelledby="mf-history-title">
      ${historyHeading}
      ${transactionChart}
      ${contributionNote}
      ${transactionWarning}
      <p class="mf-history-empty">${escapeHtml(mfSnapshotErrorMessage)}</p>
    </section>`;
  }
  if (!mfPortfolioSnapshots.length) {
    return `<section class="mf-history-section" aria-labelledby="mf-history-title">
      ${historyHeading}
      ${transactionChart}
      ${contributionNote}
      ${transactionWarning}
      <p class="mf-history-empty">Daily valuation snapshots are not available yet. Monthly portfolio value peaks and observed milestone dates will appear as snapshots are recorded.</p>
    </section>`;
  }

  const groupedMonths = new Map();
  mfPortfolioSnapshots.forEach((snapshot) => {
    const monthKey = snapshot.date.slice(0, 7);
    const month = groupedMonths.get(monthKey) || {
      key: monthKey,
      lastDate: snapshot.date,
      lastValue: snapshot.value,
      peakValue: snapshot.peakValue,
      peakDate: snapshot.date,
    };
    month.lastDate = snapshot.date;
    month.lastValue = snapshot.value;
    if (snapshot.peakValue > month.peakValue) {
      month.peakValue = snapshot.peakValue;
      month.peakDate = snapshot.date;
    }
    groupedMonths.set(monthKey, month);
  });

  const months = [...groupedMonths.values()];
  const visibleMonths = months.slice(-12);
  const maxPeak = Math.max(...visibleMonths.map((month) => month.peakValue), 0);
  const changes = months.slice(1).map((month, index) => ({
    month,
    previous: months[index],
    value: month.lastValue - months[index].lastValue,
  }));
  const increases = changes.filter((change) => change.value > 0);
  const decreases = changes.filter((change) => change.value < 0);
  const bestChange = increases.reduce((best, change) => !best || change.value > best.value ? change : best, null);
  const worstChange = decreases.reduce((worst, change) => !worst || change.value < worst.value ? change : worst, null);
  const amountText = (value) => hiddenBalances ? "••••••••" : formatMoney(value);

  const changeSummary = changes.length
    ? `<div class="mf-history-stats">
      <article><span>Largest increase between monthly observations</span><strong>${bestChange ? `${formatMFHistoryMonth(bestChange.month.key)} · ${formatMFValueChange(bestChange.value)} from ${formatMFInsightDate(parseMFHistoryDate(bestChange.previous.lastDate))}` : "No increase observed yet"}</strong></article>
      <article><span>Largest decrease between monthly observations</span><strong>${worstChange ? `${formatMFHistoryMonth(worstChange.month.key)} · ${formatMFValueChange(worstChange.value)} from ${formatMFInsightDate(parseMFHistoryDate(worstChange.previous.lastDate))}` : "No decrease observed yet"}</strong></article>
      </div>`
    : `<p class="mf-history-empty">One month is recorded so far. Monthly changes will appear after the next month has observations.</p>`;
  const monthRows = visibleMonths.map((month) => {
    const previousIndex = months.indexOf(month) - 1;
    const previous = previousIndex >= 0 ? months[previousIndex] : null;
    const change = previous ? month.lastValue - previous.lastValue : null;
    const changeClass = change != null && change < 0 ? "negative" : "positive";
    const width = maxPeak ? (month.peakValue / maxPeak) * 100 : 0;
    return `<li class="mf-history-month">
      <div class="mf-history-month-heading"><strong>${formatMFHistoryMonth(month.key)}</strong><span>Highest observed ${amountText(month.peakValue)}</span></div>
      <div class="mf-history-track" aria-hidden="true"><span style="width:${width}%"></span></div>
      <div class="mf-history-month-detail"><span>Observed on ${formatMFInsightDate(parseMFHistoryDate(month.peakDate))}</span><span class="${changeClass}">${change == null ? "No previous month comparison" : `Value change from ${formatMFInsightDate(parseMFHistoryDate(previous.lastDate))}: ${formatMFValueChange(change)}`}</span></div>
    </li>`;
  }).join("");
  return `<section class="mf-history-section" aria-labelledby="mf-history-title">
    ${historyHeading}
    ${transactionChart}
    ${contributionNote}
    ${transactionWarning}
    ${changeSummary}
    <details class="mf-history-details">
      <summary>Monthly peaks and value changes <span>Last ${visibleMonths.length} months</span></summary>
      <ol class="mf-history-chart">${monthRows}</ol>
    </details>
    <p class="mf-history-disclaimer">Snapshots use your saved portfolio values; the app does not fetch historical MF NAVs. Monthly highs are the highest daily values observed while the app is used, not guaranteed intraday peaks. Month-to-month changes include contributions, withdrawals, and valuation updates; they are not investment profit/loss.</p>
  </section>`;
}

function renderMutualFundInsights() {
  const panel = document.querySelector("#mf-insights-panel");
  const content = document.querySelector("#mf-insights-content");
  const fundEntries = entries.filter((entry) => entry.type === "asset" && entry.category === "Mutual Funds");
  panel.hidden = fundEntries.length === 0;
  if (!fundEntries.length) return;

  const portfolioValue = getCurrentMFValue();
  const { transactions, inconsistentTransactionCount } = getRecordedMFTransactions(fundEntries);
  const firstTransaction = transactions[0];
  const recentCutoff = new Date();
  recentCutoff.setMonth(recentCutoff.getMonth() - 12);
  const recentContributions = transactions
    .filter((transaction) => transaction.date.getTime() >= recentCutoff.getTime() && transaction.date.getTime() <= Date.now())
    .reduce((total, transaction) => total + transaction.amount, 0);
  const averageMonthlyContribution = recentContributions / 12;
  const highestObservedValue = mfPortfolioSnapshots.reduce(
    (highest, snapshot) => Math.max(highest, snapshot.peakValue),
    portfolioValue,
  );
  const portfolioMilestones = Array.from(
    { length: Math.floor(highestObservedValue / 1_000_000) },
    (_, index) => (index + 1) * 1_000_000,
  );
  const observedMilestones = getObservedMFMilestones(mfPortfolioSnapshots, highestObservedValue);

  const amountText = (value) => hiddenBalances ? "••••••••" : formatMoney(value);
  const overview = `
    <div class="mf-insights-overview">
      <article class="mf-insight-stat"><span>Current MF portfolio value</span><strong>${amountText(portfolioValue)}</strong></article>
      <article class="mf-insight-stat"><span>Average recorded monthly investment · last 12 months</span><strong>${amountText(averageMonthlyContribution)}</strong></article>
      <article class="mf-insight-stat"><span>Earliest recorded SIP/ISIP</span><strong>${firstTransaction ? formatMFInsightDate(firstTransaction.date) : "Unavailable"}</strong></article>
    </div>`;
  const historyMarkup = renderMFHistoryMarkup(transactions, inconsistentTransactionCount);

  const journeyDuration = firstTransaction ? formatElapsedMFTime(firstTransaction.date, new Date()) : null;
  const journeyStartMarkup = firstTransaction
    ? `<p class="mf-insight-story">Your earliest recorded SIP/ISIP was in <strong>${escapeHtml(firstTransaction.fundName)}</strong> on <strong>${formatMFInsightDate(firstTransaction.date)}</strong>. That is ${journeyDuration} of tracked investing.</p>`
    : `<p class="mf-insight-empty">No dated SIP/ISIP history is recorded, so the investment start date is unavailable. Import a searchable CAS statement to show it.</p>`;
  const portfolioMilestoneItems = portfolioMilestones.map((milestone) => {
    const observed = observedMilestones.get(milestone);
    let detail = "Crossing date unavailable until history tracking is ready.";
    if (mfSnapshotStatus === "error") {
      detail = "Milestone timing is unavailable because portfolio history could not be loaded.";
    } else if (observed?.status === "before-tracking") {
      detail = "This level was already reached when tracking began; its crossing date is unknown.";
    } else if (observed?.status === "observed") {
      const previousMilestone = milestone - 1_000_000;
      const previous = observedMilestones.get(previousMilestone);
      let interval;
      if (previousMilestone === 0) {
        interval = `${formatMFHistoryInterval(mfPortfolioSnapshots[0].date, observed.date)} from tracking start`;
      } else if (previous?.status === "observed") {
        interval = `${formatMFHistoryInterval(previous.date, observed.date)} after the previous milestone`;
      } else if (previous?.status === "before-tracking") {
        interval = `${formatMFHistoryInterval(mfPortfolioSnapshots[0].date, observed.date)} from tracking start (already above the previous milestone at ${amountText(mfPortfolioSnapshots[0].peakValue)})`;
      } else {
        interval = "the interval from the previous milestone is unknown because tracking began above it";
      }
      detail = `First observed on ${formatMFInsightDate(parseMFHistoryDate(observed.date))}; ${interval}.`;
    }
    return `<li class="mf-milestone-item">
      <span class="mf-milestone-mark" aria-hidden="true">✓</span>
      <div><strong>${hiddenBalances ? "••••••••" : formatMFValueMilestone(milestone)}</strong><span>Observed MF value milestone</span><p>${detail}</p></div>
    </li>`;
  }).join("");
  const portfolioMilestoneMarkup = portfolioMilestoneItems
    ? `<ol class="mf-milestone-list">${portfolioMilestoneItems}</ol>`
    : mfSnapshotStatus === "error"
      ? `<p class="mf-insight-empty">Milestone history is unavailable until portfolio tracking is set up.</p>`
      : `<p class="mf-insight-empty">The MF portfolio has not reached ₹10 lakh in tracked snapshots yet.</p>`;

  const firstForecastTarget = (Math.floor(portfolioValue / 1_000_000) + 1) * 1_000_000;
  const forecastItems = [0, 1, 2].map((offset) => {
    const target = firstForecastTarget + offset * 1_000_000;
    const months = estimateMFMonthsToTarget(portfolioValue, averageMonthlyContribution, target, 0.08);
    let estimate = "Not reached within 40 years at this pace";
    if (months === 0) {
      estimate = "Already reached";
    } else if (months != null) {
      const estimatedDate = new Date();
      estimatedDate.setDate(1);
      estimatedDate.setMonth(estimatedDate.getMonth() + months);
      estimate = `Around ${formatMFInsightDate(new Date(Date.UTC(estimatedDate.getFullYear(), estimatedDate.getMonth(), 1)))}`;
    }
    return `<li class="mf-forecast-item"><strong>${amountText(target)}</strong><span>${estimate}</span></li>`;
  }).join("");

  content.innerHTML = `${overview}
    ${historyMarkup}
    <div class="mf-insights-columns">
      <section class="mf-insight-card" aria-labelledby="mf-journey-heading">
        <span class="mf-insight-kicker">INVESTMENT JOURNEY</span>
        <h3 id="mf-journey-heading">MF ₹10 lakh milestones</h3>
        <p class="mf-insight-note">Milestone dates are the first tracked daily observations at or above each level. Dates before tracking began cannot be reconstructed.</p>
        ${journeyStartMarkup}
        ${portfolioMilestoneMarkup}
      </section>
      <section class="mf-insight-card mf-forecast-card" aria-labelledby="mf-forecast-heading">
        <span class="mf-insight-kicker">ILLUSTRATIVE OUTLOOK</span>
        <h3 id="mf-forecast-heading">Future portfolio-value estimates</h3>
        <p class="mf-insight-story">Today's MF value is ${amountText(portfolioValue)}. The targets below are future estimates, not amounts you currently hold. They assume an 8% annual return and ${amountText(averageMonthlyContribution)} average monthly contribution:</p>
        <ol class="mf-forecast-list">${forecastItems}</ol>
      </section>
    </div>
    <p class="mf-insight-disclaimer">Private calculation in your browser. The journey and contribution milestones use dated SIP/ISIP rows in your CAS history; missing transactions can make totals and monthly averages incomplete. Forecasts are estimates, not financial advice or guaranteed returns, and assume 8% annual growth with the average monthly SIP/ISIP amount recorded over the last 12 months continuing. They do not account for fees, taxes, withdrawals, or other investments.</p>`;
}

function getCurrentMFValue() {
  return entries
    .filter((entry) => entry.type === "asset" && entry.category === "Mutual Funds")
    .reduce((total, entry) => total + (Number.isFinite(entry.value) ? entry.value : 0), 0);
}

function renderGoalPlanner() {
  const value = getCurrentMFValue();
  document.querySelector("#goal-current-value").textContent = hiddenBalances ? "••••••••" : formatMoney(value);
}

function render() {
  updateSummary();
  renderTopHoldings();
  updateCategoryFilterOptions();
  renderTable();
  renderMutualFundInsights();
  renderGoalPlanner();
}

function updateCategoryOptions(selectedCategory = "") {
  const type = elements.type.value;
  const available = Object.entries(categoryConfig).filter(([, config]) => config.kind === type);
  elements.category.innerHTML = available.map(([category]) => `<option value="${escapeHtml(category)}">${escapeHtml(category)}</option>`).join("");
  if (available.some(([category]) => category === selectedCategory)) elements.category.value = selectedCategory;
  updateFormNote();
}

function isGoldFormActive() {
  return elements.type.value === "asset" && elements.category.value === "Gold";
}

function updateFormNote() {
  elements.formNote.textContent = isGoldFormActive()
    ? "Gold value uses Chennai's indicative rate for the selected purity; GST and making charges are excluded."
    : elements.type.value === "asset"
      ? "For insurance, enter the current surrender value—not the sum assured."
      : "Enter the remaining amount you owe, not the original loan amount.";
}

function updateGoldValuation() {
  if (!isGoldFormActive()) return;
  const purityKarat = Number(elements.goldPurity.value);
  const ratePerGram = goldRatesByPurity?.[purityKarat];
  if (!Number.isFinite(ratePerGram) || ratePerGram <= 0) {
    elements.value.value = "";
    elements.saveEntryButton.disabled = true;
    return;
  }

  const grams = Number(elements.goldWeight.value);
  if (!Number.isFinite(grams) || grams <= 0 || ![18, 22, 24].includes(purityKarat)) {
    elements.value.value = "";
    elements.goldRateStatus.textContent =
      `${purityKarat}K Chennai rate ${goldCurrencyFormatter.format(ratePerGram)}/g · ${goldQuoteUpdatedLabel} · GST/making charges excluded.`;
    elements.saveEntryButton.disabled = true;
    return;
  }

  const value = ratePerGram * grams;
  if (!Number.isFinite(value) || value <= 0) {
    elements.value.value = "";
    elements.saveEntryButton.disabled = true;
    return;
  }
  elements.value.value = value.toFixed(2);
  elements.saveEntryButton.disabled = false;
  elements.goldRateStatus.textContent =
    `${purityKarat}K Chennai rate ${goldCurrencyFormatter.format(ratePerGram)}/g · ` +
    `Total ${goldCurrencyFormatter.format(value)} · ${goldQuoteUpdatedLabel} · GST/making charges excluded.`;
}

async function fetchCurrentGoldRate() {
  const requestId = ++goldRateRequestId;
  goldRatesByPurity = null;
  goldQuoteUpdatedLabel = "";
  elements.goldRateRefresh.disabled = true;
  elements.value.value = "";
  elements.saveEntryButton.disabled = true;
  elements.goldRateStatus.textContent = "Fetching today's Chennai gold rates…";

  try {
    const response = await fetch(GOLD_PRICE_URL, { headers: { Accept: "text/html" }, cache: "no-store" });
    if (!response.ok) throw new Error(`Gold rate request returned HTTP ${response.status}.`);
    const html = await response.text();
    const quoteDocument = new DOMParser().parseFromString(html, "text/html");
    if (!/chennai/i.test(quoteDocument.title)) {
      throw new Error("Gold rate response was not for Chennai.");
    }
    const rates = Object.fromEntries([18, 22, 24].map((purity) => {
      const rateText = quoteDocument.getElementById(`${purity}K-price`)?.textContent || "";
      const rate = Number(rateText.replace(/[^\d.]/g, ""));
      if (!Number.isFinite(rate) || rate <= 0) {
        throw new Error(`Chennai ${purity}K gold rate was missing or invalid.`);
      }
      return [purity, rate];
    }));
    const dateMatch = quoteDocument.title.match(/Gold Price on\s+(.+?)\s+-\s+Goodreturns/i);
    if (!dateMatch) throw new Error("Gold rate response did not include a rate date.");

    if (requestId !== goldRateRequestId || !isGoldFormActive()) return;
    goldRatesByPurity = rates;
    goldQuoteUpdatedLabel = `Goodreturns · ${dateMatch[1]}`;
    updateGoldValuation();
  } catch (error) {
    if (requestId !== goldRateRequestId) return;
    console.error("Could not fetch the Chennai gold rate.", error);
    elements.goldRateStatus.textContent = "Current gold rate unavailable. Refresh to try again.";
    elements.value.value = "";
    showToast("Could not fetch the current gold rate. Check your connection and try again.");
  } finally {
    if (requestId === goldRateRequestId) elements.goldRateRefresh.disabled = false;
  }
}

function updateGoldFields(fetchRate = false) {
  const active = isGoldFormActive();
  elements.goldWeightField.hidden = !active;
  elements.goldPurityField.hidden = !active;
  elements.goldRatePanel.hidden = !active;
  elements.goldWeight.required = active;
  elements.goldPurity.required = active;
  elements.value.readOnly = active;
  if (!active) {
    goldRateRequestId += 1;
    goldRatesByPurity = null;
    goldQuoteUpdatedLabel = "";
    elements.goldRateRefresh.disabled = false;
    elements.goldRateStatus.textContent = "";
    elements.saveEntryButton.disabled = false;
    return;
  }
  if (fetchRate) void fetchCurrentGoldRate();
  else updateGoldValuation();
}

function openDialog(entry = null) {
  editingId = entry?.id || null;
  elements.form.reset();
  elements.type.value = entry?.type || "asset";
  updateCategoryOptions(entry?.category || "");
  elements.form.elements.holder.value = entry?.holder || getDefaultHolder();
  if (entry) {
    elements.form.elements.name.value = entry.name;
    elements.form.elements.value.value = entry.value;
    elements.goldWeight.value = entry.quantityGrams ?? "";
    elements.goldPurity.value = entry.goldPurityKarat ?? "22";
  }
  updateGoldFields(true);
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

function resetMFPortfolioHistory() {
  mfPortfolioSnapshots = [];
  mfSnapshotStatus = "loading";
  mfSnapshotErrorMessage = "";
  mfSnapshotHouseholdId = null;
  mfSnapshotPayload = null;
  mfSnapshotErrorNotified = false;
  mfSnapshotSyncRequestId += 1;
  mfSnapshotSyncInProgress = false;
}

async function syncMFPortfolioHistory() {
  if (!supabaseClient || !householdId || mfSnapshotSyncInProgress) return;

  const requestedHouseholdId = householdId;
  const generation = sessionGeneration;
  const roundedValue = (value) => Math.round(value * 100) / 100;
  const payload = {
    p_household_id: requestedHouseholdId,
    p_snapshot_date: getIndiaDateKey(),
    p_mf_value: roundedValue(getCurrentMFValue()),
  };
  const samePayload = mfSnapshotPayload &&
    mfSnapshotPayload.p_snapshot_date === payload.p_snapshot_date &&
    mfSnapshotPayload.p_mf_value === payload.p_mf_value;
  if (mfSnapshotStatus === "ready" && mfSnapshotHouseholdId === requestedHouseholdId && samePayload) return;

  mfSnapshotSyncInProgress = true;
  const requestId = ++mfSnapshotSyncRequestId;
  try {
    const { error: saveError } = await supabaseClient.rpc("record_household_portfolio_snapshot", payload);
    if (saveError) throw saveError;
    if (requestId !== mfSnapshotSyncRequestId || generation !== sessionGeneration || requestedHouseholdId !== householdId) return;
    mfSnapshotPayload = payload;

    const snapshotRows = [];
    const pageSize = 1000;
    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await supabaseClient
        .from("household_portfolio_snapshots")
        .select("snapshot_date, mf_value, mf_peak_value")
        .eq("household_id", requestedHouseholdId)
        .order("snapshot_date", { ascending: true })
        .range(offset, offset + pageSize - 1);
      if (error) throw error;
      if (requestId !== mfSnapshotSyncRequestId || generation !== sessionGeneration || requestedHouseholdId !== householdId) return;
      snapshotRows.push(...data);
      if (data.length < pageSize) break;
    }

    mfPortfolioSnapshots = snapshotRows
      .map((row) => ({
        date: row.snapshot_date,
        value: Number(row.mf_value),
        peakValue: Number(row.mf_peak_value),
      }))
      .filter((snapshot) =>
        /^\d{4}-\d{2}-\d{2}$/.test(snapshot.date) &&
        Number.isFinite(snapshot.value) &&
        Number.isFinite(snapshot.peakValue));
    mfSnapshotStatus = "ready";
    mfSnapshotErrorMessage = "";
    mfSnapshotHouseholdId = requestedHouseholdId;
    mfSnapshotErrorNotified = false;
    renderMutualFundInsights();
  } catch (error) {
    if (requestId !== mfSnapshotSyncRequestId || generation !== sessionGeneration || requestedHouseholdId !== householdId) return;
    console.error("Could not sync mutual fund valuation history.", error);
    const schemaMissing = ["42P01", "42883", "PGRST202", "PGRST205"].includes(error?.code) ||
      /could not find the (table|function)/i.test(error?.message || "");
    mfPortfolioSnapshots = [];
    mfSnapshotStatus = "error";
    mfSnapshotHouseholdId = requestedHouseholdId;
    mfSnapshotErrorMessage = schemaMissing
      ? "Run the latest supabase/schema.sql in your Supabase project to enable MF history tracking, then reload."
      : "Could not sync MF value history. Check your connection and household access, then reload.";
    renderMutualFundInsights();
    if (!mfSnapshotErrorNotified) {
      showToast(mfSnapshotErrorMessage);
      mfSnapshotErrorNotified = true;
    }
  } finally {
    if (requestId === mfSnapshotSyncRequestId) mfSnapshotSyncInProgress = false;
  }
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
  syncMFPortfolioHistory();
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
    resetMFPortfolioHistory();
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
    resetMFPortfolioHistory();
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
    holder: entry.holder,
    category: entry.category,
    entry_type: entry.type,
    value: entry.value,
    quantity_grams: entry.quantityGrams,
    gold_purity_karat: entry.goldPurityKarat,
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

async function deleteSelectedMutualFunds() {
  const selectedEntries = getVisibleEntries().filter((entry) =>
    entry.category === "Mutual Funds" &&
    entry.sourceKind !== "zerodha" &&
    selectedMutualFundIds.has(entry.id));
  if (!selectedEntries.length) return;

  if (!window.confirm(`Delete ${selectedEntries.length} selected mutual fund ${selectedEntries.length === 1 ? "entry" : "entries"}? This cannot be undone.`)) {
    return;
  }

  mutualFundDeleteInProgress = true;
  updateMutualFundBulkActions(getVisibleEntries());
  try {
    const { error } = await supabaseClient
      .from("portfolio_entries")
      .delete()
      .in("id", selectedEntries.map((entry) => entry.id))
      .eq("household_id", householdId);
    if (error) {
      console.error("Could not bulk delete mutual fund entries.", error);
      showToast("Could not delete the selected mutual funds. Check your connection and try again.");
      return;
    }

    selectedMutualFundIds.clear();
    const refreshed = await loadEntriesFromCloud();
    showToast(refreshed
      ? `${selectedEntries.length} mutual fund ${selectedEntries.length === 1 ? "entry" : "entries"} deleted.`
      : "Mutual funds were deleted, but the latest portfolio could not be loaded. Reload to verify.");
  } finally {
    mutualFundDeleteInProgress = false;
    updateMutualFundBulkActions(getVisibleEntries());
  }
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

function isValidCasTransactions(transactions) {
  return Array.isArray(transactions) &&
    transactions.length <= MAX_CAS_TRANSACTIONS &&
    transactions.every((transaction) =>
      transaction &&
      typeof transaction.date === "string" &&
      transaction.date.length <= 40 &&
      ["SIP", "ISIP"].includes(transaction.type) &&
      Number.isFinite(transaction.amount) &&
      transaction.amount > 0 &&
      (transaction.units == null || (Number.isFinite(transaction.units) && transaction.units > 0)) &&
      (transaction.nav == null || (Number.isFinite(transaction.nav) && transaction.nav > 0)));
}

const PDFJS_VERSION = "6.5.438";
const MAX_CAS_PDF_SIZE = 20 * 1024 * 1024;
const MAX_CAS_PDF_PAGES = 200;
const MAX_CAS_TRANSACTIONS = 1000;
let casReviewCandidates = [];
const expandedMutualFundIds = new Set();

function pdfNumbers(items) {
  return items.flatMap((item) => {
    const matches = item.text.match(/[₹$]?\s*-?\d[\d,]*(?:\.\d+)?\s*%?/g) || [];
    return matches
      .filter((match) => !match.includes("%"))
      .map((match) => Number(match.replace(/[₹$,\s]/g, "")))
      .filter((value) => Number.isFinite(value) && value > 0);
  });
}

function cleanCasName(text) {
  return text
    .replace(/^\s*(?:[A-Z]\s+[A-Z]{1,3}|(?=[A-Z0-9]{6,}-)[A-Z0-9]*\d[A-Z0-9]*)-\s*/i, "")
    .replace(/\s*#\s*(?:reinvest(?:ment)?|payout)\b.*$/i, "")
    .replace(/\s*-\s*(?:reinvest(?:ment)?|payout|direct|regular)\s*(?:plan)?\b.*$/i, "")
    .replace(/\s*\(\s*non[\s-]*demat\s*\).*$/i, "")
    .replace(/\s*\(\s*advisor\s*:.*$/i, "")
    .replace(/\s+registrar\s*:.*$/i, "")
    .replace(/\s+F\.?\s*No\.?.*$/i, "")
    .replace(/\bISIN\s*:?\s*[A-Z0-9]+\b/gi, " ")
    .replace(/[₹$]?\s*-?\d[\d,]*(?:\.\d+)?\s*%?/g, " ")
    .replace(/\b(?:folio(?:\s*(?:no|number))?|units?|nav|market value|current value|cost value|invested value|purchase value|inr|rs\.?)\b/gi, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s:|,-]+|[\s:|,-]+$/g, "")
    .trim();
}

function findCasEmails(text) {
  const normalized = text.replace(/\s*@\s*/g, "@").replace(/\s*\.\s*/g, ".");
  return normalized.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) || [];
}

function extractCasHolderEmail(lines) {
  const labeledEmails = [];
  lines.forEach((line, index) => {
    if (!/\b(?:e-?mail)(?:\s*(?:id|address))?\b/i.test(line.text)) return;
    const sameLineEmails = findCasEmails(line.text);
    labeledEmails.push(...sameLineEmails);
    if (!sameLineEmails.length && lines[index + 1]) {
      const nearbyText = lines.slice(index + 1, index + 3).map((nextLine) => nextLine.text).join(" ");
      labeledEmails.push(...findCasEmails(nearbyText));
    }
  });

  const uniqueEmails = new Map(labeledEmails.map((email) => [email.toLocaleLowerCase(), email]));
  return uniqueEmails.size === 1 ? uniqueEmails.values().next().value : "";
}

function isCasNonHoldingLine(text) {
  const metadataLine = /\b(?:pan|permanent account number|folio(?:\s*(?:no|number))?|isin|statement date|transaction|lateral\s+shift|switch(?:ed)?\s+(?:in|out)|transfer(?:red)?\s+(?:in|out|from|to)|opening balance|closing balance|grand total|total units|nav date|scheme name|fund house)\b/i.test(text);
  const noticeLine = /\b(?:effective\s+from|has\s+been\s+changed|changed\s+to|entry\s+load|exit\s+load|scheme\s+re[\s-]?opens?|re[\s-]?opens?|after\s+years|conversion\s+to|open[\s-]?ended\s+scheme|if\s+redeemed|redeemed\s*\/\s*switched)\b/i.test(text) ||
    /\bw\s*\.?\s*e\s*\.?\s*f\s*\.?/i.test(text);
  return metadataLine || noticeLine;
}

function isCasSchemeLine(text) {
  const normalized = text.toLocaleLowerCase();
  const isSchemeWithIsin = /\bisin\s*:?\s*[a-z0-9]+\b/i.test(text) &&
    /\b(?:navi|quant|fund|scheme|mutual|equity|debt|liquid|growth|dividend|direct|regular|index|hybrid|elss|small cap|large cap|mid cap|flexi|multi cap|balanced|overnight|arbitrage|fof)\b/i.test(text);
  if ((isCasNonHoldingLine(text) && !isSchemeWithIsin) ||
    /\b(?:market value|current value|cost value|invested value)\b/.test(normalized)) {
    return false;
  }
  return /\b(?:navi|quant|fund|scheme|mutual|equity|debt|liquid|growth|dividend|direct|regular|index|hybrid|elss|small cap|large cap|mid[\s-]?cap|flexi|multi cap|balanced|overnight|arbitrage|fof)\b/i.test(text);
}

function makePdfLines(textContent) {
  const items = textContent.items
    .filter((item) => typeof item.str === "string" && item.str.trim())
    .map((item) => ({
      text: item.str.trim(),
      x: item.transform?.[4] || 0,
      y: item.transform?.[5] || 0,
    }))
    .sort((left, right) => right.y - left.y || left.x - right.x);
  const lines = [];
  for (const item of items) {
    const current = lines.at(-1);
    if (current && Math.abs(current.y - item.y) <= 5.5) current.items.push(item);
    else lines.push({ y: item.y, items: [item] });
  }
  return lines.map((line) => ({
    y: line.y,
    items: line.items.sort((left, right) => left.x - right.x),
    text: line.items.map((item) => item.text).join(" "),
  }));
}

const CAS_DATE_PATTERN = /\b(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}|\d{1,2}[-/\s](?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[-/\s]\d{2,4}|(?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[-\s]+\d{1,2},?[-\s]+\d{2,4})\b/i;
const CAS_SIP_PATTERN = /\b(?:I\s*S\s*I\s*P|S\s*I\s*P|SYSTEMATIC\s+(?:INVESTMENT|PURCHASE)|PURCHASE\s+(?:SYSTEMATIC(?:\s+INVESTMENT)?|I\s*S\s*I\s*P|S\s*I\s*P))\b/i;

function parseCasSipTransaction(line) {
  const dateMatch = line.text.match(CAS_DATE_PATTERN);
  if (!dateMatch || !CAS_SIP_PATTERN.test(line.text) ||
    /\b(?:registration|registered|cancelled|cancellation|mandate|rejection|rejected)\b/i.test(line.text)) {
    return null;
  }
  const transactionText = line.text
    .replace(dateMatch[0], " ")
    .replace(/\(?\s*\d+\s*\/\s*\d+\s*\)?/g, " ");
  const values = [...transactionText.matchAll(/-?\d[\d,]*(?:\.\d+)?\s*%?/g)]
    .filter((match) => !match[0].includes("%"))
    .map((match) => Number(match[0].replaceAll(",", "").trim()))
    .filter((value) => Number.isFinite(value) && value > 0);
  if (!values.length) return null;
  return {
    date: dateMatch[0],
    type: /\bI\s*S\s*I\s*P\b/i.test(line.text) ? "ISIP" : "SIP",
    amount: values[0],
    units: values[1] ?? null,
    nav: values[2] ?? null,
  };
}

function parseCasSectionTransactions(lines) {
  const transactions = [];
  for (let index = 0; index < lines.length; index += 1) {
    let bestMatch = parseCasSipTransaction(lines[index]);
    let bestCount = bestMatch ? 1 : 0;
    let bestScore = bestMatch
      ? 1 + Number(bestMatch.units != null) + Number(bestMatch.nav != null)
      : 0;
    for (let count = 2; count <= 8 && index + count <= lines.length; count += 1) {
      const group = lines.slice(index, index + count);
      const samePage = group.every((line) => line.pageNumber === group[0].pageNumber);
      const closeBaselines = group.every((line) => Math.abs(line.y - group[0].y) <= 9);
      if (!samePage || !closeBaselines) break;

      const items = group.flatMap((line) => line.items || [])
        .sort((left, right) => left.x - right.x);
      const text = items.length
        ? items.map((item) => item.text).join(" ")
        : group.map((line) => line.text).join(" ");
      const combinedMatch = parseCasSipTransaction({ text });
      const score = combinedMatch
        ? 1 + Number(combinedMatch.units != null) + Number(combinedMatch.nav != null)
        : 0;
      if (score > bestScore) {
        bestMatch = combinedMatch;
        bestCount = count;
        bestScore = score;
      }
    }
    if (bestMatch) {
      transactions.push(bestMatch);
      index += bestCount - 1;
    }
  }
  return transactions;
}

function findCasCandidateForText(text, candidates) {
  const normalize = (value) => cleanCasName(value).toLocaleLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const normalizedLine = normalize(text);
  const ignoredTokens = new Set([
    "and", "fund", "funds", "mutual", "of", "scheme",
  ]);
  const lineTokens = new Set(normalizedLine.split(/\s+/).filter((token) => token.length > 2 && !ignoredTokens.has(token)));
  let bestCandidate = null;
  let bestScore = 0;
  for (const candidate of candidates) {
    const candidateName = normalize(candidate.name);
    if (candidateName && normalizedLine.includes(candidateName)) return candidate;
    const tokens = normalize(candidate.name).split(/\s+/)
      .filter((token) => token.length > 2 && !ignoredTokens.has(token));
    if (tokens.length < 2) continue;
    const matched = tokens.filter((token) => lineTokens.has(token)).length;
    const score = matched / tokens.length;
    if (matched >= 2 && score >= 0.65 && score > bestScore) {
      bestCandidate = candidate;
      bestScore = score;
    }
  }
  return bestCandidate;
}

function attachCasClosingUnitBalances(lines, candidates) {
  let activeCandidate = null;
  let pendingBalanceCandidate = null;
  let activePage = null;
  let matchedBalances = 0;
  for (const line of lines) {
    if (line.pageNumber != null && line.pageNumber !== activePage) {
      activePage = line.pageNumber;
      activeCandidate = null;
      pendingBalanceCandidate = null;
    }

    const matchedCandidate = findCasCandidateForText(line.text, candidates);
    if (matchedCandidate) {
      activeCandidate = matchedCandidate;
      pendingBalanceCandidate = null;
    } else if (isCasSchemeLine(line.text) && !isCasNonHoldingLine(line.text)) {
      activeCandidate = null;
      pendingBalanceCandidate = null;
    }

    const balanceMatch = line.text.match(/\bclosing\s+unit\s+balance\b\s*:?\s*(-?\d[\d,]*(?:\.\d+)?)/i);
    if (balanceMatch) {
      const target = matchedCandidate || activeCandidate;
      if (!target) continue;
      target.closingUnitBalance = Number(balanceMatch[1].replaceAll(",", ""));
      pendingBalanceCandidate = null;
      matchedBalances += 1;
      continue;
    }

    if (/\bclosing\s+unit\s+balance\b/i.test(line.text)) {
      pendingBalanceCandidate = matchedCandidate || activeCandidate;
      continue;
    }

    if (pendingBalanceCandidate) {
      const valueMatch = line.text.match(/^\s*[:=]?\s*(-?\d[\d,]*(?:\.\d+)?)(?:\s*(?:units?)?)\s*$/i);
      if (valueMatch) {
        pendingBalanceCandidate.closingUnitBalance = Number(valueMatch[1].replaceAll(",", ""));
        matchedBalances += 1;
      }
      pendingBalanceCandidate = null;
    }
  }
  return matchedBalances;
}

function extractCasTransactions(lines, candidates) {
  let activeCandidate = null;
  let activePage = null;
  for (const line of lines) {
    if (line.pageNumber != null && line.pageNumber !== activePage) {
      activePage = line.pageNumber;
      activeCandidate = null;
    }
    const matchedCandidate = findCasCandidateForText(line.text, candidates);
    const transaction = parseCasSipTransaction(line);
    if (transaction) {
      const candidate = matchedCandidate || activeCandidate;
      if (!candidate || candidate.transactions.length >= MAX_CAS_TRANSACTIONS) continue;
      const duplicate = candidate.transactions.some((existing) =>
        existing.date === transaction.date &&
        existing.type === transaction.type &&
        existing.amount === transaction.amount &&
        existing.units === transaction.units &&
        existing.nav === transaction.nav);
      if (!duplicate) candidate.transactions.push(transaction);
      continue;
    }
    if (matchedCandidate) {
      activeCandidate = matchedCandidate;
    } else if (isCasSchemeLine(line.text) && !isCasNonHoldingLine(line.text)) {
      activeCandidate = null;
    }
  }
}

function extractCasCandidates(lines) {
  const candidates = [];
  let pendingScheme = null;
  for (const line of lines) {
    if (parseCasSipTransaction(line)) {
      pendingScheme = null;
      continue;
    }
    if (isCasNonHoldingLine(line.text)) {
      pendingScheme = null;
      continue;
    }
    const schemeLine = isCasSchemeLine(line.text);
    const numbers = pdfNumbers(line.items);
    if (!numbers.length) {
      if (schemeLine) pendingScheme = { text: line.text, y: line.y };
      continue;
    }

    const nearbyScheme = pendingScheme && Math.abs(pendingScheme.y - line.y) <= 20
      ? pendingScheme.text
      : "";
    const sourceText = schemeLine ? line.text : nearbyScheme;
    pendingScheme = null;
    if (!sourceText || candidates.length >= 500) continue;

    const name = cleanCasName(sourceText);
    const value = numbers.at(-1);
    if (!name || !Number.isFinite(value) || value <= 0) continue;
    candidates.push({
      name,
      value: String(value),
      transactions: [],
      sourceLine: (sourceText === line.text ? line.text : `${sourceText} ${line.text}`)
        .replace(/\s+/g, " ")
        .slice(0, 240),
      included: numbers.length >= 2,
    });
  }
  return candidates;
}

function isCasStatementSectionHeading(text) {
  const hasIsin = /\bisin\s*:?\s*[a-z0-9]+\b/i.test(text);
  const hasSchemeCode = /^\s*(?:[A-Z]\s+[A-Z]{1,3}|(?=[A-Z0-9]{6,}-)[A-Z0-9]*\d[A-Z0-9]*)-/i.test(text);
  const hasSchemeDescriptor = /\b(?:growth|idcw|dividend|direct\s+plan|regular\s+plan|small\s+cap|large\s+cap|mid[\s-]?cap|large\s+(?:and|&)\s+mid[\s-]?cap|flexi\s+cap|multi[\s-]?cap|liquid|credit\s+risk|contra|elss|hybrid|arbitrage|overnight|index|fof|focused|value|thematic|balanced(?:\s+advantage)?)\b/i.test(text);
  return isCasSchemeLine(text) && (hasIsin || hasSchemeCode || hasSchemeDescriptor);
}

function casSchemeNameScore(text) {
  const name = cleanCasName(text);
  const recognizedFundHouse = /\b(?:nippon(?:\s+india)?|mirae\s+asset|parag\s+parikh|baroda\s+bnp\s+paribas|helios|invesco|aditya\s+birla|hdfc|icici\s+prudential|sbi|axis|kotak|dsp|uti|tata|quant|navi|motilal\s+oswal|edelweiss|bandhan|canara\s+robeco|franklin\s+templeton|union|lic|hsbc|boi|jm\s+financial)\b/i.test(name);
  return Number(recognizedFundHouse) * 100 + Math.min(name.split(/\s+/).length, 20);
}

function extractCasStatementSections(lines) {
  const candidates = [];
  let activeSection = null;
  let foundSections = false;

  for (const line of lines) {
    if (isCasStatementSectionHeading(line.text)) {
      foundSections = true;
      if (!activeSection) {
        activeSection = { names: [], lines: [] };
      }
      activeSection.names.push(line.text);
      activeSection.lines.push(line);
      continue;
    }
    if (!activeSection) continue;

    activeSection.lines.push(line);
    const balanceMatch = line.text.match(/\bclosing\s+unit\s+balance\b\s*:?\s*(-?\d[\d,]*(?:\.\d+)?)/i);
    if (!balanceMatch) continue;

    const closingUnitBalance = Number(balanceMatch[1].replaceAll(",", ""));
    if (closingUnitBalance > 0) {
      const marketValueLine = [...activeSection.lines].reverse()
        .find((sectionLine) => /\bmarket\s+value\b/i.test(sectionLine.text));
      const marketValueText = marketValueLine
        ? marketValueLine.text.slice(marketValueLine.text.toLocaleLowerCase().lastIndexOf("market value"))
        : "";
      const value = pdfNumbers([{ text: marketValueText }]).at(-1);
      const schemeName = activeSection.names
        .map((name) => ({ name: cleanCasName(name), score: casSchemeNameScore(name) }))
        .filter((candidate) => candidate.name)
        .sort((left, right) => right.score - left.score)[0]?.name;
      if (Number.isFinite(value) && value > 0 && schemeName) {
        const transactions = parseCasSectionTransactions(activeSection.lines)
          .slice(0, MAX_CAS_TRANSACTIONS);
        candidates.push({
          name: schemeName,
          value: String(value),
          transactions,
          closingUnitBalance,
          sourceLine: activeSection.names[0].replace(/\s+/g, " ").slice(0, 240),
          included: true,
        });
      }
    }
    activeSection = null;
  }

  return { foundSections, candidates };
}

async function extractCasPdf(file) {
  const pdfjsLib = await import(`https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VERSION}/build/pdf.mjs`);
  pdfjsLib.GlobalWorkerOptions.workerSrc =
    `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VERSION}/build/pdf.worker.mjs`;

  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  let passwordCancelled = false;
  let passwordAttempts = 0;
  loadingTask.onPassword = (updatePassword) => {
    requestCasPdfPassword(passwordAttempts > 0).then((password) => {
      if (password === null) {
        passwordCancelled = true;
        void loadingTask.destroy();
        return;
      }
      passwordAttempts += 1;
      updatePassword(password);
    });
  };

  let pdf;
  try {
    pdf = await loadingTask.promise;
    if (pdf.numPages > MAX_CAS_PDF_PAGES) {
      throw new Error(`This PDF has more than ${MAX_CAS_PDF_PAGES} pages. Export a shorter statement and try again.`);
    }
    const lines = [];
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber);
      lines.push(...makePdfLines(await page.getTextContent()).map((line) => ({ ...line, pageNumber })));
    }
    if (!lines.length) {
      throw new Error("No selectable text was found. Scanned/image-only PDFs are not supported; use a searchable CAS PDF or CSV.");
    }
    const holderEmail = extractCasHolderEmail(lines);
    const statementSections = extractCasStatementSections(lines);
    let candidates;
    if (statementSections.foundSections) {
      candidates = statementSections.candidates;
    } else {
      candidates = extractCasCandidates(lines);
      const hasClosingUnitBalances = lines.some((line) => /\bclosing\s+unit\s+balance\b/i.test(line.text));
      const matchedBalances = attachCasClosingUnitBalances(lines, candidates);
      if (hasClosingUnitBalances && matchedBalances === 0) {
        throw new Error("Closing Unit Balance values were found, but could not be matched to mutual-fund sections. Verify that the CAS PDF contains selectable text and try again.");
      }
      if (hasClosingUnitBalances) {
        candidates = candidates.filter((candidate) => candidate.closingUnitBalance > 0);
      }
      extractCasTransactions(lines, candidates);
    }
    return candidates.map((candidate) => ({ ...candidate, holder: holderEmail }));
  } catch (error) {
    if (passwordCancelled) return null;
    throw error;
  } finally {
    await loadingTask.destroy();
  }
}

function requestCasPdfPassword(isRetry) {
  return new Promise((resolve) => {
    const dialog = document.querySelector("#cas-password-dialog");
    const form = document.querySelector("#cas-password-form");
    const input = document.querySelector("#cas-password-input");
    const message = document.querySelector("#cas-password-message");
    const cancelButton = document.querySelector("#cas-password-cancel");
    let completed = false;
    message.textContent = isRetry
      ? "That password was not accepted. Try again. It is used only in this browser."
      : "Enter the PDF password. It is used only in this browser.";
    input.value = "";

    const finish = (password) => {
      if (completed) return;
      completed = true;
      input.value = "";
      form.removeEventListener("submit", onSubmit);
      cancelButton.removeEventListener("click", onCancel);
      dialog.removeEventListener("cancel", onCancel);
      dialog.close();
      resolve(password);
    };
    const onSubmit = (event) => {
      event.preventDefault();
      finish(input.value);
    };
    const onCancel = (event) => {
      if (event.type === "cancel") event.preventDefault();
      finish(null);
    };

    form.addEventListener("submit", onSubmit);
    cancelButton.addEventListener("click", onCancel);
    dialog.addEventListener("cancel", onCancel);
    dialog.showModal();
    input.focus();
  });
}

function updateCasReviewCount() {
  const rows = [...document.querySelectorAll("#cas-review-body tr")];
  const selected = rows.filter((row) => row.querySelector("[data-cas-include]").checked);
  const valid = selected.filter((row) => {
    const name = row.querySelector("[data-cas-name]").value.trim();
    const holderInput = row.querySelector("[data-cas-holder]");
    const value = Number(row.querySelector("[data-cas-value]").value);
    const nameTooLong = Array.from(name).length > 60;
    row.querySelector("[data-cas-name-error]").hidden = !nameTooLong;
    const holderValid = holderInput.validity.valid && Array.from(holderInput.value.trim()).length <= 254;
    row.querySelector("[data-cas-holder-error]").hidden = holderValid;
    return name && !nameTooLong && holderValid &&
      Number.isFinite(value) && value > 0;
  });
  const importButton = document.querySelector("#cas-review-import");
  importButton.disabled = valid.length === 0 || valid.length !== selected.length;
  importButton.textContent = valid.length
    ? `Import ${valid.length} selected`
    : "Import selected";
  const overlongNames = selected.filter((row) =>
    Array.from(row.querySelector("[data-cas-name]").value.trim()).length > 60).length;
  const invalidHolders = selected.filter((row) => {
    const holder = row.querySelector("[data-cas-holder]");
    return !holder.validity.valid || Array.from(holder.value.trim()).length > 254;
  }).length;
  document.querySelector("#cas-review-count").textContent =
    `${casReviewCandidates.filter((candidate) => !candidate.manual).length} PDF candidate(s); ${selected.length} selected.` +
    (overlongNames ? ` Shorten ${overlongNames} name(s) to 60 characters or fewer.` : "") +
    (invalidHolders ? ` Add a valid CAS holder email for ${invalidHolders} selected row(s).` : "");
}

function renderCasReviewRows() {
  const body = document.querySelector("#cas-review-body");
  body.replaceChildren();
  for (const candidate of casReviewCandidates) {
    const row = document.createElement("tr");
    const includeCell = document.createElement("td");
    const include = document.createElement("input");
    include.type = "checkbox";
    include.checked = candidate.included;
    include.dataset.casInclude = "";
    include.setAttribute("aria-label", `Include ${candidate.name || "manual entry"}`);
    includeCell.append(include);

    const nameCell = document.createElement("td");
    const name = document.createElement("input");
    name.type = "text";
    name.maxLength = 60;
    name.value = candidate.name;
    name.placeholder = "Mutual fund scheme name";
    name.dataset.casName = "";
    name.setAttribute("aria-label", "Fund name");
    const nameError = document.createElement("small");
    nameError.className = "cas-review-error";
    nameError.dataset.casNameError = "";
    nameError.hidden = true;
    nameError.textContent = "Database limit: 60 characters. Shorten this name.";
    nameCell.append(name, nameError);

    const holderCell = document.createElement("td");
    const holder = document.createElement("input");
    holder.type = "email";
    holder.maxLength = 254;
    holder.required = true;
    holder.value = candidate.holder || "";
    holder.placeholder = "Email from CAS PDF";
    holder.dataset.casHolder = "";
    holder.setAttribute("aria-label", `Holder email for ${candidate.name || "manual entry"}`);
    const holderError = document.createElement("small");
    holderError.className = "cas-review-error";
    holderError.dataset.casHolderError = "";
    holderError.hidden = true;
    holderError.textContent = "Enter the holder email from the CAS (up to 254 characters).";
    holderCell.append(holder, holderError);

    const valueCell = document.createElement("td");
    const value = document.createElement("input");
    value.type = "number";
    value.min = "0.01";
    value.step = "0.01";
    value.inputMode = "decimal";
    value.value = candidate.value;
    value.dataset.casValue = "";
    value.setAttribute("aria-label", `Current value for ${candidate.name || "manual entry"}`);
    valueCell.append(value);

    const sourceCell = document.createElement("td");
    sourceCell.textContent = candidate.sourceLine;
    sourceCell.className = "cas-raw-cell";
    const transactionCell = document.createElement("td");
    const transactions = candidate.transactions || [];
    const transactionTotal = transactions.reduce((sum, transaction) => sum + transaction.amount, 0);
    transactionCell.textContent = transactions.length
      ? `${transactions.length} · ${goldCurrencyFormatter.format(transactionTotal)}`
      : "None found";
    transactionCell.className = "cas-transaction-cell";
    row.append(includeCell, nameCell, holderCell, valueCell, transactionCell, sourceCell);
    body.append(row);
  }
  updateCasReviewCount();
}

function openCasReview(candidates) {
  casReviewCandidates = candidates;
  const intro = document.querySelector("#cas-review-intro");
  intro.textContent = candidates.length
    ? "The PDF is read in this browser and is not uploaded. Verify each scheme name, holder email, and current market value; detected SIP/ISIP transactions are saved under the matching fund when available."
    : "The PDF is read in this browser and is not uploaded. No likely fund rows were detected, so add the scheme names, holder emails, and values manually below.";
  renderCasReviewRows();
  document.querySelector("#cas-review-dialog").showModal();
}

async function importCasPdf(file) {
  if (file.size > MAX_CAS_PDF_SIZE) {
    showToast("CAS PDF files must be smaller than 20 MB.");
    return;
  }
  try {
    const candidates = await extractCasPdf(file);
    if (candidates === null) {
      showToast("PDF import canceled.");
      return;
    }
    openCasReview(candidates);
  } catch (error) {
    showToast(error.message || "Could not read this PDF. Try a searchable CAS PDF or CSV.");
  }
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
    holder: headers.indexOf("holder"),
    quantityGrams: headers.indexOf("quantity (g)"),
    goldPurityKarat: headers.indexOf("purity (k)"),
    casTransactions: headers.indexOf("transactions (json)"),
  };
  if ([columns.name, columns.type, columns.category, columns.value].some((column) => column < 0)) {
    showToast("This CSV is missing OurNetWorth columns. Export a CSV from the previous app and try again.");
    return;
  }

  const imported = [];
  for (const [index, row] of rows.entries()) {
    const name = row[columns.name]?.trim();
    const type = row[columns.type]?.trim().toLocaleLowerCase();
    const category = row[columns.category]?.trim();
    const value = Number(row[columns.value]?.replaceAll(",", "").trim());
    const holder = (columns.holder >= 0 ? row[columns.holder]?.trim() : "") || getDefaultHolder();
    const gramsText = columns.quantityGrams >= 0 ? row[columns.quantityGrams]?.trim() || "" : "";
    const purityText = columns.goldPurityKarat >= 0 ? row[columns.goldPurityKarat]?.trim() || "" : "";
    const transactionsText = columns.casTransactions >= 0 ? row[columns.casTransactions]?.trim() || "" : "";
    const hasGoldDetails = Boolean(gramsText || purityText);
    const quantityGrams = hasGoldDetails ? Number(gramsText) : null;
    const goldPurityKarat = hasGoldDetails ? Number(purityText) : null;
    let casTransactions = [];
    if (transactionsText) {
      try {
        casTransactions = JSON.parse(transactionsText);
      } catch {
        showToast(`CSV row ${index + 2} has invalid transaction JSON. Nothing was imported.`);
        return;
      }
      if (!isValidCasTransactions(casTransactions)) {
        showToast(`CSV row ${index + 2} has invalid SIP transaction details. Nothing was imported.`);
        return;
      }
    }
    const goldDetailsValid = !hasGoldDetails || (
      category === "Gold" &&
      gramsText &&
      purityText &&
      Number.isFinite(quantityGrams) &&
      quantityGrams > 0 &&
      quantityGrams <= 999999999.999 &&
      [18, 22, 24].includes(goldPurityKarat)
    );
    if (!name || (type !== "asset" && type !== "liability") ||
      !holder || Array.from(holder).length > 254 || categoryConfig[category]?.kind !== type ||
      !Number.isFinite(value) || value <= 0 || !goldDetailsValid ||
      (casTransactions.length > 0 && (category !== "Mutual Funds" || type !== "asset"))) {
      showToast(`CSV row ${index + 2} has invalid entry details. Check the name, holder, category, value, and any gold weight/purity fields. Nothing was imported.`);
      return;
    }
    imported.push({
      household_id: householdId,
      name,
      holder,
      category,
      entry_type: type,
      value,
      quantity_grams: quantityGrams,
      gold_purity_karat: goldPurityKarat,
      cas_transactions: casTransactions,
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

async function importCasReviewRows() {
  if (!supabaseClient || !householdId) {
    showToast("Sign in to your household before importing mutual fund entries.");
    return;
  }
  const rows = [...document.querySelectorAll("#cas-review-body tr")];
  const selectedRows = rows.filter((row) => row.querySelector("[data-cas-include]").checked);
  const imported = selectedRows.map((row) => {
    const candidate = casReviewCandidates[rows.indexOf(row)];
    return {
      household_id: householdId,
      name: row.querySelector("[data-cas-name]").value.trim(),
      holder: row.querySelector("[data-cas-holder]").value.trim(),
      category: "Mutual Funds",
      entry_type: "asset",
      value: Number(row.querySelector("[data-cas-value]").value),
      cas_transactions: candidate.transactions || [],
    };
  });
  if (!imported.length || imported.some((entry) =>
    !entry.name || Array.from(entry.name).length > 60 || !entry.holder ||
    Array.from(entry.holder).length > 254 || !Number.isFinite(entry.value) || entry.value <= 0 ||
    !isValidCasTransactions(entry.cas_transactions)) ||
    selectedRows.some((row) => !row.querySelector("[data-cas-holder]").validity.valid)) {
    updateCasReviewCount();
    return;
  }
  const button = document.querySelector("#cas-review-import");
  button.disabled = true;
  const { error } = await supabaseClient.from("portfolio_entries").insert(imported);
  if (error) {
    console.error("Could not import CAS holdings.", error);
    const constraintMessage = error.code === "23514" ? error.message || "" : "";
    showToast(constraintMessage.includes("portfolio_entries_name_check")
      ? "Fund names must be between 1 and 60 characters. Shorten the names and retry."
      : constraintMessage.includes("portfolio_entries_holder_check")
        ? "Holder emails must be between 1 and 254 characters. Correct the email and retry."
        : "CAS import failed. No entries were added; check your connection and try again.");
    updateCasReviewCount();
    return;
  }
  document.querySelector("#cas-review-dialog").close();
  const refreshed = await loadEntriesFromCloud();
  showToast(refreshed
    ? `${imported.length} mutual fund ${imported.length === 1 ? "entry" : "entries"} imported.`
    : "Mutual fund entries were imported, but the latest portfolio could not be loaded. Reload to verify.");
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
    updateCategoryFilterOptions();
    renderTable();
    document.querySelector("#holdings-section").scrollIntoView({ behavior: "smooth", block: "start" });
  });
});

["#add-asset-top", "#holdings-add-button", "#empty-add-button"].forEach((selector) => {
  document.querySelector(selector).addEventListener("click", () => openDialog());
});
document.querySelector("#view-assets-button").addEventListener("click", () => {
  document.querySelector('.nav-item[data-view="assets"]').click();
});
document.querySelector("#kite-connect-button").addEventListener("click", connectZerodha);
document.querySelector("#kite-sync-button").addEventListener("click", syncZerodha);
document.querySelector("#close-dialog").addEventListener("click", () => elements.dialog.close());
document.querySelector("#cancel-dialog").addEventListener("click", () => elements.dialog.close());
elements.type.addEventListener("change", () => {
  updateCategoryOptions();
  updateGoldFields(true);
});
elements.category.addEventListener("change", () => {
  updateFormNote();
  updateGoldFields(true);
});
elements.goldWeight.addEventListener("input", updateGoldValuation);
elements.goldPurity.addEventListener("change", updateGoldValuation);
elements.goldRateRefresh.addEventListener("click", fetchCurrentGoldRate);
elements.search.addEventListener("input", renderTable);
elements.categoryFilter.addEventListener("change", renderTable);
elements.selectVisibleMutualFunds.addEventListener("click", () => {
  getVisibleEntries().forEach((entry) => {
    if (entry.category === "Mutual Funds" && entry.sourceKind !== "zerodha") {
      selectedMutualFundIds.add(entry.id);
    }
  });
  renderTable();
});
elements.clearMutualFundSelection.addEventListener("click", () => {
  selectedMutualFundIds.clear();
  renderTable();
});
elements.deleteSelectedMutualFunds.addEventListener("click", deleteSelectedMutualFunds);
document.querySelectorAll(".table-sort-button").forEach((button) => {
  button.addEventListener("click", () => {
    const column = button.dataset.sort;
    if (sortColumn === column) {
      sortDirection = sortDirection === "asc" ? "desc" : "asc";
    } else {
      sortColumn = column;
      sortDirection = column === "value" || column === "updated" ? "desc" : "asc";
    }
    renderTable();
  });
});
elements.dialog.addEventListener("click", (event) => {
  if (event.target === elements.dialog) elements.dialog.close();
});

elements.form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const data = new FormData(elements.form);
  const isGold = elements.type.value === "asset" && elements.category.value === "Gold";
  const quantityGrams = isGold ? Number(data.get("quantity_grams")) : null;
  const goldPurityKarat = isGold ? Number(data.get("gold_purity_karat")) : null;
  const goldDetailsValid = !isGold || (
    Number.isFinite(quantityGrams) &&
    quantityGrams > 0 &&
    quantityGrams <= 999999999.999 &&
    [18, 22, 24].includes(goldPurityKarat) &&
    Number.isFinite(goldRatesByPurity?.[goldPurityKarat]) &&
    goldRatesByPurity[goldPurityKarat] > 0
  );
  const value = isGold
    ? goldDetailsValid
      ? goldRatesByPurity[goldPurityKarat] * quantityGrams
      : Number.NaN
    : Number(data.get("value"));
  const entry = {
    name: String(data.get("name")).trim(),
    holder: String(data.get("holder")).trim(),
    category: String(data.get("category")),
    type: String(data.get("type")),
    value,
    quantityGrams,
    goldPurityKarat,
  };
  if (!goldDetailsValid) {
    showToast("Enter a valid gold weight and fetch the current rate before saving.");
    return;
  }
  if (!entry.name || entry.name.length > 60 || !entry.holder || Array.from(entry.holder).length > 254 ||
    !Number.isFinite(entry.value) || entry.value <= 0 ||
    categoryConfig[entry.category]?.kind !== entry.type) {
    showToast("Enter a name, asset holder, category, and value greater than zero.");
    return;
  }
  const button = elements.saveEntryButton;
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
  if (button.dataset.toggleTransactions) {
    const id = button.dataset.toggleTransactions;
    if (expandedMutualFundIds.has(id)) expandedMutualFundIds.delete(id);
    else expandedMutualFundIds.add(id);
    renderTable();
    return;
  }
  if (button.dataset.edit) {
    const entry = entries.find((item) => item.id === button.dataset.edit);
    if (entry) openDialog(entry);
  }
  if (button.dataset.delete) {
    const entry = entries.find((item) => item.id === button.dataset.delete);
    if (entry) deleteEntry(entry.id, entry.name);
  }
});
elements.body.addEventListener("change", (event) => {
  const checkbox = event.target.closest("input[data-select-mutual-fund]");
  if (!checkbox) return;
  if (checkbox.checked) selectedMutualFundIds.add(checkbox.dataset.selectMutualFund);
  else selectedMutualFundIds.delete(checkbox.dataset.selectMutualFund);
  updateMutualFundBulkActions(getVisibleEntries());
});

document.querySelector("#balance-toggle").addEventListener("click", (event) => {
  hiddenBalances = !hiddenBalances;
  const button = event.currentTarget;
  button.setAttribute("aria-label", hiddenBalances ? "Show balances" : "Hide balances");
  button.title = hiddenBalances ? "Show balances" : "Hide balances";
  render();
});

document.querySelector("#goal-planner-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const targetValue = Number(document.querySelector("#goal-target-value").value);
  const monthlyContribution = Number(document.querySelector("#goal-monthly-amount").value);
  const currentValue = getCurrentMFValue();
  const result = document.querySelector("#goal-planner-result");

  if (!Number.isFinite(targetValue) || targetValue <= 0 ||
    !Number.isFinite(monthlyContribution) || monthlyContribution < 0) {
    result.textContent = "Enter a positive target and a non-negative monthly SIP amount.";
    return;
  }

  const months = estimateMFMonthsToTarget(currentValue, monthlyContribution, targetValue, 0.08);
  if (months === 0) {
    result.textContent = "Your current MF portfolio value already meets this goal.";
  } else if (months == null) {
    result.textContent = currentValue <= 0 && monthlyContribution <= 0
      ? "Enter a positive monthly SIP amount to estimate this goal."
      : "This target is not reached within 40 years at this pace. Increase the monthly SIP or choose a smaller target.";
  } else {
    const estimatedDate = new Date();
    estimatedDate.setDate(1);
    estimatedDate.setMonth(estimatedDate.getMonth() + months);
    result.textContent = `Estimated in ${months} months, around ${formatMFInsightDate(new Date(Date.UTC(estimatedDate.getFullYear(), estimatedDate.getMonth(), 1)))} at an assumed 8% annual return.`;
  }
});

document.querySelector("#privacy-info").addEventListener("click", () => {
  showToast("Only accounts in your Supabase household can access these entries. Zerodha tokens stay server-side.");
});

document.querySelector("#export-button").addEventListener("click", () => {
  const rows = [["Name", "Holder", "Type", "Category", "Current value (INR)", "Quantity (g)", "Purity (K)", "Transactions (JSON)", "Last updated", "Source"]];
  entries.forEach((entry) => rows.push([
    entry.name, entry.holder, entry.type, entry.category, String(entry.value),
    entry.quantityGrams ?? "", entry.goldPurityKarat ?? "", JSON.stringify(entry.casTransactions || []), entry.updated || "",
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
  if (file) {
    if (file.type === "application/pdf" || file.name.toLocaleLowerCase().endsWith(".pdf")) importCasPdf(file);
    else importCsvFile(file);
  }
  event.target.value = "";
});
document.querySelector("#cas-review-body").addEventListener("input", updateCasReviewCount);
document.querySelector("#cas-review-body").addEventListener("change", (event) => {
  if (event.target.matches("[data-cas-include]")) {
    const rowIndex = [...event.target.closest("tbody").rows].indexOf(event.target.closest("tr"));
    casReviewCandidates[rowIndex].included = event.target.checked;
  }
  updateCasReviewCount();
});
document.querySelector("#cas-select-all").addEventListener("click", () => {
  casReviewCandidates.forEach((candidate) => {
    candidate.included = true;
  });
  document.querySelectorAll("#cas-review-body [data-cas-include]").forEach((checkbox) => {
    checkbox.checked = true;
  });
  updateCasReviewCount();
});
document.querySelector("#cas-deselect-all").addEventListener("click", () => {
  casReviewCandidates.forEach((candidate) => {
    candidate.included = false;
  });
  document.querySelectorAll("#cas-review-body [data-cas-include]").forEach((checkbox) => {
    checkbox.checked = false;
  });
  updateCasReviewCount();
});
document.querySelector("#cas-add-row").addEventListener("click", () => {
  [...document.querySelectorAll("#cas-review-body tr")].forEach((row, index) => {
    const candidate = casReviewCandidates[index];
    candidate.name = row.querySelector("[data-cas-name]").value;
    candidate.holder = row.querySelector("[data-cas-holder]").value;
    candidate.value = row.querySelector("[data-cas-value]").value;
    candidate.included = row.querySelector("[data-cas-include]").checked;
  });
  casReviewCandidates.push({
    name: "",
    holder: "",
    value: "",
    sourceLine: "Added manually",
    included: true,
    manual: true,
  });
  renderCasReviewRows();
});
document.querySelector("#cas-review-import").addEventListener("click", importCasReviewRows);
document.querySelector("#cas-review-close").addEventListener("click", () => {
  document.querySelector("#cas-review-dialog").close();
});
document.querySelector("#cas-review-cancel").addEventListener("click", () => {
  document.querySelector("#cas-review-dialog").close();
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

elements.authForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!supabaseClient) return;
  const email = elements.authEmail.value.trim();
  const password = elements.authPassword.value;
  elements.authSubmit.disabled = true;
  setAuthMessage("");
  const result = await supabaseClient.auth.signInWithPassword({ email, password });
  elements.authSubmit.disabled = false;
  if (result.error) {
    setAuthMessage(result.error.message, true);
    return;
  }
  if (result.data.session) {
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
