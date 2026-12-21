package com.aidigishop.app

import android.graphics.Bitmap
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.unit.dp
import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.qrcode.QRCodeWriter

@Composable
fun RepairQrImage(payload: String) = QrImage(payload, "Repair ID QR code")

@Composable
fun PaymentQrImage(payload: String) = QrImage(payload, "Payment details QR code")

@Composable
private fun QrImage(payload: String, description: String) {
    val bitmap = remember(payload) {
        try {
            val matrix = QRCodeWriter().encode(payload, BarcodeFormat.QR_CODE, 320, 320, mapOf(EncodeHintType.MARGIN to 1))
            Bitmap.createBitmap(320, 320, Bitmap.Config.ARGB_8888).also { image ->
                for (x in 0 until 320) for (y in 0 until 320) image.setPixel(x, y, if (matrix[x, y]) android.graphics.Color.BLACK else android.graphics.Color.WHITE)
            }
        } catch (_: Exception) { null }
    }
    if (bitmap != null) Image(bitmap.asImageBitmap(), contentDescription = description, modifier = Modifier.size(160.dp))
    else LocalizedText("QR generate nahi ho saka")
}

fun printProductQrLabel(context: android.content.Context, productName: String, code: String) {
    val size = 720
    val matrix = com.google.zxing.MultiFormatWriter().encode(
        "PRODUCT:$code", com.google.zxing.BarcodeFormat.QR_CODE, 420, 420,
        mapOf(com.google.zxing.EncodeHintType.MARGIN to 1)
    )
    val bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
    val canvas = android.graphics.Canvas(bitmap)
    canvas.drawColor(android.graphics.Color.WHITE)
    val qr = Bitmap.createBitmap(420, 420, Bitmap.Config.ARGB_8888)
    for (x in 0 until 420) for (y in 0 until 420) {
        qr.setPixel(x, y, if (matrix[x, y]) android.graphics.Color.BLACK else android.graphics.Color.WHITE)
    }
    canvas.drawBitmap(qr, 150f, 30f, null)
    val paint = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG).apply {
        color = android.graphics.Color.BLACK
        textAlign = android.graphics.Paint.Align.CENTER
        textSize = 34f
        typeface = android.graphics.Typeface.create(android.graphics.Typeface.DEFAULT, android.graphics.Typeface.BOLD)
    }
    canvas.drawText(productName.take(28), size / 2f, 510f, paint)
    paint.textSize = 28f
    canvas.drawText(code.take(36), size / 2f, 560f, paint)
    androidx.print.PrintHelper(context).apply {
        scaleMode = androidx.print.PrintHelper.SCALE_MODE_FIT
    }.printBitmap("AiDigiShop Product QR Label", bitmap)
}
