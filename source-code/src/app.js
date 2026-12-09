import {
  MAX_MESSAGES, MEMORY_DIR, DEFAULT_PERSONA, DEFAULT_API_CONFIG, PERSONA_EDITOR_HINT, ONBOARDING_FILE, START_OVER_FILE,
} from './config.js';
import { getFestivalGreeting } from './holidays.js';
import {
  initMemory, state, askLogic,
  scanAndFillMissingLogs, loadCurrentDayHistory, saveApiConfig,
  savePersona, saveAvatars, saveSegmentSend, saveAiNoSegment, saveQuoteEnabled, repairMissingEmbeddings, deleteCoreMemoryAt,
  repairRuntimeLogEmbeddings,
  rewriteCoreMemoryAt, updateCoreMemoryAt, resetSessionState,
  deleteMessageByIndex, recallMessageByIndex, rewriteRuntimeLogAt,
  appendMessage, commitPendingMessages, isRequestFailure, setBootStrict, setMemoErrorSink,
} from './memory.js';
import {
  getImageSrc, writeBase64File, deleteFile, readJSON, writeJSON, readBase64File, wipeAllUserData, isNative,
} from './storage.js';
import {
  logStatus, formattedTime, todayStr, splitLikeHuman,
  fileToBase64, sleep,
} from './utils.js';
import { Keyboard } from '@capacitor/keyboard';
import { registerPlugin } from '@capacitor/core';

const $ = (id) => document.getElementById(id);
const MemoryBackup = registerPlugin('MemoryBackup');
let exportBusy = false;
let importBusy = false;

const dom = {
  app: $('app'),
  messages: $('messages'),
  messagesInner: $('messagesInner'),
  input: $('input'),
  btnSend: $('btnSend'),
  btnImage: $('btnImage'),
  btnTitle: $('btnTitle'),
  settingsSheet: $('settingsSheet'),
  hubShell: $('hubShell'),
  hubHeading: $('hubHeading'),
  btnCloseSettings: $('btnCloseSettings'),
  tabs: $('tabs'),
  logList: $('logList'),
  coreList: $('coreList'),
  historyList: $('historyList'),
  personaEdit: $('personaEdit'),
  toggleSegmentSend: $('toggleSegmentSend'),
  toggleAiNoSegment: $('toggleAiNoSegment'),
  toggleQuoteBubble: $('toggleQuoteBubble'),
  coreEditSheet: $('coreEditSheet'),
  coreEditText: $('coreEditText'),
  coreEditOk: $('coreEditOk'),
  coreEditCancel: $('coreEditCancel'),
  coreActionSheet: $('coreActionSheet'),
  coreActionEdit: $('coreActionEdit'),
  coreActionDelete: $('coreActionDelete'),
  coreActionCancel: $('coreActionCancel'),
  coreManualSheet: $('coreManualSheet'),
  coreManualInput: $('coreManualInput'),
  coreManualSave: $('coreManualSave'),
  coreManualCancel: $('coreManualCancel'),
  startOverScreen: $('startOverScreen'),
  startOverBack: $('startOverBack'),
  btnResetPersona: $('btnResetPersona'),
  btnSavePersona: $('btnSavePersona'),
  aiAvatarPreview: $('aiAvatarPreview'),
  userAvatarPreview: $('userAvatarPreview'),
  aiAvatarName: $('aiAvatarName'),
  userAvatarName: $('userAvatarName'),
  btnPickAiAvatar: $('btnPickAiAvatar'),
  btnPickUserAvatar: $('btnPickUserAvatar'),
  btnClearAvatar: $('btnClearAvatar'),
  btnSaveAvatar: $('btnSaveAvatar'),
  apiDeepseekKey: $('apiDeepseekKey'),
  apiChatUrl: $('apiChatUrl'),
  apiChatModel: $('apiChatModel'),
  apiDashKey: $('apiDashKey'),
  apiEmbUrl: $('apiEmbUrl'),
  apiEmbModel: $('apiEmbModel'),
  btnResetApi: $('btnResetApi'),
  btnSaveApi: $('btnSaveApi'),
  btnExportMemory: $('btnExportMemory'),
  btnImportMemory: $('btnImportMemory'),
  exportStatus: $('exportStatus'),
  importStatus: $('importStatus'),
  fileImage: $('fileImage'),
  pendingImageBar: $('pendingImageBar'),
  pendingImageThumb: $('pendingImageThumb'),
  btnClearPending: $('btnClearPending'),
  toast: $('toast'),
  logDetail: $('logDetail'),
  logDetailTitle: $('logDetailTitle'),
  logDetailSummary: $('logDetailSummary'),
  logDetailBody: $('logDetailBody'),
  btnCloseLogDetail: $('btnCloseLogDetail'),
  bootScreen: $('bootScreen'),
  bootInner: $('bootScreen').querySelector('.boot-inner'),
  introScreen: $('introScreen'),
  introText: $('introText'),
  bootLines: $('bootLines'),
  bootRetry: $('bootRetry'),
  bootError: $('bootError'),
  bootStart: $('bootStart'),
  gate: $('gate'),
  gateTheme: $('gateTheme'),
  gatePersona: $('gatePersona'),
  gatePersonaNext: $('gatePersonaNext'),
  gateAiAvatar: $('gateAiAvatar'),
  gateUserAvatar: $('gateUserAvatar'),
  gateAvatarNext: $('gateAvatarNext'),
  gateAvatarBack: $('gateAvatarBack'),
  gateApiBack: $('gateApiBack'),
  gateApiForm: $('gateApiForm'),
  gateApiKey: $('gateApiKey'),
  gateApiUrl: $('gateApiUrl'),
  gateApiModel: $('gateApiModel'),
  gateEmbKey: $('gateEmbKey'),
  gateEmbUrl: $('gateEmbUrl'),
  gateEmbModel: $('gateEmbModel'),
  gateApiDone: $('gateApiDone'),
  gateAvatarFile: $('gateAvatarFile'),
  actionSheet: $('actionSheet'),
  actionCopy: $('actionCopy'),
  actionQuote: $('actionQuote'),
  actionDelete: $('actionDelete'),
  actionRecall: $('actionRecall'),
  actionCancel: $('actionCancel'),
  quoteBar: $('quoteBar'),
  quoteText: $('quoteText'),
  btnClearQuote: $('btnClearQuote'),
  confirmSheet: $('confirmSheet'),
  confirmText: $('confirmText'),
  confirmOk: $('confirmOk'),
  confirmCancel: $('confirmCancel'),
};

const ui = {
  busy: false,
  isTyping: false,
  lastInteractionDate: todayStr(),
  pendingAvatarTarget: null,
  pickAiAvatar: '',
  pickUserAvatar: '',
  pendingImage: null,
  historyDirty: false,
  reloadPending: false,
  reloadToken: 0,
  switchingDay: null,
};

let toastTimer = null;
function friendlyError(e) {
  const msg = String((e && e.message) || e || '');
  if (/network|fetch|Failed to fetch|timeout|timed out/i.test(msg)) return '网络连接失败，请检查网络';
  if (/permission|denied/i.test(msg)) return '没有权限访问存储';
  if (/quota|space|ENOSPC/i.test(msg)) return '存储空间不足';
  if (/JSON|parse|Unexpected token/i.test(msg)) return '数据读取失败';
  if (/[\u4e00-\u9fa5]/.test(msg)) return msg;
  return '操作失败，请重试';
}

function toast(message, duration = 2000) {
  dom.toast.textContent = message;
  dom.toast.classList.remove('hidden');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => dom.toast.classList.add('hidden'), duration);
}

let confirmResolver = null;

function askConfirm(message, okLabel = '确定', cancelLabel = '取消') {
  if (confirmResolver) {
    const prev = confirmResolver;
    confirmResolver = null;
    prev(false);
  }
  dom.confirmText.textContent = message;
  dom.confirmOk.textContent = okLabel;
  dom.confirmCancel.textContent = cancelLabel;
  dom.confirmSheet.classList.remove('hidden');
  return new Promise((resolve) => {
    confirmResolver = resolve;
  });
}

function settleConfirm(value) {
  if (!confirmResolver) return;
  const done = confirmResolver;
  confirmResolver = null;
  dom.confirmSheet.classList.add('hidden');
  done(value);
}

const actionState = { index: -1, role: '', content: '', open: false, longPressed: false };

const quoteState = { active: false, role: '', content: '' };

function openActionSheet(index, role, content) {
  actionState.index = index;
  actionState.role = role;
  actionState.content = content || '';
  actionState.open = true;
  // Own bubbles expose COPY / QUOTE / RECALL; AI bubbles expose COPY / QUOTE / DELETE.
  dom.actionRecall.classList.toggle('hidden', role !== 'user');
  dom.actionDelete.classList.toggle('hidden', role === 'user');
  dom.actionQuote.classList.toggle('hidden', !state.quoteEnabled || !(content && String(content).trim()));
  dom.actionSheet.classList.remove('hidden');
}

function closeActionSheet() {
  actionState.open = false;
  actionState.index = -1;
  actionState.content = '';
  dom.actionSheet.classList.add('hidden');
}

function setQuote(role, content) {
  const text = String(content || '').trim();
  if (!text) return;
  quoteState.active = true;
  quoteState.role = role;
  quoteState.content = text;
  dom.quoteText.textContent = `引用${role === 'user' ? '自己' : '对方'}：${text}`;
  dom.quoteBar.classList.remove('hidden');
  dom.input.focus({ preventScroll: true });
}

function clearQuote() {
  quoteState.active = false;
  quoteState.role = '';
  quoteState.content = '';
  dom.quoteBar.classList.add('hidden');
  dom.quoteText.textContent = '';
}


const scrollState = { raf: 0, from: 0, start: 0, duration: 0 };
let keepKeyboardOnSend = false;

function cancelScrollGlide() {
  if (scrollState.raf) cancelAnimationFrame(scrollState.raf);
  scrollState.raf = 0;
}

function scrollToBottom(force = false, duration) {
  const el = dom.messages;
  if (!el) return;
  if (!force && userReading) return;
  const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 160;
  if (!force && !nearBottom) return;

  const glide = duration ?? (force ? 260 : 130);
  if (scrollState.raf) {
    scrollState.duration = glide;
    return;
  }

  scrollState.from = el.scrollTop;
  scrollState.start = performance.now();
  scrollState.duration = glide;

  const step = (now) => {
    const el2 = dom.messages;
    const goal = el2.scrollHeight - el2.clientHeight;
    const p = Math.min(1, (now - scrollState.start) / scrollState.duration);
    const eased = 1 - Math.pow(1 - p, 3);
    el2.scrollTop = scrollState.from + (goal - scrollState.from) * eased;
    if (p < 1) {
      scrollState.raf = requestAnimationFrame(step);
    } else {
      scrollState.raf = 0;
      el2.scrollTop = el2.scrollHeight;
    }
  };
  scrollState.raf = requestAnimationFrame(step);
}

let keyboardPinned = false;

function atBottom() {
  const el = dom.messages;
  if (!el) return true;
  return el.scrollHeight - el.scrollTop - el.clientHeight < 160;
}

function pinToBottom(force = false) {
  const el = dom.messages;
  if (!el) return;
  if (!force && !keyboardPinned && !atBottom()) return;
  if (scrollState.raf) cancelScrollGlide();
  el.scrollTop = el.scrollHeight;
}

// Instant bottom-scroll used during the typewriter loop. The eased glide used
// elsewhere restarts its own animation on every character, which tanks the
// per-character frame rate, so typing must snap like the original build.
function scrollTyping() {
  requestAnimationFrame(() => {
    const el = dom.messages;
    if (!el || userReading) return;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 160) {
      el.scrollTop = el.scrollHeight;
    }
  });
}

let stickBottom = true;
let userReading = false;
let touchActive = false;
let userIntentAt = 0;
let lastScrollTop = 0;

function onUserScrollIntent() {
  userIntentAt = performance.now();
  touchActive = true;
  keyboardPinned = false;
  if (scrollState.raf) cancelScrollGlide();
}

function onUserScrollEnd() {
  touchActive = false;
}

function onMessagesScroll() {
  const el = dom.messages;
  if (!el) return;
  const userDriven = touchActive || performance.now() - userIntentAt < 400;
  const top = el.scrollTop;
  if (!userDriven) {
    lastScrollTop = top;
    return;
  }
  const atEnd = el.scrollHeight - top - el.clientHeight < 24;
  if (atEnd) {
    userReading = false;
    stickBottom = true;
  } else if (top < lastScrollTop - 2) {
    userReading = true;
    stickBottom = false;
  } else {
    stickBottom = false;
  }
  lastScrollTop = top;
}

// Single post-layout snap to the bottom. The original build did exactly one
// rAF-backed scroll here; a timed per-frame loop re-read layout every frame and
// dragged down the frame rate, so this stays a one-shot.
function followBottom() {
  const el = dom.messages;
  if (!el) return;
  stickBottom = true;
  userReading = false;
  if (scrollState.raf) cancelScrollGlide();
  requestAnimationFrame(() => {
    const target = dom.messages;
    if (!target) return;
    target.scrollTop = target.scrollHeight;
  });
}

function makeAvatar(text, src) {
  const avatar = document.createElement('div');
  avatar.className = 'avatar';
  if (src) {
    const img = document.createElement('img');
    img.src = src;
    img.alt = text;
    avatar.appendChild(img);
  } else {
    avatar.textContent = text;
  }
  return avatar;
}

// Text of one bubble excluding any quote block, so quote/copy act on the
// segment the user actually touched.
function bubbleElText(bubbleEl) {
  if (!bubbleEl) return '';
  const clone = bubbleEl.cloneNode(true);
  for (const q of clone.querySelectorAll('.bubble-quote')) q.remove();
  return (clone.textContent || '').trim();
}

function attachLongPress(wrapper, holder) {
  let timer = null;
  const clear = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  };
  const begin = () => {
    clear();
    timer = setTimeout(() => {
      timer = null;
      const item = holder.item;
      if (!item || item.role === 'system') return;
      // Suppress any native text-selection highlight that touch-hold may have started.
      try {
        const sel = window.getSelection && window.getSelection();
        if (sel) sel.removeAllRanges();
      } catch (_) {
        /* ignore */
      }
      actionState.longPressed = true;
      // Chat bubbles open the action sheet; other list items (e.g. runtime logs)
      // provide their own onLongPress target below.
      if (holder.onLongPress) {
        holder.onLongPress(item);
        return;
      }
      const index = state.chatHistory.indexOf(item);
      if (index < 0) return;
      // Quote/copy target the exact bubble that was held, so a multi-bubble
      // reply quotes only that segment instead of the whole message.
      const bubbleEl = wrapper.querySelector('.bubble');
      const bubbleText = bubbleEl ? bubbleElText(bubbleEl) : (item.content || '');
      openActionSheet(index, item.role, bubbleText || item.content || '');
    }, 500);
  };
  wrapper.addEventListener('touchstart', begin, { passive: true });
  wrapper.addEventListener('touchmove', clear, { passive: true });
  wrapper.addEventListener('touchend', clear);
  wrapper.addEventListener('touchcancel', clear);
  wrapper.addEventListener('mousedown', begin);
  wrapper.addEventListener('mouseup', clear);
  wrapper.addEventListener('mouseleave', clear);
  wrapper.addEventListener('contextmenu', (e) => e.preventDefault());
}

function appendQuoteBlock(bubble, quote) {
  if (!quote || !quote.content) return;
  const block = document.createElement('div');
  block.className = 'bubble-quote';
  const who = document.createElement('span');
  who.className = 'bubble-quote-who';
  who.textContent = `${quote.role === 'user' ? '我' : '对方'}：`;
  const body = document.createElement('span');
  body.className = 'bubble-quote-body';
  body.textContent = quote.content;
  block.appendChild(who);
  block.appendChild(body);
  bubble.appendChild(block);
}

function createBubble({ text = '', isUser = false, imageSrc = '', avatarSrc = '', animate = false, holder = null, quote = null, pending = false }) {
  const wrapper = document.createElement('div');
  wrapper.className = `msg ${isUser ? 'user' : 'ai'}`;
  if (pending) wrapper.classList.add('pending');
  if (animate) wrapper.classList.add('enter');
  if (holder) {
    attachLongPress(wrapper, holder);
    if (holder.item && holder.item.id) wrapper.dataset.msgId = holder.item.id;
  }

  const avatar = makeAvatar(isUser ? '我' : 'AI', avatarSrc);
  const bubble = document.createElement('div');
  bubble.className = 'bubble';

  if (quote) appendQuoteBlock(bubble, quote);

  if (imageSrc) {
    const img = document.createElement('img');
    img.src = imageSrc;
    img.alt = '图片';
    bubble.appendChild(img);
    if (text) {
      const caption = document.createElement('div');
      caption.className = 'bubble-caption';
      caption.textContent = text;
      bubble.appendChild(caption);
    }
  } else {
    const body = document.createElement('div');
    body.className = 'bubble-body';
    body.textContent = text;
    bubble.appendChild(body);
  }

  wrapper.appendChild(avatar);
  wrapper.appendChild(bubble);
  dom.messagesInner.appendChild(wrapper);

  while (dom.messagesInner.children.length > MAX_MESSAGES) {
    dom.messagesInner.removeChild(dom.messagesInner.firstElementChild);
  }

  // Entry animation is pure CSS (transform + opacity on .bubble); just snap to
  // the bottom once after layout, mirroring the original build. No max-height
  // reflow and no per-frame scroll loop, which is what killed the frame rate.
  if (animate && !imageSrc && (stickBottom || keyboardPinned || atBottom())) {
    requestAnimationFrame(() => {
      dom.messages.scrollTop = dom.messages.scrollHeight;
    });
  }
  return bubble;
}

// 系统报错气泡：回忆/整合过程中真的出错时，把原因实时插进聊天框让用户看见。
// 正常流程不触发；不写入历史、不持久化。
function appendErrorNoticeBubble(text) {
  const wrapper = document.createElement('div');
  wrapper.className = 'msg ai error-notice';
  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  const body = document.createElement('div');
  body.className = 'bubble-body';
  body.textContent = `[系统] ${text}`;
  bubble.appendChild(body);
  wrapper.appendChild(bubble);
  dom.messagesInner.appendChild(wrapper);
  while (dom.messagesInner.children.length > MAX_MESSAGES) {
    dom.messagesInner.removeChild(dom.messagesInner.firstElementChild);
  }
  requestAnimationFrame(() => {
    dom.messages.scrollTop = dom.messages.scrollHeight;
  });
}
setMemoErrorSink(appendErrorNoticeBubble);

const avatarSrcCache = new Map();
async function avatarSrcFor(kind) {
  const path = kind === 'ai' ? state.aiAvatar : state.userAvatar;
  if (!path) return '';
  if (avatarSrcCache.has(path)) return avatarSrcCache.get(path);
  const src = (await getImageSrc(path)) || '';
  avatarSrcCache.set(path, src);
  return src;
}

function autoGrowInput() {
  dom.input.style.height = 'auto';
  dom.input.style.height = `${Math.min(dom.input.scrollHeight, 120)}px`;
}

function setBusy(busy) {
  ui.busy = busy;
  dom.btnSend.classList.toggle('busy', busy);
  dom.btnSend.setAttribute('aria-disabled', busy ? 'true' : 'false');
  dom.btnSend.textContent = busy ? '...' : '发送';
}

async function checkAndSwitchDay() {
  const today = todayStr();

  // A switch is already running: wait for it instead of racing it with the old
  // in-memory history (which would otherwise be replaced mid-flight and lose
  // any message appended during the await).
  if (ui.switchingDay) {
    await ui.switchingDay;
    return;
  }

  if (today === ui.lastInteractionDate) return;

  logStatus('系统状态', `检测到跨天 (${ui.lastInteractionDate} -> ${today})，切换文件！`);
  ui.switchingDay = (async () => {
    try {
      // Un-sent drafts belong to the old day. Persist them as normal history
      // there (activeDay is still the old day) so they are not stranded with a
      // pending flag, then let the normal carry-over bring recent ones forward.
      const drafts = state.chatHistory.filter((m) => m && m.pending);
      if (drafts.length) await commitPendingMessages(drafts);

      state.chatHistory = await loadCurrentDayHistory();
      // The composer quote references a message from the previous day; drop it
      // so it cannot dangle. A pending image is a valid draft and is kept.
      clearQuote();
      await scanAndFillMissingLogs();
      await reloadHistoryUi();
      ui.lastInteractionDate = today;
    } finally {
      ui.switchingDay = null;
    }
  })();
  await ui.switchingDay;
}

const typing = {
  runId: 0,
  queue: [],
  bubble: null,
  chars: [],
  index: 0,
  timer: null,
  finish: null,
};

function charDelay(ch) {
  if (ch === '\n') return 200;
  if ('，、。！？；：,.!?;:'.includes(ch)) return 150;
  if (ch === ' ') return 30;
  return 45;
}

function finalizeBubble() {
  if (typing.bubble) {
    typing.bubble.textContent = typing.chars.join('');
  }
}

function releaseTyping() {
  if (typing.timer) {
    clearTimeout(typing.timer);
    typing.timer = null;
  }
  if (typing.finish) {
    const finish = typing.finish;
    typing.finish = null;
    finish();
  }
}

function stopTyping() {
  typing.runId += 1;
  finalizeBubble();
  releaseTyping();
  typing.queue = [];
  typing.bubble = null;
  typing.chars = [];
  typing.index = 0;
}

function skipTyping() {
  if (!typing.bubble) return false;
  typing.index = typing.chars.length;
  finalizeBubble();
  releaseTyping();
  return true;
}

function finishRun(runId) {
  if (runId !== typing.runId) return;
  ui.isTyping = false;
  setBusy(false);
  // A long reply can cross midnight. Rather than blindly stamping "today" and
  // skipping the switch, hand off to the day-checker, which rebuilds the
  // context (and carries the just-finished exchange over) if the day changed.
  if (todayStr() !== ui.lastInteractionDate) {
    ui.reloadPending = false;
    checkAndSwitchDay().catch(() => {});
    return;
  }
  if (ui.reloadPending) {
    ui.reloadPending = false;
    reloadHistoryUi({ force: true }).catch(() => {});
  }
}

async function handleReply(replyText) {
  stopTyping();
  ui.isTyping = true;
  let full = String(replyText || '');
  // Never finish a turn silently: if the reply is empty (e.g. it collapsed to a
  // bare tool directive upstream), show a plain line instead of vanishing.
  if (!full.trim()) full = '唔...这次没整理出内容，再说一次好吗？';
  typing.queue = state.aiNoSegment
    ? [full.trim()]
    : splitLikeHuman(full);
  await nextSegment(typing.runId);
}

async function nextSegment(runId) {
  if (runId !== typing.runId) return;
  if (!typing.queue.length) {
    finishRun(runId);
    return;
  }

  const segment = typing.queue.shift();
  const bubble = createBubble({
    text: '',
    isUser: false,
    avatarSrc: await avatarSrcFor('ai'),
    animate: true,
    holder: { item: state.lastAssistantMessage },
  });
  if (runId !== typing.runId) return;

  typing.bubble = bubble;
  typing.chars = Array.from(segment);
  typing.index = 0;
  // Build three persistent spans once. Rewriting innerHTML per character forced
  // the WebView to re-parse and re-escape the whole reply every tick; updating
  // textContent of stable nodes keeps the typewriter cheap on long messages.
  const shownEl = document.createElement('span');
  const caretEl = document.createElement('span');
  caretEl.className = 'typing-caret';
  const hiddenEl = document.createElement('span');
  hiddenEl.className = 'typing-hidden';
  hiddenEl.textContent = segment; // reserve full height so the bubble does not jump
  bubble.textContent = '';
  bubble.append(shownEl, caretEl, hiddenEl);
  if (!userReading) {
    requestAnimationFrame(() => {
      dom.messages.scrollTop = dom.messages.scrollHeight;
    });
  }

  await new Promise((resolve) => {
    typing.finish = resolve;
    const step = () => {
      if (runId !== typing.runId) {
        typing.timer = null;
        return;
      }
      if (typing.index >= typing.chars.length) {
        bubble.textContent = segment;
        typing.timer = null;
        typing.finish = null;
        scrollTyping();
        resolve();
        return;
      }
      typing.index += 1;
      shownEl.textContent = typing.chars.slice(0, typing.index).join('');
      hiddenEl.textContent = typing.chars.slice(typing.index).join('');
      if (typing.index >= typing.chars.length) caretEl.style.display = 'none';
      scrollTyping();
      typing.timer = setTimeout(step, charDelay(typing.chars[typing.index - 1]));
    };
    step();
  });

  if (runId !== typing.runId) return;

  if (typing.queue.length) {
    const delay = Math.max(450, Math.min(typing.chars.length * 45, 1800));
    await sleep(delay);
    if (runId !== typing.runId) return;
  }
  await nextSegment(runId);
}

async function discardPendingFile(pending) {
  if (!pending || !pending.filename) return;
  try {
    await deleteFile(pending.filename);
  } catch (_) {
    /* orphan cleanup is best effort */
  }
}

function setPendingImage(pending, { discardPrevious = false } = {}) {
  const previous = ui.pendingImage;
  ui.pendingImage = pending;
  if (discardPrevious && previous && previous !== pending) discardPendingFile(previous);
  if (!pending) {
    dom.pendingImageBar.classList.add('hidden');
    dom.pendingImageThumb.removeAttribute('src');
    dom.fileImage.value = '';
    return;
  }
  dom.pendingImageThumb.src = pending.previewSrc;
  dom.pendingImageBar.classList.remove('hidden');
}

async function stageImage(file) {
  const base64 = await fileToBase64(file);
  const ext = (file.name.split('.').pop() || 'jpg').toLowerCase();
  const filename = `${MEMORY_DIR}/images/${Date.now()}.${ext}`;
  await writeBase64File(filename, base64);
  const localSrc = await getImageSrc(filename);
  setPendingImage(
    {
      base64,
      filename,
      previewSrc: localSrc || `data:image/${ext};base64,${base64}`,
    },
    { discardPrevious: true },
  );
  scrollToBottom(true);
}

function refocusInput() {
  if (!keepKeyboardOnSend) return;
  dom.input.focus({ preventScroll: true });
  requestAnimationFrame(() => {
    if (document.activeElement !== dom.input) dom.input.focus({ preventScroll: true });
    pinToBottom(true);
  });
  setTimeout(() => {
    if (document.activeElement !== dom.input) dom.input.focus({ preventScroll: true });
  }, 60);
}

// True only when the on-screen keyboard is actually up. The input can stay
// focused after the user dismisses the keyboard with the back button, so focus
// alone is not reliable. We compare the currently visible height against the
// tallest height seen with the keyboard closed, which works whether the WebView
// resizes the layout viewport (adjustResize) or only the visual viewport.
let maxInnerHeight = window.innerHeight;
window.addEventListener('resize', () => {
  if (window.innerHeight > maxInnerHeight) maxInnerHeight = window.innerHeight;
});
window.addEventListener('orientationchange', () => {
  setTimeout(() => {
    maxInnerHeight = window.innerHeight;
  }, 250);
});

function isKeyboardOpen() {
  const vv = window.visualViewport;
  const currentVisible = Math.min(
    window.innerHeight,
    vv && typeof vv.height === 'number' ? vv.height : window.innerHeight,
  );
  const base = Math.max(maxInnerHeight, currentVisible);
  return base - currentVisible > 140;
}

// Classic one-shot send: bubble goes out and the AI is called immediately.
async function sendToAI(text, pending) {
  const quote = quoteState.active
    ? { role: quoteState.role, content: quoteState.content }
    : null;
  const avatarSrc = await avatarSrcFor('user');
  const sentImage = pending;
  const keepKeyboard = keepKeyboardOnSend;
  // Reset the composer (and force the input re-layout) BEFORE inserting the new
  // bubble. Doing it afterwards forces a synchronous reflow right as the entry
  // animation starts, which makes the user bubble pop in instead of fading.
  setPendingImage(null);
  clearQuote();
  dom.input.value = '';
  autoGrowInput();

  const userHolder = { item: null };
  const userBubble = createBubble({
    text,
    imageSrc: pending ? pending.previewSrc : '',
    isUser: true,
    avatarSrc,
    animate: true,
    holder: userHolder,
    quote,
  });

  followBottom();
  if (keepKeyboard) refocusInput();

  setBusy(true);
  followBottom();
  try {
    let reply;
    if (sentImage) {
      const caption = text || '';
      const payload = caption || '[发送了一张图片]';
      reply = await askLogic(payload, sentImage.base64, sentImage.filename, quote);
    } else {
      reply = await askLogic(text, null, null, quote);
    }
    userHolder.item = state.lastUserMessage;
    // The bubble was created before the message existed, so it has no id yet.
    // Stamp it now so delete/recall can prune this exact bubble instead of
    // forcing a full history reload.
    if (userHolder.item && userHolder.item.id && userBubble && userBubble.parentElement) {
      userBubble.parentElement.dataset.msgId = userHolder.item.id;
    }
    await handleReply(reply);
  } catch (e) {
    setBusy(false);
    toast(`出错了：${friendlyError(e)}`);
  }
  followBottom();
}

async function stageLocalMessage(text, pending) {
  const quote = quoteState.active
    ? { role: quoteState.role, content: quoteState.content }
    : null;
  const avatarSrc = await avatarSrcFor('user');
  const content = pending ? (text || '[发送了一张图片]') : text;
  const item = await appendMessage('user', content, pending ? pending.filename : null, {
    quote,
    pending: true,
  });
  if (!item) return;
  // Reset the composer before the bubble is inserted so the entry animation is
  // not interrupted by a forced reflow (which makes the bubble pop, not fade).
  setPendingImage(null);
  clearQuote();
  dom.input.value = '';
  autoGrowInput();
  createBubble({
    text,
    imageSrc: pending ? pending.previewSrc : '',
    isUser: true,
    avatarSrc,
    animate: true,
    holder: { item },
    quote,
    pending: true,
  });
  followBottom();
  refocusInput();
}

async function commitStagedMessages() {
  const staged = state.chatHistory.filter((m) => m && m.pending && m.role === 'user');
  if (!staged.length || ui.busy) return;

  ui.lastInteractionDate = todayStr();

  // Merge every staged text (with its quote) into one prompt, and forward every
  // staged image instead of only the last one.
  const merged = staged
    .map((m) => {
      const q = m.quote
        ? `（引用${m.quote.role === 'user' ? '用户' : '你'}之前的话：「${m.quote.content}」）`
        : '';
      return `${q}${m.content}`;
    })
    .filter(Boolean)
    .join('\n');

  const images = [];
  for (const m of staged) {
    if (!m.image) continue;
    const base64 = await readBase64File(m.image);
    if (base64) images.push({ base64, path: m.image });
  }

  setBusy(true);
  followBottom();
  try {
    // Commit only after the AI has answered, so a failed request keeps the
    // messages staged and lets the user retry by tapping send again.
    const reply = await askLogic(merged, null, null, null, { skipAppend: true, images });
    if (isRequestFailure(reply)) {
      setBusy(false);
      toast('发送失败，请重试');
      followBottom();
      return;
    }
    await commitPendingMessages(staged);
    for (const el of dom.messagesInner.querySelectorAll('.msg.pending')) {
      el.classList.remove('pending');
    }
    await handleReply(reply);
    repairMissingEmbeddings().catch(() => {});
  } catch (e) {
    setBusy(false);
    toast(`出错了：${friendlyError(e)}`);
  }
  followBottom();
}

async function sendMessage() {
  await checkAndSwitchDay();
  if (ui.busy) return;

  const text = dom.input.value.trim();
  const pending = ui.pendingImage;

  // Segmented-send off: behave like the classic flow — every send goes straight
  // to the AI, empty composer does nothing.
  if (!state.segmentSend) {
    if (!text && !pending) return;
    ui.lastInteractionDate = todayStr();
    await sendToAI(text, pending);
    return;
  }

  // Segmented-send on: empty composer commits the staged batch to the AI.
  if (!text && !pending) {
    await commitStagedMessages();
    return;
  }

  // Non-empty composer -> stage a local bubble only; AI is not invoked yet.
  ui.lastInteractionDate = todayStr();
  await stageLocalMessage(text, pending);
}

async function sendImage(file) {
  await stageImage(file);
}

async function loadHistory(count = 50, token = ui.reloadToken) {
  const items = state.chatHistory.slice(-count);
  // Resolve each role's avatar once instead of hitting the filesystem bridge on
  // every bubble; long histories otherwise stall while loading.
  const userAvatar = await avatarSrcFor('user');
  const aiAvatar = await avatarSrcFor('ai');
  for (const item of items) {
    if (token !== ui.reloadToken) return;
    if (item.role === 'user') {
      if (item.image) {
        const src = await getImageSrc(item.image);
        createBubble({
          text: item.content && item.content !== '[发送了一张图片]' ? item.content : '',
          imageSrc: src || '',
          isUser: true,
          avatarSrc: userAvatar,
          holder: { item },
          quote: item.quote || null,
          pending: !!item.pending,
        });
      } else {
        createBubble({
          text: item.content,
          isUser: true,
          avatarSrc: userAvatar,
          holder: { item },
          quote: item.quote || null,
          pending: !!item.pending,
        });
      }
    } else if (item.role === 'assistant') {
      const content = String(item.content || '');
      if (content.startsWith('[图片:')) {
        const path = content.replace('[图片:', '').replace(']', '');
        const src = await getImageSrc(path);
        createBubble({ imageSrc: src || '', isUser: false, avatarSrc: aiAvatar, holder: { item } });
      } else {
        const segments = state.aiNoSegment
          ? (content.trim() ? [content.trim()] : [])
          : splitLikeHuman(content);
        for (const seg of segments) {
          if (token !== ui.reloadToken) return;
          createBubble({ text: seg, isUser: false, avatarSrc: aiAvatar, holder: { item } });
        }
      }
    }
  }
  if (token !== ui.reloadToken) return;
  scrollToBottom(true);
}

function pruneBubblesById(id) {
  if (id == null) return false;
  const target = String(id);
  let found = false;
  for (const el of [...dom.messagesInner.querySelectorAll('.msg[data-msg-id]')]) {
    if (el.dataset.msgId === target) {
      el.remove();
      found = true;
    }
  }
  return found;
}

async function reloadHistoryUi({ force = false } = {}) {
  if (!force && (ui.busy || ui.isTyping)) {
    ui.reloadPending = true;
    return;
  }
  ui.reloadPending = false;
  ui.reloadToken += 1;
  const token = ui.reloadToken;
  stopTyping();
  ui.isTyping = false;
  setBusy(false);
  dom.messagesInner.innerHTML = '';
  await loadHistory(50, token);
}

async function switchTabByName(name) {
  for (const tab of dom.tabs.querySelectorAll('.tab')) {
    tab.classList.toggle('active', tab.dataset.tab === name);
  }
  for (const panel of document.querySelectorAll('.tab-panel')) {
    panel.classList.toggle('active', panel.dataset.panel === name);
  }
}

window.__appHandleBack = () => {
  if (dom.startOverScreen && !dom.startOverScreen.classList.contains('hidden')) {
    if (confirmResolver) {
      settleConfirm(false);
      return true;
    }
    closeStartOver();
    return true;
  }
  if (!dom.coreEditSheet.classList.contains('hidden')) {
    closeCoreEdit();
    return true;
  }
  if (!dom.coreManualSheet.classList.contains('hidden')) {
    closeCoreManual();
    return true;
  }
  if (!dom.coreActionSheet.classList.contains('hidden')) {
    closeCoreAction();
    return true;
  }
  if (!dom.confirmSheet.classList.contains('hidden')) {
    settleConfirm(false);
    return true;
  }
  if (!dom.actionSheet.classList.contains('hidden')) {
    closeActionSheet();
    return true;
  }
  if (!dom.logDetail.classList.contains('hidden')) {
    dom.logDetail.classList.add('hidden');
    return true;
  }
  if (!dom.settingsSheet.classList.contains('hidden')) {
    if (dom.hubShell && dom.hubShell.dataset.view === 'panel') {
      showHubMenu();
      return true;
    }
    closeSettings().catch(() => {});
    return true;
  }
  return false;
};

function switchTab(name) {
  switchTabByName(name);
}

const HUB_TITLES = {
  logs: '运行日志',
  core: '核心记忆',
  history: '历史记录',
  persona: '人设编辑',
  avatar: '头像设置',
  habit: '使用习惯',
  api: 'API设置',
  export: '导出记忆',
  import: '导入记忆',
  startover: '重新开始',
};

let hubTypeToken = 0;

function resetHubMenuDom() {
  if (!dom.tabs) return;
  for (const item of dom.tabs.querySelectorAll('.hub-item')) {
    const label = item.querySelector('.hub-label');
    if (label) {
      if (item.dataset.text == null) item.dataset.text = label.textContent;
      label.textContent = item.dataset.text;
    }
    item.style.visibility = 'visible';
  }
  for (const rule of dom.tabs.querySelectorAll('.hub-rule')) rule.classList.add('on');
}

function runHubTypewriter() {
  if (!dom.tabs) return;
  hubTypeToken += 1;
  resetHubMenuDom();
  if (dom.hubShell) {
    dom.hubShell.style.transition = 'none';
    dom.hubShell.style.opacity = '0';
    void dom.hubShell.offsetWidth;
    dom.hubShell.style.transition = 'opacity 1500ms ease';
    dom.hubShell.style.opacity = '1';
  }
}

function showHubMenu() {
  hubTypeToken += 1;
  if (dom.hubShell) dom.hubShell.dataset.view = 'menu';
  if (dom.hubHeading) dom.hubHeading.textContent = '记忆中枢';
  if (dom.tabs) {
    for (const tab of dom.tabs.querySelectorAll('.hub-item')) tab.classList.remove('active');
  }
  for (const panel of document.querySelectorAll('#settingsSheet .tab-panel')) {
    panel.classList.remove('active');
  }
  runHubTypewriter();
}

function showHubPanel(name) {
  hubTypeToken += 1;
  if (dom.hubShell) dom.hubShell.dataset.view = 'panel';
  if (dom.hubHeading) dom.hubHeading.textContent = HUB_TITLES[name] || '记忆中枢';
  switchTabByName(name);
}

async function renderLogs() {
  dom.logList.innerHTML = '';
  if (!state.runtimeLogs.length) {
    dom.logList.innerHTML = '<div class="list-empty">（暂无运行日志）</div>';
    return;
  }
  state.runtimeLogs.forEach((log) => {
    const item = document.createElement('div');
    item.className = 'list-item';
    item.textContent = `[#${log.id}] ${log.start_time.slice(0, 16)} 至 ${log.end_time.slice(0, 16)} | ${log.summary.slice(0, 60)}`;
    // Reuse the same hold-to-act detector as chat bubbles. It fires only after
    // the hold threshold and clears any native text selection, so an accidental
    // tap no longer highlights part of the entry.
    attachLongPress(item, {
      item: log,
      onLongPress: async () => {
        const current = state.runtimeLogs.indexOf(log);
        if (current < 0) return;
        await rewriteLogAt(current);
      },
    });
    item.addEventListener('click', () => {
      if (actionState.longPressed) {
        actionState.longPressed = false;
        return;
      }
      openLogDetail(log);
    });
    dom.logList.appendChild(item);
  });
}

async function rewriteLogAt(index) {
  const log = state.runtimeLogs[index];
  if (!log) return;
  const ok = await askConfirm(
    `让 AI 重写这篇日志？\n\n#${log.id} ${String(log.summary || '').slice(0, 40)}...`,
    '重写',
    '取消',
  );
  if (!ok) return;
  toast('正在重写…');
  const res = await rewriteRuntimeLogAt(index);
  if (res && res.ok) {
    await renderLogs();
    toast('已重写这篇日志');
  } else {
    toast('重写失败');
  }
}

async function renderCoreMemory() {
  dom.coreList.innerHTML = '';
  if (!state.coreMemory.length) {
    dom.coreList.innerHTML = '<div class="list-empty">（暂无核心记忆）</div>';
    return;
  }
  state.coreMemory.forEach((item, index) => {
    const el = document.createElement('div');
    el.className = 'list-item';
    el.textContent = `${index + 1}. [${item.category}] ${item.content}`;

    // Tap opens the AI rewrite sheet; long-press opens the edit/delete menu.
    let pressTimer = null;
    let longPressed = false;
    const start = () => {
      longPressed = false;
      pressTimer = setTimeout(() => {
        pressTimer = null;
        longPressed = true;
        // Resolve the index against the live list; the one captured at render
        // time may be stale if the core memory changed in the meantime.
        const current = state.coreMemory.indexOf(item);
        if (current < 0) return;
        openCoreAction(current);
      }, 550);
    };
    const cancel = () => {
      if (pressTimer) {
        clearTimeout(pressTimer);
        pressTimer = null;
      }
    };
    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchend', cancel);
    el.addEventListener('touchmove', cancel);
    el.addEventListener('mousedown', start);
    el.addEventListener('mouseup', cancel);
    el.addEventListener('mouseleave', cancel);
    el.addEventListener('click', () => {
      if (longPressed) {
        longPressed = false;
        return;
      }
      const current = state.coreMemory.indexOf(item);
      if (current < 0) return;
      openCoreEdit(current);
    });
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    dom.coreList.appendChild(el);
  });
}

let coreEditIndex = -1;

function openCoreEdit(index) {
  const item = state.coreMemory[index];
  if (!item) return;
  coreEditIndex = index;
  dom.coreEditText.textContent = `重写这一条？\n\n[${item.category}] ${item.content}`;
  dom.coreEditSheet.classList.remove('hidden');
}

function closeCoreEdit() {
  coreEditIndex = -1;
  dom.coreEditSheet.classList.add('hidden');
}

async function saveCoreEdit() {
  if (coreEditIndex < 0) return;
  const index = coreEditIndex;
  closeCoreEdit();
  toast('正在重写…');
  const res = await rewriteCoreMemoryAt(index);
  if (res && res.ok) {
    await renderCoreMemory();
    toast('已重写这一条');
  } else {
    toast('重写失败');
  }
}

async function deleteCoreMemory(index) {
  const target = state.coreMemory[index];
  if (!target) return;
  const ok = await askConfirm(`确认删除这条核心记忆？\n\n${target.content}`, '删除', '取消');
  if (!ok) return;
  await deleteCoreMemoryAt(index);
  await renderCoreMemory();
  toast('已删除');
}

let coreActionIndex = -1;
let coreManualIndex = -1;

function openCoreAction(index) {
  if (!state.coreMemory[index]) return;
  coreActionIndex = index;
  dom.coreActionSheet.classList.remove('hidden');
}

function closeCoreAction() {
  coreActionIndex = -1;
  dom.coreActionSheet.classList.add('hidden');
}

function openCoreManual(index) {
  const item = state.coreMemory[index];
  if (!item) return;
  coreManualIndex = index;
  dom.coreManualInput.value = item.content;
  dom.coreManualSheet.classList.remove('hidden');
  setTimeout(() => {
    try {
      dom.coreManualInput.focus();
      dom.coreManualInput.setSelectionRange(item.content.length, item.content.length);
    } catch (_) {
      /* focus is best effort */
    }
  }, 30);
}

function closeCoreManual() {
  coreManualIndex = -1;
  dom.coreManualSheet.classList.add('hidden');
}

async function saveCoreManual() {
  if (coreManualIndex < 0) return;
  const index = coreManualIndex;
  const text = dom.coreManualInput.value.trim();
  if (!text) {
    toast('内容不能为空');
    return;
  }
  closeCoreManual();
  const ok = await updateCoreMemoryAt(index, text);
  if (ok) {
    await renderCoreMemory();
    toast('已保存');
  } else {
    toast('保存失败');
  }
}

async function openLogDetail(log) {
  dom.logDetailTitle.textContent = `日志 #${log.id}`;
  dom.logDetailSummary.textContent = `时间：${log.start_time} 至 ${log.end_time}\n对话数：${log.message_count} 条\n\n摘要：\n${log.summary}`;

  const logDate = log.start_time.slice(0, 10);
  const targetHistory = await readJSON(`${MEMORY_DIR}/chat_history_${logDate}.json`, []);
  const lines = [];
  for (const m of targetHistory) {
    if ((m.role === 'user' || m.role === 'assistant') && log.start_time <= (m.time || '') && (m.time || '') <= log.end_time) {
      lines.push(`[${m.time}] ${m.content}`);
    }
  }
  dom.logDetailBody.textContent = lines.length ? lines.join('\n') : '（原始记录已被清理）';
  dom.logDetail.classList.remove('hidden');
}

async function renderHistoryList() {
  dom.historyList.innerHTML = '';
  const items = [];
  state.chatHistory.forEach((item, i) => {
    if (item.role === 'user' || item.role === 'assistant') {
      items.push({ item, index: i });
    }
  });
  if (!items.length) {
    dom.historyList.innerHTML = '<div class="list-empty">（暂无历史记录）</div>';
    return;
  }
  for (const { item, index } of items) {
    const roleName = item.role === 'user' ? '你' : 'AI';
    const el = document.createElement('div');
    el.className = 'list-item';
    el.textContent = `[${item.time}] ${roleName}：${item.content}`;
    let pressTimer = null;
    const start = () => {
      pressTimer = setTimeout(async () => {
        pressTimer = null;
        // Resolve against the live list so a shifted index cannot delete the
        // wrong message.
        const current = state.chatHistory.indexOf(item);
        if (current < 0) return;
        await deleteHistoryAt(current);
      }, 550);
    };
    const cancel = () => {
      if (pressTimer) {
        clearTimeout(pressTimer);
        pressTimer = null;
      }
    };
    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchend', cancel);
    el.addEventListener('touchmove', cancel);
    el.addEventListener('mousedown', start);
    el.addEventListener('mouseup', cancel);
    el.addEventListener('mouseleave', cancel);
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    dom.historyList.appendChild(el);
  }
}

async function deleteHistoryAt(index) {
  const ok = await askConfirm('确认删除这条记录？', '删除', '取消');
  if (!ok) return;
  // Delete through the memory layer so the attached image file (if any) is
  // cleaned up too, instead of lingering as an orphan.
  const removed = await deleteMessageByIndex(index);
  if (!removed) return;
  ui.historyDirty = true;
  await renderHistoryList();
  toast('已删除，关闭设置后聊天区同步刷新');
}

async function refreshAvatarPreviews() {
  for (const [path, preview, label] of [
    [ui.pickAiAvatar, dom.aiAvatarPreview, dom.aiAvatarName],
    [ui.pickUserAvatar, dom.userAvatarPreview, dom.userAvatarName],
  ]) {
    const box = preview.closest('.avatar-slot');
    if (path) {
      const src = await getImageSrc(path);
      if (src) {
        preview.src = src;
        if (box) box.classList.add('filled');
      } else {
        preview.removeAttribute('src');
        if (box) box.classList.remove('filled');
      }
      label.textContent = path.split('/').pop();
    } else {
      preview.removeAttribute('src');
      if (box) box.classList.remove('filled');
      label.textContent = '未设置';
    }
  }
}

function fillApiForm() {
  dom.apiDeepseekKey.value = state.api.deepseek_api_key;
  dom.apiChatUrl.value = state.api.chat_api_url;
  dom.apiChatModel.value = state.api.chat_model_name;
  dom.apiDashKey.value = state.api.dashscope_api_key;
  dom.apiEmbUrl.value = state.api.embedding_api_url;
  dom.apiEmbModel.value = state.api.embedding_model_name;
}

async function openSettings() {
  ui.pickAiAvatar = state.aiAvatar;
  ui.pickUserAvatar = state.userAvatar;
  dom.personaEdit.value = state.persona;
  dom.personaEdit.placeholder = PERSONA_EDITOR_HINT;
  dom.toggleSegmentSend.checked = !!state.segmentSend;
  dom.toggleAiNoSegment.checked = !!state.aiNoSegment;
  dom.toggleQuoteBubble.checked = !!state.quoteEnabled;
  fillApiForm();
  await refreshAvatarPreviews();
  await renderLogs();
  await renderCoreMemory();
  await renderHistoryList();
  dom.settingsSheet.classList.remove('hidden');
  showHubMenu();
}

async function closeSettings() {
  const appEl = dom.app;
  if (appEl) {
    appEl.style.animation = 'none';
    appEl.style.transition = 'none';
    appEl.style.opacity = '0';
  }
  dom.settingsSheet.classList.add('hidden');
  if (appEl) {
    void appEl.offsetWidth;
    appEl.style.transition = 'opacity 1500ms ease';
    appEl.style.opacity = '1';
  }
  if (ui.historyDirty) {
    ui.historyDirty = false;
    await reloadHistoryUi();
  }
}

async function onPickAvatar(target) {
  ui.pendingAvatarTarget = target;
  dom.fileImage.value = '';
  dom.fileImage.click();
}

async function handleAvatarFile(file) {
  const base64 = await fileToBase64(file);
  const ext = (file.name.split('.').pop() || 'jpg').toLowerCase();
  const target = ui.pendingAvatarTarget;
  const filename = `${MEMORY_DIR}/avatar_${target}_${Date.now()}.${ext}`;
  await writeBase64File(filename, base64);

  if (target === 'ai') ui.pickAiAvatar = filename;
  else ui.pickUserAvatar = filename;
  await refreshAvatarPreviews();
  ui.pendingAvatarTarget = null;
  toast('头像已选择，点“保存头像”生效');
}

let eventsBound = false;

function bindEvents() {
  if (eventsBound) return;
  eventsBound = true;
  dom.messages.addEventListener('click', () => {
    if (actionState.longPressed) {
      actionState.longPressed = false;
      return;
    }
    if (!dom.actionSheet.classList.contains('hidden')) return;
    if (ui.isTyping) skipTyping();
  });

  const keepInputFocus = (e) => {
    // Only hold the keyboard when this tap will actually stage/send content and
    // the keyboard is currently up. If the user already dismissed the keyboard
    // (input may still be focused), sending must not pop it back open.
    const hasContent = dom.input.value.trim().length > 0 || !!ui.pendingImage;
    if (hasContent && document.activeElement === dom.input && isKeyboardOpen()) {
      e.preventDefault();
      keepKeyboardOnSend = true;
    } else {
      keepKeyboardOnSend = false;
    }
  };
  dom.btnSend.addEventListener('pointerdown', keepInputFocus);
  dom.btnSend.addEventListener('mousedown', keepInputFocus);

  dom.btnSend.addEventListener('click', () => {
    sendMessage().finally(() => {
      keepKeyboardOnSend = false;
    });
  });
  dom.btnClearPending.addEventListener('click', () => {
    setPendingImage(null, { discardPrevious: true });
    toast('已移除待发送图片');
  });

  dom.actionSheet.addEventListener('click', (e) => {
    if (e.target === dom.actionSheet) closeActionSheet();
  });
  dom.actionCancel.addEventListener('click', closeActionSheet);
  dom.actionCopy.addEventListener('click', async () => {
    const text = actionState.content;
    closeActionSheet();
    const ok = await copyText(text);
    toast(ok ? '已复制' : '复制失败');
  });
  dom.actionQuote.addEventListener('click', () => {
    const role = actionState.role;
    const content = actionState.content;
    closeActionSheet();
    setQuote(role, content);
  });
  dom.btnClearQuote.addEventListener('click', clearQuote);
  // DELETE (AI bubbles) and RECALL (own bubbles) are the same removal operation;
  // only the label and the extra "restore text to composer" step differ.
  async function removeMessageAt(index, { recall }) {
    if (index < 0) return;
    const item = state.chatHistory[index];
    if (!item) return;
    if (recall && item.role !== 'user') {
      toast('只能撤回自己的消息');
      return;
    }
    const ok = await askConfirm(
      recall ? '撤回这条消息？' : '删除这条消息？',
      recall ? '撤回' : '删除',
      '取消',
    );
    if (!ok) return;

    // Collect every bubble that should disappear: the message itself, plus the
    // AI reply that follows when recalling an exchange.
    const idsToRemove = [item.id];
    if (recall) {
      const next = state.chatHistory[index + 1];
      if (next && next.role === 'assistant') idsToRemove.push(next.id);
    }

    const wasAtBottom = atBottom();
    if (recall) await recallMessageByIndex(index);
    else await deleteMessageByIndex(index);

    // Remove only the affected bubbles so the list never rebuilds from the
    // top and glides back down. Fall back to a full reload if ids are missing.
    let pruned = false;
    for (const id of idsToRemove) {
      if (pruneBubblesById(id)) pruned = true;
    }
    if (!pruned) {
      await reloadHistoryUi({ force: true });
    } else if (wasAtBottom) {
      pinToBottom(true);
    }

    if (recall && item.content && item.content !== '[发送了一张图片]' && !item.image) {
      dom.input.value = dom.input.value ? `${item.content}\n${dom.input.value}` : item.content;
      autoGrowInput();
      toast('已撤回，内容已放回输入框');
    } else {
      toast(recall ? '已撤回' : '已删除');
    }
  }

  dom.actionDelete.addEventListener('click', async () => {
    const index = actionState.index;
    closeActionSheet();
    await removeMessageAt(index, { recall: false });
  });
  dom.actionRecall.addEventListener('click', async () => {
    const index = actionState.index;
    closeActionSheet();
    await removeMessageAt(index, { recall: true });
  });

  dom.coreEditSheet.addEventListener('click', (e) => {
    if (e.target === dom.coreEditSheet) closeCoreEdit();
  });
  dom.coreEditOk.addEventListener('click', () => saveCoreEdit());
  dom.coreEditCancel.addEventListener('click', closeCoreEdit);

  dom.coreActionSheet.addEventListener('click', (e) => {
    if (e.target === dom.coreActionSheet) closeCoreAction();
  });
  dom.coreActionCancel.addEventListener('click', closeCoreAction);
  dom.coreActionEdit.addEventListener('click', () => {
    const index = coreActionIndex;
    closeCoreAction();
    if (index >= 0) openCoreManual(index);
  });
  dom.coreActionDelete.addEventListener('click', async () => {
    const index = coreActionIndex;
    closeCoreAction();
    if (index >= 0) await deleteCoreMemory(index);
  });

  dom.coreManualSheet.addEventListener('click', (e) => {
    if (e.target === dom.coreManualSheet) closeCoreManual();
  });
  dom.coreManualSave.addEventListener('click', () => saveCoreManual());
  dom.coreManualCancel.addEventListener('click', closeCoreManual);

  dom.confirmSheet.addEventListener('click', (e) => {
    if (e.target === dom.confirmSheet) settleConfirm(false);
  });
  dom.confirmOk.addEventListener('click', () => settleConfirm(true));
  dom.confirmCancel.addEventListener('click', () => settleConfirm(false));
  dom.messages.addEventListener('touchstart', onUserScrollIntent, { passive: true });
  dom.messages.addEventListener('touchmove', onUserScrollIntent, { passive: true });
  dom.messages.addEventListener('touchend', onUserScrollEnd, { passive: true });
  dom.messages.addEventListener('touchcancel', onUserScrollEnd, { passive: true });
  dom.messages.addEventListener('wheel', onUserScrollIntent, { passive: true });
  dom.messages.addEventListener('scroll', onMessagesScroll, { passive: true });
  dom.input.addEventListener('input', autoGrowInput);
  dom.input.addEventListener('focus', () => {
    keyboardPinned = true;
    pinToBottom(true);
    requestAnimationFrame(() => pinToBottom(true));
    setTimeout(() => pinToBottom(true), 120);
    setTimeout(() => pinToBottom(true), 320);
  });
  dom.input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      sendMessage();
    }
  });

  dom.btnImage.addEventListener('click', () => {
    ui.pendingAvatarTarget = null;
    dom.fileImage.value = '';
    dom.fileImage.click();
  });

  dom.fileImage.addEventListener('change', async () => {
    const file = dom.fileImage.files && dom.fileImage.files[0];
    if (!file) return;
    if (ui.pendingAvatarTarget) {
      await handleAvatarFile(file);
    } else {
      await sendImage(file);
    }
  });

  dom.btnTitle.addEventListener('click', openSettings);
  dom.btnCloseSettings.addEventListener('click', () => {
    if (dom.hubShell && dom.hubShell.dataset.view === 'panel') {
      showHubMenu();
      return;
    }
    closeSettings().catch(() => {});
  });
  dom.settingsSheet.addEventListener('click', (e) => {
    if (e.target === dom.settingsSheet) {
      closeSettings().catch(() => {});
    }
  });
  dom.btnCloseLogDetail.addEventListener('click', () => dom.logDetail.classList.add('hidden'));
  dom.logDetail.addEventListener('click', (e) => {
    if (e.target === dom.logDetail) dom.logDetail.classList.add('hidden');
  });

  dom.tabs.addEventListener('click', (e) => {
    const tab = e.target.closest('.tab');
    if (!tab) return;
    if (tab.dataset.tab === 'startover') {
      openStartOver();
      return;
    }
    showHubPanel(tab.dataset.tab);
  });

  dom.btnResetPersona.addEventListener('click', () => {
    dom.personaEdit.value = DEFAULT_PERSONA;
    toast('已恢复默认人设，保存后生效');
  });
  dom.btnSavePersona.addEventListener('click', async () => {
    const text = dom.personaEdit.value.trim();
    if (!text) {
      toast('人设不能为空');
      return;
    }
    try {
      await savePersona(text);
    } catch (e) {
      toast(`人设保存失败：${friendlyError(e)}`);
      return;
    }
    dom.personaEdit.value = state.persona;
    toast('人设已保存，立即生效');
    await closeSettings();
  });

  dom.toggleSegmentSend.addEventListener('change', async () => {
    try {
      await saveSegmentSend(dom.toggleSegmentSend.checked);
      toast(dom.toggleSegmentSend.checked ? '已开启分段发送' : '已关闭分段发送');
    } catch (e) {
      dom.toggleSegmentSend.checked = !!state.segmentSend;
      toast(`设置保存失败：${friendlyError(e)}`);
    }
  });

  dom.toggleAiNoSegment.addEventListener('change', async () => {
    try {
      await saveAiNoSegment(dom.toggleAiNoSegment.checked);
      toast(dom.toggleAiNoSegment.checked ? '已关闭 AI 分段' : '已恢复 AI 分段');
    } catch (e) {
      dom.toggleAiNoSegment.checked = !!state.aiNoSegment;
      toast(`设置保存失败：${friendlyError(e)}`);
    }
  });

  dom.toggleQuoteBubble.addEventListener('change', async () => {
    try {
      await saveQuoteEnabled(dom.toggleQuoteBubble.checked);
      toast(dom.toggleQuoteBubble.checked ? '已开启引用气泡' : '已关闭引用气泡');
    } catch (e) {
      dom.toggleQuoteBubble.checked = !!state.quoteEnabled;
      toast(`设置保存失败：${friendlyError(e)}`);
    }
  });

  dom.btnPickAiAvatar.addEventListener('click', () => onPickAvatar('ai'));
  dom.btnPickUserAvatar.addEventListener('click', () => onPickAvatar('user'));
  dom.btnClearAvatar.addEventListener('click', async () => {
    if (!(await askConfirm('确定要清除两个头像吗？', '清除', '取消'))) return;
    ui.pickAiAvatar = '';
    ui.pickUserAvatar = '';
    await refreshAvatarPreviews();
  });
  dom.btnSaveAvatar.addEventListener('click', async () => {
    await saveAvatars(ui.pickAiAvatar, ui.pickUserAvatar);
    toast('头像已保存');
    ui.historyDirty = true;
    await closeSettings();
  });

  dom.btnResetApi.addEventListener('click', () => {
    dom.apiDeepseekKey.value = '';
    dom.apiDashKey.value = '';
    dom.apiChatUrl.value = DEFAULT_API_CONFIG.chat_api_url;
    dom.apiChatModel.value = DEFAULT_API_CONFIG.chat_model_name;
    dom.apiEmbUrl.value = DEFAULT_API_CONFIG.embedding_api_url;
    dom.apiEmbModel.value = DEFAULT_API_CONFIG.embedding_model_name;
  });
  dom.startOverBack.addEventListener('click', (e) => {
    e.stopPropagation();
    closeStartOver();
  });
  dom.startOverScreen.addEventListener('click', (e) => {
    if (e.target.closest('#startOverBack')) return;
    startOverFlow();
  });

  dom.btnSaveApi.addEventListener('click', async () => {
    const values = {
      deepseek_api_key: dom.apiDeepseekKey.value.trim(),
      chat_api_url: dom.apiChatUrl.value.trim(),
      chat_model_name: dom.apiChatModel.value.trim(),
      dashscope_api_key: dom.apiDashKey.value.trim(),
      embedding_api_url: dom.apiEmbUrl.value.trim(),
      embedding_model_name: dom.apiEmbModel.value.trim(),
    };
    if (Object.values(values).some((v) => !v)) {
      toast('API 配置项不能为空');
      return;
    }
    Object.assign(state.api, values);
    await saveApiConfig();
    toast('API 已保存，立即生效');
    await closeSettings();
  });

  dom.btnExportMemory.addEventListener('click', async () => {
    if (exportBusy) return;
    exportBusy = true;
    if (dom.exportStatus) dom.exportStatus.textContent = '正在导出...';
    try {
      const res = await exportMemoryBackup();
      const msg = `已导出 ${res.count} 个文件到 下载/${res.folder}`;
      if (dom.exportStatus) dom.exportStatus.textContent = msg;
      toast(msg);
    } catch (e) {
      const msg = `导出失败：${friendlyError(e)}`;
      if (dom.exportStatus) dom.exportStatus.textContent = msg;
      toast(msg);
    } finally {
      exportBusy = false;
    }
  });

  dom.btnImportMemory.addEventListener('click', async () => {
    if (importBusy) return;
    importBusy = true;
    if (dom.importStatus) dom.importStatus.textContent = '请选择“记忆备份”文件夹...';
    try {
      const res = await importMemoryBackup();
      const msg = `已导入 ${res.count} 个文件，正在重启...`;
      if (dom.importStatus) dom.importStatus.textContent = msg;
      toast('导入完成，正在重启');
      setTimeout(() => window.location.reload(), 900);
    } catch (e) {
      const msg = isCancelError(e) ? '已取消导入' : `导入失败：${friendlyError(e)}`;
      if (dom.importStatus) dom.importStatus.textContent = msg;
      toast(msg);
    } finally {
      importBusy = false;
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    // During boot everything runs up front behind "hello world"; skip the
    // concurrent triggers so they cannot stutter the progress-bar page.
    if (!bootSettled) return;
    checkAndSwitchDay().catch(() => {});
    repairMissingEmbeddings().catch(() => {});
    scrollToBottom();
  });

  try {
    Keyboard.addListener('keyboardWillShow', () => {
      keyboardPinned = true;
      pinToBottom(true);
      requestAnimationFrame(() => pinToBottom(true));
      setTimeout(() => pinToBottom(true), 120);
      setTimeout(() => pinToBottom(true), 300);
    });
    Keyboard.addListener('keyboardDidShow', () => {
      pinToBottom(true);
      setTimeout(() => pinToBottom(true), 60);
    });
  } catch (_) {
    /* keyboard plugin unavailable on web */
  }
}

let viewportBound = false;

function setupViewport() {
  if (viewportBound) return;
  viewportBound = true;
  if (typeof ResizeObserver === 'function' && dom.messages) {
    let lastH = dom.messages.clientHeight;
    const ro = new ResizeObserver(() => {
      const h = dom.messages.clientHeight;
      if (h === lastH) return;
      lastH = h;
      if (stickBottom || keyboardPinned) pinToBottom(true);
    });
    ro.observe(dom.messages);

    const contentRo = new ResizeObserver(() => {
      if (!stickBottom) return;
      const el = dom.messages;
      if (!el) return;
      el.scrollTop = el.scrollHeight;
    });
    contentRo.observe(dom.messagesInner);
  }
  const refresh = () => {
    if (keyboardPinned) pinToBottom(true);
    else scrollToBottom();
  };
  window.addEventListener('resize', refresh);
  window.addEventListener('orientationchange', () => setTimeout(refresh, 260));
  const vv = window.visualViewport;
  if (vv) {
    vv.addEventListener('resize', refresh);
    vv.addEventListener('scroll', refresh);
    const pin = () => {
      if (keyboardPinned) requestAnimationFrame(() => pinToBottom(true));
    };
    vv.addEventListener('resize', pin);
    vv.addEventListener('scroll', pin);
  }
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => {
      refresh();
      scrollToBottom(true);
    });
  }
}

logStatus('系统', '程序启动...');

dom.bootScreen.addEventListener('click', () => {
  if (!bootUi.failed || apiRetryOpen) return;
  if (bootFailNeedsApiConfig()) {
    openApiGateForRetry();
  } else {
    startApp();
  }
});

const BOOT_STEPS = [
  { key: 'storage', label: 'STORAGE', desc: 'CHECKING DATA DIRECTORIES' },
  { key: 'persona', label: 'PERSONA', desc: 'LOADING PERSONALITY PROFILE' },
  { key: 'profile', label: 'PROFILE', desc: 'READING AVATAR CONFIG' },
  { key: 'api', label: 'API', desc: 'RESOLVING ENDPOINTS' },
  { key: 'logs', label: 'LOGS', desc: 'INDEXING RUNTIME LOGS' },
  { key: 'core', label: 'CORE', desc: 'LOADING CORE MEMORY' },
  { key: 'history', label: 'HISTORY', desc: 'RESTORING CONVERSATION' },
  { key: 'render', label: 'RENDER', desc: 'BUILDING INTERFACE' },
];

const bootUi = {
  rows: new Map(),
  failed: false,
  failKind: null,
  failError: null,
};

function buildBootRows() {
  if (bootUi.rows.size) return;
  dom.bootLines.innerHTML = '';
  bootUi.rows.clear();
  for (const step of BOOT_STEPS) {
    const line = document.createElement('div');
    line.className = 'boot-line';

    const labelRow = document.createElement('div');
    labelRow.className = 'boot-label';
    const name = document.createElement('span');
    name.textContent = step.label;
    const status = document.createElement('span');
    status.className = 'boot-status';
    status.textContent = 'PENDING';
    labelRow.appendChild(name);
    labelRow.appendChild(status);

    const track = document.createElement('div');
    track.className = 'boot-track';
    const fill = document.createElement('div');
    fill.className = 'boot-fill';
    track.appendChild(fill);

    line.appendChild(labelRow);
    line.appendChild(track);
    dom.bootLines.appendChild(line);

    bootUi.rows.set(step.key, { line, status, fill, value: 0, cap: BOOT_SOFT_CAP, after: null, last: 0, raf: 0, shownLabel: '' });
  }
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const BOOT_SOFT_CAP = 0.5;
// Constant animation speed shared by both segments: a bar crosses 50% of its
// width in this many milliseconds. The 0->50 and 50->100 segments use the exact
// same rate, so the bar never changes speed mid-flight.
const BOOT_SEG_MS = 140 / 1.2; // 20% faster than the original 140ms per half
const BOOT_RATE = BOOT_SOFT_CAP / BOOT_SEG_MS; // fraction per millisecond

function paintBootRow(row, ratio, label) {
  const clamped = Math.max(0, Math.min(1, ratio));
  // Reveal the striped bar with a translate instead of scaleX: scaling the
  // repeating-gradient re-rasterizes it every frame and stutters on Android
  // WebView, while translate stays on the compositor.
  row.fill.style.transform = `translateX(${(-100 * (1 - clamped)).toFixed(2)}%)`;
  // The bar animates every frame via transform, but rewriting the percentage
  // text every frame forces a layout each time and stutters on low-end devices.
  // Update the label only when its shown value actually changes (5% buckets).
  const next = label != null ? label : `${Math.min(100, Math.round(clamped * 20) * 5)}%`;
  if (next !== row.shownLabel) {
    row.shownLabel = next;
    row.status.textContent = next;
  }
}

function stopTicker(row) {
  if (row.raf) {
    cancelAnimationFrame(row.raf);
    row.raf = 0;
  }
  row.last = 0;
}

// Advance row.value toward row.cap at the constant BOOT_RATE. When the cap is
// reached the loop stops and runs row.after (if set). Driving by frame-delta
// time keeps the speed identical regardless of the device frame rate.
function tickRow(row) {
  stopTicker(row);
  const step = (now) => {
    if (!row.last) row.last = now;
    const dt = Math.min(64, Math.max(0, now - row.last));
    row.last = now;
    if (row.value < row.cap) {
      row.value = Math.min(row.cap, row.value + BOOT_RATE * dt);
      paintBootRow(row, row.value);
    }
    if (row.value + 1e-6 < row.cap) {
      row.raf = requestAnimationFrame(step);
      return;
    }
    row.value = row.cap;
    paintBootRow(row, row.value);
    row.raf = 0;
    row.last = 0;
    const after = row.after;
    row.after = null;
    if (after) after();
  };
  row.raf = requestAnimationFrame(step);
}

// Segment one: climb 0 -> 50% at the constant rate, then park at 50% until the
// backend reports success or failure.
function startTicker(key) {
  const row = bootUi.rows.get(key);
  if (!row) return;
  stopTicker(row);
  row.value = 0;
  row.cap = BOOT_SOFT_CAP;
  row.after = null;
  row.shownLabel = '';
  row.line.classList.add('show');
  row.line.classList.remove('ok', 'fail');
  paintBootRow(row, 0);
  tickRow(row);
}

function settleBootRow(key, target, { fail = false } = {}) {
  return new Promise((resolve) => {
    const row = bootUi.rows.get(key);
    if (!row) {
      resolve();
      return;
    }

    // Reached 50%: either stop red (fail) or play segment two at the same speed.
    const afterFirstHalf = () => {
      if (fail) {
        row.cap = BOOT_SOFT_CAP;
        paintBootRow(row, row.value, 'FAILED');
        row.line.classList.add('fail');
        resolve();
        return;
      }
      row.cap = 1;
      row.after = () => {
        row.value = 1;
        paintBootRow(row, 1, '100%');
        row.line.classList.add('ok');
        resolve();
      };
      tickRow(row);
    };

    if (row.value + 1e-6 >= BOOT_SOFT_CAP) {
      afterFirstHalf();
    } else {
      // Still climbing segment one; finish it, then proceed.
      row.after = afterFirstHalf;
      if (!row.raf) tickRow(row);
    }
  });
}

function bootErrorText(e) {
  const msg = String((e && e.message) || e || '');
  if (/offline|onLine|unavailable|unreachable|probe failed/i.test(msg)) return 'NETWORK OFFLINE';
  const http = msg.match(/HTTP\s*(\d{3})/i);
  if (http) return `API HTTP ${http[1]}`;
  if (/network|fetch|timeout|timed out|abort|Failed to fetch|ECONN|ENOTFOUND|socket/i.test(msg)) return 'NETWORK TIMEOUT';
  if (/permission|denied|EACCES/i.test(msg)) return 'STORAGE PERMISSION DENIED';
  if (/quota|space|ENOSPC/i.test(msg)) return 'NO STORAGE SPACE';
  if (/JSON|parse|Unexpected token/i.test(msg)) return 'DATA CORRUPTED';
  return 'STARTUP FAILED';
}

function bootErrorRow(e, fallback) {
  const msg = String((e && e.message) || e || '');
  if (/offline|onLine|unavailable|network|fetch|timeout|timed out|abort|ECONN|ENOTFOUND|Failed to fetch|socket|HTTP/i.test(msg)) return 'api';
  if (/permission|denied|EACCES/i.test(msg)) return 'storage';
  if (/quota|space|ENOSPC/i.test(msg)) return 'storage';
  return fallback;
}

// Real connectivity probe: fire an actual (opaque, no-cors) request at the
// endpoints the app itself uses. Any completed HTTP response — even 401/404/405
// — proves the network is reachable; only a transport failure / timeout means
// we are offline. navigator.onLine is unreliable inside the Android WebView, so
// it is used only as a last-resort fallback when no endpoint is configured.
async function probeReachable(url, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    await fetch(url, {
      method: 'GET',
      mode: 'no-cors',
      cache: 'no-store',
      signal: controller.signal,
    });
    return true;
  } catch (_) {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function probeNetwork() {
  const urls = [...new Set([state.api.chat_api_url, state.api.embedding_api_url])]
    .filter((u) => typeof u === 'string' && /^https?:\/\//i.test(u));
  if (!urls.length) {
    return typeof navigator === 'undefined' || navigator.onLine !== false;
  }
  const results = await Promise.all(urls.map((u) => probeReachable(u)));
  return results.some(Boolean);
}

function bootSoftIn() {
  requestAnimationFrame(() => {
    dom.bootScreen.classList.add('boot-soft');
    dom.bootLines.classList.add('boot-soft');
  });
}

const INTRO_TEXT = 'hello world';
const INTRO_HOLD_MS = 1300;

async function playIntro() {
  if (!dom.introScreen || !dom.introText) return;
  // Resolve today's festival up front (during the hello screen). If it is a
  // festival, the same hello screen crossfades into an English greeting before
  // the progress page appears.
  const greeting = getFestivalGreeting();
  dom.introText.classList.remove('intro-greeting');
  dom.introText.textContent = INTRO_TEXT;
  dom.introScreen.classList.remove('hidden');
  dom.introScreen.classList.remove('intro-out');
  dom.introScreen.classList.remove('intro-in');
  // Soft fade-in of the text (handled by CSS), then hold briefly.
  requestAnimationFrame(() => {
    dom.introScreen.classList.add('intro-in');
  });
  await delay(INTRO_HOLD_MS);
  if (!greeting) return;
  // Fade the hello text out, swap to the greeting, then fade it back in using
  // the exact same text styling.
  dom.introScreen.classList.remove('intro-in');
  await delay(720);
  dom.introText.textContent = greeting;
  dom.introText.classList.add('intro-greeting');
  requestAnimationFrame(() => {
    dom.introScreen.classList.add('intro-in');
  });
  await delay(INTRO_HOLD_MS);
}

async function hideIntro() {
  if (!dom.introScreen) return;
  dom.introScreen.classList.add('intro-out');
  await delay(520);
  dom.introScreen.classList.add('hidden');
  dom.introScreen.classList.remove('intro-out');
  dom.introScreen.classList.remove('intro-in');
}

async function runBootSequence() {
  buildBootRows();
  bootUi.failed = false;
  dom.bootRetry.classList.add('hidden');
  dom.bootStart.classList.remove('show');
  dom.bootError.textContent = '';
  dom.bootError.classList.add('hidden');
  dom.bootLines.classList.remove('boot-soft');

  // Play the "hello world" intro over the still-black boot page while the real
  // startup work runs behind it. When typing and the caret blink finish, the
  // intro fades out and the progress page fades in underneath (soft crossfade).
  const introDone = playIntro();

  // ---- Phase 1: run all real startup work first, recording each outcome. ----
  // No animation happens here, so slow IO (cross-day API, rebuilding history)
  // can never freeze or gap a progress bar. The theme screen stays up.
  const outcomes = new Map();
  let failure = null;

  // Make background generation/embedding failures throw while booting so they
  // are recorded and shown on the progress page; reset before the runtime.
  setBootStrict(true);

  const record = (key, phase, err) => {
    if (phase === 'start') {
      outcomes.set(key, { ok: null });
    } else if (phase === 'done') {
      outcomes.set(key, { ok: true });
    } else {
      outcomes.set(bootErrorRow(err, key), { ok: false, error: err });
      if (!failure) failure = err;
    }
  };

  try {
    await initMemory(record);
  } catch (e) {
    if (!failure) failure = e;
  }

  // A chat client cannot do anything useful offline. Probe the real API
  // endpoints during the "hello" phase so an unreachable network is treated as
  // a hard API failure even when there is no pending log/embedding work to
  // trigger a request on its own.
  if (!failure) {
    const online = await probeNetwork();
    if (!online) {
      const e = new Error('Network unreachable (probe failed)');
      failure = e;
      outcomes.set('api', { ok: false, error: e });
    }
  }

  if (!failure) {
    try {
      setupViewport();
      bindEvents();
    } catch (e) {
      failure = e;
      outcomes.set('render', { ok: false, error: e });
    }
  }

  // Run the remaining heavy startup tasks here, while "hello world" is on
  // screen, so the progress-bar page that follows is pure animation. Any
  // error is surfaced on an existing progress row (classified by type, e.g.
  // network -> API) and blocks entry into the chat; the first failure stops
  // the remaining tasks from running.
  const captureStartup = async (defaultRow, task) => {
    if (failure) return;
    try {
      await task();
    } catch (e) {
      failure = e;
      outcomes.set(bootErrorRow(e, defaultRow), { ok: false, error: e });
    }
  };

  if (!failure) {
    await captureStartup('history', () => checkAndSwitchDay());
    await captureStartup('logs', () => scanAndFillMissingLogs());
    await captureStartup('api', () => repairMissingEmbeddings());
  }

  // Backfill runtime-log vectors while "hello world" is on screen so a [LOG]
  // turn never has to run embedding requests inline. Failures are non-fatal at
  // boot, but they are surfaced later: a [LOG] query that finds nothing while
  // some logs still lack vectors tells the user via the AI that a few days of
  // memory are not indexed yet.
  if (!failure) {
    try {
      await repairRuntimeLogEmbeddings();
    } catch (_) {
      /* best effort */
    }
  }

  if (!failure) {
    try {
      await reloadHistoryUi();
      autoGrowInput();
      outcomes.set('render', { ok: true });
    } catch (e) {
      failure = e;
      outcomes.set('render', { ok: false, error: e });
    }
  }

  setBootStrict(false);

  // ---- Phase 2: replay the recorded outcomes as constant-speed animations. --
  // Each row plays its full 0->50->100 at the shared rate, serial per row. A
  // failed row stops at 50% in red; rows after it stay pending.
  await introDone;
  if (dom.bootInner) dom.bootInner.classList.add('boot-ready');
  await hideIntro();
  bootSoftIn();

  for (const step of BOOT_STEPS) {
    const o = outcomes.get(step.key);
    if (!o || o.ok === null) break;
    startTicker(step.key);
    if (o.ok) {
      await settleBootRow(step.key, 1);
    } else {
      await settleBootRow(step.key, 0.5, { fail: true });
      bootUi.failed = true;
      bootUi.failKind = step.key;
      bootUi.failError = o.error;
      dom.bootError.textContent = bootErrorText(o.error);
      dom.bootError.classList.remove('hidden');
      break;
    }
  }

  if (failure) {
    logStatus('系统', `启动失败：${failure.message || failure}`);
    dom.bootRetry.classList.remove('hidden');
    return false;
  }
  return true;
}

function waitStartTap() {
  return new Promise((resolve) => {
    requestAnimationFrame(() => dom.bootStart.classList.add('show'));
    const done = () => {
      dom.bootStart.removeEventListener('click', done);
      dom.bootScreen.removeEventListener('click', done);
      dom.bootStart.classList.remove('show');
      resolve();
    };
    dom.bootStart.addEventListener('click', done);
    dom.bootScreen.addEventListener('click', done);
  });
}

async function revealApp() {
  await waitStartTap();
  resetWindowScroll();
  dom.bootScreen.classList.add('blackout');
  await delay(280);
  dom.app.classList.remove('booting');
  dom.bootScreen.classList.add('fade-out');
  await delay(520);
  dom.bootScreen.classList.add('hidden');
  dom.bootScreen.classList.remove('fade-out');
  dom.bootScreen.classList.remove('blackout');
}

let bootRunning = false;
let bootSettled = false;
let gateBound = false;
let apiRetryOpen = false;
const GATE_FILE = ONBOARDING_FILE;
const gateFlow = { aiAvatar: '', userAvatar: '', slot: 'ai', skipApi: false, resolve: null };

let startOverBusy = false;

function copyText(text) {
  const value = String(text == null ? '' : text);
  if (!value) return Promise.resolve(false);
  if (copyTextFallback(value)) return Promise.resolve(true);
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    return navigator.clipboard.writeText(value).then(() => true).catch(() => false);
  }
  return Promise.resolve(false);
}

function copyTextFallback(value) {
  const area = document.createElement('textarea');
  area.value = value;
  area.setAttribute('readonly', '');
  area.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0.01;border:none;padding:0;';
  document.body.appendChild(area);
  area.focus();
  area.select();
  area.setSelectionRange(0, area.value.length);
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch (_) {
    ok = false;
  }
  document.body.removeChild(area);
  return ok;
}

async function exportMemoryBackup() {
  if (!isNative) {
    throw new Error('网页预览不支持导出，请在 App 内使用');
  }
  return MemoryBackup.exportMemory();
}

async function importMemoryBackup() {
  if (!isNative) {
    throw new Error('网页预览不支持导入，请在 App 内使用');
  }
  return MemoryBackup.importMemory();
}

function isCancelError(e) {
  const msg = String((e && (e.message || e)) || '');
  return msg.includes('取消') || msg.toLowerCase().includes('cancel');
}

function openStartOver() {
  closeSettings().catch(() => {});
  dom.startOverScreen.classList.remove('hidden');
}

function closeStartOver() {
  if (confirmResolver) settleConfirm(false);
  dom.startOverScreen.classList.add('hidden');
}

async function startOverFlow() {
  if (startOverBusy || confirmResolver) return;
  startOverBusy = true;

  const wantExport = await askConfirm(
    '重新开始会清空现有记忆。是否先把现有记忆导出到下载目录？',
    '先导出',
    '不导出'
  );
  if (wantExport) {
    try {
      const res = await exportMemoryBackup();
      toast(`已导出 ${res.count} 个文件到 下载/${res.folder}`);
    } catch (e) {
      const goOn = await askConfirm(
        `导出失败：${friendlyError(e)}。仍要继续重新开始吗？`,
        '继续',
        '取消'
      );
      if (!goOn) {
        startOverBusy = false;
        return;
      }
    }
  }

  const first = await askConfirm('确定要重新开始吗？记忆、人设、头像和日志都会被清空。API 会保留。', '重新开始', '取消');
  if (!first) {
    startOverBusy = false;
    return;
  }
  const second = await askConfirm('再确认一次：清空后无法恢复。', '清空', '取消');
  if (!second) {
    startOverBusy = false;
    return;
  }
  try {
    await wipeAllUserData({ keepApi: true });
    // Keep the API config across a restart even if the wipe touched it: rewrite
    // it from the in-memory state (which wipeAllUserData preserves) before reload.
    if (state.api.deepseek_api_key || state.api.dashscope_api_key) {
      await saveApiConfig();
    }
    await writeJSON(START_OVER_FILE, { pending: true, at: formattedTime() });
  } catch (_) {
    /* wipe is best effort before reload */
  }
  resetSessionState({ keepApi: true });
  window.location.reload();
}

async function consumeStartOverFlag() {
  const flag = await readJSON(START_OVER_FILE, null);
  if (!flag || !flag.pending) return false;
  try {
    await deleteFile(START_OVER_FILE);
  } catch (_) {
    /* flag cleanup is best effort */
  }
  return true;
}

async function needsOnboarding() {
  const flag = await readJSON(GATE_FILE, null);
  if (flag && flag.completed) return false;
  const today = todayStr();
  const history = await readJSON(`${MEMORY_DIR}/chat_history_${today}.json`, []);
  const hasMessages = Array.isArray(history)
    && history.some((m) => m && (m.role === 'user' || m.role === 'assistant'));
  return !hasMessages;
}

function gateActiveStep() {
  return dom.gate.querySelector('.gate-step:not(.hidden)');
}

function gateShowStep(name) {
  for (const sec of dom.gate.querySelectorAll('.gate-step')) {
    sec.classList.toggle('hidden', sec.dataset.gate !== name);
    if (sec.dataset.gate === name) {
      sec.style.animation = 'none';
      void sec.offsetWidth;
      sec.style.animation = '';
    }
  }
}

async function gateGo(name) {
  const current = gateActiveStep();
  if (current) {
    current.classList.add('gate-out');
    await delay(180);
    current.classList.remove('gate-out');
  }
  gateShowStep(name);
}

function clearGateApiForm() {
  dom.gateApiKey.value = '';
  dom.gateApiUrl.value = '';
  dom.gateApiModel.value = '';
  dom.gateEmbKey.value = '';
  dom.gateEmbUrl.value = '';
  dom.gateEmbModel.value = '';
}

function setGateAvatar(slot, src) {
  const img = slot === 'ai' ? dom.gateAiAvatar : dom.gateUserAvatar;
  const box = img.closest('.gate-slot');
  if (src) {
    img.src = src;
    if (box) box.classList.add('filled');
  } else {
    img.removeAttribute('src');
    if (box) box.classList.remove('filled');
  }
}

function resetWindowScroll() {
  try {
    window.scrollTo(0, 0);
  } catch (_) {
    /* scroll reset is best effort */
  }
  if (document.documentElement) document.documentElement.scrollTop = 0;
  if (document.body) document.body.scrollTop = 0;
}

async function finishGate() {
  dom.gate.classList.add('gate-out');
  await delay(320);
  dom.gate.classList.add('hidden');
  dom.gate.classList.remove('gate-out');
  try {
    if (document.activeElement && typeof document.activeElement.blur === 'function') {
      document.activeElement.blur();
    }
  } catch (_) {
    /* blur is best effort */
  }
  resetWindowScroll();
  try {
    await writeJSON(ONBOARDING_FILE, { completed: true, at: formattedTime() });
  } catch (_) {
    /* onboarding flag is best effort */
  }
  if (gateFlow.resolve) {
    const done = gateFlow.resolve;
    gateFlow.resolve = null;
    done();
  }
}

function bindGate() {
  if (gateBound) return;
  gateBound = true;

  dom.gatePersonaNext.addEventListener('click', async () => {
    const text = dom.gatePersona.value.trim();
    if (text) {
      try {
        await savePersona(text);
      } catch (_) {
        toast('人设保存失败，已保留默认人设');
      }
    }
    await gateGo('avatar');
  });

  for (const box of dom.gate.querySelectorAll('.gate-slot')) {
    box.addEventListener('click', () => {
      gateFlow.slot = box.dataset.slot === 'user' ? 'user' : 'ai';
      dom.gateAvatarFile.value = '';
      dom.gateAvatarFile.click();
    });
  }

  dom.gateAvatarFile.addEventListener('change', async () => {
    const file = dom.gateAvatarFile.files && dom.gateAvatarFile.files[0];
    if (!file) return;
    const slot = gateFlow.slot;
    try {
      const base64 = await fileToBase64(file);
      const ext = (file.name.split('.').pop() || 'jpg').toLowerCase();
      const filename = `${MEMORY_DIR}/avatar_${slot}_${Date.now()}.${ext}`;
      await writeBase64File(filename, base64);
      if (slot === 'ai') gateFlow.aiAvatar = filename;
      else gateFlow.userAvatar = filename;
      setGateAvatar(slot, await getImageSrc(filename));
    } catch (e) {
      toast(`头像读取失败：${friendlyError(e)}`);
    }
  });

  dom.gateAvatarNext.addEventListener('click', async () => {
    if (gateFlow.aiAvatar || gateFlow.userAvatar) {
      try {
        await saveAvatars(gateFlow.aiAvatar, gateFlow.userAvatar);
      } catch (_) {
        toast('头像保存失败，已跳过');
      }
    }
    if (gateFlow.skipApi) {
      await finishGate();
      return;
    }
    await gateGo('api');
  });

  dom.gateAvatarBack.addEventListener('click', () => {
    gateGo('persona');
  });

  dom.gateApiBack.addEventListener('click', () => {
    gateGo('avatar');
  });

  dom.gateApiDone.addEventListener('click', async () => {
    const values = {
      deepseek_api_key: dom.gateApiKey.value.trim(),
      chat_api_url: dom.gateApiUrl.value.trim() || DEFAULT_API_CONFIG.chat_api_url,
      chat_model_name: dom.gateApiModel.value.trim() || DEFAULT_API_CONFIG.chat_model_name,
      dashscope_api_key: dom.gateEmbKey.value.trim(),
      embedding_api_url: dom.gateEmbUrl.value.trim() || DEFAULT_API_CONFIG.embedding_api_url,
      embedding_model_name: dom.gateEmbModel.value.trim() || DEFAULT_API_CONFIG.embedding_model_name,
    };
    if (!values.deepseek_api_key || !values.dashscope_api_key) {
      toast('请填写两个 API Key');
      return;
    }
    Object.assign(state.api, values);
    try {
      await saveApiConfig();
    } catch (_) {
      toast('API 保存失败，将使用默认配置');
    }
    await finishGate();
  });
}

function bootFailNeedsApiConfig() {
  if (bootUi.failKind !== 'api') return false;
  const msg = String((bootUi.failError && bootUi.failError.message) || bootUi.failError || '');
  return /HTTP\s*\d{3}/i.test(msg);
}

async function openApiGateForRetry() {
  if (apiRetryOpen) return;
  apiRetryOpen = true;
  bindGate();
  dom.gateApiKey.value = state.api.deepseek_api_key || '';
  dom.gateApiUrl.value = state.api.chat_api_url || '';
  dom.gateApiModel.value = state.api.chat_model_name || '';
  dom.gateEmbKey.value = state.api.dashscope_api_key || '';
  dom.gateEmbUrl.value = state.api.embedding_api_url || '';
  dom.gateEmbModel.value = state.api.embedding_model_name || '';
  gateFlow.skipApi = false;
  gateShowStep('api');
  dom.gate.classList.remove('hidden');
  await new Promise((resolve) => {
    gateFlow.resolve = resolve;
  });
  apiRetryOpen = false;
  startApp();
}

async function initMemoryOnly() {
  try {
    await initMemory(() => {});
  } catch (_) {
    /* onboarding tolerates a partial init; boot sequence will surface errors */
  }
}

const GATE_THEME_LINES = [
  '> Initializing neural core... OK',
  '> Loading language matrix... OK',
  '> Calibrating empathy module... OK',
  '> Establishing secure channel... OK',
  '> System ready. Awaiting input',
];
// All lines finish typing within this total window, then the persona page fades in.
const GATE_THEME_MS = 3000;

function buildGateTheme() {
  if (!dom.gateTheme) return [];
  dom.gateTheme.innerHTML = '';
  return GATE_THEME_LINES.map((text) => {
    const line = document.createElement('div');
    line.className = 'gate-theme-line';
    line.textContent = '';
    dom.gateTheme.appendChild(line);
    return { line, text };
  });
}

// Type every character of the English lines across GATE_THEME_MS in total.
function playGateTheme() {
  return new Promise((resolve) => {
    const lines = buildGateTheme();
    if (!lines.length) {
      resolve();
      return;
    }
    const total = GATE_THEME_LINES.reduce((n, s) => n + s.length, 0);
    const perChar = GATE_THEME_MS / Math.max(1, total);
    let lineIndex = 0;
    let charIndex = 0;
    let acc = 0;
    let last = performance.now();
    const step = (now) => {
      acc += now - last;
      last = now;
      while (acc >= perChar && lineIndex < lines.length) {
        acc -= perChar;
        const cur = lines[lineIndex];
        charIndex += 1;
        cur.line.textContent = cur.text.slice(0, charIndex);
        if (charIndex >= cur.text.length) {
          lineIndex += 1;
          charIndex = 0;
        }
      }
      if (lineIndex < lines.length) {
        requestAnimationFrame(step);
      } else {
        resolve();
      }
    };
    requestAnimationFrame(step);
  });
}

// Reveal the three trailing dots one at a time during the final one-second pause.
function playGateThemeDots() {
  const line = dom.gateTheme && dom.gateTheme.lastElementChild;
  const base = GATE_THEME_LINES[GATE_THEME_LINES.length - 1];
  return new Promise((resolve) => {
    if (!line) {
      resolve();
      return;
    }
    const dotMs = 1000 / 3;
    let n = 0;
    const add = () => {
      n += 1;
      line.textContent = base + '.'.repeat(n);
      if (n >= 3) {
        resolve();
        return;
      }
      setTimeout(add, dotMs);
    };
    setTimeout(add, dotMs);
  });
}

async function showGate({ skipApi = false } = {}) {
  bindGate();
  if (!skipApi) clearGateApiForm();
  gateFlow.aiAvatar = '';
  gateFlow.userAvatar = '';
  gateFlow.slot = 'ai';
  gateFlow.skipApi = !!skipApi;
  setGateAvatar('ai', '');
  setGateAvatar('user', '');
  gateShowStep('theme');
  dom.gate.classList.remove('hidden');
  await playGateTheme();
  await playGateThemeDots();
  await gateGo('persona');
  await new Promise((resolve) => {
    gateFlow.resolve = resolve;
  });
}

async function startApp() {
  if (bootRunning) return;
  bootRunning = true;
  // Lay out the progress rows up front so the black gate/curtain can lift onto
  // a stable screen. Combined with the top-anchored .boot, nothing shifts or
  // scales when rows begin to fill in.
  buildBootRows();
  let onboarding = false;
  let fromStartOver = false;
  try {
    fromStartOver = await consumeStartOverFlag();
  } catch (_) {
    fromStartOver = false;
  }
  try {
    onboarding = fromStartOver || await needsOnboarding();
  } catch (_) {
    onboarding = fromStartOver;
  }
  if (onboarding) {
    await initMemoryOnly();
    const apiReady = !!(state.api.deepseek_api_key && state.api.dashscope_api_key);
    await showGate({ skipApi: fromStartOver || apiReady });
  }
  const ok = await runBootSequence();
  if (!ok) {
    bootRunning = false;
    return;
  }
  await revealApp();
  bootSettled = true;
}

startApp();
