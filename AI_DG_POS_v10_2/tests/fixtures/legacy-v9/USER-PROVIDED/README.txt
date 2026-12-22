Place a genuine v9 backup.txt here (the file written by "Share backup" in the old app) to unblock the
"genuine v9 backup.txt from a real shop" test. Do not put the shop password in this folder or in any file.
Set LEGACY_USER_BACKUP_PASSWORD only in your own terminal for the test run, for example:
  PowerShell:  $env:LEGACY_USER_BACKUP_PASSWORD = "..."; npm test
  Linux/macOS: LEGACY_USER_BACKUP_PASSWORD="..." npm test
The test reads the file and never writes to it.
