package com.aidigishop.app

import android.content.Context
import android.graphics.Paint
import android.graphics.Typeface
import android.graphics.pdf.PdfDocument
import android.os.Bundle
import android.os.CancellationSignal
import android.os.ParcelFileDescriptor
import android.print.PageRange
import android.print.PrintAttributes
import android.print.PrintDocumentAdapter
import android.print.PrintDocumentInfo
import android.print.PrintManager
import android.text.Layout
import android.text.StaticLayout
import android.text.TextDirectionHeuristics
import android.text.TextPaint
import java.io.FileOutputStream

/** Uses Android's installed print service. It opens the system print dialog; it cannot silently print. */
object ReceiptPrinter {
    fun print(context: Context, receipt: String, paperSize: String = "80mm") {
        val manager = context.getSystemService(Context.PRINT_SERVICE) as PrintManager
        val adapter = ReceiptAdapter(receipt, paperSize)
        val media = when (paperSize) {
            "A4" -> PrintAttributes.MediaSize.ISO_A4
            "58mm" -> PrintAttributes.MediaSize("AIDIGI_58MM", "58 mm Receipt", 2280, 12000)
            else -> PrintAttributes.MediaSize("AIDIGI_80MM", "80 mm Receipt", 3150, 12000)
        }
        val attributes = PrintAttributes.Builder()
            .setMediaSize(media)
            .setResolution(PrintAttributes.Resolution("aidigi_receipt", "Receipt", 203, 203))
            .setMinMargins(PrintAttributes.Margins.NO_MARGINS)
            .build()
        manager.print("AiDigiShop Receipt", adapter, attributes)
    }

    private class ReceiptAdapter(private val text: String, private val paperSize: String) : PrintDocumentAdapter() {
        override fun onLayout(
            oldAttributes: PrintAttributes?, newAttributes: PrintAttributes,
            cancellationSignal: CancellationSignal, callback: LayoutResultCallback, extras: Bundle?
        ) {
            if (cancellationSignal.isCanceled) {
                callback.onLayoutCancelled()
                return
            }
            val info = PrintDocumentInfo.Builder("AiDigiShop-Receipt.pdf")
                .setContentType(PrintDocumentInfo.CONTENT_TYPE_DOCUMENT)
                .setPageCount(1)
                .build()
            callback.onLayoutFinished(info, true)
        }

        override fun onWrite(
            pages: Array<out PageRange>, destination: ParcelFileDescriptor,
            cancellationSignal: CancellationSignal, callback: WriteResultCallback
        ) {
            if (cancellationSignal.isCanceled) {
                callback.onWriteCancelled()
                return
            }
            val document = PdfDocument()
            try {
                val pageWidth = if (paperSize == "58mm") 164 else 227
                val normal = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
                    color = android.graphics.Color.BLACK
                    textSize = 9f
                    typeface = Typeface.DEFAULT
                }
                val bold = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
                    color = android.graphics.Color.BLACK
                    textSize = 9f
                    typeface = Typeface.DEFAULT_BOLD
                }
                // StaticLayout Urdu + English ki shaping aur bidi layout sambhalta hai.
                // Pehle har line ka layout banate hain, phir page ki height utni rakhte hain taake lambi receipt cut na ho.
                val layouts: List<StaticLayout?> = text.lines().mapIndexed { index, line ->
                    if (line.isEmpty()) {
                        null
                    } else {
                        StaticLayout.Builder.obtain(line, 0, line.length, if (index == 0) bold else normal, pageWidth - 16)
                            .setAlignment(Layout.Alignment.ALIGN_NORMAL)
                            .setTextDirection(TextDirectionHeuristics.FIRSTSTRONG_LTR)
                            .setIncludePad(false)
                            .build()
                    }
                }
                val contentHeight = layouts.map { layout -> layout?.height?.coerceAtLeast(13) ?: 8 }.sum()
                val pageHeight = maxOf(864, contentHeight + 20)
                val page = document.startPage(PdfDocument.PageInfo.Builder(pageWidth, pageHeight, 1).create())
                var y = 10f
                layouts.forEach { layout ->
                    if (layout == null) {
                        y += 8f
                    } else {
                        page.canvas.save()
                        page.canvas.translate(8f, y)
                        layout.draw(page.canvas)
                        page.canvas.restore()
                        y += layout.height.coerceAtLeast(13)
                    }
                }
                document.finishPage(page)
                FileOutputStream(destination.fileDescriptor).use { document.writeTo(it) }
                callback.onWriteFinished(arrayOf(PageRange.ALL_PAGES))
            } catch (error: Exception) {
                callback.onWriteFailed(error.message)
            } finally {
                document.close()
            }
        }
    }
}
