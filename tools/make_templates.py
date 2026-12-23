"""Regenerates the import templates (standard library only): python tools/make_templates.py"""
import csv
import zipfile
from pathlib import Path
from xml.sax.saxutils import escape

OUT = Path(__file__).resolve().parent.parent / "templates"

SHEETS = {
    "employees": [
        ["employee_id", "name", "department", "designation"],
        ["EMP101", "Sample Person", "Sales", "Executive"],
    ],
    "sims": [
        ["sim_number", "mobile_number", "operator", "batch_id", "received_date", "employee_id", "name", "department", "designation", "allocated_date", "remarks"],
        ["8991999900000000001", "9000000101", "Jio", "OLD-01", "2025-04-01", "", "", "", "", "", "In stock"],
        ["8991999900000000002", "9000000102", "Jio", "OLD-01", "2025-04-01", "EMP101", "Sample Person", "Sales", "Executive", "2025-04-05", "Already allocated"],
    ],
    "sales_kit": [
        ["item", "variant", "quantity", "received_date", "remarks"],
        ["Shirt", "M", "25", "2025-04-01", ""],
        ["Bag", "", "10", "2025-04-01", ""],
    ],
    "assets": [
        ["item", "serial_number", "asset_tag", "brand_model", "quantity", "received_date", "employee_id", "name", "department", "designation", "allocated_date", "remarks"],
        ["Laptop", "SN-DEMO-001", "LAP-9001", "Dell", "1", "2025-03-10", "EMP101", "Sample Person", "Sales", "Executive", "2025-03-12", ""],
        ["Bottle", "", "", "", "50", "2025-03-10", "", "", "", "", "", ""],
    ],
    "allocations": [
        ["item", "ref", "variant", "quantity", "employee_id", "name", "department", "designation", "allocated_date", "remarks"],
        ["Shirt", "", "M", "2", "EMP101", "Sample Person", "Sales", "Executive", "2025-04-06", "Joining kit"],
    ],
}

NOTES = [
    ["How to use this template"],
    ["Delete the sample rows, then paste your data under the same headers."],
    ["On the Import page pick one sheet at a time, in this order: employees, sims, sales_kit, assets, allocations."],
    ["All cells are Text format so long SIM numbers keep every digit."],
    ["Dates: YYYY-MM-DD or DD/MM/YYYY."],
    ["Fill employee_id on a sims or assets row only if the item is already with that person."],
]


def column(i):
    return chr(ord("A") + i)


def sheet_xml(rows, widths):
    cols = "".join(f'<col min="{i+1}" max="{i+1}" width="{w}" style="1" customWidth="1"/>' for i, w in enumerate(widths))
    body = ""
    for r, row in enumerate(rows, 1):
        cells = "".join(
            f'<c r="{column(c)}{r}" s="1" t="inlineStr"><is><t>{escape(v)}</t></is></c>' for c, v in enumerate(row) if v
        )
        body += f'<row r="{r}">{cells}</row>'
    return f'<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols>{cols}</cols><sheetData>{body}</sheetData></worksheet>'


def workbook(path, sheets):
    main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
    rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
    pkg = "http://schemas.openxmlformats.org/package/2006"
    ct = "application/vnd.openxmlformats-officedocument.spreadsheetml"
    names = list(sheets)
    n = len(names)
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
        overrides = "".join(f'<Override PartName="/xl/worksheets/sheet{i}.xml" ContentType="{ct}.worksheet+xml"/>' for i in range(1, n + 1))
        z.writestr("[Content_Types].xml", f'<?xml version="1.0" encoding="UTF-8"?><Types xmlns="{pkg}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="{ct}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="{ct}.styles+xml"/>{overrides}</Types>')
        z.writestr("_rels/.rels", f'<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="{pkg}/relationships"><Relationship Id="rId1" Type="{rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>')
        entries = "".join(f'<sheet name="{name}" sheetId="{i}" r:id="rId{i}"/>' for i, name in enumerate(names, 1))
        z.writestr("xl/workbook.xml", f'<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="{main}" xmlns:r="{rel}"><sheets>{entries}</sheets></workbook>')
        rels = "".join(f'<Relationship Id="rId{i}" Type="{rel}/worksheet" Target="worksheets/sheet{i}.xml"/>' for i in range(1, n + 1))
        rels += f'<Relationship Id="rId{n+1}" Type="{rel}/styles" Target="styles.xml"/>'
        z.writestr("xl/_rels/workbook.xml.rels", f'<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="{pkg}/relationships">{rels}</Relationships>')
        # numFmtId 49 is Excel's built-in Text format.
        z.writestr("xl/styles.xml", f'<?xml version="1.0" encoding="UTF-8"?><styleSheet xmlns="{main}"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf xfId="0"/><xf xfId="0" numFmtId="49" applyNumberFormat="1"/></cellXfs></styleSheet>')
        for i, name in enumerate(names, 1):
            rows = sheets[name]
            widths = [90] if name == "instructions" else [18] * len(rows[0])
            z.writestr(f"xl/worksheets/sheet{i}.xml", sheet_xml(rows, widths))


if __name__ == "__main__":
    OUT.mkdir(exist_ok=True)
    workbook(OUT / "inventory_import_template.xlsx", {**SHEETS, "instructions": NOTES})
    for name, rows in SHEETS.items():
        with open(OUT / f"{name}.csv", "w", newline="", encoding="utf-8") as f:
            csv.writer(f).writerows(rows)
    print("Wrote templates to", OUT)
