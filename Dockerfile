FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app ./app
COPY frontend ./frontend
COPY tools ./tools
ENV HOST=0.0.0.0 PORT=8353
# runs as a normal user, not root
RUN useradd --create-home --uid 10001 ccbom && mkdir -p /app/data && chown -R ccbom /app/data
USER ccbom
EXPOSE 8353
# Daten (ccbom.sqlite, uploads/) und factors.sqlite liegen im Volume /app/data
VOLUME /app/data
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s CMD python -c "import urllib.request,os;urllib.request.urlopen('http://127.0.0.1:'+os.environ.get('PORT','8353')+'/healthz',timeout=4)" || exit 1
CMD ["python", "-m", "app"]
