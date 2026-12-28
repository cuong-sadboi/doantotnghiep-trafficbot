import json
import os
from datetime import datetime
import unittest
from unittest.mock import patch

import numpy as np
import pandas as pd

from app import app
from parse_log import engineer_features
from predict import FEATURES, load_model
from train import ROOT, evaluate, partition, read_sessions


class TrainingTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.synthetic = read_sessions(ROOT / "synthetic_data.csv")
        cls.logs = read_sessions(ROOT / "dataset.csv")

    def test_single_request_uses_burst_features_without_source_identifiers(self):
        rows = engineer_features({"client": [(datetime(2026, 1, 1), "/path", "Headless")]})
        self.assertEqual(set(rows[0]), set(FEATURES + ["label"]))
        self.assertEqual(rows[0]["requests_per_minute"], 60)
        self.assertEqual(rows[0]["avg_click_interval"], 0)
        self.assertEqual(rows[0]["is_headless"], 1)

    def test_private_fields_removed(self):
        columns = list(pd.read_csv(ROOT / "dataset.csv", nrows=0))
        self.assertEqual(columns, FEATURES + ["label"])

    def test_no_shared_vectors_after_duplicate_or_overlap(self):
        extra = self.synthetic.iloc[[0]].copy()
        extra["label"] = 1 - extra["label"]
        logs = pd.concat([self.logs, extra])
        train, holdout = partition(pd.concat([self.synthetic, self.synthetic]), logs)
        def keys(frame):
            return set(map(tuple, frame[FEATURES].values))

        self.assertTrue(keys(train).isdisjoint(keys(holdout)))
        self.assertTrue(keys(train).isdisjoint(keys(logs)))
        self.assertTrue(keys(holdout).isdisjoint(keys(logs)))
        self.assertEqual(len(train) + len(holdout), len(self.synthetic) - 1)

    def test_report_matches_served_model(self):
        train, holdout = partition(self.synthetic, self.logs)
        model = load_model()["model"]
        report = json.loads((ROOT / "metrics.json").read_text(encoding="utf-8"))
        self.assertEqual(len(train), report["training_rows"])
        self.assertEqual(evaluate(model, holdout), report["synthetic_holdout"])
        self.assertEqual(evaluate(model, self.logs), report["log_rule_agreement"])

    def test_evaluation_uses_estimator_output(self):
        labels = self.logs.label.to_numpy()

        class AlwaysWrong:
            def predict(self, features):
                return np.ones(len(features)) - labels

        self.assertEqual(evaluate(AlwaysWrong(), self.logs)["accuracy"], 0)


class ApiTests(unittest.TestCase):
    def setUp(self):
        env = patch.dict(os.environ)
        env.start()
        self.addCleanup(env.stop)
        os.environ.pop("AI_SERVICE_KEY", None)
        os.environ.pop("RENDER", None)
        self.client = app.test_client()
        self.rows = pd.read_csv(ROOT / "synthetic_data.csv", nrows=8)[FEATURES].to_dict("records")

    def test_ready(self):
        self.assertTrue(self.client.get("/health").json["model_ready"])
        self.assertEqual(self.client.get("/model/info").json["features"], FEATURES)

    def test_render_requires_key_except_health(self):
        with patch.dict(os.environ, RENDER="true"):
            self.assertEqual(self.client.get("/health").status_code, 200)
            self.assertEqual(self.client.get("/model/info").status_code, 503)
            self.assertEqual(self.client.post("/predict", json=self.rows[0]).status_code, 503)
            self.assertEqual(self.client.post("/predict/batch", json={}).status_code, 503)

    def test_invalid_configuration_denied_even_locally(self):
        for key in ("", "x" * 31, " " * 32, "a" * 31 + "\n"):
            with patch.dict(os.environ, AI_SERVICE_KEY=key):
                self.assertEqual(self.client.get("/model/info").status_code, 503)

    def test_service_authentication(self):
        key = "x" * 32
        with patch.dict(os.environ, AI_SERVICE_KEY=key):
            self.assertEqual(self.client.get("/health").status_code, 200)
            self.assertEqual(self.client.get("/model/info").status_code, 401)
            self.assertEqual(self.client.post("/predict", json={}).status_code, 401)
            self.assertEqual(self.client.post("/predict/batch", json={}).status_code, 401)
            for value in ("Basic " + key, "Bearer bad", "Bearer " + "z" * 32):
                response = self.client.get("/model/info", headers={"Authorization": value})
                self.assertEqual(response.status_code, 401)
                self.assertEqual(response.headers["WWW-Authenticate"], "Bearer")
            headers = {"Authorization": "Bearer " + key}
            with patch.dict(os.environ, RENDER="true"):
                self.assertEqual(self.client.get("/model/info", headers=headers).status_code, 200)
                single = self.client.post("/predict", json=self.rows[0], headers=headers)
                batch = self.client.post("/predict/batch", json={"sessions": self.rows}, headers=headers)
                self.assertEqual(single.status_code, 200)
                self.assertEqual(batch.status_code, 200)
                self.assertEqual(single.json, batch.json["results"][0])

    def test_unavailable_classifier(self):
        with patch("app.load_model", side_effect=FileNotFoundError("private path")):
            with self.assertLogs("app", level="ERROR"):
                response = self.client.get("/health")
            self.assertEqual(response.status_code, 503)
            self.assertFalse(response.json["model_ready"])
            self.assertNotIn("private path", response.text)

    def test_batch_aligns_with_single_predictions_and_estimator(self):
        response = self.client.post("/predict/batch", json={"sessions": self.rows})
        self.assertEqual(response.status_code, 200)
        singles = [self.client.post("/predict", json=row).json for row in self.rows]
        self.assertEqual(response.json["results"], singles)
        self.assertEqual(response.json["total"], len(singles))
        model = load_model()["model"]
        labels = model.predict(pd.DataFrame(self.rows)[FEATURES].to_numpy())
        self.assertEqual(labels.tolist(), [row["label"] for row in singles])
        self.assertEqual(response.json["bots_detected"], sum(labels))

    def test_invalid_session(self):
        row = self.rows[0]
        for bad in (None, {}, [], dict(row, is_headless=2), dict(row, unique_pages=-1),
                    dict(row, visit_count=1.5), dict(row, avg_click_interval=float("inf")),
                    dict(row, requests_per_minute=float("nan")), dict(row, visit_count=True)):
            with self.subTest(bad=bad):
                self.assertEqual(self.client.post("/predict", json=bad).status_code, 400)
                result = self.client.post("/predict/batch", json={"sessions": [row, bad]})
                self.assertEqual(result.status_code, 400)

    def test_batch_limits(self):
        for n, expected in [(0, 400), (500, 200), (501, 400)]:
            response = self.client.post("/predict/batch", json={"sessions": [self.rows[0]] * n})
            self.assertEqual(response.status_code, expected)


if __name__ == "__main__":
    unittest.main()
