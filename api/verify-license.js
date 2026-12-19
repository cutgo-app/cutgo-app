import { verifierGumroad } from "../lib/license.js";

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  const { licenseKey } = req.body || {};
  if (!licenseKey || typeof licenseKey !== "string" || licenseKey.length > 200) {
    return res.status(400).json({ valid: false, error: "Missing license key" });
  }
  try {
    const r = await verifierGumroad(licenseKey);
    return res.status(200).json(r.valid ? { valid: true, email: r.email } : { valid: false, reason: r.reason });
  } catch (e) {
    return res.status(503).json({ valid: false, error: "Verification failed" });
  }
}
