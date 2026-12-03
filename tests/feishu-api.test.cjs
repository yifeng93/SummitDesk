const { test } = require('node:test');
const assert = require('node:assert/strict');

const {
  FeishuUncertainWriteError,
  FeishuApiError,
  createFeishuApiClient
} = require('../src/feishu-api.js');

function makeDeps(handler, overrides = {}) {
  const calls = [];
  const authClient = {
    getEndpoints: () => ({ authBase: 'https://accounts.feishu.cn', apiBase: 'https://open.feishu.cn' }),
    getValidAccessToken: async () => 'u-valid-token'
  };
  const store = {
    load: () => ({ domain: 'feishu', user: { name: '张三', openId: 'ou_self' } })
  };
  const api = createFeishuApiClient({
    authClient,
    store,
    requestUrl: async (req) => {
      calls.push(req);
      return handler(req, calls.length);
    },
    ...overrides
  });
  return { api, calls };
}

test('getPrimaryCalendar caches calendarId and listCalendarInstances uses seconds strings + pagination', async () => {
  const { api, calls } = makeDeps((req) => {
    if (req.url.endsWith('/open-apis/calendar/v4/calendars/primary')) {
      return {
        status: 200,
        json: { code: 0, data: { calendars: [{ calendar: { calendar_id: 'cal_primary_1', summary: '主日历' } }] } }
      };
    }
    if (req.url.includes('/open-apis/calendar/v4/calendars/cal_primary_1/events/instance_view')) {
      const u = new URL(req.url);
      assert.equal(u.searchParams.get('start_time'), '1764604800');
      assert.equal(u.searchParams.get('end_time'), '1765209599');
      if (!u.searchParams.get('page_token')) {
        return {
          status: 200,
          json: {
            code: 0,
            data: {
              items: [{ event_id: 'e1', summary: '周会' }],
              has_more: true,
              page_token: 'p2'
            }
          }
        };
      }
      assert.equal(u.searchParams.get('page_token'), 'p2');
      return {
        status: 200,
        json: {
          code: 0,
          data: {
            items: [{ event_id: 'e2', summary: '评审' }],
            has_more: false
          }
        }
      };
    }
    throw new Error(`Unexpected URL: ${req.url}`);
  });

  const c1 = await api.getPrimaryCalendar();
  const c2 = await api.getPrimaryCalendar();
  assert.deepEqual(c1, { calendarId: 'cal_primary_1', summary: '主日历' });
  assert.deepEqual(c2, c1);
  assert.equal(calls.length, 1);

  const events = await api.listCalendarInstances(1764604800, 1765209599);
  assert.deepEqual(events.map(e => e.event_id), ['e1', 'e2']);
  assert.equal(calls.length, 3);
});

test('Task v2 read endpoints paginate cleanly with user_id_type=open_id', async () => {
  const { api } = makeDeps((req) => {
    const u = new URL(req.url);
    if (u.pathname === '/open-apis/task/v2/tasks') {
      assert.equal(u.searchParams.get('type'), 'my_tasks');
      assert.equal(u.searchParams.get('user_id_type'), 'open_id');
      if (!u.searchParams.get('page_token')) {
        return { status: 200, json: { code: 0, data: { items: [{ guid: 't1' }], has_more: true, page_token: 'next' } } };
      }
      return { status: 200, json: { code: 0, data: { items: [{ guid: 't2' }], has_more: false } } };
    }
    if (u.pathname === '/open-apis/task/v2/tasklists') {
      return { status: 200, json: { code: 0, data: { items: [{ guid: 'tl1', name: '项目A' }], has_more: false } } };
    }
    if (u.pathname === '/open-apis/task/v2/sections') {
      assert.equal(u.searchParams.get('resource_type'), 'tasklist');
      assert.equal(u.searchParams.get('resource_id'), 'tl1');
      return { status: 200, json: { code: 0, data: { items: [{ guid: 'sec1', name: '待办' }], has_more: false } } };
    }
    if (u.pathname === '/open-apis/task/v2/tasklists/tl1/tasks') {
      return { status: 200, json: { code: 0, data: { items: [{ guid: 't3' }], has_more: false } } };
    }
    throw new Error(`Unexpected URL: ${req.url}`);
  });

  assert.deepEqual((await api.listMyTasks()).map(t => t.guid), ['t1', 't2']);
  assert.deepEqual((await api.listTasklists()).map(l => l.guid), ['tl1']);
  assert.deepEqual((await api.listTasklistSections('tl1')).map(s => s.guid), ['sec1']);
  assert.deepEqual((await api.listTasklistTasks('tl1')).map(t => t.guid), ['t3']);
});

test('createTask sends UUID client_token, ms-string due.timestamp, and tasklist placement', async () => {
  const { api, calls } = makeDeps((req) => {
    const body = JSON.parse(req.body);
    return { status: 200, json: { code: 0, data: { task: { guid: 'task_new', summary: body.summary } } } };
  });

  const token = '550e8400-e29b-41d4-a716-446655440000';
  const task = await api.createTask({
    summary: '准备周会材料',
    dueTimestampMs: 1764691199000,
    isAllDay: true,
    tasklistGuid: 'tl_1',
    sectionGuid: 'sec_2',
    assigneeOpenId: 'ou_self',
    clientToken: token
  });
  assert.equal(task.guid, 'task_new');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'POST');
  const sent = JSON.parse(calls[0].body);
  assert.equal(sent.client_token, token);
  assert.deepEqual(sent.due, { timestamp: '1764691199000', is_all_day: true });
  assert.deepEqual(sent.members, [{ id: 'ou_self', type: 'user', role: 'assignee' }]);
  assert.deepEqual(sent.tasklists, [{ tasklist_guid: 'tl_1', section_guid: 'sec_2' }]);
});

test('write timeout or 502/504 throws FeishuUncertainWriteError with ZERO retries and preserves client_token', async () => {
  // 1. Timeout simulation
  {
    const { api, calls } = makeDeps(
      () => new Promise((resolve) => setTimeout(() => resolve({ status: 200, json: { code: 0 } }), 200)),
      { writeTimeoutMs: 25 }
    );
    const clientToken = 'uuid-preserve-1';
    await assert.rejects(
      () => api.createTask({ summary: '超时任务', clientToken }),
      (err) => err instanceof FeishuUncertainWriteError && err.code === 'UNCERTAIN_WRITE' && err.clientToken === clientToken
    );
    assert.equal(calls.length, 1);
  }

  // 2. HTTP 504 on updateTask
  {
    const { api, calls } = makeDeps(() => ({ status: 504, json: {} }));
    await assert.rejects(
      () => api.updateTask('t1', { completed_at: '1764691199000' }, ['completed_at']),
      (err) => err instanceof FeishuUncertainWriteError && err.code === 'UNCERTAIN_WRITE'
    );
    assert.equal(calls.length, 1);
  }

  // 3. AbortError on moveTaskToSection
  {
    const { api, calls } = makeDeps(() => {
      const e = new Error('The operation was aborted');
      e.name = 'AbortError';
      throw e;
    });
    await assert.rejects(
      () => api.moveTaskToSection('t1', 'tl1', 'sec2'),
      (err) => err instanceof FeishuUncertainWriteError && err.code === 'UNCERTAIN_WRITE'
    );
    assert.equal(calls.length, 1);
  }
});

test('explicit 4xx or Feishu non-zero code throws FeishuApiError (not UNCERTAIN_WRITE)', async () => {
  const { api } = makeDeps(() => ({
    status: 400,
    json: { code: 1470400, msg: 'invalid parameter' }
  }));

  await assert.rejects(
    () => api.updateTask('t1', { summary: '' }, ['summary']),
    (err) => err instanceof FeishuApiError && !(err instanceof FeishuUncertainWriteError) && err.feishuCode === 1470400
  );
});

test('requestRead enforces timeout (FeishuApiError, not UNCERTAIN_WRITE) and auto-refreshes once on 401', async () => {
  // 1. Read timeout
  {
    const { api } = makeDeps(
      () => new Promise((resolve) => setTimeout(() => resolve({ status: 200, json: { code: 0, data: { items: [] } } }), 150)),
      { readTimeoutMs: 25 }
    );
    await assert.rejects(
      () => api.listTasklists(),
      (err) => err instanceof FeishuApiError && !(err instanceof FeishuUncertainWriteError) && /超时/.test(err.message)
    );
  }

  // 2. 401 triggers single forceRefreshAccessToken and replays once
  {
    let token = 'expired-token';
    let refreshCalls = 0;
    const seenAuthHeaders = [];
    const api = createFeishuApiClient({
      authClient: {
        getEndpoints: () => ({ apiBase: 'https://open.feishu.cn' }),
        getValidAccessToken: async () => token,
        forceRefreshAccessToken: async () => { refreshCalls++; token = 'fresh-token'; return token; }
      },
      store: { load: () => ({ domain: 'feishu', refreshToken: 'rt-1' }) },
      requestUrl: async (req) => {
        seenAuthHeaders.push(req.headers.Authorization);
        if (req.headers.Authorization === 'Bearer expired-token') {
          return { status: 401, json: { msg: 'token expired' } };
        }
        return { status: 200, json: { code: 0, data: { items: [{ guid: 'tl1' }], has_more: false } } };
      }
    });
    const lists = await api.listTasklists();
    assert.equal(refreshCalls, 1);
    assert.deepEqual(lists.map(l => l.guid), ['tl1']);
    assert.deepEqual(seenAuthHeaders, ['Bearer expired-token', 'Bearer fresh-token']);
  }
});
