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
    kw = f(p.get("power_kw"))
    eprice = f(p.get("energy_price"))
    operator = f(p.get("operator_rate"))
    rate = invest / years / hours + invest * maint / 100.0 / hours + space / hours + kw * eprice + operator
    return round(rate, 4), kw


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
        factor = f(p.get("factor")) if veh == "custom" else f(settings.get("van_factor" if veh == "van" else "transport_factor"))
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


def totals(subs, part_qty):
    cost = sum(f(s["quantity"]) * f(s["costs"]) for s in subs if not s.get("pending_delete"))
    em = sum(f(s["quantity"]) * f(s["emissions"]) for s in subs if not s.get("pending_delete"))
    q = f(part_qty, 1)
    return {"cost_unit": cost, "em_unit": em, "cost": cost * q, "em": em * q}


SPONSORED = re.compile(r"sponsor|gespons|kostenlos|umsonst|geschenkt|gratis|\bfree\b|carry ?over|vorjahr|übernommen|uebernommen|\bvorhanden\b|\bdonat", re.I)
IMPERIAL = re.compile(r"(\b\d+(\.\d+)?\s?(in|inch|lbs?|ft|oz)\b|\d\"|\bAWG\b|\bUNC\b|\bUNF\b)", re.I)
FOREIGN_CUR = re.compile(r"(\$|USD|£|GBP|CHF|CNY|¥)")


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
