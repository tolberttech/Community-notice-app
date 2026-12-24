# Community Notice

A community notice board for Liberia: emergencies, announcements, events, school, church and mosque, market, jobs and news. Built for low-cost phones and slow internet.

## Run it

Needs Node.js 22.13 or newer. There is no other service to install.

```sh
npm install
DATA_DIR=data-demo npm run seed-demo   # optional: made-up people and notices
DATA_DIR=data-demo npm start           # http://localhost:3000
npm test
```

The seed script prints the demo sign-ins. For a real board, skip the seed, start the app, create your own account in it, then make yourself the first admin:

```sh
npm run make-admin -- 0886123456
```

## Put it online

### On Render

`render.yaml` sets up the server, the permanent disk and HTTPS.

1. Sign in at [dashboard.render.com](https://dashboard.render.com) with GitHub.
2. Choose **New > Blueprint**, pick this repository and apply. A card is needed: the free plan has no permanent disk.
3. When it is live, open the `onrender.com` address and create your own account in the app.
4. In Render, open the service's **Shell** and run `npm run make-admin -- 0886123456` with your number.

For your own domain, add it under the service's Settings, then set `PUBLIC_URL` to `https://your-domain`.

### Anywhere else

It must be on HTTPS: installing the app, offline use and phone alerts do not work without it.

| Variable | Meaning |
| --- | --- |
| `NODE_ENV=production` | Requires an `https://` `PUBLIC_URL` |
| `PUBLIC_URL` | Public address, e.g. `https://notice.example.org` |
| `DATA_DIR` | Folder for the database and photos. **Must be on a permanent disk.** Default `data` |
| `TRUST_PROXY=1` | Set only when behind a reverse proxy, so real visitor addresses are seen |
| `PUSH_CONTACT` | `mailto:` address that push services can write to |
| `PORT`, `HOST`, `APP_NAME`, `LOG_LEVEL` | Optional |

A `Dockerfile` is included; mount a volume at `/data`.

Run **one** copy of the server. The database is a file, and request limits are kept in memory. Back up by copying the uploads folder and taking a safe copy of the database:

```sh
sqlite3 data/notice.db "VACUUM INTO 'backup.db'"
```

`notice.db` also holds the keys for phone alerts. If it is lost, everybody has to turn alerts on again.

## How it works

- **Pages are plain HTML from the server.** Reading, posting, commenting and moderating all work with JavaScript off. `public/app.js` only adds comfort.
- **Slow internet.** Pages are compressed and unchanged pages are not sent again. Photos are shrunk on the phone before upload and again on the server. Data saver replaces photos with a "Show photo (24 KB)" button.
- **No internet.** `public/sw.js` keeps pages already read. If the network takes over 5 seconds it shows the saved copy and says how old it is. Notices and comments written offline wait in an outbox on the phone and are sent, once, when the app is open with a connection.
- **Shared phones.** Signing out removes saved pages and stops that person's alerts on the phone.

| Path | What is there |
| --- | --- |
| `src/app.js` | Server, sessions, access checks, error pages |
| `src/routes/`, `src/views/` | What each address does, and its HTML |
| `src/db.js` | Database tables and migrations |
| `src/notify.js` | In-app and phone alerts |
| `src/constants.js` | Categories, counties, report reasons |

## Moderation

| Who posts | Ordinary notice | Emergency |
| --- | --- | --- |
| New member | Waits for a moderator | Waits |
| Member with an approved notice | Goes up at once | Waits |
| Verified organization, moderator, admin | Goes up at once | Goes up at once and alerts the county |

- Three reports from different people hide a notice or comment until a moderator decides. Verified organizations are exempt, so a group cannot silence a clinic.
- Taking a notice down means that member's next notice waits for a moderator again.
- Moderators approve, take down, verify, suspend and make password reset codes. Only admins change roles. Every decision is in the Record.

## Know before launch

- **Phone numbers are not confirmed by SMS.** Somebody could register a number that is not theirs. Fixing this needs an SMS provider.
- **Forgotten passwords go through a moderator**, who should call the registered number before giving out a code.
- Phone alerts work on Android browsers, and on iPhone (iOS 16.4 or newer) after adding the app to the Home Screen. They do not work in Opera Mini, where alerts show inside the app.
- `node:sqlite` is still marked experimental in Node 22. Stay on the Node version you tested.
- Have local moderators ready, and get legal advice on the rules and privacy text in `src/views/info.js`.
