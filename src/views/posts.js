import { html, ago, dayText, timeText, dateText, richText, plural, today } from '../html.js';
import { CATEGORIES, REPORT_REASONS } from '../constants.js';
import { displayPhone, isOfficial, isStaff } from '../auth.js';
import { action, catName, countySelect, csrfField, field, formError, icon, page, tile } from './layout.js';

const place = (p) => [p.community, p.county || 'All Liberia'].filter(Boolean).join(', ');
const kb = (bytes) => `${Math.max(1, Math.round(bytes / 1024))} KB`;

export const byline = (p) => (p.verified
  ? html`<span class="by">${p.org_name || p.author}<span class="ok" title="Checked by moderators">${icon('check')}<span class="sr">verified</span></span></span>`
  : html`<span class="by">${p.author}</span>`);

const when = (p) => p.on_date && html`<span class="when">${icon(p.category === 'jobs' ? 'clock' : 'event')}${p.category === 'jobs' ? 'Apply by ' : ''}${dayText(p.on_date)}${p.on_time && `, ${timeText(p.on_time)}`}</span>`;

export function feedItem(ctx, p) {
  const summary = p.body.length > 150 ? `${p.body.slice(0, 150).trimEnd()}…` : p.body;
  return html`<li class="item c-${p.category}">
${tile(p.category)}
<div class="txt"><p class="kind">${catName(p.category)}</p>
<h2><a href="/n/${p.id}">${p.title}</a></h2>
<p class="sum">${summary}</p>${when(p)}
<p class="meta">${icon('pin')}${place(p)} · ${ago(p.published_at || p.created_at)}</p>
<p class="meta">${byline(p)}${p.like_count > 0 && html`<span class="n">${icon('heart')}${p.like_count}<span class="sr"> likes</span></span>`}${p.comment_count > 0 && html`<span class="n">${icon('comment')}${p.comment_count}<span class="sr"> comments</span></span>`}</p></div>
${p.image && !ctx.saver && html`<img class="thumb" src="/img/${p.image}.t.webp" width="88" height="88" alt="" loading="lazy">`}
</li>`;
}

const alertBlock = (p) => html`<li><a class="alert" href="/n/${p.id}">${icon('emergency')}<span><b>${p.title}</b><small>${place(p)} · ${ago(p.published_at)}</small></span></a></li>`;

function feedUrl(q, change) {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...q, ...change })) if (v) params.set(k, v);
  const s = params.toString();
  return s ? `/?${s}` : '/';
}

export function feedPage(ctx, { county, cat, alerts, posts, next, older }) {
  const where = county === 'all' ? 'All Liberia' : `${county} County`;
  const heading = cat ? catName(cat) : 'Latest notices';
  return page(ctx, { title: cat ? `${heading}, ${where}` : '', wide: true }, html`
<div class="cols">
<aside class="rail">
<form class="where" action="/" method="get" data-auto>
${countySelect({ value: county, label: 'Show notices for', all: 'All Liberia', id: 'where' })}
${cat && html`<input type="hidden" name="cat" value="${cat}">`}<button class="btn small">Show</button></form>
<nav class="cats" aria-label="Kinds of notices">
<a href="${feedUrl({ county })}"${!cat && html` aria-current="true"`}><span class="tile">${icon('logo')}</span><span>All</span></a>
${CATEGORIES.map((c) => html`<a href="${feedUrl({ county, cat: c.id })}"${cat === c.id && html` aria-current="true"`}>${tile(c.id)}<span>${c.name}</span></a>`)}
</nav></aside>
<section class="feed">
${alerts.length > 0 && html`<ul class="alerts" aria-label="Active emergencies">${alerts.map(alertBlock)}</ul>`}
<h1>${heading}<small>${where}</small></h1>
${posts.length
    ? html`<ul class="list">${posts.map((p) => feedItem(ctx, p))}</ul>`
    : html`<div class="blank"><p>${older ? 'No more notices.' : `No ${cat ? catName(cat).toLowerCase() : ''} notices for ${where} right now.`}</p>
<a class="btn" href="/new${cat ? `?cat=${cat}` : ''}">Post the first one</a>${county !== 'all' && html` <a class="btn quiet" href="${feedUrl({ county: 'all', cat })}">See all Liberia</a>`}</div>`}
${next && html`<a class="btn quiet more" href="${feedUrl({ county, cat, before: next })}">Show older notices</a>`}
${!ctx.user && html`<p class="join"><b>Get emergency alerts for your county.</b> <a href="/join">Create a free account</a> to post, comment and be notified.</p>`}
</section></div>`);
}

export function searchPage(ctx, { q, county, cat, posts, more, pageNo }) {
  const url = (n) => `/search?${new URLSearchParams({ q, county, cat: cat || '', page: n })}`;
  return page(ctx, { title: q ? `Search: ${q}` : 'Search', robots: false }, html`
<h1>Search</h1>
<form class="search" action="/search" method="get" role="search">
<label class="sr" for="q">What are you looking for?</label>
<div class="row"><input id="q" name="q" type="search" value="${q}" placeholder="Try rice, clinic, driver, Ganta" maxlength="80" enterkeyhint="search"><button class="btn">${icon('search')} Search</button></div>
<div class="two">${countySelect({ value: county, label: 'Where', all: 'All Liberia', id: 's-county' })}
<div class="field"><label for="s-cat">Kind</label><select id="s-cat" name="cat"><option value="">All kinds</option>${CATEGORIES.map((c) => html`<option value="${c.id}"${c.id === cat && html` selected`}>${c.name}</option>`)}</select></div></div>
</form>
${posts && html`<h2 class="sub">${posts.length ? `Results for “${q}”` : `Nothing found for “${q}”`}</h2>
${posts.length ? html`<ul class="list">${posts.map((p) => feedItem(ctx, p))}</ul>` : html`<p>Check the spelling, use fewer words, or search all Liberia.</p>`}
<p class="pager">${pageNo > 1 && html`<a class="btn quiet" href="${url(pageNo - 1)}">Back</a>`} ${more && html`<a class="btn quiet" href="${url(pageNo + 1)}">More results</a>`}</p>`}`);
}

const TIPS = {
  jobs: 'A real employer will never ask you to pay money to get a job.',
  market: 'See the goods before you pay. Do not send mobile money to people you do not know.',
};

const STATUS_NOTE = {
  pending: 'Waiting for a moderator. Only you can see this notice.',
  hidden: 'Hidden while a moderator checks reports about it.',
  removed: 'A moderator took this notice down.',
};

export function postPage(ctx, p, { comments, liked, mine }) {
  const { user } = ctx;
  const over = p.ended_at || p.expires_at < Date.now();
  const live = p.status === 'published';
  const link = `${ctx.base}/n/${p.id}`;
  const shareText = `${p.category === 'emergency' ? 'EMERGENCY: ' : ''}${p.title} (${place(p)})`;
  return page(ctx, {
    title: p.title, description: p.body.slice(0, 160), robots: live,
    image: live && p.image ? `/img/${p.image}.webp` : null,
  }, html`
<article class="notice c-${p.category}">
<p class="band"><a href="/?cat=${p.category}">${icon(p.category)}${catName(p.category)}</a></p>
${STATUS_NOTE[p.status] && html`<p class="note">${STATUS_NOTE[p.status]}${p.mod_note && html`<br>Moderator’s note: ${p.mod_note}`}</p>`}
${live && over && html`<p class="note">This notice is over. It is kept here for the record.</p>`}
<h1>${p.title}</h1>
<p class="meta"><a href="/u/${p.user_id}">${byline(p)}</a> · ${ago(p.published_at || p.created_at)}${p.edited_at && ' · edited'}</p>
<dl class="facts">
<div><dt>${icon('pin')}<span>Where</span></dt><dd>${place(p)}</dd></div>
${p.on_date && html`<div><dt>${icon('clock')}<span>${p.category === 'jobs' ? 'Apply by' : 'When'}</span></dt><dd>${dayText(p.on_date)}${p.on_time && html`, ${timeText(p.on_time)}`}</dd></div>`}
</dl>
<div class="body">${richText(p.body, p.verified)}</div>
${p.image && (ctx.saver
    ? html`<a class="photo-off" href="/img/${p.image}.webp" data-photo data-w="${p.image_w}" data-h="${p.image_h}">${icon('camera')} Show photo (${kb(p.image_bytes)})</a>`
    : html`<img class="photo" src="/img/${p.image}.webp" width="${p.image_w}" height="${p.image_h}" alt="Photo posted with this notice" loading="lazy">`)}
${p.contact_phone && html`<a class="btn call" href="tel:${p.contact_phone}">${icon('phone')} Call ${displayPhone(p.contact_phone)}</a>`}
${TIPS[p.category] && html`<p class="tip">${icon('shield')}<span>${TIPS[p.category]}</span></p>`}
${live && html`<div class="acts">
<form method="post" action="/n/${p.id}/like" data-like>${csrfField(ctx)}<input type="hidden" name="on" value="${liked ? 0 : 1}"><button class="act${liked && ' on'}" aria-pressed="${liked ? 'true' : 'false'}">${icon('heart')}<span>Like <b>${p.like_count || ''}</b></span></button></form>
<a class="act" href="https://wa.me/?text=${encodeURIComponent(`${shareText}\n${link}`)}" rel="noopener">${icon('comment')}<span>WhatsApp</span></a>
<a class="act" href="sms:?body=${encodeURIComponent(`${shareText} ${link}`)}" data-share="${link}" data-title="${shareText}">${icon('share')}<span>Share</span></a>
${!mine && html`<a class="act" href="/report?post=${p.id}">${icon('flag')}<span>Report</span></a>`}
</div>`}
${mine && html`<div class="own">
${p.status !== 'hidden' && html`<a class="btn quiet" href="/n/${p.id}/edit">Edit</a>`}
${live && !over && action(ctx, `/n/${p.id}/end`, p.category === 'emergency' ? 'Danger is over' : 'Mark as over')}
${action(ctx, `/n/${p.id}/delete`, 'Delete', { confirm: 'Delete this notice for good?', cls: 'btn quiet danger' })}</div>`}
${isStaff(user) && html`<p><a class="btn quiet" href="/mod/post/${p.id}">${icon('shield')} Moderate</a></p>`}
</article>
${(live || comments.length > 0) && html`<section class="comments" id="comments">
<h2>${p.comment_count ? plural(p.comment_count, 'comment') : 'Comments'}</h2>
${comments.length ? html`<ol>${comments.map((c) => html`<li id="c${c.id}"><p class="meta">${byline(c)}${c.user_id === p.user_id && html` <span class="tag">poster</span>`} · ${ago(c.created_at)}</p>
<div class="body">${richText(c.body, false)}</div>
<div class="cacts">${user && c.user_id === user.id
    ? action(ctx, `/c/${c.id}/delete`, 'Delete', { cls: 'link', confirm: 'Delete your comment?' })
    : html`<a class="link" href="/report?comment=${c.id}">Report</a>`}${isStaff(user) && html` <a class="link" href="/mod/comment/${c.id}">Moderate</a>`}</div></li>`)}</ol>` : html`<p class="dim">No comments yet.</p>`}
${live && (user ? html`<form method="post" action="/n/${p.id}/comment" data-send data-queue>${csrfField(ctx)}<input type="hidden" name="client_id" value="${ctx.uid()}">
${field('body', 'Add a comment', { area: true, attrs: html`rows="3" maxlength="600" required` })}${formError()}<button class="btn">Post comment</button></form>`
    : html`<p><a class="btn quiet" href="/login?next=/n/${p.id}">Sign in to comment</a></p>`)}
</section>`}`);
}

export function postForm(ctx, { values: v, errors: e = {}, edit }) {
  const official = isOfficial(ctx.user);
  return page(ctx, { title: edit ? 'Edit notice' : 'Post a notice', robots: false, bare: true }, html`
<h1>${edit ? 'Edit notice' : 'Post a notice'}</h1>
<form method="post" action="${edit ? `/n/${edit.id}/edit` : '/new'}" enctype="multipart/form-data" class="stack" data-send data-post${!edit && html` data-queue`}>
${csrfField(ctx)}${!edit && html`<input type="hidden" name="client_id" value="${ctx.uid()}">`}
<fieldset class="pick"><legend>What kind of notice?</legend><div>
${CATEGORIES.map((c) => html`<label><input type="radio" name="category" value="${c.id}" required${v.category === c.id && html` checked`}><span>${tile(c.id)}<b>${c.name}</b></span></label>`)}
</div><p class="err" id="e-category">${e.category}</p></fieldset>
${!official && html`<p class="tip" data-for="emergency">${icon('shield')}<span>A moderator checks every emergency before alerts go out. If somebody is in danger now, call for help first.</span></p>`}
${field('title', 'Title', { value: v.title, error: e.title, hint: 'Say the main thing in a few words', attrs: html`maxlength="90" required` })}
${field('body', 'Details', { value: v.body, error: e.body, area: true, attrs: html`rows="6" maxlength="3000" required` })}
<div class="two">
${countySelect({ value: v.county, label: 'County', all: official && 'All Liberia', error: e.county })}
${field('community', 'Town or community', { value: v.community, error: e.community, attrs: html`maxlength="60" placeholder="e.g. Red Light, Ganta"` })}
</div>
<div class="two" data-for="event jobs school worship market announce">
${field('on_date', html`<span data-label="Date" data-label-jobs="Apply by">Date</span>`, { value: v.on_date, error: e.on_date, type: 'date', hint: 'An event must have one', attrs: html`min="${edit ? '' : today()}"` })}
${field('on_time', 'Time', { value: v.on_time, error: e.on_time, type: 'time', hint: 'If there is one' })}
</div>
${field('contact_phone', 'Phone number to call', { value: v.contact_phone, error: e.contact_phone, type: 'tel', optional: true, hint: 'Everybody will see this number' })}
<div class="field"><label for="f-photo">Photo <small>(you can skip this)</small></label>
${edit?.image && html`<label class="check"><input type="checkbox" name="remove_photo" value="1"> Remove the photo that is there now</label>`}
<input id="f-photo" name="photo" type="file" accept="image/*" aria-describedby="e-photo"><p class="hint" id="photo-info"></p><p class="err" id="e-photo">${e.photo}</p></div>
${formError(e)}
<button class="btn big">${edit ? 'Save changes' : 'Post notice'}</button>
<p class="dim">By posting you agree to the <a href="/rules">community rules</a>.</p>
</form>`);
}

export function profilePage(ctx, u, posts) {
  return page(ctx, { title: u.org_name || u.name, robots: false }, html`
<h1>${byline({ ...u, author: u.name })}</h1>
<p class="meta">${icon('pin')}${place(u)} · Member since ${dateText(u.created_at)}</p>
${u.verified ? html`<p class="tip">${icon('check')}<span>Moderators have checked that this account belongs to ${u.org_name || u.name}.</span></p>` : null}
${posts.length ? html`<ul class="list">${posts.map((p) => feedItem(ctx, p))}</ul>` : html`<p class="blank">No notices on the board right now.</p>`}`);
}

export function reportPage(ctx, { target, excerpt, back, error }) {
  return page(ctx, { title: 'Report', robots: false, bare: true }, html`
<h1>Report this ${target.comment ? 'comment' : 'notice'}</h1><blockquote>${excerpt}</blockquote>
<form method="post" action="/report" class="stack">${csrfField(ctx)}
${Object.entries(target).map(([k, v]) => html`<input type="hidden" name="${k}" value="${v}">`)}
<fieldset class="reasons"><legend>What is wrong with it?</legend>
${Object.entries(REPORT_REASONS).map(([k, v]) => html`<label class="check"><input type="radio" name="reason" value="${k}" required> ${v}</label>`)}</fieldset>
<p class="err">${error}</p>
${field('note', 'Tell us more', { area: true, optional: true, attrs: html`rows="3" maxlength="400"` })}
<button class="btn">Send report</button> <a class="btn quiet" href="${back}">Cancel</a>
<p class="dim">The person who posted it will not know who reported it.</p></form>`);
}

