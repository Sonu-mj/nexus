# NEXUS Firefox Android — owner install (one page)

Sach pehle: release Firefox unsigned add-on permanently install nahi karta.
Permanent route sirf Mozilla-signed package hai (AMO listed ya unlisted
self-distribution). Koi bypass nahi hai, aur APK alag se nahi banaya gaya
kyunki Firefox package wahi primitives deta hai.

## Route A — signed package (permanent, recommended)
1. Phone par Firefox kholo, AMO par NEXUS Companion ka signed page kholo
   (link tab milega jab AMO signing complete hogi — abhi pending hai).
2. Add to Firefox dabao, permissions Allow karo.
3. Add-on popup kholo, NEXUS My Space > Devices se token copy karke paste
   karo, Save pairing dabao. Token chat me kabhi mat bhejna.
4. Site access maange to Allow karo.

## Route B — aaj hi test (temporary, developer)
1. Laptop chahiye is route ke liye, isliye laptop band hai to ye abhi nahi.
2. Desktop Firefox about:debugging se temporary add-on load karo.

## Validation (laptop band rakho)
1. Phone par kholo: https://nexus-api.crazzyjadu.workers.dev/validate.html
2. Sign in karo agar maange.
3. Validation chalao dabao. Page reload hoga, result dikhega.
4. Driver online dikhe to NEXUS chat me likho: Open Wikipedia and search Bengaluru
5. Jo result aaye uska screenshot bhej do.

## AMO signing checklist (Muse/owner account se, ek baar)
- addons.mozilla.org developer account (free) se unlisted submission.
- Package: firefox-extension folder ka zip, manifest gecko id set hai.
- Privacy: browsingActivity + websiteContent declared, snapshots sirf
  apne Worker ko jaate hain.
- Reviewer notes: approval gate, banking/password takeover, no remote code.
- Signed .xpi mile to self-host + update_url, phir Route A link live hoga.
