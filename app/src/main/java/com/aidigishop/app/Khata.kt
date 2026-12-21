package com.aidigishop.app

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.room.withTransaction
import kotlinx.coroutines.launch

class KhataService(private val db: AppDatabase) {

    // Udhaar wali sale: sale entry, stock minus aur khata entry ek hi transaction mein.
    suspend fun udhaarSale(p: Product, discount: Long, customer: Customer, role: Role, ownerApproved: Boolean = role == Role.OWNER, quantity: Int = 1): Sale {
        require(quantity in 1..999) { "Quantity 1 se 999 ke darmiyan honi chahiye" }
        val now = System.currentTimeMillis()
        val day = DateKeys.today()
        var savedSale: Sale? = null
        db.withTransaction {
            val current = db.productDao().byId(p.id) ?: throw IllegalStateException("Product record nahi mila")
            SaleRules.check(current, discount, ownerApproved)?.let { throw IllegalArgumentException(it) }
            if (current.salePrice != p.salePrice || current.buyPrice != p.buyPrice) {
                throw IllegalStateException("Product price update ho chuki hai. Product dobara scan karein")
            }
            val payable = current.salePrice - discount
            val totalPayable = try { Math.multiplyExact(payable, quantity.toLong()) } catch (_: ArithmeticException) { throw IllegalArgumentException("Total amount bohat zyada hai") }
            val balance = db.khataDao().balance(customer.id)
            if (!KhataRules.canTakeUdhaar(balance, customer.udhaarLimit, totalPayable)) {
                throw IllegalStateException("Udhaar had khatam. Baqi ${Money.show(balance)}, had ${Money.show(customer.udhaarLimit)}")
            }
            if (db.productDao().takeQuantityFromStock(current.id, quantity) == 0) throw IllegalStateException("Stock kam hai. Available stock: ${current.stock}")
            repeat(quantity) {
                val sale = Sale(productId = current.id, productName = current.name, productCode = current.code,
                    price = current.salePrice, discount = discount, finalPrice = payable, buyPriceAtSale = current.buyPrice,
                    paymentType = "Udhaar", employeeRole = role.name, dayKey = day, createdAt = now, customerId = customer.id)
                val id = db.saleDao().insert(sale)
                savedSale = sale.copy(id = id)
            }
            db.khataDao().insert(KhataEntry(customerId = customer.id, type = "UDHAAR", amount = totalPayable, dayKey = day, createdAt = now))
        }
        val result = savedSale ?: throw IllegalStateException("Udhaar sale save nahi hui")
        db.activityDao().add(ActivityLog(role=role.name,action="UDHAAR_SALE",detail="${result.productName} x$quantity: ${Money.show(result.finalPrice * quantity)}",createdAt=now))
        return result
    }

    // Manual udhaar ya jama. Udhaar par had check hota hai. Null = kamyab, warna wajah.
    suspend fun manualEntry(customer: Customer, type: String, amount: Long, paymentMethod: String = "Cash", role: Role = Role.OWNER): String? {
        if (type == "JAMA" && paymentMethod == "Cash" && db.cashDao().closeFor(DateKeys.today()) != null) {
            return "Aaj ka cash drawer close hai. Owner se reopen karwa lein"
        }
        return db.withTransaction {
            val balance = db.khataDao().balance(customer.id)
            if (type == "UDHAAR" && !KhataRules.canTakeUdhaar(balance, customer.udhaarLimit, amount)) {
                "Udhaar had khatam hai. Baqi ${Money.show(balance)}"
            } else {
                val entryId=db.khataDao().insert(
                    KhataEntry(
                        customerId = customer.id, type = type, amount = amount,
                        dayKey = DateKeys.today(), createdAt = System.currentTimeMillis()
                    )
                )
                if (type == "JAMA" && paymentMethod == "Cash") db.cashDao().add(CashEntry(type="IN",amount=amount,reason="Khata collection: ${customer.name}",dayKey=DateKeys.today()))
                if (type == "JAMA" && paymentMethod != "Cash") db.paymentDao().insert(PaymentEntry(channel="Bank / Wallet",bankName="Khata collection",senderInfo=customer.name,amount=amount,tid="KHATA-$entryId",dayKey=DateKeys.today(),createdAt=System.currentTimeMillis()))
                db.activityDao().add(ActivityLog(role=role.name,action="KHATA_$type",detail="${customer.name}: ${Money.show(amount)}",createdAt=System.currentTimeMillis()))
                null
            }
        }
    }
}

fun openCustomerMessage(context: android.content.Context, phone: String, message: String, whatsapp: Boolean) {
    if (whatsapp) {
        val base = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_TEXT, message)
        }
        val standard = Intent(base).setPackage("com.whatsapp")
        val business = Intent(base).setPackage("com.whatsapp.w4b")
        when {
            standard.resolveActivity(context.packageManager) != null -> context.startActivity(standard)
            business.resolveActivity(context.packageManager) != null -> context.startActivity(business)
            else -> context.startActivity(Intent.createChooser(base, "WhatsApp ya doosri app select karein"))
        }
    } else {
        val intent = Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:$phone")).putExtra("sms_body", message)
        runCatching { context.startActivity(intent) }
    }
}

@Composable
fun KhataScreen(db: AppDatabase, role: Role, initialCustomerId: Long? = null, onBack: () -> Unit) {
    val scope = rememberCoroutineScope()
    val service = remember { KhataService(db) }
    val context = LocalContext.current
    val numbers = KeyboardOptions(keyboardType = KeyboardType.Number)
    var rows by remember { mutableStateOf<List<CustomerBalanceRow>>(emptyList()) }
    var selected by remember { mutableStateOf<Customer?>(null) }
    var balance by remember { mutableStateOf(0L) }
    var history by remember { mutableStateOf<List<KhataEntry>>(emptyList()) }
    var amountText by remember { mutableStateOf("") }
    var collectionMethod by remember { mutableStateOf("Cash") }
    var msg by remember { mutableStateOf("") }
    var customerQuery by remember { mutableStateOf("") }
    var newName by remember { mutableStateOf("") }
    var newPhone by remember { mutableStateOf("") }
    var newCnic by remember { mutableStateOf("") }
    var newLimit by remember { mutableStateOf("5000") }

    fun reload() {
        scope.launch {
            rows = db.customerDao().allWithBalances()
            val cur = selected
            if (cur != null) {
                balance = db.khataDao().balance(cur.id)
                history = db.khataDao().history(cur.id)
            }
        }
    }

    LaunchedEffect(initialCustomerId) {
        if (initialCustomerId != null) {
            val customer = db.customerDao().byId(initialCustomerId)
            if (customer != null) {
                selected = customer
                balance = db.khataDao().balance(customer.id)
                history = db.khataDao().history(customer.id)
            }
        }
        reload()
    }

    Column(Modifier.fillMaxSize().padding(16.dp).verticalScroll(rememberScrollState())) {
        LocalizedText("UDHAAR / KHATA", fontSize = 22.sp)
        LocalizedText("Naya customer", fontSize = 16.sp)
        OutlinedTextField(
            value = newName, onValueChange = { newName = it },
            label = { LocalizedText("Naam") }, singleLine = true
        )
        OutlinedTextField(
            value = newPhone,
            onValueChange = { newPhone = it.filter { ch -> (ch in '0'..'9') }.take(11) },
            label = { LocalizedText("Phone (03xxxxxxxxx)") }, singleLine = true, keyboardOptions = numbers
        )
        OutlinedTextField(
            value = newCnic,
            onValueChange = { newCnic = it.filter { ch -> (ch in '0'..'9') }.take(13) },
            label = { LocalizedText("CNIC (13 digit)") }, singleLine = true, keyboardOptions = numbers
        )
        OutlinedTextField(
            value = newLimit, onValueChange = { newLimit = it },
            label = { LocalizedText("Udhaar had (Rs, default 5000)") }, singleLine = true, keyboardOptions = numbers
        )
        Button(onClick = {
            val limit = Money.fromRupees(newLimit)
            if (newName.isBlank()) {
                msg = "Naam likho"
            } else if (!(newPhone.length == 11 && newPhone.startsWith("03"))) {
                msg = "Phone 03 se shuru hona chahiye aur 11 digit ka ho"
            } else if (newCnic.length != 13) {
                msg = "CNIC 13 digit ka hona chahiye"
            } else if (limit == null) {
                msg = "Udhaar had galat hai"
            } else {
                ActionGuard.launch(scope, "Khata.kt:2") {
                    try {
                        db.customerDao().insert(
                            Customer(
                                name = newName.trim(), phone = newPhone,
                                cnic = formatCnic(newCnic), udhaarLimit = limit
                            )
                        )
                        newName = ""; newPhone = ""; newCnic = ""; newLimit = "5000"
                        msg = "Customer save ho gaya"
                        reload()
                    } catch (e: Exception) {
                        msg = "Ye phone pehle se khata mein hai"
                    }
                }
            }
        }, modifier = Modifier.fillMaxWidth()) { LocalizedText("CUSTOMER SAVE KARO") }

        Spacer(Modifier.height(12.dp))
        LocalizedText("Customers (${rows.size})", fontSize = 16.sp)
        OutlinedTextField(
            value = customerQuery,
            onValueChange = { customerQuery = it },
            label = { LocalizedText("Customer name ya mobile number se search karein") },
            singleLine = true,
            modifier = Modifier.fillMaxWidth()
        )
        val matchingRows = rows.filter { row ->
            val cust = row.customer
            customerQuery.isBlank() || cust.name.contains(customerQuery.trim(), ignoreCase = true) || cust.phone.contains(customerQuery.trim())
        }.take(50)
        LocalizedText("${matchingRows.size} customers shown (maximum 50)")
        matchingRows.forEach { row ->
            val cust = row.customer
            val bal = row.balance
            TextButton(onClick = {
                selected = cust
                amountText = ""
                msg = ""
                reload()
            }) { LocalizedText("${cust.name} | ${KhataRules.describe(bal)}") }
        }

        val chosen = selected
        if (chosen != null) {
            Spacer(Modifier.height(12.dp))
            LocalizedText("${chosen.name} | ${chosen.phone} | CNIC ${chosen.cnic}")
            LocalizedText("Udhaar had: ${Money.show(chosen.udhaarLimit)}")
            LocalizedText(KhataRules.describe(balance), fontSize = 18.sp)
            val statement = "Assalam-o-Alaikum ${chosen.name},\n${ShopInfo.NAME} ka aapka khata statement:\nCurrent balance: ${Money.show(balance)}\nDate: ${DateKeys.today()}\nKisi ghalti ki surat mein shop se rabta karein."
            Row {
                Button(onClick = {
                    runCatching {
                        val intent = Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:${chosen.phone}"))
                            .putExtra("sms_body", statement)
                        context.startActivity(intent)
                    }.onFailure { msg = "SMS app available nahi hai" }
                }) { LocalizedText("SMS KHATA") }
                Spacer(Modifier.width(8.dp))
                OutlinedButton(onClick = {
                    runCatching {
                        val intent = Intent(Intent.ACTION_SEND).apply {
                            type = "text/plain"
                            putExtra(Intent.EXTRA_TEXT, statement)
                            setPackage("com.whatsapp")
                        }
                        context.startActivity(intent)
                    }.onFailure { msg = "WhatsApp installed ya available nahi hai" }
                }) { LocalizedText("WHATSAPP") }
            }
            OutlinedTextField(
                value = amountText, onValueChange = { amountText = it },
                label = { LocalizedText("Amount (Rs)") }, singleLine = true, keyboardOptions = numbers
            )
            Row { listOf("Cash", "Bank / Wallet").forEach { FilterChip(selected=collectionMethod==it,onClick={collectionMethod=it},label={LocalizedText("Jama: $it")}) } }
            Row {
                Button(onClick = {
                    val a = Money.fromRupees(amountText)
                    if (a == null || a <= 0L) {
                        msg = "Amount sahi likho"
                    } else {
                        ActionGuard.launch(scope, "Khata.kt:3") {
                            msg = service.manualEntry(chosen, "UDHAAR", a, role = role) ?: "Udhaar darj ho gaya"
                            amountText = ""
                            reload()
                        }
                    }
                }) { LocalizedText("Udhaar Do") }
                Spacer(Modifier.width(8.dp))
                Button(onClick = {
                    val a = Money.fromRupees(amountText)
                    if (a == null || a <= 0L) {
                        msg = "Amount sahi likho"
                    } else {
                        ActionGuard.launch(scope, "Khata.kt:4") {
                            msg = service.manualEntry(chosen, "JAMA", a, collectionMethod, role) ?: if (collectionMethod == "Cash") "Paise jama ho gaye (cash drawer mein add)" else "Paise jama ho gaye"
                            amountText = ""
                            reload()
                        }
                    }
                }) { LocalizedText("Paise Jama Karo") }
            }
            Spacer(Modifier.height(8.dp))
            LocalizedText("Hisaab (date-wise)", fontSize = 16.sp)
            history.forEach { e ->
                val sign = if (e.type == "UDHAAR") "+" else "-"
                LocalizedText("${e.dayKey}   $sign ${Money.show(e.amount)}   ${e.type}")
            }
        }

        Spacer(Modifier.height(8.dp))
        LocalizedText(msg)
        TextButton(onClick = onBack) { LocalizedText("Wapas") }
    }
}
