# kotlinx.serialization keeps what it needs through its own rules; the API models are plain data classes.
-keepattributes *Annotation*, InnerClasses

# The released app leaves out what it doesn't use, but what's left keeps its own name, and its file and line: when it crashes it says where in our
# code it was (CrashWatch.kt), and "at k5.a.b(Unknown Source:12)" says nothing to anybody reading it in Site health.
-dontobfuscate
-keepattributes SourceFile, LineNumberTable
