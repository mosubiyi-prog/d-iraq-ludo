# DEDA 100461: exact Firebase SDK error code

Base: 7150d044b43439fda8c04376181fddf7520a7391, isolated 100460. Phone evidence returned DEDA-firebase-other, proving a FirebaseAuthException but not its code. The prior list dropped valid codes. This build reads only FirebaseAuthException.code, verifies a bounded ASCII identifier, and does not copy the error message, fields, tokens, email, UID or stack into the banner. Auth calls, session checks, rules, collections, sections and production behavior remain unchanged. Private transport and the signed Android package are the same QA scope. No user or Firebase production action, no billing or Play.

Local workflow YAML, shell and embedded Python checks passed. CI tests unlisted valid code, native uppercase code, and redaction of malformed content as well as the existing safety, signed package and runtime checks. Successful account login is not yet verified.
