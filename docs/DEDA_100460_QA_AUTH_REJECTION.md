# DEDA 100460 isolated Firebase sign-in diagnosis

Base: aab10d8b73b9137ab97860e4334f6cec8b6e2974, the designated work branch and exact signed 100459 candidate. Phone showed DEDA-auth and no new Google registration in the isolated Firebase console. The installed candidate's project and OAuth settings match the provided lab configuration. Google's public project configuration check accepted the lab Web client, app ID and registered QA package/fingerprint; this check does not authenticate any account.

This candidate changes the error banner only. It separates known Firebase SDK codes from session-lane and principal rejections and uses fixed labels for a small number of standard server errors. No raw messages, credentials, UIDs or personal data. No change to authentication, setup, identities, storage, sections, Firebase rules, billing or Play. It is not a fix or a production update.

Checks before push: the workflow parsed, bash steps and embedded Python validated. CI runs the new error mapping test and the existing safety suite before producing the private signed APK. Actual account sign-in requires a phone result and has not been verified.
