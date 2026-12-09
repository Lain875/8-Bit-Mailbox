import {
  MEMORY_DIR, PERSONA_FILE, CONFIG_FILE, API_CONFIG_FILE, RUNTIME_LOG_FILE,
  CARRY_OVER_MESSAGES, DEFAULT_PERSONA, DEFAULT_SYSTEM_PROMPT, PROMPT_RULES,
  DEFAULT_API_CONFIG, splitPersona,
  CORE_MEMORY_FILE, CORE_MEMORY_PROGRESS_FILE,
} from './config.js';
import {
  readJSON, writeJSON, readText, writeText, listDir, ensureDirs,
  readJSONSafe, writeJSONAtomic, writeTextAtomic, reconcileDir, deleteFile,
} from './storage.js';
import { logStatus, formattedTime, todayStr, yesterdayStr, cosine, genId } from './utils.js';

export const state = {
  systemPromptBase: DEFAULT_SYSTEM_PROMPT,
  persona: DEFAULT_PERSONA,
  aiAvatar: '',
  userAvatar: '',
  segmentSend: false,
  aiNoSegment: false,
  quoteEnabled: true,
  api: { ...DEFAULT_API_CONFIG },
  runtimeLogs: [],
  chatHistory: [],
  activeDay: '',
  coreMemory: [],
  coreMemoryProgress: [],
  lastUserMessage: null,
  lastAssistantMessage: null,
  ready: false,
};

// While the app is booting, background generation/embedding work must surface
// its failures to the boot sequence instead of silently swallowing them. At
// runtime this stays false so best-effort tasks keep their forgiving behavior.
let bootStrict = false;
export function setBootStrict(v) {
  bootStrict = !!v;
}

export function resetSessionState({ keepApi = false } = {}) {
  const api = keepApi ? { ...state.api } : { ...DEFAULT_API_CONFIG };
  state.systemPromptBase = DEFAULT_SYSTEM_PROMPT;
  state.persona = DEFAULT_PERSONA;
  state.aiAvatar = '';
  state.userAvatar = '';
  state.segmentSend = false;
  state.aiNoSegment = false;
  state.quoteEnabled = true;
  state.api = api;
  state.runtimeLogs = [];
  state.chatHistory = [];
  state.activeDay = '';
  state.coreMemory = [];
  state.coreMemoryProgress = [];
  state.lastUserMessage = null;
  state.lastAssistantMessage = null;
  state.ready = false;
}

const dailyFile = (dateStr) => `${MEMORY_DIR}/chat_history_${dateStr}.json`;

// A message belongs to a daily file's date only when its own timestamp is on
// that date. Carried-over messages keep yesterday's timestamp, so this keeps
// them out of today's log / core-memory extraction while they still stay in the
// chat context that is sent to the model.
function dayKeyOf(timeStr) {
  return String(timeStr == null ? '' : timeStr).slice(0, 10);
}

function messagesForDate(history, dateStr) {
  if (!Array.isArray(history)) return [];
  return history.filter(
    (m) => m && (m.role === 'user' || m.role === 'assistant') && dayKeyOf(m.time) === dateStr,
  );
}

function logDateKey(log) {
  if (!log) return '';
  if (typeof log.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(log.date)) return log.date;
  return dayKeyOf(log.start_time) || dayKeyOf(log.end_time);
}

function hasLogForDate(dateStr) {
  return state.runtimeLogs.some((log) => logDateKey(log) === dateStr);
}

function nextLogId() {
  return state.runtimeLogs.reduce((max, log) => Math.max(max, Number(log.id) || 0), 0) + 1;
}

function pickBetterLog(a, b) {
  const ca = Number(a.message_count) || 0;
  const cb = Number(b.message_count) || 0;
  if (cb !== ca) return cb > ca ? b : a;
  const ta = String(a.created_at || a.start_time || '');
  const tb = String(b.created_at || b.start_time || '');
  if (ta && tb && ta !== tb) return tb < ta ? b : a;
  return a;
}

// Collapse only true duplicates: entries that share a calendar date AND the same
// summary text. This repairs logs produced by the old carry-over bug, where
// several inactive days each re-summarised the same conversation under its
// original date. Two genuinely different logs for the same day (different
// summaries) are both preserved so no data gets silently dropped.
function dedupeRuntimeLogs() {
  const original = state.runtimeLogs;
  if (!original.length) return false;
  const byKey = new Map();
  const order = [];
  for (const log of original) {
    const date = logDateKey(log);
    const summary = String(log.summary || '').trim();
    const key = date && summary ? `${date}\u0001${summary}` : '';
    if (!key) {
      order.push({ log });
      continue;
    }
    const prev = byKey.get(key);
    if (prev) {
      prev.log = pickBetterLog(prev.log, log);
    } else {
      const entry = { log };
      byKey.set(key, entry);
      order.push(entry);
    }
  }
  const merged = order.map((entry) => entry.log);
  merged.sort((a, b) => {
    const ka = logDateKey(a);
    const kb = logDateKey(b);
    if (ka !== kb) return ka < kb ? -1 : 1;
    return (Number(a.id) || 0) - (Number(b.id) || 0);
  });
  let changed = merged.length !== original.length;
  if (!changed) {
    for (let i = 0; i < merged.length; i += 1) {
      if (merged[i] !== original[i]) {
        changed = true;
        break;
      }
    }
  }
  if (!changed) return false;
  merged.forEach((log, i) => {
    log.id = i + 1;
  });
  state.runtimeLogs = merged;
  return true;
}

function normalizePersona(text) {
  const body = String(text == null ? '' : text).replace(/\s+$/, '');
  return body ? `${body}\n` : body;
}

function composeSystemPrompt(persona) {
  const base = normalizePersona(persona || DEFAULT_PERSONA);
  return base ? base + PROMPT_RULES : DEFAULT_SYSTEM_PROMPT;
}

const noop = () => {};

export async function initMemory(onStep = noop) {
  const run = async (key, fn) => {
    await onStep(key, 'start');
    try {
      const result = await fn();
      await onStep(key, 'done');
      return result;
    } catch (e) {
      await onStep(key, 'fail', e);
      throw e;
    }
  };

  await run('storage', async () => {
    await ensureDirs();
    await reconcileDir(MEMORY_DIR);
  });

  await run('persona', async () => {
    const persona = await readText(PERSONA_FILE);
    if (persona && persona.trim()) state.persona = normalizePersona(splitPersona(persona));
    state.systemPromptBase = composeSystemPrompt(state.persona);
  });

  await run('profile', async () => {
    const cfg = await readJSON(CONFIG_FILE, null);
    if (cfg) {
      if (cfg.ai_avatar) state.aiAvatar = cfg.ai_avatar;
      if (cfg.user_avatar) state.userAvatar = cfg.user_avatar;
      if (typeof cfg.segment_send === 'boolean') state.segmentSend = cfg.segment_send;
      if (typeof cfg.ai_no_segment === 'boolean') state.aiNoSegment = cfg.ai_no_segment;
      if (typeof cfg.quote_enabled === 'boolean') state.quoteEnabled = cfg.quote_enabled;
    }
  });

  await run('api', async () => {
    const apiCfg = await readJSON(API_CONFIG_FILE, null);
    if (apiCfg) {
      for (const key of Object.keys(DEFAULT_API_CONFIG)) {
        if (apiCfg[key]) state.api[key] = apiCfg[key];
      }
    }
  });

  await run('logs', async () => {
    goOnline(await readJSON(RUNTIME_LOG_FILE, []));
    if (dedupeRuntimeLogs()) {
      await writeJSONAtomic(RUNTIME_LOG_FILE, state.runtimeLogs);
    }
  });

  await run('core', async () => {
    await loadCoreMemory();
  });

  await run('history', async () => {
    state.chatHistory = await loadCurrentDayHistory();
  });

  state.ready = true;
}

export function goOnline(logs) {
  state.runtimeLogs = Array.isArray(logs) ? logs : [];
  state.runtimeLogs.forEach((item, i) => {
    item.id = i + 1;
  });
}

export async function saveApiConfig() {
  await writeJSON(API_CONFIG_FILE, {
    dashscope_api_key: state.api.dashscope_api_key,
    deepseek_api_key: state.api.deepseek_api_key,
    chat_api_url: state.api.chat_api_url,
    chat_model_name: state.api.chat_model_name,
    embedding_api_url: state.api.embedding_api_url,
    embedding_model_name: state.api.embedding_model_name,
  });
}

export async function savePersona(text) {
  const persona = normalizePersona(splitPersona(text));
  if (!persona.trim()) {
    throw new Error('人设内容为空，请至少写入一段人设');
  }
  await writeText(PERSONA_FILE, persona);
  state.persona = persona;
  state.systemPromptBase = composeSystemPrompt(persona);
  return persona;
}

export async function saveAvatars(aiAvatar, userAvatar) {
  await writeJSON(CONFIG_FILE, {
    ai_avatar: aiAvatar || '',
    user_avatar: userAvatar || '',
    segment_send: !!state.segmentSend,
    ai_no_segment: !!state.aiNoSegment,
    quote_enabled: !!state.quoteEnabled,
  });
  state.aiAvatar = aiAvatar || '';
  state.userAvatar = userAvatar || '';
}

export async function saveSegmentSend(enabled) {
  state.segmentSend = !!enabled;
  await writeJSON(CONFIG_FILE, {
    ai_avatar: state.aiAvatar || '',
    user_avatar: state.userAvatar || '',
    segment_send: state.segmentSend,
    ai_no_segment: !!state.aiNoSegment,
    quote_enabled: !!state.quoteEnabled,
  });
}

export async function saveAiNoSegment(enabled) {
  state.aiNoSegment = !!enabled;
  await writeJSON(CONFIG_FILE, {
    ai_avatar: state.aiAvatar || '',
    user_avatar: state.userAvatar || '',
    segment_send: !!state.segmentSend,
    ai_no_segment: state.aiNoSegment,
    quote_enabled: !!state.quoteEnabled,
  });
}

export async function saveQuoteEnabled(enabled) {
  state.quoteEnabled = !!enabled;
  await writeJSON(CONFIG_FILE, {
    ai_avatar: state.aiAvatar || '',
    user_avatar: state.userAvatar || '',
    segment_send: !!state.segmentSend,
    ai_no_segment: !!state.aiNoSegment,
    quote_enabled: state.quoteEnabled,
  });
}

export async function updateCoreMemoryAt(index, content) {
  const item = state.coreMemory[index];
  if (!item) return false;
  const text = String(content || '').trim();
  if (!text) return false;
  item.content = text.slice(0, 500);
  await persistCoreMemory();
  logStatus('核心记忆', `已改写第 ${index + 1} 条：${item.content}`);
  return true;
}

export async function rewriteCoreMemoryAt(index) {
  const item = state.coreMemory[index];
  if (!item) return { ok: false, reason: 'missing' };
  const dateStr = item.source_date || todayStr();
  const past = await readJSON(dailyFile(dateStr), []);
  const msgs = Array.isArray(past)
    ? past.filter((m) => m.role === 'user' || m.role === 'assistant')
    : [];
  if (!msgs.length) return { ok: false, reason: 'empty' };

  const lines = msgs.map((m) => `${m.role === 'user' ? '用户' : 'AI'}：${String(m.content)}`);
  const dialogText = lines.join('\n');
  const prompt = `请根据当天完整对话，重写下面这一条核心记忆。只改这一条，不要提炼整天、不要新增或删除其他条目。

原条目：
[${item.category}] ${item.content}

当天对话（${dateStr}）：
${dialogText}

要求：
1. 可记录的类型只有：${CORE_CATEGORIES.join('、')}。
2. 内容精炼到 20 字以内，去掉铺垫、情绪和修辞。
3. 只输出 JSON 对象，不要任何解释，格式：
{"category":"喜好","content":"喜欢喝黑咖啡"}`;

  const payload = { model: state.api.chat_model_name, messages: [{ role: 'user', content: prompt }], thinking: { type: 'disabled' } };
  try {
    const res = await apiPost(state.api.chat_api_url, state.api.deepseek_api_key, payload, 60000);
    if (!res.ok) {
      logStatus('核心记忆', `重写失败 HTTP ${res.status}`);
      return { ok: false, reason: 'api' };
    }
    const text = JSON.parse(res.text).choices[0].message.content;
    const parsed = parseCoreRewrite(text);
    if (!parsed) {
      logStatus('核心记忆', `第 ${index + 1} 条重写结果无法解析。`);
      return { ok: false, reason: 'parse' };
    }
    item.category = parsed.category;
    item.content = parsed.content;
    await persistCoreMemory();
    logStatus('核心记忆', `已重写第 ${index + 1} 条：${item.content}`);
    return { ok: true, item };
  } catch (e) {
    logStatus('核心记忆', `重写异常: ${e.message}`);
    return { ok: false, reason: 'error' };
  }
}

function parseCoreRewrite(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fenced ? fenced[1] : raw;
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start === -1 || end === -1 || end < start) return null;
  let parsed;
  try {
    parsed = JSON.parse(body.slice(start, end + 1));
  } catch (_) {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const content = String(parsed.content || '').trim();
  if (!content) return null;
  const category = CORE_CATEGORIES.includes(parsed.category) ? parsed.category : CORE_CATEGORIES[0];
  return { category, content: content.slice(0, 40) };
}

async function apiPost(url, key, payload, timeout = 30000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const text = await res.text();
    return { ok: res.ok, status: res.status, text };
  } finally {
    clearTimeout(timer);
  }
}

// Core embedding request that always propagates failures. Callers that want the
// silent boot/runtime fallback should use getEmbedding; retrieval code that must
// surface a broken vector service should call this directly.
async function requestEmbedding(text) {
  const payload = { model: state.api.embedding_model_name, input: text, encoding_format: 'float' };
  const res = await apiPost(state.api.embedding_api_url, state.api.dashscope_api_key, payload, 20000);
  if (!res.ok) {
    logStatus('向量计算', `HTTP ${res.status}`);
    throw new Error(`API HTTP ${res.status}`);
  }
  const json = JSON.parse(res.text);
  logStatus('向量计算', `成功计算文本向量 (长度:${text.length})`);
  return json.data[0].embedding;
}

export async function getEmbedding(text) {
  if (!text || !text.trim()) return [];
  try {
    return await requestEmbedding(text);
  } catch (e) {
    logStatus('向量计算', `失败: ${e.message}`);
    if (bootStrict) throw e;
    return [];
  }
}

export function stripEmbedding(item) {
  const clean = { ...item };
  delete clean.embedding;
  return clean;
}

const logGenerationInFlight = new Map();

export async function generateLogForPastDay(dateStr, filePath) {
  // Serialise generation per date: two callers (startup, visibility, day switch)
  // must never race and create two summaries for the same day.
  if (logGenerationInFlight.has(dateStr)) {
    return logGenerationInFlight.get(dateStr);
  }
  const task = generateLogForPastDayInner(dateStr, filePath);
  logGenerationInFlight.set(dateStr, task);
  try {
    return await task;
  } finally {
    logGenerationInFlight.delete(dateStr);
  }
}

function buildLogSummaryPrompt(msgs, startTime, endTime) {
  const lines = msgs.map((m) => `${m.role === 'user' ? '用户' : 'AI'}：${String(m.content)}`);
  const dialogText = lines.join('\n');
  return `请结合下面的 AI 人设，对这段对话做客观总结，生成一条可供后续检索的运行日志。
AI 人设：
${state.persona}
时间跨度：${startTime} 至 ${endTime}
对话总数：${msgs.length} 条
对话记录：
${dialogText}
要求：
1. 200 字以内，视当天对话内容详略而定，不需要凑满字数。2. 结合人设理解对话，但保持第三人称客观叙述，禁止抒情。3. 提取用户情绪、核心话题、关键事实。4. 信息密度优先。5. 直接输出日志正文。`;
}

async function generateLogForPastDayInner(dateStr, filePath) {
  logStatus('日志生成', `开始为 ${dateStr} 生成总结...`);
  if (hasLogForDate(dateStr)) {
    logStatus('日志生成', `${dateStr} 已有日志，跳过，避免重复。`);
    return;
  }
  const past = await readJSON(filePath, []);
  const msgs = messagesForDate(past, dateStr);
  if (msgs.length < 1) {
    logStatus('日志生成', `${dateStr} 没有任何聊天，跳过总结。`);
    return;
  }

  const startTime = msgs[0].time;
  const endTime = msgs[msgs.length - 1].time;

  const prompt = buildLogSummaryPrompt(msgs, startTime, endTime);

  const payload = { model: state.api.chat_model_name, messages: [{ role: 'user', content: prompt }], thinking: { type: 'disabled' } };
  try {
    const res = await apiPost(state.api.chat_api_url, state.api.deepseek_api_key, payload, 60000);
    if (res.ok) {
      const summary = JSON.parse(res.text).choices[0].message.content.trim();
      if (summary) {
        const emb = await getEmbedding(summary);
        const newLog = {
          id: nextLogId(),
          date: dateStr,
          start_time: startTime,
          end_time: endTime,
          summary,
          message_count: msgs.length,
          created_at: formattedTime(),
          embedding: emb || [],
        };
        state.runtimeLogs.push(newLog);
        await writeJSONAtomic(RUNTIME_LOG_FILE, state.runtimeLogs);
        logStatus('日志生成', `成功生成日志 #${newLog.id}：${summary.slice(0, 30)}...`);
      }
    } else {
      logStatus('日志生成', `API 报错 HTTP ${res.status}`);
      if (bootStrict) throw new Error(`API HTTP ${res.status}`);
    }
  } catch (e) {
    logStatus('日志生成', `异常: ${e.message}`);
    if (bootStrict) throw e;
  }
}

export async function rewriteRuntimeLogAt(index) {
  const log = state.runtimeLogs[index];
  if (!log) return { ok: false, reason: 'missing' };
  const dateStr = String(log.start_time || '').slice(0, 10);
  if (!dateStr) return { ok: false, reason: 'missing' };
  const past = await readJSON(dailyFile(dateStr), []);
  const msgs = messagesForDate(past, dateStr);
  if (!msgs.length) return { ok: false, reason: 'empty' };

  const prompt = buildLogSummaryPrompt(msgs, log.start_time, log.end_time);
  const payload = { model: state.api.chat_model_name, messages: [{ role: 'user', content: prompt }], thinking: { type: 'disabled' } };
  try {
    const res = await apiPost(state.api.chat_api_url, state.api.deepseek_api_key, payload, 60000);
    if (!res.ok) {
      logStatus('日志重写', `失败 HTTP ${res.status}`);
      return { ok: false, reason: 'api' };
    }
    const summary = JSON.parse(res.text).choices[0].message.content.trim();
    if (!summary) return { ok: false, reason: 'empty' };
    log.summary = summary;
    const emb = await getEmbedding(summary);
    if (emb && emb.length) log.embedding = emb;
    await writeJSONAtomic(RUNTIME_LOG_FILE, state.runtimeLogs);
    logStatus('日志重写', `已重写日志 #${log.id}：${summary.slice(0, 30)}...`);
    return { ok: true, log };
  } catch (e) {
    logStatus('日志重写', `异常: ${e.message}`);
    return { ok: false, reason: 'exception' };
  }
}

const CORE_CATEGORIES = ['重要约定', '行为约束', '喜好', '性格', '创伤', '重要事件'];
const CORE_MEMORY_MAX = 200;

function nextCoreId() {
  return state.coreMemory.reduce((max, m) => Math.max(max, Number(m.id) || 0), 0) + 1;
}

export function coreMemoryPrompt() {
  if (!state.coreMemory.length) return '';
  const lines = ['【核心记忆】', '以下是长期有效的核心记忆，按序号排列。回答时可自然参考，无需逐条复述。用户要查看时按这些序号逐条列出。'];
  state.coreMemory.forEach((item, i) => {
    lines.push(`${i + 1}. [${item.category}] ${item.content}`);
  });
  return lines.join('\n');
}

export const CORE_CATEGORY_LIST = CORE_CATEGORIES.slice();

export async function loadCoreMemory() {
  const raw = await readJSON(CORE_MEMORY_FILE, []);
  const list = Array.isArray(raw)
    ? raw.filter((m) => m && typeof m.content === 'string' && m.content.trim())
    : [];
  // Drop exact duplicates that older builds may have written more than once.
  const seen = new Set();
  state.coreMemory = [];
  for (const item of list) {
    const key = item.content.trim();
    if (seen.has(key)) continue;
    seen.add(key);
    state.coreMemory.push(item);
  }
  if (state.coreMemory.length !== list.length) {
    await persistCoreMemory();
  }
  const progress = await readJSON(CORE_MEMORY_PROGRESS_FILE, []);
  state.coreMemoryProgress = Array.isArray(progress) ? progress.filter((d) => typeof d === 'string') : [];
}

async function persistCoreMemory() {
  await writeJSONAtomic(CORE_MEMORY_FILE, state.coreMemory);
}

async function persistCoreProgress() {
  await writeJSONAtomic(CORE_MEMORY_PROGRESS_FILE, state.coreMemoryProgress);
}

export async function deleteCoreMemoryAt(index) {
  const target = state.coreMemory[index];
  if (!target) return false;
  state.coreMemory.splice(index, 1);
  await persistCoreMemory();
  logStatus('核心记忆', `已删除第 ${index + 1} 条：${target.content.slice(0, 20)}...`);
  return true;
}

export function coreMemoryPlainList() {
  if (!state.coreMemory.length) return '（暂无核心记忆）';
  return state.coreMemory
    .map((m, i) => `${i + 1}. [${m.category}] ${m.content}`)
    .join('\n');
}

export async function deleteCoreMemoryByNumber(num) {
  const n = Number(num);
  if (!Number.isInteger(n) || n < 1 || n > state.coreMemory.length) return null;
  const removed = state.coreMemory[n - 1];
  await deleteCoreMemoryAt(n - 1);
  return removed || null;
}

function parseCoreSuggestions(text) {
  const raw = String(text || '').trim();
  if (!raw) return [];
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fenced ? fenced[1] : raw;
  const start = body.indexOf('[');
  const end = body.lastIndexOf(']');
  if (start === -1 || end === -1 || end < start) return [];
  let parsed;
  try {
    parsed = JSON.parse(body.slice(start, end + 1));
  } catch (_) {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const out = [];
  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue;
    const action = String(item.action || '').trim();
    if (action !== 'add' && action !== 'update') continue;
    const content = String(item.content || '').trim();
    if (!content) continue;
    const category = CORE_CATEGORIES.includes(item.category) ? item.category : CORE_CATEGORIES[0];
    const rawIndex = Number(item.index);
    const index = Number.isInteger(rawIndex) ? rawIndex : null;
    if (action === 'update' && (index === null || index < 1 || index > state.coreMemory.length)) continue;
    out.push({ action, category, content: content.slice(0, 40), index });
  }
  return out;
}

function parseCoreOverflow(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fenced ? fenced[1] : raw;
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start === -1 || end === -1 || end < start) return null;
  let parsed;
  try {
    parsed = JSON.parse(body.slice(start, end + 1));
  } catch (_) {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const action = String(parsed.action || '').trim();
  const index = Number(parsed.index);
  if (!Number.isInteger(index) || index < 1 || index > state.coreMemory.length) return null;
  if (action === 'merge') {
    const content = String(parsed.content || '').trim();
    if (!content) return null;
    return { action: 'merge', index: index - 1, content: content.slice(0, 500) };
  }
  if (action === 'evict') return { action: 'evict', index: index - 1 };
  return null;
}

// When the core memory is full, let the model choose between folding the new
// item into a similar existing entry or evicting the least useful one. The
// choice is based purely on content. If the model fails to produce a valid
// decision, keep asking until it does; never fall back to deterministic deletion.
async function decideCoreOverflow(newItem) {
  const list = state.coreMemory
    .map((m, i) => `${i + 1}. [${m.category}] ${m.content}`)
    .join('\n');
  const prompt = `核心记忆已满 ${CORE_MEMORY_MAX} 条，现在需要新增下面这一条。请在“合并”和“淘汰”之间选择一种处理方式。

新增条目：[${newItem.category}] ${newItem.content}

现有核心记忆：
${list}

规则：
1. 完全根据内容本身的重要性判断，不要考虑日期、先后顺序或新旧。
2. 若现有某条与新增内容相似、可以补充合并，输出 {"action":"merge","index":序号,"content":"合并后的内容（不超过500字）"}。
3. 否则选出内容上最不重要、最可丢弃的一条，输出 {"action":"evict","index":序号}。
4. 只输出 JSON 对象，不要任何解释。`;

  // Retry a few times if the model returns something unparsable, but never loop
  // forever: a persistently failing API must not hang the extraction pipeline.
  const MAX_ATTEMPTS = 5;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const payload = { model: state.api.chat_model_name, messages: [{ role: 'user', content: prompt }], thinking: { type: 'disabled' } };
    try {
      const res = await apiPost(state.api.chat_api_url, state.api.deepseek_api_key, payload, 60000);
      if (res.ok) {
        const text = JSON.parse(res.text).choices[0].message.content;
        const decision = parseCoreOverflow(text);
        if (decision) return decision;
        logStatus('核心记忆', '超限判定结果无法解析，重新判定…');
      } else {
        logStatus('核心记忆', `超限判定失败 HTTP ${res.status}，重新判定…`);
      }
    } catch (e) {
      logStatus('核心记忆', `超限判定异常: ${e.message}，重新判定…`);
    }
    await new Promise((resolve) => setTimeout(resolve, 800));
  }
  logStatus('核心记忆', '超限判定多次失败，跳过本条新增。');
  return null;
}

async function applyCoreSuggestions(suggestions, dateStr) {
  if (!suggestions.length) return 0;
  let changed = 0;

  // Apply updates first. Updates never change the list length, so the 1-based
  // indexes captured when the suggestions were parsed stay valid; if additions
  // were processed first, an eviction could shift every later index.
  for (const s of suggestions) {
    if (s.action !== 'update') continue;
    const target = state.coreMemory[s.index - 1];
    if (!target) continue;
    target.content = s.content;
    target.category = s.category;
    if (!target.source_date) target.source_date = dateStr;
    changed += 1;
  }

  // Then apply additions. Each addition resolves its own eviction index against
  // the live list, so it can never point at the wrong entry.
  for (const s of suggestions) {
    if (s.action !== 'add') continue;
    const duplicate = state.coreMemory.some((m) => m.content.trim() === s.content);
    if (duplicate) continue;

    const entry = {
      id: nextCoreId(),
      category: s.category,
      content: s.content,
      source_date: dateStr,
    };

    // Under the cap: just append.
    if (state.coreMemory.length < CORE_MEMORY_MAX) {
      state.coreMemory.push(entry);
      changed += 1;
      continue;
    }

    // At the cap: ask the model to merge into a similar entry or evict one.
    const decision = await decideCoreOverflow(entry);
    if (!decision) continue;
    if (decision.action === 'merge') {
      const target = state.coreMemory[decision.index];
      if (target) {
        target.content = decision.content;
        if (!target.source_date) target.source_date = dateStr;
        changed += 1;
        continue;
      }
    }

    const evictIndex = decision.index;
    if (evictIndex >= 0 && evictIndex < state.coreMemory.length) {
      state.coreMemory.splice(evictIndex, 1);
    }
    state.coreMemory.push(entry);
    changed += 1;
  }
  if (changed) await persistCoreMemory();
  return changed;
}

const coreGenerationInFlight = new Map();

export async function generateCoreMemoryForPastDay(dateStr, filePath, options = {}) {
  // Serialise extraction per date so concurrent startup/visibility scans cannot
  // both apply the same batch and double-write the core memory.
  const key = `${dateStr}\u0001${options.force ? '1' : '0'}`;
  if (coreGenerationInFlight.has(key)) {
    return coreGenerationInFlight.get(key);
  }
  const task = generateCoreMemoryForPastDayInner(dateStr, filePath, options);
  coreGenerationInFlight.set(key, task);
  try {
    return await task;
  } finally {
    coreGenerationInFlight.delete(key);
  }
}

async function generateCoreMemoryForPastDayInner(dateStr, filePath, { force = false } = {}) {
  if (!force && state.coreMemoryProgress.includes(dateStr)) {
    logStatus('核心记忆', `${dateStr} 已提炼过，跳过。`);
    return 0;
  }
  const past = await readJSON(filePath, []);
  const msgs = messagesForDate(past, dateStr);
  if (msgs.length < 1) {
    logStatus('核心记忆', `${dateStr} 没有对话，跳过提炼。`);
    if (!state.coreMemoryProgress.includes(dateStr)) {
      state.coreMemoryProgress.push(dateStr);
      await persistCoreProgress();
    }
    return 0;
  }

  const lines = msgs.map((m) => `${m.role === 'user' ? '用户' : 'AI'}：${String(m.content)}`);
  const dialogText = lines.join('\n');

  const existing = state.coreMemory.length
    ? state.coreMemory
        .map((m, i) => `${i + 1}. [${m.category}] ${m.content}`)
        .join('\n')
    : '（暂无）';

  const prompt = `请分析下面这段对话，提炼值得长期记住的核心记忆。
可记录的类型只有以下六类：${CORE_CATEGORIES.join('、')}。
其中「行为约束」指用户对 AI 提出的长期行为要求、禁忌或相处规则。

现有核心记忆：
${existing}

今日对话（${dateStr}）：
${dialogText}

处理规则：
1. 只在出现稳定、长期有效的信息时才记录，一次性的琐事不记。
1.1 用户对 AI 的行为要求、禁忌、相处规则一律归入「行为约束」，不要归入「重要约定」。
2. 每条内容精炼到 20 字以内，去掉铺垫、情绪和修辞。
3. 若与现有某条等价，不要输出。
4. 若补充或修正现有某条，用 action 为 update 并给出它的序号。
5. 若是全新的信息，用 action 为 add。
6. 没有值得记录的内容就输出空数组。

只输出 JSON 数组，不要任何解释，格式：
[{"action":"add","category":"喜好","content":"喜欢喝黑咖啡"}]`;

  const payload = { model: state.api.chat_model_name, messages: [{ role: 'user', content: prompt }], thinking: { type: 'disabled' } };
  try {
    const res = await apiPost(state.api.chat_api_url, state.api.deepseek_api_key, payload, 60000);
    if (!res.ok) {
      logStatus('核心记忆', `API 报错 HTTP ${res.status}`);
      if (bootStrict) throw new Error(`API HTTP ${res.status}`);
      return 0;
    }
    const text = JSON.parse(res.text).choices[0].message.content;
    const suggestions = parseCoreSuggestions(text);
    const changed = await applyCoreSuggestions(suggestions, dateStr);
    if (changed) {
      logStatus('核心记忆', `${dateStr} 新增或更新 ${changed} 条，当前共 ${state.coreMemory.length} 条。`);
    } else {
      logStatus('核心记忆', `${dateStr} 没有需要记录的新内容。`);
    }
    if (!state.coreMemoryProgress.includes(dateStr)) {
      state.coreMemoryProgress.push(dateStr);
      await persistCoreProgress();
    }
    return changed;
  } catch (e) {
    logStatus('核心记忆', `异常: ${e.message}`);
    if (bootStrict) throw e;
    return 0;
  }
}

export async function loadCurrentDayHistory() {
  const today = todayStr();
  const filePath = dailyFile(today);
  const yFile = dailyFile(yesterdayStr());

  const res = await readJSONSafe(filePath);

  if (res.status === 'missing') {
    logStatus('跨天/启动', `今日文件不存在 (${filePath})，开始创建。`);
    const history = [{ role: 'system', content: state.systemPromptBase, time: formattedTime() }];

    const yHistory = await readJSON(yFile, []);
    const yMsgs = yHistory.filter((m) => m.role === 'user' || m.role === 'assistant');
    const carryOver = yMsgs.slice(-CARRY_OVER_MESSAGES).map((m) => ({ ...m, carry: true }));
    if (carryOver.length) {
      logStatus('跨天/启动', `从昨天结转了 ${carryOver.length} 条对话作为前情提要。`);
      history.push(...carryOver);
    }
    if (yHistory.length) {
      await generateLogForPastDay(yesterdayStr(), yFile);
      await generateCoreMemoryForPastDay(yesterdayStr(), yFile);
    }
    await writeJSON(filePath, history);
    state.activeDay = today;
    return history;
  }

  if (res.status === 'recovered') {
    logStatus('跨天/启动', `今日记录末尾不完整，已截断恢复到 ${(res.data || []).length} 条并重写文件。`);
  }

  if (res.status === 'corrupt' || !Array.isArray(res.data)) {
    logStatus('跨天/启动', `今日记录无法解析，转存为 .corrupt 备份后新建。`);
    try {
      const raw = await readText(filePath);
      if (raw) {
        await writeTextAtomic(`${filePath}.corrupt-${Date.now()}`, raw);
      }
    } catch (_) {
      /* backup is best effort */
    }
    const history = [{ role: 'system', content: state.systemPromptBase, time: formattedTime() }];
    await writeJSON(filePath, history);
    state.activeDay = today;
    return history;
  }

  const history = res.data;
  let systemExists = false;
  for (const item of history) {
    if (!item.id) item.id = genId();
    if (item.role === 'system') {
      item.content = state.systemPromptBase;
      systemExists = true;
      break;
    }
  }
  if (!systemExists) {
    history.unshift({ role: 'system', content: state.systemPromptBase, time: formattedTime() });
  }
  await writeJSON(filePath, history);
  logStatus('跨天/启动', `成功加载今日记录，当前上下文条数：${history.length}`);
  state.activeDay = today;
  return history;
}

export async function persistHistory() {
  // Always write back to the day the in-memory history actually belongs to, so
  // a reply that lands just after midnight cannot spill into the next day's file.
  const day = state.activeDay || todayStr();
  await writeJSON(dailyFile(day), state.chatHistory);
}

function messageImagePath(item) {
  if (!item) return '';
  if (item.image) return item.image;
  const content = String(item.content || '');
  if (content.startsWith('[图片:')) {
    return content.replace('[图片:', '').replace(']', '');
  }
  return '';
}

async function removeMessageImages(items) {
  for (const item of items) {
    const path = messageImagePath(item);
    if (!path) continue;
    try {
      await deleteFile(path);
    } catch (_) {
      /* orphan cleanup is best effort */
    }
  }
}

export async function deleteMessageByIndex(index) {
  const item = state.chatHistory[index];
  if (!item || item.role === 'system') return null;
  state.chatHistory.splice(index, 1);
  await persistHistory();
  await removeMessageImages([item]);
  logStatus('记忆模块', `删除第 ${index} 条消息 [${item.role}]：${String(item.content).slice(0, 16)}...`);
  return item;
}

export async function recallMessageByIndex(index) {
  const item = state.chatHistory[index];
  if (!item || item.role !== 'user') return null;
  const next = state.chatHistory[index + 1];
  const count = next && next.role === 'assistant' ? 2 : 1;
  const removed = state.chatHistory.slice(index, index + count);
  state.chatHistory.splice(index, count);
  await persistHistory();
  await removeMessageImages(removed);
  logStatus('记忆模块', `撤回用户消息（含 ${count - 1} 条回复）。`);
  return { text: item.content, image: item.image || '' };
}

const needsEmbedding = (item) =>
  item &&
  (item.role === 'user' || item.role === 'assistant') &&
  typeof item.content === 'string' &&
  !item.content.startsWith('[图片:') &&
  !item.content.startsWith('[发送了一张图片]') &&
  (!Array.isArray(item.embedding) || item.embedding.length === 0);

export async function appendMessage(role, content, imagePath = null, extras = {}) {
  if (!content || !content.trim()) return null;
  const item = { id: genId(), role, content, time: formattedTime() };
  if (imagePath) item.image = imagePath;
  if (extras.quote) item.quote = extras.quote;
  if (extras.pending) item.pending = true;
  logStatus('记忆模块', `追加消息 [${role}]: ${content.slice(0, 20)}...`);

  state.chatHistory.push(item);
  await persistHistory();

  if (!extras.pending && needsEmbedding(item)) {
    try {
      const emb = await getEmbedding(content);
      if (emb && emb.length) {
        item.embedding = emb;
        await persistHistory();
      }
    } catch (e) {
      logStatus('向量计算', `补写向量失败，留待下次启动修复: ${e.message}`);
    }
  }
  return item;
}

export async function commitPendingMessages(items) {
  if (!Array.isArray(items) || !items.length) return 0;
  let n = 0;
  for (const item of items) {
    if (!item) continue;
    if (item.pending) {
      delete item.pending;
      n += 1;
    }
  }
  if (n) await persistHistory();
  return n;
}

export async function repairMissingEmbeddings() {
  const live = state.chatHistory;
  if (!Array.isArray(live) || !live.length) return 0;

  const targets = live.filter(needsEmbedding);
  if (!targets.length) return 0;

  logStatus('记忆修复', `发现 ${targets.length} 条消息缺少向量，开始补写...`);
  let fixed = 0;
  for (const item of targets) {
    if (state.chatHistory !== live) break;
    if (item.pending) continue;
    if (!item.content || !item.content.trim()) {
      item.embedding = [];
      continue;
    }
    try {
      const emb = await getEmbedding(item.content);
      if (emb && emb.length) {
        item.embedding = emb;
        fixed += 1;
        await persistHistory();
      }
    } catch (e) {
      logStatus('记忆修复', `补写中断: ${e.message}`);
      if (bootStrict) throw e;
      break;
    }
  }

  if (fixed) logStatus('记忆修复', `已补写 ${fixed} 条向量。`);
  return fixed;
}

// Fill embeddings for runtime-log summaries once, at startup, and persist them.
// Retrieval can then compare against existing vectors instead of hitting the
// embedding API for every log on every [LOG] turn (which stalled replies when
// many logs were missing vectors). A broken embedding service aborts the pass
// after the first failure so it never turns into a long request storm.
export async function repairRuntimeLogEmbeddings() {
  const logs = state.runtimeLogs;
  if (!Array.isArray(logs) || !logs.length) return 0;
  const targets = logs.filter(
    (log) => log && typeof log.summary === 'string' && log.summary.trim() && (!Array.isArray(log.embedding) || !log.embedding.length),
  );
  if (!targets.length) return 0;

  logStatus('记忆修复', `发现 ${targets.length} 篇日志缺少向量，开始补写...`);
  let fixed = 0;
  for (const log of targets) {
    try {
      const emb = await requestEmbedding(log.summary);
      if (emb && emb.length) {
        log.embedding = emb;
        fixed += 1;
      }
    } catch (e) {
      logStatus('记忆修复', `日志向量补写失败: ${e.message}`);
      continue;
    }
  }
  if (fixed) {
    try {
      await writeJSONAtomic(RUNTIME_LOG_FILE, state.runtimeLogs);
    } catch (_) {
      /* persistence is best effort; vectors still live in memory this session */
    }
    logStatus('记忆修复', `已补写 ${fixed} 篇日志向量。`);
  }
  return fixed;
}

export async function semanticSearchInRange(query, startTime, endTime, topK = 10, threshold = 0.3, queryVecOverride = null) {
  logStatus('日志检索', `开始检索区间 [${startTime} ~ ${endTime}] 关键词: ${query}`);
  if (!query || !query.trim()) return [];
  // Reuse the log-level query vector when the caller already computed it, so a
  // single [LOG] turn does not pay for two separate embedding requests.
  const queryVec = queryVecOverride && queryVecOverride.length ? queryVecOverride : await getEmbedding(query);
  if (!queryVec.length) return [];

  const searchDate = startTime.slice(0, 10);
  // Today's live messages live in state.chatHistory; a past range must read that
  // day's own history file. The previous code referenced an undefined
  // `searchHistory`, which threw a ReferenceError on every past-day hit and got
  // swallowed into the generic "日志调不出来" fallback (with no error code).
  let combined;
  if (searchDate === todayStr()) {
    combined = state.chatHistory;
  } else {
    combined = await readJSON(dailyFile(searchDate), []);
    if (!Array.isArray(combined)) combined = [];
  }
  const seen = new Set();
  const candidates = [];

  for (const item of combined) {
    if (item.role !== 'user' && item.role !== 'assistant') continue;
    const t = item.time || '';
    if (!(startTime <= t && t <= endTime)) continue;
    // Deduplicate by stable message id so two genuinely identical messages in
    // the same second are both kept.
    const id = item.id != null ? `id:${item.id}` : `${t}_${item.content}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const vec = item.embedding;
    if (!vec || !vec.length) continue;
    const sim = cosine(vec, queryVec);
    candidates.push({ item, sim });
  }

  candidates.sort((a, b) => b.sim - a.sim);
  const res = candidates.slice(0, topK).filter((c) => c.sim >= threshold).map((c) => c.item);
  logStatus('日志检索', `命中 ${res.length} 条原话。`);
  return res;
}

let scanInFlight = false;

export async function scanAndFillMissingLogs() {
  // A full scan must never run twice at once (startup + visibility + day switch
  // can all fire together); the per-date guards below also protect each step.
  if (scanInFlight) return;
  scanInFlight = true;
  try {
    logStatus('日志检测', '开始扫描是否有遗漏未写的日志...');
    const today = todayStr();
    const names = await listDir(MEMORY_DIR);
    for (const filename of names) {
      if (!filename.startsWith('chat_history_') || !filename.endsWith('.json')) continue;
      const dateStr = filename.replace('chat_history_', '').replace('.json', '');
      if (dateStr === today) continue;
      if (!hasLogForDate(dateStr)) {
        logStatus('日志检测', `发现 ${dateStr} 的日志缺失，正在补写...`);
        await generateLogForPastDay(dateStr, `${MEMORY_DIR}/${filename}`);
      }
      if (!state.coreMemoryProgress.includes(dateStr)) {
        logStatus('日志检测', `发现 ${dateStr} 的核心记忆未提炼，正在补写...`);
        await generateCoreMemoryForPastDay(dateStr, `${MEMORY_DIR}/${filename}`);
      }
    }
  } finally {
    scanInFlight = false;
  }
}

// ── 聊天气泡报错通道 ──────────────────────────────────────────────
// 回忆/整合过程中若真的出错，把原因以系统气泡实时抛到聊天框，让用户看得见；
// 正常流程不输出，避免刷屏。
let memoErrorSink = null;
export function setMemoErrorSink(fn) {
  memoErrorSink = typeof fn === 'function' ? fn : null;
}
function reportMemoError(label, detail) {
  if (!memoErrorSink) return;
  try {
    memoErrorSink(detail == null ? label : `${label}：${detail}`);
  } catch (_) {
    /* 报错气泡绝不能影响主流程 */
  }
}

// 全量兜底：日志摘要偏宽泛，细节不一定写进去。日志层没命中时，直接遍历全部
// 聊天记录（今天 state.chatHistory + 所有 chat_history_*.json）做语义匹配。
// 收紧到 top5、地板 0.3，只带进确实相近的原话，避免无关内容混入。
async function semanticSearchAllHistory(query, queryVecOverride = null, topK = 5, floor = 0.3) {
  const queryVec = queryVecOverride && queryVecOverride.length ? queryVecOverride : await getEmbedding(query);
  if (!Array.isArray(queryVec) || !queryVec.length) {
    reportMemoError('回忆出错', '查询向量为空，已跳过全量聊天记录兜底');
    return [];
  }
  const seen = new Set();
  const candidates = [];
  const addAll = (items) => {
    if (!Array.isArray(items)) return;
    for (const item of items) {
      if (!item || (item.role !== 'user' && item.role !== 'assistant')) continue;
      const vec = item.embedding;
      if (!Array.isArray(vec) || !vec.length) continue;
      const id = item.id != null ? `id:${item.id}` : `${item.time}_${item.role}_${item.content}`;
      if (seen.has(id)) continue;
      seen.add(id);
      candidates.push({ item, sim: cosine(vec, queryVec) });
    }
  };
  addAll(state.chatHistory);
  let names = [];
  try {
    names = await listDir(MEMORY_DIR);
  } catch (_) {
    names = [];
  }
  const today = todayStr();
  for (const filename of names) {
    if (!filename.startsWith('chat_history_') || !filename.endsWith('.json')) continue;
    const dateStr = filename.replace('chat_history_', '').replace('.json', '');
    if (dateStr === today) continue; // 今天的已在 state.chatHistory 里
    const data = await readJSON(dailyFile(dateStr), []);
    addAll(data);
  }
  candidates.sort((a, b) => b.sim - a.sim);
  return candidates.slice(0, topK).filter((c) => c.sim >= floor).map((c) => c.item);
}

function formatAllHistoryHits(items) {
  const parts = ['【日志未命中 · 直接遍历全部聊天记录的语义匹配结果】'];
  for (const item of items) {
    const role = item.role === 'user' ? '用户' : '你';
    parts.push(`  [${item.time || ''}] ${role}：${item.content}`);
  }
  return parts.join('\n');
}

export async function searchRuntimeLog(query) {
  logStatus('AI工具', `收到 [LOG] 指令，查询词: ${query}`);
  query = (query || '').trim();
  if (!query) return '查询内容为空。';
  if (!state.runtimeLogs.length) {
    // 连日志都没有时也走全量聊天记录兜底，避免明明聊过却说想不起来。
    const extra = await semanticSearchAllHistory(query);
    return extra.length ? formatAllHistoryHits(extra) : '运行日志中暂无记录。';
  }

  let hits = [];
  let queryVec = null;
  const dateHit = query.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (dateHit) {
    const y = Number(dateHit[1]);
    const m = Number(dateHit[2]);
    const d = Number(dateHit[3]);
    const start = new Date(y, m - 1, d);
    const end = new Date(y, m - 1, d + 1);
    end.setSeconds(end.getSeconds() - 1);
    const ds = formattedTimeOf(start);
    const de = formattedTimeOf(end);
    hits = state.runtimeLogs.filter((log) => !(log.end_time < ds || log.start_time > de)).slice(0, 2);
    if (hits.length) {
      logStatus('AI工具', `日期检索命中 ${hits.length} 篇。`);
    }
  }

  // Semantic (vector) search first. A broken/absent vector service is a real
  // error the user must see, so surface it instead of silently falling back.
  // Log vectors are filled at startup by repairRuntimeLogEmbeddings, so this
  // path only does math here and never blocks the reply on extra embedding calls.
  if (!hits.length) {
    try {
      queryVec = await requestEmbedding(query);
    } catch (e) {
      logStatus('日志检索', `向量检索失败: ${e.message}`);
      reportMemoError('向量检索失败', e.message);
      const err = new Error(`日志向量检索失败：${e.message}（请检查 API 设置里的向量配置）`);
      err.userFacing = true;
      throw err;
    }
    if (queryVec && queryVec.length) {
      const scored = [];
      for (const log of state.runtimeLogs) {
        const logVec = log.embedding;
        if (!Array.isArray(logVec) || !logVec.length) continue;
        scored.push({ log, sim: cosine(queryVec, logVec) });
      }
      scored.sort((a, b) => b.sim - a.sim);
      const top = scored.slice(0, 3).map((s) => s.sim.toFixed(3)).join(', ');
      logStatus('日志检索', `向量候选 ${scored.length} 篇，top sim: ${top || '无'}`);
      // Only logs that clear the relevance line count as a memory hit; below the
      // line we either report "not found" or surface a real indexing problem.
      // 收紧命中：只取与最佳结果相差 5% 以内的日子，并配一个更高的地板，
      // 避免只有泛泛相关、实则无关的记忆混进回忆。
      const best = scored.length ? scored[0].sim : 0;
      const floor = 0.2;
      const picked = scored.filter((s) => s.sim >= floor && s.sim >= best * 0.95);
      hits = picked.slice(0, 2).map((s) => s.log);
      if (hits.length) logStatus('AI工具', `语义检索命中 ${hits.length} 篇（best ${best.toFixed(3)}）。`);
    }
  }

  if (!hits.length) {
    // 日志摘要偏宽泛，细节可能没写进去：日志层没命中时，退化为遍历全部聊天记录
    // 做语义匹配，把聊到过、但日志摘要没记的细节也捞出来。
    const extra = await semanticSearchAllHistory(query, queryVec);
    if (extra.length) {
      return formatAllHistoryHits(extra);
    }
    // 连全量聊天记录都找不到：若仍有日志缺向量，说明索引不全，提示一下。
    const missingVec = state.runtimeLogs.filter(
      (log) => log && typeof log.summary === 'string' && log.summary.trim() && (!Array.isArray(log.embedding) || !log.embedding.length),
    ).length;
    if (missingVec > 0) {
      const err = new Error(`${missingVec} 篇日志还没有向量（可能是向量服务补写失败），暂时无法做语义检索`);
      err.userFacing = true;
      reportMemoError('回忆出错', err.message);
      throw err;
    }
    return '运行日志和全部聊天记录中都没有找到相关内容。';
  }

  const parts = [];
  for (const log of hits) {
    parts.push(`【日志 · ${log.start_time.slice(0, 10)} 至 ${log.end_time.slice(0, 10)}】`);
    parts.push(`摘要：${log.summary}`);
    parts.push('时段内原始对话：');
    const detailed = await semanticSearchInRange(query, log.start_time, log.end_time, 6, 0.3, queryVec);
    if (detailed.length) {
      for (const item of detailed) {
        const role = item.role === 'user' ? '用户' : '你';
        parts.push(`  [${item.time}] ${role}：${item.content}`);
      }
    } else {
      parts.push('  （无详细记录）');
    }
    parts.push('');
  }
  return parts.join('\n');
}

function formattedTimeOf(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export async function deepseekSearch(query) {
  logStatus('AI工具', `收到 [SEARCH] 指令，联网搜索: ${query}`);
  try {
    const res = await apiPost(
      'https://api.deepseek.com/v1/tools/search',
      state.api.deepseek_api_key,
      { query, count: 3, need_content: true },
      15000,
    );
    if (res.ok) {
      const results = JSON.parse(res.text).results || [];
      logStatus('AI工具', `搜索成功，返回 ${results.length} 条结果。`);
      return results.length
        ? results.map((r) => `- ${r.title || ''}: ${r.content || ''}`).join('\n')
        : '无搜索结果。';
    }
    return '搜索接口报错。';
  } catch (e) {
    return `搜索失败: ${e.message}`;
  }
}

export function buildPrompt() {
  logStatus('Prompt构建', '开始拼装上下文...');
  const parts = [state.systemPromptBase];
  const core = coreMemoryPrompt();
  if (core) {
    parts.push(core);
    parts.push('');
  }
  if (state.runtimeLogs.length) {
    parts.push('【运行日志 · 目录】');
    parts.push('以下为近期日志摘要。如需调取某段时间的详细记录，请使用 [LOG: 关键词或日期]。');
    const recentLogs = [...state.runtimeLogs].sort((a, b) => {
      const ka = logDateKey(a);
      const kb = logDateKey(b);
      if (ka === kb) return 0;
      return ka < kb ? -1 : 1;
    });
    for (const log of recentLogs.slice(-7)) {
      parts.push(`- [${log.start_time.slice(0, 10)} 至 ${log.end_time.slice(0, 10)}] ${log.summary}`);
    }
    parts.push('');
  }
  parts.push('【说明】以下是本次对话的上下文记录');
  const transcript = state.chatHistory.filter((item) => item && item.role !== 'system');
  while (transcript.length && transcript[transcript.length - 1].role === 'user') {
    transcript.pop();
  }
  for (const item of transcript) {
    const clean = stripEmbedding(item);
    const role = clean.role === 'user' ? '用户' : '你';
    const q = clean.quote
      ? `（引用${clean.quote.role === 'user' ? '用户' : '你'}之前的话：「${clean.quote.content}」）`
      : '';
    parts.push(`[${clean.time}] ${role}：${q}${clean.content}`);
  }
  const full = parts.join('\n');
  logStatus('Prompt构建', `拼装完毕，上下文总字数约: ${full.length} 字。`);
  return full;
}

// A directive may use an ASCII or full-width colon and either bracket style, and
// may appear anywhere in the reply (models often prefix it with a sentence or a
// stray newline). Returns the trimmed argument, or null when it is absent.
function matchDirective(reply, name) {
  if (!reply) return null;
  const m = String(reply).match(new RegExp(`[\\[【]${name}[：:]\\s*([\\s\\S]*?)[\\]】]`));
  return m ? m[1].trim() : null;
}

// Remove any tool directives the model may have left in a user-facing reply.
// Spans newlines (matching matchDirective) so a multi-line directive is fully
// removed instead of leaving a stray "]" behind.
function stripDirectives(reply) {
  return String(reply == null ? '' : reply)
    .replace(/[\[【]SEARCH[：:][\s\S]*?[\]】]/g, '')
    .replace(/[\[【]LOG[：:][\s\S]*?[\]】]/g, '')
    .replace(/[\[【]CORE_DEL[：:][\s\S]*?[\]】]/g, '')
    .trim();
}

// True when askLogic returned one of its transport-failure strings instead of a
// real answer. Callers use this to keep work staged so it can be retried.
export function isRequestFailure(reply) {
  const s = String(reply || '');
  return s.startsWith('[请求失败]') || s.startsWith('抱歉，网络出了点问题');
}

export async function askLogic(userInput, imageBase64 = null, imagePath = null, quote = null, opts = {}) {
  logStatus('AI核心', `开始处理用户请求: ${String(userInput).slice(0, 20)}...`);
  if (!opts.skipAppend) {
    state.lastUserMessage = await appendMessage('user', opts.appendContent ?? userInput, imagePath, {
      quote,
      pending: opts.pending,
    });
  }
  const systemPrompt = buildPrompt();

  // Accept a batch of images (segmented send can stage several at once) while
  // still honouring the single-image argument used by the classic flow.
  const images = Array.isArray(opts.images) && opts.images.length
    ? opts.images.filter((img) => img && img.base64)
    : (imageBase64 ? [{ base64: imageBase64, path: imagePath }] : []);

  const userContent = images.length
    ? [
        { type: 'text', text: userInput },
        ...images.map((img) => ({ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${img.base64}` } })),
      ]
    : userInput;

  const payload = {
    model: state.api.chat_model_name,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userContent },
    ],
    thinking: { type: 'disabled' },
  };

  let reply;
  try {
    logStatus('AI核心', '发送 API 请求至 DeepSeek...');
    const res = await apiPost(state.api.chat_api_url, state.api.deepseek_api_key, payload, 40000);
    if (res.ok) {
      const json = JSON.parse(res.text);
      const usage = json.usage || {};
      logStatus('API状态', `请求成功！Token统计 | 命中缓存: ${usage.prompt_cache_hit_tokens || 0} | 未命中: ${usage.prompt_cache_miss_tokens || 0}`);
      reply = json.choices[0].message.content;
    } else {
      logStatus('AI核心', `HTTP 报错: ${res.status}`);
      return `[请求失败] HTTP ${res.status}: ${res.text}`;
    }
  } catch (e) {
    logStatus('AI核心', `请求异常: ${e.message}`);
    return `抱歉，网络出了点问题：${e.message}`;
  }

  const searchQuery = matchDirective(reply, 'SEARCH');
  if (searchQuery !== null) {
    try {
      const searchResults = await deepseekSearch(searchQuery);
      const ctx = `【你在后台查到的实时资料，用户完全看不见，只能听到你自然说出的话】：\n${searchResults}\n\n把这些资料当作你本来就知道的信息，自然融进回答里，直接回应话题即可。不要汇报"查到了什么"，不要罗列标题、来源网站、发布方或检索过程，也不要让用户察觉你联网查过。`;
      logStatus('AI核心', '搜索完毕，请求 AI 整合结果...');
      const r = await followUp(withContext(payload, ctx));
      reply = r.ok ? r.text : await explainFailure(r.error, '抱歉，刚才网络断开了一下，没查到。');
    } catch (e) {
      logStatus('AI核心', `搜索整合失败: ${e.message}`);
      reply = await explainFailure(e.message, '抱歉，刚才网络断开了一下，没查到。');
    }
  } else {
    const logQuery = matchDirective(reply, 'LOG');
    if (logQuery !== null) {
      try {
        const logResults = await searchRuntimeLog(logQuery);
        const ctx = `系统已根据用户话题调取到以下过往记录（这段调取过程用户是看不见的）。请把这些内容当作你本来就知道的事，自然地融进回答里，直接回应话题；不要向用户提及你查了日志、记忆或检索，也不要罗列来源或复述过程。\n${logResults}`;
        logStatus('AI核心', '日志调取完毕，请求 AI 整合结果...');
        const r = await followUp(withContext(payload, ctx));
        reply = r.ok ? r.text : await explainFailure(r.error, '唔...日志好像调不出来了。');
      } catch (e) {
        logStatus('AI核心', `日志整合失败: ${e.message}`);
        reportMemoError('回忆出错', e.message);
        reply = await explainFailure(e.message, '唔...日志好像调不出来了。');
      }
    }
  }

  const coreDelNum = matchDirective(reply, 'CORE_DEL');
  if (coreDelNum !== null) {
    const num = coreDelNum;
    try {
      const removed = await deleteCoreMemoryByNumber(num);
      const status = removed
        ? `系统已删除第 ${num} 条核心记忆：[${removed.category}] ${removed.content}`
        : `系统提示：序号 ${num} 不存在，当前共有 ${state.coreMemory.length} 条核心记忆。`;
      logStatus('AI核心', '核心记忆删除完毕，请求 AI 整合结果...');
      const r = await followUp(withContext(payload, `${status}\n请用一句话告知用户处理结果。`));
      reply = r.ok ? r.text : removed ? '已经删掉了。' : '没有找到这一条。';
    } catch (e) {
      logStatus('AI核心', `核心记忆删除失败: ${e.message}`);
      reply = '删除的时候出了点问题。';
    }
  }

  reply = stripDirectives(reply);
  // A reply that was nothing but a tool directive (or got stripped down to
  // nothing) must never leave the user staring at an empty turn. Surface a plain
  // line so the assistant always says something visible.
  if (!reply) reply = '唔...这次没整理出内容，再说一次好吗？';

  if (!isRequestFailure(reply)) {
    state.lastAssistantMessage = await appendMessage('assistant', reply);
    logStatus('AI核心', `处理完成，返回内容: ${reply.slice(0, 20)}...`);
  }
  return reply;
}

// Rebuild the request as a single system message (base prompt + injected context)
// followed by the original user turn. Ending on a user message and never putting a
// system message after an assistant reply keeps the request valid for strict
// OpenAI-compatible gateways, which reject a trailing/second system with HTTP 400.
function withContext(payload, contextText) {
  return {
    ...payload,
    messages: [
      { role: 'system', content: `${integrationSystemBase()}\n\n${contextText}` },
      ...payload.messages.slice(1),
    ],
  };
}

// 整合阶段专用的系统提示：只保留人设 + 风格限制（“重要限制”段），丢掉运行日志/
// 核心记忆的工具规则。否则模型拿到资料后还会再吐一条 [LOG]/[SEARCH] 指令，随后
// 被 stripDirectives 清空成空回复，表现为“AI 什么都不说”。
function integrationSystemBase() {
  const persona = normalizePersona(state.persona || DEFAULT_PERSONA) || DEFAULT_PERSONA;
  // “重要限制”段里的第 3 条其实也是在教模型输出 [SEARCH] 指令，整合阶段要一并去掉，
  // 只留下“禁止问句结尾 / 禁止括号和 Markdown”这类风格约束。
  const style = String(PROMPT_RULES)
    .split('【运行日志·记忆规则】')[0]
    .split('\n')
    .filter((line) => !line.includes('[SEARCH'))
    .join('\n');
  return `${persona}${style}\n你现在已经拿到所需资料，直接用自然语言回应；严禁再输出任何 [SEARCH]、[LOG]、[CORE_DEL] 指令。`;
}

// Hand the real failure reason to the model in a small, neutral request so it can
// explain what happened in its own voice; falls back to a plain line only if even
// this request fails (e.g. the chat API itself is unreachable).
async function explainFailure(errorText, fallbackText) {
  // Use the bare persona, NOT systemPromptBase: the base prompt teaches the
  // [SEARCH]/[LOG]/[CORE_DEL] directives, and a model told to "explain the
  // error" will sometimes reply with one of those directives instead. That
  // directive then gets stripped in askLogic, leaving an empty turn that looks
  // like the assistant silently froze.
  const persona = normalizePersona(state.persona || DEFAULT_PERSONA) || DEFAULT_PERSONA;
  const payload = {
    model: state.api.chat_model_name,
    messages: [
      { role: 'system', content: persona },
      {
        role: 'user',
        content: `系统提示：刚才尝试调取过往记忆时接口出错（${errorText}）。请用你平时的语气，简短、如实地告诉用户这次没调出来、大概是什么问题；不要编造任何记忆内容，也不要声称记得具体细节。直接说话即可，不要输出任何 [SEARCH]、[LOG]、[CORE_DEL] 之类的指令。`,
      },
    ],
    thinking: { type: 'disabled' },
  };
  const r = await followUp(payload);
  if (!r.ok) return fallbackText;
  return stripDirectives(r.text) || fallbackText;
}

async function followUp(payload) {
  try {
    const res = await apiPost(state.api.chat_api_url, state.api.deepseek_api_key, payload, 40000);
    if (!res.ok) {
      logStatus('AI核心', `整合请求失败 HTTP ${res.status}: ${String(res.text).slice(0, 300)}`);
      return { ok: false, error: `HTTP ${res.status}` };
    }
    const text = JSON.parse(res.text).choices[0].message.content;
    if (!text || !text.trim()) {
      logStatus('AI核心', '整合请求返回空内容');
      return { ok: false, error: '空响应' };
    }
    return { ok: true, text };
  } catch (e) {
    logStatus('AI核心', `整合请求异常: ${e.message}`);
    return { ok: false, error: `异常 ${e.message}` };
  }
}

