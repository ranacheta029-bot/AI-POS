package com.aidigishop.app

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.room.withTransaction
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch

private val businessNumeric = KeyboardOptions(keyboardType = KeyboardType.Number)

@Composable
private fun BusinessPage(title: String, back: () -> Unit, content: @Composable ColumnScope.() -> Unit) {
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp)) {
        LocalizedText(title, fontSize = 23.sp)
        Spacer(Modifier.height(12.dp))
        content()
        Spacer(Modifier.height(12.dp))
        TextButton(onClick = back) { LocalizedText("Wapas") }
    }
}

@Composable
fun PurchaseSupplierScreen(db: AppDatabase, back: () -> Unit) {
    val scope = rememberCoroutineScope()
    var suppliers by remember { mutableStateOf(emptyList<Supplier>()) }
    var purchases by remember { mutableStateOf(emptyList<Purchase>()) }
    var supplierPayments by remember { mutableStateOf(emptyList<SupplierPayment>()) }
    var supplierPayAmount by remember { mutableStateOf("") }; var supplierPayMode by remember { mutableStateOf("Cash") }; var supplierPayNote by remember { mutableStateOf("") }
    var purchaseOrders by remember { mutableStateOf(emptyList<PurchaseOrder>()) }
    var orderDescription by remember { mutableStateOf("") }; var orderQty by remember { mutableStateOf("1") }; var orderCost by remember { mutableStateOf("") }; var orderNote by remember { mutableStateOf("") }
    var name by remember { mutableStateOf("") }; var phone by remember { mutableStateOf("") }; var address by remember { mutableStateOf("") }
    var selectedSupplier by remember { mutableStateOf<Long?>(null) }
    var code by remember { mutableStateOf("") }; var productName by remember { mutableStateOf("") }
    var qty by remember { mutableStateOf("1") }; var unitCost by remember { mutableStateOf("") }; var unitSale by remember { mutableStateOf("") }; var paid by remember { mutableStateOf("") }; var purchasePayment by remember { mutableStateOf("Cash") }; var note by remember { mutableStateOf("") }
    var message by remember { mutableStateOf("") }
    suspend fun refresh() { suppliers = db.supplierDao().all(); purchases = db.purchaseDao().all(); supplierPayments = db.supplierPaymentDao().all(); purchaseOrders = db.purchaseOrderDao().all(); if (selectedSupplier == null) selectedSupplier = suppliers.firstOrNull()?.id }
    LaunchedEffect(Unit) { refresh() }
    BusinessPage("PURCHASES + SUPPLIERS (OFFLINE)", back) {
        LocalizedText("Supplier register")
        OutlinedTextField(name, { name = it }, label = { LocalizedText("Supplier name") }, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(phone, { phone = it.filter(Char::isDigit).take(15) }, label = { LocalizedText("Phone") }, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(address, { address = it }, label = { LocalizedText("Address") }, modifier = Modifier.fillMaxWidth())
        Button(onClick = {
            if (name.isBlank() || phone.isBlank()) message = "Supplier name aur phone zaroori hain" else ActionGuard.launch(scope, "BusinessModules.kt:1") {
                try { db.supplierDao().insert(Supplier(name = name.trim(), phone = phone, address = address)); name = ""; phone = ""; address = ""; message = "Supplier save ho gaya"; refresh() }
                catch (_: Exception) { message = "Ye phone number pehle supplier mein mojood hai" }
            }
        }) { LocalizedText("ADD SUPPLIER") }
        suppliers.forEach { s -> FilterChip(selected = selectedSupplier == s.id, onClick = { selectedSupplier = s.id }, label = { LocalizedText("${s.name} (${s.phone})") }) }
        Divider()
        LocalizedText("Stock purchase entry")
        OutlinedTextField(code, { code = it }, label = { LocalizedText("Existing product code") }, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(productName, { productName = it }, label = { LocalizedText("Product name (new stock record) ") }, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(qty, { qty = it.filter(Char::isDigit).take(6) }, label = { LocalizedText("Quantity") }, keyboardOptions = businessNumeric, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(unitCost, { unitCost = it }, label = { LocalizedText("Unit purchase cost Rs") }, keyboardOptions = businessNumeric, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(unitSale, { unitSale = it }, label = { LocalizedText("New product sale price Rs (new item only)") }, keyboardOptions = businessNumeric, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(paid, { paid = it }, label = { LocalizedText("Paid to supplier Rs") }, keyboardOptions = businessNumeric, modifier = Modifier.fillMaxWidth())
        Row { listOf("Cash", "Bank / Wallet").forEach { FilterChip(selected = purchasePayment == it, onClick = { purchasePayment = it }, label = { LocalizedText(it) }) } }
        OutlinedTextField(note, { note = it }, label = { LocalizedText("Invoice / note") }, modifier = Modifier.fillMaxWidth())
        Button(onClick = {
            val q = qty.toIntOrNull(); val cost = Money.fromRupees(unitCost); val saleRate = Money.fromRupees(unitSale); val p = if (paid.isBlank()) 0L else Money.fromRupees(paid)
            if (selectedSupplier == null || q == null || q <= 0 || q > 1_000_000 || cost == null || cost <= 0 ||
                (q != null && cost != null && cost > Long.MAX_VALUE / q.toLong()) || p == null ||
                (q != null && cost != null && p > cost * q.toLong())) message = "Supplier, quantity aur amount check karein" else ActionGuard.launch(scope, "BusinessModules.kt:2") {
                if(purchasePayment=="Cash" && p>0 && db.cashDao().closeFor(DateKeys.today())!=null) { message="Cash drawer close hai; owner se reopen karwa lein"; return@launch }
                try {
                    val existing = if (code.isBlank()) null else db.productDao().byCode(code.trim())
                    if (existing == null && (productName.isBlank() || code.isBlank() || saleRate == null || saleRate < cost)) { message = "New product ke liye naam, code aur sale price (cost se kam nahi) zaroori hai"; return@launch }
                    db.withTransaction {
                        if (existing != null) {
                            val current = db.productDao().byId(existing.id) ?: throw IllegalStateException("Product record nahi mila")
                            val newStockLong = current.stock.toLong() + q.toLong()
                            require(newStockLong <= Int.MAX_VALUE) { "Stock quantity limit se zyada hai" }
                            val oldStockValue = Math.multiplyExact(current.buyPrice, current.stock.toLong())
                            val incomingStockValue = Math.multiplyExact(cost, q.toLong())
                            val weightedCost = Math.addExact(oldStockValue, incomingStockValue) / newStockLong
                            db.productDao().update(current.copy(stock = newStockLong.toInt(), buyPrice = weightedCost))
                        } else {
                            db.productDao().insert(Product(name = productName.trim(), code = code.trim(), category = "General", rack = "A", buyPrice = cost, salePrice = saleRate!!, stock = q))
                        }
                        val purchaseId=db.purchaseDao().insert(Purchase(supplierId = selectedSupplier!!, productName = productName.ifBlank { existing?.name ?: code }, productCode = code, quantity = q, unitCost = cost, total = cost * q, paid = p, dayKey = DateKeys.today(), note = note, paymentType = purchasePayment))
                        if (purchasePayment == "Cash" && p > 0) db.cashDao().add(CashEntry(type = "OUT", amount = p, reason = "Supplier purchase payment", dayKey = DateKeys.today()))
                        if (purchasePayment != "Cash" && p > 0) db.paymentDao().insert(PaymentEntry(channel="Bank / Wallet",bankName="Supplier purchase",senderInfo="Supplier #$selectedSupplier / Purchase #$purchaseId",amount=p,tid="PURCHASE-$purchaseId",dayKey=DateKeys.today(),createdAt=System.currentTimeMillis(),direction="OUT"))
                    }
                    message = "Purchase save aur stock update ho gaya"; code = ""; productName = ""; qty = "1"; unitCost = ""; unitSale = ""; paid = ""; note = ""; refresh()
                } catch (_: Exception) { message = "Purchase save nahi hui: product code duplicate ho sakta hai" }
            }
        }) { LocalizedText("SAVE PURCHASE + UPDATE STOCK") }
        LocalizedText("Supplier outstanding")
        suppliers.forEach { supplier ->
            val due = (supplier.openingBalance + purchases.filter { it.supplierId == supplier.id }.sumOf { it.total - it.paid } - supplierPayments.filter { it.supplierId == supplier.id }.sumOf { it.amount }).coerceAtLeast(0L)
            LocalizedText("${supplier.name}: ${Money.show(due)} due")
        }
        LocalizedText("Supplier payment / outstanding clear")
        OutlinedTextField(supplierPayAmount,{supplierPayAmount=it},label={LocalizedText("Payment Rs")},keyboardOptions=businessNumeric,modifier=Modifier.fillMaxWidth())
        OutlinedTextField(supplierPayNote,{supplierPayNote=it},label={LocalizedText("Payment note / reference")},modifier=Modifier.fillMaxWidth())
        Row { listOf("Cash","Bank / Wallet").forEach { FilterChip(selected=supplierPayMode==it,onClick={supplierPayMode=it},label={LocalizedText(it)}) } }
        Button(onClick={
            val amount=Money.fromRupees(supplierPayAmount); val supplier=suppliers.firstOrNull { it.id==selectedSupplier }
            val due=supplier?.let { (it.openingBalance + purchases.filter { p->p.supplierId==it.id }.sumOf { p->p.total-p.paid } - supplierPayments.filter { p->p.supplierId==it.id }.sumOf { p->p.amount }).coerceAtLeast(0L) } ?: 0L
            if(supplier==null||amount==null||amount<=0||amount>due) message="Supplier aur payment outstanding ke mutabiq check karein" else ActionGuard.launch(scope, "BusinessModules.kt:3") {
                if(supplierPayMode=="Cash" && db.cashDao().closeFor(DateKeys.today())!=null) { message="Cash drawer close hai; owner se reopen karwa lein"; return@launch }
                db.withTransaction {
                    val paymentId=db.supplierPaymentDao().insert(SupplierPayment(supplierId=supplier.id,amount=amount,paymentType=supplierPayMode,dayKey=DateKeys.today(),note=supplierPayNote))
                    if(supplierPayMode=="Cash") db.cashDao().add(CashEntry(type="OUT",amount=amount,reason="Supplier payment ${supplier.name}",dayKey=DateKeys.today()))
                    else db.paymentDao().insert(PaymentEntry(channel="Bank / Wallet",bankName="Supplier payment",senderInfo=supplier.name,amount=amount,tid="SUPPLIER-PAY-$paymentId",dayKey=DateKeys.today(),createdAt=System.currentTimeMillis(),direction="OUT"))
                }
                supplierPayAmount="";supplierPayNote="";message="Supplier payment record ho gayi";refresh()
            }
        }) { LocalizedText("RECORD SUPPLIER PAYMENT") }
        Divider()
        LocalizedText("Purchase order (stock receive hone se pehle planning)")
        OutlinedTextField(orderDescription, { orderDescription = it }, label = { LocalizedText("Item / description") }, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(orderQty, { orderQty = it.filter(Char::isDigit) }, label = { LocalizedText("Quantity") }, keyboardOptions = businessNumeric, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(orderCost, { orderCost = it }, label = { LocalizedText("Expected total cost Rs") }, keyboardOptions = businessNumeric, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(orderNote, { orderNote = it }, label = { LocalizedText("Order note") }, modifier = Modifier.fillMaxWidth())
        Button(onClick = {
            val q = orderQty.toIntOrNull(); val c = Money.fromRupees(orderCost)
            if (selectedSupplier == null || orderDescription.isBlank() || q == null || q <= 0 || c == null || c <= 0) message = "Purchase order details check karein" else ActionGuard.launch(scope, "BusinessModules.kt:4") {
                db.purchaseOrderDao().insert(PurchaseOrder(supplierId = selectedSupplier!!, itemDescription = orderDescription, quantity = q, expectedCost = c, createdAt = System.currentTimeMillis(), note = orderNote))
                orderDescription = ""; orderQty = "1"; orderCost = ""; orderNote = ""; message = "Purchase order create ho gaya"; refresh()
            }
        }) { LocalizedText("CREATE PURCHASE ORDER") }
        purchaseOrders.forEach { order ->
            LocalizedText("PO #${order.id} | Supplier #${order.supplierId} | ${order.itemDescription} | Qty ${order.quantity} | ${Money.show(order.expectedCost)} | ${order.status}")
            LocalizedText("Stock receive karne ke liye upar Purchase Entry complete karein; PO status alag se track hota hai.")
            Row { listOf("DRAFT", "ORDERED", "CANCELLED").forEach { state ->
                TextButton(onClick = { ActionGuard.launch(scope, "BusinessModules.kt:5") { db.purchaseOrderDao().update(order.copy(status = state)); refresh() } }) { LocalizedText(state) }
            } }
        }
        Divider()
        LocalizedText("Purchase history")
        purchases.take(30).forEach { p -> LocalizedText("${p.dayKey} | ${p.productName} | Qty ${p.quantity} | Total ${Money.show(p.total)} | Paid ${Money.show(p.paid)} | Supplier #${p.supplierId}") }
        LocalizedText("Supplier payment history")
        supplierPayments.take(30).forEach { p -> LocalizedText("${p.dayKey} | Supplier #${p.supplierId} | ${Money.show(p.amount)} | ${p.paymentType} | ${p.note}") }
        LocalizedText(message)
    }
}

@Composable
fun InstallmentsScreen(db: AppDatabase, back: () -> Unit) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    var customers by remember { mutableStateOf(emptyList<Customer>()) }; var rows by remember { mutableStateOf(emptyList<Installment>()) }
    var customerId by remember { mutableStateOf<Long?>(null) }; var description by remember { mutableStateOf("") }
    var total by remember { mutableStateOf("") }; var down by remember { mutableStateOf("") }; var monthly by remember { mutableStateOf("") }; var due by remember { mutableStateOf(DateKeys.today()) }; var downMethod by remember { mutableStateOf("Cash") }
    var collect by remember { mutableStateOf("") }; var collectMethod by remember { mutableStateOf("Cash") }; var message by remember { mutableStateOf("") }; var customerSearch by remember { mutableStateOf("") }
    suspend fun refresh() {
        customers = db.customerDao().all(); rows = db.installmentDao().all(); if (customerId == null) customerId = customers.firstOrNull()?.id
        val activeAlerts = db.alertDao().open()
        rows.filter { it.status == "ACTIVE" && it.dueDay < DateKeys.today() }.forEach { plan ->
            val marker = "LATE_QIST:${plan.id}"
            if (activeAlerts.none { it.message.contains(marker) }) db.alertDao().add(ShopAlert(kind="LATE_QIST",message="$marker overdue since ${plan.dueDay}",dayKey=DateKeys.today()))
        }
    }
    LaunchedEffect(Unit) { refresh() }
    BusinessPage("CUSTOMER QIST / INSTALLMENTS", back) {
        LocalizedText("Customer select karein (${customers.size} registered)")
        OutlinedTextField(customerSearch, { customerSearch = it }, label = { LocalizedText("Naam ya mobile number search karein") }, singleLine = true, modifier = Modifier.fillMaxWidth())
        val matchingCustomers = customers.filter { c -> customerSearch.isBlank() || c.name.contains(customerSearch.trim(), ignoreCase = true) || c.phone.contains(customerSearch.trim()) }.take(30)
        matchingCustomers.forEach { c -> FilterChip(selected = customerId == c.id, onClick = { customerId = c.id }, label = { LocalizedText("${c.name} - ${c.phone}") }) }
        customers.firstOrNull { it.id == customerId }?.let { c -> LocalizedText("Selected: ${c.name} (${c.phone})") }
        OutlinedTextField(description, { description = it }, label = { LocalizedText("Item / plan detail") }, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(total, { total = it }, label = { LocalizedText("Total price Rs") }, keyboardOptions = businessNumeric, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(down, { down = it }, label = { LocalizedText("Advance / down payment Rs") }, keyboardOptions = businessNumeric, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(monthly, { monthly = it }, label = { LocalizedText("Monthly qist Rs") }, keyboardOptions = businessNumeric, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(due, { due = it }, label = { LocalizedText("First due date YYYY-MM-DD") }, modifier = Modifier.fillMaxWidth())
        Row { listOf("Cash", "Bank / Wallet").forEach { FilterChip(selected = downMethod == it, onClick = { downMethod = it }, label = { LocalizedText("Down payment: $it") }) } }
        Button(onClick = {
            val t = Money.fromRupees(total); val d = if (down.isBlank()) 0L else Money.fromRupees(down); val m = Money.fromRupees(monthly)
            if (customerId == null || description.isBlank() || t == null || d == null || m == null || t <= 0 || d > t || m <= 0 || !due.matches(Regex("\\d{4}-\\d{2}-\\d{2}")) || runCatching { java.time.LocalDate.parse(due) }.isFailure) message = "Qist details check karein" else ActionGuard.launch(scope, "BusinessModules.kt:6") {
                db.withTransaction {
                    val planId=db.installmentDao().insert(Installment(customerId = customerId!!, itemDescription = description, total = t, downPayment = d, monthlyAmount = m, paidAmount = d, dueDay = due, status = if (d >= t) "COMPLETED" else "ACTIVE", downPaymentMethod=downMethod,lastPaymentMethod=downMethod))
                    if (downMethod == "Cash" && d > 0) db.cashDao().add(CashEntry(type = "IN", amount = d, reason = "Installment down payment", dayKey = DateKeys.today()))
                    if (downMethod != "Cash" && d > 0) db.paymentDao().insert(PaymentEntry(channel="Bank / Wallet",bankName="Qist down payment",senderInfo="Plan #$planId",amount=d,tid="QIST-DOWN-$planId",dayKey=DateKeys.today(),createdAt=System.currentTimeMillis()))
                }
                message = "Qist plan save ho gaya"; description = ""; total = ""; down = ""; monthly = ""; refresh()
            }
        }) { LocalizedText("CREATE QIST PLAN") }
        Divider()
        LocalizedText("Qist collection / late status")
        rows.forEach { r ->
            val customer = customers.firstOrNull { it.id == r.customerId }
            val balance = (r.total - r.paidAmount).coerceAtLeast(0L)
            LocalizedText("${customer?.name ?: "Customer #${r.customerId}"} | ${r.itemDescription} | Due ${r.dueDay} | Remaining ${Money.show(balance)} | ${r.status} | Down: ${r.downPaymentMethod}, last: ${r.lastPaymentMethod}")
            if (customer != null && r.status == "ACTIVE" && balance > 0) {
                val reminder = "Assalam-o-Alaikum ${customer.name},\n${ShopInfo.NAME} ki taraf se qist reminder:\nItem: ${r.itemDescription}\nRemaining: ${Money.show(balance)}\nDue date: ${r.dueDay}\nBarah-e-karam qist jama karwa dein. Shukriya."
                Row {
                    TextButton(onClick = { runCatching { openCustomerMessage(context, customer.phone, reminder, false) }.onFailure { message = "SMS app available nahi hai" } }) { LocalizedText("SMS REMINDER") }
                    TextButton(onClick = { runCatching { openCustomerMessage(context, customer.phone, reminder, true) }.onFailure { message = "WhatsApp installed ya available nahi hai" } }) { LocalizedText("WHATSAPP") }
                }
            }
            if (r.status == "ACTIVE" && balance > 0) {
                OutlinedTextField(collect, { collect = it }, label = { LocalizedText("Payment Rs") }, keyboardOptions = businessNumeric, modifier = Modifier.fillMaxWidth())
                Row { listOf("Cash", "Bank / Wallet").forEach { FilterChip(selected = collectMethod == it, onClick = { collectMethod = it }, label = { LocalizedText(it) }) } }
                Button(onClick = {
                    val amount = Money.fromRupees(collect)
                    if (amount == null || amount <= 0 || amount > balance) message = "Payment remaining balance se zyada nahi ho sakti" else ActionGuard.launch(scope, "BusinessModules.kt:7") {
                        val next = r.paidAmount + amount
                        val previousPeriods = ((r.paidAmount - r.downPayment).coerceAtLeast(0L) / r.monthlyAmount).toInt()
                        val nextPeriods = ((next - r.downPayment).coerceAtLeast(0L) / r.monthlyAmount).toInt()
                        val nextDue = runCatching { java.time.LocalDate.parse(r.dueDay).plusMonths((nextPeriods - previousPeriods).toLong()).toString() }.getOrDefault(r.dueDay)
                        db.withTransaction {
                            db.installmentDao().update(r.copy(paidAmount = next, dueDay = nextDue, status = if (next >= r.total) "COMPLETED" else "ACTIVE",lastPaymentMethod=collectMethod))
                            if (collectMethod == "Cash") db.cashDao().add(CashEntry(type = "IN", amount = amount, reason = "Qist collection #${r.id}", dayKey = DateKeys.today()))
                            else db.paymentDao().insert(PaymentEntry(channel="Bank / Wallet",bankName="Qist collection",senderInfo="Plan #${r.id}",amount=amount,tid="QIST-PAY-${r.id}-${System.currentTimeMillis()}",dayKey=DateKeys.today(),createdAt=System.currentTimeMillis()))
                        }
                        collect = ""; message = if (collectMethod == "Cash") "Qist payment record ho gayi (cash drawer mein add)" else "Qist payment record ho gayi"; refresh()
                    }
                }) { LocalizedText("COLLECT QIST") }
                if (r.dueDay < DateKeys.today()) LocalizedText("⚠ LATE QIST — customer follow-up required")
            }
        }
        LocalizedText(message)
    }
}

@Composable
fun ReturnsWarrantyScreen(db: AppDatabase, back: () -> Unit) {
    val scope = rememberCoroutineScope()
    var sales by remember { mutableStateOf(emptyList<Sale>()) }
    var returns by remember { mutableStateOf(emptyList<ReturnEntry>()) }
    // Udhaar sales ke customer ka naam (sale id -> naam): sirf picker mein dikhane ke liye
    var udhaarCustomerNames by remember { mutableStateOf(emptyMap<Long, String>()) }
    var saleId by remember { mutableStateOf("") }; var reason by remember { mutableStateOf("") }; var refund by remember { mutableStateOf("") }; var warranty by remember { mutableStateOf("") }; var message by remember { mutableStateOf("") }
    var restockable by remember { mutableStateOf(true) }
    suspend fun refresh() {
        sales = db.saleDao().allSales(); returns = db.returnDao().all()
        val customers = db.customerDao().all()
        udhaarCustomerNames = sales.filter { it.paymentType == "Udhaar" }.associate { s ->
            val cid = s.customerId ?: db.khataDao().udhaarAt(s.createdAt)?.customerId
            s.id to (customers.firstOrNull { it.id == cid }?.name ?: "Customer ?")
        }
        val activeAlerts = db.alertDao().open()
        returns.filter { it.warrantyUntil.isNotBlank() && it.warrantyUntil <= DateKeys.today() }.forEach { item ->
            val marker = "WARRANTY_END:${item.id}"
            if (activeAlerts.none { it.message.contains(marker) }) db.alertDao().add(ShopAlert(kind = "WARRANTY_END", message = "$marker warranty date ${item.warrantyUntil}", dayKey = DateKeys.today()))
        }
    }
    LaunchedEffect(Unit) { refresh() }
    BusinessPage("RETURNS + WARRANTY REGISTER", back) {
        LocalizedText("Recent sales se Sale ID select karein. RETURNED wali sale dobara return nahi hogi.")
        sales.forEach { s ->
            val udhaarTag = if (s.paymentType == "Udhaar") " | UDHAAR: ${udhaarCustomerNames[s.id] ?: ""}" else ""
            val returnTag = if (returns.any { it.saleId == s.id }) " | RETURNED" else ""
            TextButton(onClick = { saleId = s.id.toString(); refund = (s.finalPrice / 100.0).toString() }) {
                LocalizedText("Sale #${s.id} | ${s.productName} | ${Money.show(s.finalPrice)} | ${s.dayKey}$udhaarTag$returnTag")
            }
        }
        OutlinedTextField(saleId, { saleId = it.filter(Char::isDigit) }, label = { LocalizedText("Sale ID") }, keyboardOptions = businessNumeric, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(refund, { refund = it }, label = { LocalizedText("Refund Rs") }, keyboardOptions = businessNumeric, modifier = Modifier.fillMaxWidth())
        val selectedSale = sales.firstOrNull { it.id == saleId.toLongOrNull() }
        if (selectedSale != null) {
            LocalizedText(
                when (selectedSale.paymentType) {
                    "Udhaar" -> "Udhaar sale: cash ya bank refund NAHI hoga. Customer ka khata balance sirf return amount jitna kam hoga."
                    "Cash" -> "Cash sale: refund cash drawer se (Cash OUT) record hoga."
                    else -> "${selectedSale.paymentType} sale: refund ${selectedSale.paymentType} (OUT) mein record hoga."
                }
            )
        }
        OutlinedTextField(reason, { reason = it }, label = { LocalizedText("Return reason / fault") }, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(warranty, { warranty = it }, label = { LocalizedText("Warranty until YYYY-MM-DD (optional)") }, modifier = Modifier.fillMaxWidth())
        Row(verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) { Checkbox(checked = restockable, onCheckedChange = { restockable = it }); LocalizedText("Returned phone resellable hai — stock mein wapas add karo") }
        Button(onClick = {
            val id = saleId.toLongOrNull(); val amount = Money.fromRupees(refund); val sale = sales.firstOrNull { it.id == id }
            if (sale == null || amount == null || amount <= 0 || amount > sale.finalPrice || reason.isBlank() || (warranty.isNotBlank() && runCatching { java.time.LocalDate.parse(warranty) }.isFailure)) {
                message = "Sale ID, refund, reason ya warranty date check karein"
            } else ActionGuard.launch(scope, "BusinessModules.kt:8") {
                val isUdhaar = sale.paymentType == "Udhaar"
                val refundLabel = when {
                    isUdhaar -> "Khata adjust"
                    sale.paymentType == "Cash" -> "Cash"
                    else -> sale.paymentType
                }
                if (refundLabel == "Cash" && db.cashDao().closeFor(DateKeys.today()) != null) {
                    message = "Cash drawer close hai; owner se reopen karwa lein"; return@launch
                }
                // Udhaar sale ka customer: naye sales mein customerId, purani sales mein usi waqt ki UDHAAR khata entry se
                val udhaarCustomerId: Long? = if (isUdhaar) (sale.customerId ?: db.khataDao().udhaarAt(sale.createdAt)?.customerId) else null
                if (isUdhaar && udhaarCustomerId == null) {
                    message = "Is udhaar sale ka customer nahi mila, isliye return nahi ho sakta. Khata screen se check karein."; return@launch
                }
                val product = db.productDao().byId(sale.productId)
                var refusal: String? = null
                db.withTransaction {
                    if (db.returnDao().countForSale(sale.id) > 0) {
                        refusal = "Is sale ki return entry pehle mojood hai"
                    } else {
                        if (product != null && restockable) db.productDao().addStock(product.id, 1)
                        db.returnDao().insert(ReturnEntry(saleId = sale.id, productName = sale.productName, quantity = 1, refund = amount, reason = reason, dayKey = DateKeys.today(), warrantyUntil = warranty, refundMethod = refundLabel, restockable = restockable))
                        if (udhaarCustomerId != null) {
                            // Udhaar: cash/bank nahi, sirf khata balance kam
                            db.khataDao().insert(KhataEntry(customerId = udhaarCustomerId, type = "RETURN", amount = amount, dayKey = DateKeys.today(), createdAt = System.currentTimeMillis()))
                        } else if (refundLabel == "Cash") {
                            db.cashDao().add(CashEntry(type = "OUT", amount = amount, reason = "Customer return refund sale #${sale.id}", dayKey = DateKeys.today()))
                        } else {
                            db.paymentDao().insert(PaymentEntry(channel = sale.paymentType, bankName = "Customer return refund", senderInfo = "Sale #${sale.id}", amount = amount, tid = "RETURN-${sale.id}", dayKey = DateKeys.today(), createdAt = System.currentTimeMillis(), direction = "OUT"))
                        }
                    }
                }
                val problem = refusal
                if (problem != null) {
                    message = problem
                } else {
                    val balanceText = if (udhaarCustomerId != null) " Customer ka khata ab: ${Money.show(db.khataDao().balance(udhaarCustomerId))}." else ""
                    message = (if (isUdhaar) "Udhaar return save: khata balance kam hua, cash refund nahi hua." else if (restockable) "Return record save; resellable stock wapas add ho gaya" else "Return record save; item damaged/hold mein rakha gaya") + balanceText
                    saleId = ""; refund = ""; reason = ""; warranty = ""; restockable = true
                    refresh()
                }
            }
        }) { LocalizedText("SAVE RETURN + RESTOCK") }
        Divider()
        LocalizedText("Return / warranty history")
        returns.forEach { r -> LocalizedText("${r.dayKey} | Sale #${r.saleId} | ${r.productName} | Refund ${Money.show(r.refund)} (${r.refundMethod}) | ${if (r.restockable) "Restocked" else "Damaged / Hold"} | ${r.reason} | Warranty ${r.warrantyUntil}") }
        LocalizedText("Note: ek sale ki ek hi return allowed hai (offline register).")
        LocalizedText(message)
    }
}

@Composable
fun RackMapScreen(db: AppDatabase, back: () -> Unit) {
    var products by remember { mutableStateOf(emptyList<Product>()) }
    LaunchedEffect(Unit) { products = db.productDao().allProducts() }
    BusinessPage("SHOP RACK MAP", back) {
        LocalizedText("Rack A / B / C ke mutabiq stock location")
        listOf("A", "B", "C").forEach { rack ->
            LocalizedText("RACK $rack", fontSize = 18.sp)
            val rows = products.filter { it.rack.startsWith(rack, true) }
            if (rows.isEmpty()) LocalizedText("Is rack mein koi product assign nahi.")
            rows.forEach { p -> LocalizedText("${p.name} | ${p.code} | Qty ${p.stock}") }
            Divider()
        }
        LocalizedText("Rack assignment product add/edit form ke rack field se hoti hai.")
    }
}

@Composable
fun GrandTotalScreen(db: AppDatabase, back: () -> Unit) {
    var products by remember { mutableStateOf(emptyList<Product>()) }; var sales by remember { mutableStateOf(emptyList<Sale>()) }; var customers by remember { mutableStateOf(emptyList<Customer>()) }
    var stockBuy by remember { mutableLongStateOf(0L) }; var stockSale by remember { mutableLongStateOf(0L) }; var receivable by remember { mutableLongStateOf(0L) }; var monthSales by remember { mutableLongStateOf(0L) }
    var supplierDue by remember { mutableLongStateOf(0L) }; var installmentDue by remember { mutableLongStateOf(0L) }; var repairDue by remember { mutableLongStateOf(0L) }; var usedStock by remember { mutableLongStateOf(0L) }; var cashEstimate by remember { mutableLongStateOf(0L) }; var bankWalletReceived by remember { mutableLongStateOf(0L) }; var bankWalletPaid by remember { mutableLongStateOf(0L) }; var orderDue by remember { mutableLongStateOf(0L) }
    LaunchedEffect(Unit) {
        products = db.productDao().allProducts(); sales = db.saleDao().allSales(); customers = db.customerDao().all()
        stockBuy = products.sumOf { it.buyPrice * it.stock }; stockSale = products.sumOf { it.salePrice * it.stock }
        receivable = customers.sumOf { c -> db.khataDao().balance(c.id).coerceAtLeast(0L) }
        monthSales = db.saleDao().revenueFor(DateKeys.thisMonth())
        val purchases = db.purchaseDao().all(); val suppliers = db.supplierDao().all(); val supplierPayments = db.supplierPaymentDao().all()
        supplierDue = suppliers.sumOf { supplier -> (supplier.openingBalance + purchases.filter { it.supplierId == supplier.id }.sumOf { it.total-it.paid } - supplierPayments.filter { it.supplierId == supplier.id }.sumOf { it.amount }).coerceAtLeast(0L) }
        installmentDue = db.installmentDao().all().filter { it.status == "ACTIVE" }.sumOf { (it.total-it.paidAmount).coerceAtLeast(0L) }
        repairDue = db.repairDao().all().filter { it.status != "De diya" }.sumOf { (it.totalCost-it.advance).coerceAtLeast(0L) }
        usedStock = db.usedPhoneDao().all().filter { it.status == "IN_STOCK" }.sumOf { it.buyPrice + it.repairCost }
        val today=DateKeys.today(); val opening=db.cashDao().previousClose(today)?.counted ?: 0L
        val closed=db.cashDao().closeFor(today)
        cashEstimate=closed?.counted ?: (opening+db.saleDao().cashRevenueForDay(today)+db.cashDao().netFor(today)-db.expenseDao().cashTotalForDay(today))
        val bankRows=db.paymentDao().all().filter { it.dayKey.startsWith(DateKeys.thisMonth()) }
        bankWalletReceived=bankRows.filter { it.direction=="IN" }.sumOf { it.amount }
        bankWalletPaid=bankRows.filter { it.direction=="OUT" }.sumOf { it.amount }
        orderDue=db.localOrderDao().all().filter { it.status!="CANCELLED" && it.status!="DELIVERED" }.sumOf { (it.total-it.advance).coerceAtLeast(0L) }
    }
    BusinessPage("SHOP GRAND TOTAL / BUSINESS SNAPSHOT", back) {
        LocalizedText("Current month sale: ${Money.show(monthSales)}")
        LocalizedText("Stock value at purchase cost: ${Money.show(stockBuy)}")
        LocalizedText("Stock value at selling price: ${Money.show(stockSale)}")
        LocalizedText("Customer outstanding udhaar: ${Money.show(receivable)}")
        LocalizedText("Supplier outstanding: ${Money.show(supplierDue)}")
        LocalizedText("Active qist balance: ${Money.show(installmentDue)}")
        LocalizedText("Repair customer balance: ${Money.show(repairDue)}")
        LocalizedText("Used phones stock cost: ${Money.show(usedStock)}")
        LocalizedText("Estimated cash in drawer today: ${Money.show(cashEstimate)}")
        LocalizedText("Recorded bank / wallet receipts this month: ${Money.show(bankWalletReceived)}")
        LocalizedText("Recorded bank / wallet payments this month: ${Money.show(bankWalletPaid)}")
        LocalizedText("Open customer orders balance: ${Money.show(orderDue)}")
        LocalizedText("Products in catalogue: ${products.size}")
        LocalizedText("Sales records: ${sales.size}")
        LocalizedText("Snapshot local device data par based hai; ye audited balance sheet nahi. Bank/wallet, cash, liabilities aur assets reconcile karein.")
    }
}

@Composable
fun OfflineOrdersScreen(db: AppDatabase, back: () -> Unit) {
    val scope = rememberCoroutineScope()
    var rows by remember { mutableStateOf(emptyList<LocalOrder>()) }
    var customer by remember { mutableStateOf("") }; var phone by remember { mutableStateOf("") }; var items by remember { mutableStateOf("") }
    var total by remember { mutableStateOf("") }; var advance by remember { mutableStateOf("0") }; var advanceMethod by remember { mutableStateOf("Cash") }; var deliveryCollectionMethod by remember { mutableStateOf("Cash") }; var note by remember { mutableStateOf("") }; var message by remember { mutableStateOf("") }
    suspend fun refresh() { rows = db.localOrderDao().all() }
    LaunchedEffect(Unit) { refresh() }
    BusinessPage("OFFLINE CUSTOMER ORDERS / LOCAL CATALOGUE", back) {
        LocalizedText("Internet ke baghair customer order booking aur shop ke andar order tracking")
        OutlinedTextField(customer, { customer = it }, label = { LocalizedText("Customer name") }, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(phone, { phone = it.filter(Char::isDigit).take(15) }, label = { LocalizedText("Phone") }, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(items, { items = it }, label = { LocalizedText("Items / model / quantity detail") }, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(total, { total = it }, label = { LocalizedText("Order total Rs") }, keyboardOptions = businessNumeric, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(advance, { advance = it }, label = { LocalizedText("Advance received Rs") }, keyboardOptions = businessNumeric, modifier = Modifier.fillMaxWidth())
        Row { listOf("Cash", "Bank / Wallet").forEach { FilterChip(selected=advanceMethod==it,onClick={advanceMethod=it},label={LocalizedText(it)}) } }
        OutlinedTextField(note, { note = it }, label = { LocalizedText("Note / delivery promise") }, modifier = Modifier.fillMaxWidth())
        Button(onClick = {
            val t = Money.fromRupees(total); val a = Money.fromRupees(advance)
            if (customer.isBlank() || phone.isBlank() || items.isBlank() || t == null || a == null || t <= 0 || a > t) message = "Order details check karein" else ActionGuard.launch(scope, "BusinessModules.kt:9") {
                if(advanceMethod=="Cash" && a>0 && db.cashDao().closeFor(DateKeys.today())!=null) { message="Cash drawer close hai; owner se reopen karwa lein"; return@launch }
                db.withTransaction {
                    val orderId=db.localOrderDao().insert(LocalOrder(customerName = customer, phone = phone, items = items, total = t, advance = a, dayKey = DateKeys.today(), note = note, advanceMethod=advanceMethod))
                    if (advanceMethod == "Cash" && a > 0) db.cashDao().add(CashEntry(type="IN",amount=a,reason="Offline order advance received",dayKey=DateKeys.today()))
                    if (advanceMethod != "Cash" && a > 0) db.paymentDao().insert(PaymentEntry(channel="Bank / Wallet",bankName="Order advance",senderInfo="Order #$orderId",amount=a,tid="ORDER-ADV-$orderId",dayKey=DateKeys.today(),createdAt=System.currentTimeMillis()))
                }
                customer = ""; phone = ""; items = ""; total = ""; advance = "0"; note = ""; message = "Offline order save ho gaya"; refresh()
            }
        }) { LocalizedText("SAVE LOCAL ORDER") }
        Divider()
        rows.forEach { order ->
            LocalizedText("Order #${order.id} | ${order.customerName} | ${order.phone} | ${order.dayKey}")
            LocalizedText("${order.items} | Total ${Money.show(order.total)} | Advance ${Money.show(order.advance)} | Balance ${Money.show(order.total - order.advance)} | Advance: ${order.advanceMethod} | Delivery: ${order.deliveryMethod}")
            LocalizedText("Status: ${order.status} | ${order.note}")
            Row { listOf("Cash", "Bank / Wallet").forEach { FilterChip(selected=deliveryCollectionMethod==it,onClick={deliveryCollectionMethod=it},label={LocalizedText("Delivery payment: $it")}) } }
            Row {
                listOf("NEW", "CONFIRMED", "READY", "DELIVERED", "CANCELLED").forEach { status ->
                    TextButton(onClick = { ActionGuard.launch(scope, "BusinessModules.kt:10") {
                        if (status == "DELIVERED" && order.status != "DELIVERED") {
                            val balance = (order.total-order.advance).coerceAtLeast(0L)
                            if(deliveryCollectionMethod=="Cash" && balance>0 && db.cashDao().closeFor(DateKeys.today())!=null) { message="Cash drawer close hai; owner se reopen karwa lein"; return@launch }
                            db.withTransaction {
                                db.localOrderDao().update(order.copy(status=status,advance=order.total,deliveryMethod=deliveryCollectionMethod))
                                if (deliveryCollectionMethod=="Cash" && balance>0) db.cashDao().add(CashEntry(type="IN",amount=balance,reason="Offline order balance #${order.id}",dayKey=DateKeys.today()))
                                if (deliveryCollectionMethod!="Cash" && balance>0) db.paymentDao().insert(PaymentEntry(channel="Bank / Wallet",bankName="Order delivery balance",senderInfo="Order #${order.id}",amount=balance,tid="ORDER-BAL-${order.id}",dayKey=DateKeys.today(),createdAt=System.currentTimeMillis()))
                            }
                        } else db.localOrderDao().update(order.copy(status=status))
                        refresh()
                    } }) { LocalizedText(status) }
                }
            }
            Divider()
        }
        LocalizedText("Ye local order register hai; customer ko online order page ya delivery tracking nahi milti.")
        LocalizedText(message)
    }
}

@Composable
fun CustomRegistersScreen(db: AppDatabase, back: () -> Unit) {
    val scope = rememberCoroutineScope()
    var registers by remember { mutableStateOf(emptyList<CustomRegister>()) }
    var selected by remember { mutableStateOf<Long?>(null) }
    var entries by remember { mutableStateOf(emptyList<CustomRegisterEntry>()) }
    var title by remember { mutableStateOf("") }; var detail by remember { mutableStateOf("") }; var amount by remember { mutableStateOf("0") }; var note by remember { mutableStateOf("") }; var message by remember { mutableStateOf("") }
    suspend fun refresh() { registers = db.customRegisterDao().registers(); if (selected == null) selected = registers.firstOrNull()?.id; val activeId = selected; entries = if (activeId == null) emptyList() else db.customRegisterDao().entries(activeId) }
    LaunchedEffect(Unit) { refresh() }
    BusinessPage("CUSTOM BUSINESS REGISTERS", back) {
        LocalizedText("Apni dukan ke liye extra register banayein: e.g. courier, accessories, repair parts, daily tasks")
        OutlinedTextField(title, { title = it }, label = { LocalizedText("New register title") }, modifier = Modifier.fillMaxWidth())
        Button(onClick = {
            if (title.isBlank()) message = "Register ka naam likhein" else ActionGuard.launch(scope, "BusinessModules.kt:11") {
                try { val id = db.customRegisterDao().addRegister(CustomRegister(title = title.trim(), createdAt = System.currentTimeMillis())); selected = id; title = ""; message = "Register create ho gaya"; refresh() }
                catch (_: Exception) { message = "Is naam ka register pehle se hai" }
            }
        }) { LocalizedText("CREATE REGISTER") }
        registers.forEach { r -> FilterChip(selected = selected == r.id, onClick = { selected = r.id; scope.launch { entries = db.customRegisterDao().entries(r.id) } }, label = { LocalizedText(r.title) }) }
        Divider()
        if (selected != null) {
            OutlinedTextField(detail, { detail = it }, label = { LocalizedText("Entry detail") }, modifier = Modifier.fillMaxWidth())
            OutlinedTextField(amount, { amount = it }, label = { LocalizedText("Amount Rs (0 allowed)") }, keyboardOptions = businessNumeric, modifier = Modifier.fillMaxWidth())
            OutlinedTextField(note, { note = it }, label = { LocalizedText("Note") }, modifier = Modifier.fillMaxWidth())
            Button(onClick = {
                val value = Money.fromRupees(amount)
                if (detail.isBlank() || value == null) message = "Entry detail aur amount check karein" else ActionGuard.launch(scope, "BusinessModules.kt:13") {
                    db.customRegisterDao().addEntry(CustomRegisterEntry(registerId = selected!!, detail = detail, amount = value, note = note, createdAt = System.currentTimeMillis()))
                    detail = ""; amount = "0"; note = ""; message = "Entry save ho gayi"; refresh()
                }
            }) { LocalizedText("ADD REGISTER ENTRY") }
            LocalizedText("Entries: ${entries.size} | Total amount: ${Money.show(entries.sumOf { it.amount })}")
            entries.forEach { e -> LocalizedText("${e.detail} | ${Money.show(e.amount)} | ${e.note}") }
        }
        LocalizedText(message)
    }
}
