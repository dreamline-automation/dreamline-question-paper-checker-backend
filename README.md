# Dreamline Paper Checker: backend

This part does the work and keeps the secret keys. The screens are in the
[frontend repository](https://github.com/dreamline-automation/dreamline-question-paper-checker-frontend).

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
