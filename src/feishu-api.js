/* Feishu Calendar v4 & Task v2 REST API client with strict timestamp units and UNCERTAIN_WRITE write boundary. */
class FeishuApiError extends Error {
  constructor(message, { code = 'FEISHU_API_ERROR', feishuCode = null, status = 0 } = {}) {
    super(message);
    this.name = 'FeishuApiError';
    this.code = code;
    this.feishuCode = feishuCode;
    this.status = status;
  }
}

class FeishuUncertainWriteError extends FeishuApiError {
  constructor(message = '飞书响应超时，任务可能已变更或创建，请先到飞书核对后再点击刷新，避免重复操作。', { status = 0, clientToken = null, cause = null } = {}) {
    super(message, { code: 'UNCERTAIN_WRITE', feishuCode: null, status });
    this.name = 'FeishuUncertainWriteError';
    this.clientToken = clientToken;
    if (cause) this.cause = cause;
  }
}

function createFeishuApiClient({
  authClient,
  store,
  requestUrl,
  readTimeoutMs = 15_000,
  writeTimeoutMs = 15_000
} = {}) {
  if (!authClient) throw new Error('createFeishuApiClient requires authClient');
  const crypto = require('node:crypto');
  let cachedPrimaryCalendar = null;
  let cachedDomain = null;

  function resolveRequestUrl() {
    if (typeof requestUrl === 'function') return requestUrl;
    if (typeof re !== 'undefined' && typeof re.requestUrl === 'function') return re.requestUrl;
    throw new Error('requestUrl transport is not available');
  }

  function getApiBase() {
    const domain = store?.load?.().domain || 'feishu';
    if (cachedDomain !== domain) {
      cachedPrimaryCalendar = null;
      cachedDomain = domain;
    }
    return authClient.getEndpoints(domain).apiBase;
  }

  function parseJsonResponse(res) {
    let data = res?.json;
    if (!data && typeof res?.text === 'string' && res.text) {
      try { data = JSON.parse(res.text); } catch {}
    }
    return { status: Number(res?.status || 0), data: data || {} };
  }

  async function raceWithTimeout(promise, ms, message) {
    let timer = null;
    try {
      const timeoutPromise = new Promise((_, reject) => {
        timer = setTimeout(() => {
          const err = new Error(message);
          err.code = 'ETIMEDOUT';
          reject(err);
        }, ms);
        if (typeof timer.unref === 'function') timer.unref();
      });
      return await Promise.race([promise, timeoutPromise]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function requestRead(method, pathAndQuery, body, retried = false) {
    const token = await authClient.getValidAccessToken();
    const apiBase = getApiBase();
    const reqFn = resolveRequestUrl();
    const req = {
      url: `${apiBase}${pathAndQuery}`,
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body !== undefined ? { 'Content-Type': 'application/json; charset=utf-8' } : {})
      },
      throw: false
    };
    if (body !== undefined) req.body = JSON.stringify(body);
    let res;
    try {
      res = await raceWithTimeout(reqFn(req), readTimeoutMs, 'FEISHU_READ_TIMEOUT');
    } catch (error) {
      if (error?.code === 'ETIMEDOUT' || error?.message === 'FEISHU_READ_TIMEOUT') {
        throw new FeishuApiError('飞书读取超时，请点击刷新重试。', { code: 'FEISHU_API_ERROR', status: 0 });
      }
      throw new FeishuApiError(error?.message || '飞书读取请求异常', { code: 'FEISHU_API_ERROR' });
    }
    const { status, data } = parseJsonResponse(res);
    if (status === 401) {
      const canAutoRefresh = !retried
        && typeof authClient.forceRefreshAccessToken === 'function'
        && Boolean(store?.load?.()?.refreshToken);
      if (canAutoRefresh) {
        await authClient.forceRefreshAccessToken();
        return requestRead(method, pathAndQuery, body, true);
      }
      throw new FeishuApiError(data.msg || '飞书登录已过期，请重新授权。', {
        code: 'FEISHU_REAUTH_REQUIRED',
        feishuCode: data.code ?? null,
        status
      });
    }
    if (status >= 400 || (data.code !== undefined && data.code !== 0)) {
      throw new FeishuApiError(data.msg || data.error_description || `飞书接口请求失败 (HTTP ${status})`, {
        code: 'FEISHU_API_ERROR',
        feishuCode: data.code ?? null,
        status
      });
    }
    return data.data || {};
  }

  async function requestWrite(method, pathAndQuery, body, { clientToken = null } = {}) {
    const token = await authClient.getValidAccessToken();
    const apiBase = getApiBase();
    const reqFn = resolveRequestUrl();
    const req = {
      url: `${apiBase}${pathAndQuery}`,
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json; charset=utf-8'
      },
      body: JSON.stringify(body),
      throw: false
    };

    let res;
    try {
      res = await raceWithTimeout(reqFn(req), writeTimeoutMs, 'FEISHU_WRITE_TIMEOUT');
    } catch (error) {
      if (
        error?.name === 'AbortError' ||
        error?.code === 'ETIMEDOUT' ||
        error?.code === 'ECONNRESET' ||
        error?.code === 'EPIPE' ||
        error?.message === 'FEISHU_WRITE_TIMEOUT' ||
        /timeout|aborted|socket hang up/i.test(String(error?.message || ''))
      ) {
        throw new FeishuUncertainWriteError(undefined, { clientToken, cause: error });
      }
      throw new FeishuApiError(error?.message || '飞书写入请求异常', { code: 'FEISHU_API_ERROR' });
    }

    const { status, data } = parseJsonResponse(res);
    if (status === 408 || status === 502 || status === 503 || status === 504 || status === 0) {
      throw new FeishuUncertainWriteError(undefined, { status, clientToken });
    }
    if (status === 401) {
      throw new FeishuApiError(data.msg || '飞书登录已过期，请重新授权。', {
        code: 'FEISHU_REAUTH_REQUIRED',
        feishuCode: data.code ?? null,
        status
      });
    }
    if (status >= 400 || (data.code !== undefined && data.code !== 0)) {
      throw new FeishuApiError(data.msg || data.error_description || `飞书写入失败 (HTTP ${status})`, {
        code: 'FEISHU_API_ERROR',
        feishuCode: data.code ?? null,
        status
      });
    }
    return data.data || {};
  }

  async function paginate(buildPath) {
    const items = [];
    let pageToken = '';
    for (let page = 0; page < 100; page++) {
      const data = await requestRead('GET', buildPath(pageToken));
      if (Array.isArray(data.items)) items.push(...data.items);
      if (!data.has_more || !data.page_token) break;
      pageToken = data.page_token;
    }
    return items;
  }

  async function getPrimaryCalendar({ force = false } = {}) {
    const domain = store?.load?.().domain || 'feishu';
    if (!force && cachedPrimaryCalendar && cachedDomain === domain) {
      return cachedPrimaryCalendar;
    }
    const data = await requestRead('POST', '/open-apis/calendar/v4/calendars/primary', {});
    const primary = (data.calendars || []).find(entry => entry?.calendar?.calendar_id) || data.calendars?.[0];
    const cal = primary?.calendar || primary;
    if (!cal?.calendar_id) {
      throw new FeishuApiError('未能获取到飞书主日历 ID。', { code: 'FEISHU_NO_PRIMARY_CALENDAR' });
    }
    cachedPrimaryCalendar = {
      calendarId: cal.calendar_id,
      summary: cal.summary || '主日历'
    };
    cachedDomain = domain;
    return cachedPrimaryCalendar;
  }

  async function listCalendarInstances(startSec, endSec) {
    const { calendarId } = await getPrimaryCalendar();
    const startStr = String(Math.floor(Number(startSec)));
    const endStr = String(Math.floor(Number(endSec)));
    return paginate((pageToken) => {
      const params = new URLSearchParams({
        start_time: startStr,
        end_time: endStr,
        page_size: '100'
      });
      if (pageToken) params.set('page_token', pageToken);
      return `/open-apis/calendar/v4/calendars/${encodeURIComponent(calendarId)}/events/instance_view?${params.toString()}`;
    });
  }

  async function listMyTasks() {
    return paginate((pageToken) => {
      const params = new URLSearchParams({
        type: 'my_tasks',
        user_id_type: 'open_id',
        page_size: '100'
      });
      if (pageToken) params.set('page_token', pageToken);
      return `/open-apis/task/v2/tasks?${params.toString()}`;
    });
  }

  async function listTasklists() {
    return paginate((pageToken) => {
      const params = new URLSearchParams({
        user_id_type: 'open_id',
        page_size: '100'
      });
      if (pageToken) params.set('page_token', pageToken);
      return `/open-apis/task/v2/tasklists?${params.toString()}`;
    });
  }

  async function listTasklistSections(tasklistGuid) {
    return paginate((pageToken) => {
      const params = new URLSearchParams({
        resource_type: 'tasklist',
        resource_id: String(tasklistGuid),
        user_id_type: 'open_id',
        page_size: '100'
      });
      if (pageToken) params.set('page_token', pageToken);
      return `/open-apis/task/v2/sections?${params.toString()}`;
    });
  }

  async function listTasklistTasks(tasklistGuid) {
    return paginate((pageToken) => {
      const params = new URLSearchParams({
        user_id_type: 'open_id',
        page_size: '100'
      });
      if (pageToken) params.set('page_token', pageToken);
      return `/open-apis/task/v2/tasklists/${encodeURIComponent(tasklistGuid)}/tasks?${params.toString()}`;
    });
  }

  async function listSectionTasks(sectionGuid) {
    return paginate((pageToken) => {
      const params = new URLSearchParams({
        user_id_type: 'open_id',
        page_size: '100'
      });
      if (pageToken) params.set('page_token', pageToken);
      return `/open-apis/task/v2/sections/${encodeURIComponent(sectionGuid)}/tasks?${params.toString()}`;
    });
  }

  async function createTask({
    summary,
    dueTimestampMs,
    isAllDay = true,
    tasklistGuid,
    sectionGuid,
    assigneeOpenId,
    clientToken
  } = {}) {
    const token = clientToken || crypto.randomUUID();
    const payload = {
      summary: String(summary || '').trim(),
      client_token: token
    };
    if (dueTimestampMs !== undefined && dueTimestampMs !== null && dueTimestampMs !== '') {
      payload.due = {
        timestamp: String(Math.trunc(Number(dueTimestampMs))),
        is_all_day: Boolean(isAllDay)
      };
    }
    if (assigneeOpenId) {
      payload.members = [{ id: String(assigneeOpenId), type: 'user', role: 'assignee' }];
    }
    if (tasklistGuid) {
      const placement = { tasklist_guid: String(tasklistGuid) };
      if (sectionGuid) placement.section_guid = String(sectionGuid);
      payload.tasklists = [placement];
    }
    const data = await requestWrite('POST', '/open-apis/task/v2/tasks?user_id_type=open_id', payload, { clientToken: token });
    return data.task || data;
  }

  async function updateTask(taskGuid, patch, updateFields) {
    const data = await requestWrite(
      'PATCH',
      `/open-apis/task/v2/tasks/${encodeURIComponent(taskGuid)}?user_id_type=open_id`,
      { task: patch, update_fields: updateFields }
    );
    return data.task || data;
  }

  async function moveTaskToSection(taskGuid, tasklistGuid, sectionGuid) {
    const body = { tasklist_guid: String(tasklistGuid) };
    if (sectionGuid) body.section_guid = String(sectionGuid);
    await requestWrite(
      'POST',
      `/open-apis/task/v2/tasks/${encodeURIComponent(taskGuid)}/add_tasklist?user_id_type=open_id`,
      body
    );
  }

  return {
    getPrimaryCalendar,
    listCalendarInstances,
    listMyTasks,
    listTasklists,
    listTasklistSections,
    listTasklistTasks,
    listSectionTasks,
    createTask,
    updateTask,
    moveTaskToSection
  };
}

if (typeof module !== 'undefined' && module.exports && typeof bs === 'undefined') {
  module.exports = { FeishuApiError, FeishuUncertainWriteError, createFeishuApiClient };
}
