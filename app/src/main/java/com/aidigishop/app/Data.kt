package com.aidigishop.app

import android.content.Context
import androidx.room.*
import androidx.room.migration.Migration
import androidx.sqlite.db.SupportSQLiteDatabase
import net.sqlcipher.database.SupportFactory
import net.sqlcipher.database.SQLiteDatabase

// Sab paise Long mein hain (Rs 1 = 100 paisa)
// dayKey = "2026-12-19", monthKey = "2026-12"

@Entity(tableName = "products", indices = [Index(value = ["code"], unique = true)])
data class Product(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val name: String,
    val code: String,
    val category: String,
    val rack: String,
    val buyPrice: Long,
    val salePrice: Long,
    val stock: Int,
    val imei: String = "",
    val brand: String = ""
)

@Entity(tableName = "sales", indices = [Index(value = ["dayKey"])])
data class Sale(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val productId: Long,
    val productName: String,
    val productCode: String,
    val price: Long,
    val discount: Long,
    val finalPrice: Long,
    val buyPriceAtSale: Long,   // sale ke waqt ki kharid, profit isi se nikalta hai
    val paymentType: String,
    val employeeRole: String,
    val dayKey: String,
    val createdAt: Long,
    val customerId: Long? = null   // udhaar sale ka customer; purani sales mein null (createdAt se resolve hota hai)
)

@Entity(tableName = "customers", indices = [Index(value = ["phone"], unique = true)])
data class Customer(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val name: String,
    val phone: String,
    val cnic: String = "",
    val udhaarLimit: Long = 500_000L    // Rs 5000, Owner badal sakta hai
)

@Entity(tableName = "khata_entries", indices = [Index(value = ["customerId"])])
data class KhataEntry(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val customerId: Long,
    val type: String,                   // "UDHAAR" ya "JAMA"
    val amount: Long,
    val dayKey: String,
    val createdAt: Long
)

@Entity(tableName = "employees")
data class Employee(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val name: String,
    val perDaySalary: Long,
    val advanceDue: Long = 0L           // wapas na hua advance, agle mahine carry
)

@Entity(tableName = "attendance", indices = [Index(value = ["employeeId", "dayKey"], unique = true)])
data class Attendance(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val employeeId: Long,
    val dayKey: String,
    val status: String,                 // "Aaya", "Late", "Half Day", "Chutti"
    val createdAt: Long
)

@Entity(tableName = "expenses")
data class Expense(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val type: String,                   // ExpenseTypes.ALL mein se hi
    val amount: Long,
    val dayKey: String,
    val note: String = "",
    @ColumnInfo(defaultValue = "'Cash'") val paymentType: String = "Cash"
)

@Entity(tableName = "loads")
data class LoadEntry(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val customerPhone: String,
    val network: String,
    val amount: Long,
    val dayKey: String,
    val createdAt: Long,
    @ColumnInfo(defaultValue = "0") val commission: Long = 0L
)

@Entity(tableName = "payments", indices = [Index(value = ["tid"], unique = true)])
data class PaymentEntry(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val channel: String,                // JazzCash, Easypaisa, Bank
    val bankName: String = "",
    val senderInfo: String,
    val amount: Long,
    @ColumnInfo(defaultValue = "''") val iban: String = "",
    @ColumnInfo(defaultValue = "''") val senderName: String = "",
    val tid: String,                    // sirf Owner dekhega, parchi par nahi
    val dayKey: String,
    val createdAt: Long,
    @ColumnInfo(defaultValue = "0") val commission: Long = 0L,
    @ColumnInfo(defaultValue = "'IN'") val direction: String = "IN"
)

@Entity(tableName = "repairs")
data class Repair(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val customerName: String,
    val customerPhone: String,
    val mobileModel: String,
    val problem: String,
    val advance: Long,
    val totalCost: Long,
    val status: String,
    val qrCode: String = "",            // insert ke baad "REPAIR-<id>" set karo
    val dayKey: String,
    @ColumnInfo(defaultValue = "'Cash'") val advanceMethod: String = "Cash",
    @ColumnInfo(defaultValue = "'Cash'") val balanceMethod: String = "Cash"
)

@Entity(tableName = "security")
data class SecurityData(
    @PrimaryKey val id: Int = 1,
    val ownerHash: String, val ownerSalt: String,
    val employeeHash: String, val employeeSalt: String,
    val recoveryHash: String, val recoverySalt: String,
    val failedAttempts: Int = 0,
    val lockedUntil: Long = 0L,
    @ColumnInfo(defaultValue = "''") val coOwnerHash: String = "",
    @ColumnInfo(defaultValue = "''") val coOwnerSalt: String = "",
    @ColumnInfo(defaultValue = "6") val ownerPinLength: Int = 6,
    @ColumnInfo(defaultValue = "4") val employeePinLength: Int = 4
)

@Dao
interface ProductDao {
    @Insert suspend fun insert(p: Product): Long
    @Update suspend fun update(p: Product)
    @Query("SELECT * FROM products WHERE code = :code LIMIT 1")
    suspend fun byCode(code: String): Product?
    @Query("SELECT * FROM products ORDER BY stock ASC, name ASC")
    suspend fun allProducts(): List<Product>
    // Stock 0 ho to koi row nahi badlegi, stock kabhi minus nahi hoga
    @Query("UPDATE products SET stock = stock - 1 WHERE id = :id AND stock > 0")
    suspend fun takeOneFromStock(id: Long): Int
    @Query("UPDATE products SET stock = stock - :qty WHERE id = :id AND stock >= :qty")
    suspend fun takeQuantityFromStock(id: Long, qty: Int): Int
    @Query("UPDATE products SET stock = stock + :qty WHERE id = :id") suspend fun addStock(id: Long, qty: Int): Int
    @Query("SELECT * FROM products WHERE id=:id LIMIT 1") suspend fun byId(id: Long): Product?
    @Query("SELECT COALESCE(SUM(stock), 0) FROM products") suspend fun totalUnits(): Int
    @Query("SELECT COUNT(*) FROM products WHERE stock <= :threshold") suspend fun countAtOrBelow(threshold: Int): Int
}

@Dao
interface SaleDao {
    @Query("SELECT * FROM sales ORDER BY createdAt DESC")
    suspend fun allSales(): List<Sale>
    @Query("SELECT * FROM sales ORDER BY createdAt DESC LIMIT :limit")
    suspend fun latest(limit: Int): List<Sale>
    @Insert suspend fun insert(s: Sale): Long
    @Query("SELECT COALESCE((SELECT SUM(finalPrice) FROM sales WHERE dayKey LIKE :month || '%'),0) - COALESCE((SELECT SUM(refund) FROM returns WHERE dayKey LIKE :month || '%'),0)")
    suspend fun revenueFor(month: String): Long
    @Query("SELECT COALESCE((SELECT SUM(buyPriceAtSale) FROM sales WHERE dayKey LIKE :month || '%'),0) - COALESCE((SELECT SUM(s.buyPriceAtSale) FROM sales s INNER JOIN returns r ON r.saleId=s.id WHERE r.dayKey LIKE :month || '%'),0)")
    suspend fun costFor(month: String): Long
    @Query("SELECT COALESCE(SUM(finalPrice),0) FROM sales WHERE dayKey=:day AND paymentType='Cash'")
    suspend fun cashRevenueForDay(day: String): Long
}

data class CustomerBalanceRow(
    @Embedded val customer: Customer,
    val balance: Long
)

@Dao
interface CustomerDao {
    @Insert suspend fun insert(c: Customer): Long
    @Update suspend fun update(c: Customer)
    @Query("SELECT * FROM customers WHERE phone = :phone LIMIT 1")
    suspend fun byPhone(phone: String): Customer?
    @Query("SELECT * FROM customers WHERE id = :id LIMIT 1")
    suspend fun byId(id: Long): Customer?

    @Query("SELECT * FROM customers ORDER BY name")
    suspend fun all(): List<Customer>
    @Query("SELECT COUNT(*) FROM customers") suspend fun countAll(): Int
    @Query("SELECT COALESCE(SUM(CASE WHEN khata_entries.type = 'UDHAAR' THEN khata_entries.amount ELSE -khata_entries.amount END), 0) FROM khata_entries")
    suspend fun totalOutstanding(): Long

    // One indexed SQL aggregation instead of one balance query per customer.
    @Query("SELECT customers.*, COALESCE(SUM(CASE WHEN khata_entries.type = 'UDHAAR' THEN khata_entries.amount ELSE -khata_entries.amount END), 0) AS balance FROM customers LEFT JOIN khata_entries ON khata_entries.customerId = customers.id GROUP BY customers.id ORDER BY customers.name")
    suspend fun allWithBalances(): List<CustomerBalanceRow>
}

@Dao
interface KhataDao {
    @Insert suspend fun insert(e: KhataEntry): Long
    // Udhaar sale ka customer (purani sales mein customerId nahi tha): sale ke createdAt wali UDHAAR entry
    @Query("SELECT * FROM khata_entries WHERE type = 'UDHAAR' AND createdAt = :createdAt ORDER BY id ASC LIMIT 1")
    suspend fun udhaarAt(createdAt: Long): KhataEntry?
    // UDHAAR = plus, JAMA = minus. Result minus ho to customer ka extra advance hai
    @Query("SELECT COALESCE(SUM(CASE WHEN type = 'UDHAAR' THEN amount ELSE -amount END), 0) FROM khata_entries WHERE customerId = :cid")
    suspend fun balance(cid: Long): Long

    @Query("SELECT * FROM khata_entries WHERE customerId = :cid ORDER BY createdAt DESC LIMIT 30")
    suspend fun history(cid: Long): List<KhataEntry>
}

@Dao
interface EmployeeDao {
    @Insert suspend fun insert(e: Employee): Long
    @Update suspend fun update(e: Employee)
    @Query("SELECT * FROM employees ORDER BY name")
    suspend fun all(): List<Employee>
}

@Dao
interface AttendanceDao {
    @Insert suspend fun insert(a: Attendance): Long
    @Query("SELECT COUNT(*) FROM attendance WHERE employeeId = :eid AND dayKey = :day")
    suspend fun countFor(eid: Long, day: String): Int
    @Query("SELECT * FROM attendance WHERE employeeId = :eid AND dayKey LIKE :month || '%'")
    suspend fun inMonth(eid: Long, month: String): List<Attendance>
}

@Dao
interface ExpenseDao {
    @Insert suspend fun insert(e: Expense): Long
    @Query("SELECT * FROM expenses ORDER BY dayKey DESC, id DESC") suspend fun all(): List<Expense>
    @Query("SELECT COALESCE(SUM(amount), 0) FROM expenses WHERE dayKey LIKE :month || '%'")
    suspend fun totalFor(month: String): Long
    @Query("SELECT COALESCE(SUM(amount),0) FROM expenses WHERE dayKey=:day")
    suspend fun totalForDay(day: String): Long
    @Query("SELECT COALESCE(SUM(amount),0) FROM expenses WHERE dayKey=:day AND paymentType='Cash'")
    suspend fun cashTotalForDay(day: String): Long
}

@Dao
interface LoadDao {
    @Insert suspend fun insert(l: LoadEntry): Long
    @Query("SELECT * FROM loads ORDER BY createdAt DESC") suspend fun all(): List<LoadEntry>
    @Query("SELECT COALESCE(SUM(commission),0) FROM loads WHERE dayKey LIKE :month || '%'") suspend fun commissionFor(month: String): Long
}

@Dao
interface PaymentDao {
    @Insert suspend fun insert(p: PaymentEntry): Long
    @Query("SELECT * FROM payments ORDER BY createdAt DESC") suspend fun all(): List<PaymentEntry>
    @Query("SELECT EXISTS(SELECT 1 FROM payments WHERE tid=:tid)") suspend fun existsTid(tid: String): Boolean
    @Query("SELECT COALESCE(SUM(commission),0) FROM payments WHERE dayKey LIKE :month || '%' AND direction='IN'") suspend fun commissionFor(month: String): Long
}

@Dao
interface RepairDao {
    @Insert suspend fun insert(r: Repair): Long
    @Update suspend fun update(r: Repair)
    @Query("SELECT * FROM repairs ORDER BY id DESC")
    suspend fun all(): List<Repair>
}

@Dao
interface SecurityDao {
    @Query("SELECT * FROM security WHERE id = 1")
    suspend fun get(): SecurityData?
    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun save(s: SecurityData)
}


@Entity(tableName = "salary_entries", indices = [Index(value = ["employeeId", "monthKey"], unique = true)])
data class SalaryEntry(@PrimaryKey(autoGenerate = true) val id: Long = 0, val employeeId: Long, val monthKey: String, val gross: Long, val paid: Long, val carry: Long, val createdAt: Long, @ColumnInfo(defaultValue = "'Cash'") val paymentMethod: String = "Cash")

@Entity(tableName = "budgets", indices = [Index(value = ["monthKey", "type"], unique = true)])
data class Budget(@PrimaryKey(autoGenerate = true) val id: Long = 0, val monthKey: String, val type: String, val limitAmount: Long)

@Entity(tableName = "settings", indices = [Index(value = ["key"], unique = true)])
data class AppSetting(@PrimaryKey(autoGenerate = true) val id: Long = 0, val key: String, val value: String)

@Entity(tableName = "used_phones", indices = [Index(value = ["imei"], unique = true)])
data class UsedPhone(@PrimaryKey(autoGenerate = true) val id: Long = 0, val imei: String, val cnic: String, val brand: String, val model: String, val buyPrice: Long, val sellPrice: Long = 0, val repairCost: Long = 0, val status: String = "IN_STOCK", val sellerName: String, val sellerPhone: String, val buyDay: String, val sellDay: String = "", @ColumnInfo(defaultValue = "'Cash'") val buyMethod: String = "Cash", @ColumnInfo(defaultValue = "'Cash'") val sellMethod: String = "Cash")

@Entity(tableName = "cash_entries")
data class CashEntry(@PrimaryKey(autoGenerate = true) val id: Long = 0, val type: String, val amount: Long, val reason: String, val dayKey: String)

@Entity(tableName = "cash_closes", indices = [Index(value = ["dayKey"], unique = true)])
data class CashClose(@PrimaryKey(autoGenerate = true) val id: Long = 0, val dayKey: String, val expected: Long, val counted: Long, val difference: Long)

@Entity(tableName = "activity_log")
data class ActivityLog(@PrimaryKey(autoGenerate = true) val id: Long = 0, val role: String, val action: String, val detail: String, val createdAt: Long)

@Entity(tableName = "alerts")
data class ShopAlert(@PrimaryKey(autoGenerate = true) val id: Long = 0, val kind: String, val message: String, val dayKey: String, val resolved: Boolean = false)

@Entity(tableName = "suppliers", indices = [Index(value = ["phone"], unique = true)])
data class Supplier(@PrimaryKey(autoGenerate = true) val id: Long = 0, val name: String, val phone: String, val address: String = "", val openingBalance: Long = 0)
@Entity(tableName = "purchases", indices = [Index(value = ["dayKey"])])
data class Purchase(@PrimaryKey(autoGenerate = true) val id: Long = 0, val supplierId: Long, val productName: String, val productCode: String, val quantity: Int, val unitCost: Long, val total: Long, val paid: Long, val dayKey: String, val note: String = "", @ColumnInfo(defaultValue = "'Cash'") val paymentType: String = "Cash")
@Entity(tableName = "supplier_payments", indices = [Index(value = ["supplierId", "dayKey"])])
data class SupplierPayment(@PrimaryKey(autoGenerate = true) val id: Long = 0, val supplierId: Long, val amount: Long, val paymentType: String, val dayKey: String, val note: String = "")
@Entity(tableName = "purchase_orders", indices = [Index(value = ["supplierId", "status"])])
data class PurchaseOrder(@PrimaryKey(autoGenerate = true) val id: Long = 0, val supplierId: Long, val itemDescription: String, val quantity: Int, val expectedCost: Long, val status: String = "DRAFT", val createdAt: Long, val note: String = "")
@Entity(tableName = "installments", indices = [Index(value = ["customerId", "dueDay"])])
data class Installment(@PrimaryKey(autoGenerate = true) val id: Long = 0, val customerId: Long, val itemDescription: String, val total: Long, val downPayment: Long, val monthlyAmount: Long, val paidAmount: Long = 0, val dueDay: String, val status: String = "ACTIVE", @ColumnInfo(defaultValue = "'Cash'") val downPaymentMethod: String = "Cash", @ColumnInfo(defaultValue = "'Cash'") val lastPaymentMethod: String = "Cash")
@Entity(tableName = "returns", indices = [Index(value = ["dayKey"]), Index(value = ["saleId"], unique = true)])
data class ReturnEntry(@PrimaryKey(autoGenerate = true) val id: Long = 0, val saleId: Long, val productName: String, val quantity: Int, val refund: Long, val reason: String, val dayKey: String, val warrantyUntil: String = "", @ColumnInfo(defaultValue = "'Cash'") val refundMethod: String = "Cash", @ColumnInfo(defaultValue = "1") val restockable: Boolean = true)
@Entity(tableName = "local_orders", indices = [Index(value = ["dayKey", "status"])])
data class LocalOrder(@PrimaryKey(autoGenerate = true) val id: Long = 0, val customerName: String, val phone: String, val items: String, val total: Long, val advance: Long, val status: String = "NEW", val dayKey: String, val note: String = "", @ColumnInfo(defaultValue = "'Cash'") val advanceMethod: String = "Cash", @ColumnInfo(defaultValue = "'Cash'") val deliveryMethod: String = "Cash")
@Entity(tableName = "custom_registers", indices = [Index(value = ["title"], unique = true)])
data class CustomRegister(@PrimaryKey(autoGenerate = true) val id: Long = 0, val title: String, val createdAt: Long)
@Entity(tableName = "custom_register_entries", indices = [Index(value = ["registerId", "createdAt"])])
data class CustomRegisterEntry(@PrimaryKey(autoGenerate = true) val id: Long = 0, val registerId: Long, val detail: String, val amount: Long, val note: String, val createdAt: Long)

@Dao interface SalaryDao {
 @Insert suspend fun insert(x: SalaryEntry): Long
 @Query("SELECT * FROM salary_entries WHERE monthKey=:month") suspend fun month(month: String): List<SalaryEntry>
 @Query("SELECT COUNT(*) FROM salary_entries WHERE employeeId=:employeeId AND monthKey=:month") suspend fun isSettled(employeeId: Long, month: String): Int
}
@Dao interface BudgetDao {
 @Insert(onConflict=OnConflictStrategy.REPLACE) suspend fun save(x: Budget): Long
 @Query("SELECT * FROM budgets WHERE monthKey=:month") suspend fun month(month: String): List<Budget>
}
@Dao interface SettingsDao {
 @Query("SELECT value FROM settings WHERE `key`=:key LIMIT 1") suspend fun get(key: String): String?
 @Insert(onConflict=OnConflictStrategy.REPLACE) suspend fun put(x: AppSetting): Long
}
@Dao interface UsedPhoneDao {
 @Insert suspend fun insert(x: UsedPhone): Long
 @Update suspend fun update(x: UsedPhone)
 @Query("SELECT * FROM used_phones ORDER BY buyDay DESC") suspend fun all(): List<UsedPhone>
}
@Dao interface CashDao {
 @Insert suspend fun add(x: CashEntry): Long
 @Query("SELECT COALESCE(SUM(CASE WHEN type='IN' THEN amount ELSE -amount END),0) FROM cash_entries WHERE dayKey=:day") suspend fun netFor(day: String): Long
 @Insert suspend fun close(x: CashClose): Long
 @Query("SELECT * FROM cash_closes WHERE dayKey=:day LIMIT 1") suspend fun closeFor(day: String): CashClose?
 @Query("SELECT * FROM cash_closes WHERE dayKey < :day ORDER BY dayKey DESC LIMIT 1") suspend fun previousClose(day: String): CashClose?
 @Query("DELETE FROM cash_closes WHERE dayKey=:day") suspend fun reopen(day: String)
}
@Dao interface ActivityDao {
 @Insert suspend fun add(x: ActivityLog): Long
 @Query("SELECT * FROM activity_log ORDER BY createdAt DESC LIMIT 300") suspend fun recent(): List<ActivityLog>
}
@Dao interface AlertDao {
 @Insert(onConflict=OnConflictStrategy.IGNORE) suspend fun add(x: ShopAlert): Long
 @Update suspend fun update(x: ShopAlert)
 @Query("SELECT * FROM alerts WHERE resolved=0 ORDER BY dayKey DESC") suspend fun open(): List<ShopAlert>
 @Query("UPDATE alerts SET resolved=1 WHERE kind='LOW_STOCK' AND message LIKE '%' || :marker || '%' AND resolved=0") suspend fun resolveLowStock(marker: String)
}

@Dao interface SupplierDao {
 @Insert suspend fun insert(x: Supplier): Long
 @Update suspend fun update(x: Supplier)
 @Query("SELECT * FROM suppliers ORDER BY name") suspend fun all(): List<Supplier>
}
@Dao interface PurchaseDao {
 @Insert suspend fun insert(x: Purchase): Long
 @Query("SELECT * FROM purchases ORDER BY id DESC") suspend fun all(): List<Purchase>
}
@Dao interface SupplierPaymentDao {
 @Insert suspend fun insert(x: SupplierPayment): Long
 @Query("SELECT * FROM supplier_payments ORDER BY id DESC") suspend fun all(): List<SupplierPayment>
}
@Dao interface PurchaseOrderDao {
 @Insert suspend fun insert(x: PurchaseOrder): Long
 @Update suspend fun update(x: PurchaseOrder)
 @Query("SELECT * FROM purchase_orders ORDER BY id DESC") suspend fun all(): List<PurchaseOrder>
}
@Dao interface InstallmentDao {
 @Insert suspend fun insert(x: Installment): Long
 @Update suspend fun update(x: Installment)
 @Query("SELECT * FROM installments ORDER BY dueDay ASC") suspend fun all(): List<Installment>
}
@Dao interface ReturnDao {
 @Insert suspend fun insert(x: ReturnEntry): Long
 @Query("SELECT COUNT(*) FROM returns WHERE saleId = :saleId") suspend fun countForSale(saleId: Long): Int
 @Query("SELECT * FROM returns ORDER BY id DESC") suspend fun all(): List<ReturnEntry>
}
@Dao interface LocalOrderDao {
 @Insert suspend fun insert(x: LocalOrder): Long
 @Update suspend fun update(x: LocalOrder)
 @Query("SELECT * FROM local_orders ORDER BY id DESC") suspend fun all(): List<LocalOrder>
}
@Dao interface CustomRegisterDao {
 @Insert suspend fun addRegister(x: CustomRegister): Long
 @Insert suspend fun addEntry(x: CustomRegisterEntry): Long
 @Query("SELECT * FROM custom_registers ORDER BY title") suspend fun registers(): List<CustomRegister>
 @Query("SELECT * FROM custom_register_entries WHERE registerId=:id ORDER BY createdAt DESC") suspend fun entries(id: Long): List<CustomRegisterEntry>
}

@Database(
    entities = [
        Product::class, Sale::class, Customer::class, KhataEntry::class, Employee::class,
        Attendance::class, Expense::class, LoadEntry::class, PaymentEntry::class,
        Repair::class, SecurityData::class, SalaryEntry::class, Budget::class, AppSetting::class, UsedPhone::class, CashEntry::class, CashClose::class, ActivityLog::class, ShopAlert::class, Supplier::class, Purchase::class, PurchaseOrder::class, Installment::class, ReturnEntry::class, LocalOrder::class, CustomRegister::class, CustomRegisterEntry::class, SupplierPayment::class
    ],
    version = 21,
    exportSchema = false
)
abstract class AppDatabase : RoomDatabase() {
    abstract fun productDao(): ProductDao
    abstract fun saleDao(): SaleDao
    abstract fun customerDao(): CustomerDao
    abstract fun khataDao(): KhataDao
    abstract fun employeeDao(): EmployeeDao
    abstract fun attendanceDao(): AttendanceDao
    abstract fun expenseDao(): ExpenseDao
    abstract fun loadDao(): LoadDao
    abstract fun paymentDao(): PaymentDao
    abstract fun repairDao(): RepairDao
    abstract fun securityDao(): SecurityDao
    abstract fun salaryDao(): SalaryDao
    abstract fun budgetDao(): BudgetDao
    abstract fun settingsDao(): SettingsDao
    abstract fun usedPhoneDao(): UsedPhoneDao
    abstract fun cashDao(): CashDao
    abstract fun activityDao(): ActivityDao
    abstract fun alertDao(): AlertDao
    abstract fun supplierDao(): SupplierDao
    abstract fun purchaseDao(): PurchaseDao
    abstract fun supplierPaymentDao(): SupplierPaymentDao
    abstract fun purchaseOrderDao(): PurchaseOrderDao
    abstract fun installmentDao(): InstallmentDao
    abstract fun returnDao(): ReturnDao
    abstract fun localOrderDao(): LocalOrderDao
    abstract fun customRegisterDao(): CustomRegisterDao

    companion object {
        @Volatile
        private var instance: AppDatabase? = null

        fun closeInstanceForRestore() {
            synchronized(this) {
                instance?.close()
                instance = null
            }
        }

        fun get(context: Context): AppDatabase = instance ?: synchronized(this) {
            EncryptedBackup.recoverInterruptedRestore(context.applicationContext)
            SQLiteDatabase.loadLibs(context.applicationContext)
            instance ?: Room.databaseBuilder(
                context.applicationContext,
                AppDatabase::class.java,
                "aidigishop.db"
            ).addMigrations(object : Migration(2, 3) {
                override fun migrate(db: SupportSQLiteDatabase) {
                    db.execSQL("CREATE TABLE IF NOT EXISTS salary_entries (id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, employeeId INTEGER NOT NULL, monthKey TEXT NOT NULL, gross INTEGER NOT NULL, paid INTEGER NOT NULL, carry INTEGER NOT NULL, createdAt INTEGER NOT NULL)")
                    db.execSQL("CREATE UNIQUE INDEX IF NOT EXISTS index_salary_entries_employeeId_monthKey ON salary_entries(employeeId, monthKey)")
                    db.execSQL("CREATE TABLE IF NOT EXISTS budgets (id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, monthKey TEXT NOT NULL, type TEXT NOT NULL, limitAmount INTEGER NOT NULL)")
                    db.execSQL("CREATE UNIQUE INDEX IF NOT EXISTS index_budgets_monthKey_type ON budgets(monthKey, type)")
                    db.execSQL("CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, `key` TEXT NOT NULL, value TEXT NOT NULL)")
                    db.execSQL("CREATE UNIQUE INDEX IF NOT EXISTS index_settings_key ON settings(`key`)")
                    db.execSQL("CREATE TABLE IF NOT EXISTS used_phones (id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, imei TEXT NOT NULL, cnic TEXT NOT NULL, brand TEXT NOT NULL, model TEXT NOT NULL, buyPrice INTEGER NOT NULL, sellPrice INTEGER NOT NULL, repairCost INTEGER NOT NULL, status TEXT NOT NULL, sellerName TEXT NOT NULL, sellerPhone TEXT NOT NULL, buyDay TEXT NOT NULL, sellDay TEXT NOT NULL)")
                    db.execSQL("CREATE UNIQUE INDEX IF NOT EXISTS index_used_phones_imei ON used_phones(imei)")
                    db.execSQL("CREATE TABLE IF NOT EXISTS cash_entries (id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, type TEXT NOT NULL, amount INTEGER NOT NULL, reason TEXT NOT NULL, dayKey TEXT NOT NULL)")
                    db.execSQL("CREATE TABLE IF NOT EXISTS cash_closes (id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, dayKey TEXT NOT NULL, expected INTEGER NOT NULL, counted INTEGER NOT NULL, difference INTEGER NOT NULL)")
                    db.execSQL("CREATE UNIQUE INDEX IF NOT EXISTS index_cash_closes_dayKey ON cash_closes(dayKey)")
                    db.execSQL("CREATE TABLE IF NOT EXISTS activity_log (id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, role TEXT NOT NULL, action TEXT NOT NULL, detail TEXT NOT NULL, createdAt INTEGER NOT NULL)")
                    db.execSQL("CREATE TABLE IF NOT EXISTS alerts (id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, kind TEXT NOT NULL, message TEXT NOT NULL, dayKey TEXT NOT NULL, resolved INTEGER NOT NULL)")
                }
            }).addMigrations(object : Migration(3, 4) {
                override fun migrate(db: SupportSQLiteDatabase) {
                    db.execSQL("ALTER TABLE payments ADD COLUMN iban TEXT NOT NULL DEFAULT ''")
                    db.execSQL("ALTER TABLE payments ADD COLUMN senderName TEXT NOT NULL DEFAULT ''")
                }
            }).addMigrations(object : Migration(4, 5) {
                override fun migrate(db: SupportSQLiteDatabase) {
                    db.execSQL("ALTER TABLE loads ADD COLUMN commission INTEGER NOT NULL DEFAULT 0")
                    db.execSQL("ALTER TABLE payments ADD COLUMN commission INTEGER NOT NULL DEFAULT 0")
                }
            }).addMigrations(object : Migration(5, 6) {
                override fun migrate(db: SupportSQLiteDatabase) {
                    db.execSQL("CREATE TABLE IF NOT EXISTS suppliers (id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, name TEXT NOT NULL, phone TEXT NOT NULL, address TEXT NOT NULL, openingBalance INTEGER NOT NULL)")
                    db.execSQL("CREATE UNIQUE INDEX IF NOT EXISTS index_suppliers_phone ON suppliers(phone)")
                    db.execSQL("CREATE TABLE IF NOT EXISTS purchases (id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, supplierId INTEGER NOT NULL, productName TEXT NOT NULL, productCode TEXT NOT NULL, quantity INTEGER NOT NULL, unitCost INTEGER NOT NULL, total INTEGER NOT NULL, paid INTEGER NOT NULL, dayKey TEXT NOT NULL, note TEXT NOT NULL)")
                    db.execSQL("CREATE INDEX IF NOT EXISTS index_purchases_dayKey ON purchases(dayKey)")
                    db.execSQL("CREATE TABLE IF NOT EXISTS installments (id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, customerId INTEGER NOT NULL, itemDescription TEXT NOT NULL, total INTEGER NOT NULL, downPayment INTEGER NOT NULL, monthlyAmount INTEGER NOT NULL, paidAmount INTEGER NOT NULL, dueDay TEXT NOT NULL, status TEXT NOT NULL)")
                    db.execSQL("CREATE INDEX IF NOT EXISTS index_installments_customerId_dueDay ON installments(customerId, dueDay)")
                    db.execSQL("CREATE TABLE IF NOT EXISTS returns (id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, saleId INTEGER NOT NULL, productName TEXT NOT NULL, quantity INTEGER NOT NULL, refund INTEGER NOT NULL, reason TEXT NOT NULL, dayKey TEXT NOT NULL, warrantyUntil TEXT NOT NULL)")
                    db.execSQL("CREATE INDEX IF NOT EXISTS index_returns_dayKey ON returns(dayKey)")
                }
            }).addMigrations(object : Migration(6, 7) {
                override fun migrate(db: SupportSQLiteDatabase) {
                    db.execSQL("CREATE TABLE IF NOT EXISTS local_orders (id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, customerName TEXT NOT NULL, phone TEXT NOT NULL, items TEXT NOT NULL, total INTEGER NOT NULL, advance INTEGER NOT NULL, status TEXT NOT NULL, dayKey TEXT NOT NULL, note TEXT NOT NULL)")
                    db.execSQL("CREATE INDEX IF NOT EXISTS index_local_orders_dayKey_status ON local_orders(dayKey, status)")
                }
            }).addMigrations(object : Migration(7, 8) {
                override fun migrate(db: SupportSQLiteDatabase) {
                    db.execSQL("CREATE TABLE IF NOT EXISTS custom_registers (id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, title TEXT NOT NULL, createdAt INTEGER NOT NULL)")
                    db.execSQL("CREATE UNIQUE INDEX IF NOT EXISTS index_custom_registers_title ON custom_registers(title)")
                    db.execSQL("CREATE TABLE IF NOT EXISTS custom_register_entries (id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, registerId INTEGER NOT NULL, detail TEXT NOT NULL, amount INTEGER NOT NULL, note TEXT NOT NULL, createdAt INTEGER NOT NULL)")
                    db.execSQL("CREATE INDEX IF NOT EXISTS index_custom_register_entries_registerId_createdAt ON custom_register_entries(registerId, createdAt)")
                }
            }).addMigrations(object : Migration(8, 9) {
                override fun migrate(db: SupportSQLiteDatabase) {
                    db.execSQL("ALTER TABLE expenses ADD COLUMN paymentType TEXT NOT NULL DEFAULT 'Cash'")
                }
            }).addMigrations(object : Migration(9, 10) {
                override fun migrate(db: SupportSQLiteDatabase) {
                    db.execSQL("CREATE TABLE IF NOT EXISTS purchase_orders (id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, supplierId INTEGER NOT NULL, itemDescription TEXT NOT NULL, quantity INTEGER NOT NULL, expectedCost INTEGER NOT NULL, status TEXT NOT NULL, createdAt INTEGER NOT NULL, note TEXT NOT NULL)")
                    db.execSQL("CREATE INDEX IF NOT EXISTS index_purchase_orders_supplierId_status ON purchase_orders(supplierId, status)")
                }
            }).addMigrations(object : Migration(10, 11) {
                override fun migrate(db: SupportSQLiteDatabase) {
                    db.execSQL("CREATE UNIQUE INDEX IF NOT EXISTS index_returns_saleId ON returns(saleId)")
                }
            }).addMigrations(object : Migration(11, 12) {
                override fun migrate(db: SupportSQLiteDatabase) {
                    db.execSQL("ALTER TABLE security ADD COLUMN coOwnerHash TEXT NOT NULL DEFAULT ''")
                    db.execSQL("ALTER TABLE security ADD COLUMN coOwnerSalt TEXT NOT NULL DEFAULT ''")
                }
            }).addMigrations(object : Migration(12, 13) {
                override fun migrate(db: SupportSQLiteDatabase) {
                    db.execSQL("CREATE TABLE IF NOT EXISTS supplier_payments (id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, supplierId INTEGER NOT NULL, amount INTEGER NOT NULL, paymentType TEXT NOT NULL, dayKey TEXT NOT NULL, note TEXT NOT NULL)")
                    db.execSQL("CREATE INDEX IF NOT EXISTS index_supplier_payments_supplierId_dayKey ON supplier_payments(supplierId, dayKey)")
                }
            }).addMigrations(object : Migration(13, 14) {
                override fun migrate(db: SupportSQLiteDatabase) {
                    db.execSQL("ALTER TABLE purchases ADD COLUMN paymentType TEXT NOT NULL DEFAULT 'Cash'")
                }
            }).addMigrations(object : Migration(14, 15) {
                override fun migrate(db: SupportSQLiteDatabase) {
                    db.execSQL("ALTER TABLE repairs ADD COLUMN advanceMethod TEXT NOT NULL DEFAULT 'Cash'")
                    db.execSQL("ALTER TABLE repairs ADD COLUMN balanceMethod TEXT NOT NULL DEFAULT 'Cash'")
                    db.execSQL("ALTER TABLE used_phones ADD COLUMN buyMethod TEXT NOT NULL DEFAULT 'Cash'")
                    db.execSQL("ALTER TABLE used_phones ADD COLUMN sellMethod TEXT NOT NULL DEFAULT 'Cash'")
                }
            }).addMigrations(object : Migration(15, 16) {
                override fun migrate(db: SupportSQLiteDatabase) {
                    db.execSQL("ALTER TABLE installments ADD COLUMN downPaymentMethod TEXT NOT NULL DEFAULT 'Cash'")
                    db.execSQL("ALTER TABLE installments ADD COLUMN lastPaymentMethod TEXT NOT NULL DEFAULT 'Cash'")
                    db.execSQL("ALTER TABLE returns ADD COLUMN refundMethod TEXT NOT NULL DEFAULT 'Cash'")
                    db.execSQL("ALTER TABLE local_orders ADD COLUMN advanceMethod TEXT NOT NULL DEFAULT 'Cash'")
                    db.execSQL("ALTER TABLE local_orders ADD COLUMN deliveryMethod TEXT NOT NULL DEFAULT 'Cash'")
                }
            }).addMigrations(object : Migration(16, 17) {
                override fun migrate(db: SupportSQLiteDatabase) {
                    db.execSQL("ALTER TABLE payments ADD COLUMN direction TEXT NOT NULL DEFAULT 'IN'")
                }
            }).addMigrations(object : Migration(17, 18) {
                override fun migrate(db: SupportSQLiteDatabase) {
                    db.execSQL("ALTER TABLE returns ADD COLUMN restockable INTEGER NOT NULL DEFAULT 1")
                }
            }).addMigrations(object : Migration(18, 19) {
                override fun migrate(db: SupportSQLiteDatabase) {
                    db.execSQL("ALTER TABLE salary_entries ADD COLUMN paymentMethod TEXT NOT NULL DEFAULT 'Cash'")
                }
            }).addMigrations(object : Migration(19, 20) {
                override fun migrate(db: SupportSQLiteDatabase) {
                    db.execSQL("ALTER TABLE security ADD COLUMN ownerPinLength INTEGER NOT NULL DEFAULT 6")
                    db.execSQL("ALTER TABLE security ADD COLUMN employeePinLength INTEGER NOT NULL DEFAULT 4")
                }
            }).addMigrations(object : Migration(20, 21) {
                override fun migrate(db: SupportSQLiteDatabase) {
                    db.execSQL("ALTER TABLE sales ADD COLUMN customerId INTEGER")
                }
            }).openHelperFactory(SupportFactory(KeyVault.dbPassphrase(context.applicationContext))).build().also { instance = it }
        }
    }
}
