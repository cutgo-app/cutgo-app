// Vérification des licences Gumroad (abonnement CUT/GO™ CLUB), partagée par les routes /api.
import crypto from "node:crypto";
import { storeActif, cmd } from "./store.js";

const PRODUCT_ID = "gJcl5PeDJkdtmokB9zbyfg=="; // Produit Gumroad du Club
const CACHE_MS = 60 * 60 * 1000; // une vérification Gumroad par clé et par heure au maximum
const memoire = new Map();

export const empreinte = (s) => crypto.createHash("sha256").update(String(s)).digest("hex").slice(0, 32);

// Gumroad donne la date de FIN de l'accès : après une résiliation, elle reste dans le futur jusqu'au bout de la période payée.
// Date illisible → considérée comme passée.
export const finPassee = (d, maintenant = Date.now()) => { if (!d) return false; const t = Date.parse(d); return Number.isNaN(t) || t <= maintenant; };

// Appel direct à Gumroad → { valid, reason?, email? } ; lève une erreur si Gumroad est injoignable.
export async function verifierGumroad(licenseKey) {
  const response = await fetch("https://api.gumroad.com/v2/licenses/verify", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ product_id: PRODUCT_ID, license_key: licenseKey.trim(), increment_uses_count: "false" }),
  });
  const data = await response.json().catch(() => null);
  if (!data) throw new Error("gumroad_unreachable");
  if (!data.success) return { valid: false, reason: "not_found" };
  const purchase = data.purchase || {};
  if (purchase.refunded || purchase.chargebacked) return { valid: false, reason: "refunded" };
  if ([purchase.subscription_cancelled_at, purchase.subscription_ended_at, purchase.subscription_failed_at].some((d) => finPassee(d))) {
    return { valid: false, reason: "subscription_inactive" };
  }
  return { valid: true, email: purchase.email || null };
}

// Statut Club d'une clé, avec cache (mémoire + Redis si configuré).
// Renvoie "valid", "invalid" ou "unknown" (Gumroad injoignable : on laisse passer, c'est journalisé).
export async function statutClub(licenseKey) {
  if (!licenseKey || typeof licenseKey !== "string" || licenseKey.length > 200) return "invalid";
  const k = empreinte(licenseKey.trim());
  const m = memoire.get(k);
  if (m && Date.now() - m.t < CACHE_MS) return m.v;
  if (storeActif()) {
    try { const v = await cmd("GET", `lic:${k}`); if (v === "valid" || v === "invalid") { memoire.set(k, { v, t: Date.now() }); return v; } } catch {}
  }
  let v;
  try { v = (await verifierGumroad(licenseKey)).valid ? "valid" : "invalid"; }
  catch { return "unknown"; }
  memoire.set(k, { v, t: Date.now() });
  if (storeActif()) { try { await cmd("SET", `lic:${k}`, v, "EX", 3600); } catch {} }
  return v;
}
