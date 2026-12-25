# Machine Learning Pipelines

LedgerMind uses two trained models at runtime. Keyword lists and risk-label thresholds support feature building and display. They are not a substitute for the trained models.

## Implemented models

| Model | Algorithm | Artifact | Used for |
| --- | --- | --- | --- |
| Ticket priority | Multinomial logistic regression | `ml/models.json` | Ticket create, ticket explain, `predict_ticket_priority` |
| Client risk | Ridge regression | `ml/models.json` | Client rescoring, risk monitor, `explain_risk_score` |

Training lives in `ml/train.py`. Runtime inference lives in `src/lib/ml.ts`.

## Rule-based logic versus models

Implemented as rules or thresholds:

- Ticket feature extraction counts high-priority and medium-priority words.
- Risk labels: High if score `>= 0.55`, Medium if score `>= 0.40`, otherwise Low.
- If `ml/models.json` cannot be loaded, ticket scoring returns Medium with model `unavailable`. Risk scoring can fall back to a weighted feature heuristic.

Implemented as trained models:

- Ticket class probabilities from logistic regression after standard scaling.
- Client risk score from ridge regression on four features.

## Client risk scoring

Features, each clamped to `[0, 1]`:

1. Concentration
2. Open ticket volume divided by 6
3. Absolute drawdown divided by 0.2
4. Research note flags divided by 3

The stored score is the ridge prediction, clamped to `[0, 1]`.

Current checked-in metrics from `ml/metrics.json`:

- MAE `0.0025`
- R² `0.9996`
- Train size 600, test size 200

Those metrics measure fit to the synthetic training distribution. They are not evidence of live-market predictive power.

## Ticket priority classification

Features:

1. Count of high-priority words
2. Count of medium-priority words
3. Client risk score
4. Ticket age in hours, capped at 48 and scaled to 1

Current checked-in metrics:

- Accuracy `0.978`
- Macro F1 `0.947`
- Train size 675, test size 225
- Class weight balanced

## Feature engineering

`ml/train.py` builds ticket text from a small set of desk phrases, then labels examples with a deterministic rule used only to generate training targets. The runtime classifier learns from those features; it does not reapply that labeling rule.

Risk training samples concentration, ticket volume, drawdown, and note flags from a seeded random distribution, then fits ridge regression to a linear combination of those features plus noise.

## Training data

Training data is generated in process with `numpy` seed `7`. It is not a private client extract and it is not a market dataset.

## Preprocessing

Ticket features are standard-scaled with the mean and scale stored in `ml/models.json`. Risk features are clamped ratios.

## Model training

```bash
python3 ml/train.py
```

This writes `ml/models.json` and `ml/metrics.json`. The checked-in artifacts are what the app loads.

## Evaluation metrics

Ticket evaluation reports accuracy, macro F1, and per-class precision, recall, F1, and support.

Risk evaluation reports MAE and R².

## Inference workflow

1. Desk code loads `ml/models.json` once per process.
2. Ticket create and explain build the four ticket features and take the softmax argmax.
3. Client risk refresh builds the four risk features and stores score plus label.
4. The risk page and assistant tools read the stored score and can explain the drivers.

## Model limitations

- Synthetic labels and features.
- No live prices, news, or suitability data.
- Word lists can miss unseen phrasing.
- High ticket-model accuracy is expected because the training labels are generated from the same feature family.
- Do not treat scores as investment advice.
