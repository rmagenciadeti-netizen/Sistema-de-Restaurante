# Conventions

## Guards (added after a mistake repeated)
- Every link added to the site must point to a page that exists in the build.
- Report a test, build or fix as passing only after running it in the same task; quote the command and its result, and write "Not verified:" otherwise.
- The sidebar lives in apps/web/lib/menu-catalog.ts: each screen has one href in one business group (no duplicates, keep existing routes/permissions). When adding a screen, add it to a group and to the permission mapping tests.
- POST /cash/payments expects `amount` as a number (Zod moneySchema rejects strings). Send `Math.round(Number(total) * 100) / 100`, not `.toFixed(2)`.
- For PDV sales, open the cash session for the same unit the PDV uses (Unidade Matriz); the /cash form defaults to "Unidade padrão da conta" (unitId null) when the admin has no unit.
- Fix overflow, clipped text, overlap and low contrast that the browser check reports before calling UI work done.
- Bank credential certificates (`certificatePfx`) are upload files (`type: 'file'`) stored sealed in `BankCredentialFile`, never as text in `BankProviderConfig`, never in responses/audit logs. Convert to base64 only in memory when the probe needs mTLS. Replacing an existing file requires `replace: true` (409 otherwise); removing deletes the row and invalidates the last test.
