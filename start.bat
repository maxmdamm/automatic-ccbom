@echo off
cd /d "%~dp0"
if not exist .venv\Scripts\python.exe (
  echo Erster Start: richte Python-Umgebung ein ...
  py -3 -m venv .venv || python -m venv .venv
  .venv\Scripts\python -m pip install -q --upgrade pip
  .venv\Scripts\python -m pip install -q -r requirements.txt
)
start "" http://localhost:8353
.venv\Scripts\python -m app
