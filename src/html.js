// Auto-escaping templates: every ${value} is escaped unless it came from html``.
class Html {
  constructor(s) { this.s = s; }
  toString() { return this.s; }
}
const MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escape = (v) => String(v).replace(/[&<>"']/g, (c) => MAP[c]);

function render(v) {
  if (v == null || v === false || v === true) return '';
  if (v instanceof Html) return v.s;
  if (Array.isArray(v)) return v.map(render).join('');
  return escape(v);
}
export function html(strings, ...values) {
  let out = strings[0];
  for (let i = 0; i < values.length; i++) out += render(values[i]) + strings[i + 1];
  return new Html(out);
}

const paragraphs = (text, inline) => text.split(/\n{2,}/).map((p) => html`<p>${p.split('\n').map((line, i) => html`${i > 0 && html`<br>`}${inline(line)}`)}</p>`);

// Links are clickable only for verified posters, to blunt phishing.
export function richText(text, allowLinks) {
  if (!allowLinks) return paragraphs(text, (l) => l);
  return paragraphs(text, (line) => line.split(/(https?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)])/).map((part, i) =>
    (i % 2 ? html`<a href="${part}" rel="nofollow noopener ugc">${part}</a>` : part)));
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// Liberia is on UTC all year, so UTC dates are local dates.
export function dateText(ms) {
  const d = new Date(ms);
  const year = d.getUTCFullYear() === new Date().getUTCFullYear() ? '' : ` ${d.getUTCFullYear()}`;
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}${year}`;
}
export function ago(ms) {
  const min = Math.floor((Date.now() - ms) / 60_000);
  let text;
  if (min < 1) text = 'Just now';
  else if (min < 60) text = `${min} min ago`;
  else if (min < 1440) text = `${Math.floor(min / 60)} hr ago`;
  else if (min < 2880) text = 'Yesterday';
  else text = dateText(ms);
  return html`<time datetime="${new Date(ms).toISOString()}">${text}</time>`;
}
export function dayText(date) {
  const d = new Date(`${date}T00:00:00Z`);
  return `${WEEKDAYS[d.getUTCDay()]}, ${dateText(d.getTime())}`;
}
export function timeText(t) {
  const [h, m] = t.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}
export const today = () => new Date().toISOString().slice(0, 10);
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
