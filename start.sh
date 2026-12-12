#!/bin/bash
# Doppelklick (macOS) oder ./start.command — startet das CCBOM-Tool.
cd "$(dirname "$0")"
if [ ! -x .venv/bin/python ]; then
  echo "Erster Start: richte Python-Umgebung ein ..."
  python3 -m venv .venv || { echo "Python 3 fehlt. Installiere es von python.org oder über Miniconda."; read -r; exit 1; }
  .venv/bin/pip install -q --upgrade pip
  .venv/bin/pip install -q -r requirements.txt || { echo "Installation fehlgeschlagen."; read -r; exit 1; }
fi
( sleep 2; open "http://localhost:${PORT:-8353}" 2>/dev/null || xdg-open "http://localhost:${PORT:-8353}" 2>/dev/null ) &
.venv/bin/python -m app
