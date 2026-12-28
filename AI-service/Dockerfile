FROM python:3.12-slim AS trainer
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY train.py predict.py dataset.csv synthetic_data.csv ./
RUN python train.py

FROM python:3.12-slim
WORKDIR /app
COPY --from=trainer /usr/local /usr/local
COPY --from=trainer /app/model.pkl /app/metrics.json ./
COPY predict.py app.py ./
ENV PORT=5000 PYTHONDONTWRITEBYTECODE=1
USER 65534:65534
EXPOSE 5000
CMD ["python", "app.py"]
