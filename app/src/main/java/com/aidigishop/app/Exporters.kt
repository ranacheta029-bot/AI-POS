package com.aidigishop.app

import android.content.Context
import android.net.Uri
import android.graphics.Paint
import android.graphics.pdf.PdfDocument
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

object ReportExporters {
    fun writeXlsx(context: Context, uri: Uri, sheetTitle: String, csv: String) {
        val rows = parseCsv(csv.removePrefix("\uFEFF"))
        val output = context.contentResolver.openOutputStream(uri, "w") ?: throw IllegalStateException("XLSX file write ke liye open nahi hui")
        output.use { raw ->
            ZipOutputStream(raw).use { zip ->
                fun entry(name: String, content: String) {
                    zip.putNextEntry(ZipEntry(name))
                    zip.write(content.toByteArray(Charsets.UTF_8))
                    zip.closeEntry()
                }
                entry("[Content_Types].xml", """<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>""")
                entry("_rels/.rels", """<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>""")
                entry("xl/workbook.xml", """<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${xml(sheetTitle.replace(Regex("[\\\\/?*\\[\\]:]"), " ").take(31))}" sheetId="1" r:id="rId1"/></sheets></workbook>""")
                entry("xl/_rels/workbook.xml.rels", """<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>""")
                val sheet = buildString {
                    append("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>")
                    append("<worksheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\"><sheetData>")
                    rows.forEachIndexed { r, row ->
                        append("<row r=\"${r + 1}\">")
                        row.forEachIndexed { c, value ->
                            append("<c r=\"${columnName(c)}${r + 1}\" t=\"inlineStr\"><is><t xml:space=\"preserve\">${xml(value)}</t></is></c>")
                        }
                        append("</row>")
                    }
                    append("</sheetData></worksheet>")
                }
                entry("xl/worksheets/sheet1.xml", sheet)
            }
        }
    }

    fun writePdf(context: Context, uri: Uri, title: String, content: String) {
        val document = PdfDocument()
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { textSize = 10f }
        val titlePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { textSize = 16f; isFakeBoldText = true }
        val pageWidth = 595
        val pageHeight = 842
        val left = 36f
        val maxWidth = pageWidth - 72f
        val lines = content.lines().flatMap { wrap(it, paint, maxWidth) }
        var pageNumber = 1
        var page = document.startPage(PdfDocument.PageInfo.Builder(pageWidth, pageHeight, pageNumber).create())
        var y = 42f
        page.canvas.drawText(title.take(80), left, y, titlePaint)
        y += 28f
        for (line in lines) {
            if (y > pageHeight - 40f) {
                document.finishPage(page)
                pageNumber++
                page = document.startPage(PdfDocument.PageInfo.Builder(pageWidth, pageHeight, pageNumber).create())
                y = 42f
            }
            page.canvas.drawText(line, left, y, paint)
            y += 16f
        }
        document.finishPage(page)
        try {
            val output = context.contentResolver.openOutputStream(uri, "w") ?: throw IllegalStateException("PDF file write ke liye open nahi hui")
            output.use { document.writeTo(it) }
        } finally { document.close() }
    }

    private fun parseCsv(text: String): List<List<String>> {
        val rows = mutableListOf<List<String>>()
        var row = mutableListOf<String>()
        val cell = StringBuilder()
        var quoted = false
        var i = 0
        while (i < text.length) {
            val ch = text[i]
            when {
                ch == '"' && quoted && i + 1 < text.length && text[i + 1] == '"' -> { cell.append('"'); i++ }
                ch == '"' -> quoted = !quoted
                ch == ',' && !quoted -> { row.add(cell.toString()); cell.clear() }
                (ch == '\n' || ch == '\r') && !quoted -> {
                    if (ch == '\r' && i + 1 < text.length && text[i + 1] == '\n') i++
                    row.add(cell.toString()); cell.clear()
                    if (row.any { it.isNotEmpty() }) rows.add(row)
                    row = mutableListOf()
                }
                else -> cell.append(ch)
            }
            i++
        }
        if (cell.isNotEmpty() || row.isNotEmpty()) { row.add(cell.toString()); rows.add(row) }
        return rows
    }

    private fun columnName(index: Int): String {
        var n = index + 1
        var result = ""
        while (n > 0) { val rem = (n - 1) % 26; result = ('A'.code + rem).toChar() + result; n = (n - 1) / 26 }
        return result
    }

    private fun xml(value: String): String = value.filter { it == '\t' || it == '\n' || it == '\r' || it >= ' ' }.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;").replace("'", "&apos;")

    private fun wrap(value: String, paint: Paint, width: Float): List<String> {
        if (value.isEmpty()) return listOf("")
        val words = value.split(' ')
        val result = mutableListOf<String>()
        var line = ""
        for (word in words) {
            val candidate = if (line.isEmpty()) word else "$line $word"
            if (line.isNotEmpty() && paint.measureText(candidate) > width) { result.add(line); line = word }
            else line = candidate
        }
        if (line.isNotEmpty()) result.add(line)
        return result
    }
}

fun csvCell(value: String): String = "\"" + value.replace("\"", "\"\"") + "\""
fun csvRow(vararg values: Any?): String = values.joinToString(",") { csvCell(it?.toString() ?: "") }
