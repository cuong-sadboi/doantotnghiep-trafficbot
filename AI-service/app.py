"""Flask API consumed by the NestJS backend."""
from hmac import compare_digest
import os

from flask import Flask, jsonify, request
from werkzeug.exceptions import HTTPException

from predict import InvalidSession, load_model, predict, predict_batch

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 1024 * 1024
MAX_BATCH = 500


@app.before_request
def authenticate_service():
    if request.endpoint == "health":
        return None

    key = os.environ.get("AI_SERVICE_KEY")
    on_render = os.getenv("RENDER", "").strip().lower() == "true"
    if key is None and not on_render:
        return None
    if not key or len(key) < 32 or not key.isascii() or not key.isprintable() or " " in key:
        return jsonify(error="Service authentication unavailable"), 503

    scheme, _, supplied = request.headers.get("Authorization", "").partition(" ")
    if scheme.lower() != "bearer" or not compare_digest(supplied.encode(), key.encode()):
        return jsonify(error="Unauthorized"), 401, {"WWW-Authenticate": "Bearer"}
    return None


@app.errorhandler(InvalidSession)
def invalid_data(error):
    return jsonify(error=str(error)), 400


@app.errorhandler(HTTPException)
def http_error(error):
    return jsonify(error=error.description), error.code


@app.errorhandler(Exception)
def service_error(error):
    app.logger.exception("Prediction service failure")
    return jsonify(error="Prediction service unavailable"), 503


def json_object():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        raise InvalidSession("Expected a JSON object")
    return data


@app.get("/health")
def health():
    try:
        load_model()
    except Exception:
        app.logger.exception("Cannot load classifier")
        return jsonify(status="error", model_ready=False, version="1.1.0"), 503
    return jsonify(status="ok", model_ready=True, version="1.1.0")


@app.post("/predict")
def predict_single():
    return jsonify(predict(json_object()))


@app.post("/predict/batch")
def predict_batch_endpoint():
    sessions = json_object().get("sessions")
    if isinstance(sessions, list) and len(sessions) > MAX_BATCH:
        raise InvalidSession(f"At most {MAX_BATCH} sessions per batch")
    results = predict_batch(sessions)
    return jsonify(
        results=results,
        total=len(results),
        bots_detected=sum(row["is_bot"] for row in results),
    )


@app.get("/model/info")
def model_info():
    bundle = load_model()
    model = bundle["model"]
    return jsonify(
        model_type=type(model).__name__,
        n_estimators=model.n_estimators,
        n_features=int(model.n_features_in_),
        features=bundle["features"],
        classes=model.classes_.tolist(),
    )


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", 5000)), debug=False)
