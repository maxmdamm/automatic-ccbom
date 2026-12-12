"""
Build the emission factor database (data/factors.sqlite) for the CCBOM app.

1. ecoinvent 3.9.1 cut-off (ecoSpold02 unit processes)
   - parses every dataset, builds the technosphere matrix A and the biosphere
     matrix B, and solves  A^T x = B^T c  once. x is the cradle-to-gate
     GWP100 (kg CO2e) per reference unit of every activity -- the same
     result Brightway gives with an IPCC 2021 GWP100 method.
   - characterisation factors: IPCC AR6 (2021) GWP100, biogenic CO2 = 0
     (see GWP100 below).
2. Idemat 2025 (backup): reads the "Carbon Dioxide kgCO2e" column.

Run once on a machine that has the ecoinvent folder:
    python tools/build_factors.py --ecoinvent "<path>/ecoinvent 3.9.1_cutoff_ecoSpold02" \
                                  --idemat "<path>/Idemat_2025RevA6.xlsx"
Needs: lxml numpy scipy openpyxl (only for this script, not for the app).
"""
import argparse
import os
import sqlite3
import sys
import time
from concurrent.futures import ProcessPoolExecutor

NS = "{http://www.EcoInvent.org/EcoSpold02}"

# IPCC AR6 (2021) GWP100, kg CO2e per kg. Air emissions only.
# Biogenic CO2 ("non-fossil", "in air" uptake) = 0, land-use CO2 counts.
GWP100 = {
    "carbon dioxide, fossil": 1.0,
    "carbon dioxide, from soil or biomass stock": 1.0,
    "carbon dioxide, non-fossil": 0.0,
    "carbon dioxide, non-fossil, resource correction": 0.0,
    "carbon monoxide, fossil": 1.57,
    "carbon monoxide, from soil or biomass stock": 1.57,
    "methane, fossil": 29.8,
    "methane, from soil or biomass stock": 29.8,
    "methane, non-fossil": 27.0,
    "dinitrogen monoxide": 273.0,
    "sulfur hexafluoride": 25200.0,
    "nitrogen fluoride": 17400.0,
    "methane, trifluoro-, hfc-23": 14600.0,
    "methane, difluoro-, hfc-32": 771.0,
    "methane, fluoro-, hfc-41": 135.0,
    "ethane, pentafluoro-, hfc-125": 3740.0,
    "ethane, 1,1,1,2-tetrafluoro-, hfc-134a": 1530.0,
    "ethane, 1,1,2,2-tetrafluoro-, hfc-134": 1260.0,
    "ethane, 1,1,1-trifluoro-, hfc-143a": 5810.0,
    "ethane, 1,1-difluoro-, hfc-152a": 164.0,
    "propane, 1,1,1,2,3,3,3-heptafluoro-, hfc-227ea": 3600.0,
    "propane, 1,1,1,3,3-pentafluoro-, hfc-245fa": 962.0,
    "butane, 1,1,1,3,3-pentafluoro-, hfc-365mfc": 914.0,
    "methane, tetrafluoro-, cfc-14": 7380.0,
    "methane, tetrafluoro-, r-14": 7380.0,
    "ethane, hexafluoro-, hfc-116": 12400.0,
    "propane, perfluoro-": 9290.0,
    "butane, perfluoro-": 10000.0,
    "pentane, perfluoro-": 9220.0,
    "hexane, perfluoro-": 8620.0,
    "cyclobutane, octafluoro-": 10200.0,
    "methane, chlorodifluoro-, hcfc-22": 1960.0,
    "methane, dichlorodifluoro-, cfc-12": 12500.0,
    "methane, trichlorofluoro-, cfc-11": 6230.0,
    "methane, chlorotrifluoro-, cfc-13": 16200.0,
    "methane, dichlorofluoro-, hcfc-21": 160.0,
    "methane, bromotrifluoro-, halon 1301": 7200.0,
    "methane, bromochlorodifluoro-, halon 1211": 1930.0,
    "methane, bromo-, halon 1001": 2.43,
    "methane, tetrachloro-, cfc-10": 2200.0,
    "methane, tetrachloro-, r-10": 2200.0,
    "methane, dichloro-, hcc-30": 11.2,
    "methane, monochloro-, r-40": 5.54,
    "chloroform": 20.6,
    "ethane, 1,2-dichloro-1,1,2,2-tetrafluoro-, cfc-114": 9430.0,
    "ethane, 1,1,2-trichloro-1,2,2-trifluoro-, cfc-113": 6520.0,
    "ethane, chloropentafluoro-, cfc-115": 9600.0,
    "ethane, 1,1,1-trichloro-, hcfc-140": 161.0,
    "ethane, 2,2-dichloro-1,1,1-trifluoro-, hcfc-123": 90.4,
    "ethane, 2-chloro-1,1,1,2-tetrafluoro-, hcfc-124": 597.0,
    "ethane, 1-chloro-1,1-difluoro-, hcfc-142b": 2300.0,
    "ethane, 1,1-dichloro-1-fluoro-, hcfc-141b": 860.0,
    "ethane, 1,2-dibromotetrafluoro-, halon 2402": 2170.0,
    "ethane, 1,1-difluoro-, hfc-152": 16.0,
}


def parse_dataset(path):
    """Return dict with activity info, reference product and exchanges."""
    from lxml import etree

    fname = os.path.basename(path)
    stem = fname[:-6]
    act_id, prod_id = stem.split("_")
    tree = etree.parse(path)
    root = tree.getroot()
    ds = root.find(NS + "activityDataset")
    if ds is None:
        ds = root.find(NS + "childActivityDataset")
    desc = ds.find(NS + "activityDescription")
    name = desc.find(NS + "activity/" + NS + "activityName").text
    geo = desc.find(NS + "geography/" + NS + "shortname").text
    isic = ""
    for cl in desc.findall(NS + "classification"):
        sysn = cl.find(NS + "classificationSystem")
        if sysn is not None and sysn.text and sysn.text.startswith("ISIC"):
            isic = cl.find(NS + "classificationValue").text or ""
    flow = ds.find(NS + "flowData")
    ref_amount, ref_unit, ref_name, price = 0.0, "", "", None
    tech = []  # (supplier_key, signed amount)
    bio = []  # (flow name lower, compartment, amount)
    for ex in flow.findall(NS + "intermediateExchange"):
        amt = float(ex.get("amount"))
        og = ex.find(NS + "outputGroup")
        ig = ex.find(NS + "inputGroup")
        pid = ex.get("intermediateExchangeId")
        link = ex.get("activityLinkId")
        if og is not None and og.text == "0" and pid == prod_id:
            ref_amount = amt
            ref_unit = ex.find(NS + "unitName").text
            ref_name = ex.find(NS + "name").text
            for prop in ex.findall(NS + "property"):
                pn = prop.find(NS + "name")
                if pn is not None and pn.text == "price":
                    try:
                        price = float(prop.get("amount"))
                    except (TypeError, ValueError):
                        price = None
            continue
        if amt == 0 or not link:
            continue
        key = link + "_" + pid
        if ig is not None:
            tech.append((key, -amt))
        else:
            tech.append((key, amt))
    for ex in flow.findall(NS + "elementaryExchange"):
        amt = float(ex.get("amount"))
        if amt == 0:
            continue
        comp = ex.find(NS + "compartment/" + NS + "compartment")
        comp = comp.text if comp is not None else ""
        if comp != "air":
            continue
        og = ex.find(NS + "outputGroup")
        if og is None:
            continue
        bio.append((ex.find(NS + "name").text.lower(), amt))
    return {
        "key": stem,
        "name": name,
        "geo": geo,
        "isic": isic,
        "product": ref_name,
        "unit": ref_unit,
        "ref": ref_amount,
        "price": price,
        "tech": tech,
        "bio": bio,
    }


def build_ecoinvent(folder, con):
    import numpy as np
    from scipy.sparse import coo_matrix
    from scipy.sparse.linalg import spsolve

    dsdir = os.path.join(folder, "datasets")
    files = sorted(os.path.join(dsdir, f) for f in os.listdir(dsdir) if f.endswith(".spold"))
    print(f"ecoinvent: parsing {len(files)} datasets ...", flush=True)
    t0 = time.time()
    with ProcessPoolExecutor() as pool:
        acts = list(pool.map(parse_dataset, files, chunksize=64))
    print(f"  parsed in {time.time()-t0:.0f}s", flush=True)

    idx = {a["key"]: i for i, a in enumerate(acts)}
    n = len(acts)
    rows, cols, vals = [], [], []
    unlinked = 0
    bvec = np.zeros(n)  # direct GWP of each activity (B^T c)
    unknown_ghg = {}
    for j, a in enumerate(acts):
        rows.append(j)
        cols.append(j)
        vals.append(a["ref"])
        for key, amt in a["tech"]:
            i = idx.get(key)
            if i is None:
                unlinked += 1
                continue
            rows.append(i)
            cols.append(j)
            vals.append(amt)
        s = 0.0
        for fname, amt in a["bio"]:
            cf = GWP100.get(fname)
            if cf is None:
                if any(k in fname for k in ("fluoro", "chloro", "methane", "carbon dioxide", "dinitrogen", "hexafluoride")):
                    unknown_ghg[fname] = unknown_ghg.get(fname, 0) + 1
                continue
            s += cf * amt
        bvec[j] = s
    A = coo_matrix((vals, (rows, cols)), shape=(n, n)).tocsc()
    print(f"  matrix {n}x{n}, {A.nnz} entries, {unlinked} unlinked exchanges", flush=True)
    if unknown_ghg:
        print("  air flows without GWP factor (check):", sorted(unknown_ghg)[:40], flush=True)
    t0 = time.time()
    # score_j = sum over the supply chain:  x = A^-T b
    x = spsolve(A.T.tocsc(), bvec)
    print(f"  solved in {time.time()-t0:.1f}s", flush=True)

    con.execute("DROP TABLE IF EXISTS ecoinvent")
    con.execute(
        """CREATE TABLE ecoinvent (
            id TEXT PRIMARY KEY, name TEXT, location TEXT, product TEXT,
            unit TEXT, gwp REAL, price_eur2005 REAL, isic TEXT, is_market INTEGER)"""
    )
    con.executemany(
        "INSERT INTO ecoinvent VALUES (?,?,?,?,?,?,?,?,?)",
        [
            (
                a["key"], a["name"], a["geo"], a["product"], a["unit"],
                float(x[i]) * (1 if a["ref"] >= 0 else -1) if a["ref"] else None,
                a["price"], a["isic"],
                1 if a["name"].startswith("market for") or a["name"].startswith("market group for") else 0,
            )
            for i, a in enumerate(acts)
        ],
    )
    con.execute("DROP TABLE IF EXISTS ecoinvent_fts")
    con.execute("CREATE VIRTUAL TABLE ecoinvent_fts USING fts5(id UNINDEXED, name, product, location, tokenize='unicode61')")
    con.execute("INSERT INTO ecoinvent_fts SELECT id, name, product, location FROM ecoinvent")
    con.commit()
    return acts, x


def build_idemat(xlsx, con):
    import openpyxl

    wb = openpyxl.load_workbook(xlsx, read_only=True, data_only=True)
    ws = wb["Idemat2025"]
    out = []
    group = ""
    for row in ws.iter_rows(min_row=4, values_only=True):
        code, _, _, grp, unit, name = row[0], row[1], row[2], row[3], row[4], row[5]
        if code is None and grp:
            group = str(grp).strip()
            continue
        if not code or not name or code.startswith("."):
            continue
        co2 = row[12]
        if not isinstance(co2, (int, float)):
            continue
        out.append((str(code).strip(), str(name).strip(), group, (unit or "").strip(), float(co2)))
    con.execute("DROP TABLE IF EXISTS idemat")
    con.execute("CREATE TABLE idemat (id TEXT PRIMARY KEY, name TEXT, grp TEXT, unit TEXT, gwp REAL)")
    con.executemany("INSERT OR REPLACE INTO idemat VALUES (?,?,?,?,?)", out)
    con.execute("DROP TABLE IF EXISTS idemat_fts")
    con.execute("CREATE VIRTUAL TABLE idemat_fts USING fts5(id UNINDEXED, name, grp, tokenize='unicode61')")
    con.execute("INSERT INTO idemat_fts SELECT id, name, grp FROM idemat")
    con.commit()
    print(f"idemat: {len(out)} entries", flush=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--ecoinvent")
    ap.add_argument("--idemat")
    ap.add_argument("--out", default=os.path.join(os.path.dirname(__file__), "..", "data", "factors.sqlite"))
    args = ap.parse_args()
    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    con = sqlite3.connect(args.out)
    con.execute("CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)")
    if args.idemat:
        build_idemat(args.idemat, con)
        con.execute("INSERT OR REPLACE INTO meta VALUES ('idemat', ?)", (os.path.basename(args.idemat),))
    if args.ecoinvent:
        build_ecoinvent(args.ecoinvent, con)
        con.execute("INSERT OR REPLACE INTO meta VALUES ('ecoinvent', 'ecoinvent 3.9.1 cut-off, IPCC 2021 GWP100 (AR6), biogenic CO2 = 0')")
        con.execute("INSERT OR REPLACE INTO meta VALUES ('built', ?)", (time.strftime("%Y-%m-%d"),))
    con.commit()
    con.execute("VACUUM")
    con.close()
    print("done ->", os.path.abspath(args.out))


if __name__ == "__main__":
    sys.exit(main())
