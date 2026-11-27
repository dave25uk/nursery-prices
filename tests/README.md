# Smoke tests

Headless checks for the price list, the management page and the write API. They
run the real `app.js` / `admin.js` / `api/products.js` against a jsdom copy of the
real HTML, with fake network calls, so no Supabase project or deployment is
needed.

```powershell
cd tests
npm install
npm test
```

Or one suite at a time: `npm run test:shop`, `npm run test:admin`, `npm run test:api`.

| File | Covers |
| --- | --- |
| `harness.js` | Builds a jsdom page, stubs `fetch` / `alert` / `confirm` / `supabase`, and exports `check()` + `summary()` |
| `shop.js` | Sidebar and category rendering, category colours (one per category, readable text colour, stable across reloads), the phone drawer (open, close, Escape, closes on choosing a category), the top-edge strip for an installed app and the centred home view, the price staying hard right in a stacked phone card, sorting, stock and offer display, A-Z rail and its keyboard select, search (tags, offer, multi-word, case, one character of typo, category name), no-results state, PIN dialog incl. wrong PIN and 429 |
| `admin.js` | Editor prefill, update/create/delete payloads, validation alerts, duplicate warning, new-category flow, search, the phone drawer, undo after a delete, logout |
| `api.js` | Method guard, PIN check, lockout after ten wrong attempts, the session cookie (issue, verify, tamper, expiry, logout, Secure behind HTTPS), field whitelist and length caps, id validation, Supabase error passthrough |

Notes:

- The fixture is four products defined at the top of `harness.js`; add rows there
  if you need a new case.
- `admin.js` needs `sessionStorage.adminSession = '1'` before the page script runs
  (otherwise it sends you back to the shop), which is what the `setup` argument of
  `makePage()` is for.
- jsdom prints "Not implemented: navigation to another Document" when a test
  exercises the redirect after logout or a 401. That message is expected.
