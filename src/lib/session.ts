import { cookies } from "next/headers";
import type { Role, SessionUser } from "./types";

const ROLES: Role[] = ["analyst", "lead", "admin"];

export async function getSessionUser(): Promise<SessionUser> {
  const jar = await cookies();
  const role = (jar.get("lm_role")?.value ?? "analyst") as Role;
  const rawName = jar.get("lm_name")?.value || "Alex Morgan";
  let name = rawName;
  try {
    name = decodeURIComponent(rawName);
  } catch {
    name = rawName;
  }
  return {
    name,
    email: "alex@ledgermind.example",
    role: ROLES.includes(role) ? role : "analyst",
  };
}

export function canWrite(role: Role) {
  return role === "analyst" || role === "lead" || role === "admin";
}

export function canSeeAudit(role: Role) {
  return role === "admin" || role === "lead";
}

export function canDelete(role: Role) {
  return role === "admin" || role === "lead";
}

export function sameOriginGuard(request: Request) {
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") {
    return Response.json({ error: "Cross-site request refused." }, { status: 403 });
  }
  return null;
}
