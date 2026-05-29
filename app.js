const DB_NAME = "reminder-flow-db";
const DB_VERSION = 1;
const STORE_NAME = "tasks";

const state = {
  db: null,
  tasks: [],
  activeMonth: new Date().getMonth(),
  activeYear: new Date().getFullYear(),
  intervalId: null,
};

const els = {
  taskForm: document.getElementById("taskForm"),
  taskName: document.getElementById("taskName"),
  taskTime: document.getElementById("taskTime"),
  taskDate: document.getElementById("taskDate"),
  taskList: document.getElementById("taskList"),
  toast: document.getElementById("toast"),
  enableNotificationsBtn: document.getElementById("enableNotificationsBtn"),
  permissionStatus: document.getElementById("permissionStatus"),
  monthSelect: document.getElementById("monthSelect"),
  streakNumber: document.getElementById("streakNumber"),
  calendarTitle: document.getElementById("calendarTitle"),
  calendarGrid: document.getElementById("calendarGrid"),
  todayLabel: document.getElementById("todayLabel"),
  prevMonthBtn: document.getElementById("prevMonthBtn"),
  nextMonthBtn: document.getElementById("nextMonthBtn"),
};

function pad(n) {
  return String(n).padStart(2, "0");
}

function toDateKey(dateObj) {
  return `${dateObj.getFullYear()}-${pad(dateObj.getMonth() + 1)}-${pad(dateObj.getDate())}`;
}

function formatDate(dateString) {
  const [y, m, d] = dateString.split("-").map(Number);
  return `${d}/${m}/${y}`;
}

function parseTaskDateTime(task) {
  return new Date(`${task.date}T${task.time}:00`);
}

function showToast(message) {
  els.toast.textContent = message;
  els.toast.classList.remove("hidden");
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => els.toast.classList.add("hidden"), 2600);
}

function openDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: "id", autoIncrement: true });
        store.createIndex("byDate", "date", { unique: false });
        store.createIndex("byAlertSent", "alertSent", { unique: false });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function dbTx(mode = "readonly") {
  return state.db.transaction(STORE_NAME, mode).objectStore(STORE_NAME);
}

function getAllTasks() {
  return new Promise((resolve, reject) => {
    const req = dbTx("readonly").getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

function addTask(task) {
  return new Promise((resolve, reject) => {
    const req = dbTx("readwrite").add(task);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function updateTask(task) {
  return new Promise((resolve, reject) => {
    const req = dbTx("readwrite").put(task);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

function deleteTask(id) {
  return new Promise((resolve, reject) => {
    const req = dbTx("readwrite").delete(id);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

function getTaskById(id) {
  return new Promise((resolve, reject) => {
    const req = dbTx("readonly").get(id);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function buildMonthSelect() {
  const months = [
    "January","February","March","April","May","June",
    "July","August","September","October","November","December"
  ];
  els.monthSelect.innerHTML = months.map((m, i) =>
    `<option value="${i}">${m}</option>`
  ).join("");
  els.monthSelect.value = String(state.activeMonth);
}

function updateTopLabels() {
  const today = new Date();
  els.todayLabel.textContent = today.toLocaleDateString(undefined, {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

function updatePermissionLabel() {
  if (!("Notification" in window)) {
    els.permissionStatus.textContent = "Notifications: not supported";
    return;
  }
  els.permissionStatus.textContent = `Notifications: ${Notification.permission}`;
}

async function requestNotificationPermission() {
  if (!("Notification" in window)) {
    showToast("Notifications are not supported in this browser.");
    return;
  }
  const permission = await Notification.requestPermission();
  updatePermissionLabel();
  showToast(`Notification permission: ${permission}`);
}

async function registerSW() {
  if (!("serviceWorker" in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.register("./sw.js");
    window.swRegistration = reg;
  } catch (err) {
    console.error("SW registration failed:", err);
  }
}

function renderTaskList() {
  const sorted = [...state.tasks].sort((a, b) => {
    const ad = parseTaskDateTime(a).getTime();
    const bd = parseTaskDateTime(b).getTime();
    return ad - bd;
  });

  if (!sorted.length) {
    els.taskList.innerHTML = `<li class="task-item">No tasks yet.</li>`;
    return;
  }

  els.taskList.innerHTML = sorted.map(task => {
    const statusClass = task.executed ? "done" : "pending";
    const statusText = task.executed ? `Executed${task.executedAt ? " • " + new Date(task.executedAt).toLocaleString() : ""}` : "Pending reminder";
    return `
      <li class="task-item">
        <div class="task-main">
          <div>
            <div class="task-title">${task.name}</div>
            <div class="task-meta">${task.time} • ${formatDate(task.date)}</div>
            <div class="task-status ${statusClass}">${statusText}</div>
          </div>
          <button class="delete-btn" data-delete="${task.id}" aria-label="Delete task">✕</button>
        </div>
      </li>
    `;
  }).join("");

  document.querySelectorAll("[data-delete]").forEach(btn => {
    btn.addEventListener("click", async () => {
      const id = Number(btn.dataset.delete);
      await deleteTask(id);
      state.tasks = state.tasks.filter(t => t.id !== id);
      renderAll();
      showToast("Task deleted");
    });
  });
}

function getReminderDatesForMonth(month, year) {
  const set = new Set();
  for (const task of state.tasks) {
    if (!task.alertSent || !task.executedAt) continue;
    const d = new Date(task.executedAt);
    if (d.getMonth() === month && d.getFullYear() === year) {
      set.add(d.getDate());
    }
  }
  return set;
}

function calcStreak(month, year) {
  const days = getReminderDatesForMonth(month, year);
  if (!days.size) return 0;

  const today = new Date();
  const lastDay =
    today.getMonth() === month && today.getFullYear() === year
      ? today.getDate()
      : Math.max(...days);

  let streak = 0;
  for (let d = lastDay; d >= 1; d--) {
    if (days.has(d)) streak++;
    else if (streak > 0) break;
  }
  return streak;
}

function renderCalendar() {
  const month = state.activeMonth;
  const year = state.activeYear;
  const monthName = new Date(year, month, 1).toLocaleDateString(undefined, {
    month: "long",
    year: "numeric",
  });
  els.calendarTitle.textContent = monthName;
  els.monthSelect.value = String(month);

  const start = new Date(year, month, 1);
  const end = new Date(year, month + 1, 0);
  const startWeekday = start.getDay();
  const totalDays = end.getDate();
  const reminderDays = getReminderDatesForMonth(month, year);
  const todayKey = toDateKey(new Date());

  const cells = [];
  for (let i = 0; i < startWeekday; i++) {
    cells.push(`<div class="day empty"></div>`);
  }

  for (let day = 1; day <= totalDays; day++) {
    const dateKey = `${year}-${pad(month + 1)}-${pad(day)}`;
    const classes = ["day"];
    if (reminderDays.has(day)) classes.push("has-reminder");
    if (dateKey === todayKey) classes.push("today");

    cells.push(`
      <div class="${classes.join(" ")}" data-date="${dateKey}">
        <div class="day-number">${day}</div>
        ${reminderDays.has(day) ? '<div class="day-dot"></div>' : ""}
      </div>
    `);
  }

  els.calendarGrid.innerHTML = cells.join("");
  els.streakNumber.textContent = calcStreak(month, year);
}

function renderAll() {
  renderTaskList();
  renderCalendar();
}

async function loadTasks() {
  state.tasks = await getAllTasks();
  renderAll();
}

async function fireReminder(task) {
  const title = "Task Reminder";
  const body = `${task.name} is due at ${task.time} on ${formatDate(task.date)}`;

  if ("serviceWorker" in navigator && window.swRegistration) {
    try {
      await window.swRegistration.showNotification(title, {
        body,
        icon: "./icon-192.png",
        badge: "./icon-192.png",
        tag: `task-${task.id}`,
        data: { taskId: task.id },
      });
    } catch (err) {
      console.warn("showNotification failed", err);
      showToast(body);
    }
  } else {
    showToast(body);
  }

  task.alertSent = true;
  task.executed = true;
  task.executedAt = new Date().toISOString();
  await updateTask(task);
}

async function checkDueTasks() {
  const now = new Date();

  for (const task of state.tasks) {
    if (task.executed) continue;
    const due = parseTaskDateTime(task);
    if (due <= now) {
      await fireReminder(task);
    }
  }

  state.tasks = await getAllTasks();
  renderAll();
}

function setupReminderLoop() {
  clearInterval(state.intervalId);
  checkDueTasks();
  state.intervalId = setInterval(checkDueTasks, 30 * 1000);
}

els.taskForm.addEventListener("submit", async (e) => {
  e.preventDefault();

  const name = els.taskName.value.trim();
  const time = els.taskTime.value;
  const date = els.taskDate.value;

  if (!name || !time || !date) return;

  const task = {
    name,
    time,
    date,
    alertSent: false,     // property required by your task
    executed: false,      // becomes true after reminder is fired
    createdAt: new Date().toISOString(),
    executedAt: null,
  };

  await addTask(task);
  els.taskForm.reset();
  els.taskDate.valueAsDate = new Date();
  state.tasks = await getAllTasks();
  renderAll();
  showToast("Task added");
});

els.enableNotificationsBtn.addEventListener("click", requestNotificationPermission);
els.monthSelect.addEventListener("change", () => {
  state.activeMonth = Number(els.monthSelect.value);
  state.activeYear = new Date().getFullYear();
  renderCalendar();
});
els.prevMonthBtn.addEventListener("click", () => {
  state.activeMonth--;
  if (state.activeMonth < 0) {
    state.activeMonth = 11;
    state.activeYear--;
  }
  renderCalendar();
});
els.nextMonthBtn.addEventListener("click", () => {
  state.activeMonth++;
  if (state.activeMonth > 11) {
    state.activeMonth = 0;
    state.activeYear++;
  }
  renderCalendar();
});

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) checkDueTasks();
});

(async function init() {
  updateTopLabels();
  updatePermissionLabel();
  buildMonthSelect();
  els.taskDate.value = toDateKey(new Date());
  state.db = await openDB();
  await registerSW();
  await loadTasks();
  setupReminderLoop();
})();
