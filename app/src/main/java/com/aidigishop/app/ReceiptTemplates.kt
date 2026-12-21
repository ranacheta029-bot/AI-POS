package com.aidigishop.app

/** Bilingual receipt text used by the existing sale flow and reusable for future purchase/repair screens. */
object ReceiptTemplates {
    private const val DEVELOPER_CREDIT = "Software Developed by Abu Huraira"

    fun sale(
        shopName: String,
        address: String,
        phone: String,
        date: String,
        time: String,
        receiptNo: String,
        customer: String,
        itemLines: List<String>,
        subtotal: String,
        payment: String,
        paidLine: String = "",
        footer: String = ""
    ): String = buildString {
        appendLine(shopName.ifBlank { "AiDigiShop" })
        if (address.isNotBlank()) appendLine(address)
        if (phone.isNotBlank()) appendLine("Phone / فون: $phone")
        appendLine("================================")
        appendLine("SALE RECEIPT / فروخت کی رسید")
        appendLine("Receipt No. / رسید نمبر: $receiptNo")
        appendLine("Date / تاریخ: $date")
        appendLine("Time / وقت: $time")
        appendLine("Customer / گاہک: ${customer.ifBlank { "Walk-in / عام گاہک" }}")
        appendLine("--------------------------------")
        itemLines.forEach { appendLine(it) }
        appendLine("--------------------------------")
        appendLine("Total / کل رقم: $subtotal")
        appendLine("Payment / ادائیگی: $payment")
        if (paidLine.isNotBlank()) appendLine(paidLine)
        if (footer.isNotBlank()) appendLine(footer)
        appendLine("================================")
        appendLine("ہم سے خریداری کا شکریہ! 🙂")
        appendLine("Thank you for your business!")
        appendLine("آپ کا دن خوشگوار گزرے۔")
        appendLine("Please visit us again.")
        appendLine()
        appendLine(DEVELOPER_CREDIT)
    }

    fun mobilePurchase(
        shopName: String, address: String, phone: String, date: String,
        customer: String, model: String, imei: String, price: String,
        paid: String, balance: String
    ): String = buildString {
        appendLine(shopName.ifBlank { "AiDigiShop" })
        if (address.isNotBlank()) appendLine(address)
        if (phone.isNotBlank()) appendLine("Phone / فون: $phone")
        appendLine("MOBILE PURCHASE / موبائل خریداری")
        appendLine("Date / تاریخ: $date")
        appendLine("Customer / گاہک: $customer")
        appendLine("Model / ماڈل: $model")
        appendLine("IMEI: $imei")
        appendLine("Price / قیمت: $price")
        appendLine("Paid / ادا شدہ: $paid")
        appendLine("Balance / بقایا: $balance")
        appendLine("ہم سے خریداری کا شکریہ! / Thank you!")
        appendLine(DEVELOPER_CREDIT)
    }

    fun mobileRepair(
        shopName: String, address: String, phone: String, date: String,
        customer: String, model: String, problem: String, charges: String,
        advance: String, remaining: String
    ): String = buildString {
        appendLine(shopName.ifBlank { "AiDigiShop" })
        if (address.isNotBlank()) appendLine(address)
        if (phone.isNotBlank()) appendLine("Phone / فون: $phone")
        appendLine("MOBILE REPAIR / موبائل مرمت")
        appendLine("Date / تاریخ: $date")
        appendLine("Customer / گاہک: $customer")
        appendLine("Mobile / موبائل: $model")
        appendLine("Problem / خرابی: $problem")
        appendLine("Charges / مرمت کے پیسے: $charges")
        appendLine("Advance / ایڈوانس: $advance")
        appendLine("Remaining / بقایا: $remaining")
        appendLine("آپ کے اعتماد کا شکریہ! / Thank you!")
        appendLine(DEVELOPER_CREDIT)
    }
}
