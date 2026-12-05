Whether claude is usable comes from `claude auth status` (JSON with loggedIn), which reveals no token.

`claude --version` succeeded in a fresh Docker container that was not logged in, so the UI showed claude as available and every AI call then failed with "Not logged in". codex availability uses the app-server's `account/read`, which also returns no token.
