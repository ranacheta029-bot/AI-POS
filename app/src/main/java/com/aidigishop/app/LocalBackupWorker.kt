package com.aidigishop.app

import android.content.Context
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import java.io.File
import java.util.concurrent.TimeUnit

/** Daily on-device copy of the already SQLCipher-encrypted database. No network access. */
class LocalBackupWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        // Restore chal raha ho to DB ko haath na lagayein; baad mein dobara try hoga.
        if (EncryptedBackup.restoreInProgress) return Result.retry()
        return try {
            val db = AppDatabase.get(applicationContext)
            db.openHelper.writableDatabase.query("PRAGMA wal_checkpoint(FULL)").use { cursor ->
                if (cursor.moveToFirst() && cursor.getInt(0) != 0) return Result.retry()
            }
            val source = applicationContext.getDatabasePath("aidigishop.db")
            if (!source.exists() || source.length() == 0L) return Result.retry()
            val folder = File(applicationContext.filesDir, "encrypted-local-backups").apply { mkdirs() }
            val target = File(folder, "aidigishop-${DateKeys.today()}.db.enc")
            val temp = File(folder, "aidigishop-${DateKeys.today()}.tmp")
            source.copyTo(temp, overwrite = true)
            // Copy ke dauran DB par likhai ho to copy toot sakti hai: integrity check pass ho tab hi purani backup ki jagah lein.
            if (!isIntact(temp)) {
                temp.delete()
                return Result.retry()
            }
            if (target.exists()) target.delete()
            if (!temp.renameTo(target)) return Result.retry()
            folder.listFiles()?.filter { it.name.endsWith(".db.enc") }?.sortedByDescending { it.lastModified() }?.drop(7)?.forEach { it.delete() }
            Result.success()
        } catch (_: Exception) {
            Result.retry()
        }
    }

    private fun isIntact(file: File): Boolean = try {
        val copy = net.sqlcipher.database.SQLiteDatabase.openDatabase(
            file.absolutePath,
            KeyVault.dbPassphrase(applicationContext),
            null,
            net.sqlcipher.database.SQLiteDatabase.OPEN_READONLY,
            null,
            null
        )
        try {
            copy.rawQuery("PRAGMA integrity_check", null).use { c -> c.moveToFirst() && c.getString(0).equals("ok", true) }
        } finally {
            copy.close()
        }
    } catch (_: Exception) {
        false
    }
}

/** On-device qist and low-stock reminders. This worker never accesses the network. */
class LocalReminderWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        if (EncryptedBackup.restoreInProgress) return Result.retry()
        return try {
            val db = AppDatabase.get(applicationContext)
            val today = DateKeys.today()
            val overdue = db.installmentDao().all().filter { it.status == "ACTIVE" && it.dueDay <= today }
            val threshold = (db.settingsDao().get("low_stock_threshold")?.toIntOrNull() ?: 2).coerceIn(0, 999)
            val low = db.productDao().allProducts().filter { it.stock <= threshold }
            if (overdue.isNotEmpty() || low.isNotEmpty()) {
                val manager = applicationContext.getSystemService(Context.NOTIFICATION_SERVICE) as android.app.NotificationManager
                val channelId = "aidigishop_local_alerts"
                if (android.os.Build.VERSION.SDK_INT >= 26) {
                    manager.createNotificationChannel(android.app.NotificationChannel(channelId, "Shop reminders", android.app.NotificationManager.IMPORTANCE_DEFAULT))
                }
                val details = buildString {
                    if (overdue.isNotEmpty()) append("Qist due / overdue: ${overdue.size}. ")
                    if (low.isNotEmpty()) append("Low-stock products: ${low.size}.")
                }
                val intent = android.content.Intent(applicationContext, MainActivity::class.java).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK or android.content.Intent.FLAG_ACTIVITY_CLEAR_TOP)
                val pending = android.app.PendingIntent.getActivity(applicationContext, 41, intent, android.app.PendingIntent.FLAG_UPDATE_CURRENT or android.app.PendingIntent.FLAG_IMMUTABLE)
                val builder = if (android.os.Build.VERSION.SDK_INT >= 26) android.app.Notification.Builder(applicationContext, channelId) else android.app.Notification.Builder(applicationContext)
                val notification = builder.setSmallIcon(android.R.drawable.ic_dialog_info).setContentTitle("AiDigiShop Reminder").setContentText(details).setStyle(android.app.Notification.BigTextStyle().bigText(details)).setContentIntent(pending).setAutoCancel(true).build()
                if (android.os.Build.VERSION.SDK_INT < 33 || applicationContext.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) == android.content.pm.PackageManager.PERMISSION_GRANTED) {
                    manager.notify(4101, notification)
                }
            }
            Result.success()
        } catch (_: Exception) {
            Result.retry()
        }
    }
}

object LocalBackupScheduler {
    fun schedule(context: Context) {
        val manager = WorkManager.getInstance(context)
        manager.enqueueUniqueWork("aidigishop-local-backup-first", ExistingWorkPolicy.KEEP, OneTimeWorkRequestBuilder<LocalBackupWorker>().build())
        val request = PeriodicWorkRequestBuilder<LocalBackupWorker>(24, TimeUnit.HOURS).build()
        manager.enqueueUniquePeriodicWork(
            "aidigishop-local-encrypted-backup",
            ExistingPeriodicWorkPolicy.KEEP,
            request
        )
    }
}

object LocalReminderScheduler {
    fun schedule(context: Context) {
        val manager = WorkManager.getInstance(context)
        val first = OneTimeWorkRequestBuilder<LocalReminderWorker>().build()
        manager.enqueueUniqueWork("aidigishop-local-reminders-first", ExistingWorkPolicy.KEEP, first)
        val request = PeriodicWorkRequestBuilder<LocalReminderWorker>(24, TimeUnit.HOURS).build()
        manager.enqueueUniquePeriodicWork("aidigishop-local-reminders", ExistingPeriodicWorkPolicy.KEEP, request)
    }
}
