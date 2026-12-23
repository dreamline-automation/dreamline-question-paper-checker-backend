# Paper Checker for Windows

A normal Windows program with its own window. It has the same backend and the same screens as the website, inside.

## Install it

1. On GitHub open this repository, press **Releases**, and download **Dreamline-Paper-Checker-Setup.exe**.
2. Double-click it. Windows may show "Windows protected your PC", because the program has no paid certificate.
   Press **More info > Run anyway**. Do this only for the file from your own GitHub page.
3. The program opens, and an icon is put on the Desktop.

## Set it up (the admin does this once on each computer)

| Box | What to enter |
|---|---|
| MongoDB address | The same as `MONGODB_URI` in your `.env` file, without the quote marks |
| Admin email | The same admin email as before |
| Checking key | The key from platform.claude.com. You can add it later |
| Monthly limit | Checking stops at this amount. Use the same number on every computer |
| Signup code | Use the same code on every computer, or leave it empty to get a new one |
| Google Sheet | The link of the sheet and the `.json` key file. You can add them later |

Press **Test and save**. The program tests everything and says what is wrong. In MongoDB Atlas, **Network Access** must
allow the internet address of each computer.

The settings are encrypted by Windows for that Windows user. They are not in the installer, so the installer has no
secrets. Still, set the program up only on computers you trust, because it can use your database.

## Use it

- Open **Dreamline Paper Checker** from the Desktop. Internet is needed.
- Keep it open while papers are being checked. If it is closed, checking continues the next time it is opened.
- Menu **App**: Home, Settings, and the Signup code.

## Update it

Download the new installer and open it. The settings stay. The program does not update by itself.

## For the person who changes the code

- `desktop/` has the window and the settings form. It starts `src/server.js` with its own copy of Node.js.
- Each push to `main` makes GitHub build the installer on Windows, install it, test it, and put it in **Releases**.
  For a new version number, change `version` in `desktop/package.json`.
- This uses GitHub Actions minutes. Private repositories have a free amount each month, and Windows counts double.
