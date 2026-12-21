package com.aidigishop.app
import androidx.room.withTransaction

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import androidx.activity.compose.rememberLauncherForActivityResult

data class SaleCartLine(val product: Product, val quantity: Int)

@Composable
fun SaleScreen(db: AppDatabase, role: Role, pins: PinService, onBack: () -> Unit) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    var autoPrint by remember { mutableStateOf(false) }; var paperSize by remember { mutableStateOf("80mm") }
    val saleService = remember { SaleService(db) }
    val khataService = remember { KhataService(db) }
    val numbers = KeyboardOptions(keyboardType = KeyboardType.Number)
    var code by remember { mutableStateOf("") }
    var product by remember { mutableStateOf<Product?>(null) }
    var cartQuantity by remember { mutableIntStateOf(1) }
    var cartLines by remember { mutableStateOf(listOf<SaleCartLine>()) }
    var discount by remember { mutableStateOf("0") }
    var payment by remember { mutableStateOf("Cash") }
    var customerPhone by remember { mutableStateOf("") }
    var received by remember { mutableStateOf("") }
    var askOwner by remember { mutableStateOf(false) }
    var ownerEntry by remember { mutableStateOf("") }
    var msg by remember { mutableStateOf("") }
    var receipt by remember { mutableStateOf("") }
    var shopName by remember { mutableStateOf(ShopInfo.NAME) }
    var shopAddress by remember { mutableStateOf("") }
    var shopPhone by remember { mutableStateOf("") }
    var receiptFooter by remember { mutableStateOf("") }
    var promotionLine by remember { mutableStateOf("") }
    fun addProductToCart(found: Product) {
        val existing = cartLines.firstOrNull { it.product.id == found.id }
        val currentQty = existing?.quantity ?: 0
        if (currentQty >= found.stock) {
            msg = "Stock limit: ${found.stock}"
            product = found
            cartQuantity = currentQty
            return
        }
        cartLines = if (existing == null) cartLines + SaleCartLine(found, 1)
        else cartLines.map { if (it.product.id == found.id) it.copy(quantity=it.quantity+1) else it }
        product = found
        cartQuantity = currentQty + 1
        msg = "Cart mein ${found.name} add ho gaya. Quantity: ${currentQty+1}"
    }
    val scanLauncher = rememberLauncherForActivityResult(ScanContract()) { result ->
        val scanned = result.contents?.trim()?.removePrefix("PRODUCT:")
        if (!scanned.isNullOrBlank()) {
            code = scanned
            scope.launch {
                val found = db.productDao().byCode(scanned)
                if (found == null) msg = "Scanned code inventory mein nahi mila: $scanned"
                else addProductToCart(found)
                receipt = ""
            }
        }
    }
    LaunchedEffect(Unit) {
        shopName = db.settingsDao().get("shop_name") ?: ShopInfo.NAME
        shopAddress = db.settingsDao().get("shop_address") ?: ""
        shopPhone = db.settingsDao().get("shop_phone") ?: ""
        receiptFooter = db.settingsDao().get("receipt_footer") ?: ""
        promotionLine = db.settingsDao().get("promotion_line") ?: ""
        autoPrint = db.settingsDao().get("auto_print") == "true"
        paperSize = db.settingsDao().get("paper") ?: "80mm"
    }

    fun save(approved: Boolean) {
        val items = if (cartLines.isNotEmpty()) cartLines else product?.let { listOf(SaleCartLine(it, cartQuantity.coerceAtLeast(1))) } ?: emptyList()
        if (items.isEmpty()) { msg = "Pehle product scan karke cart mein add karein"; return }
        val d = Money.fromRupees(discount)
        if (d == null) { msg = "Discount galat hai"; return }
        if (items.any { it.quantity > it.product.stock }) { msg = "Kisi product ka stock kam hai. Cart update karein"; return }
        val totalDue = try { items.fold(0L) { sum, line -> Math.addExact(sum, Math.multiplyExact(line.product.salePrice - d, line.quantity.toLong())) } } catch (_: ArithmeticException) { msg = "Total amount bohat zyada hai"; return }
        if (payment == "Cash" && received.isNotBlank()) {
            val cashReceived = Money.fromRupees(received)
            if (cashReceived == null || cashReceived < totalDue) {
                msg = "Cash received total se kam hai ya amount ghalat hai"
                return
            }
        }
        val reason = items.firstNotNullOfOrNull { SaleRules.check(it.product, d, approved) }
        if (reason != null) {
            msg = reason
            ActionGuard.launch(scope, "Sale.kt:2") {
                db.alertDao().add(ShopAlert(kind="AI_GUARD",message="Sale blocked: $reason",dayKey=DateKeys.today()))
                db.activityDao().add(ActivityLog(role=role.name,action="SALE_BLOCKED",detail=reason,createdAt=System.currentTimeMillis()))
            }
            return
        }
        ActionGuard.launch(scope, "Sale.kt:3") {
            try {
                val customer = if (payment == "Udhaar") db.customerDao().byPhone(customerPhone)
                    ?: throw IllegalStateException("Ye phone khata mein nahi. Pehle Khata mein customer banao") else null
                val saved = mutableListOf<Sale>()
                db.withTransaction {
                    items.forEach { line ->
                        val sale = if (payment == "Udhaar") khataService.udhaarSale(line.product, d, customer!!, role, approved, line.quantity)
                        else saleService.save(line.product, d, payment, role, approved, line.quantity)
                        saved.add(sale)
                    }
                }
                val s = saved.last()
                val itemLines = items.joinToString("\n") { line -> "${line.product.name} x${line.quantity} = ${Money.show((line.product.salePrice-d)*line.quantity)}" }
                receipt = ReceiptTemplates.sale(
                    shopName = shopName,
                    address = shopAddress,
                    phone = shopPhone,
                    date = s.dayKey,
                    time = nowTime(),
                    receiptNo = s.id.toString(),
                    customer = if (payment == "Udhaar") customer?.name ?: "" else "Walk-in / عام گاہک",
                    itemLines = items.map { line -> "${line.product.name} x${line.quantity} = ${Money.show((line.product.salePrice-d)*line.quantity)}" },
                    subtotal = Money.show(totalDue),
                    payment = "${s.paymentType} / ${when (s.paymentType) { "Cash" -> "نقد"; "Udhaar" -> "ادھار"; "JazzCash" -> "جاز کیش"; "Easypaisa" -> "ایزی پیسہ"; else -> "بینک" }}",
                    paidLine = if (s.paymentType == "Cash" && received.isNotBlank()) "Cash Received / وصول شدہ: ${Money.show(Money.fromRupees(received) ?: 0L)}\nChange / بقایا واپس: ${Money.show((Money.fromRupees(received) ?: 0L)-totalDue)}" else "",
                    footer = listOf(promotionLine, receiptFooter).filter { it.isNotBlank() }.joinToString("\n")
                )
                if (autoPrint) ReceiptPrinter.print(context, receipt, paperSize)
                msg = "Sale save ho gayi. ${items.size} product lines, total quantity ${items.sumOf { it.quantity }}."
                product = null
                cartLines = emptyList()
                cartQuantity = 1
                code = ""
                discount = "0"
                customerPhone = ""
                received = ""
            } catch (e: Exception) {
                msg = e.message ?: "Sale save nahi hui"
            }
        }
    }

    Column(Modifier.fillMaxSize().padding(16.dp).verticalScroll(rememberScrollState())) {
        LocalizedText("SALE / CASHIER", fontSize = 22.sp)
        Row(verticalAlignment = Alignment.CenterVertically) {
            OutlinedTextField(
                value = code,
                onValueChange = { code = it.trim() },
                label = { LocalizedText("Barcode / product code") },
                singleLine = true,
                modifier = Modifier.weight(1f)
            )
            Spacer(Modifier.width(8.dp))
            Column {
                Button(onClick = {
                    scope.launch {
                        val found = db.productDao().byCode(code)
                        if (found == null) msg = "Ye code nahi mila" else addProductToCart(found)
                        receipt = ""
                    }
                }) { LocalizedText("DHOONDO") }
                OutlinedButton(onClick = {
                    val options = ScanOptions().apply {
                        setPrompt("Product ka barcode ya QR scan karein")
                        setBeepEnabled(true)
                        setOrientationLocked(false)
                        setDesiredBarcodeFormats(ScanOptions.ALL_CODE_TYPES)
                    }
                    scanLauncher.launch(options)
                }) { LocalizedText("SCAN") }
            }
        }

        product?.let { p ->
            Spacer(Modifier.height(8.dp))
            LocalizedText("${p.name} | Rack ${p.rack} | Stock ${p.stock}")
            LocalizedText("Price: ${Money.show(p.salePrice)}", fontSize = 18.sp)
            Row(verticalAlignment = Alignment.CenterVertically) {
                LocalizedText("Selected quantity: $cartQuantity", modifier=Modifier.weight(1f))
                OutlinedButton(onClick={
                    val line=cartLines.firstOrNull { it.product.id==p.id }
                    if (line != null && line.quantity>1) cartLines=cartLines.map { if(it.product.id==p.id) it.copy(quantity=it.quantity-1) else it }
                    cartQuantity=(cartLines.firstOrNull { it.product.id==p.id }?.quantity ?: cartQuantity).coerceAtLeast(1)
                }) { LocalizedText("−") }
                OutlinedButton(onClick={ addProductToCart(p) }) { LocalizedText("+") }
            }
            LocalizedText("Cart total: ${Money.show(cartLines.sumOf { (it.product.salePrice-(Money.fromRupees(discount)?:0L))*it.quantity })}")
            if (cartLines.isNotEmpty()) {
                LocalizedText("SALE CART", fontSize=18.sp)
                cartLines.forEach { line ->
                    Row(verticalAlignment=Alignment.CenterVertically) {
                        LocalizedText("${line.product.name} × ${line.quantity}", modifier=Modifier.weight(1f))
                        LocalizedText(Money.show((line.product.salePrice-(Money.fromRupees(discount)?:0L))*line.quantity))
                        TextButton(onClick={ cartLines=cartLines.filterNot { it.product.id==line.product.id }; if(product?.id==line.product.id){ product=cartLines.lastOrNull()?.product; cartQuantity=cartLines.lastOrNull()?.quantity ?: 1 } }){LocalizedText("Remove")}
                    }
                }
            }
            OutlinedTextField(
                value = discount,
                onValueChange = { discount = it },
                label = { LocalizedText("Discount (Rs)") },
                singleLine = true,
                keyboardOptions = numbers
            )
            Row {
                listOf("Cash", "JazzCash", "Easypaisa", "Bank", "Udhaar").forEach { m ->
                    TextButton(onClick = { payment = m }) {
                        LocalizedText(if (payment == m) "[$m]" else m)
                    }
                }
            }
            if (payment == "Udhaar") {
                OutlinedTextField(
                    value = customerPhone,
                    onValueChange = { customerPhone = it.filter { ch -> (ch in '0'..'9') }.take(11) },
                    label = { LocalizedText("Customer phone (03xxxxxxxxx)") },
                    singleLine = true,
                    keyboardOptions = numbers
                )
            }
            if (payment == "Cash") {
                OutlinedTextField(
                    value = received,
                    onValueChange = { received = it },
                    label = { LocalizedText("Customer ne kitne diye (Rs)") },
                    singleLine = true,
                    keyboardOptions = numbers
                )
                val got = Money.fromRupees(received)
                val total = if (cartLines.isNotEmpty()) cartLines.sumOf { (it.product.salePrice - (Money.fromRupees(discount) ?: 0L)) * it.quantity } else (p.salePrice - (Money.fromRupees(discount) ?: 0L)) * cartQuantity
                if (got != null && got >= total) {
                    LocalizedText("Wapas dene hain: ${Money.show(got - total)}", fontSize = 18.sp)
                }
            }
            Button(onClick = {
                if ((role == Role.EMPLOYEE || role == Role.CO_OWNER) && (Money.fromRupees(discount) ?: 0L) > SaleRules.MAX_DISCOUNT) {
                    askOwner = true
                } else {
                    save(role == Role.OWNER)
                }
            }, modifier = Modifier.fillMaxWidth()) { LocalizedText("OK - SALE SAVE KARO") }
        }

        if (askOwner) {
            Spacer(Modifier.height(8.dp))
            LocalizedText("Rs 500 se zyada discount: Owner PIN daalo")
            PinPad(ownerEntry, enabled = true, maxLength = 8, acceptedLengths = setOf(6,8), onChange = { ownerEntry = it }, onOk = {
                scope.launch {
                    if (pins.ownerApproves(ownerEntry)) {
                        askOwner = false
                        ownerEntry = ""
                        save(true)
                    } else {
                        ownerEntry = ""
                        msg = "Owner PIN galat hai"
                    }
                }
            })
            TextButton(onClick = { askOwner = false; ownerEntry = "" }) { LocalizedText("Cancel") }
        }

        Spacer(Modifier.height(8.dp))
        LocalizedText(msg)
        if (receipt.isNotEmpty()) {
            LocalizedText(receipt, fontSize = 16.sp)
            Button(onClick={ReceiptPrinter.print(context,receipt,paperSize)}) { LocalizedText("PRINT RECEIPT") }
        }
        TextButton(onClick = onBack) { LocalizedText("Wapas") }
    }
}
