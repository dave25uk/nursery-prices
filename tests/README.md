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
| `shop.js` | Sidebar and category rendering, sorting, stock and offer display, A-Z rail, search (tags, offer, multi-word, case), no-results state, PIN dialog incl. wrong PIN and 429 |
| `admin.js` | Editor prefill, update/create/delete payloads, validation alerts, duplicate warning, new-category flow, search, logout |
| `api.js` | Method guard, PIN check, lockout after ten wrong attempts, field whitelist and length caps, id validation, Supabase error passthrough |

Notes:

- The fixture is four products defined at the top of `harness.js`; add rows there
  if you need a new case.
- `admin.js` needs `sessionStorage.adminPin` before the page script runs, which is
  what the `setup` argument of `makePage()` is for.
- jsdom prints "Not implemented: navigation to another Document" when a test
  exercises the redirect after logout or a 401. That message is expected.
