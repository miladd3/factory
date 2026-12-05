The installed @playwright/test needed a newer Chromium build than the one cached on this machine; `npx playwright install chromium` fixed it.

Symptom: every test failed with "Executable doesn't exist … chromium_headless_shell-1255". The download went to ~/.cache/ms-playwright only.
