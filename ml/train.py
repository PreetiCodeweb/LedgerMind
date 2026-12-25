"""Train and evaluate ticket-priority and client-risk models."""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
from sklearn.linear_model import LogisticRegression, Ridge
from sklearn.metrics import (
    accuracy_score,
    f1_score,
    mean_absolute_error,
    precision_recall_fscore_support,
    r2_score,
)
from sklearn.model_selection import train_test_split
from sklearn.preprocessing import StandardScaler

ROOT = Path(__file__).resolve().parent
OUT = ROOT / "models.json"
METRICS = ROOT / "metrics.json"

HIGH = ["urgent", "breach", "fraud", "drawdown", "risk", "review required", "margin"]
MEDIUM = ["follow-up", "review", "rebalance", "missing"]


def ticket_features(text: str, client_risk: float, age_hours: float) -> list[float]:
    lower = text.lower()
    return [
        float(sum(word in lower for word in HIGH)),
        float(sum(word in lower for word in MEDIUM)),
        float(client_risk),
        float(min(age_hours / 48, 1)),
    ]


def ticket_label(feats: list[float]) -> int:
    if feats[0] >= 1 or feats[2] > 0.78:
        return 2
    if feats[1] >= 1 or feats[2] > 0.45 or feats[3] > 0.7:
        return 1
    return 0


def main() -> None:
    rng = np.random.default_rng(7)
    texts = [
        "Portfolio review required concentration risk",
        "Research follow-up on healthcare note",
        "Account information update phone number",
        "Urgent fraud alert on the account",
        "Routine statement copy",
        "Drawdown and margin check",
        "Missing quarterly statement",
        "Compliance KYC refresh",
        "Rebalance request after sector review",
        "Client asked for a holdings summary",
    ]
    X: list[list[float]] = []
    y: list[int] = []
    for i in range(900):
        text = texts[i % len(texts)]
        risk = float(rng.random())
        age = float(rng.integers(0, 72))
        feats = ticket_features(text, risk, age)
        X.append(feats)
        y.append(ticket_label(feats))

    X_train, X_test, y_train, y_test = train_test_split(
        np.array(X), np.array(y), test_size=0.25, random_state=7, stratify=y
    )
    scaler = StandardScaler()
    Xs = scaler.fit_transform(X_train)
    clf = LogisticRegression(max_iter=500, class_weight="balanced")
    clf.fit(Xs, y_train)
    pred = clf.predict(scaler.transform(X_test))
    precision, recall, f1, support = precision_recall_fscore_support(
        y_test, pred, labels=[0, 1, 2], zero_division=0
    )
    ticket_metrics = {
        "accuracy": float(accuracy_score(y_test, pred)),
        "macro_f1": float(f1_score(y_test, pred, average="macro")),
        "classes": {
            name: {
                "precision": float(precision[i]),
                "recall": float(recall[i]),
                "f1": float(f1[i]),
                "support": int(support[i]),
            }
            for i, name in enumerate(["Low", "Medium", "High"])
        },
        "train_size": int(len(y_train)),
        "test_size": int(len(y_test)),
        "class_weight": "balanced",
    }

    risk_X = rng.random((800, 4))
    risk_y = (
        0.38 * risk_X[:, 0]
        + 0.22 * risk_X[:, 1]
        + 0.25 * risk_X[:, 2]
        + 0.15 * risk_X[:, 3]
    )
    r_train, r_test, ry_train, ry_test = train_test_split(
        risk_X, risk_y, test_size=0.25, random_state=7
    )
    risk_model = Ridge()
    risk_model.fit(r_train, ry_train)
    risk_pred = risk_model.predict(r_test)
    risk_metrics = {
        "mae": float(mean_absolute_error(ry_test, risk_pred)),
        "r2": float(r2_score(ry_test, risk_pred)),
        "train_size": int(len(ry_train)),
        "test_size": int(len(ry_test)),
        "note": "Ridge regression on concentration, ticket volume, drawdown, and note flags. This is a scoring model trained on a reproducible synthetic desk distribution, not a live-market predictor.",
    }

    payload = {
        "ticket": {
            "classes": ["Low", "Medium", "High"],
            "coef": clf.coef_.tolist(),
            "intercept": clf.intercept_.tolist(),
            "mean": scaler.mean_.tolist(),
            "scale": scaler.scale_.tolist(),
            "high_words": HIGH,
            "medium_words": MEDIUM,
        },
        "client_risk": {
            "coef": risk_model.coef_.tolist(),
            "intercept": float(risk_model.intercept_),
            "kind": "ridge-regression",
        },
        "metrics": {"ticket": ticket_metrics, "client_risk": risk_metrics},
    }
    OUT.write_text(json.dumps(payload, indent=2))
    METRICS.write_text(json.dumps(payload["metrics"], indent=2))
    print(json.dumps(payload["metrics"], indent=2))
    print(f"wrote {OUT}")


if __name__ == "__main__":
    main()
