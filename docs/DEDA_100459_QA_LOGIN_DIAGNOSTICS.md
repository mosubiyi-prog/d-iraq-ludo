# DEDA 100459 QA login diagnostics

Base: signed phone-test build 100458, workflow #467, one designated work branch.
The owner reproduced a generic failure after selecting a Google account on a physical Android phone. Google is enabled and the QA-only rules update did not eliminate the symptom. The existing native proof verified chooser opening and cancellation only; it did not authenticate a real user.

100459 adds a fixed stage code to the existing error only in the separate signed QA package. It does not log the account, token, UID, exception message or personal data. No enrollment, authorization, rules, identity, wallet, navigation, admin behavior, layout or production configuration changes. The same app package and signer allow an in-place update if Android accepts it. The artifact stays encrypted for the owner. This is a diagnostic build, not a fix or a user release.

Verified workflow YAML, Bash and embedded Python parsing, both existing scope/Google config source tests, and the exact isolated version/transfer trigger. Installation, physical sign-in, and diagnosis of the real phone error remain unverified until the signed QA run and phone test.
