# Gmail daily report — setup

The shop server sends the Sales and Purchase report from your Gmail account every day at 05:00 Asia/Karachi. It needs an OAuth client created in Google Cloud. This takes about 15 minutes.

## 1. Create the project and enable the API

1. Open the Google Cloud Console and create a project, for example `ai-dg-pos`.
2. Go to **APIs & Services → Library**, search for **Gmail API**, and click **Enable**.

## 2. Configure the consent screen

1. Go to **APIs & Services → OAuth consent screen**.
2. Choose **External** (or **Internal** if the shop uses Google Workspace). Enter the app name `AI DG POS` and a support email.
3. Under **Scopes**, add `https://www.googleapis.com/auth/gmail.send` and nothing else.
4. Under **Test users**, add the Gmail address that will send the reports.
5. Publish the app (**Publish app**). **Important:** while the app is in *Testing*, Google expires refresh tokens after seven days, and the daily report would stop. Google may also show an "unverified app" warning on the consent screen. That is expected for a private shop app.

## 3. Create the OAuth client

1. Go to **APIs & Services → Credentials → Create credentials → OAuth client ID**.
2. Application type: **Web application**. Name: `AI DG POS server`.
3. Under **Authorized redirect URIs**, add exactly:

   ```
   http://localhost:8787/api/gmail/oauth/callback
   ```

   If you set `AMH_PUBLIC_ORIGIN` to another address, use that address followed by `/api/gmail/oauth/callback`.
4. Copy the **Client ID** and **Client secret**.

## 4. Configure the server

Add the values to `.env` (or the environment):

```
GOOGLE_CLIENT_ID=your-client-id.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=your-client-secret
```

Restart the server (`npm start`) or the desktop app.

## 5. Connect and test (owner)

1. Sign in as the Owner and open **Gmail Reports**.
2. Press **Connect Gmail**. Sign in with the sending account and allow sending email. The browser returns to the app and shows the connected account.
3. Enter up to five recipient addresses, separated by commas, and press **Save recipients**.
4. Keep **Send the daily report at 05:00** ticked, and press **Send test email**.
5. To check a past day, choose the date and press **Send this day's report**.

## What the report contains

- An HTML summary: sales count and revenue, discounts, cost, gross profit, cash and digital split, unpaid balance, voided sales (reversed from revenue and cost), used-phone purchases, expenses, net profit estimate, sales by employee, top items and the number of AI Guardian alerts that day.
- A CSV file with one line per sale, void, purchase and expense. Cells that begin with `=`, `+`, `-` or `@` are neutralised so spreadsheets do not run them as formulas.

## If something goes wrong

- **"Gmail access was revoked. Connect Gmail again."** The owner revoked the app or the token expired. Press **Reconnect Gmail**.
- **The report did not arrive at 05:00.** Check that the server or desktop app was running. If it started later, the report goes out as soon as the app starts. The **Recent emails** table shows each attempt and its error.
- **Google shows an "unverified app" screen.** Continue with the Advanced option, or verify the app with Google for wider use.
