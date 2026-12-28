"""Fit on synthetic sessions and evaluate once per distinct data source."""
import json
import pickle
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.ensemble import RandomForestClassifier
from sklearn.metrics import accuracy_score, confusion_matrix, precision_recall_fscore_support
from sklearn.model_selection import train_test_split

from predict import FEATURES, MODEL_FILE

ROOT = Path(__file__).resolve().parent
SEED = 42


def read_sessions(path):
    # The estimator uses float32 internally. Compare duplicates at the same precision.
    frame = pd.read_csv(path, usecols=FEATURES + ["label"])
    frame = frame[FEATURES + ["label"]].astype(np.float32)
    if frame.empty or not np.isfinite(frame.values).all():
        raise ValueError(f"Missing or invalid measurements in {path.name}")
    if not frame["label"].isin([0, 1]).all():
        raise ValueError(f"Invalid labels in {path.name}")
    frame["label"] = frame["label"].astype(int)
    return frame


def partition(synthetic, logs):
    # Keep the entire weakly labelled log sample out of fitting and tuning.
    unique = synthetic.drop_duplicates()
    if unique.duplicated(FEATURES).any():
        raise ValueError("Conflicting synthetic labels for identical input")
    protected = pd.MultiIndex.from_frame(logs[FEATURES])
    overlap = pd.MultiIndex.from_frame(unique[FEATURES]).isin(protected)
    pool = unique.loc[~overlap]
    train, holdout = train_test_split(
        pool, test_size=0.2, stratify=pool["label"], random_state=SEED
    )
    return train, holdout


def evaluate(model, data):
    truth = data["label"]
    predicted = model.predict(data[FEATURES].to_numpy())
    precision, recall, f1, _ = precision_recall_fscore_support(
        truth, predicted, average="binary", pos_label=1, zero_division=0
    )
    return {
        "rows": len(data),
        "distinct_feature_vectors": len(data.drop_duplicates(FEATURES)),
        "accuracy": float(accuracy_score(truth, predicted)),
        "bot_precision": float(precision),
        "bot_recall": float(recall),
        "bot_f1": float(f1),
        "confusion_matrix": confusion_matrix(truth, predicted, labels=[0, 1]).tolist(),
    }


def train():
    synthetic = read_sessions(ROOT / "synthetic_data.csv")
    logs = read_sessions(ROOT / "dataset.csv")
    training, holdout = partition(synthetic, logs)
    model = RandomForestClassifier(
        n_estimators=100, random_state=SEED, class_weight="balanced"
    )
    model.fit(training[FEATURES].to_numpy(), training["label"])
    report = {
        "seed": SEED,
        "training_source": "synthetic_data.csv",
        "synthetic_input_rows": len(synthetic),
        "synthetic_removed_duplicates_or_overlap": len(synthetic) - len(training) - len(holdout),
        "training_rows": len(training),
        "training_bot_rows": int(training.label.sum()),
        "matrix_order": "rows = true, columns = predicted, classes = [non-bot, bot]",
        "synthetic_holdout": evaluate(model, holdout),
        "log_rule_agreement": evaluate(model, logs),
        "log_labels_matching_user_agent_flag": int((logs.label == logs.is_headless).sum()),
        "impurity_importance": dict(zip(FEATURES, model.feature_importances_.tolist())),
        "limitations": [
            "Synthetic holdout shares the training generator.",
            "Log labels come from rules that use model inputs. Agreement cannot measure production accuracy.",
            "Repeated log vectors are counted once per original session.",
        ],
    }
    return model, report


if __name__ == "__main__":
    model, report = train()
    with MODEL_FILE.open("wb") as output:
        pickle.dump({"model": model, "features": FEATURES}, output, protocol=5)
    content = json.dumps(report, indent=2, allow_nan=False)
    (ROOT / "metrics.json").write_text(content + "\n", encoding="utf-8")
    print(content)
