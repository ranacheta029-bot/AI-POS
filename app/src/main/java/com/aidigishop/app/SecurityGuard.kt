package com.aidigishop.app

/**
 * Entry guard for the counter. Reviews an entry before it is saved and returns BLOCK (cannot save)
 * or WARN (owner must read it). It never saves anything itself. Money is in paisa.
 */
object SecurityGuard {

    enum class Level { BLOCK, WARN }

    data class Issue(val level: Level, val message: String)

    data class Check(
        val amountPaisa: Long?,
        val name: String = "",
        val tid: String? = null,
        val existingTids: Set<String> = emptySet(),
        val qty: Int = 0,
        val stockNow: Int? = null,
        val costPaisa: Long? = null,
        val udhaarAfterPaisa: Long? = null,
        val udhaarLimitPaisa: Long = 2_000_000L
    )

    private const val BIG_AMOUNT_PAISA = 50_000_000L

    private fun norm(s: String): String = s.trim().uppercase()

    fun review(c: Check): List<Issue> {
        val out = mutableListOf<Issue>()
        val amt = c.amountPaisa
        if (amt == null || amt <= 0L) out += Issue(Level.BLOCK, "Rakam sahi nahi hai.")
        else if (amt > BIG_AMOUNT_PAISA) out += Issue(Level.WARN, "Rakam bari hai (Rs 5 lakh se zyada), dobara check karein.")
        if (c.name.isBlank()) out += Issue(Level.BLOCK, "Naam khali nahi chhod sakte.")
        val tid = c.tid?.let { norm(it) }
        if (!tid.isNullOrEmpty() && c.existingTids.map { norm(it) }.contains(tid)) {
            out += Issue(Level.BLOCK, "TID $tid pehle se darj hai (duplicate).")
        }
        val stock = c.stockNow
        if (stock != null && c.qty > stock) out += Issue(Level.BLOCK, "Stock kam hai: sirf $stock available hain.")
        val cost = c.costPaisa
        if (cost != null && amt != null && cost > amt) out += Issue(Level.WARN, "Cost sale se zyada hai, nuqsan ho raha hai.")
        val after = c.udhaarAfterPaisa
        if (after != null && after > c.udhaarLimitPaisa) out += Issue(Level.WARN, "Udhaar limit paar: ${OfflineAssistant.rupees(after)}")
        return out
    }

    fun canSave(issues: List<Issue>): Boolean = issues.none { it.level == Level.BLOCK }
}
