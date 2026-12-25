# How to put the app online

## The live site

The app is on Hostinger (Premium plan) at **https://check.dreamlineachieveracademy.in**, separate from the WordPress website.

- **Secret settings:** hPanel > Websites > check.dreamlineachieveracademy.in > Manage > Environment variables. Never in GitHub or a chat.
- **Start file:** `src/hostinger.cjs`, Node.js 22, no build command.
- **To put a new version online:** run `scripts/pack-live.sh`. It packs the last commit in the `live-package` branch. Then
  download that branch to the folder `pkg` of the site and build from `pkg/app.zip`. If GitHub is connected in hPanel,
  the site can build from `main` by itself and none of this is needed.

The rest of this page is for using another hosting website instead.

## Before you start

Do not go live until all of these are true:

- [ ] You checked 2–3 real papers in the app and the marks were close to your own marks.
- [ ] A result appeared in your real Google Sheet (or you decided to connect it later).
- [ ] You can log in as admin on your computer.

## What you need and what it costs

| Service | For | Cost each month |
|---|---|---|
| Hosting (choose one below) | Runs the app day and night | about $5–$25 |
| MongoDB Atlas | Saves accounts, marks and pages | Free plan: 512 MB, no backups. Flex plan: about $8–$30, 5 GB |
| Checking account (platform.claude.com) | Checking papers | What you use, up to `MONTHLY_LIMIT_USD` ($25) |
| Google Sheet | Results | Free |

The app needs a server with **at least 1 GB of memory** that is **always on**. In a test, a 46 MB scanned PDF used about
0.8 GB. Do not use a free plan that sleeps, a 512 MB plan, or a "serverless" service such as Vercel or Netlify, because
checking continues in the background after you close the page.

| Hosting | Plan | Price seen in December 2026 |
|---|---|---|
| Railway | Hobby | $5 a month including $5 of use; more use costs extra (about $10 for each GB of memory in use all month) |
| Render | Standard, 2 GB | $25 a month, always the same |

Railway is likely to be cheaper for one academy, because it charges for the memory really used. Set a spending limit
there if it is offered. These prices come from search results, so check the hosting website before you pay.

## Step 1: Prepare the database

1. Open MongoDB Atlas > **Network Access** > **Add IP Address** > **Allow access from anywhere** (`0.0.0.0/0`).
   Live servers often change their address, so this is needed. The database password now protects your data alone.
2. So open **Database Access** > your user > **Edit** > **Edit Password** > **Autogenerate Secure Password** > copy it >
   **Update User**.
3. Put the new password in `MONGODB_URI` in the `.env` file on your computer and check that the app still starts.

## Step 2: Create the server

Button names can be a little different on each website.

1. Make an account on the hosting website and choose **sign in with GitHub**.
2. Create a new project (Railway) or a new **Web Service** (Render) from a GitHub repository.
3. Choose only **dreamline-question-paper-checker-backend**. The website screens are already inside it, in the `web`
   folder, so the frontend repository is not needed there.
4. Use these settings:

| Setting | Value |
|---|---|
| Branch | `main` |
| Region | Singapore, or the nearest to India |
| Build command | `npm ci --omit=dev` |
| Start command | `npm start` |
| Health check path | `/healthz` |
| Number of servers (replicas) | 1 |

5. Get the web address. On Railway: **Settings > Networking > Generate Domain**. On Render it is shown at the top.
   It looks like `https://something.up.railway.app` or `https://something.onrender.com`.

## Step 3: Add the secret settings

Open **Variables** (Railway) or **Environment** (Render) and add these. Copy the values from the `.env` file on your
computer, **without the quote marks** at the start and end.

| Name | Value |
|---|---|
| `NODE_ENV` | `production` |
| `APP_ORIGIN` | The web address from Step 2, starting with `https://` and with no `/` at the end |
| `TRUST_PROXY` | `1` (you check this in Step 4) |
| `MALLOC_ARENA_MAX` | `2` (uses less memory) |
| `MONGODB_URI` | from `.env` |
| `SIGNUP_SECRET` | from `.env` |
| `ADMIN_EMAIL` | from `.env` |
| `ANTHROPIC_API_KEY` | from `.env` |
| `MONTHLY_LIMIT_USD` | from `.env` |
| `FILE_DAYS` | from `.env` |
| `STORAGE_LIMIT_MB` | `400` for the free MongoDB plan, `4000` for the Flex plan |
| `GOOGLE_SHEET_ID` | from `.env` |
| `GOOGLE_SERVICE_ACCOUNT_EMAIL` | from `.env` |
| `GOOGLE_PRIVATE_KEY` | from `.env`, the whole long line with every `\n` in it |

Do not add `PORT`; the hosting website sets it. Never send these values to anyone, and never put them in GitHub or a chat.

Save and deploy. The log should say **"Backend is running on port ..."**.

## Step 4: Check the live app

1. Open the web address. You should see the login page with a lock sign (https).
2. Log in with the same admin account. The live app uses the same database, so your tests and results are there.
3. **Important:** open **Cost and problems** and look at "Your internet address, as the app sees it". Search Google for
   "what is my ip". Both must be the same address (one may show the longer IPv6 kind; then try from mobile data too).
   If they are different, change `TRUST_PROXY` to `2`, deploy and look again, then `3`. This keeps the login limits working.
4. Upload one test with 1 student, check it, approve it, download the report, and look at the Google Sheet.
5. Open the address on your phone and log in there.
6. Ask one teacher to sign up, and approve them in **Teachers**.

From now on use only the live address. Close the two windows on your computer: if both run, both do the background work.

## Updating later

1. The new version is pushed to `main` on GitHub. The hosting website normally installs it by itself in a few minutes.
2. For the person who changes the screens: run `npm run release` in the frontend. It puts the finished website into the
   `web` folder of the backend (both folders must be side by side). Then commit and push both repositories.

## Every month

- Look at **Cost and problems**, and at the bill of the hosting website and the checking account.
- The free MongoDB plan has **no backups**. The Google Sheet keeps the marks, but not the feedback. For automatic
  backups, use a paid MongoDB plan.

## If something is wrong

| You see | Do this |
|---|---|
| "Some settings in the .env file are missing or wrong" in the log | It names the setting. Correct it in Variables. |
| "Could not connect to the database" | Check Step 1 and the password in `MONGODB_URI`. |
| "Please open the app at …" when you log in | `APP_ORIGIN` is not exactly the web address in your browser. |
| "Too many attempts" for everybody | `TRUST_PROXY` is wrong. See Step 4. |
| The app restarts during a big PDF | The server has too little memory. Use at least 1 GB. |
| A key was shown to someone | Make a new key, change it in Variables and in `.env`, and delete the old key. |

To take the app offline, press **Suspend** or delete the service on the hosting website. Your data stays in MongoDB.
