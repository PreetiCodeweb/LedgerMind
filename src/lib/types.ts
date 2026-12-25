export type Role = "analyst" | "lead" | "admin";

export type SessionUser = {
  name: string;
  email: string;
  role: Role;
};

export type Client = {
  id: string;
  name: string;
  email: string;
  tier: string;
  status: string;
  phone: string | null;
  city: string | null;
  risk_score: number;
  risk_label: string;
  concentration: number;
  drawdown: number;
  note_flags: number;
  created_at: string;
  updated_at: string;
};

export type Portfolio = {
  id: string;
  client_id: string;
  name: string;
  value: number;
  quarter_return: number;
  currency: string;
  updated_at: string;
  client_name?: string;
};

export type Holding = {
  id: string;
  portfolio_id: string;
  asset: string;
  sector: string;
  value: number;
  allocation: number;
};

export type Ticket = {
  id: string;
  client_id: string;
  title: string;
  body: string;
  category: string;
  status: string;
  priority: string;
  sla_hours: number;
  assignee?: string | null;
  created_at: string;
  updated_at: string;
  client_name?: string;
};

export type TicketEvent = {
  id: string;
  ticket_id: string;
  actor: string;
  action: string;
  detail: string;
  created_at: string;
};

export type AuditLog = {
  id: string;
  actor: string;
  role: string;
  action: string;
  entity: string;
  entity_id: string;
  detail: string;
  source: string;
  created_at: string;
};
