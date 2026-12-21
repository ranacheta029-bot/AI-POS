package com.aidigishop.app

import androidx.compose.material3.Checkbox
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.room.withTransaction
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.time.LocalDate
import java.time.YearMonth

private fun moneyInput(s: String) = Money.fromRupees(s)
private val numeric = KeyboardOptions(keyboardType = KeyboardType.Number)

@Composable private fun FeaturePage(title: String, back: () -> Unit, body: @Composable ColumnScope.() -> Unit) {
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp)) {
        LocalizedText(title, fontSize=23.sp)
        Spacer(Modifier.height(12.dp))
        body()
        Spacer(Modifier.height(12.dp))
        TextButton(onClick=back) { LocalizedText("Wapas") }
    }
}

@Composable fun AttendanceSalaryScreen(db: AppDatabase, back: () -> Unit) {
    val scope= rememberCoroutineScope()
    var employees by remember { mutableStateOf(emptyList<Employee>()) }
    var name by remember { mutableStateOf("") }; var rate by remember { mutableStateOf("") }
    var msg by remember { mutableStateOf("") }; val month = DateKeys.thisMonth()
    var salaryMethod by remember { mutableStateOf("Cash") }; var advanceMethod by remember { mutableStateOf("Cash") }
    var advanceId by remember { mutableStateOf<Long?>(null) }; var advance by remember { mutableStateOf("") }
    var refresh by remember { mutableIntStateOf(0) }
    LaunchedEffect(refresh) { employees=db.employeeDao().all() }
    FeaturePage("ATTENDANCE + SALARY", back) {
        LocalizedText("Employee add")
        OutlinedTextField(name,{name=it},label={LocalizedText("Employee name")})
        OutlinedTextField(rate,{rate=it},label={LocalizedText("Per-day salary Rs")},keyboardOptions=numeric)
        Button(onClick={
            val r=moneyInput(rate)
            if(name.isBlank()||r==null||r<=0) msg="Naam aur salary sahi likhein" else ActionGuard.launch(scope, "Features.kt:1") {
                db.employeeDao().insert(Employee(name=name.trim(),perDaySalary=r))
                name="";rate="";msg="Employee save ho gaya";refresh++
            }
        }) { LocalizedText("Employee Save") }
        LocalizedText("Hazri - ${LocalDate.now()}")
        employees.forEach { e ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement=Arrangement.SpaceBetween) {
                LocalizedText(e.name)
                Row {
                    listOf("Aaya","Late","Half Day","Chutti").forEach { st ->
                        TextButton(onClick={ActionGuard.launch(scope, "Features.kt:2") { msg=AttendanceService(db).mark(e.id,st);refresh++ }}) { LocalizedText(st) }
                    }
                }
            }
        }
        Divider()
        LocalizedText("Salary period: current month only ($month)")
        LocalizedText("Salary payment method")
        Row { listOf("Cash","Bank / Wallet").forEach { FilterChip(selected=salaryMethod==it,onClick={salaryMethod=it},label={LocalizedText(it)}) } }
        LocalizedText("Employee advance method")
        Row { listOf("Cash","Bank / Wallet").forEach { FilterChip(selected=advanceMethod==it,onClick={advanceMethod=it},label={LocalizedText(it)}) } }
        employees.forEach { e ->
            var summary by remember(e.id,month,refresh) { mutableStateOf<Pair<Long,Long>?>(null) }
            var isSettled by remember(e.id,month,refresh) { mutableStateOf(false) }
            LaunchedEffect(e.id,month,refresh) {
                val stored=db.salaryDao().month(month).firstOrNull { it.employeeId==e.id }
                if (stored != null) { summary=stored.paid to stored.carry; isSettled=true }
                else {
                    val rows=db.attendanceDao().inMonth(e.id,month)
                    val gross=AttendanceRules.monthEarnings(e.perDaySalary,rows)
                    summary=AttendanceRules.settle(gross,e.advanceDue); isSettled=false
                }
            }
            LocalizedText("${e.name}: ${summary?.let { "Pay ${Money.show(it.first)} | Advance carry ${Money.show(it.second)}" } ?: "..." }")
            Button(enabled=!isSettled,onClick={ActionGuard.launch(scope, "Features.kt:3") {
                val fresh = db.employeeDao().all().firstOrNull { it.id == e.id } ?: e
                val rows=db.attendanceDao().inMonth(fresh.id,month)
                val gross=AttendanceRules.monthEarnings(fresh.perDaySalary,rows)
                val (pay,carry)=AttendanceRules.settle(gross,fresh.advanceDue)
                try {
                    if(pay>0 && salaryMethod=="Cash" && db.cashDao().closeFor(DateKeys.today())!=null) { msg="Cash drawer close hai; owner se reopen karwa lein"; return@launch }
                    db.withTransaction {
                        db.salaryDao().insert(SalaryEntry(employeeId=e.id,monthKey=month,gross=gross,paid=pay,carry=carry,createdAt=System.currentTimeMillis(),paymentMethod=salaryMethod))
                        db.employeeDao().update(fresh.copy(advanceDue=carry))
                        if (pay > 0 && salaryMethod=="Cash") db.cashDao().add(CashEntry(type="OUT",amount=pay,reason="Employee salary: ${e.name}",dayKey=DateKeys.today()))
                        if (pay > 0 && salaryMethod!="Cash") db.paymentDao().insert(PaymentEntry(channel="Bank / Wallet",bankName="Employee salary",senderInfo=e.name,amount=pay,tid="SALARY-${e.id}-$month",dayKey=DateKeys.today(),createdAt=System.currentTimeMillis(),direction="OUT"))
                    }
                    msg="Salary settle ho gayi"
                    refresh++
                } catch (_: Exception) { msg="Is month ki salary pehle settle ho chuki hai" }
            }}) { LocalizedText(if(isSettled) "SALARY SETTLED" else "Salary Settle") }
            Row {
                OutlinedTextField(advance,{advance=it},label={LocalizedText("Advance Rs")},modifier=Modifier.weight(1f),keyboardOptions=numeric)
                Button(onClick={val a=moneyInput(advance); if(a==null||a<=0) msg="Advance amount sahi likhein" else ActionGuard.launch(scope, "Features.kt:4") {
                    if(advanceMethod=="Cash" && db.cashDao().closeFor(DateKeys.today())!=null) { msg="Cash drawer close hai; owner se reopen karwa lein"; return@launch }
                    db.withTransaction {
                        val fresh = db.employeeDao().all().firstOrNull { it.id == e.id } ?: e
                        db.employeeDao().update(fresh.copy(advanceDue = fresh.advanceDue + a))
                        if(advanceMethod=="Cash") db.cashDao().add(CashEntry(type="OUT",amount=a,reason="Employee advance: ${e.name}",dayKey=DateKeys.today()))
                        else db.paymentDao().insert(PaymentEntry(channel="Bank / Wallet",bankName="Employee advance",senderInfo=e.name,amount=a,tid="EMP-ADV-${e.id}-${System.currentTimeMillis()}",dayKey=DateKeys.today(),createdAt=System.currentTimeMillis(),direction="OUT"))
                    }
                    advance="";msg="Advance add ho gaya";refresh++
                }}) { LocalizedText("Advance Do") }
            }
        }
        LocalizedText(msg)
    }
}

@Composable fun ExpenseProfitScreen(db: AppDatabase, back: () -> Unit) {
    val scope= rememberCoroutineScope()
    var type by remember { mutableStateOf(ExpenseTypes.ALL.firstOrNull() ?: "Shop Rent") }; var expensePayment by remember { mutableStateOf("Cash") }
    var amount by remember { mutableStateOf("") }; var note by remember { mutableStateOf("") }
    var msg by remember { mutableStateOf("") }; var total by remember { mutableLongStateOf(0L) }
    var revenue by remember { mutableLongStateOf(0L) }; var cost by remember { mutableLongStateOf(0L) }
    var budget by remember { mutableStateOf("") }
    var salaryCost by remember { mutableLongStateOf(0L) }; var budgetLimit by remember { mutableLongStateOf(0L) }; var serviceCommission by remember { mutableLongStateOf(0L) }
    val month=DateKeys.thisMonth()
    suspend fun load() {
        total=db.expenseDao().totalFor(month); revenue=db.saleDao().revenueFor(month); cost=db.saleDao().costFor(month)
        salaryCost=0L
        for (employee in db.employeeDao().all()) {
            salaryCost += AttendanceRules.monthEarnings(employee.perDaySalary, db.attendanceDao().inMonth(employee.id,month))
        }
        serviceCommission=db.loadDao().commissionFor(month)+db.paymentDao().commissionFor(month)
        budgetLimit=db.budgetDao().month(month).firstOrNull { it.type=="ALL" }?.limitAmount ?: 0L
    }
    LaunchedEffect(Unit) { load() }
    FeaturePage("EXPENSE + ASLI MUNAFa",back) {
        LocalizedText("Expense type")
        ExpenseTypes.ALL.forEach { t -> FilterChip(selected=type==t,onClick={type=t},label={LocalizedText(t)}) }
        OutlinedTextField(amount,{amount=it},label={LocalizedText("Amount Rs")},keyboardOptions=numeric)
        OutlinedTextField(note,{note=it},label={LocalizedText("Note")})
        Row { listOf("Cash", "Bank / Wallet").forEach { FilterChip(selected=expensePayment==it,onClick={expensePayment=it},label={LocalizedText(it)}) } }
        Button(onClick={val a=moneyInput(amount);if(a==null||a<=0)msg="Amount sahi likhein" else ActionGuard.launch(scope, "Features.kt:5") {
            if(expensePayment=="Cash" && db.cashDao().closeFor(DateKeys.today())!=null) { msg="Aaj ka cash drawer close hai. Owner se reopen karwa lein"; return@launch }
            val expenseId=db.expenseDao().insert(Expense(type=type,amount=a,dayKey=DateKeys.today(),note=note,paymentType=expensePayment))
            if(expensePayment!="Cash") db.paymentDao().insert(PaymentEntry(channel="Bank / Wallet",bankName="Shop expense: $type",senderInfo=note,amount=a,tid="EXPENSE-$expenseId",dayKey=DateKeys.today(),createdAt=System.currentTimeMillis(),direction="OUT"))
            amount="";note="";msg="Expense save";load()
        }}) { LocalizedText("Expense Save") }
        Divider()
        LocalizedText("Monthly budget ($month)")
        OutlinedTextField(budget,{budget=it},label={LocalizedText("Budget Rs")},keyboardOptions=numeric)
        Button(onClick={val b=moneyInput(budget);if(b==null||b<=0)msg="Budget sahi likhein" else ActionGuard.launch(scope, "Features.kt:6") { db.budgetDao().save(Budget(monthKey=month,type="ALL",limitAmount=b));msg="Budget save";load() }}) { LocalizedText("Budget Save") }
        LocalizedText("Total expenses: ${Money.show(total)}")
        if(budgetLimit>0) {
            LocalizedText("Budget used: ${Money.show(total)} / ${Money.show(budgetLimit)}")
            if(java.math.BigInteger.valueOf(total).multiply(java.math.BigInteger.valueOf(100)) >= java.math.BigInteger.valueOf(budgetLimit).multiply(java.math.BigInteger.valueOf(80))) LocalizedText("WARNING: Monthly budget 80% ya us se zyada use ho gaya.")
        }
        LocalizedText("Sales: ${Money.show(revenue)}")
        LocalizedText("Load / wallet commission: ${Money.show(serviceCommission)}")
        LocalizedText("Cost of sold items: ${Money.show(cost)}")
        LocalizedText("Earned salaries (current month): ${Money.show(salaryCost)}")
        LocalizedText("Asli munafa: ${Money.show(ProfitRules.net(revenue+serviceCommission,cost,total,salaryCost))}")
        LocalizedText(msg)
    }
}

@Composable fun StockListScreen(db: AppDatabase, back: () -> Unit) {
    var products by remember { mutableStateOf(emptyList<Product>()) }
    var threshold by remember { mutableIntStateOf(2) }
    var editing by remember { mutableStateOf<Product?>(null) }
    var editName by remember { mutableStateOf("") }; var editCategory by remember { mutableStateOf("") }
    var editRack by remember { mutableStateOf("") }; var editBuy by remember { mutableStateOf("") }
    var editSale by remember { mutableStateOf("") }; var editQty by remember { mutableStateOf("") }
    var message by remember { mutableStateOf("") }
    val scope= rememberCoroutineScope()
    suspend fun refresh() {
        threshold = (db.settingsDao().get("low_stock_threshold")?.toIntOrNull() ?: 2).coerceIn(0, 999)
        products=db.productDao().allProducts()
        val openAlerts=db.alertDao().open()
        for (product in products) {
            val marker="LOW_STOCK:${product.code}"
            if (product.stock<=threshold) {
                if(openAlerts.none { it.message.contains(marker) }) {
                    db.alertDao().add(ShopAlert(kind="LOW_STOCK",message="$marker ${product.name} has only ${product.stock} left",dayKey=DateKeys.today()))
                }
            } else db.alertDao().resolveLowStock(marker)
        }
    }
    LaunchedEffect(Unit) { refresh() }
    FeaturePage("STOCK LIST + LOW STOCK",back) {
        LocalizedText("Low stock threshold: $threshold units. Low stock pehle dikhaya gaya hai")
        LocalizedText("Stock purchase value: ${Money.show(products.sumOf { it.buyPrice * it.stock.toLong() })}")
        LocalizedText("Stock sale value: ${Money.show(products.sumOf { it.salePrice * it.stock.toLong() })}")
        products.sortedBy { it.stock }.forEach { p ->
            Card(Modifier.fillMaxWidth().padding(vertical=4.dp)) {
                Column(Modifier.padding(10.dp)) {
                    LocalizedText("${if(p.stock<=threshold) "⚠ LOW STOCK  " else ""}${p.name} (${p.code})", style=MaterialTheme.typography.titleMedium)
                    LocalizedText("${p.category} | Rack ${p.rack} | Qty ${p.stock} | Buy ${Money.show(p.buyPrice)} | Sale ${Money.show(p.salePrice)}")
                    TextButton(onClick={
                        editing=p; editName=p.name; editCategory=p.category; editRack=p.rack
                        editBuy=(p.buyPrice/100.0).toString(); editSale=(p.salePrice/100.0).toString(); editQty=p.stock.toString()
                    }) { LocalizedText("EDIT / ADJUST STOCK") }
                }
            }
        }
        Button(onClick={scope.launch { refresh() }}) { LocalizedText("REFRESH STOCK") }
        LocalizedText(message)
    }
    val current=editing
    if(current!=null) AlertDialog(
        onDismissRequest={editing=null},
        title={LocalizedText("Edit ${current.code}")},
        text={Column(Modifier.verticalScroll(rememberScrollState())) {
            OutlinedTextField(editName,{editName=it},label={LocalizedText("Product name")})
            OutlinedTextField(editCategory,{editCategory=it},label={LocalizedText("Category")})
            OutlinedTextField(editRack,{editRack=it},label={LocalizedText("Rack A1 / B2 / C3")})
            OutlinedTextField(editBuy,{editBuy=it},label={LocalizedText("Purchase cost Rs")},keyboardOptions=numeric)
            OutlinedTextField(editSale,{editSale=it},label={LocalizedText("Sale price Rs")},keyboardOptions=numeric)
            OutlinedTextField(editQty,{editQty=it.filter { it in '0'..'9' }.take(9)},label={LocalizedText("Current stock quantity")},keyboardOptions=numeric)
        }},
        confirmButton={TextButton(onClick={
            val b=moneyInput(editBuy); val s=moneyInput(editSale); val q=editQty.toIntOrNull()
            if(editName.isBlank()||b==null||s==null||q==null||q<0||s<b) message="Product details check karein"
            else ActionGuard.launch(scope, "Features.kt:8") {
                db.productDao().update(current.copy(name=editName.trim(),category=editCategory.trim(),rack=editRack.trim(),buyPrice=b,salePrice=s,stock=q))
                db.activityDao().add(ActivityLog(role="OWNER",action="STOCK_EDIT",detail="${current.code}: stock $q",createdAt=System.currentTimeMillis()))
                editing=null; refresh(); message="Product aur stock update ho gaya"
            }
        }) { LocalizedText("SAVE") }},
        dismissButton={TextButton(onClick={editing=null}) { LocalizedText("CANCEL") }}
    )
}

@Composable fun LoadWalletBankScreen(db: AppDatabase, back: () -> Unit) {
    val scope= rememberCoroutineScope()
    var mode by remember { mutableStateOf("Load") }; var network by remember { mutableStateOf("Jazz") }
    var phone by remember { mutableStateOf("") }; var bank by remember { mutableStateOf("HBL") }
    var channel by remember { mutableStateOf("JazzCash") }; var sender by remember { mutableStateOf("") }
    var iban by remember { mutableStateOf("") }; var tid by remember { mutableStateOf("") }
    var amount by remember { mutableStateOf("") }; var commission by remember { mutableStateOf("") }; var msg by remember { mutableStateOf("") }
    var paymentRows by remember { mutableStateOf(emptyList<PaymentEntry>()) }; var loadRows by remember { mutableStateOf(emptyList<LoadEntry>()) }
    suspend fun refreshLedger() { paymentRows=db.paymentDao().all().take(30); loadRows=db.loadDao().all().take(30) }
    LaunchedEffect(Unit) { refreshLedger() }
    FeaturePage("LOAD / WALLET / BANK",back) {
        Row { listOf("Load","Wallet","Bank").forEach { FilterChip(selected=mode==it,onClick={mode=it},label={LocalizedText(it)}) } }
        if(mode=="Load") {
            Row { listOf("Jazz","Zong","Telenor","Ufone","SCO").forEach { FilterChip(selected=network==it,onClick={network=it},label={LocalizedText(it)}) } }
            OutlinedTextField(phone,{phone=it.filter { it in '0'..'9' }.take(11)},label={LocalizedText("03xxxxxxxxx")},keyboardOptions=numeric)
        } else {
            if(mode=="Wallet") Row { listOf("JazzCash","Easypaisa","Easypaisa Merchant").forEach { FilterChip(selected=channel==it,onClick={channel=it},label={LocalizedText(it)}) } }
            else {
                val banks=listOf("HBL","UBL","MCB","Meezan","Bank Alfalah","Allied","Bank of Punjab","National Bank","Faysal","Standard Chartered","Bank Al Habib","Askari","Soneri","JS Bank","Habib Metropolitan","Other")
                banks.chunked(3).forEach { group -> Row { group.forEach { b -> FilterChip(selected=bank==b,onClick={bank=b},label={LocalizedText(b)}) } } }
                OutlinedTextField(iban,{iban=it.uppercase()},label={LocalizedText("IBAN - PK + 22 characters")})
            }
            OutlinedTextField(sender,{sender=it},label={LocalizedText("Sender name / number")})
            OutlinedTextField(tid,{tid=it},label={LocalizedText("Unique TID / Reference")})
        }
        OutlinedTextField(amount,{amount=it},label={LocalizedText("Amount Rs")},keyboardOptions=numeric)
        OutlinedTextField(commission,{commission=it},label={LocalizedText("Commission Rs (optional)")},keyboardOptions=numeric)
        Button(onClick={
            val a=moneyInput(amount); val c=if(commission.isBlank()) 0L else moneyInput(commission)
            if(a==null||a<=0 || c==null) msg="Amount ya commission ghalat hai"
            else if(mode=="Load" && !(phone.length==11&&phone.startsWith("03"))) msg="Phone number 03 se 11 digit hona chahiye"
            else if(mode!="Load" && tid.isBlank()) msg="TID zaroori hai"
            else if(mode=="Bank" && !Regex("^PK[0-9A-Z]{22}$").matches(iban)) msg="IBAN format PK + 22 characters hona chahiye"
            else ActionGuard.launch(scope, "Features.kt:9") {
                try {
                    if(mode=="Load" && db.cashDao().closeFor(DateKeys.today())!=null) { msg="Cash drawer close hai; owner se reopen karwa lein"; return@launch }
                    if(mode=="Load") {
                        db.withTransaction {
                            db.loadDao().insert(LoadEntry(customerPhone=phone,network=network,amount=a,dayKey=DateKeys.today(),createdAt=System.currentTimeMillis(),commission=c))
                            db.cashDao().add(CashEntry(type="IN",amount=a,reason="Mobile load cash received",dayKey=DateKeys.today()))
                        }
                    } else db.paymentDao().insert(PaymentEntry(channel=if(mode=="Bank")"Bank" else channel,bankName=if(mode=="Bank")bank else "",senderInfo=sender,amount=a,iban=if(mode=="Bank")iban else "",senderName=sender,tid=tid,dayKey=DateKeys.today(),createdAt=System.currentTimeMillis(),commission=c))
                    msg="Entry save ho gayi";amount="";commission="";tid="";refreshLedger()
                } catch(_:Exception) { msg="Duplicate TID ya database error" }
            }
        }) { LocalizedText("SAVE ENTRY") }
        LocalizedText(msg)
        Divider()
        LocalizedText("Bank / wallet transaction ledger")
        paymentRows.forEach { p -> LocalizedText("${p.dayKey} | ${p.direction} | ${p.channel} ${p.bankName} | ${Money.show(p.amount)} | Fee ${Money.show(p.commission)} | ${p.senderInfo} | TID ${p.tid}") }
        LocalizedText("Mobile load register")
        loadRows.forEach { l -> LocalizedText("${l.dayKey} | ${l.network} | ${l.customerPhone} | ${Money.show(l.amount)} | Commission ${Money.show(l.commission)}") }
    }
}

@Composable fun RepairUsedScreen(db: AppDatabase, back: () -> Unit) {
    val scope= rememberCoroutineScope()
    var mode by remember { mutableStateOf("Repair") }; var name by remember { mutableStateOf("") }
    var phone by remember { mutableStateOf("") }; var model by remember { mutableStateOf("") }
    var problem by remember { mutableStateOf("") }; var advance by remember { mutableStateOf("") }; var total by remember { mutableStateOf("") }; var repairAdvanceMethod by remember { mutableStateOf("Cash") }; var repairBalanceMethod by remember { mutableStateOf("Cash") }
    var imei by remember { mutableStateOf("") }; var cnic by remember { mutableStateOf("") }; var brand by remember { mutableStateOf("") }
    var buy by remember { mutableStateOf("") }; var sell by remember { mutableStateOf("") }; var usedRepairCost by remember { mutableStateOf("") }; var usedBuyMethod by remember { mutableStateOf("Cash") }; var usedSellMethod by remember { mutableStateOf("Cash") }; var msg by remember { mutableStateOf("") }
    var usedRows by remember { mutableStateOf(emptyList<UsedPhone>()) }
    var repairRows by remember { mutableStateOf(emptyList<Repair>()) }
    LaunchedEffect(mode) {
        usedRows=db.usedPhoneDao().all()
        repairRows=db.repairDao().all()
    }
    FeaturePage("REPAIR + USED PHONE",back) {
        Row { listOf("Repair","Used Phone").forEach { FilterChip(selected=mode==it,onClick={mode=it},label={LocalizedText(it)}) } }
        if(mode=="Repair") {
            OutlinedTextField(name,{name=it},label={LocalizedText("Customer name")})
            OutlinedTextField(phone,{phone=it},label={LocalizedText("Phone 03...")})
            OutlinedTextField(model,{model=it},label={LocalizedText("Mobile model")})
            OutlinedTextField(problem,{problem=it},label={LocalizedText("Problem / Fault")})
            OutlinedTextField(advance,{advance=it},label={LocalizedText("Advance Rs")},keyboardOptions=numeric)
            OutlinedTextField(total,{total=it},label={LocalizedText("Total cost Rs")},keyboardOptions=numeric)
            Row { listOf("Cash", "Bank / Wallet").forEach { FilterChip(selected=repairAdvanceMethod==it,onClick={repairAdvanceMethod=it},label={LocalizedText("Advance: $it")}) } }
            Button(onClick={val a=moneyInput(advance);val t=moneyInput(total);if(name.isBlank()||model.isBlank()||a==null||t==null||a>t)msg="Repair details sahi karein" else ActionGuard.launch(scope, "Features.kt:10") {
                if(repairAdvanceMethod=="Cash" && a>0 && db.cashDao().closeFor(DateKeys.today())!=null) { msg="Cash drawer close hai; owner se reopen karwa lein"; return@launch }
                val id = db.withTransaction {
                    val newId=db.repairDao().insert(Repair(customerName=name,customerPhone=phone,mobileModel=model,problem=problem,advance=a,totalCost=t,status="Jama hua",dayKey=DateKeys.today(),advanceMethod=repairAdvanceMethod))
                    db.repairDao().update(Repair(id=newId,customerName=name,customerPhone=phone,mobileModel=model,problem=problem,advance=a,totalCost=t,status="Jama hua",qrCode="REPAIR-$newId",dayKey=DateKeys.today(),advanceMethod=repairAdvanceMethod))
                    if (repairAdvanceMethod=="Cash" && a>0) db.cashDao().add(CashEntry(type="IN",amount=a,reason="Repair advance #$newId",dayKey=DateKeys.today()))
                    if (repairAdvanceMethod!="Cash" && a>0) db.paymentDao().insert(PaymentEntry(channel="Bank / Wallet",bankName="Repair advance",senderInfo=name,amount=a,tid="REPAIR-ADV-$newId",dayKey=DateKeys.today(),createdAt=System.currentTimeMillis()))
                    newId
                }
                msg="Repair save: REPAIR-$id"
                repairRows=db.repairDao().all()
            }}) { LocalizedText("Repair Save + QR ID") }
            Divider()
            LocalizedText("Repair register")
            repairRows.forEach { r ->
                LocalizedText("REPAIR-${r.id} | ${r.customerName} | ${r.mobileModel} | ${r.status} | Advance ${Money.show(r.advance)} (${r.advanceMethod}) | Balance ${Money.show(r.totalCost-r.advance)} (${r.balanceMethod})")
                LocalizedText("Repair QR code: ${r.qrCode}")
                RepairQrImage(r.qrCode)
                Row { listOf("Cash", "Bank / Wallet").forEach { FilterChip(selected=repairBalanceMethod==it,onClick={repairBalanceMethod=it},label={LocalizedText("Balance: $it")}) } }
                Row {
                    listOf("Kaam chal raha hai","Tayyar hai","De diya").forEach { status ->
                        TextButton(enabled=r.status!=status,onClick={ActionGuard.launch(scope, "Features.kt:11") {
                            val dueBalance=(r.totalCost-r.advance).coerceAtLeast(0L)
                            if(status=="De diya" && r.status!="De diya" && repairBalanceMethod=="Cash" && dueBalance>0 && db.cashDao().closeFor(DateKeys.today())!=null) { msg="Cash drawer close hai; owner se reopen karwa lein"; return@launch }
                            db.withTransaction {
                                db.repairDao().update(r.copy(status=status, balanceMethod=if(status=="De diya") repairBalanceMethod else r.balanceMethod))
                                val balance=(r.totalCost-r.advance).coerceAtLeast(0L)
                                if(status=="De diya" && r.status!="De diya" && repairBalanceMethod=="Cash" && balance>0) db.cashDao().add(CashEntry(type="IN",amount=balance,reason="Repair final payment #${r.id}",dayKey=DateKeys.today()))
                                if(status=="De diya" && r.status!="De diya" && repairBalanceMethod!="Cash" && balance>0) db.paymentDao().insert(PaymentEntry(channel="Bank / Wallet",bankName="Repair balance",senderInfo=r.customerName,amount=balance,tid="REPAIR-BAL-${r.id}",dayKey=DateKeys.today(),createdAt=System.currentTimeMillis()))
                            }
                            repairRows=db.repairDao().all()
                        }}) { LocalizedText(status) }
                    }
                }
            }
        } else {
            OutlinedTextField(imei,{imei=it.filter { it in '0'..'9' }.take(15)},label={LocalizedText("IMEI 15 digits")},keyboardOptions=numeric)
            OutlinedTextField(cnic,{cnic=it.filter { it in '0'..'9' }.take(13)},label={LocalizedText("Seller CNIC 13 digits")},keyboardOptions=numeric)
            OutlinedTextField(brand,{brand=it},label={LocalizedText("Brand")})
            OutlinedTextField(model,{model=it},label={LocalizedText("Model")})
            OutlinedTextField(name,{name=it},label={LocalizedText("Seller name")})
            OutlinedTextField(phone,{phone=it},label={LocalizedText("Seller phone")})
            OutlinedTextField(buy,{buy=it},label={LocalizedText("Buy price Rs")},keyboardOptions=numeric)
            Row { listOf("Cash", "Bank / Wallet").forEach { FilterChip(selected=usedBuyMethod==it,onClick={usedBuyMethod=it},label={LocalizedText(it)}) } }
            Button(onClick={val b=moneyInput(buy);if(imei.length!=15||cnic.length!=13||brand.isBlank()||model.isBlank()||name.isBlank()||b==null)msg="IMEI, CNIC aur tamam details lazmi" else ActionGuard.launch(scope, "Features.kt:12") {
                if(usedBuyMethod=="Cash" && db.cashDao().closeFor(DateKeys.today())!=null) { msg="Cash drawer close hai; owner se reopen karwa lein"; return@launch }
                try {
                    db.withTransaction {
                        db.usedPhoneDao().insert(UsedPhone(imei=imei,cnic=cnic,brand=brand,model=model,buyPrice=b,sellPrice=0,status="IN_STOCK",sellerName=name,sellerPhone=phone,buyDay=DateKeys.today(),buyMethod=usedBuyMethod))
                        if (usedBuyMethod=="Cash") db.cashDao().add(CashEntry(type="OUT",amount=b,reason="Used phone purchase $brand $model",dayKey=DateKeys.today()))
                        else db.paymentDao().insert(PaymentEntry(channel="Bank / Wallet",bankName="Used phone purchase",senderInfo="$brand $model",amount=b,tid="USED-BUY-$imei",dayKey=DateKeys.today(),createdAt=System.currentTimeMillis(),direction="OUT"))
                    }
                    msg="Used phone purchase save";usedRows=db.usedPhoneDao().all();imei="";cnic="";brand="";model="";name="";phone="";buy=""
                } catch(_:Exception){msg="Duplicate IMEI"}
            }}) { LocalizedText("USED PHONE PURCHASE SAVE") }
            Divider()
            LocalizedText("Purchase / Sale records")
            usedRows.forEach { u ->
                LocalizedText("${u.brand} ${u.model} | IMEI ${u.imei} | CNIC ${u.cnic} | ${u.status}")
                LocalizedText("Buy ${Money.show(u.buyPrice)} (${u.buyMethod}) | Repair ${Money.show(u.repairCost)} | Sell ${Money.show(u.sellPrice)} (${u.sellMethod}) | Profit ${Money.show(u.sellPrice-u.buyPrice-u.repairCost)}")
                if(u.status=="IN_STOCK") {
                    OutlinedTextField(usedRepairCost,{usedRepairCost=it},label={LocalizedText("Additional repair cost Rs (optional)")},keyboardOptions=numeric)
                    Button(onClick={val rc=if(usedRepairCost.isBlank()) 0L else moneyInput(usedRepairCost);if(rc==null)msg="Repair cost sahi likhein" else ActionGuard.launch(scope, "Features.kt:13") { if(rc>0 && db.cashDao().closeFor(DateKeys.today())!=null) { msg="Cash drawer close hai; owner se reopen karwa lein"; return@launch }; db.withTransaction { db.usedPhoneDao().update(u.copy(repairCost=u.repairCost+rc)); if(rc>0) db.cashDao().add(CashEntry(type="OUT",amount=rc,reason="Used phone repair ${u.imei}",dayKey=DateKeys.today())) };usedRepairCost="";usedRows=db.usedPhoneDao().all();msg="Repair cost update ho gaya" }}) { LocalizedText("SAVE REPAIR COST") }
                    OutlinedTextField(sell,{sell=it},label={LocalizedText("Sale price Rs")},keyboardOptions=numeric)
                    Row { listOf("Cash", "Bank / Wallet").forEach { FilterChip(selected=usedSellMethod==it,onClick={usedSellMethod=it},label={LocalizedText(it)}) } }
                    Button(onClick={val sp=moneyInput(sell);if(sp==null||sp<=0)msg="Sale price sahi likhein" else ActionGuard.launch(scope, "Features.kt:14") {
                        if(usedSellMethod=="Cash" && db.cashDao().closeFor(DateKeys.today())!=null) { msg="Cash drawer close hai; owner se reopen karwa lein"; return@launch }
                        db.withTransaction {
                            db.usedPhoneDao().update(u.copy(sellPrice=sp,status="SOLD",sellDay=DateKeys.today(),sellMethod=usedSellMethod))
                            if (usedSellMethod=="Cash") db.cashDao().add(CashEntry(type="IN",amount=sp,reason="Used phone sale ${u.brand} ${u.model}",dayKey=DateKeys.today()))
                            else db.paymentDao().insert(PaymentEntry(channel="Bank / Wallet",bankName="Used phone sale",senderInfo="${u.brand} ${u.model}",amount=sp,tid="USED-SELL-${u.imei}",dayKey=DateKeys.today(),createdAt=System.currentTimeMillis()))
                        }
                        sell="";usedRows=db.usedPhoneDao().all();msg="Used phone sold"
                    }}) { LocalizedText("SELL THIS PHONE") }
                }
            }
        }
        LocalizedText(msg)
    }
}

@Composable
fun VoiceSearchScreen(db: AppDatabase, onOpenCustomer: (Long) -> Unit, back: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val speechLanguage = if (LocalAppLanguage.current == "Urdu") "ur-PK" else "en-PK"
    var spoken by remember { mutableStateOf("") }
    var customers by remember { mutableStateOf(emptyList<CustomerBalanceRow>()) }
    var products by remember { mutableStateOf(emptyList<Product>()) }
    var message by remember { mutableStateOf("Mic dabayein aur customer, product ya Khata ka naam bolein.") }
    val speechLauncher = androidx.activity.compose.rememberLauncherForActivityResult(androidx.activity.result.contract.ActivityResultContracts.StartActivityForResult()) { result ->
        val phrase = result.data?.getStringArrayListExtra(android.speech.RecognizerIntent.EXTRA_RESULTS)?.firstOrNull().orEmpty()
        if (phrase.isNotBlank()) {
            spoken = phrase
            scope.launch {
                val terms = phrase.lowercase().replace(Regex("[^\\p{L}\\p{N} ]"), " ").split(Regex("\\s+")).filter { it.length > 1 && it !in setOf("ka","ki","ke","khata","dikhao","show","find","search","کا","کی","کے","کھاتہ","کھاتا","دکھاؤ","دکھا","بتاؤ","تلاش","کرو") }
                val allCustomers = db.customerDao().allWithBalances()
                val allProducts = db.productDao().allProducts()
                customers = allCustomers.filter { c -> terms.any { t -> c.customer.name.lowercase().contains(t) || c.customer.phone.contains(t) } }
                products = allProducts.filter { p -> terms.any { t -> p.name.lowercase().contains(t) || p.code.lowercase().contains(t) } }
                message = if (customers.isEmpty() && products.isEmpty()) "Koi matching customer ya product nahi mila." else "Search results: customer/Khata aur products."
            }
        } else message = "Voice input receive nahi hua. Dobara try karein."
    }
    FeaturePage("VOICE SEARCH", back) {
        LocalizedText("Customer, product ya Khata ka naam bol kar dhoondein.")
        Button(onClick={
            val intent = Intent(android.speech.RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                putExtra(android.speech.RecognizerIntent.EXTRA_LANGUAGE_MODEL, android.speech.RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                putExtra(android.speech.RecognizerIntent.EXTRA_LANGUAGE, speechLanguage)
                putExtra(android.speech.RecognizerIntent.EXTRA_PROMPT, "Customer ya product ka naam bolein")
                putExtra(android.speech.RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
            }
            runCatching { speechLauncher.launch(intent) }.onFailure { message = "Is device par speech recognition available nahi." }
        }) { LocalizedText("🎙 BOL KAR SEARCH KAREIN") }
        LocalizedText("Aap ne kaha: $spoken")
        LocalizedText(message)
        if (customers.isNotEmpty()) {
            LocalizedText("CUSTOMER / KHATA", fontSize=18.sp)
            customers.forEach { c ->
                Card(Modifier.fillMaxWidth().padding(vertical=4.dp)) {
                    Column(Modifier.padding(12.dp)) {
                        LocalizedText(c.customer.name, fontSize=17.sp)
                        LocalizedText("Phone: ${c.customer.phone}")
                        LocalizedText("Khata balance: ${Money.show(c.balance)}")
                        Button(onClick={onOpenCustomer(c.customer.id)}) { LocalizedText("Open full Khata") }
                    }
                }
            }
        }
        if (products.isNotEmpty()) {
            LocalizedText("PRODUCTS", fontSize=18.sp)
            products.forEach { p ->
                Card(Modifier.fillMaxWidth().padding(vertical=4.dp)) {
                    Column(Modifier.padding(12.dp)) {
                        LocalizedText(p.name, fontSize=17.sp)
                        LocalizedText("Code: ${p.code} | Stock: ${p.stock}")
                    }
                }
            }
        }
        LocalizedText("Offline recognition device ke installed speech engine par depend karti hai; kuch phones internet ya language pack maang sakte hain.")
    }
}

@Composable fun CalculatorDialog(onDismiss: () -> Unit) {
    var expr by remember { mutableStateOf("") }
    AlertDialog(onDismissRequest=onDismiss,title={LocalizedText("Calculator")},text={
        Column {
            LocalizedText(expr.ifBlank{"0"},fontSize=24.sp)
            val keys=listOf("7","8","9","/","4","5","6","*","1","2","3","-","0",".","%","+","C","⌫","=")
            keys.chunked(4).forEach { row -> Row { row.forEach { k -> TextButton(onClick={
                expr=when(k) { "C"->""; "⌫"->expr.dropLast(1); "="->safeCalc(expr); else->expr+k }
            }) { LocalizedText(k) } } } }
        }
    },confirmButton={TextButton(onClick={onDismiss()}){LocalizedText("Close")}})
}
private fun safeCalc(x:String):String {
    return try {
        val clean=x.replace(" ","")
        if(!clean.matches(Regex("[0-9.+*/%()-]+"))) "Invalid"
        else {
            val m=Regex("^(-?[0-9.]+)([+*/%-])(-?[0-9.]+)$").matchEntire(clean)
            if(m==null) "Use A op B" else {
                val a=m.groupValues[1].toDouble(); val b=m.groupValues[3].toDouble()
                val v=when(m.groupValues[2]) {
                    "+"->a+b; "-"->a-b; "*"->a*b; "/"->if(b==0.0) Double.NaN else a/b
                    "%"->if(b==0.0) Double.NaN else a%b; else->Double.NaN
                }
                if(v.isFinite()) v.toString() else "Invalid"
            }
        }
    } catch(_:Exception) { "Invalid" }
}


@Composable fun SettingsScreen(db: AppDatabase, role: Role, onDarkModeChanged: (Boolean) -> Unit, onLanguageChanged: (String) -> Unit, onWallpaperChanged: (String?) -> Unit, back: () -> Unit) {
    val scope= rememberCoroutineScope()
    var shop by remember { mutableStateOf("") }; var address by remember { mutableStateOf("") }
    var phone by remember { mutableStateOf("") }; var footer by remember { mutableStateOf("") }
    var promotion by remember { mutableStateOf("") }; var language by remember { mutableStateOf("English") }
    var paper by remember { mutableStateOf("80mm") }; var autoPrint by remember { mutableStateOf(false) }; var darkMode by remember { mutableStateOf(false) }; var lowStock by remember { mutableStateOf("2") }; var currency by remember { mutableStateOf("PKR") }; var usdRate by remember { mutableStateOf("280") }
    var msg by remember { mutableStateOf("") }
    var backupPassword by remember { mutableStateOf("") }
    var jazzCash by remember { mutableStateOf("") }; var easypaisa by remember { mutableStateOf("") }; var bankIban by remember { mutableStateOf("") }
    var wallpaperUri by remember { mutableStateOf<String?>(null) }
    var ownerNewPin by remember { mutableStateOf("") }; var employeeNewPin by remember { mutableStateOf("") }
    var ownerPinLength by remember { mutableIntStateOf(6) }; var employeePinLength by remember { mutableIntStateOf(4) }
    val pinService = remember { PinService(db.securityDao()) }
    val employeeAccess = remember { mutableStateMapOf<String, Boolean>() }
    val employeeAccessKeys = listOf("sale","khata","stock","attendance","expense","load","repair","reports","installments","purchases","returns","orders","rack","grand","custom","activity","analytics","alerts","ai","fault","voice")
    var showErase by remember { mutableStateOf(false) }; var eraseText by remember { mutableStateOf("") }
    val context = LocalContext.current
    val wallpaperPicker = androidx.activity.compose.rememberLauncherForActivityResult(androidx.activity.result.contract.ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) {
            runCatching { context.contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION) }
            wallpaperUri = uri.toString()
            onWallpaperChanged(uri.toString())
            ActionGuard.launch(scope, "Features.kt:16") { db.settingsDao().put(AppSetting(key="wallpaper_uri", value=uri.toString())) }
        }
    }
    val backupExporter = androidx.activity.compose.rememberLauncherForActivityResult(
        androidx.activity.result.contract.ActivityResultContracts.CreateDocument("application/octet-stream")
    ) { uri ->
        if (uri != null) ActionGuard.launch(scope, "Features.kt:17") {
            try { withContext(Dispatchers.IO) { EncryptedBackup.export(context, db, uri, backupPassword.toCharArray()) }; msg = "Password-encrypted backup export ho gaya" }
            catch (e: Exception) { msg = "Backup failed: ${e.message}" }
        }
    }
    val backupImporter = androidx.activity.compose.rememberLauncherForActivityResult(
        androidx.activity.result.contract.ActivityResultContracts.OpenDocument()
    ) { uri ->
        if (uri != null) ActionGuard.launch(scope, "Features.kt:18") {
            try {
                withContext(Dispatchers.IO) { EncryptedBackup.restore(context, uri, backupPassword.toCharArray()) }
                msg = "Restore complete. App restart ho rahi hai."
                context.startActivity(Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK))
            } catch (e: Exception) { msg = "Restore failed: ${e.message}" }
        }
    }
    fun shareDriveBackup() {
        if (backupPassword.length < 10) { msg = "Backup password kam az kam 10 characters ka ho"; return }
        ActionGuard.launch(scope, "Features.kt:19") {
            try {
                val backupDir = java.io.File(context.cacheDir, "encrypted_backups").apply { mkdirs() }
                val file = java.io.File(backupDir, "aidigishop-encrypted-backup.aibak")
                withContext(Dispatchers.IO) { EncryptedBackup.exportToFile(context, db, file, backupPassword.toCharArray()) }
                val uri = androidx.core.content.FileProvider.getUriForFile(context, "${context.packageName}.files", file)
                val intent = Intent(Intent.ACTION_SEND).apply {
                    type = "application/octet-stream"
                    putExtra(Intent.EXTRA_STREAM, uri)
                    putExtra(Intent.EXTRA_TITLE, "AiDigiShop Encrypted Backup")
                    clipData = android.content.ClipData.newRawUri("AiDigiShop Encrypted Backup", uri)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                context.startActivity(Intent.createChooser(intent, "Encrypted backup Google Drive ya kisi safe location par bhejein"))
                msg = "Encrypted backup share sheet mein ready hai. Google Drive select karke upload confirm karein."
            } catch (e: Exception) { msg = "Drive backup failed: ${e.message}" }
        }
    }
    LaunchedEffect(Unit) {
        shop=db.settingsDao().get("shop_name") ?: ShopInfo.NAME
        address=db.settingsDao().get("shop_address") ?: ""
        phone=db.settingsDao().get("shop_phone") ?: ""
        footer=db.settingsDao().get("receipt_footer") ?: ""
        promotion=db.settingsDao().get("promotion_line") ?: ""
        language=db.settingsDao().get("language") ?: "English"
        paper=db.settingsDao().get("paper") ?: "80mm"
        autoPrint=(db.settingsDao().get("auto_print")=="true")
        darkMode=(db.settingsDao().get("dark_mode")=="true")
        lowStock=db.settingsDao().get("low_stock_threshold") ?: "2"
        currency=db.settingsDao().get("currency") ?: "PKR"
        usdRate=db.settingsDao().get("usd_rate") ?: "280"
        jazzCash=db.settingsDao().get("payment_jazzcash") ?: ""
        easypaisa=db.settingsDao().get("payment_easypaisa") ?: ""
        bankIban=db.settingsDao().get("payment_iban") ?: ""
        wallpaperUri=db.settingsDao().get("wallpaper_uri")
        val security = db.securityDao().get()
        ownerPinLength = security?.ownerPinLength ?: 6
        employeePinLength = security?.employeePinLength ?: 4
        val prefs = context.getSharedPreferences("aidigishop_employee_access", android.content.Context.MODE_PRIVATE)
        employeeAccessKeys.forEach { key -> employeeAccess[key] = prefs.getBoolean("allow_$key", key in setOf("sale","khata")) }
    }
    FeaturePage("SETTINGS",back) {
        OutlinedTextField(shop,{shop=it},label={LocalizedText("Shop Name")})
        OutlinedTextField(address,{address=it},label={LocalizedText("Address")})
        OutlinedTextField(phone,{phone=it},label={LocalizedText("Phone")})
        OutlinedTextField(footer,{footer=it},label={LocalizedText("Receipt Footer")})
        OutlinedTextField(promotion,{promotion=it},label={LocalizedText("Promotion Line")})
        Row { listOf("80mm","58mm").forEach { FilterChip(selected=paper==it,onClick={paper=it},label={LocalizedText(it)}) } }
        Row { listOf("English","Urdu").forEach { FilterChip(selected=language==it,onClick={language=it;onLanguageChanged(it)},label={LocalizedText(it)}) } }
        Row(verticalAlignment=androidx.compose.ui.Alignment.CenterVertically) {
            LocalizedText("Auto-open print dialog after sale"); Switch(checked=autoPrint,onCheckedChange={autoPrint=it})
        }
        Row(verticalAlignment=androidx.compose.ui.Alignment.CenterVertically) {
            LocalizedText("Dark mode"); Switch(checked=darkMode,onCheckedChange={darkMode=it;onDarkModeChanged(it)})
        }
        OutlinedTextField(lowStock,{lowStock=it.filter { it in '0'..'9' }.take(3)},label={LocalizedText("Low stock alert threshold (qty)")},keyboardOptions=numeric)
        LocalizedText("Display currency (all data remains stored in PKR)")
        Row { listOf("PKR", "USD").forEach { FilterChip(selected=currency==it,onClick={currency=it},label={LocalizedText(it)}) } }
        OutlinedTextField(usdRate,{usdRate=it},label={LocalizedText("Manual exchange rate: PKR per 1 USD")},keyboardOptions=numeric)
        Divider()
        LocalizedText("Payment QR details")
        OutlinedTextField(jazzCash,{jazzCash=it.filter { c -> (c in '0'..'9') || c=='+' }.take(20)},label={LocalizedText("JazzCash mobile number")})
        OutlinedTextField(easypaisa,{easypaisa=it.filter { c -> (c in '0'..'9') || c=='+' }.take(20)},label={LocalizedText("Easypaisa mobile number")})
        OutlinedTextField(bankIban,{bankIban=it.uppercase().filter { c -> c.isLetterOrDigit() }.take(34)},label={LocalizedText("Bank IBAN")})
        val paymentPayload = listOf("AIDIGISHOP-PAYMENT", "JAZZCASH=$jazzCash", "EASYPAISA=$easypaisa", "IBAN=$bankIban").joinToString("|")
        if (jazzCash.isNotBlank() || easypaisa.isNotBlank() || bankIban.isNotBlank()) {
            LocalizedText("Payment information QR (manual transfer; provider verification nahi)")
            PaymentQrImage(paymentPayload)
        }
        Divider()
        LocalizedText("App wallpaper")
        Button(onClick={wallpaperPicker.launch(arrayOf("image/*"))}) { LocalizedText("Gallery se wallpaper select karein") }
        if (wallpaperUri != null) {
            LocalizedText("Wallpaper selected")
            TextButton(onClick={ wallpaperUri=null; onWallpaperChanged(null); ActionGuard.launch(scope, "Features.kt:20") { db.settingsDao().put(AppSetting(key="wallpaper_uri",value="")) } }) { LocalizedText("Wallpaper remove") }
        }
        Button(onClick={
            val rate=usdRate.toDoubleOrNull()
            val validWalletNumber: (String) -> Boolean = { value -> value.isBlank() || value.count { it in '0'..'9' } in 10..13 }
            val validIban = bankIban.isBlank() || (bankIban.startsWith("PK") && bankIban.length == 24)
            if(rate==null || !rate.isFinite() || rate<=0.0) msg="USD exchange rate positive number honi chahiye"
            else if (!validWalletNumber(jazzCash) || !validWalletNumber(easypaisa)) msg="JazzCash / Easypaisa number 10 se 13 digits ka hona chahiye"
            else if (!validIban) msg="Pakistan IBAN PK se shuru aur 24 characters ka hona chahiye"
            else ActionGuard.launch(scope, "Features.kt:21") {
                listOf("shop_name" to shop,"shop_address" to address,"shop_phone" to phone,"receipt_footer" to footer,
                    "promotion_line" to promotion,"language" to language,"paper" to paper,"auto_print" to autoPrint.toString(),"dark_mode" to darkMode.toString(),"low_stock_threshold" to lowStock,"currency" to currency,"usd_rate" to usdRate,
                    "payment_jazzcash" to jazzCash,"payment_easypaisa" to easypaisa,"payment_iban" to bankIban)
                    .forEach { (k,v)->db.settingsDao().put(AppSetting(key=k,value=v)) }
                Money.configureCurrency(currency, rate)
                msg="Settings save ho gayi"
            }
        }) { LocalizedText("SAVE SETTINGS") }
        Divider()
        Divider()
        LocalizedText("Owner / Employee PIN settings")
        LocalizedText("Owner PIN length")
        Row { listOf(6,8).forEach { n -> FilterChip(selected=ownerPinLength==n,onClick={ownerPinLength=n;ownerNewPin=""},label={LocalizedText("$n digit")}) } }
        OutlinedTextField(ownerNewPin,{ownerNewPin=it.filter { it in '0'..'9' }.take(ownerPinLength)},label={LocalizedText("New Owner PIN")},visualTransformation=PasswordVisualTransformation(),keyboardOptions=numeric)
        Button(onClick={ActionGuard.launch(scope, "Features.kt:22") { msg = pinService.changeOwnerPin(ownerNewPin) ?: "Owner PIN update ho gaya"; ownerNewPin="" }}, enabled=ownerNewPin.length==ownerPinLength) { LocalizedText("UPDATE OWNER PIN") }
        LocalizedText("Employee PIN length")
        Row { listOf(4,6).forEach { n -> FilterChip(selected=employeePinLength==n,onClick={employeePinLength=n;employeeNewPin=""},label={LocalizedText("$n digit")}) } }
        OutlinedTextField(employeeNewPin,{employeeNewPin=it.filter { it in '0'..'9' }.take(employeePinLength)},label={LocalizedText("New Employee PIN")},visualTransformation=PasswordVisualTransformation(),keyboardOptions=numeric)
        Button(onClick={ActionGuard.launch(scope, "Features.kt:23") { msg = pinService.changeEmployeePin(employeeNewPin) ?: "Employee PIN update ho gaya"; employeeNewPin="" }}, enabled=employeeNewPin.length==employeePinLength) { LocalizedText("UPDATE EMPLOYEE PIN") }
        Divider()
        LocalizedText("Employee permissions")
        LocalizedText("Sirf selected modules Employee ko nazar aayenge aur open honge.")
        employeeAccessKeys.forEach { key ->
            Row(verticalAlignment=androidx.compose.ui.Alignment.CenterVertically) {
                LocalizedText(key.replaceFirstChar { it.uppercase() }, modifier=Modifier.weight(1f))
                Switch(checked=employeeAccess[key] ?: (key in setOf("sale","khata")), onCheckedChange={ enabled ->
                    employeeAccess[key]=enabled
                    context.getSharedPreferences("aidigishop_employee_access", android.content.Context.MODE_PRIVATE).edit().putBoolean("allow_$key",enabled).apply()
                })
            }
        }
        LocalizedText("Settings, Backup aur Cash Close Employee ke liye hamesha band rahenge.")
        Divider()
        LocalizedText("Owner biometric login")
        val biometricManager = androidx.biometric.BiometricManager.from(context)
        val biometricAvailable = biometricManager.canAuthenticate(androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_STRONG) == androidx.biometric.BiometricManager.BIOMETRIC_SUCCESS
        var biometricEnabled by remember { mutableStateOf(BiometricVault.isEnabled(context)) }
        var biometricConfirmed by remember { mutableStateOf(false) }
        Row(verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
            Checkbox(checked = biometricConfirmed, onCheckedChange = { biometricConfirmed = it }, enabled = !biometricEnabled)
            LocalizedText("Confirm: is phone par sirf Owner ka fingerprint/face enrolled hai, employee ki finger hata di gayi hai", modifier = Modifier.weight(1f))
        }
        Row(verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
            LocalizedText(if (biometricEnabled) "Owner biometric enabled" else "Owner biometric disabled", modifier = Modifier.weight(1f))
            Switch(checked = biometricEnabled, enabled = biometricAvailable && (biometricEnabled || biometricConfirmed), onCheckedChange = { enabled ->
                if (!enabled) {
                    BiometricVault.disable(context)
                    biometricEnabled = false
                } else {
                    val activity = context as? androidx.fragment.app.FragmentActivity
                    val cipher = try { BiometricVault.newEnrollCipher() } catch (e: Exception) { null }
                    if (activity == null) {
                        msg = "Biometric confirmation unavailable on this screen"
                    } else if (cipher == null) {
                        msg = "Biometric key nahi ban saki. Phone par screen lock aur fingerprint/face enrolled honi chahiye."
                    } else {
                        val prompt = androidx.biometric.BiometricPrompt(activity, androidx.core.content.ContextCompat.getMainExecutor(context), object : androidx.biometric.BiometricPrompt.AuthenticationCallback() {
                            override fun onAuthenticationSucceeded(result: androidx.biometric.BiometricPrompt.AuthenticationResult) {
                                super.onAuthenticationSucceeded(result)
                                val enrolled = result.cryptoObject?.cipher
                                if (enrolled != null && BiometricVault.saveEnrollment(enrolled, context)) {
                                    biometricEnabled = true
                                    msg = "Owner biometric enable ho gaya"
                                } else {
                                    msg = "Owner biometric enable nahi ho saka"
                                }
                            }
                        })
                        val info = androidx.biometric.BiometricPrompt.PromptInfo.Builder().setTitle("Confirm Owner identity").setSubtitle("Biometric login sirf Owner ke liye enable hoga").setNegativeButtonText("Cancel").setAllowedAuthenticators(androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_STRONG).build()
                        prompt.authenticate(info, androidx.biometric.BiometricPrompt.CryptoObject(cipher))
                    }
                }
            })
        }
        if (!biometricAvailable) LocalizedText("Is device par enrolled fingerprint/face biometric available nahi.")
        LocalizedText("Employee login hamesha PIN se hoga. Android enrolled biometrics mein owner/employee ki pehchan alag nahi karta; is phone par sirf Owner ka fingerprint/strong face enrolled rakhein. Agar employee ka biometric enrolled hai to biometric login disable rakhein.")
        Divider()
        LocalizedText("Encrypted Backup / Restore (offline)")
        OutlinedTextField(backupPassword, { backupPassword = it }, label = { LocalizedText("Backup password (minimum 10 characters)") }, visualTransformation = PasswordVisualTransformation(), modifier = Modifier.fillMaxWidth())
        Button(onClick = { backupExporter.launch("aidigishop-encrypted-backup.aibak") }, enabled = backupPassword.length >= 10) { LocalizedText("EXPORT ENCRYPTED BACKUP") }
        Button(onClick = { shareDriveBackup() }, enabled = backupPassword.length >= 10) { LocalizedText("DRIVE PAR ENCRYPTED BACKUP BHEJEIN") }
        Button(onClick = { backupImporter.launch(arrayOf("application/octet-stream", "application/*")) }, enabled = backupPassword.length >= 10) { LocalizedText("RESTORE ENCRYPTED BACKUP") }
        LocalizedText("Daily automatic local backup on-device SQLCipher-encrypted database ki copy banata hai. Portable export AES-GCM password encryption use karta hai. Restore/export ke liye password yaad rakhein; app password store nahi karti.")
        LocalizedText(msg)
        LocalizedText("Security: SQLCipher AES-256 database + Android Keystore wrapped local key + PBKDF2 PIN. Owner biometric login is available when enabled; employee access uses PIN and owner-configured permissions. Manual encrypted backup can be shared to Google Drive; normal app use remains offline.")
        LocalizedText("USD sirf display conversion hai; entries PKR mein enter hoti hain aur manual rate use hota hai. Urdu interface mein RTL aur translated UI labels shamil hain; kuch dynamic ya user-entered text asal zaban mein reh sakta hai. Receipt print Android system print dialog se hoti hai; 58mm/80mm layout supported hai, silent printer control driver par depend karta hai. Auto-lock 10 minutes par fixed hai.")
        Divider()
        Button(onClick={showErase=true}, colors=ButtonDefaults.buttonColors(containerColor=MaterialTheme.colorScheme.error)) { LocalizedText("FACTORY RESET / ERASE ALL DATA") }
        LocalizedText("Is se sales, products, khata, employees, PIN, settings aur local backups sab delete honge. Pehle encrypted backup export karein.")
        if (showErase) AlertDialog(
            onDismissRequest={showErase=false;eraseText=""},
            title={LocalizedText("Permanent factory reset")},
            text={Column { LocalizedText("Ye action undo nahi hoga. Exported backup alag file mein ho to woh is action se delete nahi hogi. Confirm karne ke liye ERASE likhein."); OutlinedTextField(eraseText,{eraseText=it},label={LocalizedText("Type ERASE")}) }},
            confirmButton={TextButton(enabled=eraseText=="ERASE",onClick={ActionGuard.launch(scope, "Features.kt:24") {
                try {
                    withContext(Dispatchers.IO) {
                        androidx.work.WorkManager.getInstance(context).cancelUniqueWork("aidigishop-local-encrypted-backup").result.get()
                        androidx.work.WorkManager.getInstance(context).cancelUniqueWork("aidigishop-local-backup-first").result.get()
                        androidx.work.WorkManager.getInstance(context).cancelUniqueWork("aidigishop-local-reminders").result.get()
                        androidx.work.WorkManager.getInstance(context).cancelUniqueWork("aidigishop-local-reminders-first").result.get()
                        AppDatabase.closeInstanceForRestore()
                        BiometricVault.disable(context)
                        context.deleteDatabase("aidigishop.db")
                        listOf("aidigishop-restore-stage.db", "aidigishop-restore-rollback.db", "aidigishop-restore.marker").forEach { java.io.File(context.getDatabasePath("aidigishop.db").parentFile, it).delete() }
                        java.io.File(context.filesDir,"encrypted-local-backups").deleteRecursively()
                        java.io.File(context.cacheDir,"encrypted_backups").deleteRecursively()
                        context.getSharedPreferences("aidigishop_security", android.content.Context.MODE_PRIVATE).edit().clear().commit()
                        context.getSharedPreferences("aidigishop_employee_access", android.content.Context.MODE_PRIVATE).edit().clear().commit()
                        KeyVault.destroy(context)
                    }
                    context.startActivity(Intent(context,MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK))
                } catch (e:Exception) { msg="Reset failed: ${e.message}" }
                showErase=false;eraseText=""
            }}) { LocalizedText("ERASE EVERYTHING") }},
            dismissButton={TextButton(onClick={showErase=false;eraseText=""}) { LocalizedText("Cancel") }}
        )
    }
}

@Composable fun CoOwnerScreen(pins: PinService, back: () -> Unit) {
    val scope = rememberCoroutineScope()
    var pin by remember { mutableStateOf("") }; var confirm by remember { mutableStateOf("") }
    var hasPin by remember { mutableStateOf(false) }; var message by remember { mutableStateOf("") }
    LaunchedEffect(Unit) { hasPin = pins.hasCoOwnerPin() }
    FeaturePage("CO-OWNER ACCESS", back) {
        LocalizedText("Co-owner ko business modules, stock, reports aur staff screens ka access milega. Security settings, factory reset aur high-discount owner approval sirf Owner ke paas rahenge.")
        LocalizedText(if (hasPin) "Co-owner PIN already configured" else "No co-owner PIN configured")
        OutlinedTextField(pin,{pin=it.filter { it in '0'..'9' }.take(4)},label={LocalizedText("New co-owner PIN (4 digits)")},keyboardOptions=numeric)
        OutlinedTextField(confirm,{confirm=it.filter { it in '0'..'9' }.take(4)},label={LocalizedText("Confirm co-owner PIN")},keyboardOptions=numeric)
        Button(onClick={
            if(pin.length!=4 || pin!=confirm) message="Dono 4-digit PIN same hone chahiye" else ActionGuard.launch(scope, "Features.kt:25") {
                message = pins.setCoOwnerPin(pin) ?: "Co-owner PIN save ho gaya"
                hasPin = pins.hasCoOwnerPin(); pin="";confirm=""
            }
        }) { LocalizedText("SAVE / UPDATE CO-OWNER PIN") }
        Button(onClick={ActionGuard.launch(scope, "Features.kt:26") { pins.removeCoOwnerPin(); hasPin=false; pin="";confirm="";message="Co-owner access remove ho gaya" }},enabled=hasPin) { LocalizedText("REMOVE CO-OWNER ACCESS") }
        LocalizedText(message)
    }
}

@Composable fun MoreMenuScreen(role: Role, back: () -> Unit, open: (String) -> Unit) {
    data class MoreItem(val title: String, val subtitle: String, val icon: String, val route: String, val permission: String = "")
    data class MoreGroup(val title: String, val items: List<MoreItem>)
    val groups = listOf(
        MoreGroup("Business & Reports", listOf(
            MoreItem("Sales & Staff Reports", "Sales trends and employee performance", "📊", "reports", "reports"),
            MoreItem("Stock Reports", "Stock value, low stock and movement", "📦", "reports", "reports"),
            MoreItem("Analytics Charts", "Business analytics and summaries", "📈", "analytics", "analytics"),
            MoreItem("Grand Total", "Overall business totals", "🧮", "grand", "grand")
        )),
        MoreGroup("Inventory & Purchasing", listOf(
            MoreItem("Purchases & Suppliers", "Supplier accounts and purchase records", "🏭", "purchases", "purchases"),
            MoreItem("Purchase Orders", "Track ordered and received stock", "📝", "purchases", "orders"),
            MoreItem("Installments / Qist", "Customer installment plans and due dates", "📅", "installments", "installments"),
            MoreItem("Returns & Warranty", "Returns, claims and warranty records", "↩️", "returns", "returns"),
            MoreItem("Shelf / Rack Map", "Product locations in your shop", "🗂️", "rack", "rack"),
            MoreItem("Used Phone Purchase Records", "Seller details and IMEI history", "📱", "repair", "repair")
        )),
        MoreGroup("Shop Operations", listOf(
            MoreItem("Accounts & Cash Close", "Cash drawer and daily closing", "💵", "cash", "cash"),
            MoreItem("Shop Alerts", "Low stock, dues and pending tasks", "🔔", "alerts", "alerts"),
            MoreItem("Payment Records", "Wallet and bank transaction records", "💳", "load", "load"),
            MoreItem("Offline Catalogue & Orders", "Local product catalogue and order records", "🛍️", "orders", "orders"),
            MoreItem("Employee Activity", "Attendance and activity audit trail", "🧾", "activity", "activity"),
            MoreItem("Extra Windows / Custom Register", "Create your own shop registers", "📋", "custom", "custom")
        )),
        MoreGroup("Smart Tools", listOf(
            MoreItem("Voice Search", "Find a customer or record by voice", "🎙️", "voice", "voice"),
            MoreItem("AI Shop Assistant", "Ask questions about your shop data", "🤖", "ai", "ai"),
            MoreItem("Phone Fault Checklist", "Guided mobile fault checklist", "🛠️", "fault", "fault"),
            MoreItem("Co-Owner Access", "Manage secondary owner access", "👤", "coowner")
        ))
    )
    val context = LocalContext.current
    val prefs = context.getSharedPreferences("aidigishop_employee_access", android.content.Context.MODE_PRIVATE)
    FeaturePage("MORE • ALL MODULES", back) {
        Text("All additional shop windows are organized here. Main counter actions stay on Home.", color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 12.sp)
        groups.forEach { group ->
            Spacer(Modifier.height(12.dp))
            Text(group.title, fontSize = 16.sp, fontWeight = androidx.compose.ui.text.font.FontWeight.Bold, color = MaterialTheme.colorScheme.primary)
            group.items.forEach { item ->
                val visible = role != Role.EMPLOYEE || (item.permission.isNotBlank() && prefs.getBoolean("allow_${item.permission}", false))
                if (visible) {
                    Card(onClick = { open(item.route) }, modifier = Modifier.fillMaxWidth().padding(vertical = 3.dp), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface), elevation = CardDefaults.cardElevation(defaultElevation = 1.dp)) {
                        Row(Modifier.fillMaxWidth().padding(12.dp), verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
                            Text(item.icon, fontSize = 23.sp)
                            Spacer(Modifier.width(12.dp))
                            Column(Modifier.weight(1f)) {
                                Text(item.title, fontWeight = androidx.compose.ui.text.font.FontWeight.SemiBold, fontSize = 13.sp)
                                Text(item.subtitle, color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 10.sp)
                            }
                            Text("›", fontSize = 22.sp, color = MaterialTheme.colorScheme.primary)
                        }
                    }
                }
            }
        }
    }
}

@Composable fun OfflineAssistantScreen(db: AppDatabase, back: () -> Unit) {
    val scope= rememberCoroutineScope()
    var query by remember { mutableStateOf("") }; var answer by remember { mutableStateOf("Offline AI: sawal likhein.") }
    FeaturePage("OFFLINE AI ASSISTANT",back) {
        OutlinedTextField(query,{query=it},label={LocalizedText("Roman Urdu / English mein sawal")},modifier=Modifier.fillMaxWidth())
        Button(onClick={ActionGuard.launch(scope, "Features.kt:27") {
            val q=query.lowercase()
            answer=when {
                q.contains("kya bikega") || q.contains("zyada bikega") || q.contains("forecast") || q.contains("demand") -> {
                    val since=java.time.LocalDate.now().minusDays(30).toString()
                    val best=db.saleDao().allSales().filter { it.dayKey>=since }.groupingBy { it.productName }.eachCount().entries.sortedByDescending { it.value }.take(5)
                    if(best.isEmpty()) "Abhi forecast ke liye pichhle 30 din ki sale history nahi." else "Pichhle 30 din ke top sellers (demand estimate): "+best.joinToString { "${it.key} (${it.value} sales)" }
                }
                q.contains("sale") || q.contains("bika") -> "Is mahine ki total sale: ${Money.show(db.saleDao().revenueFor(DateKeys.thisMonth()))}"
                q.contains("stock") || q.contains("khatam") -> {
                    val threshold=(db.settingsDao().get("low_stock_threshold")?.toIntOrNull() ?: 2).coerceIn(0,999)
                    val low=db.productDao().allProducts().filter { it.stock<=threshold }
                    if(low.isEmpty()) "Low stock item nahi." else "Low stock: "+low.joinToString { "${it.name} (${it.stock})" }
                }
                q.contains("munafa") || q.contains("profit") -> {
                    val currentMonth=DateKeys.thisMonth()
                    val previousMonth=java.time.YearMonth.now().minusMonths(1).toString()
                    val r=db.saleDao().revenueFor(currentMonth); val c=db.saleDao().costFor(currentMonth); val e=db.expenseDao().totalFor(currentMonth)
                    val commission=db.loadDao().commissionFor(currentMonth)+db.paymentDao().commissionFor(currentMonth)
                    val previousNet=ProfitRules.net(db.saleDao().revenueFor(previousMonth)+db.loadDao().commissionFor(previousMonth)+db.paymentDao().commissionFor(previousMonth),db.saleDao().costFor(previousMonth),db.expenseDao().totalFor(previousMonth),0L)
                    val currentNet=ProfitRules.net(r+commission,c,e,0L)
                    "Is mahine estimated net (salary se pehle): ${Money.show(currentNet)}. Pichhla month: ${Money.show(previousNet)}. Difference: ${Money.show(currentNet-previousNet)}. Sale, sold-item cost aur expenses compare karein."
                }
                q.contains("khata") || q.contains("paise") || q.contains("udhaar") -> {
                    val list=mutableListOf<Pair<String,Long>>()
                    for (customer in db.customerDao().all()) {
                        val balance=db.khataDao().balance(customer.id)
                        if(balance>0) list.add(customer.name to balance)
                    }
                    if(list.isEmpty()) "Kisi customer ka outstanding udhaar nahi." else "Outstanding: "+list.joinToString { "${it.first}: ${Money.show(it.second)}" }
                }
                q.contains("qist") || q.contains("installment") || q.contains("late payment") -> {
                    val late=db.installmentDao().all().filter { it.status=="ACTIVE" && it.dueDay<DateKeys.today() }
                    if(late.isEmpty()) "Koi overdue qist record nahi." else late.joinToString(prefix="Overdue qist: ") { "#${it.id} ${it.itemDescription}, balance ${Money.show(it.total-it.paidAmount)}, due ${it.dueDay}" }
                }
                q.contains("supplier") || q.contains("purchase due") -> {
                    val allPurchases=db.purchaseDao().all(); val allSuppliers=db.supplierDao().all()
                    val allSupplierPayments=db.supplierPaymentDao().all()
                    val dues=allSuppliers.map { supplier -> supplier.name to (supplier.openingBalance + allPurchases.filter { it.supplierId==supplier.id }.sumOf { it.total-it.paid } - allSupplierPayments.filter { it.supplierId==supplier.id }.sumOf { it.amount }) }.filter { it.second>0 }
                    if(dues.isEmpty()) "Supplier outstanding record nahi." else dues.joinToString(prefix="Supplier dues: ") { "${it.first}: ${Money.show(it.second)}" }
                }
                q.contains("margin") || q.contains("kis item") || q.contains("best profit") -> {
                    val all=db.productDao().allProducts().sortedByDescending { it.salePrice-it.buyPrice }.take(5)
                    if(all.isEmpty()) "Product data nahi." else all.joinToString(prefix="Highest per-unit margin: ") { "${it.name}: ${Money.show(it.salePrice-it.buyPrice)}" }
                }
                q.contains("cash") || q.contains("drawer") -> {
                    val day=DateKeys.today(); val opening=db.cashDao().previousClose(day)?.counted ?: 0L
                    val estimate=opening+db.saleDao().cashRevenueForDay(day)+db.cashDao().netFor(day)-db.expenseDao().cashTotalForDay(day)
                    "Aaj ka estimated cash drawer: ${Money.show(estimate)}. Physical notes count karke verify karein."
                }
                else -> "Main offline rule-based assistant hoon. Sale, stock, munafa, khata, qist, supplier dues ya cash drawer ke bare mein poochhein."
            }
        }}) { LocalizedText("ASK AI") }
        LocalizedText(answer)
        LocalizedText("Ye on-device rule-based assistant hai; trained generative AI model nahi. Internet ya cloud API use nahi hoti.")
    }
}


@Composable fun ReportsScreen(db: AppDatabase, back: () -> Unit) {
    val context= LocalContext.current
    val scope= rememberCoroutineScope()
    var report by remember { mutableStateOf("Daily Sale") }
    var content by remember { mutableStateOf("") }
    var msg by remember { mutableStateOf("") }
    val launcher= androidx.activity.compose.rememberLauncherForActivityResult(
        androidx.activity.result.contract.ActivityResultContracts.CreateDocument("text/csv")
    ) { uri: Uri? ->
        if(uri!=null) scope.launch {
            try { context.contentResolver.openOutputStream(uri)?.bufferedWriter(Charsets.UTF_8)?.use { it.write("\uFEFF"+content) }; msg="CSV export complete" }
            catch(e:Exception){msg="Export failed: ${e.message}"}
        }
    }
    val xlsxLauncher = androidx.activity.compose.rememberLauncherForActivityResult(
        androidx.activity.result.contract.ActivityResultContracts.CreateDocument("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
    ) { uri -> if (uri != null) scope.launch { try { withContext(Dispatchers.IO) { ReportExporters.writeXlsx(context, uri, report, content) }; msg = "Excel workbook export complete" } catch (e: Exception) { msg = "Excel export failed: ${e.message}" } } }
    val pdfLauncher = androidx.activity.compose.rememberLauncherForActivityResult(
        androidx.activity.result.contract.ActivityResultContracts.CreateDocument("application/pdf")
    ) { uri -> if (uri != null) scope.launch { try { withContext(Dispatchers.IO) { ReportExporters.writePdf(context, uri, report, content) }; msg = "PDF export complete" } catch (e: Exception) { msg = "PDF export failed: ${e.message}" } } }
    FeaturePage("REPORTS + CSV / EXCEL / PDF EXPORT",back) {
        Column {
            Row { listOf("Daily Sale","Monthly Sale").forEach { FilterChip(selected=report==it,onClick={report=it},label={LocalizedText(it)}) } }
            Row { listOf("Stock","Khata").forEach { FilterChip(selected=report==it,onClick={report=it},label={LocalizedText(it)}) } }
            Row { listOf("Salary","Expense / Profit").forEach { FilterChip(selected=report==it,onClick={report=it},label={LocalizedText(it)}) } }
            Row { FilterChip(selected=report=="Bank / Wallet",onClick={report="Bank / Wallet"},label={LocalizedText("Bank / Wallet")}) }
        }
        Button(onClick={ActionGuard.launch(scope, "Features.kt:31") {
            content=when(report) {
                "Daily Sale","Monthly Sale" -> {
                    val rows=db.saleDao().allSales()
                    val returnRows=db.returnDao().all()
                    val filtered=rows.filter { if(report=="Daily Sale") it.dayKey==DateKeys.today() else it.dayKey.startsWith(DateKeys.thisMonth()) }
                    val returnPeriod=returnRows.filter { if(report=="Daily Sale") it.dayKey==DateKeys.today() else it.dayKey.startsWith(DateKeys.thisMonth()) }
                    val salesCsv=filtered.map { sale -> csvRow(sale.dayKey,sale.productName,sale.productCode,sale.finalPrice/100.0,0.0,sale.finalPrice/100.0,sale.buyPriceAtSale/100.0,sale.paymentType) }
                    val returnsCsv=returnPeriod.map { ret ->
                        val sale=rows.firstOrNull { it.id==ret.saleId }
                        csvRow(ret.dayKey,"RETURN: ${ret.productName}",sale?.productCode ?: "",0.0,ret.refund/100.0,-ret.refund/100.0,-(sale?.buyPriceAtSale ?: 0L)/100.0,ret.refundMethod)
                    }
                    csvRow("Date","Product","Code","Gross Sale","Return Refund","Net Sale","Net Cost","Payment")+"\n"+(salesCsv+returnsCsv).joinToString("\n")
                }
                "Stock" -> csvRow("Product","Code","Stock","BuyPrice","SalePrice")+"\n"+db.productDao().allProducts().joinToString("\n") { csvRow(it.name,it.code,it.stock,it.buyPrice/100.0,it.salePrice/100.0) }
                "Khata" -> {
                    val lines=mutableListOf<String>()
                    for (customer in db.customerDao().all()) {
                        val balance=db.khataDao().balance(customer.id)
                        lines.add(csvRow(customer.name,customer.phone,balance/100.0))
                    }
                    csvRow("Customer","Phone","Balance")+"\n"+lines.joinToString("\n")
                }
                "Bank / Wallet" -> {
                    val rows=db.paymentDao().all().filter { it.dayKey.startsWith(DateKeys.thisMonth()) }
                    csvRow("Date","Direction","Channel","Bank","Sender","Amount","Commission","TID")+"\n"+rows.joinToString("\n") { csvRow(it.dayKey,it.direction,it.channel,it.bankName,it.senderInfo,it.amount/100.0,it.commission/100.0,it.tid) }
                }
                "Expense / Profit" -> {
                    val month=DateKeys.thisMonth(); val expenses=db.expenseDao().all().filter { it.dayKey.startsWith(month) }
                    val totalExpense=expenses.sumOf { it.amount }; val revenue=db.saleDao().revenueFor(month)
                    val cost=db.saleDao().costFor(month); val commission=db.loadDao().commissionFor(month)+db.paymentDao().commissionFor(month)
                    val salary=db.employeeDao().all().sumOf { e->AttendanceRules.monthEarnings(e.perDaySalary,db.attendanceDao().inMonth(e.id,month)) }
                    val lines=expenses.map { csvRow(it.dayKey,it.type,it.note,it.paymentType,it.amount/100.0) }
                    csvRow("Month","Revenue","Service commission","Cost of sold goods","Expenses","Earned salary","Estimated net profit")+"\n"+csvRow(month,revenue/100.0,commission/100.0,cost/100.0,totalExpense/100.0,salary/100.0,ProfitRules.net(revenue+commission,cost,totalExpense,salary)/100.0)+"\n\n"+csvRow("Date","Type","Description","Payment","Amount")+"\n"+lines.joinToString("\n")
                }
                else -> {
                    val month = DateKeys.thisMonth()
                    val employees = db.employeeDao().all()
                    val lines = mutableListOf(csvRow("Employee","Month","AttendanceUnits","PerDaySalary","GrossSalary","NetPay","AdvanceCarry"))
                    for (employee in employees) {
                        val attendance = db.attendanceDao().inMonth(employee.id, month)
                        var units = 0
                        attendance.forEach { units += AttendanceRules.units(it.status) }
                        val stored = db.salaryDao().month(month).firstOrNull { it.employeeId == employee.id }
                        val gross = stored?.gross ?: AttendanceRules.monthEarnings(employee.perDaySalary, attendance)
                        val pay = stored?.paid ?: AttendanceRules.settle(gross, employee.advanceDue).first
                        val carry = stored?.carry ?: AttendanceRules.settle(gross, employee.advanceDue).second
                        lines.add(csvRow(employee.name,month,units/2.0,employee.perDaySalary/100.0,gross/100.0,pay/100.0,carry/100.0))
                    }
                    lines.joinToString("\n")
                }
            }
            msg="Report ready"
        }}) { LocalizedText("GENERATE REPORT") }
        Button(onClick={launcher.launch("aidigishop-${report.lowercase().replace(" ","-")}.csv")},enabled=content.isNotBlank()) { LocalizedText("EXPORT CSV") }
        Button(onClick={xlsxLauncher.launch("aidigishop-${report.lowercase().replace(" ","-")}.xlsx")},enabled=content.isNotBlank()) { LocalizedText("EXPORT EXCEL (.XLSX)") }
        Button(onClick={pdfLauncher.launch("aidigishop-${report.lowercase().replace(" ","-")}.pdf")},enabled=content.isNotBlank()) { LocalizedText("EXPORT PDF") }
        LocalizedText(msg)
        LocalizedText("Reports are generated from the current local database. CSV, Excel and PDF files are saved through Android file picker.")
    }
}


@Composable fun AnalyticsScreen(db: AppDatabase, back: () -> Unit) {
    data class MonthStats(val month: String, val sales: Long, val expenses: Long, val profit: Long)
    var rows by remember { mutableStateOf(emptyList<MonthStats>()) }
    LaunchedEffect(Unit) {
        val months=(5 downTo 0).map { java.time.YearMonth.now().minusMonths(it.toLong()).toString() }
        val employees=db.employeeDao().all()
        rows=months.map { month ->
            val sales=db.saleDao().revenueFor(month)+db.loadDao().commissionFor(month)+db.paymentDao().commissionFor(month)
            val cost=db.saleDao().costFor(month)
            val expenses=db.expenseDao().totalFor(month)
            val salary=employees.sumOf { e -> AttendanceRules.monthEarnings(e.perDaySalary,db.attendanceDao().inMonth(e.id,month)) }
            MonthStats(month,sales,expenses,ProfitRules.net(sales,cost,expenses,salary))
        }
    }
    FeaturePage("OFFLINE BUSINESS ANALYTICS",back) {
        LocalizedText("Last 6 months • Sale/commission, expenses aur estimated net profit")
        val maxValue=(rows.maxOfOrNull { maxOf(it.sales,it.expenses,it.profit.coerceAtLeast(0L)) } ?: 1L).coerceAtLeast(1L)
        rows.forEach { item ->
            Column(Modifier.fillMaxWidth().padding(vertical=8.dp)) {
                LocalizedText(item.month,style=MaterialTheme.typography.titleMedium)
                LocalizedText("Sales + commission: ${Money.show(item.sales)}")
                Box(Modifier.fillMaxWidth().height(12.dp).background(MaterialTheme.colorScheme.surfaceVariant, RoundedCornerShape(6.dp))) {
                    Box(Modifier.fillMaxWidth((item.sales.toFloat()/maxValue).coerceIn(0f,1f)).fillMaxHeight().background(MaterialTheme.colorScheme.primary, RoundedCornerShape(6.dp)))
                }
                LocalizedText("Expenses: ${Money.show(item.expenses)}")
                Box(Modifier.fillMaxWidth().height(8.dp).background(MaterialTheme.colorScheme.surfaceVariant, RoundedCornerShape(6.dp))) {
                    Box(Modifier.fillMaxWidth((item.expenses.toFloat()/maxValue).coerceIn(0f,1f)).fillMaxHeight().background(MaterialTheme.colorScheme.tertiary, RoundedCornerShape(6.dp)))
                }
                LocalizedText("Estimated net profit: ${Money.show(item.profit)}")
                Box(Modifier.fillMaxWidth().height(8.dp).background(MaterialTheme.colorScheme.surfaceVariant, RoundedCornerShape(6.dp))) {
                    Box(Modifier.fillMaxWidth((item.profit.coerceAtLeast(0L).toFloat()/maxValue).coerceIn(0f,1f)).fillMaxHeight().background(MaterialTheme.colorScheme.secondary, RoundedCornerShape(6.dp)))
                }
            }
            Divider()
        }
        LocalizedText("Profit calculation includes earned salary and recorded expenses. This is an estimate based on saved local records.")
    }
}

@Composable fun ActivityLogScreen(db: AppDatabase, back: () -> Unit) {
    var rows by remember { mutableStateOf(emptyList<ActivityLog>()) }
    LaunchedEffect(Unit) { rows=db.activityDao().recent() }
    FeaturePage("EMPLOYEE ACTIVITY / AI GUARD LOG",back) {
        rows.forEach { LocalizedText("${java.time.Instant.ofEpochMilli(it.createdAt)} | ${it.role} | ${it.action} | ${it.detail}") }
    }
}
@Composable fun ShopAlertsScreen(db: AppDatabase, back: () -> Unit) {
    var rows by remember { mutableStateOf(emptyList<ShopAlert>()) }
    val scope = rememberCoroutineScope()
    LaunchedEffect(Unit) { rows=db.alertDao().open() }
    FeaturePage("SHOP ALERTS",back) {
        if(rows.isEmpty()) LocalizedText("No active alerts.")
        rows.forEach { alert ->
            LocalizedText("${alert.dayKey} | ${alert.kind} | ${alert.message}")
            TextButton(onClick={ActionGuard.launch(scope, "Features.kt:32") { db.alertDao().update(alert.copy(resolved=true)); rows=db.alertDao().open() }}) { LocalizedText("MARK RESOLVED") }
            Divider()
        }
    }
}


@Composable fun CashDrawerScreen(db: AppDatabase, role: Role, back: () -> Unit) {
    val scope= rememberCoroutineScope()
    val denoms=listOf(5000,1000,500,100,50,20,10)
    val counts= remember { mutableStateMapOf<Int,String>().apply { denoms.forEach { put(it,"0") } } }
    var entryType by remember { mutableStateOf("IN") }; var amount by remember { mutableStateOf("") }; var reason by remember { mutableStateOf("") }
    var expected by remember { mutableLongStateOf(0L) }; var counted by remember { mutableLongStateOf(0L) }; var diff by remember { mutableLongStateOf(0L) }
    var msg by remember { mutableStateOf("") }; var alreadyClosed by remember { mutableStateOf(false) }
    suspend fun refresh() {
        val day=DateKeys.today()
        val opening=db.cashDao().previousClose(day)?.counted ?: 0L
        val cashSales=db.saleDao().cashRevenueForDay(day)
        val cashMoves=db.cashDao().netFor(day)
        val expenses=db.expenseDao().cashTotalForDay(day)
        expected=opening+cashSales+cashMoves-expenses
        alreadyClosed=db.cashDao().closeFor(day)!=null
    }
    LaunchedEffect(Unit) { refresh() }
    FeaturePage("CASH IN/OUT + CASH DRAWER + DAY CLOSE",back) {
        Row { listOf("IN","OUT").forEach { FilterChip(selected=entryType==it,onClick={entryType=it},label={LocalizedText(it)}) } }
        OutlinedTextField(amount,{amount=it},label={LocalizedText("Amount Rs")},keyboardOptions=numeric)
        OutlinedTextField(reason,{reason=it},label={LocalizedText("Reason")})
        Button(onClick={val a=moneyInput(amount);if(a==null||a<=0||reason.isBlank())msg="Amount aur reason zaroori" else ActionGuard.launch(scope, "Features.kt:33") {
            if (db.cashDao().closeFor(DateKeys.today()) != null) {
                msg="Cash drawer close hai; pehle Owner se reopen karwayein"
                return@launch
            }
            db.cashDao().add(CashEntry(type=entryType,amount=a,reason=reason,dayKey=DateKeys.today()))
            amount="";reason="";msg="Cash entry save";refresh()
        }}) { LocalizedText("SAVE CASH ENTRY") }
        Divider()
        LocalizedText("Note count")
        denoms.forEach { d ->
            OutlinedTextField(value=counts[d] ?: "0",onValueChange={counts[d]=it.filter { it in '0'..'9' }},label={LocalizedText("Rs $d notes")},keyboardOptions=numeric)
        }
        Button(onClick={
            counted=denoms.sumOf { d -> d.toLong()*(counts[d]?.toLongOrNull() ?: 0L)*100L }
            diff=counted-expected
        }) { LocalizedText("CALCULATE CASH") }
        LocalizedText("Expected cash: ${Money.show(expected)}")
        LocalizedText("Counted cash: ${Money.show(counted)}")
        LocalizedText("Difference: ${Money.show(diff)}")
        Button(enabled=!alreadyClosed && role==Role.OWNER,onClick={ActionGuard.launch(scope, "Features.kt:34") {
            try {
                db.cashDao().close(CashClose(dayKey=DateKeys.today(),expected=expected,counted=counted,difference=counted-expected))
                alreadyClosed=true;msg="Day close saved"
            } catch(_:Exception) { msg="Aaj ka day pehle close ho chuka hai" }
        }}) { LocalizedText(if(alreadyClosed) "DAY ALREADY CLOSED" else if(role==Role.OWNER) "CONFIRM DAY CLOSE" else "OWNER ONLY: DAY CLOSE") }
        if (alreadyClosed && role==Role.OWNER) {
            Button(onClick={ActionGuard.launch(scope, "Features.kt:35") {
                db.cashDao().reopen(DateKeys.today())
                alreadyClosed=false
                msg="Aaj ka cash drawer Owner ne reopen kar diya"
            }}) { LocalizedText("OWNER: REOPEN TODAY") }
        } else if (alreadyClosed) {
            LocalizedText("Cash drawer close hai. Reopen sirf Owner kar sakta hai.")
        }
        LocalizedText(msg)
    }
}
