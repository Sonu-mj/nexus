# NEXUS companion: no reflection-based serialization is used (hand-rolled
# JSON codec), so no keep rules are required beyond the defaults.
# OkHttp ships its own consumer rules.
-dontwarn org.conscrypt.**
-dontwarn org.bouncycastle.**
-dontwarn org.openjsse.**
