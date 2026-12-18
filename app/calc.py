"""Cost / emission formulas, rate calculations and rule checks (FS Rules 2027, S 3)."""
import re

TYPES = {"m": "Material", "p": "Process", "f": "Fastener", "t": "Tooling", "o": "Overhead"}

SYSTEMS = {
    "AT": "Autonomous System",
    "BR": "Brake System",
    "FR": "Chassis and Body",
    "DT": "Drivetrain",
    "ET": "Engine and Tractive System",
    "LV": "Grounded Low Voltage System",
    "MS": "Miscellaneous, Fit and Finish",
    "ST": "Steering System",
    "SU": "Suspension System",
    "WT": "Wheels, Wheel Bearings and Tires",
}
# S 3.4.6: required for 2027
REQUIRED_2027 = ["LV", "FR"]


def f(v, d=0.0):
    try:
        if v is None or v == "":
            return d
        return float(v)
    except (TypeError, ValueError):
        return d


def is_bought_material(sub):
    st = (sub.get("subtype") or "").lower()
    return sub.get("type") == "m" and st.startswith("bought part")


def apply_calc(sub, part):
    """Recompute costs / emissions of a subpart from its calculator inputs.
    Returns (costs, emissions) per unit of subpart quantity."""
    c = sub.get("calc") or {}
    mode = c.get("mode") or "manual"
    costs, em = f(sub.get("costs")), f(sub.get("emissions"))
    if mode == "material":
        mass = f(c.get("mass"))
        costs = mass * f(c.get("price"))
        em = mass * f(c.get("factor"))
    elif mode == "process":
        h = f(c.get("hours"))
        costs = h * f(c.get("rate"))
        ds = f(c.get("ds_amount")) * f(c.get("ds_factor"))  # e.g. weld length x dataset per metre
        em = ds if c.get("ds_only") else h * f(c.get("power_kw")) * f(c.get("grid")) + ds
    elif mode == "factor":
        a = f(c.get("amount"))
        costs = a * f(c.get("price"))
        em = a * f(c.get("factor"))
    elif mode == "transport":
        costs = f(c.get("price"))
        em = f(c.get("mass")) / 1000.0 * f(c.get("distance")) * f(c.get("factor"))
    elif mode == "tooling":
        n = max(f(c.get("parts"), 1), 1)
        costs = f(c.get("tool_cost")) / n
        em = f(c.get("tool_emissions")) / n
    elif mode == "shared":
        a = f(c.get("amount"), 1)
        costs = a * f(c.get("cost_per_unit"))
        em = a * f(c.get("em_per_unit"))
    elif mode == "surcharge":
        pass  # refreshed from the other lines of the part (server._refresh_surcharges)
    elif mode == "currency":
        costs = f(c.get("amount")) * f(c.get("rate"), 1)
    # S 3.4.9 / 3.4.11: the bought part itself carries no CO2e
    if is_bought_material(sub) or (part and part.get("makebuy") == "b" and sub.get("type") == "m"):
        em = 0.0
    return round(costs, 6), round(em, 8)


def rate_from_params(kind, p):
    """S 3.4.21: machine hourly rates and wages must be shown."""
    p = p or {}
    if kind == "labor":
        # wage + employer social contributions + training/admin, divided by the productive share of
        # paid time (rule of thumb ~75 %, about 1,600 productive h/year), plus overheads.
        wage = f(p.get("wage"))
        social = f(p.get("social_pct"))
        training = f(p.get("training_pct"))
        prod = max(f(p.get("productivity_pct"), 100), 1) / 100.0
        oh = f(p.get("overhead_pct"))
        return round(wage * (1 + (social + training) / 100.0) / prod * (1 + oh / 100.0), 4), 0.0
    invest = f(p.get("invest"))
    years = max(f(p.get("years"), 1), 0.01)
    hours = max(f(p.get("hours_per_year"), 1), 0.01)
    maint = f(p.get("maintenance_pct"))
    space = f(p.get("space_cost_year"))
    tool = f(p.get("tool_cost_year"))
    # FSG best practice: financing interest on half of the machine cost (average capital tied up over the depreciation)
    interest = f(p.get("interest_pct"))
    kw = f(p.get("power_kw"))
    load = max(f(p.get("load_pct"), 100), 0.0) / 100.0  # mean share of the rated power actually drawn
    kw = kw * load
    eprice = f(p.get("energy_price"))
    operator = f(p.get("operator_rate"))
    rate = invest / years / hours + invest * maint / 100.0 / hours + space / hours + tool / hours + invest * 0.5 * interest / 100.0 / hours + kw * eprice + operator
    return round(rate, 4), kw


# transport modes: setting key of the emission factor (kg CO2e per tonne-km) and a fallback (ecoinvent 3.9.1 market groups)
VEHICLE_KEYS = {"van": "van_factor", "lorry": "transport_factor", "rail": "rail_factor", "ship": "ship_factor", "air": "air_factor"}
VEHICLE_DEFAULTS = {"rail_factor": 0.04598, "ship_factor": 0.05018, "air_factor": 0.83159}

OVERHEAD_KINDS = {
    "transport": "Other: Transportation", "storage": "Other: Storage", "packaging": "Other: Packaging",
    "testing": "Other: Quality Inspection", "energy": "Other: Workshop Energy", "disposal": "Other: Waste Disposal",
    "other": "Other: Overhead",
}


def overhead_from_params(kind, p, settings):
    """Shared overhead item -> (cost per unit, CO2e per unit, unit). Shows its working in the library."""
    p = p or {}
    if kind == "transport":
        km = f(p.get("distance_km")) * (2 if p.get("roundtrip") else 1)
        veh = p.get("vehicle") or "lorry"
        if veh == "custom":
            factor = f(p.get("factor"))
        else:
            key = VEHICLE_KEYS.get(veh, "transport_factor")
            factor = f(settings.get(key), VEHICLE_DEFAULTS.get(key, 0.0))
        load = max(f(p.get("load_kg"), 1), 0.001)
        cost = f(p.get("trip_cost")) / load
        return round(cost, 6), round(km / 1000.0 * factor, 8), "kg"
    if kind == "storage":
        parts = max(f(p.get("parts"), 1), 1)
        months = f(p.get("months"), 1)
        share = f(p.get("share_pct"), 100) / 100.0
        cost = f(p.get("rent_month")) * months * share / parts
        em = f(p.get("kwh_month")) * months * share * f(settings.get("grid_factor")) / parts
        return round(cost, 6), round(em, 8), "Part"
    return round(f(p.get("cost_per_unit")), 6), round(f(p.get("em_per_unit")), 8), (p.get("unit") or "Part")


SURCHARGE_LAYERS = [("material", "Materialgemeinkosten"), ("production", "Produktionsgemeinkosten"), ("mgmt", "Verwaltung und Vertrieb")]
SURCHARGE_DEFAULTS = {"material": 5.0, "production": 35.0, "mgmt": 7.0}  # FSG best practice example values


def surcharge_pcts(settings):
    return {k: f((settings or {}).get(f"oh_{k}_pct"), SURCHARGE_DEFAULTS[k]) for k in SURCHARGE_DEFAULTS}


def surcharge_costs(subs, pcts):
    """Full absorption costing per part unit: material overhead on material and fasteners, production overhead on
    machine and labour cost, management and distribution overhead on everything incl. the first two."""
    live = [s for s in subs if not s.get("pending_delete") and (s.get("calc") or {}).get("mode") != "surcharge"]
    base = {t: sum(f(s["quantity"]) * f(s["costs"]) for s in live if s["type"] in t) for t in ("mf", "p", "to")}
    mat = base["mf"] * pcts["material"] / 100.0
    prod = base["p"] * pcts["production"] / 100.0
    mg = (base["mf"] + base["p"] + base["to"] + mat + prod) * pcts["mgmt"] / 100.0
    return {"material": round(mat, 6), "production": round(prod, 6), "mgmt": round(mg, 6)}


def totals(subs, part_qty):
    cost = sum(f(s["quantity"]) * f(s["costs"]) for s in subs if not s.get("pending_delete"))
    em = sum(f(s["quantity"]) * f(s["emissions"]) for s in subs if not s.get("pending_delete"))
    q = f(part_qty, 1)
    return {"cost_unit": cost, "em_unit": em, "cost": cost * q, "em": em * q}


SPONSORED = re.compile(r"sponsor|gespons|kostenlos|umsonst|geschenkt|gratis|\bfree\b|carry ?over|vorjahr|übernommen|uebernommen|\bvorhanden\b|\bdonat", re.I)
IMPERIAL = re.compile(r"(\b\d+(\.\d+)?\s?(in|inch|lbs?|ft|oz)\b|\d\"|\bAWG\b|\bUNC\b|\bUNF\b)", re.I)
FOREIGN_CUR = re.compile(r"(\$|USD|£|GBP|CHF|CNY|¥)")


ASSEMBLY_RE = re.compile(r"assembl|assemble|montage|mount|einbau", re.I)
SETUP_RE = re.compile(r"r[üu]st|einspann|aufspann|spann|setup|clamp|nullpunkt|zero point|bed setup", re.I)
DEBURR_RE = re.compile(r"entgrat|reinig|deburr|clean|nacharbeit|post-?proc|support|schleif|grind", re.I)
QUALITY_RE = re.compile(r"pr[üu]f|qualit|inspect|ma[ßs]kontroll|measure|check|messen", re.I)
MACHINE_RE = re.compile(r"fr[äa]s|mill|dreh|turn|schwei|weld|druck|print|laser|wasserstrahl|waterjet|autoklav|autoclave|reflow|cnc|machin|bearbeit", re.I)


# reference ranges per process and part (Explanation File 2026, A.4 and B.2): (pattern, name, cost EUR incl. production overhead, kg CO2e)
PROCESS_RANGES = [
    (re.compile(r"sls", re.I), "SLS-Druck", (164, 761), (1.5, 38)),
    (re.compile(r"\bsla\b", re.I), "SLA-Druck", (164, 761), (0.02, 0.3)),
    (re.compile(r"5-?achs|5-?axis|5 axis", re.I), "5-Achs-Fräsen", (196, 692), (6, 45)),
    (re.compile(r"fr[äa]s|mill", re.I), "3-Achs-Fräsen", (60, 211), (1.5, 9)),
    (re.compile(r"fdm|3d.?druck|3d print", re.I), "FDM-Druck", (21, 68), (0.25, 3.2)),
    (re.compile(r"autoklav|autoclave", re.I), "Autoklav", (234, 643), (11, 91)),
    (re.compile(r"laminat|infus|layup", re.I), "Handlaminieren", (52, 244), (0, 18)),
    (re.compile(r"reflow|pcb", re.I), "PCB-Reflow", (18, 79), (0.75, 3.3)),
    (re.compile(r"wasserstrahl|waterjet", re.I), "Wasserstrahlschneiden", (39, 173), (3.75, 57)),
    (re.compile(r"laser", re.I), "Laserschneiden", (24, 81), (0.3, 5.7)),
    (re.compile(r"dreh|turn", re.I), "Drehen", (31, 111), (0.75, 12)),
    (re.compile(r"schwei|weld", re.I), "Schweißen", (34, 134), (0.4, 2.3)),
    (re.compile(r"pulver|powder|anodi|elox", re.I), "Pulverbeschichten/Eloxieren", (75, 192), (1.6, 11.8)),
    (re.compile(r"w[äa]rmebehandl|auslager|heat treat|temper", re.I), "Wärmebehandlung", (46, 198), (3.8, 45.6)),
]


def _stext(s):
    return " ".join(str(s.get(k) or "") for k in ("subtype", "comments"))


def check_systems(parts, by_part, amap, required):
    """System-level best practice: the assembly of all subcomponents into the system must be shown (FSG good practices)."""
    out = []
    first = {}
    has_asm = {}
    for p in parts:
        if p.get("pending_delete"):
            continue
        a = amap.get(p["assembly_id"]) or {}
        code = a.get("system")
        if code not in required:
            continue
        first.setdefault(code, (p, a))
        subs = [s for s in by_part.get(p["id"], []) if not s.get("pending_delete")]
        if any(s["type"] == "p" and ASSEMBLY_RE.search(_stext(s)) for s in subs):
            has_asm[code] = True
    for code, (p, a) in first.items():
        if not has_asm.get(code):
            out.append({"severity": "warn", "rule": "Best Practice", "message": f"System {code}: Kein Montage-Prozess im ganzen System. Die Endmontage aller Teile zum System gehört an den Anfang oder das Ende des Systems.",
                        "part_id": p["id"], "subpart_id": None, "part_no": p.get("part_no") or "neu", "part": p.get("part"), "system": code, "assembly": a.get("assembly")})
    return out


def check_part(part, subs, asm):
    """Return list of findings for one part. severity: error | warn | info."""
    out = []
    live = [s for s in subs if not s.get("pending_delete")]

    def add(sev, rule, msg, sub=None):
        out.append({
            "severity": sev, "rule": rule, "message": msg,
            "part_id": part["id"], "subpart_id": sub["id"] if sub else None,
            "part_no": part.get("part_no") or "neu", "part": part.get("part"),
            "system": asm.get("system") if asm else None,
            "assembly": asm.get("assembly") if asm else None,
        })

    types = {s["type"] for s in live}
    mb = part.get("makebuy")
    if not live:
        add("error", "S 3.4.3", "Part hat keine Subparts (Material, Prozess, …). Es fehlt im CCBOM komplett.")
    if not (part.get("part") or "").strip():
        add("error", "S 3.4.7", "Part hat keinen Namen.")
    if not live:
        return out
    if mb == "b":
        if "m" not in types:
            add("warn", "S 3.4.8", "Bought Part ohne Material-Zeile (Bought Part als Material eintragen).")
        if not any(f(s["costs"]) > 0 for s in live if s["type"] == "m"):
            add("error", "S 3.4.2", "Bought Part ohne Kosten.")
        for s in live:
            if s["type"] == "m" and f(s["emissions"]) > 0:
                add("warn", "S 3.4.11", "Bought Part mit CO2e auf der Material-Zeile. Nur Fastener zählen.", s)
    if mb == "m":
        if "m" not in types:
            add("error", "S 3.4.3", "Made Part ohne Material.")
        if "p" not in types:
            add("error", "S 3.4.2", "Made Part ohne Prozess (Fertigung und Montage fehlen).")
        em = sum(f(s["quantity"]) * f(s["emissions"]) for s in live)
        if live and em <= 0:
            add("error", "S 3.4.2", "Made Part ohne CO2e. Material und Prozesse brauchen Emissionen.")
        if not any("transport" in (s.get("subtype") or "").lower() or (s.get("calc") or {}).get("mode") == "transport" for s in live):
            add("info", "S 3.4.24", "Kein Transport erfasst. Transporte zwischen den Schritten gehören in den Carbon Footprint.")
        n_proc = sum(1 for s in live if s["type"] == "p")
        if n_proc == 1:
            add("warn", "S 3.4.16", "Prozess nur als ein Schritt erfasst. Die FSG erwartet die einzelnen Schritte (Vorbereitung, Rüsten, Bearbeitung, Nacharbeit, Prüfung, Montage). Prozesskette anwenden.")
        if not any(s["type"] == "p" and re.search(r"assembl|montage|assemble|mount", (s.get("subtype") or "") + " " + (s.get("comments") or ""), re.I) for s in live):
            add("info", "S 3.4.2", "Kein Montage-Prozess. Die Montage am Fahrzeug gehört dazu.")
    # --- FSG best practice (DBOM/CBOM): steps, rates and duplicates
    seen_rows = {}
    for s in live:
        key = (s["type"], s.get("subtype"), s.get("comments"), f(s["quantity"]), f(s["costs"]), f(s["emissions"]))
        seen_rows.setdefault(key, []).append(s)
    for rows_ in seen_rows.values():
        if len(rows_) > 1:
            add("warn", "Daten", f"Doppelte Zeile ({len(rows_)}× identisch): {rows_[0].get('subtype') or TYPES.get(rows_[0]['type'])}. Kosten und CO2e würden mehrfach zählen.", rows_[1])
    if mb == "m":
        procs = [s for s in live if s["type"] == "p"]
        if procs:
            texts = [_stext(s) for s in procs]
            missing = [lbl for lbl, rx in (("Rüsten/Einspannen", SETUP_RE), ("Entgraten/Reinigen/Nacharbeit", DEBURR_RE), ("Qualitätsprüfung", QUALITY_RE)) if not any(rx.search(t) for t in texts)]
            if missing:
                add("warn", "Best Practice", "DBOM nicht detailliert genug, es fehlt: " + ", ".join(missing) + ".")
            kinds = [(s.get("calc") or {}).get("kind") for s in procs]
            if procs and all(k == "labor" for k in kinds) and any(MACHINE_RE.search(t) for t in texts):
                add("warn", "S 3.4.21", "Maschinenprozess nur mit Lohn gerechnet. Der Maschinenstundensatz fehlt (Zeit × Lohn und Zeit × Maschine getrennt zeigen).")
            if "machine" in kinds and "labor" not in kinds and all(k in ("machine", "service", None) for k in kinds):
                add("info", "S 3.4.21", "Maschinenzeit ohne Lohnzeile. Bediener und Programmierung auch ansetzen.")
        fams = {}
        for s in procs:
            for rx, nm, cr, er in PROCESS_RANGES:
                if rx.search(_stext(s)):
                    fams[nm] = (cr, er)
                    break
        if len(fams) == 1:
            nm, (cr, er) = next(iter(fams.items()))
            cp = sum(f(s["quantity"]) * f(s["costs"]) for s in procs)
            ep = sum(f(s["quantity"]) * f(s["emissions"]) for s in procs)
            if cp > 3 * cr[1] or (0 < cp < 0.3 * cr[0]):
                add("info", "Plausibilität", f"Prozesskosten {cp:,.0f} € liegen weit außerhalb der Spanne {cr[0]}–{cr[1]} € für {nm} (Richtwert Explanation File 2026).".replace(",", "."))
            if er[1] > 0 and ep > 3 * er[1]:
                add("info", "Plausibilität", f"Prozess-CO2e {ep:,.1f} kg liegt weit über der Spanne {er[0]}–{er[1]} kg für {nm}. Nennleistung statt mittlerer Auslastung gerechnet?".replace(",", "."))
        if part.get("has_files") is False:
            add("info", "S 3.6.1", "Make-Part ohne Zeichnung oder Bild im Supporting Material File.")
    for s in live:
        txt0 = " ".join(str(s.get(k) or "") for k in ("comments", "comments_costs"))
        if f(s["costs"]) <= 0 and SPONSORED.search(txt0 + " " + (part.get("comments") or "")):
            add("error", "S 3.4.18", "Gesponsert, kostenlos oder aus dem Vorjahr übernommen, aber mit 0 € erfasst. Auch solche Teile und studentische Arbeit müssen zu realen Industriekosten angesetzt werden.", s)
            continue
        if f(s["costs"]) <= 0 and s["type"] in ("m", "p", "f"):
            add("warn", "S 3.4.2", f"{TYPES.get(s['type'], s['type'])} ohne Kosten: {s.get('subtype') or '–'}.", s)
        if 0 < f(s["costs"]) < 0.005:
            add("warn", "Upload", "Stückkosten unter 0,005 € werden beim Upload auf 0,00 gerundet. Menge zusammenfassen.", s)
        if s["type"] == "f" and f(s["emissions"]) <= 0:
            add("warn", "S 3.4.11", f"Fastener ohne CO2e: {s.get('comments') or s.get('subtype')}.", s)
        if s["type"] in ("p",) and mb == "m" and f(s["emissions"]) <= 0 and (s.get("calc") or {}).get("kind") != "labor" and not re.search(r"assembl|clean|adjust|program|prepar|cut \(sc|manual|hand", (s.get("subtype") or ""), re.I):
            add("info", "S 3.4.22", f"Prozess ohne CO2e: {s.get('subtype')}. Maschinenenergie berücksichtigen.", s)
        txt = " ".join(str(s.get(k) or "") for k in ("comments", "comments_costs", "comments_emissions"))
        if IMPERIAL.search(txt):
            add("warn", "S 3.4.17", "Nicht-metrische Einheit im Kommentar. Nur metrische Einheiten verwenden.", s)
        if FOREIGN_CUR.search(txt):
            add("info", "S 3.4.19", "Fremdwährung erwähnt. Kosten in EUR und Wechselkurs in der Bibliothek angeben.", s)
        c = s.get("calc") or {}
        if c.get("factor_source") == "idemat":
            add("info", "Daten", "Idemat-Faktor genutzt. ecoinvent ist die Hauptquelle; prüfen, ob es einen passenden Datensatz gibt.", s)
    # The competition website keeps at most 25 characters of a part name and 40 of a comment.
    if len(part.get("part") or "") > 25:
        add("warn", "Upload", "Part-Name ist länger als 25 Zeichen und wird beim Upload abgeschnitten.")
    if len(part.get("comments") or "") > 40:
        add("warn", "Upload", "Part-Kommentar ist länger als 40 Zeichen und wird beim Upload abgeschnitten.")
    for s in live:
        if any(len(s.get(k) or "") > 40 for k in ("comments", "comments_costs", "comments_emissions")):
            add("info", "Upload", "Kommentar länger als 40 Zeichen, die Website schneidet den Rest ab.", s)
    if IMPERIAL.search(part.get("comments") or ""):
        add("warn", "S 3.4.17", "Nicht-metrische Einheit im Part-Kommentar.")
    if f(part.get("quantity")) <= 0:
        add("error", "S 3.4.4", "Menge ist 0.")
    return out
