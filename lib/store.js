// Petit client Redis (Upstash, API REST) sans dépendance.
// Variables créées par l'intégration Upstash de Vercel : KV_REST_API_URL / KV_REST_API_TOKEN
// (ou UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN).
const url = () => process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const token = () => process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

export const storeActif = () => !!(url() && token());

async function appel(chemin, corps) {
  const r = await fetch(url() + chemin, {
    method: "POST",
    headers: { Authorization: `Bearer ${token()}`, "Content-Type": "application/json" },
    body: JSON.stringify(corps),
  });
  if (!r.ok) throw new Error(`store_http_${r.status}`);
  return r.json();
}

// Une commande : ["GET", "cle"] → résultat
export async function cmd(...args) {
  const d = await appel("", args);
  if (d.error) throw new Error(d.error);
  return d.result;
}

// Plusieurs commandes en un aller-retour → tableau de résultats
export async function pipeline(cmds) {
  const d = await appel("/pipeline", cmds);
  return d.map((x) => (x.error ? null : x.result));
}
