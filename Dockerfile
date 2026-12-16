FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app ./app
COPY frontend ./frontend
COPY tools ./tools
ENV HOST=0.0.0.0 PORT=8353
EXPOSE 8353
# Daten (ccbom.sqlite, uploads/) und factors.sqlite liegen im Volume /app/data
VOLUME /app/data
CMD ["python", "-m", "app"]
