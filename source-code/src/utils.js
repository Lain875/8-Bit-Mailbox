const pad = (n) => String(n).padStart(2, '0');

export function logStatus(func, message) {
  const d = new Date();
  console.log(`[${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}] [${func}] ${message}`);
}

export function formattedTime() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function yesterdayStr() {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function genId() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

export function escapeHtml(text) {
  return String(text == null ? '' : text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/\n/g, '<br>');
}

function tidySegment(text) {
  return String(text)
    .replace(/\s+/g, ' ')
    .replace(/\s+([。！？!?，,；;：:、])/g, '$1')
    .replace(/(?<=[\u4e00-\u9fa5（(《“])\s+(?=[\u4e00-\u9fa5）)》”])/g, '')
    .trim();
}

export function splitLikeHuman(text, targetLen = 1, maxLen = 50) {
  if (!text) return [];
  const raw = String(text)
    .replace(/\r\n?/g, '\n')
    .split(/(?<=[。！？!?…])(?![”"』」）)\]】])|\n+/);
  const segments = [];
  let current = '';
  for (const piece of raw) {
    const sentence = tidySegment(piece);
    if (!sentence) continue;
    if (!current) {
      current = sentence;
    } else if (current.length + sentence.length <= targetLen) {
      current += sentence;
    } else {
      segments.push(current);
      current = sentence;
    }
    while (current.length > maxLen) {
      const window = current.slice(0, maxLen);
      const cut = Math.max(
        current.lastIndexOf('，', maxLen - 1),
        current.lastIndexOf('、', maxLen - 1),
        window.lastIndexOf(' '),
      );
      const end = cut === -1 ? maxLen : cut + 1;
      const head = current.slice(0, end).trim();
      if (head) segments.push(head);
      current = current.slice(end).trimStart();
    }
  }
  if (current) segments.push(current);

  const merged = [];
  for (const seg of segments) {
    if (merged.length && seg.length < 2) {
      const left = merged[merged.length - 1];
      const sep = /[A-Za-z0-9]$/.test(left) && /^[A-Za-z0-9]/.test(seg) ? ' ' : '';
      merged[merged.length - 1] = left + sep + seg;
    } else {
      merged.push(seg);
    }
  }
  while (merged.length > 6) {
    let minLen = Infinity;
    let minIdx = 0;
    for (let i = 0; i < merged.length - 1; i++) {
      const combined = merged[i].length + merged[i + 1].length;
      if (combined < minLen) {
        minLen = combined;
        minIdx = i;
      }
    }
    const left = merged[minIdx];
    const right = merged[minIdx + 1];
    const sep = /[A-Za-z0-9]$/.test(left) && /^[A-Za-z0-9]/.test(right) ? ' ' : '';
    merged[minIdx] = left + sep + right;
    merged.splice(minIdx + 1, 1);
  }
  return merged.map((s) => s.replace(/[。，]+$/, '').trim()).filter(Boolean);
}

export function cosine(a, b) {
  if (!a || !b || !a.length || !b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (!na || !nb) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

export function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}
