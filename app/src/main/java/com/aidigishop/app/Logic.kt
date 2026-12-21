package com.aidigishop.app

import android.database.sqlite.SQLiteConstraintException
import androidx.room.withTransaction
import java.math.BigDecimal
import java.math.RoundingMode
import java.time.LocalDate
import java.time.YearMonth

object Money {
    @Volatile private var displayCurrency: String = "PKR"
    @Volatile private var rupeesPerUsd: Double = 280.0
    fun configureCurrency(code: String, rate: Double) {
        displayCurrency = if (code == "USD") "USD" else "PKR"
        if (rate.isFinite() && rate > 0.0) rupeesPerUsd = rate
    }
    // All amounts are stored and entered in PKR paisa. USD is display-only conversion.
    fun fromRupees(text: String): Long? {
        val v = text.trim().toBigDecimalOrNull() ?: return null
        if (v.signum() < 0) return null
        return runCatching { v.movePointRight(2).setScale(0, RoundingMode.HALF_UP).longValueExact() }.getOrNull()
    }

    fun show(paisa: Long): String = if (displayCurrency == "USD") {
        "\$ " + BigDecimal(paisa).movePointLeft(2).divide(BigDecimal.valueOf(rupeesPerUsd), 2, RoundingMode.HALF_UP).toPlainString()
    } else {
        "Rs " + BigDecimal(paisa).movePointLeft(2).setScale(2, RoundingMode.HALF_UP).toPlainString()
    }
}

object DateKeys {
    fun today(): String = LocalDate.now().toString()        // 2026-12-19
    fun thisMonth(): String = YearMonth.now().toString()    // 2026-12
}

// Kharche ke naam sirf yahin se. Har jagah yahi use hoga.
object ExpenseTypes {
    val ALL = listOf("Shop Rent", "Electric Bill", "Food / Khana", "Home Expense", "Shop Expansion", "Other")
}

object SaleRules {
    const val MAX_DISCOUNT = 50_000L    // Rs 500

    // null = sale theek hai, warna wajah
    fun check(p: Product, discount: Long, ownerApproved: Boolean): String? = when {
        discount < 0 -> "Discount galat hai"
        discount > MAX_DISCOUNT && !ownerApproved -> "Rs 500 se zyada discount ke liye Owner PIN chahiye"
        p.stock <= 0 -> "Stock khatam hai"
        p.salePrice - discount < p.buyPrice -> "Nuqsan mein sale roki gayi (kharid se kam price)"
        else -> null
    }
}

class SaleService(private val db: AppDatabase) {
    // Sale entry aur stock minus ek hi transaction mein. Current price dobara read hoti hai.
    suspend fun save(p: Product, discount: Long, paymentType: String, role: Role, ownerApproved: Boolean = role == Role.OWNER, quantity: Int = 1): Sale {
        require(quantity in 1..999) { "Quantity 1 se 999 ke darmiyan honi chahiye" }
        if (paymentType == "Cash" && db.cashDao().closeFor(DateKeys.today()) != null) {
            throw IllegalStateException("Aaj ka cash drawer close hai. Owner se pehle reopen karwa lein")
        }
        var savedSale: Sale? = null
        db.withTransaction {
            val current = db.productDao().byId(p.id) ?: throw IllegalStateException("Product record nahi mila")
            SaleRules.check(current, discount, ownerApproved)?.let { throw IllegalArgumentException(it) }
            if (current.salePrice != p.salePrice || current.buyPrice != p.buyPrice) {
                throw IllegalStateException("Product price update ho chuki hai. Product dobara scan karein")
            }
            if (db.productDao().takeQuantityFromStock(current.id, quantity) == 0) {
                throw IllegalStateException("Stock kam hai. Available stock: ${current.stock}")
            }
            repeat(quantity) {
                val sale = Sale(
                    productId = current.id, productName = current.name, productCode = current.code,
                    price = current.salePrice, discount = discount, finalPrice = current.salePrice - discount,
                    buyPriceAtSale = current.buyPrice, paymentType = paymentType, employeeRole = role.name,
                    dayKey = DateKeys.today(), createdAt = System.currentTimeMillis()
                )
                val id = db.saleDao().insert(sale)
                savedSale = sale.copy(id = id)
                if (paymentType in listOf("JazzCash", "Easypaisa", "Bank")) {
                    db.paymentDao().insert(PaymentEntry(channel = paymentType, bankName = "POS Sale", senderInfo = "Sale #$id", amount = sale.finalPrice, tid = "SALE-$id", dayKey = sale.dayKey, createdAt = sale.createdAt))
                }
            }
        }
        val result = savedSale ?: throw IllegalStateException("Sale save nahi hui")
        db.activityDao().add(ActivityLog(role=role.name,action="SALE",detail="${result.productName} x$quantity: ${Money.show(result.finalPrice * quantity)}",createdAt=System.currentTimeMillis()))
        if (discount > SaleRules.MAX_DISCOUNT) {
            db.alertDao().add(ShopAlert(kind="AI_GUARD",message="High discount sale detected: ${result.productName}",dayKey=DateKeys.today()))
        }
        return result
    }
}

object AttendanceRules {
    val STATUSES = listOf("Aaya", "Late", "Half Day", "Chutti")

    // Pura din = 2 units, Half Day = 1 unit (0.5 din), Chutti = 0
    fun units(status: String): Int = when (status) {
        "Aaya", "Late" -> 2
        "Half Day" -> 1
        else -> 0
    }

    // Sirf is mahine ki hazri ki kamai (paisa). monthRows sirf is mahine ki hon.
    fun monthEarnings(perDay: Long, monthRows: List<Attendance>): Long =
        monthRows.sumOf { perDay * units(it.status) } / 2

    // Pehle purana advance kaato. Bacha hua advance agle mahine carry.
    // Return: (is mahine ki salary, agle mahine ke liye bacha advance)
    fun settle(gross: Long, advanceDue: Long): Pair<Long, Long> {
        val net = gross - advanceDue
        return if (net >= 0) Pair(net, 0L) else Pair(0L, -net)
    }
}

class AttendanceService(private val db: AppDatabase) {
    // Ek employee ki ek din mein ek hi hazri. Dusri dafa "Pehle se lagi hai".
    suspend fun mark(employeeId: Long, status: String): String {
        val day = DateKeys.today()
        if (db.salaryDao().isSettled(employeeId, day.take(7)) > 0) return "Is month ki salary settle ho chuki hai; attendance locked hai"
        if (db.attendanceDao().countFor(employeeId, day) > 0) return "Pehle se lagi hai"
        return try {
            db.attendanceDao().insert(
                Attendance(
                    employeeId = employeeId,
                    dayKey = day,
                    status = status,
                    createdAt = System.currentTimeMillis()
                )
            )
            "Hazri lag gayi: $status"
        } catch (e: SQLiteConstraintException) {
            "Pehle se lagi hai"
        }
    }
}

object KhataRules {
    // balance > 0 = customer ka baqi udhaar, balance < 0 = shop ke paas uska extra advance
    fun canTakeUdhaar(balance: Long, limit: Long, amount: Long): Boolean =
        java.math.BigInteger.valueOf(balance).add(java.math.BigInteger.valueOf(amount)) <= java.math.BigInteger.valueOf(limit)

    fun describe(balance: Long): String = when {
        balance > 0 -> "Baqi udhaar: ${Money.show(balance)}"
        balance < 0 -> "Extra advance: ${Money.show(-balance)}"
        else -> "Hisaab barabar"
    }
}

object ProfitRules {
    // revenue = biki cheezon ka final price, costOfSold = wahi cheezon ki kharid (sale ke waqt wali)
    fun net(revenue: Long, costOfSold: Long, expenses: Long, salaries: Long): Long =
        revenue - costOfSold - expenses - salaries
}
