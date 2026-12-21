# Room: generated database classes reflection se load hoti hain
-keep class * extends androidx.room.RoomDatabase
-keep @androidx.room.Entity class *
-dontwarn androidx.room.paging.**

# SQLCipher native (JNI) classes ka naam nahi badalna
-keep class net.sqlcipher.** { *; }
-dontwarn net.sqlcipher.**

# Crash report ke liye line numbers rakho, source file ka asli naam chhupa do
-keepattributes LineNumberTable
-renamesourcefileattribute SourceFile
