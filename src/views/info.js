import { html } from '../html.js';
import { REPORTS_TO_HIDE } from '../constants.js';
import { page } from './layout.js';

export const rulesPage = (ctx) => page(ctx, { title: 'Community rules' }, html`<div class="body"><h1>Community rules</h1>
<p>This board belongs to everybody. Keep it true, useful and safe.</p>
<h2>Do</h2><ul><li>Post what you know is true. Say where and when.</li><li>Mark a notice as over when it is finished.</li><li>Report anything that looks false or dangerous.</li></ul>
<h2>Do not</h2><ul><li>Post rumors, or a false emergency.</li><li>Insult any person, tribe, religion or party.</li><li>Threaten people or call for violence.</li><li>Ask for money for a job, or sell stolen or illegal things.</li><li>Share another person’s private information or photo without permission.</li><li>Post sexual content.</li></ul>
<h2>How we check</h2><ul><li>A moderator checks the first notice from every new member.</li><li>A moderator checks every emergency before alerts go out, unless it comes from a verified organization.</li><li>When ${REPORTS_TO_HIDE} people report the same thing, it is hidden until a moderator looks. Notices from verified organizations stay up while they are checked.</li><li>People who break the rules can lose their account.</li></ul></div>`);

export const privacyPage = (ctx) => page(ctx, { title: 'Privacy' }, html`<div class="body"><h1>Privacy</h1>
<h2>What we keep</h2><ul><li>Your name, phone number, county and community.</li><li>What you post, comment, like and report.</li><li>A secret form of your password. Nobody can read the password itself.</li></ul>
<h2>What others see</h2><ul><li>Your name, county, community and what you post.</li><li>A contact number only when you add one to a notice.</li><li>Never the phone number you sign in with. Only moderators see that, to help you when you are locked out.</li><li>Moderators can see who sent a report. The person reported cannot.</li></ul>
<h2>Photos</h2><p>We remove hidden information, such as the location, from every photo.</p>
<h2>Leaving</h2><p>Delete your account in Settings. Your notices, comments and phone number are removed. Moderators’ records of past decisions are kept.</p></div>`);
