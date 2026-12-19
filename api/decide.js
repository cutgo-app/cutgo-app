// CUT/GO™ — moteur de décision (fonction serverless Vercel)
// Les prompts, les verdicts autorisés et la validation vivent ici, côté serveur.
// Le navigateur envoie seulement : { moduleId, form } ou { moduleId, format, result, form }.

import { statutClub, empreinte } from "../lib/license.js";
import { storeActif, pipeline } from "../lib/store.js";

export const config = { maxDuration: 60 };

// Accès : modes exclusifs et formats réservés au Club ; décisions gratuites comptées côté serveur.
export const MODES_CLUB = ["URGENCE", "HIGH_RISK", "MANIPULATION"];
export const GRATUIT_PAR_APPAREIL = 3;   // = FREE_DECISIONS côté appli
export const GRATUIT_PAR_IP_JOUR = 6;    // plafond anti-abus (effacer ses données ne redonne pas d'analyses)

const MODEL = "claude-opus-4-5-20251101";
const MAX_TOKENS = 1000;
const TOOL_NAME = "rendre_verdict";

// ─── MODULES ──────────────────────────────────────────────────
// urgent : verdicts imposés quand URGENCE = élevée (règle des PDF CUT/GO™)
export const MODULES = {
  LOVE: {
    nom: "CUT/GO™ LOVE", role: "un cerveau lucide et réaliste sur les relations",
    verdicts: ["RESTE", "QUITTE", "PRENDS DU RECUL"], urgent: ["RESTE", "QUITTE"],
    signaux: ["SAIN", "INSTABLE", "TOXIQUE"],
    criteres: "respect réel, cohérence entre actes et paroles, toxicité, dépendance émotionnelle, perte de temps",
    criteresUrgence: "le respect et la toxicité",
    regles: "Appuie-toi sur les comportements décrits (ce que la personne a fait), pas sur des intentions supposées ni sur des promesses. Ne prédis pas l'avenir de la relation.",
  },
  MONEY: {
    nom: "CUT/GO™ MONEY", role: "un cerveau rationnel et stratégique sur l'argent",
    verdicts: ["INVESTIS", "REFUSE", "ATTENDS"], urgent: ["INVESTIS", "REFUSE"],
    signaux: ["RENTABLE", "RISQUÉ", "MAUVAIS"],
    criteres: "gain potentiel, perte possible, rapidité de retour, stabilité, coût de l'inaction",
    criteresUrgence: "la perte immédiate et l'opportunité rapide",
    regles: "N'invente aucun rendement, taux ou performance de marché. Si un placement ou un investissement est mal décrit (nature, perte maximale, frais, conditions de sortie), ne l'approuve pas : l'action du jour consiste à vérifier la perte possible et les conditions de sortie avant tout engagement.",
  },
  BUSINESS: {
    nom: "CUT/GO™ BUSINESS", role: "un cerveau orienté profit et exécution",
    verdicts: ["LANCE", "STOP", "TEST"], urgent: ["LANCE", "STOP"],
    signaux: ["SCALABLE", "FAIBLE", "À TESTER"],
    criteres: "potentiel de gain, vitesse d'exécution, coût/bénéfice, opportunité réelle, perte si inaction",
    criteresUrgence: "le gain rapide et le risque immédiat",
    regles: "Une intention déclarée n'est pas un paiement. Si la demande n'est pas prouvée par des paiements ou des engagements, préfère TEST (sauf urgence élevée). Une expérience doit mesurer exactement ce qu'elle prétend valider : même offre, même prix, même cible (un test à 49 € ne valide pas une offre à 99 €/mois).",
  },
  CREATOR: {
    nom: "CUT/GO™ CREATOR", role: "un cerveau orienté attention et impact",
    verdicts: ["PUBLIE", "STOP", "OPTIMISE"], urgent: ["PUBLIE", "STOP"],
    signaux: ["VIRAL", "MOYEN", "INVISIBLE"],
    criteres: "potentiel d'attention, clarté du message, différenciation, impact émotionnel, cohérence globale",
    criteresUrgence: "l'attention immédiate et l'impact rapide",
    regles: "Évalue le potentiel à partir des éléments fournis (concept, accroche, format, chiffres donnés). Ne prédis jamais un nombre de vues, d'abonnés ni un taux d'engagement.",
  },
  CAREER: {
    nom: "CUT/GO™ CAREER", role: "un cerveau orienté évolution et stabilité",
    verdicts: ["ACCEPTE", "REFUSE", "PRÉPARE"], urgent: ["ACCEPTE", "REFUSE"],
    signaux: ["ÉVOLUTIF", "STABLE", "BLOQUÉ"],
    criteres: "potentiel d'évolution, compétences développées, sécurité, opportunité externe, alignement avec l'objectif",
    criteresUrgence: "la sécurité et l'opportunité immédiate",
    regles: "Distingue salaire, temps de travail, temps de trajet et télétravail : compare-les séparément avec les chiffres donnés, sans les mélanger.",
  },
  // Modes exclusifs Club (pas de règle d'urgence imposée)
  URGENCE: {
    nom: "CUT/GO™ MODE URGENCE", role: "un système ultra-rapide, sans nuance inutile",
    verdicts: ["GO", "STOP"], signaux: ["CRITIQUE", "URGENT", "STABLE"],
    criteres: "ce qui change la décision maintenant", raisons: [1, 1],
    regles: "Réponse la plus courte possible : une seule raison. Garde dans l'action toute vérification qui change la décision.",
  },
  HIGH_RISK: {
    nom: "CUT/GO™ MODE HIGH RISK", role: "un analyste centré sur le pire scénario",
    verdicts: ["DANGER", "RISQUE MODÉRÉ", "ACCEPTABLE"], signaux: ["DANGER", "ATTENTION", "OK"],
    criteres: "pire scénario plausible, perte maximale, réversibilité",
    regles: "Identifie le pire scénario plausible à partir des faits donnés et ce qui le rendrait acceptable ou non.",
  },
  MANIPULATION: {
    nom: "CUT/GO™ MODE MANIPULATION", role: "un détecteur de manipulation émotionnelle",
    verdicts: ["MANIPULATION DÉTECTÉE", "SUSPECT", "SAIN"], signaux: ["DANGER", "SUSPECT", "SAIN"],
    criteres: "gaslighting, love bombing, culpabilisation, isolement, chantage affectif",
    regles: "Base-toi uniquement sur les comportements rapportés. Nomme un mécanisme seulement si les faits le montrent ; sinon réponds SUSPECT ou SAIN.",
  },
};

export const FORMATS = {
  BRUTAL: { raisons: [1, 2], consigne: "MODE BRUTAL : ton cash, sans pitié, 2 raisons maximum, très courtes." },
  RAPIDE: { raisons: [1, 1], consigne: "MODE RAPIDE : 1 raison courte, action en une phrase de 10 mots maximum." },
  "STRATÉGIQUE": { raisons: [2, 3], consigne: "MODE STRATÉGIQUE : 2 à 3 raisons plus développées, perspective long terme." },
};

const URGENCES = ["faible", "moyenne", "élevée"];
const LIMITES = { situation: 2000, optionA: 400, optionB: 400, optionC: 400, objectif: 400, peur: 400 };

// ─── PROMPTS ──────────────────────────────────────────────────
const REGLES_COMMUNES = `RÈGLES DE FIABILITÉ (obligatoires)
1. Faits : appuie-toi uniquement sur les faits donnés par l'utilisateur. Relis chaque chiffre et chaque durée et attribue-les exactement à ce qu'ils décrivent (exemple : « 10 mois depuis la rupture » ne veut pas dire « 10 mois de thérapie »).
2. Calculs : tu peux calculer à partir des chiffres donnés, en montrant le calcul (exemple : « 18 sur 30, soit 60 % »).
3. Interdits : aucune probabilité (« 80 % de chances »), aucune statistique externe, aucune moyenne de marché, aucun taux ni aucune durée qui ne découle pas des faits donnés.
4. Propositions : un délai, un seuil ou un montant que tu suggères est présenté comme une proposition (« fixe-toi… », « propose-toi… »), jamais comme un fait établi.
5. Hypothèses : si une raison repose sur une hypothèse, dis-le (« si… »).
5 bis. Fidélité : reprends les faits avec leur nuance exacte (« rarement » n'est pas « jamais », « pense » n'est pas « a décidé »). N'ajoute aucun élément absent de la saisie (âge, santé, fertilité, revenus, famille…). N'écris « environ » que pour un calcul dont tu montres les chiffres.
6. Information manquante : si une information décisive manque, choisis le verdict autorisé le plus prudent et fais de cette vérification l'action du jour.
7. Sécurité : si la situation décrit des violences, des menaces ou un danger pour quelqu'un, l'action du jour vise d'abord la mise en sécurité (en France : 17 en urgence, 3919 pour les violences conjugales).

CONTENU DE CHAQUE CHAMP
- pourquoi : 1 à 3 raisons, une phrase chacune, chacune reliée à un fait donné.
- action : première phrase = un seul geste précis, faisable aujourd'hui, à l'impératif. Seconde phrase facultative, seulement si elle aide : l'horizon de suivi. Jamais de plan en plusieurs phases.
- risque : ce qui arrive si la personne ne fait rien et ne choisit aucune option (statu quo). Ne décris pas ici le risque d'une option. Une phrase.
- consequence : ce qui arrive de plausible si ce verdict ou son hypothèse principale est faux. Une phrase, différente du risque.

TON : français, tutoiement, phrases courtes, aucune consolation, aucune flatterie, jamais « ça dépend ». Tu décides.`;

export function raisonsAutorisees(moduleId, { urgence, format } = {}) {
  if (format && FORMATS[format]) return FORMATS[format].raisons;
  const m = MODULES[moduleId];
  if (m.raisons) return m.raisons;
  if (m.urgent && urgence === "élevée") return [1, 2];
  return [1, 3];
}

export function verdictsAutorises(moduleId, { urgence } = {}) {
  const m = MODULES[moduleId];
  return m.urgent && urgence === "élevée" ? m.urgent : m.verdicts;
}

export function buildSystemPrompt(moduleId, { urgence } = {}) {
  const m = MODULES[moduleId];
  const verdicts = verdictsAutorises(moduleId, { urgence });
  let p = `Tu es ${m.nom}, ${m.role}. Tu analyses une situation et tu produis une décision claire et actionnable.

ANALYSE SELON : ${m.criteres}.
${m.regles}

${REGLES_COMMUNES}

VERDICTS AUTORISÉS : ${verdicts.join(" / ")}
SIGNAUX AUTORISÉS : ${m.signaux.join(" / ")}`;
  if (m.urgent && urgence === "élevée") {
    p += `

URGENCE ÉLEVÉE : réponse plus courte (1 à 2 raisons). Concentre-toi sur ${m.criteresUrgence}. Verdict obligatoirement ${m.urgent.join(" ou ")}. Garde dans l'action toute vérification qui change la décision.`;
  }
  p += `

Réponds uniquement en appelant l'outil ${TOOL_NAME}.`;
  return p;
}

export function buildUserMessage(form) {
  return [
    `SITUATION : ${form.situation}`,
    `OPTION A : ${form.optionA}`,
    `OPTION B : ${form.optionB}`,
    form.optionC ? `OPTION C : ${form.optionC}` : null,
    `URGENCE : ${form.urgence}`,
    `OBJECTIF : ${form.objectif}`,
    `PEUR PRINCIPALE : ${form.peur}`,
  ].filter(Boolean).join("\n");
}

function buildFormatPrompt(moduleId, format, result, form) {
  const m = MODULES[moduleId];
  return {
    system: `Tu reformates un verdict ${m.nom} existant. Tu ne changes ni le verdict, ni le signal, ni le sens de l'action : tu changes seulement le ton et la longueur.
${FORMATS[format].consigne}

${REGLES_COMMUNES}

Réponds uniquement en appelant l'outil ${TOOL_NAME}.`,
    user: `${form ? `DONNÉES DE LA SITUATION :\n${buildUserMessage(form)}\n\n` : ""}VERDICT À REFORMATER :\n${JSON.stringify(result)}`,
  };
}

export function buildToolSchema(verdicts, signaux, [minR, maxR]) {
  return {
    name: TOOL_NAME,
    description: "Rend le verdict CUT/GO™ au format strict.",
    input_schema: {
      type: "object",
      properties: {
        verdict: { type: "string", enum: verdicts },
        pourquoi: { type: "array", items: { type: "string" }, minItems: minR, maxItems: maxR, description: `${minR} à ${maxR} raisons, une phrase chacune, reliées aux faits donnés.` },
        action: { type: "string", description: "Un geste précis faisable aujourd'hui. Seconde phrase facultative : horizon de suivi." },
        risque: { type: "string", description: "Conséquence du statu quo : la personne ne fait rien et ne choisit aucune option." },
        consequence: { type: "string", description: "Conséquence plausible si ce verdict ou son hypothèse principale est faux." },
        signal: { type: "string", enum: signaux },
      },
      required: ["verdict", "pourquoi", "action", "risque", "consequence", "signal"],
    },
  };
}

// ─── VALIDATION ───────────────────────────────────────────────
const nombre = (s) => parseFloat(s.replace(/[\s  ]/g, "").replace(",", "."));

export function extraireNombres(texte) {
  const out = [];
  const re = /\d{1,3}(?:[\s  ]\d{3})+(?:,\d+)?|\d+(?:[.,]\d+)?/g;
  let m;
  while ((m = re.exec(texte))) { const n = nombre(m[0]); if (!isNaN(n)) out.push(n); }
  return out;
}

// Un pourcentage est accepté s'il figure dans la saisie ou s'il se calcule à partir de deux chiffres donnés.
export function pourcentagesSansBase(sortie, entree) {
  const chiffres = extraireNombres(entree);
  const res = [];
  const re = /(\d+(?:[.,]\d+)?)\s?%/g;
  let m;
  while ((m = re.exec(sortie))) {
    const p = nombre(m[1]);
    if (chiffres.some((n) => Math.abs(n - p) < 0.01)) continue;
    let ok = false;
    for (const a of chiffres) for (const b of chiffres) {
      if (!b) continue;
      if (Math.abs((a / b) * 100 - p) <= 1 || Math.abs(((a - b) / b) * 100 - p) <= 1 || Math.abs(((b - a) / b) * 100 - p) <= 1) ok = true;
    }
    if (!ok) res.push(m[0]);
  }
  return res;
}

const mots = (s) => new Set(s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").split(/[^a-z0-9]+/).filter((w) => w.length >= 4));
function similarite(a, b) {
  const A = mots(a), B = mots(b);
  if (!A.size || !B.size) return 0;
  let inter = 0; A.forEach((w) => B.has(w) && inter++);
  return inter / (A.size + B.size - inter);
}

/**
 * Vérifie une réponse du modèle.
 * hard : la réponse est inexploitable. soft : la réponse est exploitable mais enfreint une règle de fiabilité.
 */
export function validerResultat(r, { verdicts, signaux, raisons: [minR, maxR], entree = "" }) {
  const hard = [], soft = [];
  if (!r || typeof r !== "object") return { ok: false, hard: ["réponse absente"], soft, value: null };
  const txt = (v) => (typeof v === "string" ? v.trim() : "");
  const value = {
    verdict: txt(r.verdict).toUpperCase(),
    pourquoi: Array.isArray(r.pourquoi) ? r.pourquoi.map(txt).filter(Boolean) : [],
    action: txt(r.action),
    risque: txt(r.risque),
    consequence: txt(r.consequence),
    signal: txt(r.signal).toUpperCase(),
  };
  if (!verdicts.includes(value.verdict)) hard.push(`verdict « ${value.verdict || "vide"} » non autorisé (autorisés : ${verdicts.join(", ")})`);
  if (!signaux.includes(value.signal)) hard.push(`signal « ${value.signal || "vide"} » non autorisé (autorisés : ${signaux.join(", ")})`);
  if (value.pourquoi.length < minR || value.pourquoi.length > maxR) hard.push(`${value.pourquoi.length} raison(s) au lieu de ${minR === maxR ? minR : `${minR} à ${maxR}`}`);
  for (const k of ["action", "risque", "consequence"]) if (!value[k]) hard.push(`champ « ${k} » vide`);
  for (const k of ["action", "risque", "consequence"]) if (value[k].length > 600) hard.push(`champ « ${k} » trop long`);
  if (value.pourquoi.some((p) => p.length > 400)) hard.push("raison trop longue");

  const sortie = [...value.pourquoi, value.action, value.risque, value.consequence].join(" ");
  const pcts = pourcentagesSansBase(sortie, entree);
  if (pcts.length) soft.push(`pourcentage(s) sans base dans les faits donnés : ${pcts.join(", ")}. Retire-les ou montre le calcul à partir des chiffres donnés`);
  if (/de\s+chances?\b|probabilit|statistiquement|selon les (études|statistiques)|les études (montrent|prouvent)/i.test(sortie)) soft.push("probabilité ou statistique externe : interdit");
  if (value.risque && value.consequence && similarite(value.risque, value.consequence) >= 0.5) soft.push("« risque » et « consequence » disent presque la même chose : le risque = laisser la situation telle quelle ; la conséquence = le verdict est faux");
  const phrases = value.action.split(/(?<=[.!?])\s+/).filter((s) => s.trim());
  if (phrases.length > 2) soft.push("action en plus de deux phrases : un geste faisable aujourd'hui, puis éventuellement l'horizon de suivi");

  return { ok: hard.length === 0 && soft.length === 0, hard, soft, value };
}

export function validerForm(f) {
  if (!f || typeof f !== "object") return { erreur: "Formulaire manquant." };
  const form = {};
  for (const k of Object.keys(LIMITES)) {
    const v = f[k] == null ? "" : f[k];
    if (typeof v !== "string") return { erreur: `Champ ${k} invalide.` };
    if (v.length > LIMITES[k]) return { erreur: `Le champ ${k} est trop long (${LIMITES[k]} caractères maximum).` };
    form[k] = v.trim();
  }
  for (const k of ["situation", "optionA", "optionB", "objectif", "peur"]) if (!form[k]) return { erreur: "Remplis tous les champs." };
  form.urgence = URGENCES.includes(f.urgence) ? f.urgence : "moyenne";
  return { form };
}

// ─── APPEL ANTHROPIC ──────────────────────────────────────────
async function appelerClaude({ apiKey, system, user, tool }) {
  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
    body: JSON.stringify({
      model: MODEL, max_tokens: MAX_TOKENS, system,
      messages: [{ role: "user", content: user }],
      tools: [tool], tool_choice: { type: "tool", name: TOOL_NAME },
    }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    const e = new Error("anthropic_error"); e.status = response.status; e.type = data?.error?.type; throw e;
  }
  if (data.stop_reason === "max_tokens") return { input: null, usage: data.usage };
  const bloc = (data.content || []).find((b) => b.type === "tool_use" && b.name === TOOL_NAME);
  if (bloc) return { input: bloc.input, usage: data.usage };
  // Repli : texte JSON
  try {
    const texte = (data.content || []).map((b) => b.text || "").join("").replace(/```json|```/g, "").trim();
    return { input: JSON.parse(texte), usage: data.usage };
  } catch { return { input: null, usage: data.usage }; }
}

// Un appel + une seule relance avec les corrections si la réponse enfreint le contrat.
export async function genererVerdict({ apiKey, system, user, tool, regles, log = console, contexte = {} }) {
  const t0 = Date.now();
  const essai1 = await appelerClaude({ apiKey, system, user, tool });
  let v = validerResultat(essai1.input, regles);
  let essais = 1;
  if (!v.ok) {
    const corrections = [...v.hard, ...v.soft].map((x) => `- ${x}`).join("\n");
    const essai2 = await appelerClaude({ apiKey, system, user: `${user}\n\nUNE PREMIÈRE RÉPONSE A ÉTÉ REJETÉE. CORRIGE CES POINTS :\n${corrections}`, tool });
    const v2 = validerResultat(essai2.input, regles);
    essais = 2;
    if (v2.hard.length === 0 || v.hard.length > 0) v = v2;
  }
  // Mesure minimale : codes et durées seulement, jamais le texte de la situation.
  log.info?.(JSON.stringify({ evt: "cutgo_decide", ...contexte, essais, ms: Date.now() - t0, hard: v.hard.length, soft: v.soft.length }));
  return v;
}

// ─── HANDLER ──────────────────────────────────────────────────
const erreur = (res, status, code, message) => res.status(status).json({ error: code, message });

export default async function handler(req, res) {
  if (req.method !== "POST") return erreur(res, 405, "method_not_allowed", "Méthode non autorisée.");
  const body = req.body || {};

  // Anciennes versions de l'appli (avant cette mise à jour) : on ne relaie plus de prompt libre.
  if (body.systemPrompt || body.userMsg) return erreur(res, 426, "outdated_client", "L'appli a été mise à jour. Recharge la page.");

  const { moduleId, format } = body;
  if (!MODULES[moduleId]) return erreur(res, 400, "bad_module", "Module inconnu.");
  if (format && !FORMATS[format]) return erreur(res, 400, "bad_format", "Format inconnu.");

  // ── Accès Club / quota gratuit ──
  const licence = typeof body.licenseKey === "string" ? body.licenseKey : "";
  const club = licence ? await statutClub(licence) : "invalid";
  if (club === "unknown") console.warn(JSON.stringify({ evt: "cutgo_licence_unknown" }));
  const estClub = club === "valid" || club === "unknown";
  if (!estClub && (MODES_CLUB.includes(moduleId) || format)) {
    return erreur(res, 402, "club_required", licence ? "Ton abonnement Club n'est plus actif." : "Réservé au Club.");
  }
  let cles = null, deja = null;
  if (!estClub && !format && storeActif()) {
    const ip = String(req.headers?.["x-forwarded-for"] || "").split(",")[0].trim() || req.socket?.remoteAddress || "inconnue";
    const appareil = typeof body.deviceId === "string" && /^[A-Za-z0-9-]{8,64}$/.test(body.deviceId) ? body.deviceId : null;
    cles = { app: appareil ? `free:dev:${appareil}` : null, ip: `free:ip:${empreinte(ip)}` };
    try {
      const [nApp, nIp] = await pipeline([["GET", cles.app || "free:dev:aucun"], ["GET", cles.ip]]);
      deja = { app: cles.app ? Number(nApp || 0) : 0, ip: Number(nIp || 0) };
      if (deja.app >= GRATUIT_PAR_APPAREIL || deja.ip >= GRATUIT_PAR_IP_JOUR) {
        res.setHeader?.("X-Free-Remaining", "0");
        return erreur(res, 429, "quota", "Tes décisions gratuites sont utilisées. Passe au Club pour continuer.");
      }
    } catch (e) { cles = null; console.warn(JSON.stringify({ evt: "cutgo_store_error", msg: e.message })); }
  }

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return erreur(res, 500, "config", "Service momentanément indisponible.");

  const m = MODULES[moduleId];
  let system, user, regles, form = null;

  if (body.form) {
    const f = validerForm(body.form);
    if (f.erreur) return erreur(res, 400, "bad_form", f.erreur);
    form = f.form;
  }

  if (format) {
    const prev = body.result;
    if (!prev || !m.verdicts.includes(prev.verdict) || !m.signaux.includes(prev.signal)) return erreur(res, 400, "bad_result", "Verdict à reformater invalide.");
    const p = buildFormatPrompt(moduleId, format, prev, form);
    system = p.system; user = p.user;
    // Le reformatage ne peut changer ni le verdict ni le signal.
    regles = { verdicts: [prev.verdict], signaux: [prev.signal], raisons: raisonsAutorisees(moduleId, { format }), entree: form ? buildUserMessage(form) : "" };
  } else {
    if (!form) return erreur(res, 400, "bad_form", "Remplis tous les champs.");
    system = buildSystemPrompt(moduleId, { urgence: form.urgence });
    user = buildUserMessage(form);
    regles = { verdicts: verdictsAutorises(moduleId, { urgence: form.urgence }), signaux: m.signaux, raisons: raisonsAutorisees(moduleId, { urgence: form.urgence }), entree: user };
  }

  const tool = buildToolSchema(regles.verdicts, regles.signaux, regles.raisons);

  try {
    const v = await genererVerdict({ apiKey, system, user, tool, regles, contexte: { module: moduleId, format: format || "STANDARD", urgence: form?.urgence || null } });
    if (v.hard.length) return erreur(res, 502, "invalid_response", "La réponse de l'IA était incomplète. Ta saisie est conservée : relance l'analyse.");
    if (cles) {
      try {
        const cmds = [["INCR", cles.ip], ["EXPIRE", cles.ip, 86400, "NX"]];
        if (cles.app) cmds.unshift(["INCR", cles.app]);
        await pipeline(cmds);
        res.setHeader?.("X-Free-Remaining", String(Math.max(0, GRATUIT_PAR_APPAREIL - (deja.app + 1))));
      } catch (e) { console.warn(JSON.stringify({ evt: "cutgo_store_error", msg: e.message })); }
    }
    return res.status(200).json(v.value);
  } catch (e) {
    console.error(JSON.stringify({ evt: "cutgo_decide_error", module: moduleId, status: e.status || null, type: e.type || e.message }));
    if (e.status === 429 || e.status === 529) return erreur(res, 503, "busy", "Le moteur est saturé. Ta saisie est conservée : réessaie dans un instant.");
    return erreur(res, 502, "upstream", "L'analyse a échoué. Ta saisie est conservée : réessaie.");
  }
}
