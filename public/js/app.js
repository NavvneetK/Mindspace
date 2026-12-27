const views = Array.from(document.querySelectorAll(".view"));
const navigation = document.querySelectorAll(".glass-bar nav a");
const useDashboardApi = location.protocol !== "file:";
const today = new Date();
const dateLabel = document.querySelector("#today");
dateLabel.dateTime = today.toLocaleDateString("sv-SE");
dateLabel.textContent = new Intl.DateTimeFormat(undefined, {
  weekday: "short", month: "short", day: "numeric",
}).format(today);

function showView(moveFocus = false) {
  const id = location.hash.slice(1);
  if (id === "workspace") return;

  const current = views.find((view) => view.id === id) ?? views[0];
  for (const view of views) view.hidden = view !== current;
  for (const link of navigation) {
    if (link.hash === "#" + current.id) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }

  const heading = current.querySelector("h1");
  const label = current.id === "overview" ? "Overview" : heading.textContent;
  document.title = "MindSpace — " + label;
  if (moveFocus) {
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }
}

window.addEventListener("hashchange", () => showView(true));
showView();

async function requestDashboard(url, options) {
  const response = await fetch(url, { cache: "no-store", ...options });
  if (!response.ok) throw new Error("Request failed (" + response.status + ")");
  return response.json();
}

const activityList = document.querySelector("#activity");
const activityEmpty = document.querySelector("#activity-empty");
const activityStatus = document.querySelector("#activity-status");
let activityRequest;

function activityRow(message) {
  const row = document.createElement("li");
  row.textContent = message;
  return row;
}

async function loadActivity() {
  activityRequest?.abort();
  activityRequest = new AbortController();
  const { signal } = activityRequest;
  try {
    const activity = await requestDashboard("/api/activity", { signal });
    if (signal.aborted) return;
    activityList.replaceChildren(...activity.map(({ message }) => activityRow(message)));
    activityEmpty.hidden = activity.length > 0;
    activityStatus.textContent = "";
  } catch {
    if (!signal.aborted) {
      activityEmpty.hidden = true;
      activityStatus.textContent = "Recent activity could not load.";
    }
  }
}

function recordActivity(message) {
  if (useDashboardApi) {
    loadActivity();
    return;
  }
  activityList.prepend(activityRow(message));
  if (activityList.children.length > 5) activityList.lastElementChild.remove();
  activityEmpty.hidden = true;
}

async function loadDailyQuote() {
  const status = document.querySelector("#quote-status");
  try {
    const { quote, author, source } = await requestDashboard("/api/quote");
    document.querySelector("#daily-quote").textContent = "“" + quote + "”";
    document.querySelector("#quote-author").textContent = author;
    status.textContent = source === "local" ? "Showing a local quote while the quote service is unavailable." : "";
  } catch {
    status.textContent = "The daily quote could not load. Showing a MindSpace quote.";
  }
}

const moods = document.querySelectorAll("[data-mood]");
const moodStatus = document.querySelector("#mood-status");

function setMoodBusy(busy) {
  for (const button of moods) button.disabled = busy;
}

function showMood(mood) {
  for (const choice of moods) choice.setAttribute("aria-pressed", String(choice.dataset.mood === mood));
  moodStatus.textContent = mood ? "Today’s mood: " + mood.toLowerCase() + "." : "";
}

async function loadMood() {
  setMoodBusy(true);
  try {
    const { mood } = await requestDashboard("/api/mood");
    showMood(mood);
  } catch {
    moodStatus.textContent = "Today’s mood could not load.";
  } finally {
    setMoodBusy(false);
  }
}

for (const button of moods) {
  button.addEventListener("click", async () => {
    const mood = button.dataset.mood;
    if (!useDashboardApi) {
      showMood(mood);
      return;
    }
    setMoodBusy(true);
    try {
      const saved = await requestDashboard("/api/mood", {
        method: "PUT",
        body: new URLSearchParams({ mood }),
      });
      showMood(saved.mood);
    } catch {
      moodStatus.textContent = "Your mood could not be saved. Try again.";
    } finally {
      setMoodBusy(false);
    }
  });
}

if (useDashboardApi) {
  loadMood();
  loadActivity();
  loadDailyQuote();
}

const entries = [];
const entryList = document.querySelector("#entries");
const entrySearch = document.querySelector("#entry-search");
const historyStatus = document.querySelector("#history-status");
const journalForm = document.querySelector("#journal-form");
const journalStatus = document.querySelector("#journal-status");
const journalSubmit = journalForm.querySelector('[type="submit"]');
const cancelEntryEdit = document.querySelector("#cancel-entry-edit");
const useJournalApi = location.protocol !== "file:";
let historyRequest;
let editingEntry = null;
let deletingEntry = false;

function resetJournalForm() {
  editingEntry = null;
  journalForm.reset();
  journalSubmit.textContent = "Add entry";
  cancelEntryEdit.hidden = true;
}

cancelEntryEdit.addEventListener("click", () => {
  resetJournalForm();
  journalStatus.textContent = "";
  journalForm.elements.title.focus();
});

async function deleteEntry(entry) {
  if (journalSubmit.disabled || deletingEntry) return;
  if (!window.confirm("Delete this journal entry?")) return;

  deletingEntry = true;
  try {
    if (useJournalApi) {
      journalStatus.textContent = "Deleting entry…";
      const response = await fetch("/api/journal/" + entry.id, { method: "DELETE" });
      if (!response.ok) throw new Error("Journal delete failed");
      if (editingEntry?.id === entry.id) resetJournalForm();
      await loadEntries();
    } else {
      entries.splice(entries.indexOf(entry), 1);
      if (editingEntry === entry) resetJournalForm();
      renderEntries();
    }
    journalStatus.textContent = "Entry deleted.";
    if (document.activeElement === document.body) entrySearch.focus();
  } catch {
    journalStatus.textContent = "Entry could not be deleted.";
  } finally {
    deletingEntry = false;
  }
}

function renderEntries() {
  const query = entrySearch.value.trim().toLowerCase();
  const matching = useJournalApi
    ? entries
    : entries.filter((entry) => (entry.title + " " + entry.text).toLowerCase().includes(query));
  entryList.replaceChildren();

  for (const entry of matching) {
    const row = document.createElement("li");
    const title = document.createElement("strong");
    const text = document.createElement("p");
    title.textContent = entry.title;
    text.textContent = entry.text;
    row.append(title);
    if (!useJournalApi || Number.isSafeInteger(entry.id)) {
      const edit = document.createElement("button");
      edit.type = "button";
      edit.className = "button secondary";
      edit.textContent = "Edit";
      edit.setAttribute("aria-label", "Edit " + entry.title);
      edit.addEventListener("click", () => {
        if (journalSubmit.disabled || deletingEntry) return;
        editingEntry = entry;
        journalForm.elements.title.value = entry.title;
        journalForm.elements.text.value = entry.text;
        journalSubmit.textContent = "Save changes";
        cancelEntryEdit.hidden = false;
        journalStatus.textContent = "";
        journalForm.elements.title.focus();
      });
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "button secondary";
      remove.textContent = "Delete";
      remove.setAttribute("aria-label", "Delete " + entry.title);
      remove.addEventListener("click", () => deleteEntry(entry));
      row.append(edit, remove);
    }
    row.append(text);
    entryList.append(row);
  }

  const empty = document.querySelector("#entries-empty");
  empty.hidden = matching.length > 0;
  empty.textContent = query ? "No entries match your search." : "Your entries will appear here.";
}

async function loadEntries() {
  historyRequest?.abort();
  historyRequest = new AbortController();
  const { signal } = historyRequest;
  const query = entrySearch.value.trim();
  const params = new URLSearchParams({ q: query });

  historyStatus.textContent = "Loading entries…";
  document.querySelector("#entries-empty").hidden = true;
  entryList.replaceChildren();
  try {
    const url = query ? "/api/journal?" + params : "/api/journal";
    const response = await fetch(url, { cache: "no-store", signal });
    if (!response.ok) throw new Error("Journal request failed");
    const savedEntries = await response.json();
    if (!Array.isArray(savedEntries)) throw new Error("Invalid journal history");
    if (signal.aborted) return;
    entries.length = 0;
    for (const entry of savedEntries) entries.push(entry);
    historyStatus.textContent = "";
    renderEntries();
  } catch {
    if (!signal.aborted) {
      historyStatus.textContent = "Entries could not load. Change the search or reload to try again.";
    }
  }
}

if (useJournalApi) loadEntries();

journalForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (journalSubmit.disabled || deletingEntry) return;
  const title = journalForm.elements.title.value.trim();
  const text = journalForm.elements.text.value.trim();
  if (!title || !text) {
    journalStatus.textContent = "Enter a title and some thoughts.";
    return;
  }

  journalSubmit.disabled = true;
  cancelEntryEdit.disabled = true;
  journalForm.elements.title.readOnly = true;
  journalForm.elements.text.readOnly = true;
  const isEditing = editingEntry !== null;
  try {
    let entry = { title, text };
    if (useJournalApi) {
      journalStatus.textContent = "Saving entry…";
      const url = isEditing ? "/api/journal/" + editingEntry.id : "/api/journal";
      const response = await fetch(url, {
        method: isEditing ? "PUT" : "POST",
        body: new URLSearchParams({ title, text }),
      });
      if (!response.ok) throw new Error("Journal save failed");
      entry = await response.json();
    }

    recordActivity((isEditing ? "Edited journal entry: " : "Added journal entry: ") + entry.title);
    entrySearch.value = "";
    if (useJournalApi) {
      loadEntries();
    } else {
      if (isEditing) Object.assign(editingEntry, entry);
      else entries.unshift(entry);
      renderEntries();
    }
    resetJournalForm();
    journalStatus.textContent = isEditing ? "Changes saved." : useJournalApi ? "Entry saved." : "Entry added to this preview.";
  } catch {
    journalStatus.textContent = "Entry could not save. Your draft is still here.";
  } finally {
    journalSubmit.disabled = false;
    cancelEntryEdit.disabled = false;
    journalForm.elements.title.readOnly = false;
    journalForm.elements.text.readOnly = false;
  }
});
entrySearch.addEventListener("input", useJournalApi ? loadEntries : renderEntries);

const goalForm = document.querySelector("#goal-form");
const goalInput = document.querySelector("#goal-name");
const goalList = document.querySelector("#goal-list");
const goalSubmit = goalForm.querySelector("[type='submit']");
const cancelGoal = document.querySelector("#cancel-goal");
const goalsStatus = document.querySelector("#goals-status");
const goalsEmpty = document.querySelector("#goals-empty");
const useGoalsApi = location.protocol !== "file:";
const goals = [];
let editingGoal = null;

function setGoalBusy(busy) {
  goalSubmit.disabled = busy;
  cancelGoal.disabled = busy;
  goalInput.readOnly = busy;
  for (const button of goalList.querySelectorAll("button")) button.disabled = busy;
}

async function loadGoals() {
  setGoalBusy(true);
  goalsEmpty.hidden = true;
  goalsStatus.textContent = "Loading goals…";
  try {
    const response = await fetch("/api/goals", { cache: "no-store" });
    if (!response.ok) throw new Error("Goals request failed");
    const savedGoals = await response.json();
    if (!Array.isArray(savedGoals)) throw new Error("Invalid goals list");
    for (const goal of savedGoals) goals.push(goal);
    renderGoals();
    goalsStatus.textContent = "";
  } catch {
    goalsStatus.textContent = "Goals could not load. Reload to try again.";
  } finally {
    setGoalBusy(false);
  }
}

function finishGoalEdit() {
  editingGoal = null;
  goalForm.reset();
  goalSubmit.textContent = "Add goal";
  cancelGoal.hidden = true;
}

function renderGoals() {
  goalList.replaceChildren();
  for (const goal of goals) {
    const row = document.createElement("li");
    const name = document.createElement("strong");
    name.textContent = goal.name;
    const edit = document.createElement("button");
    edit.className = "button secondary";
    edit.textContent = "Edit";
    edit.setAttribute("aria-label", "Edit " + goal.name);
    edit.addEventListener("click", () => {
      editingGoal = goal;
      goalInput.value = goal.name;
      goalSubmit.textContent = "Update goal";
      cancelGoal.hidden = false;
      goalInput.focus();
    });

    const remove = document.createElement("button");
    remove.className = "button secondary";
    remove.textContent = "Delete";
    remove.setAttribute("aria-label", "Delete " + goal.name);
    remove.addEventListener("click", async () => {
      if (useGoalsApi && !window.confirm("Delete this goal?")) return;
      setGoalBusy(true);
      try {
        if (useGoalsApi) {
          const response = await fetch("/api/goals/" + goal.id, { method: "DELETE" });
          if (!response.ok) throw new Error("Goal delete failed");
        }
        goals.splice(goals.indexOf(goal), 1);
        if (editingGoal === goal) finishGoalEdit();
        renderGoals();
        goalsStatus.textContent = "Goal deleted.";
        goalInput.focus();
      } catch {
        goalsStatus.textContent = "Goal could not be deleted.";
      } finally {
        setGoalBusy(false);
      }
    });
    row.append(name, edit, remove);
    goalList.append(row);
  }
  goalsEmpty.hidden = goals.length > 0;
}

goalForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (goalSubmit.disabled) return;
  const name = goalInput.value.trim();
  if (!name) {
    goalsStatus.textContent = "Enter a goal name.";
    return;
  }
  setGoalBusy(true);
  try {
    let goal = { name };
    if (useGoalsApi) {
      const url = editingGoal ? "/api/goals/" + editingGoal.id : "/api/goals";
      const response = await fetch(url, {
        method: editingGoal ? "PUT" : "POST",
        body: new URLSearchParams({ name }),
      });
      if (!response.ok) throw new Error("Goal save failed");
      goal = await response.json();
    }
    if (editingGoal) Object.assign(editingGoal, goal);
    else goals.push(goal);
    finishGoalEdit();
    renderGoals();
    goalsStatus.textContent = useGoalsApi ? "Goal saved." : "Goal saved in this preview.";
    goalInput.focus();
  } catch {
    goalsStatus.textContent = "Goal could not save. Your draft is still here.";
  } finally {
    setGoalBusy(false);
  }
});
cancelGoal.addEventListener("click", () => {
  finishGoalEdit();
  goalInput.focus();
});

if (useGoalsApi) loadGoals();

function addChecklistRow(list, text, checked = false) {
  const row = document.createElement("li");
  const label = document.createElement("label");
  const checkbox = document.createElement("input");
  const name = document.createElement("span");
  checkbox.type = "checkbox";
  checkbox.checked = checked;
  name.textContent = text;
  label.append(checkbox, name);
  row.append(label);
  list.append(row);
  return checkbox;
}

const taskForm = document.querySelector("#task-form");
const taskInput = document.querySelector("#task-name");
const taskList = document.querySelector("#task-list");
const taskSubmit = taskForm.querySelector('[type="submit"]');
const taskEmpty = document.querySelector("#tasks-empty");
const taskStatus = document.querySelector("#tasks-status");

function updateTasks() {
  const total = taskList.children.length;
  const completed = taskList.querySelectorAll(":checked").length;
  taskEmpty.hidden = total > 0;
  document.querySelector("#task-count").textContent = completed + " of " + total + " complete";
}

function showTask(task) {
  const checkbox = addChecklistRow(taskList, task.name, task.completed);
  checkbox.addEventListener("change", async () => {
    if (!useDashboardApi) {
      task.completed = checkbox.checked;
      updateTasks();
      return;
    }
    checkbox.disabled = true;
    try {
      const saved = await requestDashboard("/api/tasks/" + task.id, {
        method: "PATCH",
        body: new URLSearchParams({ completed: checkbox.checked }),
      });
      task.completed = saved.completed;
      taskStatus.textContent = "";
    } catch {
      taskStatus.textContent = "Task completion could not be saved.";
    } finally {
      checkbox.checked = task.completed;
      checkbox.disabled = false;
      updateTasks();
    }
  });
}

async function loadTasks() {
  taskSubmit.disabled = true;
  taskEmpty.hidden = true;
  taskStatus.textContent = "Loading tasks…";
  try {
    const tasks = await requestDashboard("/api/tasks");
    for (const task of tasks) showTask(task);
    updateTasks();
    taskStatus.textContent = "";
  } catch {
    taskStatus.textContent = "Tasks could not load. Reload to try again.";
  } finally {
    taskSubmit.disabled = false;
  }
}

taskForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (taskSubmit.disabled) return;
  const name = taskInput.value.trim();
  if (!name) {
    taskStatus.textContent = "Enter a task name.";
    return;
  }
  taskSubmit.disabled = true;
  taskInput.readOnly = true;
  try {
    const task = useDashboardApi ? await requestDashboard("/api/tasks", {
      method: "POST",
      body: new URLSearchParams({ name }),
    }) : { name, completed: false };
    showTask(task);
    updateTasks();
    recordActivity("Added task: " + task.name);
    taskForm.reset();
    taskStatus.textContent = useDashboardApi ? "Task added." : "Task added in this preview.";
  } catch {
    taskStatus.textContent = "Task could not be added. Your draft is still here.";
  } finally {
    taskSubmit.disabled = false;
    taskInput.readOnly = false;
  }
});
if (useDashboardApi) loadTasks();

const milestoneList = document.querySelector("#milestones");
const learningSaveStatus = document.querySelector("#learning-save-status");
const milestones = [
  "Start an HTTP server",
  "Handle page routes",
  "Serve the frontend files",
  "Read a journal form submission",
  "Save entries to a JSON file",
  "Search entries with query parameters",
  "Create, update, and delete records",
  "Record events with EventEmitter",
  "Load a quote from an external API",
  "Handle errors and polish the app",
];

const milestoneCheckboxes = milestones.map((milestone) => addChecklistRow(milestoneList, milestone));

function updateLearning() {
  const completed = milestoneList.querySelectorAll(":checked").length;
  const percentage = Math.round(completed / milestones.length * 100);
  document.querySelector("#focus-progress").value = percentage;
  document.querySelector("#focus-progress-label").textContent = percentage + "%";
  document.querySelector("#learning-status").textContent =
    completed + " of " + milestones.length + " milestones complete";
}

function setLearningBusy(busy) {
  for (const checkbox of milestoneCheckboxes) checkbox.disabled = busy;
}

milestoneCheckboxes.forEach((checkbox, index) => {
  checkbox.addEventListener("change", async () => {
    if (!useDashboardApi) {
      updateLearning();
      return;
    }
    const completed = checkbox.checked;
    setLearningBusy(true);
    try {
      const saved = await requestDashboard("/api/learning/" + (index + 1), {
        method: "PATCH",
        body: new URLSearchParams({ completed }),
      });
      checkbox.checked = saved.completed;
      learningSaveStatus.textContent = "Progress saved.";
    } catch {
      checkbox.checked = !completed;
      learningSaveStatus.textContent = "Progress could not be saved. Try again.";
    } finally {
      updateLearning();
      setLearningBusy(false);
    }
  });
});

async function loadLearning() {
  setLearningBusy(true);
  try {
    const { completed } = await requestDashboard("/api/learning");
    milestoneCheckboxes.forEach((checkbox, index) => {
      checkbox.checked = completed.includes(index + 1);
    });
    updateLearning();
  } catch {
    learningSaveStatus.textContent = "Saved progress could not load. Reload to try again.";
  } finally {
    setLearningBusy(false);
  }
}

updateLearning();
if (useDashboardApi) loadLearning();
