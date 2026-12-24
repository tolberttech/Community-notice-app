import { html, ago, dateText, plural, richText } from '../html.js';
import { REPORT_REASONS } from '../constants.js';
import { displayPhone, isStaff } from '../auth.js';
import { action, catName, csrfField, field, icon, page, tile } from './layout.js';

const tabs = (ctx) => html`<nav class="tabs" aria-label="Moderation">${[['/mod', 'Waiting'], ['/mod/users', 'People'], ['/mod/log', 'Record']].map(([h, l]) =>
  html`<a href="${h}"${(h === '/mod' ? !/^\/mod\/(users|log)/.test(ctx.path) : ctx.path.startsWith(h)) && html` aria-current="page"`}>${l}</a>`)}</nav>`;

const shell = (ctx, title, body) => page(ctx, { title, robots: false, bare: true }, html`${tabs(ctx)}${body}`);

const queueRow = (href, cat, title, lines) => html`<li>${cat ? tile(cat) : html`<span class="tile">${icon('comment')}</span>`}<div><a href="${href}">${title}</a>${lines.map((l) => l && html`<p class="meta">${l}</p>`)}</div></li>`;

export const queuePage = (ctx, { pending, reportedPosts, reportedComments }) => shell(ctx, 'Moderation', html`
<h1>Waiting for you</h1>
${!pending.length && !reportedPosts.length && !reportedComments.length && html`<p class="blank">Nothing is waiting. Good work.</p>`}
${pending.length > 0 && html`<h2 class="sub">New notices to check</h2><ul class="mine">${pending.map((p) => queueRow(`/mod/post/${p.id}`, p.category, p.title, [html`${catName(p.category)} · ${p.author} · ${p.county || 'All Liberia'} · ${ago(p.edited_at || p.created_at)}`]))}</ul>`}
${reportedPosts.length > 0 && html`<h2 class="sub">Reported notices</h2><ul class="mine">${reportedPosts.map((p) => queueRow(`/mod/post/${p.id}`, p.category, p.title, [html`<b>${plural(p.n, 'report')}</b> · ${p.author}${p.status === 'hidden' && ' · hidden for now'}`]))}</ul>`}
${reportedComments.length > 0 && html`<h2 class="sub">Reported comments</h2><ul class="mine">${reportedComments.map((c) => queueRow(`/mod/comment/${c.id}`, null, c.body.slice(0, 120), [html`<b>${plural(c.n, 'report')}</b> · ${c.author}${c.status === 'hidden' && ' · hidden for now'}`]))}</ul>`}`);

export const reviewPage = (ctx, { kind, item, author, reports }) => {
  const url = `/mod/${kind}/${item.id}`;
  const shown = item.status === 'published' || item.status === 'visible';
  const gone = item.status === 'deleted';
  return shell(ctx, 'Check', html`
<article class="review">
${kind === 'post' ? html`<p class="band c-${item.category}"><span>${icon(item.category)}${catName(item.category)}</span></p><h1>${item.title}</h1>` : html`<h1>Comment on “${item.post_title}”</h1>`}
<p class="meta">Status: <b>${item.status}</b> · ${ago(item.created_at)}${kind === 'post' && html` · ${[item.community, item.county || 'All Liberia'].filter(Boolean).join(', ')}`} · <a href="/n/${kind === 'post' ? item.id : item.post_id}">Open notice</a></p>
<div class="body">${richText(item.body, false)}</div>
${item.contact_phone && html`<p>Contact number: ${displayPhone(item.contact_phone)}</p>`}
${item.image && html`<img class="photo" src="/img/${item.image}.webp" width="${item.image_w}" height="${item.image_h}" alt="Photo posted with this notice">`}
</article>
<section class="panel"><h2>Posted by</h2><p><a href="/mod/users/${author.id}">${author.name}</a>${author.verified ? html` ${icon('check')} ${author.org_name}` : null} · joined ${dateText(author.created_at)} · ${plural(author.posts, 'notice')}, ${author.removed} taken down</p></section>
${reports.length > 0 && html`<section class="panel"><h2>Reports</h2><ul class="plain">${reports.map((r) => html`<li><b>${REPORT_REASONS[r.reason]}</b>${r.open ? null : ' (settled)'} · ${r.reporter} · ${ago(r.created_at)}${r.note && html`<br>${r.note}`}</li>`)}</ul></section>`}
${!gone && html`<section class="panel decide">
${(!shown || reports.some((r) => r.open)) && html`<form method="post" action="${url}">${csrfField(ctx)}<input type="hidden" name="do" value="approve">
${kind === 'post' && item.category === 'emergency' && !item.published_at && html`<p><b>Approving sends an alert to everybody in ${item.county ? `${item.county} County` : 'Liberia'}.</b> Confirm it is true first.</p>`}
<button class="btn big">${shown ? 'It is fine, keep it' : 'Approve and show it'}</button></form>`}
${item.status !== 'removed' && html`<form method="post" action="${url}" class="stack">${csrfField(ctx)}<input type="hidden" name="do" value="remove">
${field('note', 'Reason for taking it down', { hint: 'The person who posted it will see this', attrs: html`maxlength="300" required` })}
<button class="btn danger">Take it down</button></form>`}</section>`}`);
};

export const usersPage = (ctx, { q, users }) => shell(ctx, 'People', html`
<h1>People</h1><form action="/mod/users" class="row"><label class="sr" for="uq">Name or phone</label><input id="uq" name="q" type="search" value="${q}" placeholder="Name or phone number"><button class="btn">Find</button></form>
<ul class="mine">${users.map((u) => html`<li><span class="tile">${icon('user')}</span><div><a href="/mod/users/${u.id}">${u.name}</a><p class="meta">${displayPhone(u.phone)} · ${u.county}${u.role !== 'member' && ` · ${u.role}`}${u.verified ? ` · verified: ${u.org_name}` : ''}${u.status === 'suspended' && html` · <b>suspended</b>`}</p></div></li>`)}</ul>
${!users.length && html`<p class="blank">Nobody found.</p>`}`);

export const userPage = (ctx, { u, stats, code }) => {
  const url = `/mod/users/${u.id}`;
  const admin = ctx.user.role === 'admin';
  const canTouch = u.id !== ctx.user.id && (admin || !isStaff(u));
  return shell(ctx, u.name, html`
<h1>${u.name}</h1>
<p class="meta">${displayPhone(u.phone)} · ${[u.community, u.county].filter(Boolean).join(', ')} · joined ${dateText(u.created_at)} · ${u.role} · <b>${u.status}</b></p>
<p>${plural(stats.posts, 'notice')}, ${stats.removed} taken down. <a href="/u/${u.id}">See their notices</a></p>
${code && html`<div class="panel"><h2>Reset code</h2><p class="code">${code}</p><p>Give this only to the owner of ${displayPhone(u.phone)}. Call that number yourself to be sure. It works once, for 24 hours, and will not be shown again.</p></div>`}
${canTouch && html`
<section class="panel"><h2>Verified account</h2><p>For schools, churches, mosques, clinics, county offices and groups you have confirmed. Their notices and emergencies go out at once.</p>
<form method="post" action="${url}" class="stack">${csrfField(ctx)}<input type="hidden" name="do" value="${u.verified ? 'unverify' : 'verify'}">
${!u.verified && field('org_name', 'Name of the organization', { value: u.org_name, attrs: html`maxlength="70" required` })}
${u.verified ? html`<p>Verified as <b>${u.org_name}</b></p>` : null}<button class="btn${u.verified ? ' quiet' : ''}">${u.verified ? 'Remove verification' : 'Verify'}</button></form></section>
<section class="panel"><h2>Forgot password</h2>${action(ctx, url, 'Make a reset code', { fields: { do: 'reset' } })}</section>
<section class="panel"><h2>${u.status === 'suspended' ? 'Suspended' : 'Suspend'}</h2>${u.status === 'suspended'
    ? action(ctx, url, 'Let them back in', { fields: { do: 'restore' } })
    : html`<form method="post" action="${url}" class="stack">${csrfField(ctx)}<input type="hidden" name="do" value="suspend"><p>Signs them out and takes down all their notices and comments.</p>${field('note', 'Reason, for the record', { attrs: html`maxlength="300" required` })}<button class="btn danger">Suspend account</button></form>`}</section>
${admin && html`<section class="panel"><h2>Role</h2><form method="post" action="${url}" class="row">${csrfField(ctx)}<input type="hidden" name="do" value="role"><label class="sr" for="role">Role</label><select id="role" name="role">${['member', 'moderator', 'admin'].map((r) => html`<option${r === u.role && html` selected`}>${r}</option>`)}</select><button class="btn">Change role</button></form></section>`}`}`);
};

export const logPage = (ctx, rows) => shell(ctx, 'Record', html`<h1>Record</h1><p class="dim">Every moderation decision, newest first.</p>
<ul class="plain">${rows.map((r) => html`<li><b>${r.actor}</b> ${r.action} <a href="/mod/${r.target}">${r.target}</a> · ${ago(r.created_at)}${r.note && html`<br>${r.note}`}</li>`)}</ul>`);
