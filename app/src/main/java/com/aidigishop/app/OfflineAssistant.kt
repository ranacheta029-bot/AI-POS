package com.aidigishop.app

/**
 * Offline shop assistant core. Pure Kotlin: no Android, no network, no API key.
 * Intent detection, entity extraction, search scoring, usage ranking and money formatting.
 * Database answers and the chat screen are wired in a later step.
 */
object OfflineAssistant {

    enum class Intent { TODAY_SALES, PROFIT, UDHAAR, LOW_STOCK, DRAWER_CASH, DAILY_SUMMARY, UNKNOWN }

    data class Entities(val phone: String?, val imei: String?, val cnic: String?, val amountRupees: Long?, val tid: String?)

    private const val URDU_DIGITS = "۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩"

    /** Urdu and Arabic-Indic digits to ASCII, lowercase, single spaces. */
    fun normalize(input: String): String {
        val sb = StringBuilder(input.length)
        for (c in input) {
            val i = URDU_DIGITS.indexOf(c)
            sb.append(if (i >= 0) '0' + (i % 10) else c)
        }
        return sb.toString().lowercase().replace(Regex("\\s+"), " ").trim()
    }

    // Weight 3 = strong phrase, 1 = generic word. Roman Urdu, Urdu script and English.
    private val keywords: Map<Intent, List<Pair<String, Int>>> = mapOf(
        Intent.TODAY_SALES to listOf("aaj ki sale" to 3, "aaj ki sales" to 3, "today sale" to 3, "آج کی سیل" to 3, "aaj" to 1, "today" to 1, "sale" to 1, "sales" to 1),
        Intent.PROFIT to listOf("profit" to 3, "munafa" to 3, "munafe" to 3, "منافع" to 3, "nafa" to 1),
        Intent.UDHAAR to listOf("udhaar" to 3, "udhar" to 3, "ادھار" to 3, "baqaya" to 3, "hisab" to 1),
        Intent.LOW_STOCK to listOf("low stock" to 3, "kam stock" to 3, "stock kam" to 3, "stock khatam" to 3, "stock" to 1),
        Intent.DRAWER_CASH to listOf("drawer" to 3, "cash in hand" to 3, "cash" to 1),
        Intent.DAILY_SUMMARY to listOf("summary" to 3, "khulasa" to 3, "daily report" to 3)
    )

    fun detectIntent(question: String): Intent {
        val q = normalize(question)
        val scores = keywords.mapValues { (_, words) -> words.filter { q.contains(it.first) }.sumOf { it.second } }
        val top = scores.maxByOrNull { it.value } ?: return Intent.UNKNOWN
        return if (top.value == 0) Intent.UNKNOWN else top.key
    }

    /** Pulls phone (11 digits starting 03), IMEI (15), CNIC (13), amount and TID out of free text. */
    fun extractEntities(text: String): Entities {
        val q = normalize(text)
        val runs = Regex("\\d+").findAll(q).map { it.value }.toList()
        val phone = runs.firstOrNull { it.length == 11 && it.startsWith("03") }
        val imei = runs.firstOrNull { it.length == 15 }
        val cnic = runs.firstOrNull { it.length == 13 }
        val amount = runs.firstOrNull { it.length in 1..7 && it != phone }?.toLongOrNull()
        val tid = Regex("\\btid[:\\s#-]*([a-z0-9]{4,})").find(q)?.groupValues?.get(1)
        return Entities(phone, imei, cnic, amount, tid)
    }

    /** 100 exact, 80 prefix, 60 contains, 40 all words present, 0 no match. */
    fun searchScore(query: String, fields: List<String>): Int {
        val q = normalize(query)
        if (q.isEmpty()) return 0
        val f = fields.map { normalize(it) }
        return when {
            f.any { it == q } -> 100
            f.any { it.startsWith(q) } -> 80
            f.any { it.contains(q) } -> 60
            q.split(' ').all { tok -> f.any { it.contains(tok) } } -> 40
            else -> 0
        }
    }

    /** Items used more often and more recently rank higher. In memory for now. */
    class UsageRanker(private val halfLifeMillis: Long = 7L * 24 * 60 * 60 * 1000) {
        private val counts = HashMap<String, Int>()
        private val lastUsed = HashMap<String, Long>()

        fun record(key: String, nowMillis: Long) {
            counts[key] = (counts[key] ?: 0) + 1
            lastUsed[key] = nowMillis
        }

        fun score(key: String, nowMillis: Long): Double {
            val c = counts[key] ?: return 0.0
            val age = (nowMillis - (lastUsed[key] ?: nowMillis)).coerceAtLeast(0L)
            return c * Math.pow(0.5, age.toDouble() / halfLifeMillis)
        }

        fun rank(keys: Collection<String>, nowMillis: Long): List<String> =
            keys.sortedByDescending { score(it, nowMillis) }
    }

    /** Paisa to "Rs 1,234.50". */
    fun rupees(paisa: Long): String {
        val abs = Math.abs(paisa)
        val whole = (abs / 100).toString().reversed().chunked(3).joinToString(",").reversed()
        val sign = if (paisa < 0) "-" else ""
        return sign + "Rs " + whole + "." + (abs % 100).toString().padStart(2, '0')
    }
}
