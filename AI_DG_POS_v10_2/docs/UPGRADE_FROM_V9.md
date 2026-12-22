# Moving the shop from the v9 app to v10

The v9 app kept its data in the browser storage of one device (the Android WebView or the browser). v10 keeps the same encrypted vault format, but it runs at its own address (`http://localhost:8787`), so the browser storage is separate. Move the data with the backup file.

1. **In the old app**, open the backup section (the one with **Share backup**) and save the file it creates, `backup.txt`. Keep it safe, and off the computer if possible.
2. **Start v10** on the shop computer (`npm start`, or `npm run desktop`).
3. **On the first-run screen**, press **Restore backup.txt from the old app**, choose the `backup.txt` file, and enter the password of an Owner account from the old app. The app checks the password and the data without writing anything, then shows the numbers (products, customers, sales, expenses, accounts). Press **Restore and sign in** only if they match the old app. Cancel changes nothing.
4. **Sign in as the Owner.** The server registers the Owner account on first sign-in from the same computer.
5. **Staff accounts created before v10** are not on the server yet. Sign in as the Owner, open **Biometric Sign-in**, choose the staff member under *Shop server* and press **Approve this staff device**. The approval lasts 24 hours and works once. The staff member then signs in once with the password, and the device is registered.
6. **Turn on the new features** you need: **Gmail Reports** (see `GMAIL_SETUP.md`), **Biometric Sign-in** for the Owner and staff, and a first **Encrypted Backups** snapshot.
7. Keep the old app available until you have checked a full day of sales in v10.

Notes:
- Sales made in v10 are sent to the server from the device as they happen. The **Shop server** line in the sidebar shows how many events are waiting.
- Sales made before the move are sent once, when the Owner first signs in (they are recorded with their original times, so the day reports are correct).
- Nothing in the existing POS screens has been restyled. Only the new pages and the status line are added.
