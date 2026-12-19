"""Starting library for a new project. All values are examples to be checked by the team."""
import json

from . import calc
from .chains import CHAINS, CHAINS_VERSION, NEW_CHAINS

EX = "Beispielwert, bitte mit echten Team-Daten prüfen."

RATES = [
    ("Werkstatt-Arbeitsstunde (Student)", "labor", {"wage": 14.0, "social_pct": 21, "training_pct": 5, "productivity_pct": 75, "overhead_pct": 20}, "Industrie-Helferlohn statt Ehrenamt: echte Kosten auch für studentische Arbeit. " + EX),
    ("Facharbeiter CNC", "labor", {"wage": 24.0, "social_pct": 21, "training_pct": 5, "productivity_pct": 75, "overhead_pct": 30}, EX),
    ("CNC-Fräse 3-Achs", "machine", {"invest": 85000, "years": 10, "hours_per_year": 1600, "maintenance_pct": 5, "space_cost_year": 1800, "power_kw": 7.5, "energy_price": 0.30, "operator_rate": 0}, EX),
    ("CNC-Fräse 5-Achs", "machine", {"invest": 250000, "years": 10, "hours_per_year": 1600, "maintenance_pct": 6, "space_cost_year": 2400, "power_kw": 15, "energy_price": 0.30, "operator_rate": 0}, EX),
    ("CNC-Drehmaschine", "machine", {"invest": 60000, "years": 10, "hours_per_year": 1600, "maintenance_pct": 5, "space_cost_year": 1500, "power_kw": 9, "energy_price": 0.30, "operator_rate": 0}, EX),
    ("Wasserstrahlschneidanlage", "machine", {"invest": 180000, "years": 12, "hours_per_year": 1800, "maintenance_pct": 8, "space_cost_year": 3000, "power_kw": 37, "energy_price": 0.30, "operator_rate": 0}, EX),
    ("Laserschneidanlage (Faser)", "machine", {"invest": 300000, "years": 10, "hours_per_year": 2000, "maintenance_pct": 6, "space_cost_year": 3000, "power_kw": 20, "energy_price": 0.30, "operator_rate": 0}, EX),
    ("WIG-Schweißgerät", "machine", {"invest": 4500, "years": 8, "hours_per_year": 800, "maintenance_pct": 3, "space_cost_year": 300, "power_kw": 5, "energy_price": 0.30, "operator_rate": 0}, EX),
    ("Autoklav", "machine", {"invest": 120000, "years": 15, "hours_per_year": 1000, "maintenance_pct": 4, "space_cost_year": 2500, "power_kw": 30, "energy_price": 0.30, "operator_rate": 0}, EX),
    ("FDM-3D-Drucker", "machine", {"invest": 1200, "years": 4, "hours_per_year": 2000, "maintenance_pct": 10, "space_cost_year": 100, "power_kw": 0.2, "energy_price": 0.30, "operator_rate": 0}, EX),
    ("Reflow-Ofen / Bestückung", "machine", {"invest": 8000, "years": 8, "hours_per_year": 500, "maintenance_pct": 5, "space_cost_year": 200, "power_kw": 3.5, "energy_price": 0.30, "operator_rate": 0}, EX),
]

# machine rates: financing interest on half of the machine cost (FSG best practice), mean load instead of nameplate power
for _n, _k, _p, _x in RATES:
    if _k == "machine":
        _p.setdefault("interest_pct", 5.42)
        _p.setdefault("load_pct", 60)
        _p.setdefault("tool_cost_year", 0)

REF = "Beispielwert, angelehnt an das Explanation File 2026 des Teams. Mit echten Daten prüfen."
NEW_RATES = [
    ("Auszubildende (einfache Handarbeit)", "labor", {"wage": 20.77, "social_pct": 0, "training_pct": 0, "productivity_pct": 100, "overhead_pct": 0}, "Vollkostensatz aus dem Personalkostenmodell des Teams. " + REF),
    ("Techniker (Maschinenbedienung, Handarbeit)", "labor", {"wage": 42.86, "social_pct": 0, "training_pct": 0, "productivity_pct": 100, "overhead_pct": 0}, "Vollkostensatz aus dem Personalkostenmodell des Teams. " + REF),
    ("Ingenieur (CAD/CAM-Programmierung)", "labor", {"wage": 58.85, "social_pct": 0, "training_pct": 0, "productivity_pct": 100, "overhead_pct": 0}, "Vollkostensatz aus dem Personalkostenmodell des Teams. Vergleichswert VW Entgeltstufe 8 (IG Metall): 27,61 €/h. " + REF),
    ("Wärmebehandlungsofen", "machine", {"invest": 7640, "years": 13, "hours_per_year": 200, "maintenance_pct": 4.58, "space_cost_year": 900, "tool_cost_year": 200, "interest_pct": 5.42, "power_kw": 9.0, "load_pct": 40, "energy_price": 0.30, "operator_rate": 0}, REF),
    ("SLS-Drucker", "machine", {"invest": 33298, "years": 8, "hours_per_year": 600, "maintenance_pct": 8.11, "space_cost_year": 600, "tool_cost_year": 500, "interest_pct": 5.42, "power_kw": 1.65, "load_pct": 42, "energy_price": 0.30, "operator_rate": 0}, REF),
    ("SLA-Drucker", "machine", {"invest": 5351, "years": 5, "hours_per_year": 500, "maintenance_pct": 5.61, "space_cost_year": 120, "tool_cost_year": 550, "interest_pct": 5.42, "power_kw": 0.48, "load_pct": 42, "energy_price": 0.30, "operator_rate": 0}, REF),
    ("Pulverbeschichtungsanlage", "machine", {"invest": 28610, "years": 13, "hours_per_year": 120, "maintenance_pct": 3.5, "space_cost_year": 900, "tool_cost_year": 400, "interest_pct": 5.42, "power_kw": 48, "load_pct": 50, "energy_price": 0.30, "operator_rate": 0}, REF),
]
NEW_FACTORS = {  # ecoinvent 3.9.1 market groups for the transport modes
    "rail": ("market group for transport, freight train | RER", 0.04598, "9b9a4143-b50b-52d9-aeb1-08f407794694_0ace02fa-eca5-482d-a829-c18e46a52db4"),
    "ship": ("market for transport, freight, inland waterways, barge | RER", 0.05018, "2ed39f72-d228-5be9-b9e8-053d36ab31ce_068bf76a-bfaa-435c-85ed-3d2bb2c4bb4f"),
    "air": ("market for transport, freight, aircraft, unspecified | GLO", 0.83159, "77d6623d-de4a-5ec0-a6c8-66821c61b08e_8795dc98-b6c7-4f09-be36-66739ea84900"),
}
LIBRARY_VERSION = 1

E = "ecoinvent"
I = "idemat"
# name, subtype, €/kg, source, id, factor name, factor (filled from factor DB), unit
MATERIALS = [
    ("Aluminium Knetlegierung (z. B. EN AW-7075/6082)", "Aluminum", 6.5, E, "7ac71fd7-a65b-5f2c-9289-7335f9945c11_fef44ccb-917e-4c8d-bb35-a1898827b659"),
    ("Aluminium AlMg3 (EN AW-5754)", "Aluminum", 5.0, E, "89aac91d-10df-5ca4-8625-b723a68432e1_e77d9460-e423-4e88-8c44-d1a4545b0b07"),
    ("Stahl niedriglegiert (z. B. 1.7225, 25CrMo4)", "Steel", 3.0, E, "46d1e548-981c-5bb2-8821-55fee9f66320_817c3650-4fed-4ef2-b9b6-404a198834e6"),
    ("Edelstahl 18/8 (1.4301)", "Steel", 5.5, E, "0faa7ecb-fef2-5117-8993-387c1898ffc8_c33b5236-001e-49b5-aa3d-810c0214f9ce"),
    ("Titan", "Other: Titanium", 35.0, E, "2f2c1954-3371-5611-a90a-764927c18146_a12a26ca-7adf-4ea0-83be-05fdc3c7fc33"),
    ("Kupfer", "Other: Copper", 9.0, E, "62b803ad-e3ff-516b-947d-f08eea52c702_fbb039f7-f9cc-46d2-b631-313ddb125c1a"),
    ("Kabel (unspezifiziert)", "Other: Cable", 12.0, E, "75c23ee4-af28-52b3-8058-5657fc54eaa3_8b988c18-f03b-46aa-83ae-d72d4639ff76"),
    ("Leiterplatte bestückt (SMD, bleifrei)", "Other: PCB", 400.0, E, "c283264e-70d9-5c1f-9b74-c664df498f4a_8598208b-dcea-4d29-8bdf-74958b7178c4"),
    ("Epoxidharz", "Other: Resin", 18.0, E, "ae4b1997-ed5a-5655-be0b-233ec8ddef4b_51c7e57a-00b7-4412-b56c-94c17b211ee7"),
    ("Glasfaser", "Other: GFK", 4.0, E, "1f08f4cd-0e79-51c6-a2c6-cb2bf52c621d_102d2161-b570-42cd-b646-1c44e47d23c5"),
    ("PETG / PET (3D-Druck)", "3D Print", 25.0, E, "ac7826c2-3d6b-5a88-a6c1-caf8dfabc8b6_d585421f-a3a1-45bc-bd94-188f65865b9c"),
    ("PLA (3D-Druck)", "3D Print", 22.0, E, "f5c17830-9d6c-5361-8c92-613cc19667a8_34a3b6f1-6004-4e47-a1d1-3a3f6372b167"),
    ("ABS", "Plastic", 6.0, E, "47820fee-578c-50cf-aa83-d38a99c1b8d3_71e296f1-2f6d-481a-87ed-e0eac085054d"),
    ("Polyamid PA66", "Plastic", 6.0, E, "f9b52ed2-c21b-59ee-b233-f588589a3b23_b167bcef-715e-4136-a743-2fae79a086d3"),
    ("Polycarbonat", "Plastic", 6.0, E, "1f6c63bf-7008-5600-bf9b-c258a2c3f2d3_e0d6f217-d1e3-4d5d-8b8a-b13c846d4ad6"),
    ("PMMA Platte", "Plastic", 9.0, E, "2d6e2113-e088-5028-84e0-e0b5bd55a869_f8257971-f691-4192-a882-9b923df961d8"),
    ("PU-Hartschaum", "Other: Polyurethan", 10.0, E, "981aeac9-fd27-5b40-9ad0-8f2d29a4f657_47e8f15f-6a0b-4ec5-be7d-8965ce014081"),
    ("Synthesekautschuk / Gummi", "Other: Rubber", 5.0, E, "d3a72512-d7a9-5c48-9480-39eac837d70c_0da5307e-df93-4bc2-b5bc-6cda3cb55e8c"),
    ("Silikon", "Other: Silicone", 12.0, E, "e8e60527-5c41-5b78-9fd2-814b72259e17_a8f9b840-05ff-4dad-b11e-dd4b1342655d"),
    ("Klebstoff für Metall (2K)", "2-component adhesive", 40.0, E, "efdbd165-72a7-57ba-b69f-c5b9ac1ec29f_fa11f755-b0fc-4b50-b3cc-6acde5908f28"),
    ("Vakuumfolie / LDPE-Folie", "Vacuum foil", 8.0, E, "0aff95db-45b1-54e1-a3ae-f9021924438c_3ce1a817-4ae8-4edc-bf8b-cb1b5d853410"),
    ("Carbonfaser (Gewebe/Prepreg, Faseranteil)", "Carbon Fiber, 1 Ply", 60.0, I, "A.060.01.102.230701 Carbon fibre"),
    ("CFK Laminat (fertig)", "Other: CFRP", 80.0, I, "A.130.09.101.230701 Carbon fiber-reinforced plastic"),
    ("Aramid (Kevlar)", "Aramid (Kevlar) Fiber", 70.0, I, "A.060.01.101.230701 Aramid st gr"),
    ("Aluminium 7075 (Idemat-Alternative)", "Other: EN AW-7075", 7.0, I, "A.100.28.113.230701 AlZnCuMg (7075)"),
]

CURRENCIES = [("USD", 0.86, "EZB Referenzkurs, Beispiel"), ("GBP", 1.14, "EZB Referenzkurs, Beispiel"), ("CHF", 1.07, "EZB Referenzkurs, Beispiel")]

SETTINGS = {
    "required_systems": "LV,FR",
    "grid_factor": "0.441",
    "grid_factor_id": "17946531-bbf2-55a9-a410-13ddfdb9c68c_d69294d7-8d64-4915-a896-9996a014c410",
    "grid_factor_name": "market for electricity, low voltage | DE (ecoinvent 3.9.1)",
    "transport_factor": "0.185",
    "transport_factor_id": "04ae5a4e-5376-572f-9b53-7048fa2f3200_c691b775-a65a-4b77-a588-c8c6cd01c725",
    "transport_factor_name": "market for transport, freight, lorry 16-32 metric ton, EURO6 | RER (ecoinvent 3.9.1)",
    "van_factor": "2.018",
    "van_factor_id": "7060ffd8-81f4-5dca-83c2-cb4bd0a77952_090f56b8-6a83-48c1-ae26-234d04771e53",
    "van_factor_name": "market group for transport, freight, light commercial vehicle | RER (ecoinvent 3.9.1)",
    "energy_price": "0.30",
    "oh_material_pct": "5",
    "oh_production_pct": "35",
    "oh_mgmt_pct": "7",
    "cost_model": "Kosten = Material (Masse × €/kg) + Prozesse (Zeit × Stundensatz) + Fastener + anteiliges Tooling + Overhead. Stundensätze enthalten Abschreibung, Wartung, Fläche und Energie (siehe Bibliothek). Keine Entwicklungsstunden und keine Investitionen in Gebäude (S 3.4.18).",
    "gwp_method": "Cradle-to-Gate nach S 3.4.22–3.4.25. Hauptquelle ecoinvent 3.9.1 cut-off, Methode IPCC 2021 GWP100 (AR6), biogenes CO2 = 0. Ersatzquelle Idemat 2025 (Spalte Carbon Footprint kgCO2e), nur wenn ecoinvent keinen passenden Datensatz hat. Prozessemissionen = Maschinenleistung × Zeit × Strommix DE. Transporte als tkm × Faktor. Bought Parts ohne CO2e, nur Fastener (S 3.4.11).",
}


def seed_project(con, pid, fac):
    for name, kind, params, notes in RATES:
        rate, kw = calc.rate_from_params(kind, params)
        con.execute("INSERT INTO rates(project_id,name,kind,params,cost_per_h,power_kw,notes) VALUES (?,?,?,?,?,?,?)",
                    (pid, name, kind, json.dumps(params), rate, kw, notes))
    for name, sub, price, src, fid in MATERIALS:
        fname, factor, unit = fid, None, "kg"
        if fac is not None:
            if src == E:
                r = fac.execute("SELECT name, location, gwp, unit FROM ecoinvent WHERE id=?", (fid,)).fetchone()
                if r:
                    fname, factor, unit = f"{r['name']} | {r['location']}", r["gwp"], r["unit"]
            else:
                r = fac.execute("SELECT name, gwp, unit FROM idemat WHERE id=?", (fid,)).fetchone()
                if r:
                    fname, factor, unit = r["name"], r["gwp"], r["unit"]
        con.execute("INSERT INTO materials(project_id,name,subtype,price_per_kg,factor_source,factor_id,factor_name,factor,factor_unit,notes) VALUES (?,?,?,?,?,?,?,?,?,?)",
                    (pid, name, sub, price, src, fid, fname, factor, unit, "Preis: " + EX))
    for code, rate, src in CURRENCIES:
        con.execute("INSERT INTO currencies(project_id,code,rate_to_eur,source,date) VALUES (?,?,?,?,date('now'))", (pid, code, rate, src))
    seed_chains(con, pid)
    for k, v in SETTINGS.items():
        con.execute("INSERT OR REPLACE INTO settings(project_id,key,value) VALUES (?,?,?)", (pid, k, v))
    upgrade_library(con, pid)


def upgrade_library(con, pid):
    """Add library items that came later (labour tiers, extra machines and processes, transport modes). Never touches existing items."""
    r = con.execute("SELECT value FROM settings WHERE project_id=? AND key='library_version'", (pid,)).fetchone()
    if r and int(r["value"] or 0) >= LIBRARY_VERSION:
        return 0
    n = 0
    have = {x["name"] for x in con.execute("SELECT name FROM rates WHERE project_id=?", (pid,))}
    for name, kind, params, notes in NEW_RATES:
        if name in have:
            continue
        rate, kw = calc.rate_from_params(kind, params)
        con.execute("INSERT INTO rates(project_id,name,kind,params,cost_per_h,power_kw,notes) VALUES (?,?,?,?,?,?,?)", (pid, name, kind, json.dumps(params), rate, kw, notes))
        n += 1
    have = {x["name"] for x in con.execute("SELECT name FROM chains WHERE project_id=?", (pid,))}
    for ch in NEW_CHAINS:
        if ch["name"] not in have:
            con.execute("INSERT INTO chains(project_id,name,tech,params,steps,notes) VALUES (?,?,?,?,?,?)", (pid, ch["name"], ch["tech"], json.dumps(ch["params"]), json.dumps(ch["steps"]), ""))
            n += 1
    for key, (fname, fval, fid) in NEW_FACTORS.items():
        if not con.execute("SELECT 1 FROM settings WHERE project_id=? AND key=?", (pid, key + "_factor")).fetchone():
            for k, v in ((key + "_factor", str(fval)), (key + "_factor_id", fid), (key + "_factor_name", fname + " (ecoinvent 3.9.1)")):
                con.execute("INSERT OR REPLACE INTO settings(project_id,key,value) VALUES (?,?,?)", (pid, k, v))
    for k, v in (("oh_material_pct", "5"), ("oh_production_pct", "35"), ("oh_mgmt_pct", "7")):
        if not con.execute("SELECT 1 FROM settings WHERE project_id=? AND key=?", (pid, k)).fetchone():
            con.execute("INSERT INTO settings(project_id,key,value) VALUES (?,?,?)", (pid, k, v))
    con.execute("INSERT OR REPLACE INTO settings(project_id,key,value) VALUES (?,?,?)", (pid, "library_version", str(LIBRARY_VERSION)))
    return n


def seed_chains(con, pid):
    for ch in CHAINS:
        con.execute("INSERT INTO chains(project_id,name,tech,params,steps,notes) VALUES (?,?,?,?,?,?)",
                    (pid, ch["name"], ch["tech"], json.dumps(ch["params"]), json.dumps(ch["steps"]), ""))
    con.execute("INSERT OR REPLACE INTO settings(project_id,key,value) VALUES (?,?,?)", (pid, "chains_seeded", "1"))
    con.execute("INSERT OR REPLACE INTO settings(project_id,key,value) VALUES (?,?,?)", (pid, "chains_version", str(CHAINS_VERSION)))


def upgrade_chains(con, pid):
    """Bring standard chains to the current version. Chains the team edited stay untouched."""
    import os
    r = con.execute("SELECT value FROM settings WHERE project_id=? AND key='chains_version'", (pid,)).fetchone()
    if r and int(r["value"] or 0) >= CHAINS_VERSION:
        return 0
    v1 = {c["name"]: c for c in json.load(open(os.path.join(os.path.dirname(__file__), "chains_v1.json"), encoding="utf-8"))}
    cur = {c["name"]: c for c in CHAINS}
    n = 0
    for row in con.execute("SELECT * FROM chains WHERE project_id=?", (pid,)).fetchall():
        old = v1.get(row["name"])
        if old and row["name"] in cur and json.loads(row["steps"] or "[]") == old["steps"] and json.loads(row["params"] or "[]") == old["params"] and cur[row["name"]] != old:
            con.execute("UPDATE chains SET params=?, steps=? WHERE id=?", (json.dumps(cur[row["name"]]["params"]), json.dumps(cur[row["name"]]["steps"]), row["id"]))
            n += 1
    con.execute("INSERT OR REPLACE INTO settings(project_id,key,value) VALUES (?,?,?)", (pid, "chains_version", str(CHAINS_VERSION)))
    return n
