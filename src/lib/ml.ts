import { readFileSync } from "node:fs";
import { join } from "node:path";

export type Priority = "Low" | "Medium" | "High";

type TicketModel = {
  classes: Priority[];
  coef: number[][];
  intercept: number[];
  mean: number[];
  scale: number[];
  high_words?: string[];
  medium_words?: string[];
};

type RiskModel = {
  coef: number[];
  intercept: number;
  kind?: string;
};

type ModelFile = {
  ticket: TicketModel;
  client_risk: RiskModel;
  metrics?: unknown;
};

const HIGH_WORDS = [
  "urgent",
  "breach",
  "fraud",
  "drawdown",
  "risk",
  "loss",
  "compliance",
  "margin",
  "outage",
  "review required",
];
const MEDIUM_WORDS = ["follow-up", "follow up", "review", "rebalance", "delay", "missing"];

let cached: ModelFile | null = null;

function loadModels(): ModelFile | null {
  if (cached) return cached;
  try {
    cached = JSON.parse(readFileSync(join(process.cwd(), "ml/models.json"), "utf8")) as ModelFile;
    return cached;
  } catch {
    return null;
  }
}

export function modelMetrics() {
  return loadModels()?.metrics ?? null;
}

function ticketFeatures(text: string, clientRisk: number, ageHours: number) {
  const models = loadModels();
  const high = models?.ticket.high_words ?? HIGH_WORDS;
  const medium = models?.ticket.medium_words ?? MEDIUM_WORDS;
  const lower = text.toLowerCase();
  return [
    high.reduce((sum, word) => sum + (lower.includes(word) ? 1 : 0), 0),
    medium.reduce((sum, word) => sum + (lower.includes(word) ? 1 : 0), 0),
    clientRisk,
    Math.min(ageHours / 48, 1),
  ];
}

function softmax(logits: number[]) {
  const max = Math.max(...logits);
  const exps = logits.map((value) => Math.exp(value - max));
  const total = exps.reduce((sum, value) => sum + value, 0) || 1;
  return exps.map((value) => value / total);
}

export function scoreTicketPriority(input: {
  title: string;
  body: string;
  category: string;
  clientRisk: number;
  ageHours: number;
}): { priority: Priority; explanation: string; score: number; model: string } {
  const text = `${input.title} ${input.body} ${input.category}`;
  const features = ticketFeatures(text, input.clientRisk, input.ageHours);
  const models = loadModels();
  const reasons: string[] = [];
  const lower = text.toLowerCase();
  for (const word of models?.ticket.high_words ?? HIGH_WORDS) {
    if (lower.includes(word)) reasons.push(`language includes "${word}"`);
  }
  for (const word of models?.ticket.medium_words ?? MEDIUM_WORDS) {
    if (lower.includes(word)) reasons.push(`language includes "${word}"`);
  }
  if (input.clientRisk >= 0.7) reasons.push("client risk is elevated");
  else if (input.clientRisk >= 0.45) reasons.push("client risk is moderate");
  if (input.ageHours >= 24) reasons.push("ticket has aged past one day");

  if (models?.ticket.coef?.length) {
    const scaled = features.map((value, index) => (value - models.ticket.mean[index]) / (models.ticket.scale[index] || 1));
    const logits = models.ticket.coef.map((row, classIndex) =>
      row.reduce((sum, weight, featureIndex) => sum + weight * scaled[featureIndex], models.ticket.intercept[classIndex]),
    );
    const probs = softmax(logits);
    const best = probs.indexOf(Math.max(...probs));
    const priority = models.ticket.classes[best] ?? "Medium";
    return {
      priority,
      score: Number(probs[best].toFixed(3)),
      model: "logistic-regression",
      explanation:
        reasons.length > 0
          ? `Priority ${priority} from the ticket classifier because ${reasons.slice(0, 3).join(", ")}.`
          : `Priority ${priority} from the ticket classifier using routine metadata.`,
    };
  }

  return {
    priority: "Medium",
    score: 0.5,
    model: "unavailable",
    explanation: "Ticket model file is unavailable, so priority was not classified.",
  };
}

export function scoreClientRisk(input: {
  concentration: number;
  ticketVolume: number;
  drawdown: number;
  noteFlags: number;
}): { score: number; label: "Low" | "Medium" | "High"; drivers: string[]; model: string } {
  const concentration = clamp(input.concentration);
  const tickets = clamp(input.ticketVolume / 6);
  const drawdown = clamp(Math.abs(input.drawdown) / 0.2);
  const notes = clamp(input.noteFlags / 3);
  const models = loadModels();
  const features = [concentration, tickets, drawdown, notes];
  const raw = models?.client_risk
    ? models.client_risk.intercept + models.client_risk.coef.reduce((sum, weight, index) => sum + weight * features[index], 0)
    : 0.38 * concentration + 0.22 * tickets + 0.25 * drawdown + 0.15 * notes;
  const score = clamp(raw);
  const drivers: string[] = [];
  if (concentration >= 0.55) drivers.push("sector concentration");
  if (tickets >= 0.4) drivers.push("open ticket volume");
  if (drawdown >= 0.4) drivers.push("recent drawdown");
  if (notes >= 0.3) drivers.push("research note flags");
  const label = score >= 0.55 ? "High" : score >= 0.4 ? "Medium" : "Low";
  return {
    score: Number(score.toFixed(2)),
    label,
    drivers,
    model: models?.client_risk ? "ridge-regression" : "feature-heuristic",
  };
}

function clamp(value: number) {
  return Math.max(0, Math.min(1, value));
}
