import { html, ago, plural } from '../html.js';
import { CATEGORIES } from '../constants.js';
import { action, countySelect, csrfField, field, formError, icon, page, tile } from './layout.js';

const next = (n) => n && html`<input type="hidden" name="next" value="${n}">`;
const phoneField = (v, e, hint) => field('phone', 'Phone number', { value: v, error: e, type: 'tel', hint, attrs: html`autocomplete="username" required placeholder="0886 123 456"` });
const passField = (label, e, mode, name = 'password') => field(name, label, {
  type: 'password', error: e, hint: mode === 'new-password' ? 'At least 8 letters or numbers' : null,
  attrs: html`autocomplete="${mode}" required data-reveal${mode === 'new-password' && html` minlength="8"`}`,
});

export const loginPage = (ctx, { values: v = {}, errors: e = {} }) => page(ctx, { title: 'Sign in', robots: false }, html`
<h1>Sign in</h1>
<form method="post" action="/login" class="stack">${next(v.next)}${formError(e)}
${phoneField(v.phone, e.phone)}${passField('Password', e.password, 'current-password')}
<button class="btn big">Sign in</button></form>
<p>New here? <a href="/join${v.next ? `?next=${encodeURIComponent(v.next)}` : ''}">Create a free account</a></p>
<p><a href="/reset">I forgot my password</a></p>`);

export const joinPage = (ctx, { values: v = {}, errors: e = {} }) => page(ctx, { title: 'Create account', robots: false }, html`
<h1>Create a free account</h1>
<form method="post" action="/join" class="stack">${next(v.next)}${formError(e)}
${field('name', 'Your name', { value: v.name, error: e.name, hint: 'People see this name on your notices', attrs: html`autocomplete="name" maxlength="50" required` })}
${phoneField(v.phone, e.phone, 'You sign in with this. It is never shown to other people.')}
<div class="two">${countySelect({ value: v.county, label: 'Your county', error: e.county })}
${field('community', 'Town or community', { value: v.community, error: e.community, attrs: html`maxlength="60"` })}</div>
${passField('Choose a password', e.password, 'new-password')}
<button class="btn big">Create account</button>
<p class="dim">You agree to the <a href="/rules">community rules</a>. See what we keep in <a href="/privacy">privacy</a>.</p></form>
<p>Already have an account? <a href="/login">Sign in</a></p>`);

export const resetPage = (ctx, { values: v = {}, errors: e = {} }) => page(ctx, { title: 'Forgot password', robots: false }, html`
<h1>Forgot your password?</h1>
<ol class="steps"><li>Contact a moderator in your community and ask for a reset code. They will check that it is you.</li><li>Enter the code here within 24 hours.</li></ol>
<form method="post" action="/reset" class="stack">${formError(e)}
${phoneField(v.phone, e.phone)}
${field('code', 'Reset code', { error: e.code, attrs: html`autocomplete="one-time-code" autocapitalize="characters" required maxlength="20"` })}
${passField('New password', e.password, 'new-password')}<button class="btn big">Change password</button></form>`);

const STATUS = { pending: 'Waiting for moderator', hidden: 'Hidden, being checked', removed: 'Taken down' };

export const mePage = (ctx, { posts }) => page(ctx, { title: 'Me', robots: false }, html`
<h1>${ctx.user.name}</h1>
<p class="meta">${icon('pin')}${[ctx.user.community, ctx.user.county].filter(Boolean).join(', ')}${ctx.user.verified ? html` · ${icon('check')} ${ctx.user.org_name || 'Verified'}` : null}</p>
<div class="rowlinks"><a class="btn quiet" href="/me/settings">Settings</a> ${action(ctx, '/logout', 'Sign out')}</div>
<div id="outbox" hidden></div>
<h2 class="sub">My notices</h2>
${posts.length ? html`<ul class="mine">${posts.map((p) => html`<li>${tile(p.category)}<div><a href="/n/${p.id}">${p.title}</a>
<p class="meta"><b>${STATUS[p.status] || (p.ended_at || p.expires_at < Date.now() ? 'Over' : 'On the board')}</b> · ${ago(p.published_at || p.created_at)} · ${plural(p.like_count, 'like')} · ${plural(p.comment_count, 'comment')}</p></div></li>`)}</ul>`
    : html`<div class="blank"><p>You have not posted anything yet.</p><a class="btn" href="/new">Post a notice</a></div>`}`);

export const settingsPage = (ctx, { values: v, errors: e = {}, follows, section }) => page(ctx, { title: 'Settings', robots: false }, html`
<h1>Settings</h1>
<form method="post" action="/me/settings" class="stack">${csrfField(ctx)}
${field('name', 'Your name', { value: v.name, error: e.name, attrs: html`maxlength="50" required` })}
<div class="two">${countySelect({ value: v.county, label: 'Your county', error: e.county })}
${field('community', 'Town or community', { value: v.community, error: e.community, attrs: html`maxlength="60"` })}</div>
<fieldset class="reasons" id="notify"><legend>Alert me about</legend>
<label class="check"><input type="checkbox" name="notify_emergency" value="1"${v.notify_emergency ? html` checked` : null}> ${tile('emergency')} Emergencies in my county</label>
${CATEGORIES.filter((c) => c.id !== 'emergency').map((c) => html`<label class="check"><input type="checkbox" name="follow" value="${c.id}"${follows.includes(c.id) && html` checked`}> ${tile(c.id)} ${c.name}</label>`)}
<label class="check"><input type="checkbox" name="notify_comments" value="1"${v.notify_comments ? html` checked` : null}> <span class="tile">${icon('comment')}</span> Comments on my notices</label></fieldset>
<button class="btn big">Save settings</button></form>
<section class="panel"><h2>Change password</h2><form method="post" action="/me/password" class="stack">${csrfField(ctx)}${formError(section === 'password' && e)}
${passField('Password now', null, 'current-password', 'current')}${passField('New password', section === 'password' && e.password, 'new-password')}<button class="btn">Change password</button></form></section>
<section class="panel"><h2>Delete my account</h2><p>This removes your notices, comments and phone number. It cannot be undone.</p>
<form method="post" action="/me/delete" class="stack" data-confirm="Delete your account and everything you posted?">${csrfField(ctx)}${formError(section === 'delete' && e)}
<div class="field"><label for="f-delpass">Your password</label><input id="f-delpass" name="current" type="password" autocomplete="current-password" required></div><button class="btn danger">Delete my account</button></form></section>`);

export const alertsPage = (ctx, { items, vapid }) => page(ctx, { title: 'Alerts', robots: false }, html`
<h1>Alerts</h1>
<div class="pushbox" id="push" data-key="${vapid}" hidden><p><b>Get alerts on this phone,</b> even when the app is closed.</p><button class="btn" type="button">${icon('bell')} Turn on phone alerts</button></div>
<p><a href="/me/settings#notify">Choose what you are alerted about</a></p>
${items.length ? html`<ul class="mine">${items.map((n) => html`<li class="${n.read_at ? '' : 'new'}"><span class="tile c-${n.kind}">${icon(n.kind === 'moderation' ? 'shield' : n.kind)}</span><div><a href="${n.url}">${n.text}</a><p class="meta">${!n.read_at && html`<b>New</b> · `}${ago(n.created_at)}</p></div></li>`)}</ul>`
    : html`<p class="blank">No alerts yet. Emergencies in ${ctx.user.county} will show here.</p>`}`);
