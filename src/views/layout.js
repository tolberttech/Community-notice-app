import { html } from '../html.js';
import { CATEGORY, COUNTIES } from '../constants.js';
import { isStaff } from '../auth.js';
import { asset } from '../assets.js';

export const icon = (name) => html`<svg class="i" aria-hidden="true"><use href="${asset('icons.svg')}#${name}"/></svg>`;
export const tile = (cat) => html`<span class="tile c-${cat}">${icon(cat)}</span>`;

const FLASH = {
  posted: 'Your notice is on the board.',
  pending: 'Thank you. A moderator will check your notice before it goes on the board.',
  saved: 'Saved.',
  deleted: 'Deleted.',
  ended: 'Marked as over.',
  reported: 'Thank you. A moderator will look at your report.',
  welcome: 'Welcome. You will get emergency alerts for your county.',
  done: 'Done.',
  password: 'Password changed. Sign in with the new one.',
  bye: 'Your account has been deleted.',
};

export function page(ctx, { title, description, image, bare = false, wide = false, robots = true }, body) {
  const { user, config } = ctx;
  const nav = (href, name, label, extra) => {
    const on = href === '/' ? ctx.path === '/' : ctx.path.startsWith(href);
    return html`<a href="${href}" class="${href === '/new' ? 'post' : ''}"${on && html` aria-current="page"`}>${icon(name)}<span>${label}</span>${extra}</a>`;
  };
  const full = title ? `${title} · ${config.appName}` : `${config.appName} · Liberia`;
  const desc = description || 'Local notices, events, school and market news, jobs and emergency alerts for communities across Liberia.';
  return html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${full}</title>
<meta name="description" content="${desc}">
<meta name="theme-color" content="#1f2766">
${!robots && html`<meta name="robots" content="noindex">`}
<meta property="og:title" content="${title || config.appName}">
<meta property="og:description" content="${desc}">
<meta property="og:site_name" content="${config.appName}">
<meta property="og:image" content="${ctx.base}${image || '/assets/icon-512.png'}">
<link rel="stylesheet" href="${asset('app.css')}">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="icon" href="/assets/icon-192.png">
<link rel="apple-touch-icon" href="/assets/icon-192.png">
<script src="${asset('app.js')}" defer></script>
</head>
<body data-user="${user?.id || ''}" data-csrf="${ctx.csrf}">
<a class="skip" href="#main">Skip to notices</a>
<header class="top"><div class="in">
<a class="brand" href="/">${icon('logo')}<span><b>${config.appName}</b><small>Liberia</small></span></a>
<nav class="nav" aria-label="Main">
${nav('/', 'home', 'Home')}
${nav('/search', 'search', 'Search')}
${nav('/new', 'plus', 'Post')}
${nav('/alerts', 'bell', 'Alerts', ctx.unread > 0 && html`<em class="count" aria-label="${ctx.unread} unread">${ctx.unread > 99 ? '99+' : ctx.unread}</em>`)}
${nav(user ? '/me' : '/login', 'user', user ? 'Me' : 'Sign in')}
</nav>
</div></header>
<div class="cloth" aria-hidden="true"></div>
<div id="status" class="status" role="status" hidden></div>
${isStaff(user) && html`<a class="modbar" href="/mod">${icon('shield')} Moderation ${ctx.queue > 0 ? html`<em class="count">${ctx.queue}</em>` : html`<span>nothing waiting</span>`}</a>`}
<main id="main" class="${wide ? 'wide' : 'narrow'}">
${ctx.flash && FLASH[ctx.flash] && html`<p class="flash" role="status">${icon('check')} ${FLASH[ctx.flash]}</p>`}
${body}
</main>
${!bare && html`<footer class="foot"><a href="/rules">Community rules</a><a href="/privacy">Privacy</a><a href="/data-saver?next=${encodeURIComponent(ctx.path)}">Data saver: ${ctx.saver ? 'on' : 'off'}</a></footer>`}
</body></html>`;
}

export const csrfField = (ctx) => html`<input type="hidden" name="_csrf" value="${ctx.csrf}">`;

// A one-button form, for actions that change something.
export const action = (ctx, url, label, { fields = {}, cls = 'btn quiet', confirm } = {}) => html`
<form method="post" action="${url}" class="inline"${confirm && html` data-confirm="${confirm}"`}>${csrfField(ctx)}
${Object.entries(fields).map(([k, v]) => html`<input type="hidden" name="${k}" value="${v}">`)}<button class="${cls}">${label}</button></form>`;

export function field(name, label, { value = '', error, hint, type = 'text', attrs, optional, area } = {}) {
  const described = [hint && `h-${name}`, `e-${name}`].filter(Boolean).join(' ');
  return html`<div class="field"><label for="f-${name}">${label}${optional && html` <small>(you can skip this)</small>`}</label>
${hint && html`<p class="hint" id="h-${name}">${hint}</p>`}
${area
    ? html`<textarea id="f-${name}" name="${name}" aria-describedby="${described}" ${attrs}>${value}</textarea>`
    : html`<input id="f-${name}" name="${name}" type="${type}" value="${value}" aria-describedby="${described}" ${attrs}>`}
<p class="err" id="e-${name}">${error}</p></div>`;
}

export const countySelect = ({ name = 'county', value, label, all, error, id = `f-${name}` }) => html`<div class="field"><label for="${id}">${label}</label>
<select id="${id}" name="${name}" aria-describedby="e-${name}">${all ? html`<option value="all"${value === 'all' && html` selected`}>${all}</option>` : !value && html`<option value="">Choose county</option>`}
${COUNTIES.map((c) => html`<option${c === value && html` selected`}>${c}</option>`)}</select><p class="err" id="e-${name}">${error}</p></div>`;

export const formError = (errors) => html`<p class="formerr" role="alert" id="e-form">${errors?.form}</p>`;

export const catName = (id) => CATEGORY[id]?.name || id;

export const message = (ctx, title, text, links) => page(ctx, { title, robots: false }, html`<section class="blank"><h1>${title}</h1><p>${text}</p>${links || html`<a class="btn" href="/">Go to the board</a>`}</section>`);
