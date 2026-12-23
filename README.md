# Inventory & Asset Allocation Dashboard

Plain HTML, CSS and JavaScript. No build step, no npm packages. Excel read/write uses
[SheetJS](https://sheetjs.com) from its CDN, so an internet connection is needed to load it.

## 1. Run it now (no setup)

Double-click `index.html`, or serve the folder:

```powershell
python -m http.server 5173
```

Then open http://localhost:5173. Create an admin account on the first screen, then press
**load sample data** on the Overview page to try it.

In this mode data lives **only in that browser**. Export `.xlsx` regularly; clearing site data
deletes it. `localhost`, a double-clicked file and your Vercel URL each keep separate data.

## 2. Daily use

| Task | Where |
|---|---|
| Add a SIM batch / allocate SIMs | SIM Cards |
| Receive shirts, kits, files, bags / issue them | Sales Team Kit |
| Add laptops, phones, chargers, system parts etc. / allocate | Head Office Assets |
| Assign Monitor + CPU + UPS + Keyboard + Mouse together | Head Office Assets > Assign workstation |
| Return or transfer | "Return" / "Transfer" on any allocated row |
| "What does employee X have?" | Employees > click the name |
| Who did what, when | Audit Trail |
| Low-stock limits (default 5), users | Settings |

SIMs are managed in one place (SIM Cards) and summarised on the Head Office page.
Items with a serial number or asset tag are tracked one by one; the rest are tracked by quantity.

## 3. Import your existing data

1. Open **Import** and download the template (`templates/inventory_import_template.xlsx`).
   Your own files also work: columns are mapped on screen.
2. Upload, pick the sheet and what it contains, check the column mapping.
3. Press **Validate and preview**. Rows with errors are listed with the reason and are skipped.
4. Press **Import**. Order: employees, SIMs, sales kit stock, assets, past allocations.

Tips: format SIM/ICCID columns as **Text** (Excel rounds 19-digit numbers). Dates are read as
`YYYY-MM-DD`, `DD/MM/YYYY` or real Excel dates. Uploading a file previously exported by this app
offers **Restore full backup**, which replaces all data.

## 4. Excel workbook layout

| Sheet | Contents |
|---|---|
| `sim_inventory` | one row per SIM with status and holder |
| `sales_kit_stock` | one row per stock receipt |
| `head_office_assets` | one row per serialised unit, or per bulk lot |
| `allocations_log` | every stock-in, allocation, return, transfer, import and deletion |
| `employees` | ID, name, department, designation, status |
| `stock_thresholds` | low-stock limits |

Bulk (quantity) holdings are calculated from `allocations_log`, so do not edit the workbook by hand.

## 5. Push to GitHub

Install [Git](https://git-scm.com/download/win), create an empty repository on github.com, then in this folder:

```powershell
git init -b main
```

```powershell
git add .
```

```powershell
git commit -m "Inventory dashboard"
```

```powershell
git remote add origin https://github.com/YOUR-USER/inventory-dashboard.git
```

```powershell
git push -u origin main
```

## 6. Deploy on Vercel

1. vercel.com > **Add New > Project**, import the repository.
2. Framework preset **Other**; leave build command and output directory empty.
3. Add the environment variables from section 7, then **Deploy**. After changing variables, redeploy.

## 7. Shared data: server login and Excel backend

Without these variables the deployed site behaves like local mode: every visitor gets their own
empty browser copy. Set them before real use.

### Login (required)

| Variable | Value |
|---|---|
| `AUTH_SECRET` | 32 or more random characters |
| `ADMIN_USERS` | `[{"username":"admin","password":"...","role":"admin"}]` (roles: `admin`, `viewer`) |

Generate a secret:

```powershell
python -c "import secrets; print(secrets.token_urlsafe(48))"
```

Use long unique passwords, mark the variables as **Sensitive** in Vercel, and consider a Vercel
Firewall rate limit on `/api/auth`. Never put passwords or tokens in the code.

### Team logins (Manage Users)

Sign in with your `ADMIN_USERS` account, open **Manage Users** and press **Add User**.
Roles: `Admin` (everything), `HR / Staff` (add, issue, return, import), `View only`.
Accounts are kept, with hashed passwords, beside the data (`data/users.json`, or an Apps Script
property), so a storage backend must be connected. You can block, reset or remove anyone at any time.
The limits between Admin and HR / Staff (delete, restore, thresholds) are enforced by the app
screen; the server lets both save the workbook.

### Option A: `.xlsx` in a private GitHub repository

1. Create a **second, private** repository such as `inventory-data`, with a README so `main` exists.
   Do not use the code repository: every save would redeploy the site, and data would sit with code.
2. GitHub > Settings > Developer settings > Fine-grained tokens: give access to only that
   repository, permission **Contents: Read and write**.
3. Set on Vercel: `GITHUB_TOKEN`, `GITHUB_REPO` (`user/inventory-data`), and optionally
   `GITHUB_BRANCH` (default `main`), `GITHUB_FILE` (default `data/inventory.xlsx`).

Each save is a commit, so you get full history. The master file is a real Excel workbook.
Vercel limits a request to 4.5 MB, which is a workbook of roughly 3 MB; if you reach that, move to
a database.

### Option B: Google Sheets through Apps Script

Follow the steps at the top of `apps-script/Code.gs`, then set `APPS_SCRIPT_URL` and
`APPS_SCRIPT_TOKEN` on Vercel. Download the Sheet as `.xlsx` whenever you need an Excel copy.

### How sync behaves

- Changes are saved in the browser first, then sent to the server about 1.5 s later.
- Offline or server errors: changes are kept; click the status in the top bar to retry.
- If two people changed data at once, the status shows **Conflict**. Click it and choose the
  server copy (yours is downloaded first) or your copy. Nothing is merged automatically.
- Other people's changes appear when you reload or click the status. This suits a few admins,
  not many people editing at the same moment.
- To move local data to the server: export in local mode, then restore that file while signed in
  to the deployed site.

To run the server functions on your own computer, install Node.js and use `npx vercel dev`
with a `.env.local` file based on `.env.example`.

## 8. Security notes

- Local-mode login only hides the screen; anyone with access to the browser profile can read the data.
- With a server, the API checks every request and viewers cannot save. Admins are trusted: the
  audit log records their actions but the server stores the workbook they send.
- Data cached in the browser remains after sign-out; use separate OS accounts on shared computers.

## 9. Tests

Serve the folder and open http://localhost:5173/tests/.

## Structure

```
index.html            app shell
css/styles.css        responsive styles, light and dark
js/store.js           data model and all inventory rules
js/auth.js  sync.js   login and backend sync
js/excel.js           export, restore, import
js/ui.js  actions.js  views.js  app.js   interface
js/sample.js          demo data
api/                  Vercel functions (login, sync)
apps-script/Code.gs   Google Sheets adapter
templates/            import template (.xlsx and .csv)
tools/                template generator
tests/                browser tests
```
