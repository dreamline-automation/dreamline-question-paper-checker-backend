# Dreamline Paper Checker: backend

This part does the work and keeps the secret keys. The screens are in the
[frontend repository](https://github.com/dreamline-automation/dreamline-question-paper-checker-frontend).

## Windows program (.exe)

See [WINDOWS-APP.md](WINDOWS-APP.md).

## Without installing: double-click file

Double-click **Start Paper Checker** in this folder. It prepares the app, asks the setup questions the first time, opens
the app in your browser, and puts an icon on your Desktop. Keep its window open while you use the app. Only this folder
is needed; the frontend is already inside.

## First-time setup

1. **Install Node.js:** open https://nodejs.org, download the **LTS** version, install it with the default choices.
2. **Install GitHub Desktop:** open https://desktop.github.com, install it and log in. Choose **File > Clone repository**
   and clone both `dreamline-question-paper-checker-backend` and `dreamline-question-paper-checker-frontend`.
3. **Create the database:**
   - Open https://www.mongodb.com/atlas, make an account and create a **Free** cluster.
   - When asked, create a database user. Use only letters and numbers in its password, and save it.
   - In **Network Access**, add your current IP address.
   - Click **Connect > Drivers** and copy the address that starts with `mongodb+srv://`.
   - In that address, replace `<db_password>` with the database password (remove the `<` and `>` too).
4. **Set up the backend:** in GitHub Desktop choose the backend, then **Repository > Open in Command Prompt** (or Terminal).
   Run these one at a time:

   ```bash
   npm install
   ```

   ```bash
   npm run setup
   ```

   It asks for the database address and the admin email, then shows your **signup code**. The answers are saved in `.env`
   on your computer only.
5. **Set up the frontend:** open the frontend the same way and run:

   ```bash
   npm install
   ```

## Start the app

Keep two windows open.

Backend window:

```bash
npm run dev
```

Frontend window:

```bash
npm run dev
```

Then open http://localhost:5173. **Sign up first with the admin email.** Teachers can sign up only after that.
To stop, press `Ctrl + C` in each window.

## Update to a new version

In GitHub Desktop choose each repository and click **Fetch origin**, then **Pull origin**. Stop both windows with
`Ctrl + C`, run `npm install` in each, and start both again.

## Settings

All settings are in `.env`, and `.env.example` explains each one. Never share `.env` or upload it to GitHub.
To change the signup code, edit `SIGNUP_SECRET`, save, and start the backend again.

## Checking key

1. Open https://platform.claude.com, make an account and add a small credit in **Billing**.
2. In **API keys**, create a key and copy it.
3. In the backend window run this and paste the key. It is tested for free and saved in `.env`:

   ```bash
   npm run set-key
   ```

`MONTHLY_LIMIT_USD` in `.env` is the most that can be spent in a month (a few papers already being checked can go
slightly over it). For a second safety net, also set a spend limit in the Billing page. If prices change, update
`src/services/usage.js`.

## Google Sheet

You need this only once.

1. Copy the link of your Google Sheet: the **Dreamline Tracker**, or a new empty sheet.
2. Open https://console.cloud.google.com, sign in, and create a project (for example "Paper Checker").
3. Open https://console.cloud.google.com/apis/library/sheets.googleapis.com, choose that project and press **Enable**.
4. Open https://console.cloud.google.com/iam-admin/serviceaccounts and press **Create service account**. Give it any name,
   press **Create and continue**, then **Done**. It needs no role.
5. Click the new account, then **Keys > Add key > Create new key > JSON > Create**. A file is downloaded. It is secret.
6. In the backend window run this and follow the questions. It tests everything before it saves:

   ```bash
   npm run set-sheet
   ```

7. Delete the downloaded file and empty the bin.

**With the Dreamline Tracker**, every result is also added to its **Tests** tab, and the tabs calculated from it (Students,
Test Register, Student Journey) update by themselves:

- The app adds one column, **Paper Checker ID**, at the end of Tests. Keep it: it is how a recheck finds the same row.
- Staff choose the student from the **Students** tab. The teacher comes from **Batches**, the subject from **Lists**.
- The test type is "Unit Test". You can change the type, date, chapter and teacher in the sheet; the app does not change them
  again, and students added later to the same test get the changed ones. So **Test Register** shows one line for each test.
- If a student is not found, the "Dreamline Tracker" column of the Paper Checker tab says so. Choose the student in the app
  and make the report again.
- Deleting a result in the app does not delete its row.

Results go to the "Paper Checker" tab, one row for each student and test. Approving again updates the same row. You can
sort rows, move columns and add your own columns. Do not change the headings, and keep the "Result ID" column (you may
hide it). Problems are shown to the admin on the "Cost and problems" screen.

## Forgotten password

- A teacher forgot it: the admin opens **Teachers** and presses **Forgot password**.
- The admin forgot it: run this in the backend window and type the admin's email:

  ```bash
  npm run reset-password
  ```

Both give a new password. The app then asks the person to choose their own.

## Security

- `tests/security.test.js` attacks the app in many ways. Run `npm test` after every change.
- If a secret was ever shown to someone, replace it: make a new key, then run `npm run set-key` or `npm run set-sheet`.
  For the signup code, change `SIGNUP_SECRET` in `.env` (at least 12 characters) and start the backend again.
- Run `npm audit` once a month in both folders. It should say "found 0 vulnerabilities".
- Student files may use up to `STORAGE_LIMIT_MB` (400 MB, for the free MongoDB plan). Raise it only with a bigger plan.

## Putting the app online

Follow [GOING-LIVE.md](GOING-LIVE.md).

## Reports

The logo is `assets/logo.png` and the fonts are in `assets/fonts`. To change the logo, replace that file with a square
PNG of the same name and restart the backend.

## Tests

```bash
npm test
```

The first run downloads a small test database. Your real data is not touched.

## Problems

| Message | What to do |
|---|---|
| Could not connect to the database | Check the password in `MONGODB_URI`, and Network Access in MongoDB Atlas |
| Port 4000 is already in use | The backend is already running in another window; close that one |
| Too many attempts | Wait for the time shown |
| The server is not answering | Start the backend window |
