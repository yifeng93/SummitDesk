const { test } = require('node:test');
const assert = require('node:assert/strict');

const { createFeishuTasksCore } = require('../src/feishu-tasks-core.js');

const core = createFeishuTasksCore();

function localTs(y, m, d, hh = 0, mm = 0, ss = 0, ms = 0) {
  return new Date(y, m - 1, d, hh, mm, ss, ms).getTime();
}

test('normalizeTask converts Task v2 millisecond string and respects local midnight boundary', () => {
  // Local 2026-12-02 00:05 and 23:55 must both normalize to local YYYY-MM-DD '2026-12-02' without UTC shift
  const early = core.normalizeTask({
    guid: 't-early',
    summary: '凌晨全天任务',
    due: { timestamp: String(localTs(2026, 12, 2, 0, 5, 0)), is_all_day: true },
    completed_at: '0',
    tasklists: [{ tasklist_guid: 'tl1', section_guid: 'sec1' }],
    url: 'https://feishu.cn/task/t-early'
  });
  assert.equal(early.dueDay, '2026-12-02');
  assert.equal(early.isAllDay, true);
  assert.equal(early.done, false);
  assert.deepEqual(early.tasklistGuids, ['tl1']);
  assert.equal(early.sectionByTasklist.tl1, 'sec1');

  const late = core.normalizeTask({
    guid: 't-late',
    summary: '深夜截止任务',
    due: { timestamp: String(localTs(2026, 12, 2, 23, 55, 0)), is_all_day: true },
    completed_at: String(localTs(2026, 12, 2, 10, 0, 0))
  });
  assert.equal(late.dueDay, '2026-12-02');
  assert.equal(late.done, true);
});

test('filterTasks handles quick focus, timed vs all-day overdue, query, and tasklistGuid', () => {
  const now = new Date(2026, 11, 2, 14, 0, 0); // 2026-12-02 14:00 local
  const tasks = [
    core.normalizeTask({
      guid: 'overdue-allday',
      summary: '昨天全天任务',
      due: { timestamp: String(localTs(2026, 12, 1, 23, 59, 59)), is_all_day: true },
      completed_at: '0',
      tasklists: [{ tasklist_guid: 'tl-a', section_guid: 's1' }]
    }),
    core.normalizeTask({
      guid: 'overdue-timed',
      summary: '今日上午会议纪要',
      due: { timestamp: String(localTs(2026, 12, 2, 10, 0, 0)), is_all_day: false },
      completed_at: '0',
      tasklists: [{ tasklist_guid: 'tl-a', section_guid: 's1' }]
    }),
    core.normalizeTask({
      guid: 'today-allday',
      summary: '今日全天汇报',
      due: { timestamp: String(localTs(2026, 12, 2, 0, 0, 0)), is_all_day: true },
      completed_at: '0',
      tasklists: [{ tasklist_guid: 'tl-b', section_guid: 's2' }]
    }),
    core.normalizeTask({
      guid: 'unplanned',
      summary: '无排期调研',
      completed_at: '0'
    }),
    core.normalizeTask({
      guid: 'done-one',
      summary: '已完成任务',
      due: { timestamp: String(localTs(2026, 12, 2, 9, 0, 0)), is_all_day: true },
      completed_at: String(localTs(2026, 12, 2, 11, 0, 0))
    })
  ];

  assert.equal(core.filterTasks(tasks, { focus: 'all' }, now).length, 5);
  assert.deepEqual(
    core.filterTasks(tasks, { focus: 'pending' }, now).map(t => t.guid),
    ['overdue-allday', 'overdue-timed', 'today-allday', 'unplanned']
  );
  assert.deepEqual(
    core.filterTasks(tasks, { focus: 'today' }, now).map(t => t.guid),
    ['overdue-timed', 'today-allday']
  );
  assert.deepEqual(
    core.filterTasks(tasks, { focus: 'overdue' }, now).map(t => t.guid),
    ['overdue-allday', 'overdue-timed']
  );
  assert.deepEqual(
    core.filterTasks(tasks, { focus: 'unscheduled' }, now).map(t => t.guid),
    ['unplanned']
  );
  assert.deepEqual(
    core.filterTasks(tasks, { focus: 'all', query: '汇报' }, now).map(t => t.guid),
    ['today-allday']
  );
  assert.deepEqual(
    core.filterTasks(tasks, { focus: 'all', tasklistGuid: 'tl-a' }, now).map(t => t.guid),
    ['overdue-allday', 'overdue-timed']
  );
});

test('groupByKanbanUrgency, groupByTasklistSections, and groupByAgenda partition correctly', () => {
  const now = new Date(2026, 11, 2, 12, 0, 0);
  const tasks = [
    core.normalizeTask({ guid: 't-over', summary: '逾期', due: { timestamp: String(localTs(2026, 12, 1, 12, 0)), is_all_day: true }, completed_at: '0', tasklists: [{ tasklist_guid: 'tl1', section_guid: 's1' }] }),
    core.normalizeTask({ guid: 't-today', summary: '今天', due: { timestamp: String(localTs(2026, 12, 2, 18, 0)), is_all_day: false }, completed_at: '0', tasklists: [{ tasklist_guid: 'tl1', section_guid: 's2' }] }),
    core.normalizeTask({ guid: 't-up', summary: '三天后', due: { timestamp: String(localTs(2026, 12, 5, 12, 0)), is_all_day: true }, completed_at: '0', tasklists: [{ tasklist_guid: 'tl1' }] }),
    core.normalizeTask({ guid: 't-later', summary: '下个月', due: { timestamp: String(localTs(2027, 1, 5, 12, 0)), is_all_day: true }, completed_at: '0' }),
    core.normalizeTask({ guid: 't-none', summary: '无日期', completed_at: '0' }),
    core.normalizeTask({ guid: 't-done', summary: '已完成', completed_at: String(localTs(2026, 12, 2, 9, 0)), tasklists: [{ tasklist_guid: 'tl1', section_guid: 's1' }] })
  ];

  const kanban = core.groupByKanbanUrgency(tasks, now);
  assert.deepEqual(kanban.map(c => c.id), ['overdue', 'today', 'upcoming', 'later', 'done']);
  assert.deepEqual(kanban.find(c => c.id === 'overdue').items.map(i => i.guid), ['t-over']);
  assert.deepEqual(kanban.find(c => c.id === 'today').items.map(i => i.guid), ['t-today']);
  assert.deepEqual(kanban.find(c => c.id === 'upcoming').items.map(i => i.guid), ['t-up']);
  assert.deepEqual(kanban.find(c => c.id === 'later').items.map(i => i.guid), ['t-later', 't-none']);
  assert.deepEqual(kanban.find(c => c.id === 'done').items.map(i => i.guid), ['t-done']);

  const sectionCols = core.groupByTasklistSections(
    tasks.filter(t => t.tasklistGuids.includes('tl1')),
    'tl1',
    [{ guid: 's1', name: '待开始' }, { guid: 's2', name: '进行中' }]
  );
  assert.deepEqual(sectionCols.map(c => c.id), ['s1', 's2', '__no_section__', 'done']);
  assert.deepEqual(sectionCols.find(c => c.id === 's1').items.map(i => i.guid), ['t-over']);
  assert.deepEqual(sectionCols.find(c => c.id === 's2').items.map(i => i.guid), ['t-today']);
  assert.deepEqual(sectionCols.find(c => c.id === '__no_section__').items.map(i => i.guid), ['t-up']);
  assert.deepEqual(sectionCols.find(c => c.id === 'done').items.map(i => i.guid), ['t-done']);

  const agenda = core.groupByAgenda(tasks, now);
  assert.deepEqual(agenda.map(g => g.id), ['overdue', 'today', 'upcoming', 'later', 'unplanned', 'done']);
  assert.deepEqual(agenda.find(g => g.id === 'later').items.map(i => i.guid), ['t-later']);
  assert.deepEqual(agenda.find(g => g.id === 'unplanned').items.map(i => i.guid), ['t-none']);
});

test('formatDuePayload returns local millisecond string or null', () => {
  const payload = core.formatDuePayload('2026-12-03', true);
  assert.equal(payload.is_all_day, true);
  assert.equal(typeof payload.timestamp, 'string');
  assert.match(payload.timestamp, /^\d{13}$/);
  const dt = new Date(Number(payload.timestamp));
  assert.equal(dt.getFullYear(), 2026);
  assert.equal(dt.getMonth(), 11);
  assert.equal(dt.getDate(), 3);
  assert.equal(core.formatDuePayload(null), null);
  assert.equal(core.formatDuePayload(''), null);
});

test('completedLimit caps done items to latest 5 sorted by completedAtMs desc and formatShortDue stays compact', () => {
  const now = new Date(2026, 11, 2, 12, 0, 0);
  const doneTasks = Array.from({ length: 8 }, (_, idx) => core.normalizeTask({
    guid: `d-${idx + 1}`,
    summary: `完成任务 ${idx + 1}`,
    completed_at: String(localTs(2026, 12, 2, 8, idx * 5, 0)),
    tasklists: [{ tasklist_guid: 'tl1', section_guid: 's1' }]
  }));

  const agenda = core.groupByAgenda(doneTasks, now, { completedLimit: 5 });
  const doneGroup = agenda.find(g => g.id === 'done');
  assert.equal(doneGroup.totalCount, 8);
  assert.deepEqual(doneGroup.items.map(i => i.guid), ['d-8', 'd-7', 'd-6', 'd-5', 'd-4']);

  const kanban = core.groupByKanbanUrgency(doneTasks, now, { completedLimit: 5 });
  const doneCol = kanban.find(c => c.id === 'done');
  assert.equal(doneCol.totalCount, 8);
  assert.equal(doneCol.items.length, 5);

  const secCols = core.groupByTasklistSections(doneTasks, 'tl1', [{ guid: 's1', name: '待办' }], { completedLimit: 5 });
  const secDone = secCols.find(c => c.id === 'done');
  assert.equal(secDone.totalCount, 8);
  assert.equal(secDone.items.length, 5);

  assert.equal(core.formatShortDue('2026-12-02', now), '今天');
  assert.equal(core.formatShortDue('2026-12-03', now), '明天');
  assert.equal(core.formatShortDue('2026-12-10', now), '12-10');
  assert.equal(core.formatShortDue('2027-01-05', now), '27-01-05');
});
