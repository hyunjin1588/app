const STORAGE_KEY = 'todo-app:v1';
const STORAGE_VERSION = 1;

const CATEGORIES = {
  work: '업무',
  personal: '개인',
  study: '공부',
};
const DEFAULT_CATEGORY = 'work';
const FILTERS = ['all', ...Object.keys(CATEGORIES)];
const THEMES = ['light', 'dark']; // 저장값이 없으면(null) 시스템 설정을 따른다

const MAX_TEXT_LENGTH = 100;
const UNDO_DURATION_MS = 5000;
const MAX_IMPORT_BYTES = 5 * 1024 * 1024;

const EMPTY_MESSAGES = {
  noTodos: '할 일이 없어요. 위에서 추가해 보세요.',
  noFilterResult: '이 카테고리에는 할 일이 없어요',
};

// 앱 상태 (단일 진실 공급원)
// editingId는 화면 상태라서 localStorage에 저장하지 않는다.
const state = {
  todos: [],
  filter: 'all',
  lastCategory: DEFAULT_CATEGORY,
  theme: null,
  editingId: null,
};

// render() 후 포커스를 옮길 대상 { id, role }
let pendingFocus = null;

// 삭제 실행 취소 정보 { todo, index, timerId } (저장하지 않음)
let undoEntry = null;

// DOM 참조
const todayEl = document.getElementById('today');
const formEl = document.getElementById('todo-form');
const inputEl = document.getElementById('todo-input');
const categoryEl = document.getElementById('todo-category');
const filtersEl = document.getElementById('filters');
const listEl = document.getElementById('todo-list');
const emptyEl = document.getElementById('empty-message');
const progressTextEl = document.getElementById('progress-text');
const progressBarEl = document.getElementById('progress-bar');
const progressFillEl = document.getElementById('progress-fill');
const categoryProgressEl = document.getElementById('category-progress');
const progressCompleteEl = document.getElementById('progress-complete');
const storageBannerEl = document.getElementById('storage-banner');
const clearCompletedBtn = document.getElementById('clear-completed');
const exportBtn = document.getElementById('export-btn');
const importBtn = document.getElementById('import-btn');
const importFileEl = document.getElementById('import-file');
const footerMessageEl = document.getElementById('footer-message');
const toastEl = document.getElementById('toast');
const toastUndoBtn = document.getElementById('toast-undo');
const themeToggleBtn = document.getElementById('theme-toggle');
const systemDarkQuery = window.matchMedia('(prefers-color-scheme: dark)');

/* ---------- 저장 / 불러오기 ---------- */

function isValidTodo(todo) {
  return (
    todo !== null &&
    typeof todo === 'object' &&
    typeof todo.id === 'string' &&
    todo.id.length > 0 &&
    typeof todo.text === 'string' &&
    todo.text.trim().length > 0 &&
    todo.text.length <= MAX_TEXT_LENGTH &&
    Object.hasOwn(CATEGORIES, todo.category) &&
    typeof todo.done === 'boolean'
  );
}

function normalizeTodo(todo) {
  return {
    id: todo.id,
    text: todo.text,
    category: todo.category,
    done: todo.done,
    createdAt: typeof todo.createdAt === 'string' ? todo.createdAt : new Date().toISOString(),
    completedAt: todo.done && typeof todo.completedAt === 'string' ? todo.completedAt : null,
  };
}

// 저장 형식({ version, todos, ui })을 검증해 상태 값으로 바꾼다.
// strict: 잘못된 항목이 하나라도 있으면 실패(가져오기용). 아니면 잘못된 항목만 버린다(불러오기용).
function parseData(data, { strict = false } = {}) {
  if (
    !data ||
    typeof data !== 'object' ||
    data.version !== STORAGE_VERSION ||
    !Array.isArray(data.todos)
  ) {
    throw new Error('지원하지 않는 데이터 형식');
  }

  const ids = new Set();
  const todos = [];
  data.todos.forEach((todo) => {
    if (!isValidTodo(todo) || ids.has(todo.id)) {
      if (strict) throw new Error('잘못된 할 일 항목');
      return;
    }
    ids.add(todo.id);
    todos.push(normalizeTodo(todo));
  });

  const ui = data.ui && typeof data.ui === 'object' ? data.ui : {};
  return {
    todos,
    filter: FILTERS.includes(ui.filter) ? ui.filter : 'all',
    lastCategory: Object.hasOwn(CATEGORIES, ui.lastCategory) ? ui.lastCategory : DEFAULT_CATEGORY,
    theme: THEMES.includes(ui.theme) ? ui.theme : null,
  };
}

function applyData({ todos, filter, lastCategory, theme }) {
  state.theme = theme;
  state.todos = todos;
  state.filter = filter;
  state.lastCategory = lastCategory;
}

function serialize() {
  return {
    version: STORAGE_VERSION,
    todos: state.todos,
    ui: {
      filter: state.filter,
      lastCategory: state.lastCategory,
      theme: state.theme,
    },
  };
}

function load() {
  applyData({ todos: [], filter: 'all', lastCategory: DEFAULT_CATEGORY, theme: null });
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    applyData(parseData(JSON.parse(raw)));
  } catch (error) {
    // JSON 손상, 저장소 접근 불가 등 → 빈 목록으로 시작
    console.warn('저장된 데이터를 불러오지 못해 빈 목록으로 시작합니다.', error);
  }
}

function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(serialize()));
  } catch (error) {
    // 시크릿 모드, 저장 공간 초과 등 → 앱은 계속 동작하고 배너로 알린다.
    console.warn('데이터를 저장하지 못했습니다.', error);
    showStorageBanner();
  }
}

function isStorageAvailable() {
  try {
    const testKey = `${STORAGE_KEY}:test`;
    localStorage.setItem(testKey, '1');
    localStorage.removeItem(testKey);
    return true;
  } catch {
    return false;
  }
}

function showStorageBanner() {
  storageBannerEl.hidden = false;
}

// 상태 변경 → save() → render() 단방향 흐름
function commit() {
  save();
  render();
}

/* ---------- 상태 변경 ---------- */

function addTodo(text, category) {
  state.todos.push({
    id: crypto.randomUUID(),
    text,
    category,
    done: false,
    createdAt: new Date().toISOString(),
    completedAt: null,
  });
  state.lastCategory = category;
  commit();
}

function toggleTodo(id, done) {
  const todo = state.todos.find((t) => t.id === id);
  if (!todo) return;
  todo.done = done;
  todo.completedAt = done ? new Date().toISOString() : null;
  commit();
}

function deleteTodo(id) {
  const index = state.todos.findIndex((t) => t.id === id);
  if (index === -1) return;
  const [removed] = state.todos.splice(index, 1);
  showUndoToast(removed, index);
  commit();
}

// 실행 취소: 삭제했던 원래 위치로 복구
function undoDelete() {
  if (!undoEntry) return;
  const { todo, index } = undoEntry;
  hideUndoToast();
  if (state.todos.some((t) => t.id === todo.id)) return;

  state.todos.splice(Math.min(index, state.todos.length), 0, todo);
  pendingFocus = { id: todo.id, role: 'delete' };
  commit();
}

function clearCompleted() {
  const count = state.todos.filter((t) => t.done).length;
  if (count === 0) return;
  if (!window.confirm(`완료된 항목 ${count}개를 삭제할까요?`)) return;

  state.todos = state.todos.filter((t) => !t.done);
  commit();
}

function setLastCategory(category) {
  if (!Object.hasOwn(CATEGORIES, category)) return;
  state.lastCategory = category;
  commit();
}

function setFilter(filter) {
  if (!FILTERS.includes(filter) || filter === state.filter) return;
  state.filter = filter;
  commit();
}

/* ---------- 수정 (인라인 편집) ---------- */

function getEditingItem() {
  if (!state.editingId) return null;
  return listEl.querySelector(`.todo-item.is-editing[data-id="${CSS.escape(state.editingId)}"]`);
}

function startEdit(id) {
  if (state.editingId === id) return;
  if (state.editingId) saveEdit({ focusAfter: false }); // 기존 편집은 저장 후 전환
  if (!state.todos.some((t) => t.id === id)) return;

  state.editingId = id;
  pendingFocus = { id, role: 'edit-input', selectText: true };
  render();
}

// 편집 중인 입력값을 반영하고 편집 모드를 끝낸다.
function saveEdit({ focusAfter = true } = {}) {
  const id = state.editingId;
  const itemEl = getEditingItem();
  const todo = state.todos.find((t) => t.id === id);

  state.editingId = null;
  if (focusAfter) pendingFocus = { id, role: 'edit' };

  if (todo && itemEl) {
    const text = itemEl.querySelector('.todo-edit-input').value.trim();
    const category = itemEl.querySelector('.todo-edit-category').value;
    if (text) todo.text = text; // 빈 값이면 기존 제목 유지
    if (Object.hasOwn(CATEGORIES, category)) todo.category = category;
  }
  commit();
}

function cancelEdit() {
  const id = state.editingId;
  state.editingId = null;
  pendingFocus = { id, role: 'edit' };
  render();
}

/* ---------- 토스트 / 안내 메시지 ---------- */

function showUndoToast(todo, index) {
  if (undoEntry) clearTimeout(undoEntry.timerId); // 이전 삭제는 확정
  undoEntry = {
    todo,
    index,
    timerId: setTimeout(hideUndoToast, UNDO_DURATION_MS),
  };
  toastEl.hidden = false;
}

function hideUndoToast() {
  if (undoEntry) clearTimeout(undoEntry.timerId);
  undoEntry = null;
  toastEl.hidden = true;
}

function showFooterMessage(message, type) {
  footerMessageEl.textContent = message;
  footerMessageEl.className = `footer-message is-${type}`;
  footerMessageEl.hidden = false;
}

function hideFooterMessage() {
  footerMessageEl.hidden = true;
  footerMessageEl.textContent = '';
}

// 빈 입력 피드백: 테두리 강조 + 흔들림 (animationend에서 해제)
function flashInvalid(el) {
  el.classList.remove('is-invalid');
  void el.offsetWidth; // 연속으로 눌러도 애니메이션이 다시 시작되도록
  el.classList.add('is-invalid');
  el.setAttribute('aria-invalid', 'true');
}

/* ---------- 내보내기 / 가져오기 ---------- */

function formatDateForFile(date) {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function exportData() {
  const json = JSON.stringify(serialize(), null, 2);
  const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `todo-backup-${formatDateForFile(new Date())}.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function importData(file) {
  hideFooterMessage();

  let parsed;
  try {
    if (file.size > MAX_IMPORT_BYTES) throw new Error('파일이 너무 큼');
    parsed = parseData(JSON.parse(await file.text()), { strict: true });
  } catch (error) {
    console.warn('가져오기 실패', error);
    showFooterMessage('가져오기 실패: 올바른 할 일 백업 파일이 아니에요. 기존 데이터는 그대로예요.', 'error');
    return;
  }

  const ok = window.confirm(
    `가져온 할 일 ${parsed.todos.length}개로 현재 할 일 ${state.todos.length}개를 대체할까요?`,
  );
  if (!ok) return;

  state.editingId = null;
  hideUndoToast();
  applyData({ ...parsed, theme: state.theme }); // 테마는 기기 설정이라 가져오기로 바꾸지 않음
  commit();
  showFooterMessage(`할 일 ${parsed.todos.length}개를 가져왔어요.`, 'success');
}

/* ---------- 계산 ---------- */

// 진행률은 필터와 상관없이 항상 전체 목록 기준
function calcProgress() {
  const byCategory = {};
  Object.keys(CATEGORIES).forEach((key) => {
    byCategory[key] = { done: 0, total: 0 };
  });

  let done = 0;
  state.todos.forEach((todo) => {
    byCategory[todo.category].total += 1;
    if (todo.done) {
      byCategory[todo.category].done += 1;
      done += 1;
    }
  });

  const total = state.todos.length;
  const percent = total === 0 ? 0 : Math.round((done / total) * 100);

  return { done, total, percent, byCategory };
}

/* ---------- 렌더링 ---------- */

function renderProgress() {
  const { done, total, percent, byCategory } = calcProgress();
  const isComplete = total > 0 && done === total;

  progressTextEl.textContent = `${done} / ${total} (${percent}%)`;

  progressFillEl.style.width = `${percent}%`;
  progressFillEl.classList.toggle('is-complete', isComplete);
  progressBarEl.setAttribute('aria-valuenow', String(percent));
  progressBarEl.setAttribute('aria-valuetext', `${total}개 중 ${done}개 완료, ${percent}%`);

  categoryProgressEl.textContent = Object.entries(CATEGORIES)
    .map(([key, label]) => `${label} ${byCategory[key].done}/${byCategory[key].total}`)
    .join(' · ');

  progressCompleteEl.hidden = !isComplete;
}

function getVisibleTodos() {
  if (state.filter === 'all') return state.todos;
  return state.todos.filter((todo) => todo.category === state.filter);
}

function createCategoryOptions(selected) {
  return Object.entries(CATEGORIES).map(([value, label]) => {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    option.selected = value === selected;
    return option;
  });
}

function createTodoItem(todo) {
  const li = document.createElement('li');
  li.className = 'todo-item';
  li.dataset.id = todo.id;
  if (todo.done) li.classList.add('is-completed');

  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.className = 'todo-check';
  checkbox.dataset.role = 'check';
  checkbox.checked = todo.done;
  checkbox.setAttribute('aria-label', `완료 표시: ${todo.text}`);

  const badge = document.createElement('span');
  badge.className = `badge badge-${todo.category}`;
  badge.textContent = CATEGORIES[todo.category];

  const text = document.createElement('span');
  text.className = 'todo-text';
  text.textContent = todo.text; // 사용자 입력은 항상 textContent로 출력
  text.title = '더블클릭하여 수정';

  const editBtn = document.createElement('button');
  editBtn.type = 'button';
  editBtn.className = 'todo-edit';
  editBtn.dataset.role = 'edit';
  editBtn.textContent = '✎';
  editBtn.setAttribute('aria-label', `수정: ${todo.text}`);

  const deleteBtn = document.createElement('button');
  deleteBtn.type = 'button';
  deleteBtn.className = 'todo-delete';
  deleteBtn.dataset.role = 'delete';
  deleteBtn.textContent = '삭제';
  deleteBtn.setAttribute('aria-label', `삭제: ${todo.text}`);

  li.append(checkbox, badge, text, editBtn, deleteBtn);
  return li;
}

function createEditingItem(todo) {
  const li = document.createElement('li');
  li.className = 'todo-item is-editing';
  li.dataset.id = todo.id;

  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'todo-edit-input';
  input.dataset.role = 'edit-input';
  input.maxLength = 100;
  input.value = todo.text;
  input.setAttribute('aria-label', '할 일 제목 수정 (Enter 저장, Esc 취소)');

  const select = document.createElement('select');
  select.className = 'todo-edit-category';
  select.dataset.role = 'edit-category';
  select.setAttribute('aria-label', '카테고리 수정');
  select.append(...createCategoryOptions(todo.category));

  li.append(input, select);
  return li;
}

// 다시 그린 뒤 같은 항목의 같은 컨트롤로 포커스를 돌려준다.
function getFocusedListControl() {
  const active = document.activeElement;
  if (!active || !listEl.contains(active) || !active.dataset.role) return null;
  return { id: active.closest('.todo-item').dataset.id, role: active.dataset.role };
}

function restoreFocus(target) {
  if (!target || !target.id) return;
  const itemEl = listEl.querySelector(`.todo-item[data-id="${CSS.escape(target.id)}"]`);
  const control = itemEl?.querySelector(`[data-role="${target.role}"]`);
  if (!control) return;
  control.focus();
  if (target.selectText) control.select();
}

function renderFilters() {
  filtersEl.querySelectorAll('.filter-tab').forEach((tab) => {
    const isActive = tab.dataset.filter === state.filter;
    tab.classList.toggle('is-active', isActive);
    tab.setAttribute('aria-pressed', String(isActive));
  });
}

function renderList() {
  const focusTarget = pendingFocus ?? getFocusedListControl();
  pendingFocus = null;

  const visibleTodos = getVisibleTodos();
  const fragment = document.createDocumentFragment();
  visibleTodos.forEach((todo) => {
    const item = todo.id === state.editingId ? createEditingItem(todo) : createTodoItem(todo);
    fragment.appendChild(item);
  });
  listEl.replaceChildren(fragment);

  if (state.todos.length === 0) {
    emptyEl.textContent = EMPTY_MESSAGES.noTodos;
    emptyEl.hidden = false;
  } else if (visibleTodos.length === 0) {
    emptyEl.textContent = EMPTY_MESSAGES.noFilterResult;
    emptyEl.hidden = false;
  } else {
    emptyEl.hidden = true;
  }

  restoreFocus(focusTarget);
}

function isDarkTheme() {
  return state.theme ? state.theme === 'dark' : systemDarkQuery.matches;
}

function setTheme(theme) {
  if (!THEMES.includes(theme)) return;
  state.theme = theme;
  commit();
}

function renderTheme() {
  if (state.theme) {
    document.documentElement.dataset.theme = state.theme;
  } else {
    delete document.documentElement.dataset.theme;
  }
  const dark = isDarkTheme();
  themeToggleBtn.setAttribute('aria-pressed', String(dark));
  themeToggleBtn.textContent = dark ? '☀️' : '🌙';
  themeToggleBtn.title = dark ? '라이트 모드로 전환' : '다크 모드로 전환';
}

function render() {
  // 편집 중인 항목이 사라졌으면(삭제 등) 편집 상태도 해제
  if (state.editingId && !state.todos.some((t) => t.id === state.editingId)) {
    state.editingId = null;
  }
  renderProgress();
  renderFilters();
  renderList();
  categoryEl.value = state.lastCategory;
  clearCompletedBtn.disabled = !state.todos.some((t) => t.done);
  renderTheme();
}

function renderToday() {
  const formatter = new Intl.DateTimeFormat('ko-KR', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    weekday: 'long',
  });
  todayEl.textContent = formatter.format(new Date());
}

/* ---------- 이벤트 ---------- */

// 추가 버튼 클릭과 Enter 모두 submit으로 처리
formEl.addEventListener('submit', (event) => {
  event.preventDefault();
  const text = inputEl.value.trim();
  if (!text) {
    inputEl.value = '';
    flashInvalid(inputEl);
    inputEl.focus();
    return;
  }
  addTodo(text, categoryEl.value);
  inputEl.value = '';
  inputEl.focus();
});

inputEl.addEventListener('animationend', () => {
  inputEl.classList.remove('is-invalid');
});

inputEl.addEventListener('input', () => {
  inputEl.removeAttribute('aria-invalid');
});

categoryEl.addEventListener('change', () => {
  setLastCategory(categoryEl.value);
});

filtersEl.addEventListener('click', (event) => {
  const tab = event.target.closest('.filter-tab');
  if (!tab) return;
  setFilter(tab.dataset.filter);
});

// 목록 안의 다른 항목을 누를 때 편집 입력창의 포커스를 유지한다.
// (포커스가 먼저 빠지면 다시 그려지면서 클릭한 버튼이 사라지기 때문)
// 저장은 아래 click/change/dblclick 처리에서 한다.
listEl.addEventListener('mousedown', (event) => {
  if (!state.editingId) return;
  if (event.target.closest('.todo-edit-input, .todo-edit-category')) return;
  event.preventDefault();
});

// 목록 이벤트 위임: 체크박스
listEl.addEventListener('change', (event) => {
  const checkbox = event.target.closest('.todo-check');
  if (!checkbox) return;
  const id = checkbox.closest('.todo-item').dataset.id;
  const done = checkbox.checked;
  if (state.editingId) saveEdit({ focusAfter: false });
  pendingFocus = { id, role: 'check' };
  toggleTodo(id, done);
});

// 목록 이벤트 위임: 수정 / 삭제 버튼
listEl.addEventListener('click', (event) => {
  const button = event.target.closest('.todo-edit, .todo-delete');
  if (!button) return;
  const id = button.closest('.todo-item').dataset.id;

  if (button.classList.contains('todo-edit')) {
    startEdit(id);
    return;
  }
  if (state.editingId) saveEdit({ focusAfter: false });
  deleteTodo(id);
});

// 목록 이벤트 위임: 제목 더블클릭으로 편집 시작
listEl.addEventListener('dblclick', (event) => {
  const text = event.target.closest('.todo-text');
  if (!text) return;
  startEdit(text.closest('.todo-item').dataset.id);
});

// 편집 모드 키보드: Enter 저장, Esc 취소
listEl.addEventListener('keydown', (event) => {
  if (!state.editingId || !event.target.closest('.is-editing')) return;
  if (event.isComposing || event.keyCode === 229) return; // 한글 조합 중 Enter 무시

  if (event.key === 'Enter') {
    event.preventDefault();
    saveEdit();
  } else if (event.key === 'Escape') {
    event.preventDefault();
    cancelEdit();
  }
});

// 편집 모드에서 포커스가 항목 밖으로 나가면 저장
listEl.addEventListener('focusout', (event) => {
  const itemEl = getEditingItem();
  if (!itemEl || !itemEl.contains(event.target)) return;
  if (itemEl.contains(event.relatedTarget)) return; // 제목 ↔ 카테고리 사이 이동

  // Tab으로 다른 항목의 컨트롤로 이동했다면 다시 그린 뒤 그곳으로 포커스
  const next = event.relatedTarget;
  const nextItem = next && listEl.contains(next) ? next.closest('.todo-item') : null;
  saveEdit({ focusAfter: false });
  if (nextItem && next.dataset.role) {
    restoreFocus({ id: nextItem.dataset.id, role: next.dataset.role });
  }
});

// 하단 버튼
clearCompletedBtn.addEventListener('click', clearCompleted);
exportBtn.addEventListener('click', exportData);
importBtn.addEventListener('click', () => importFileEl.click());

importFileEl.addEventListener('change', () => {
  const file = importFileEl.files[0];
  importFileEl.value = ''; // 같은 파일을 다시 골라도 change가 발생하도록
  if (file) importData(file);
});

toastUndoBtn.addEventListener('click', undoDelete);

themeToggleBtn.addEventListener('click', () => {
  setTheme(isDarkTheme() ? 'light' : 'dark');
});

// 시스템 설정을 따르는 중에 OS 테마가 바뀌면 버튼 상태 갱신
systemDarkQuery.addEventListener('change', renderTheme);

// 다른 탭에서 데이터가 바뀌면 다시 불러온다. (key가 null이면 저장소 전체 삭제)
window.addEventListener('storage', (event) => {
  if (event.key !== null && event.key !== STORAGE_KEY) return;
  state.editingId = null;
  hideUndoToast();
  load();
  render();
});

/* ---------- 시작 ---------- */

renderToday();
if (!isStorageAvailable()) showStorageBanner();
load();
render();
