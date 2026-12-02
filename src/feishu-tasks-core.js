/* Pure logic core for Feishu Task v2 normalization, quick focus, dual kanban, and agenda views. */
function createFeishuTasksCore() {
  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function toLocalDayStr(dateOrMs) {
    const dt = dateOrMs instanceof Date ? dateOrMs : new Date(Number(dateOrMs));
    if (!Number.isFinite(dt.getTime())) return '';
    return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`;
  }

  function addDaysLocal(baseDate, days) {
    const dt = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate() + days, 12, 0, 0, 0);
    return toLocalDayStr(dt);
  }

  function normalizeTask(raw = {}) {
    const dueRaw = raw.due && typeof raw.due === 'object' ? raw.due : null;
    const dueMsNum = dueRaw?.timestamp ? Number(dueRaw.timestamp) : NaN;
    const dueMs = Number.isFinite(dueMsNum) && dueMsNum > 0 ? dueMsNum : null;
    const isAllDay = Boolean(dueRaw?.is_all_day);
    const dueDay = dueMs ? toLocalDayStr(dueMs) : '';

    const completedAtNum = raw.completed_at ? Number(raw.completed_at) : 0;
    const done = Number.isFinite(completedAtNum) && completedAtNum > 0;

    const tasklistGuids = [];
    const sectionByTasklist = {};
    for (const item of Array.isArray(raw.tasklists) ? raw.tasklists : []) {
      const tlGuid = item?.tasklist_guid;
      if (!tlGuid) continue;
      if (!tasklistGuids.includes(tlGuid)) tasklistGuids.push(tlGuid);
      if (item.section_guid) sectionByTasklist[tlGuid] = item.section_guid;
    }

    return {
      guid: String(raw.guid || ''),
      summary: String(raw.summary || '').trim() || '（无标题任务）',
      done,
      completedAtMs: done ? completedAtNum : 0,
      dueMs,
      dueDay,
      isAllDay,
      members: Array.isArray(raw.members) ? raw.members : [],
      tasklistGuids,
      sectionByTasklist,
      url: String(raw.url || '')
    };
  }

  function isOverdue(task, now = new Date()) {
    if (!task || task.done || !task.dueMs || !task.dueDay) return false;
    const nowDate = now instanceof Date ? now : new Date(now);
    const todayDay = toLocalDayStr(nowDate);
    if (task.isAllDay) {
      return task.dueDay < todayDay;
    }
    return task.dueMs < nowDate.getTime();
  }

  function classifyTask(task, now = new Date()) {
    if (task.done) return 'done';
    if (!task.dueDay) return 'unplanned';
    const nowDate = now instanceof Date ? now : new Date(now);
    const todayDay = toLocalDayStr(nowDate);
    if (isOverdue(task, nowDate)) return 'overdue';
    if (task.dueDay === todayDay) return 'today';
    const sevenDaysLater = addDaysLocal(nowDate, 7);
    if (task.dueDay <= sevenDaysLater) return 'upcoming';
    return 'later';
  }

  function filterTasks(tasks, { focus = 'all', query = '', tasklistGuid = '' } = {}, now = new Date()) {
    const nowDate = now instanceof Date ? now : new Date(now);
    const todayDay = toLocalDayStr(nowDate);
    const needle = String(query || '').trim().toLowerCase();

    return (Array.isArray(tasks) ? tasks : []).filter((task) => {
      if (tasklistGuid && !task.tasklistGuids.includes(tasklistGuid)) return false;
      if (needle && !task.summary.toLowerCase().includes(needle)) return false;
      switch (focus) {
        case 'pending':
          return !task.done;
        case 'today':
          return !task.done && task.dueDay === todayDay;
        case 'overdue':
          return isOverdue(task, nowDate);
        case 'unscheduled':
          return !task.done && !task.dueDay;
        case 'all':
        default:
          return true;
      }
    });
  }

  function compareTasks(a, b) {
    const aDue = a.dueMs || Number.MAX_SAFE_INTEGER;
    const bDue = b.dueMs || Number.MAX_SAFE_INTEGER;
    if (aDue !== bDue) return aDue - bDue;
    return a.summary.localeCompare(b.summary, 'zh-CN');
  }

  function compareDoneTasks(a, b) {
    const aDone = a.completedAtMs || 0;
    const bDone = b.completedAtMs || 0;
    if (aDone !== bDone) return bDone - aDone;
    return a.summary.localeCompare(b.summary, 'zh-CN');
  }

  function finalizeDoneBucket(bucket, completedLimit = 5) {
    bucket.items.sort(compareDoneTasks);
    bucket.totalCount = bucket.items.length;
    const cap = Number(completedLimit);
    if (Number.isFinite(cap) && cap > 0 && bucket.items.length > cap) {
      bucket.items = bucket.items.slice(0, cap);
    }
  }

  function formatShortDue(dueDay, now = new Date()) {
    if (!dueDay) return '设日期';
    const nowDate = now instanceof Date ? now : new Date(now);
    const todayDay = toLocalDayStr(nowDate);
    if (dueDay === todayDay) return '今天';
    if (dueDay === addDaysLocal(nowDate, 1)) return '明天';
    if (dueDay === addDaysLocal(nowDate, -1)) return '昨天';
    const curYear = String(nowDate.getFullYear());
    if (dueDay.startsWith(curYear + '-')) return dueDay.slice(5);
    return dueDay.slice(2);
  }

  function groupByKanbanUrgency(tasks, now = new Date(), { completedLimit = 5 } = {}) {
    const columns = [
      { id: 'overdue', title: '已逾期', items: [] },
      { id: 'today', title: '今天', items: [] },
      { id: 'upcoming', title: '未来 7 天', items: [] },
      { id: 'later', title: '更晚 / 无日期', items: [] },
      { id: 'done', title: '已完成', items: [] }
    ];
    const map = Object.fromEntries(columns.map(c => [c.id, c]));
    for (const task of Array.isArray(tasks) ? tasks : []) {
      const bucket = classifyTask(task, now);
      if (bucket === 'unplanned') map.later.items.push(task);
      else map[bucket].items.push(task);
    }
    for (const col of columns) {
      if (col.id === 'done') finalizeDoneBucket(col, completedLimit);
      else {
        col.items.sort(compareTasks);
        col.totalCount = col.items.length;
      }
    }
    return columns;
  }

  function groupByTasklistSections(tasks, tasklistGuid, sections = [], { completedLimit = 5 } = {}) {
    const columns = [];
    const byId = new Map();
    for (const sec of Array.isArray(sections) ? sections : []) {
      if (!sec?.guid) continue;
      const col = { id: sec.guid, title: sec.name || '未命名分组', items: [] };
      columns.push(col);
      byId.set(sec.guid, col);
    }
    const unsectioned = { id: '__no_section__', title: '未分组', items: [] };
    const doneCol = { id: 'done', title: '已完成', items: [] };
    columns.push(unsectioned, doneCol);

    for (const task of Array.isArray(tasks) ? tasks : []) {
      if (task.done) {
        doneCol.items.push(task);
        continue;
      }
      const secGuid = task.sectionByTasklist?.[tasklistGuid];
      if (secGuid && byId.has(secGuid)) {
        byId.get(secGuid).items.push(task);
      } else {
        unsectioned.items.push(task);
      }
    }
    for (const col of columns) {
      if (col.id === 'done') finalizeDoneBucket(col, completedLimit);
      else {
        col.items.sort(compareTasks);
        col.totalCount = col.items.length;
      }
    }
    return columns;
  }

  function groupByAgenda(tasks, now = new Date(), { completedLimit = 5 } = {}) {
    const groups = [
      { id: 'overdue', title: '已逾期', items: [] },
      { id: 'today', title: '今天', items: [] },
      { id: 'upcoming', title: '未来 7 天', items: [] },
      { id: 'later', title: '以后', items: [] },
      { id: 'unplanned', title: '无日期', items: [] },
      { id: 'done', title: '已完成', items: [] }
    ];
    const map = Object.fromEntries(groups.map(g => [g.id, g]));
    for (const task of Array.isArray(tasks) ? tasks : []) {
      const bucket = classifyTask(task, now);
      map[bucket].items.push(task);
    }
    for (const g of groups) {
      if (g.id === 'done') finalizeDoneBucket(g, completedLimit);
      else {
        g.items.sort(compareTasks);
        g.totalCount = g.items.length;
      }
    }
    return groups;
  }

  function formatDuePayload(dateStrOrNull, isAllDay = true) {
    if (!dateStrOrNull) return null;
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStrOrNull).trim());
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const dt = new Date(year, month - 1, day, 23, 59, 59, 0);
    if (!Number.isFinite(dt.getTime())) return null;
    return {
      timestamp: String(dt.getTime()),
      is_all_day: Boolean(isAllDay)
    };
  }

  return {
    toLocalDayStr,
    addDaysLocal,
    normalizeTask,
    isOverdue,
    classifyTask,
    filterTasks,
    groupByKanbanUrgency,
    groupByTasklistSections,
    groupByAgenda,
    formatShortDue,
    formatDuePayload
  };
}

if (typeof module !== 'undefined' && module.exports && typeof bs === 'undefined') {
  module.exports = { createFeishuTasksCore };
}
