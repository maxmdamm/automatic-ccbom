"""Standard process chains: every manufacturing technology as its own sequence of steps.

FSG feedback: each machine process must be broken into its individual steps (preparation, setup,
machining, post-processing, inspection, assembly). These are the team's starting templates; they are
editable per CCBOM in the library.

Step fields
  name      shown as comment of the line (max. 40 characters on the website)
  subtype   process subtype on the competition website
  kind      labor   = time x wage rate, no CO2e
            machine = time x machine rate, CO2e = power x time x electricity mix
            service = bought service: amount x unit price, CO2e from a dataset
  rate      name of the library rate to use (looked up by name when applied)
  hours     number or formula using the chain inputs, e.g. "print_h" or "n_comp*10/3600"
  ds        optional dataset {source, id, name, factor, unit}; ds_amount = formula for its quantity
  ds_only   machine step whose CO2e comes from the dataset only (avoids double counting electricity)
  amount / price   for service steps (formulas)

Design work in CAD is excluded (S 3.4.18). The first step is preparing manufacturing data
(STL export, orientation, CAM program), which is part of manufacturing.
"""

L = "Werkstatt-Arbeitsstunde (Student)"
F = "Facharbeiter CNC"

DS_ANODISE = {"source": "ecoinvent", "id": "bd9745ab-c9cc-52b4-a10b-116a220569b2_a399e4d1-d876-4cb0-81c2-7682a5c9e274",
              "name": "market for anodising, aluminium sheet | GLO", "factor": 4.9729, "unit": "m2"}
DS_POWDER = {"source": "ecoinvent", "id": "eab4236b-7593-5daf-bb59-6cbad80bf8d2_d187adaf-a08d-4f75-a1ba-bb46c4597f45",
             "name": "market for powder coat, steel | GLO", "factor": 3.4333, "unit": "m2"}
DS_TIG_AL = {"source": "idemat", "id": "D.100.01.114.230701 MIG-arc welding Al 4", "name": "MIG-arc welding Al 4", "factor": 0.6435, "unit": "m"}
DS_MAG_ST = {"source": "idemat", "id": "D.090.01.103.230701 welding steel arc (MAG) 0.0536 kg electrode",
             "name": "welding steel arc (MAG) 0.0536 kg electrode", "factor": 0.226, "unit": "m"}


def lab(name, subtype, hours, rate=L):
    return {"name": name, "subtype": subtype, "kind": "labor", "rate": rate, "hours": str(hours)}


def mach(name, subtype, rate, hours, **kw):
    d = {"name": name, "subtype": subtype, "kind": "machine", "rate": rate, "hours": str(hours)}
    d.update(kw)
    return d


def svc(name, subtype, amount, price, ds):
    return {"name": name, "subtype": subtype, "kind": "service", "amount": amount, "price": price, "ds": ds}


ASSEMBLE = lab("Montage am Fahrzeug", "Assemble", 0.1)
INSPECT = lab("Prüfen / Maßkontrolle", "Other: Inspection", 0.1)

CHAINS = [
    {"name": "FDM-3D-Druck", "tech": "additive",
     "params": [{"key": "print_h", "label": "Druckzeit h (aus dem Slicer)", "default": 3}],
     "steps": [lab("Fertigungsdaten vorbereiten (STL)", "Preparing", 0.25), lab("Slicen", "Other: Slicing", 0.25),
               lab("Drucker rüsten (Bett, Filament)", "Other: Bed setup", 0.25), mach("Drucken", "Other: 3D Printed", "FDM-3D-Drucker", "print_h"),
               lab("Stützstruktur entfernen, nacharbeiten", "Other: Post-processing", 0.5), INSPECT, ASSEMBLE]},
    {"name": "CNC-Fräsen (3-Achs)", "tech": "machining",
     "params": [{"key": "mill_h", "label": "Fräszeit h (CAM-Simulation)", "default": 1}, {"key": "setups", "label": "Aufspannungen", "default": 2}],
     "steps": [lab("CAM-Programmierung", "Programming", 0.5, F), lab("Rohteil sägen", "Cutting (Manual)", 0.1),
               lab("Maschine rüsten, spannen", "Machining setup", "0.25*setups", F), mach("Fräsen", "Machining", "CNC-Fräse 3-Achs", "mill_h"),
               lab("Entgraten, reinigen", "Other: Deburring", 0.2), INSPECT, ASSEMBLE]},
    {"name": "CNC-Fräsen (5-Achs)", "tech": "machining",
     "params": [{"key": "mill_h", "label": "Fräszeit h (CAM-Simulation)", "default": 1.5}],
     "steps": [lab("CAM-Programmierung 5-Achs", "Programming", 1.0, F), lab("Rohteil sägen", "Cutting (Manual)", 0.1),
               lab("Maschine rüsten, spannen", "Machining setup", 0.4, F), mach("Fräsen 5-Achs", "Machining", "CNC-Fräse 5-Achs", "mill_h"),
               lab("Entgraten, reinigen", "Other: Deburring", 0.2), INSPECT, ASSEMBLE]},
    {"name": "CNC-Drehen", "tech": "machining",
     "params": [{"key": "turn_h", "label": "Drehzeit h", "default": 0.5}],
     "steps": [lab("CAM-Programmierung", "Programming", 0.3, F), lab("Rohteil sägen", "Cutting (Manual)", 0.1),
               lab("Maschine rüsten, Werkzeuge einmessen", "Machining setup", 0.3, F), mach("Drehen", "Other: Turning", "CNC-Drehmaschine", "turn_h"),
               lab("Entgraten", "Other: Deburring", 0.1), INSPECT, ASSEMBLE]},
    {"name": "Laserschneiden", "tech": "cutting",
     "params": [{"key": "laser_h", "label": "Schneidzeit h", "default": 0.05}],
     "steps": [lab("Schneiddaten (DXF) vorbereiten, nesten", "Preparing", 0.2), lab("Laser rüsten, Blech einlegen", "Machining setup", 0.15),
               mach("Laserschneiden", "Laser Cut", "Laserschneidanlage (Faser)", "laser_h"), lab("Entgraten", "Other: Deburring", 0.1), INSPECT, ASSEMBLE]},
    {"name": "Wasserstrahlschneiden", "tech": "cutting",
     "params": [{"key": "jet_h", "label": "Schneidzeit h", "default": 0.2}],
     "steps": [lab("Schneiddaten (DXF) vorbereiten, nesten", "Preparing", 0.2), lab("Anlage rüsten, Platte fixieren", "Machining setup", 0.2),
               mach("Wasserstrahlschneiden", "Waterjet Cut", "Wasserstrahlschneidanlage", "jet_h"), lab("Entgraten, trocknen", "Other: Deburring", 0.15), INSPECT, ASSEMBLE]},
    {"name": "Abkanten (Blech)", "tech": "forming",
     "params": [{"key": "bends", "label": "Anzahl Biegungen", "default": 4}],
     "steps": [lab("Biegefolge planen, Anschlag einrichten", "Machining setup", 0.2, F), lab("Abkanten", "Bending", "bends*0.03", F), INSPECT, ASSEMBLE]},
    {"name": "WIG-Schweißen (Alu)", "tech": "joining",
     "params": [{"key": "weld_m", "label": "Nahtlänge m", "default": 0.5}, {"key": "weld_h", "label": "Schweißzeit h", "default": 0.5}],
     "steps": [lab("Nahtvorbereitung (anfasen, reinigen)", "Preparing", 0.2), lab("In Vorrichtung heften", "Other: Tack welding", 0.2, F),
               mach("WIG-Schweißen", "Weld", "WIG-Schweißgerät", "weld_h", ds=DS_TIG_AL, ds_amount="weld_m", ds_only=True),
               lab("Richten, Nacharbeit", "Other: Post-processing", 0.3, F), lab("Sicht- und Rissprüfung", "Other: Inspection", 0.2), ASSEMBLE]},
    {"name": "WIG/MAG-Schweißen (Stahl)", "tech": "joining",
     "params": [{"key": "weld_m", "label": "Nahtlänge m", "default": 1.0}, {"key": "weld_h", "label": "Schweißzeit h", "default": 0.6}],
     "steps": [lab("Rohre ablängen, Fischmaul fräsen", "Preparing", 0.4, F), lab("In Rahmenlehre heften", "Other: Tack welding", 0.3, F),
               mach("Schweißen", "Weld", "WIG-Schweißgerät", "weld_h", ds=DS_MAG_ST, ds_amount="weld_m", ds_only=True),
               lab("Richten, Nacharbeit", "Other: Post-processing", 0.3, F), lab("Sicht- und Rissprüfung", "Other: Inspection", 0.2), ASSEMBLE]},
    {"name": "CFK-Prepreg (Autoklav)", "tech": "composite",
     "params": [{"key": "layup_h", "label": "Laminierzeit h", "default": 2}, {"key": "cure_h", "label": "Autoklav-Zyklus h", "default": 4}],
     "steps": [lab("Zuschnitt plotten / schneiden", "Cut (scissors, knife)", 0.5), lab("Form reinigen, Trennmittel", "Preparing", 0.3),
               lab("Laminieren", "Lamination", "layup_h"), lab("Vakuumaufbau", "Other: Vacuum bagging", 0.5),
               mach("Autoklav-Zyklus", "Other: Autoclave", "Autoklav", "cure_h"), lab("Entformen", "Other: Demoulding", 0.3),
               lab("Besäumen, bohren", "Other: Trim", 0.5), INSPECT, ASSEMBLE]},
    {"name": "Vakuuminfusion / Nasslaminat", "tech": "composite",
     "params": [{"key": "layup_h", "label": "Laminier- und Infusionszeit h", "default": 2}],
     "steps": [lab("Form reinigen, Trennmittel", "Preparing", 0.3), lab("Zuschnitt", "Cut (scissors, knife)", 0.4),
               lab("Lagenaufbau, Infusionsaufbau", "Lamination", "layup_h"), lab("Infusion / Harz einbringen", "Resin Application", 0.3),
               lab("Entformen", "Other: Demoulding", 0.3), lab("Besäumen, bohren", "Other: Trim", 0.5), INSPECT, ASSEMBLE]},
    {"name": "SMD-Platinenbestückung", "tech": "electronics",
     "params": [{"key": "n_comp", "label": "Anzahl Bauteile", "default": 100}, {"key": "n_tht", "label": "THT-Lötstellen", "default": 20}],
     "steps": [lab("Pastendruck (Schablone)", "Other: Solder paste printing", 0.2), lab("Bestücken (manuell)", "Other: Pick and place (manual)", "n_comp*10/3600"),
               mach("Reflow-Löten", "Other: Reflow soldering", "Reflow-Ofen / Bestückung", 0.2), lab("THT-Bauteile löten", "Other: Soldering", "n_tht*20/3600"),
               lab("Sichtprüfung", "Other: Inspection", 0.2), lab("Flashen, Funktionstest", "Other: Testing", 0.3), lab("Einbau ins Gehäuse / Fahrzeug", "Assemble", 0.2)]},
    {"name": "Kabelbaum", "tech": "electronics",
     "params": [{"key": "n_wires", "label": "Anzahl Leitungen", "default": 20}],
     "steps": [lab("Ablängen, abisolieren", "Cutting (Manual)", "n_wires*1/60"), lab("Crimpen, Stecker bestücken", "Other: Crimping", "n_wires*1.5/60"),
               lab("Verlegen, bündeln, Schrumpfschlauch", "Other: Harnessing", 0.5), lab("Durchgangsprüfung", "Other: Testing", 0.2), lab("Einbau ins Fahrzeug", "Assemble", 0.3)]},
    {"name": "Eloxieren (extern)", "tech": "surface",
     "params": [{"key": "area_m2", "label": "Oberfläche m²", "default": 0.05}, {"key": "price_m2", "label": "Preis €/m²", "default": 40}],
     "steps": [lab("Reinigen, maskieren", "Preparing", 0.2), svc("Eloxieren", "Annodize", "area_m2", "price_m2", DS_ANODISE), INSPECT]},
    {"name": "Pulverbeschichten (extern)", "tech": "surface",
     "params": [{"key": "area_m2", "label": "Oberfläche m²", "default": 0.2}, {"key": "price_m2", "label": "Preis €/m²", "default": 30}],
     "steps": [lab("Strahlen vorbereiten, maskieren", "Preparing", 0.2), svc("Pulverbeschichten", "Coating", "area_m2", "price_m2", DS_POWDER), INSPECT]},
    {"name": "Montage (Baugruppe)", "tech": "assembly",
     "params": [{"key": "n_fast", "label": "Anzahl Verschraubungen", "default": 6}],
     "steps": [lab("Vormontage", "Assemble", 0.2), lab("Verschrauben (Drehmoment, markieren)", "Other: Torqueing", "n_fast*1/60"),
               lab("Einbau ins Fahrzeug", "Other: Assembly to Vehicle", 0.2), lab("Funktionsprüfung", "Other: Testing", 0.1)]},
]


# ---------------------------------------------------------------- version 2 (judge guidance)
# Heat treatment after welding, cleaning and dye-penetrant testing, soft jaws as tooling,
# each machining setup (Op 1 / Op 2) separately, preservation and an optional rework step.
# Steps whose time or quantity evaluates to 0 are skipped when a chain is applied.
CHAINS_VERSION = 2
DS_GAS_HEAT = {"source": "ecoinvent", "id": "f7d18549-7d4c-52b7-9397-9582a65285f5_1125e767-7b5d-442e-81d6-9b0d3e1919ac",
               "name": "market for heat, district or industrial, natural gas | Europe without Switzerland", "factor": 0.0553, "unit": "MJ"}


def tool(name, subtype, cost, parts):
    return {"name": name, "subtype": subtype, "kind": "tooling", "tool_cost": cost, "parts": parts}


REWORK = lab("Nacharbeit (Rework)", "Other: Rework", "rework_h", F)
REWORK_P = {"key": "rework_h", "label": "Nacharbeit h (0 = keine)", "default": 0}


def _milling(name, rate, prog_h, op1, op2, setup_h):
    return {"name": name, "tech": "machining",
            "params": [{"key": "op1_h", "label": "Fräszeit Op 1 h (CAM)", "default": op1}, {"key": "op2_h", "label": "Fräszeit Op 2 h (0 = keine)", "default": op2},
                       {"key": "jaw_cost", "label": "Soft Jaws €", "default": 40}, {"key": "jaw_parts", "label": "Teile je Soft-Jaw-Satz", "default": 10}, REWORK_P],
            "steps": [lab("CAM-Programmierung", "Programming", prog_h, F), lab("Rohteil sägen", "Cutting (Manual)", 0.1),
                      tool("Soft Jaws (Spannbacken)", "Other: Soft Jaws", "jaw_cost", "jaw_parts"),
                      lab("Rüsten Op 1 (spannen, nullen)", "Machining setup", setup_h, F), mach("Fräsen Op 1", "Machining", rate, "op1_h"),
                      lab("Rüsten Op 2 (umspannen)", "Machining setup", f"{setup_h}*(op2_h>0)", F), mach("Fräsen Op 2", "Machining", rate, "op2_h"),
                      lab("Entgraten, reinigen", "Other: Deburring", 0.2), INSPECT, REWORK,
                      lab("Konservieren, verpacken", "Other: Preservation", 0.05), ASSEMBLE]}


V2 = {
    "CNC-Fräsen (3-Achs)": _milling("CNC-Fräsen (3-Achs)", "CNC-Fräse 3-Achs", 0.5, 1.0, 0.5, 0.25),
    "CNC-Fräsen (5-Achs)": _milling("CNC-Fräsen (5-Achs)", "CNC-Fräse 5-Achs", 1.0, 1.5, 0, 0.4),
    "CNC-Drehen": {"name": "CNC-Drehen", "tech": "machining",
                   "params": [{"key": "op1_h", "label": "Drehzeit Op 1 h", "default": 0.4}, {"key": "op2_h", "label": "Drehzeit Op 2 h (0 = keine)", "default": 0.1}, REWORK_P],
                   "steps": [lab("CAM-Programmierung", "Programming", 0.3, F), lab("Rohteil sägen", "Cutting (Manual)", 0.1),
                             lab("Rüsten Op 1 (Werkzeuge einmessen)", "Machining setup", 0.3, F), mach("Drehen Op 1", "Other: Turning", "CNC-Drehmaschine", "op1_h"),
                             lab("Rüsten Op 2 (umspannen)", "Machining setup", "0.15*(op2_h>0)", F), mach("Drehen Op 2", "Other: Turning", "CNC-Drehmaschine", "op2_h"),
                             lab("Entgraten", "Other: Deburring", 0.1), INSPECT, REWORK, lab("Konservieren, verpacken", "Other: Preservation", 0.05), ASSEMBLE]},
    "WIG-Schweißen (Alu)": {"name": "WIG-Schweißen (Alu)", "tech": "joining",
                            "params": [{"key": "weld_m", "label": "Nahtlänge m", "default": 0.5}, {"key": "weld_h", "label": "Schweißzeit h", "default": 0.5},
                                       {"key": "ht_kg", "label": "Masse für Auslagern kg (0 = keins)", "default": 0}, {"key": "ht_price", "label": "Auslagern € (extern)", "default": 0}, REWORK_P],
                            "steps": [lab("Nahtvorbereitung (anfasen)", "Preparing", 0.15), lab("Reinigen (Aceton, Edelstahlbürste)", "Other: Cleaning", 0.1),
                                      lab("Heften in Vorrichtung (gegen Verzug)", "Other: Tack welding", 0.2, F),
                                      mach("WIG-Schweißen", "Weld", "WIG-Schweißgerät", "weld_h", ds=DS_TIG_AL, ds_amount="weld_m", ds_only=True),
                                      svc("Wärmebehandlung / Auslagern (extern)", "Other: Heat Treatment", "ht_kg*2.5", "ht_price/(ht_kg*2.5+0.000001)", DS_GAS_HEAT),
                                      lab("Richten, Nacharbeit", "Other: Post-processing", 0.3, F), lab("Farbeindringprüfung (Rissprüfung)", "Other: Dye Penetrant Testing", 0.3),
                                      REWORK, ASSEMBLE]},
    "WIG/MAG-Schweißen (Stahl)": {"name": "WIG/MAG-Schweißen (Stahl)", "tech": "joining",
                                  "params": [{"key": "weld_m", "label": "Nahtlänge m", "default": 1.0}, {"key": "weld_h", "label": "Schweißzeit h", "default": 0.6},
                                             {"key": "ht_kg", "label": "Masse für Spannungsarmglühen kg (0 = keins)", "default": 2}, {"key": "ht_price", "label": "Spannungsarmglühen € (extern)", "default": 60}, REWORK_P],
                                  "steps": [lab("Rohre ablängen, Fischmaul fräsen", "Preparing", 0.4, F), lab("Reinigen (Aceton, Drahtbürste)", "Other: Cleaning", 0.2),
                                            lab("Heften in Rahmenlehre (gegen Verzug)", "Other: Tack welding", 0.3, F),
                                            mach("Schweißen", "Weld", "WIG-Schweißgerät", "weld_h", ds=DS_MAG_ST, ds_amount="weld_m", ds_only=True),
                                            svc("Spannungsarmglühen (extern)", "Other: Heat Treatment", "ht_kg*2.5", "ht_price/(ht_kg*2.5+0.000001)", DS_GAS_HEAT),
                                            lab("Richten, Nacharbeit", "Other: Post-processing", 0.3, F), lab("Farbeindringprüfung (Rissprüfung)", "Other: Dye Penetrant Testing", 0.4),
                                            REWORK, lab("Konservieren (Korrosionsschutz)", "Other: Preservation", 0.1), ASSEMBLE]},
}
CHAINS = [V2.get(c["name"], c) for c in CHAINS]


# ---------------------------------------------------------------- version 3: processes from the Explanation File (added to existing CCBOMs once)
NEW_CHAINS = [
    {"name": "Wärmebehandlung / Auslagern (Ofen)", "tech": "heat treatment",
     "params": [{"key": "heat_h", "label": "Ofenzeit h (Aufheizen und Halten)", "default": 6}],
     "steps": [lab("Teile einlegen, Thermoelement setzen", "Other: Loading", 0.25), mach("Aufheizen und Halten", "Other: Heat Treatment", "Wärmebehandlungsofen", "heat_h"),
               lab("Abkühlen, entnehmen", "Other: Unloading", 0.2), lab("Härte- und Sichtprüfung", "Other: Inspection", 0.2)]},
    {"name": "SLS-Druck", "tech": "additive",
     "params": [{"key": "print_h", "label": "Druckzeit h (aus der Software)", "default": 8}],
     "steps": [lab("Fertigungsdaten vorbereiten, Pulver befüllen", "Preparing", 0.5), mach("SLS-Drucken", "Other: 3D Printed", "SLS-Drucker", "print_h"),
               lab("Entpulvern, Strahlen", "Other: Post-processing", 0.5), INSPECT, ASSEMBLE]},
    {"name": "SLA-Druck", "tech": "additive",
     "params": [{"key": "print_h", "label": "Druckzeit h (aus der Software)", "default": 4}],
     "steps": [lab("Fertigungsdaten vorbereiten, Harz befüllen", "Preparing", 0.3), mach("SLA-Drucken", "Other: 3D Printed", "SLA-Drucker", "print_h"),
               lab("Waschen, UV-Nachhärten", "Other: Post-curing", 0.5), lab("Stützen entfernen", "Other: Post-processing", 0.3), INSPECT, ASSEMBLE]},
    {"name": "Pulverbeschichten (intern)", "tech": "surface",
     "params": [{"key": "cure_h", "label": "Einbrennzeit h", "default": 0.5}],
     "steps": [lab("Vorbehandlung (entfetten, spülen)", "Preparing", 0.5), lab("Pulver auftragen", "Coating", 0.3),
               mach("Einbrennen im Ofen", "Other: Curing", "Pulverbeschichtungsanlage", "cure_h"), lab("Abkühlen, Sichtprüfung", "Other: Inspection", 0.2)]},
]
