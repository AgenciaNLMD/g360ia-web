/* WR · núcleo del recomendador — lógica pura, sin DOM.
 * Lo usan la web (app.js), los scripts de Node (scripts/recommend.mjs) y, más adelante, la app Android
 * (dentro de un WebView). Si cambiás algo acá, cambia en todos lados.
 *
 *   const C = WRCore.create(window.WR_DATA, window.WR_TAGS);
 *   C.setRank("1");               // rango de las estadísticas (1 = Diamante+)
 *   C.recommend(draft)            // picks ordenados para draft.myRole
 *   C.forecast(draft)             // % de victoria y ventaja por línea
 *   C.gamePlan(draft, forecast)   // "Cómo jugar la partida" (HTML corto)
 *
 * draft = { myRole, mode: "team"|"lane", ally: {top,jungle,mid,adc,support}, enemy: {...},
 *           bans: [], first: "ally"|"enemy", order: { ally: [roles], enemy: [roles] } }
 */
(function (root) {
  const ROLES = [
    { k: "top", n: "Barón" },
    { k: "jungle", n: "Jungla" },
    { k: "mid", n: "Mid" },
    { k: "adc", n: "ADC" },
    { k: "support", n: "Soporte" },
  ];
  const ROLE_KEYS = ROLES.map((r) => r.k);
  const ROLE_NAME = Object.fromEntries(ROLES.map((r) => [r.k, r.n]));
  const TIERS = ["S+", "S", "A", "B", "C", "D"];
  const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const fmt = (n, d = 1) => (n == null ? "–" : (+n).toFixed(d));
  const normq = (s) => String(s).toLowerCase().normalize("NFD").replace(/[^a-z0-9]/g, "");
  const emptyTeam = () => ({ top: null, jungle: null, mid: null, adc: null, support: null });
  const emptyDraft = () => ({
    myRole: "mid",
    mode: "team",
    ally: emptyTeam(),
    enemy: emptyTeam(),
    bans: [],
    first: "ally", // qué equipo tiene el primer pick
    order: { ally: [...ROLE_KEYS], enemy: [...ROLE_KEYS] },
  });
  // Orden de pick: el que elige primero pickea 1, 4-5, 8-9; el otro 2-3, 6-7, 10
  const PICK_SEQ = { first: [1, 4, 5, 8, 9], second: [2, 3, 6, 7, 10] };
  // Apodos que acepta el buscador de bans
  const NICK = { mf: "missfortune", tf: "twistedfate", ww: "warwick", j4: "jarvaniv", asol: "aurelionsol", mundo: "drmundo", yi: "masteryi", lee: "leesin", kog: "kogmaw", xin: "xinzhao", cait: "caitlyn", nunu: "nunuwillump", voli: "volibear", morde: "mordekaiser", heimer: "heimerdinger", fiddle: "fiddlesticks", blitz: "blitzcrank", trynda: "tryndamere", kha: "khazix", cho: "chogath", vel: "velkoz", ks: "ksante", wu: "wukong", mono: "wukong" };

  function create(D, rawTags) {
    let rank = "1";
    const CH = Object.fromEntries(D.champions.map((c) => [c.key, c]));
    const TAGS = {};
    for (const [k, v] of Object.entries(rawTags || {})) {
      // los 4 últimos son opcionales (coach): si faltan quedan null y el coach usa una estimación
      const [dmg, range, front, engage, cc, peel, poke, dive, scale, clear, escape, split, pico] = v.split(/\s+/);
      const opt = (x) => (x == null || x === "-" ? null : +x);
      TAGS[k] = { dmg, range, front: +front, engage: +engage, cc: +cc, peel: +peel, poke: +poke, dive: +dive, scale,
        clear: opt(clear), escape: opt(escape), split: opt(split), pico: pico && pico !== "-" ? pico : null };
    }
    const NO_TAG = { dmg: "AD", range: "M", front: 0, engage: 0, cc: 0, peel: 0, poke: 0, dive: 0, scale: "M", clear: null, escape: null, split: null, pico: null };
    const tag = (k) => TAGS[k] || NO_TAG;
    const name = (k) => CH[k]?.name || k;
    const stat = (k, role, rk = rank) => D.stats[rk]?.[role]?.[k];

    // ---------- matchup: ¿cuánto le gana A a B en esta línea? ----------
    // Devuelve puntos ≈ diferencia de winrate (positivo = A favorecido)
    function lane(a, b, role) {
      const sig = [];
      // Seemeta: winrate real del matchup
      const findSM = (x, y) => {
        const byRole = D.matchups[x] || {};
        const lists = byRole[role] ? [byRole[role]] : Object.values(byRole);
        for (const l of lists) {
          const m = [...l.hard, ...l.easy].find((e) => e.vs === y);
          if (m) return m;
        }
        return null;
      };
      let sm = findSM(a, b);
      let wr = null;
      if (sm) wr = sm.wr;
      else if ((sm = findSM(b, a))) wr = 100 - sm.wr;
      if (wr != null) sig.push(wr - 50);

      // WildRiftCore: ventaja cualitativa (-2..+2) con explicación
      const findWRC = (x, y) => {
        const byRole = D.counters[x] || {};
        const lists = byRole[role] ? [byRole[role], ...Object.values(byRole)] : Object.values(byRole);
        for (const l of lists) {
          const m = l.find((e) => e.vs === y);
          if (m) return m;
        }
        return null;
      };
      let edge = null;
      let text = null;
      const own = findWRC(a, b); // desde la ficha de A: edge = ventaja de B
      const other = findWRC(b, a); // desde la ficha de B: edge = ventaja de A
      if (own) {
        edge = -own.edge;
        text = own;
      } else if (other) {
        edge = other.edge;
      }
      if (edge != null) sig.push(edge * 3);
      const score = sig.length ? sig.reduce((s, x) => s + x, 0) / sig.length : null;
      return { score, wr, edge, text, other: own ? null : other, group: own?.group };
    }

    // Soporte contra el ADC rival (no hay datos de ese cruce): estimación por perfil + el porqué
    function supVsAdc(sup, adc) {
      const s = tag(sup);
      const a = tag(adc);
      let v = 0;
      const why = [];
      if (a.dive === 0) {
        v += s.engage * 0.8 + s.cc * 0.3;
        if (s.engage >= 2) why.push(`castiga a ${name(adc)} (sin escape)`);
      } else if (a.dive >= 2) {
        v += s.cc * 0.3 - s.engage * 0.2;
        if (s.cc >= 2) why.push(`frena a ${name(adc)} con control`);
      }
      if (a.scale === "E") {
        v += s.peel * 0.5 + s.poke * 0.3;
        if (s.peel >= 2) why.push(`aguanta el early de ${name(adc)}`);
      }
      if (a.scale === "L" && a.range === "R") {
        v += s.engage * 0.3 + s.poke * 0.3;
        if (s.poke >= 2 && !why.length) why.push(`no deja farmear a ${name(adc)}`);
      }
      return { score: +(v * 0.7 - 1.2).toFixed(2), why: why[0] || "" };
    }

    // Riesgo de pickear a ciegas: cuántos counters duros y jugados tiene en el rol
    const BLIND = new Map();
    function blindRisk(k, role) {
      const id = k + "|" + role + "|" + rank;
      if (!BLIND.has(id)) {
        const hard = opponents(k, role)
          .filter((m) => m.score <= -3 && (stat(m.b, role)?.pr || 0) >= 1)
          .sort((a, b) => a.score - b.score)
          .map((m) => m.b);
        BLIND.set(id, hard);
      }
      return BLIND.get(id);
    }

    // Sin datos del matchup (ej: Lucian mid): estimación por perfil de los dos campeones
    function laneEstimate(a, b) {
      const ta = tag(a);
      const tb = tag(b);
      let s = 0;
      if (ta.range === "R" && tb.range === "M") s += 1.5;
      if (ta.range === "M" && tb.range === "R") s -= 1.5;
      s += (ta.poke - tb.poke) * 0.6;
      if (tb.dive >= 2) s += ta.cc * 0.4;
      if (ta.dive >= 2) s -= tb.cc * 0.4;
      s += (ta.scale === "E" ? 0.8 : ta.scale === "L" ? -0.8 : 0) - (tb.scale === "E" ? 0.8 : tb.scale === "L" ? -0.8 : 0);
      return +(s * 0.8).toFixed(2);
    }

    // ---------- sinergias ----------
    const SYN_PTS = { S: 4, A: 2.5, B: 1.5 };
    // Sinergia según WildRiftCore, en cualquiera de las dos fichas
    function synergy(a, b) {
      const x = (D.synergies?.[a] || []).find((e) => e.with === b);
      const y = (D.synergies?.[b] || []).find((e) => e.with === a);
      const best = [x, y].filter(Boolean).sort((p, q) => SYN_PTS[q.tier] - SYN_PTS[p.tier])[0];
      return best ? { pts: SYN_PTS[best.tier], tier: best.tier, e: best } : null;
    }
    // Sinergia estimada por perfil (cuando no hay dato): ADC + soporte, o cualquier pareja
    function pairProfile(a, b, roleA, roleB) {
      const ta = tag(a);
      const tb = tag(b);
      const duo = (adc, sup) => {
        let s = 0;
        if (adc.scale === "L" || (adc.dive === 0 && adc.peel <= 1)) s += sup.peel * 0.8; // hypercarry -> peel
        if (adc.scale === "E" || adc.dive >= 1) s += sup.engage * 0.7 + sup.cc * 0.2; // agresivo -> engage
        if (adc.poke >= 2) s += sup.poke * 0.4;
        return s * 0.6;
      };
      if (roleA === "adc" && roleB === "support") return duo(ta, tb);
      if (roleA === "support" && roleB === "adc") return duo(tb, ta);
      // genérico: engage de uno + control/seguimiento del otro, y daño mixto
      let s = (ta.engage * tb.cc + tb.engage * ta.cc) * 0.12;
      if (ta.dmg !== tb.dmg && ta.dmg !== "MIX" && tb.dmg !== "MIX") s += 0.6;
      return s;
    }
    const PAIR_W = { "support|adc": 1.6, "adc|support": 1.6, "jungle|mid": 1.1, "mid|jungle": 1.1, "jungle|top": 0.8, "top|jungle": 0.8 };
    const pairWeight = (r1, r2) => PAIR_W[`${r1}|${r2}`] || 0.5;

    // Todos los aliados con dato de sinergia para un campeón
    function synergyList(a) {
      const map = new Map();
      for (const e of D.synergies?.[a] || []) map.set(e.with, { k: e.with, tier: e.tier, role: e.role || mainRole(e.with), e, own: true });
      for (const [k, list] of Object.entries(D.synergies || {})) {
        const e = list.find((x) => x.with === a);
        if (!e || k === a) continue;
        const prev = map.get(k);
        if (!prev || SYN_PTS[e.tier] > SYN_PTS[prev.tier]) map.set(k, { k, tier: e.tier, role: mainRole(k), e, own: false });
      }
      return [...map.values()].sort((x, y) => SYN_PTS[y.tier] - SYN_PTS[x.tier]);
    }

    // Todos los rivales con datos para un campeón en un rol
    function opponents(a, role) {
      const set = new Set();
      const addSM = (byRole, cb) => {
        const l = byRole?.[role];
        if (l) [...l.hard, ...l.easy].forEach(cb);
      };
      addSM(D.matchups[a], (e) => set.add(e.vs));
      for (const [k, byRole] of Object.entries(D.matchups)) addSM(byRole, (e) => e.vs === a && set.add(k));
      const own = D.counters[a]?.[role] || (role === mainRole(a) ? Object.values(D.counters[a] || {})[0] : null);
      (own || []).forEach((e) => set.add(e.vs));
      for (const [k, byRole] of Object.entries(D.counters)) (byRole[role] || []).forEach((e) => e.vs === a && set.add(k));
      set.delete(a);
      return [...set].map((b) => ({ b, ...lane(a, b, role) })).filter((m) => m.score != null);
    }

    // Rol más jugado del campeón (pick rate en Diamante+)
    function mainRole(k) {
      const c = CH[k];
      if (!c) return "mid";
      let best = c.roles[0] || "mid";
      let pr = -1;
      for (const r of ROLES) {
        const s = stat(k, r.k, "1");
        if (s && s.pr > pr) {
          pr = s.pr;
          best = r.k;
        }
      }
      return best;
    }

    // ---------- draft ----------
    function used(d) {
      return new Set([...Object.values(d.ally), ...Object.values(d.enemy), ...d.bans].filter(Boolean));
    }

    // Número de pick de cada lugar y de quién es el turno
    const pickNo = (d, side, i) => (side === d.first ? PICK_SEQ.first : PICK_SEQ.second)[i];
    function draftTurn(d) {
      return (
        ["ally", "enemy"]
          .flatMap((side) => d.order[side].map((r, i) => ({ side, r, n: pickNo(d, side, i) })))
          .filter((x) => !d[x.side][x.r])
          .sort((a, b) => a.n - b.n)[0] || null
      );
    }

    function teamProfile(keys) {
      const p = { ad: 0, ap: 0, front: 0, engage: 0, cc: 0, peel: 0, poke: 0, dive: 0, n: keys.length, late: 0 };
      for (const k of keys) {
        const t = tag(k);
        if (t.dmg === "AD") p.ad += 1;
        else if (t.dmg === "AP") p.ap += 1;
        else (p.ad += 0.5), (p.ap += 0.5);
        for (const f of ["front", "engage", "cc", "peel", "poke", "dive"]) p[f] += t[f];
        p.late += t.scale === "L" ? 1 : t.scale === "E" ? -1 : 0;
      }
      return p;
    }

    // Picks para d.myRole, de mejor a peor. Cada uno: { k, s, total, meta, laneScore, team, syn, reasons }
    // reasons = [[clase, texto]]: "p" = a favor, "n" = en contra, "" = neutro
    function recommend(d) {
      const role = d.myRole;
      const taken = used(d);
      if (d.ally[role]) taken.delete(d.ally[role]);
      const allies = Object.entries(d.ally).filter(([r, k]) => k && r !== role).map(([, k]) => k);
      const enemies = Object.values(d.enemy).filter(Boolean);
      const ap = teamProfile(allies);
      const ep = teamProfile(enemies);
      // [rival, peso, rol del rival]. En bot lane el soporte pelea contra los dos.
      const laneOpp =
        role === "adc"
          ? [[d.enemy.adc, 1, "adc"], [d.enemy.support, 0.5, "support"]]
          : role === "support"
            ? [[d.enemy.support, 1, "support"], [d.enemy.adc, 1, "adc"]]
            : [[d.enemy[role], 1, role]];
      const opps = laneOpp.filter(([k]) => k);
      const blind = !d.enemy[role]; // mi rival directo todavía no pickeó
      const teamMode = d.mode === "team";

      const pool = D.champions.filter((c) => !taken.has(c.key) && (stat(c.key, role) || c.roles.includes(role)));
      const out = pool.map((c) => {
        const k = c.key;
        const t = tag(k);
        const s = stat(k, role);
        const reasons = [];
        // 1) meta
        let meta = s ? (s.adj - 50) * 1.2 + (3 - s.lvl) * 0.5 : -2.5;
        if (!s) reasons.push(["n", "Poco jugado en este rol"]);
        else if (s.lvl <= 1) reasons.push(["p", `Tier ${TIERS[s.lvl]} en ${ROLE_NAME[role]}`]);

        // 2) línea
        let laneScore = 0;
        for (const [o, w, oRole] of opps) {
          if (role === "support" && oRole === "adc") {
            const sv = supVsAdc(k, o);
            laneScore += sv.score * w;
            if (sv.score >= 1 && sv.why) reasons.push(["p", sv.why[0].toUpperCase() + sv.why.slice(1)]);
            else if (sv.score <= -1.5) reasons.push(["n", `Poco impacto contra ${name(o)}`]);
            continue;
          }
          const m = oRole === role ? lane(k, o, role) : { score: null };
          if (m.score == null) {
            const est = laneEstimate(k, o);
            laneScore += est * w;
            if (w === 1)
              reasons.push([est >= 1 ? "p" : est <= -1 ? "n" : "", `vs ${name(o)}: ${est >= 1 ? "favorable" : est <= -1 ? "desfavorable" : "parejo"} (estimado por perfil, sin datos)`]);
            continue;
          }
          laneScore += m.score * w;
          const detail = m.wr != null ? `${fmt(m.wr)}% WR` : m.edge > 0 ? `ventaja +${m.edge}` : m.edge < 0 ? `desventaja ${m.edge}` : "parejo";
          if (m.score >= 1.5) reasons.push(["p", `Le gana a ${name(o)} (${detail})`]);
          else if (m.score <= -1.5) reasons.push(["n", `Pierde vs ${name(o)} (${detail})`]);
          else reasons.push(["", `Parejo vs ${name(o)}`]);
        }

        // 2b) pick a ciegas: si mi rival todavía no eligió, mejor un campeón con pocos counters duros
        if (blind && s) {
          const hard = blindRisk(k, role);
          if (!hard.length) (laneScore += 1.5), reasons.push(["p", "Seguro para pick a ciegas"]);
          else if (hard.length >= 2) {
            laneScore -= Math.min(4, hard.length * 0.9);
            reasons.push(["n", `A ciegas: lo counterean ${hard.slice(0, 3).map(name).join(", ")}`]);
          }
        }

        // 3) equipo
        let team = 0;
        if (teamMode && (allies.length || enemies.length)) {
          const dmgAD = t.dmg === "AD" ? 1 : t.dmg === "MIX" ? 0.5 : 0;
          const dmgAP = 1 - dmgAD;
          if (allies.length >= 2) {
            const apShare = ap.ap / allies.length;
            if (apShare <= 0.25 && dmgAP >= 0.5) (team += 3 * dmgAP), reasons.push(["p", "Tu equipo necesita daño mágico"]);
            else if (apShare >= 0.75 && dmgAD >= 0.5) (team += 3 * dmgAD), reasons.push(["p", "Tu equipo necesita daño físico"]);
            else if (apShare <= 0.25 && dmgAD === 1 && allies.length >= 3) (team -= 2), reasons.push(["n", "Equipo full AD"]);
            else if (apShare >= 0.75 && dmgAP === 1 && allies.length >= 3) (team -= 2), reasons.push(["n", "Equipo full AP"]);
          }
          if (ap.front < 3 && t.front >= 2) (team += t.front * 1.1), reasons.push(["p", "Aporta frontline"]);
          if (ap.engage < 3 && t.engage >= 2) (team += t.engage * 0.8), reasons.push(["p", "Da engage"]);
          if (ap.cc < 5 && t.cc >= 2) (team += t.cc * 0.5), reasons.push(["p", "Suma control (CC)"]);
          const carries = allies.filter((a) => tag(a).range === "R" && tag(a).scale === "L");
          if ((ep.dive >= 5 || carries.length) && t.peel >= 2) {
            team += t.peel * (ep.dive >= 5 ? 1 : 0.6);
            reasons.push(["p", ep.dive >= 5 ? "Peel contra sus divers" : `Protege a ${carries.map(name).join(", ")}`]);
          }
          if (ep.dive >= 6 && t.range === "R" && t.peel === 0 && t.dive === 0 && t.front === 0) (team -= 1.5), reasons.push(["n", "Frágil contra tanto dive"]);
          if (ep.poke >= 5 && (t.engage >= 2 || t.dive >= 2)) (team += 1.5), reasons.push(["p", "Entra sobre su poke"]);
          if (ep.front >= 6 && t.range === "R" && t.scale === "L") (team += 1.5), reasons.push(["p", "Derrite su frontline"]);
          if (ep.late >= 2 && t.scale === "E") (team += 1), reasons.push(["p", "Castiga antes de que escalen"]);
          if (ep.late <= -2 && t.scale === "L") (team -= 1), reasons.push(["n", "Rival fuerte temprano"]);
          if (enemies.length >= 3 && ep.cc >= 9 && t.range === "M" && t.front === 0) (team -= 1), reasons.push(["n", "Mucho CC rival para un melee frágil"]);
        }

        // 4) sinergia con aliados (ADC <-> soporte pesa más; en modo "ganar la línea" solo cuenta el dúo)
        let syn = 0;
        for (const [ar, ak] of Object.entries(d.ally)) {
          if (!ak || ar === role) continue;
          const duo = (role === "support" && ar === "adc") || (role === "adc" && ar === "support");
          if (!teamMode && !duo) continue;
          const w = pairWeight(role, ar);
          const sy = synergy(k, ak);
          if (sy) {
            syn += sy.pts * w;
            reasons.push(["p", `Sinergia ${sy.tier} con ${name(ak)}${sy.e.type ? ` (${sy.e.type})` : ""}`]);
          } else {
            const pp = pairProfile(k, ak, role, ar);
            syn += pp * w * 0.7;
            if (duo && pp >= 1.5) reasons.push(["p", `Combina con ${name(ak)} (perfil)`]);
            else if (duo && pp < 0.6) reasons.push(["n", `Poca sinergia con ${name(ak)}`]);
          }
        }

        const wLane = teamMode ? 1 : 1.6;
        const total = meta * 0.8 + laneScore * wLane + team + syn;
        return { k, s, total, meta, laneScore, team, syn, reasons };
      });
      return out.sort((a, b) => b.total - a.total);
    }

    // ---------- 3 sugerencias para el draft del juego ----------
    // 1) Línea: counter de tu rival directo. Si todavía no eligió (o tenés first pick), el más fuerte
    //    del meta en tu rol, cuidando que no tenga muchos counters (pick a ciegas).
    // 2) Confort: el mejor de TUS campeones (comfort = claves que juega el usuario en ese rol).
    // 3) Composición: el que más aporta al equipo (daño, frontline, engage, peel) y sinergias.
    // Nunca sugiere baneados ni elegidos (recommend ya los saca) ni repite campeón.
    function draftPicks(d, comfort = []) {
      const role = d.myRole;
      if (!role) return [];
      const all = recommend({ ...d, mode: "team" });
      if (!all.length) return [];
      const blind = !d.enemy[role] && !(role === "support" && d.enemy.adc) && !(role === "adc" && d.enemy.support);
      const out = [];

      // Bot lane: el ADC y el soporte tienen que combinar (regla del usuario).
      // Compañero ya elegido: solo candidatos con sinergia (WildRiftCore o perfil). Todavía no: los flexibles.
      const botRole = role === "adc" ? "support" : role === "support" ? "adc" : null;
      let all2 = all;
      let conPareja = null; // todos los candidatos con su texto de pareja (para el pool, combinen o no)
      if (botRole) {
        const mate = d.ally[botRole];
        const conMate = (r) => {
          const sy = synergy(r.k, mate);
          return { sy, pp: pairProfile(r.k, mate, role, botRole) };
        };
        if (mate) {
          const combina = (min) => all.filter((r) => { const x = conMate(r); return x.sy || x.pp >= min; });
          all2 = combina(1);
          if (all2.length < 3) all2 = combina(0.6);
          all2 = all2.map((r) => {
            const { sy, pp } = conMate(r);
            return { ...r, mateTxt: sy ? `Sinergia ${sy.tier} con ${name(mate)}` : `Combina con ${name(mate)}`, mateScore: sy ? sy.pts : pp };
          });
          conPareja = all.map((r) => all2.find((x) => x.k === r.k) || { ...r, mateTxt: `Combina poco con ${name(mate)}`, mateScore: conMate(r).pp - 4 });
        } else {
          // flexibilidad: cuánto combina con los compañeros más jugados que quedan libres
          const taken = used(d);
          const socios = D.champions.filter((c) => !taken.has(c.key) && (stat(c.key, botRole)?.pr || 0) >= 2).map((c) => c.key);
          all2 = all.map((r) => {
            const vals = socios.map((s) => (synergy(r.k, s)?.pts ?? pairProfile(r.k, s, role, botRole)));
            const flex = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
            return { ...r, mateScore: flex, mateTxt: flex >= 1.2 ? `Combina con casi cualquier ${botRole === "adc" ? "ADC" : "soporte"}` : "" };
          });
        }
        // ADC sin escape contra soporte de gancho o engage fuerte
        const sup = d.enemy.support;
        if (role === "adc" && sup && tag(sup).engage >= 3)
          all2 = all2.map((r) => (tag(r.k).dive === 0 ? { ...r, laneScore: r.laneScore - 1.5, hookTxt: `Sin escape contra ${name(sup)}` } : r));
      }
      const extra = (r) => [r.mateTxt, r.hookTxt].filter(Boolean);
      const mateB = (r) => (r.mateScore || 0) * 0.6;
      const tomar = (kind, label, list, score, why) => {
        const r = list.filter((x) => !out.some((o) => o.k === x.k)).sort((a, b) => score(b) - score(a))[0];
        if (r) out.push({ kind, label: typeof label === "function" ? label(r) : label, k: r.k, name: name(r.k),
          why: why(r) || (comfort.includes(r.k) ? "De tu pool" : tierTxt(r) || "Opción del meta"), wr: r.s ? +r.s.adj.toFixed(1) : null, tier: r.s ? TIERS[r.s.lvl] : null,
          lane: +(r.laneScore || 0).toFixed(1), total: r.total, reasons: r.reasons });
      };
      const pos = (r) => r.reasons.filter(([c]) => c === "p").map(([, t]) => t);
      const tierTxt = (r) => (r.s ? `Tier ${TIERS[r.s.lvl]}` : ""); // el WR ya va al lado del nombre

      const con = (r, txt) => [...extra(r), txt].filter(Boolean).join(" · ");

      // Con pool elegido (2+ disponibles): las 3 salen de TU pool, nunca uno de afuera (29-nov: sugería Zyra
      // mid sin estar en el pool; el jugador elige su pool a mano por parche y quiere jugar eso).
      // En bot con compañero elegido: primero los tuyos que combinan; si no alcanzan, igual los tuyos (avisando
      // que combinan poco) antes que uno de afuera.
      let mios = all2.filter((r) => comfort.includes(r.k));
      const todosMios = (conPareja || all).filter((r) => comfort.includes(r.k));
      if (mios.length < Math.min(3, todosMios.length)) mios = todosMios;
      const etiquetaLinea = (r) => (r.laneScore >= 1 ? "Counter de línea" : r.laneScore > -1 ? "Parejo en línea" : "El que menos sufre");
      if (mios.length >= 2) {
        // Cada lugar se llena primero con los que combinan con tu compañero de bot (regla ADC/soporte)
        const lista = () => {
          const libres = mios.filter((r) => !out.some((o) => o.k === r.k));
          const combinan = libres.filter((r) => !/Combina poco/.test(r.mateTxt || ""));
          return combinan.length ? combinan : libres;
        };
        if (blind)
          tomar("line", "Más segura a ciegas", lista(), (r) => r.meta + Math.min(0, r.laneScore) * 0.5 - blindRisk(r.k, role).length * 1.5 + mateB(r),
            (r) => con(r, [tierTxt(r), r.reasons.find(([, t]) => /ciegas/.test(t))?.[1]].filter(Boolean).join(" · ")));
        else
          tomar("line", etiquetaLinea, lista(), (r) => r.laneScore * 1.6 + r.meta * 0.4 + mateB(r),
            (r) => con(r, r.reasons.find(([c, t]) => c === "p" && /Le gana|favorable|farmear|engage|poke/i.test(t))?.[1] || pos(r)[0] || tierTxt(r)));
        tomar("comfort", "Confort", lista(), (r) => r.total + mateB(r), (r) => con(r, [tierTxt(r), pos(r).find((t) => !/^Tier|Sinergia/.test(t))].filter(Boolean).join(" · ")));
        tomar("comp", "Para la composición", lista(), (r) => r.team + r.syn + r.meta * 0.3 - (r.hookTxt ? 2 : 0),
          (r) => con(r, r.reasons.filter(([c, t]) => c === "p" && !/Tier|Le gana|Sinergia/.test(t)).map(([, t]) => t).slice(0, 2).join(" · ") || tierTxt(r)));
        return out;
      }

      if (blind)
        tomar("line", "Más fuerte del meta", all2, (r) => r.meta + Math.min(0, r.laneScore) * 0.5 + mateB(r),
          (r) => con(r, [tierTxt(r), r.reasons.find(([, t]) => /ciegas/.test(t))?.[1]].filter(Boolean).join(" · ")));
      else
        tomar("line", etiquetaLinea, all2, (r) => r.laneScore * 1.6 + r.meta * 0.4 + mateB(r),
          (r) => con(r, r.reasons.find(([c, t]) => c === "p" && /Le gana|favorable|farmear|engage|poke/i.test(t))?.[1] || pos(r)[0] || tierTxt(r)));

      if (mios.length) tomar("comfort", "Confort", mios, (r) => r.total + mateB(r), (r) => con(r, [tierTxt(r), pos(r).find((t) => !/^Tier|Sinergia/.test(t))].filter(Boolean).join(" · ")));
      else tomar("comfort", "Seguro", all2, (r) => r.meta + (blindRisk(r.k, role).length ? -2 : 1.5) + r.laneScore * 0.3 + mateB(r) - (r.hookTxt ? 3 : 0),
        (r) => con(r, "todavía no sé tus campeones de confort"));

      tomar("comp", "Para la composición", all2, (r) => r.team + r.syn + r.meta * 0.3 - (r.hookTxt ? 2 : 0),
        (r) => con(r, r.reasons.filter(([c, t]) => c === "p" && !/Tier|Le gana|Sinergia/.test(t)).map(([, t]) => t).slice(0, 2).join(" · ") || tierTxt(r)));
      return out;
    }

    // ---------- pronóstico: quién tiene ventaja ----------
    // Todo se mide en "puntos de winrate" y se suma; 50 + diferencia/2 = probabilidad de ganar.
    function compPenalty(keys) {
      const out = [];
      if (keys.length < 3) return out;
      const p = teamProfile(keys);
      const apShare = p.ap / (p.ad + p.ap || 1);
      if (keys.length >= 4 && (apShare <= 0.15 || apShare >= 0.85)) out.push([-2.5, apShare <= 0.15 ? "casi todo daño físico" : "casi todo daño mágico"]);
      if (keys.length >= 4 && p.front < 3) out.push([-2, "sin frontline"]);
      if (keys.length >= 4 && p.engage < 3) out.push([-1.5, "sin engage"]);
      if (p.cc >= 10) out.push([1.5, "mucho control"]);
      if (p.engage >= 8) out.push([1, "mucho engage"]);
      return out;
    }

    function forecast(d) {
      const parts = { meta: 0, lanes: 0, syn: 0, comp: 0 };
      const laneRows = [];
      const side = (team) => Object.entries(team).filter(([, k]) => k);
      const metaOf = ([r, k]) => {
        const s = stat(k, r);
        return s ? s.adj - 50 : -1.5; // fuera de su rol: pequeña penalización
      };
      for (const e of side(d.ally)) parts.meta += metaOf(e);
      for (const e of side(d.enemy)) parts.meta -= metaOf(e);

      for (const r of ROLE_KEYS) {
        const a = d.ally[r];
        const b = d.enemy[r];
        if (!a || !b) continue;
        const m = lane(a, b, r);
        const est = m.score == null;
        const sc = est ? laneEstimate(a, b) : m.score;
        laneRows.push({ r, a, b, sc, est });
        parts.lanes += sc * (r === "jungle" ? 0.25 : 0.4); // una línea ganada no es la partida ganada
      }

      const pairSyn = (team) => {
        let s = 0;
        const e = side(team);
        for (let i = 0; i < e.length; i++)
          for (let j = i + 1; j < e.length; j++) {
            const sy = synergy(e[i][1], e[j][1]);
            if (sy) s += sy.pts * 0.35 * (pairWeight(e[i][0], e[j][0]) >= 1 ? 1.3 : 1);
          }
        return s;
      };
      parts.syn = pairSyn(d.ally) - pairSyn(d.enemy);

      const ca = compPenalty(side(d.ally).map(([, k]) => k));
      const ce = compPenalty(side(d.enemy).map(([, k]) => k));
      parts.comp = ca.reduce((s, x) => s + x[0], 0) - ce.reduce((s, x) => s + x[0], 0);

      const diff = parts.meta + parts.lanes + parts.syn + parts.comp;
      const pct = Math.max(25, Math.min(75, 50 + diff / 2));
      return { pct, parts, laneRows, ca, ce, nA: side(d.ally).length, nE: side(d.enemy).length };
    }

    // ---------- composición ----------
    // Estilo de juego de un equipo según su perfil (teamProfile)
    function teamStyle(p, n) {
      const per = (v) => v / n;
      const scores = {
        teamfight: per(p.engage) + per(p.cc) * 0.6,
        poke: per(p.poke) * 1.3,
        pick: per(p.dive) * 1.1,
        protect: per(p.peel) * 1.1,
      };
      return Object.entries(scores).sort((a, b) => b[1] - a[1])[0][0];
    }
    const STYLE_NAME = { teamfight: "pelea en equipo", poke: "poke y asedio", pick: "picks y flancos", protect: "proteger al carry" };

    // Resumen de la composición de un equipo { rol: campeón }: estilo, reparto de daño, escalado y
    // cuánto tiene de cada cosa ("mucho" | "medio" | "poco", pensado para 5 campeones).
    function compAnalysis(team) {
      const keys = Object.values(team).filter(Boolean);
      if (keys.length < 2) return null;
      const p = teamProfile(keys);
      const n = keys.length;
      const level = (v, hi, mid) => (v * (5 / n) >= hi ? "mucho" : v * (5 / n) >= mid ? "medio" : "poco");
      const late = p.late / n;
      const style = teamStyle(p, n);
      return {
        n,
        style,
        styleName: STYLE_NAME[style],
        ap: Math.round((100 * p.ap) / (p.ad + p.ap || 1)),
        scale: late >= 0.3 ? "tardío" : late <= -0.3 ? "temprano" : "medio",
        front: level(p.front, 7, 4),
        engage: level(p.engage, 7, 4),
        cc: level(p.cc, 10, 6),
        peel: level(p.peel, 7, 4),
        poke: level(p.poke, 6, 3),
        dive: level(p.dive, 8, 5),
      };
    }

    // ---------- guía de TU línea (carga y primeros 30 s) ----------
    // Texto de WildRiftCore condensado y en voseo; los nombres de habilidad que quedaron en inglés
    // ("Devastating Fire (QQ)") pasan a la tecla. Para jungla: qué líneas ganan/pierden y dónde ir.
    const VOS = [[/\bHazle\b/g, "Hacele"], [/\bhazle\b/g, "hacele"], [/\bEvita\b/g, "Evitá"], [/\busa\b/g, "usá"], [/\bUsa\b/g, "Usá"], [/\bLimpia\b/g, "Limpiá"],
      [/\btienes\b/g, "tenés"], [/\bpuedes\b/g, "podés"], [/\bdebes\b/g, "tenés que"], [/\bjuega\b/g, "jugá"], [/\bJuega\b/g, "Jugá"], [/\bcontrolas\b/g, "controlás"],
      [/\bnunca hagas\b/g, "nunca hagas"], [/\bPara ganar\b/g, "Para ganar"], [/\bmantén\b/g, "mantené"], [/\bespera\b/g, "esperá"], [/\bEspera\b/g, "Esperá"], [/\bbusca\b/g, "buscá"], [/\bBusca\b/g, "Buscá"],
      [/\bintentas\b/g, "intentás"], [/\bprioriza\b/g, "priorizá"], [/\bPrioriza\b/g, "Priorizá"], [/\bva a por\b/g, "va a buscar"], [/\bvaya a por\b/g, "vaya a buscar"], [/\bir a por\b/g, "ir a buscar"], [/\bvas a por\b/g, "vas a buscar"],
      [/\bquieres\b/g, "querés"], [/\bsabes\b/g, "sabés"], [/\bestás\b/g, "estás"], [/\bjuegas\b/g, "jugás"], [/\bpierdes\b/g, "perdés"], [/\bganas\b/g, "ganás"]];
    // Hwei tiene 9 habilidades combinadas que los datos dejaron en inglés
    const HWEI = { "Devastating Fire": "QQ", "Severing Bolt": "QW", "Molten Fissure": "QE", "Fleeting Current": "WQ", "Pool of Reflection": "WW", "Stirring Lights": "WE",
      "Grim Visage": "EQ", "Gaze of the Abyss": "EW", "Crushing Maw": "EE", "Spiraling Despair": "la R", "Subject of Torment": "la E", Torment: "la E", "the Visionary": "Hwei", Visionary: "Hwei" };
    // Regla del usuario (27-nov): las habilidades se nombran 1ra, 2da, 3ra y ulti (no Q/W/E/R)
    const SLOT = { Q: "1ra", W: "2da", E: "3ra", R: "ulti" };
    const teclas = (t) => t
      .replace(/\b([QWE])([QWE])\b/g, (_, a, b) => `${SLOT[a]}+${SLOT[b]}`) // combinadas de Hwei
      .replace(/\b(la|La|tu|Tu|su|Su|una|un|cada|el|con|sin|y|o) ([QWER])\b/g, (_, art, k) => `${art} ${SLOT[k]}`)
      .replace(/\b([QWER])(?= de )/g, (k) => SLOT[k]);
    // Imperativo de tú con pronombre pegado -> voseo: "Oblígalo" -> "Obligalo", "Colócate" -> "Colocate" (30-nov).
    // Los gerundios ("usándolo") se escriben igual en voseo; "límite" no es un verbo.
    const NO_VERBO = new Set(["límite", "Límite", "élite", "Élite"]);
    const enclitico = (s) => s.replace(/\p{L}+/gu, (w) => {
      // fuera: gerundios, adjetivos en -iles (fáciles, débiles), infinitivo + 2 pronombres (quitártelo lleva tilde)
      if (NO_VERBO.has(w) || /ndo/.test(w) || /iles$/.test(w) || /[áéí]r(se|te|me|nos)(lo|la|los|las|le|les)$/.test(w)) return w;
      const m = w.match(/^(\p{L}*?)([áéíóú])([^áéíóú\P{L}]*[aei])(te|lo|la|le|los|las|les|me)$/u);
      return m ? m[1] + "aeiou"["áéíóú".indexOf(m[2])] + m[3] + m[4] : w;
    });
    const limpiar = (t) => teclas(enclitico(VOS.reduce((s, [re, r]) => s.replace(re, r), String(t || "")))
      .replace(/\b[A-Z][\w']*(?: [A-Z][\w']*| of| the)*\s*\(([QWE]{2})\)/g, "$1")
      .replace(new RegExp(`\\b(${Object.keys(HWEI).join("|")})\\b`, "g"), (x) => HWEI[x])
      .replace(/\b(El|el) Hwei\b/g, "Hwei"))
      .replace(/\*/g, "").replace(/\s+/g, " ").trim();
    // Wild Rift dura ~15-20 min: se descartan consejos de LoL que hablan del minuto 18 en adelante
    const frases = (t) => limpiar(t).split(/(?<=\.)\s+/).filter((s) => s && !/minutos?\s*(1[89]|[2-9]\d)/i.test(s));
    function matchupText(a, b, role) {
      const own = (D.counters[a]?.[role] || []).find((e) => e.vs === b);
      if (own) return { e: own, flip: false };
      const other = (D.counters[b]?.[role] || []).find((e) => e.vs === a);
      return other ? { e: other, flip: true } : null;
    }
    // ---------- bans: a quién bloquear en la fase de bloqueos ----------
    // Lo más peligroso para TU línea: fuerte en tu rol (WR ajustado y tier), muy jugado/baneado, y sobre
    // todo lo que le gana a tus campeones de confort. No sugiere banear lo que vos jugás.
    /* `primero`: pickeás 1ro de todo el draft. Entonces un S+ de tu rol no se banea: se sugiere
       pickearlo (pick: true). Cada uno trae `vs` (tu campeón que más pierde con él) y `dif` (cuánto). */
    function banPicks(d, comfort = [], n = 3, primero = false) {
      const role = d.myRole;
      if (!role) return [];
      const taken = new Set([...(d.bans || []), ...Object.values(d.ally), ...Object.values(d.enemy)].filter(Boolean));
      // Tus campeones a proteger: solo los que todavía podés jugar (28-nov: sugería banear a Zyra por tu Sylas
      // con Sylas ya baneado)
      const mine = comfort.filter((k) => CH[k] && !taken.has(k));
      const pool = Object.keys(D.stats[rank]?.[role] || {}).filter((k) => CH[k] && !taken.has(k) && !mine.includes(k));
      // Regla del usuario (30-nov): primero los MÁS ROTOS que de verdad se juegan y que le ganan a alguno de los
      // tuyos; no importa a cuántos. Lo que casi no se juega (Kassadin, Lissandra, Zyra mid) no se banea, y lo que tu
      // pool castiga (Brand) tampoco: mejor que lo pickeen. Un cruce pesa menos si tu campeón está en mejor tier.
      const JUEGA = 4; // % de pick mínimo para gastar un ban
      const out = pool.map((k) => {
        const s = stat(k, role);
        let peor = null; // de los tuyos que pierden, el de mejor tier (el que más te duele perder)
        for (const c of mine) {
          const m = lane(c, k, role);
          if (!m) continue;
          const mc = stat(c, role);
          const ef = m.score + Math.max(0, mc ? s.lvl - mc.lvl : 0); // tu campeón en mejor tier: el cruce asusta menos
          if (ef <= -2 && (!peor || (mc?.lvl ?? 9) < peor.lvl || ((mc?.lvl ?? 9) === peor.lvl && ef < peor.sc))) peor = { c, sc: ef, lvl: mc?.lvl ?? 9 };
        }
        const juega = s.pr >= JUEGA;
        const why = [`Tier ${TIERS[s.lvl]} en ${ROLE_NAME[role]}`];
        if (peor) why.push(`le gana a tu ${name(peor.c)}`);
        else if (s.br >= 15) why.push(`lo banea el ${Math.round(s.br)} %`);
        // grupo: 0 = rompe y te gana · 1 = rompe (sin pool) · 2 = rompe pero tu pool lo castiga · 3 = casi no se juega
        const grupo = !juega ? 3 : peor ? 0 : mine.length ? 2 : 1;
        return { k, name: name(k), wr: +s.adj.toFixed(1), tier: TIERS[s.lvl], lvl: s.lvl, grupo, pop: s.pr + s.br, adj: s.adj,
          contra: peor ? peor.lvl : 9, pick: false, vs: peor ? peor.c : null, dif: peor ? Math.round(peor.sc) : null, why: why.join(" · ") };
      });
      // rotos primero (tier), después el que le gana a tu campeón de mejor tier, después el más jugado/baneado
      out.sort((x, y) => Math.min(x.grupo, 1) - Math.min(y.grupo, 1) || (x.grupo >= 2) - (y.grupo >= 2) || x.grupo - y.grupo ||
        x.lvl - y.lvl || x.contra - y.contra || y.pop - x.pop || y.adj - x.adj);
      // Con el 1er pick: el mejor S+ de los candidatos se sugiere pickearlo (uno solo, va al final)
      const p = primero ? out.slice(0, n).find((x) => x.lvl === 0) : null;
      const bans = out.filter((x) => x !== p).slice(0, p ? n - 1 : n);
      if (p) Object.assign(p, { pick: true, vs: null, dif: null, why: `Tenés el 1er pick: mejor pickealo que banearlo · Tier S+ en ${ROLE_NAME[role]}` });
      return (p ? [...bans, p] : bans).map(({ lvl, grupo, pop, adj, contra, ...x }) => x);
    }

    function laneGuide(d) {
      const role = d.myRole;
      const me = role && d.ally[role];
      if (!me) return null;
      const f = forecast(d);
      const out = { role, me, rows: [] };
      const add = (k, t) => t && out.rows.push([k, t]);
      if (role === "jungle") {
        const ej = d.enemy.jungle;
        out.title = ej ? `${name(me)} vs ${name(ej)} (jungla)` : `${name(me)} en la jungla`;
        if (ej) {
          const m = matchupText(me, ej, "jungle");
          const sc = (f.laneRows.find((x) => x.r === "jungle") || {}).sc ?? 0;
          add("Tu duelo", `${sc >= 1 ? "Le ganás" : sc <= -1 ? "Te gana" : "Parejo"}. ${m && !m.flip ? frases(m.e.summary).slice(-1)[0] || "" : ""}`);
        }
        const bot = (r) => f.laneRows.find((x) => x.r === r);
        const lineas = [["top", "Top"], ["mid", "Mid"], ["adc", "Bot"]].map(([r, n]) => {
          const x = r === "adc" ? [bot("adc"), bot("support")].filter(Boolean) : [bot(r)].filter(Boolean);
          if (!x.length) return null;
          const sc = x.reduce((s, y) => s + y.sc, 0) / x.length;
          const quien = x.map((y) => `${name(y.a)} vs ${name(y.b)}`).join(" y ");
          return { r, n, sc, quien };
        }).filter(Boolean);
        const gana = lineas.filter((l) => l.sc >= 1).sort((a, b) => b.sc - a.sc);
        const pierde = lineas.filter((l) => l.sc <= -1).sort((a, b) => a.sc - b.sc);
        add("Ventaja", gana.map((l) => `${l.n} (${l.quien})`).join(" · ") || "ninguna línea clara");
        add("Desventaja", pierde.map((l) => `${l.n} (${l.quien})`).join(" · ") || "ninguna línea clara");
        if (gana[0]) add("Dónde ir", `Gankeá ${gana[0].n}: ganan la línea y con tu ayuda la rompen. Después rotá a ${pierde[0] ? pierde[0].n : "objetivos"}.`);
        if (pierde[0]) add("Cubrí", `${pierde[0].n} va a sufrir: no la dejes caer antes del primer dragón; si te pide ayuda, contragankeá en vez de invadir.`);
        return out;
      }
      const opp = d.enemy[role];
      // En bot la línea es 2 contra 2: los dos rivales cuentan
      out.rivals = role === "adc" || role === "support" ? [d.enemy.adc, d.enemy.support].filter(Boolean) : [opp].filter(Boolean);
      out.title = out.rivals.length ? `${name(me)} vs ${out.rivals.map(name).join(" y ")}` : name(me);
      if (!opp) return out;
      const row = f.laneRows.find((x) => x.r === role);
      const m = matchupText(me, opp, role);
      const sc = row ? row.sc : 0;
      out.verdict = sc >= 1 ? "ventaja tuya" : sc <= -1 ? "línea difícil" : "pareja";
      if (m && !m.flip) {
        const s = frases(m.e.summary);
        add("La clave", s.slice(0, 2).join(" "));
        const ad = frases(m.e.adapt);
        const crit = ad.find((x) => /^Momento crítico/.test(x));
        const evita = ad.find((x) => /^Evitá/.test(x));
        const senal = ad.find((x) => /^Buenas señales/.test(x));
        add("Cómo jugarla", ad.filter((x) => x !== crit && x !== evita && x !== senal).slice(0, 2).join(" "));
        add("Momento crítico", crit && crit.replace(/^Momento crítico:\s*/, ""));
        add("Evitá", evita && evita.replace(/^Evitá\s*/, ""));
        add("Vas bien si", senal && senal.replace(/^Buenas señales:\s*/, ""));
      } else if (m && m.flip) {
        // El texto sale de la página del RIVAL ("hard" = a él le cuesta contra vos) y está escrito en segunda persona
        // para él: no se copia (29-nov: decía "Sylas suele ganarte" con ventaja tuya y "tu 2da" por la de él).
        const aEl = m.e.group === "hard" || m.e.group === "unfavorable";
        add("La clave", `${name(opp)} ${aEl ? "la tiene difícil contra vos" : "suele ganarte esta línea"}.`);
        for (const [k, t] of perfilLinea(me, out.rivals, d)) if (k !== "La clave") add(k, t);
      } else for (const [k, t] of perfilLinea(me, out.rivals, d)) add(k, t);
      const ej = d.enemy.jungle;
      const aj = d.ally.jungle;
      if (ej && role !== "jungle") add("Jungla", `Cuidá el río por ${name(ej)}${aj ? `; ${name(aj)} es tu jungla, pedile el gank cuando ${name(opp)} gaste sus habilidades` : ""}.`);
      return out;
    }

    // Sin texto de WildRiftCore para el cruce: consejos por perfil (alcance, engage, escalado, poke)
    function perfilLinea(me, rivals, d) {
      const t = tag(me);
      const rows = [];
      if (!rivals.length) return rows;
      const n = (ks) => ks.map(name).join(" y ");
      const melee = rivals.filter((k) => tag(k).range === "M");
      const entran = rivals.filter((k) => tag(k).engage >= 2 || tag(k).dive >= 2);
      const tempranos = rivals.filter((k) => tag(k).scale === "E");
      const sinEscape = rivals.filter((k) => tag(k).range === "R" && tag(k).dive === 0 && tag(k).engage === 0);
      const clave = [];
      if (t.range === "R" && melee.length) clave.push(`Tenés más alcance que ${n(melee)}: pegale cada vez que se acerque a los súbditos.`);
      if (entran.length) clave.push(`${n(entran)} ${entran.length > 1 ? "entran" : "entra"} encima tuyo: ${t.cc >= 2 ? "guardá tu control para cuando salte" : "guardá tu escape para cuando salte"}.`);
      if (!clave.length && t.poke >= 2) clave.push("Pokeá desde lejos cuando vayan a farmear.");
      if (clave.length) rows.push(["La clave", clave.join(" ")]);
      const como = [];
      if (tempranos.length && t.scale !== "E") como.push(`${n(tempranos)} ${tempranos.length > 1 ? "pegan" : "pega"} fuerte temprano: ${t.range === "R" ? "pegale de lejos, pero " : ""}no aceptes peleas largas los primeros niveles. Desde el nivel 6 escalás mejor.`);
      else if (t.scale === "E" && rivals.some((k) => tag(k).scale === "L")) como.push("Sos más fuerte temprano: buscá pelear ya y sacá ventaja antes de que escalen.");
      if (sinEscape.length && (t.engage >= 2 || t.cc >= 2)) como.push(`${n(sinEscape)} no ${sinEscape.length > 1 ? "tienen" : "tiene"} escape: si le acertás tu control, muere.`);
      if (d.myRole === "support" && d.ally.adc && t.peel >= 2) como.push(`Tu trabajo es cuidar a ${name(d.ally.adc)}.`);
      if (como.length) rows.push(["Cómo jugarla", como.join(" ")]);
      if (entran.length) rows.push(["Evitá", `pararte cerca de los arbustos sin visión: ${n(entran)} te ${entran.length > 1 ? "van" : "va"} a saltar.`]);
      return rows;
    }

    // ---------- tu partida por fases: early (1-5), mid (6-14 min), late (15+) ----------
    // Personal: qué hacés VOS según tu rol, tu línea, el escalado de los dos equipos y las amenazas.
    function phasePlan(d) {
      const role = d.myRole;
      const me = role && d.ally[role];
      if (!me) return null;
      const f = forecast(d);
      const keysA = Object.values(d.ally).filter(Boolean);
      const keysE = Object.values(d.enemy).filter(Boolean);
      if (!keysE.length) return null;
      const A = teamProfile(keysA);
      const E = teamProfile(keysE);
      const t = tag(me);
      const dLate = A.late / keysA.length - E.late / keysE.length;
      const row = f.laneRows.find((x) => x.r === role);
      const sc = row ? row.sc : 0;
      const n = (k) => name(k);
      const peor = [...keysE].sort((a, b) => tag(b).dive + tag(b).engage - (tag(a).dive + tag(a).engage))[0];
      const carryE = keysE.filter((k) => tag(k).scale === "L").sort((a, b) => (stat(b, mainRole(b))?.adj || 50) - (stat(a, mainRole(a))?.adj || 50))[0] || d.enemy.adc || d.enemy.mid;
      const ganan = f.laneRows.filter((x) => x.r !== role && x.sc >= 1).map((x) => ROLE_NAME[x.r]);
      const early =
        role === "jungle"
          ? `Arrancá del lado de ${ganan[0] || "tu mejor línea"} y buscá el primer gank antes del minuto 3. Controlá al jungla rival por el lado donde tus líneas tienen prioridad.`
          : sc >= 1
            ? `Ganás la línea: ${t.poke >= 2 ? "pokeá" : "pegale"} cuando vaya a farmear y empujá para tener prioridad. Con prioridad, acompañá a tu jungla al primer ${role === "top" ? "Heraldo" : "dragón"}.`
            : sc <= -1
              ? `Línea difícil: farmeá bajo torre, no cambies golpes sin tu jungla y pedí visión en el río. Tu objetivo es llegar parejo al nivel 5.`
              : `Línea pareja: ganá la prioridad de la wave y pelea solo cuando ${n(d.enemy[role] || me)} gaste sus habilidades.`;
      const rota = { mid: "Con tu ulti (nivel 5) rotá a la línea donde haya ventaja y llegá primero al río para cada dragón.",
        top: "Presioná la línea de Barón y aprovechá el Heraldo: si el rival se va de la línea, tomá la torre.",
        jungle: "Jugá alrededor de los dragones y el Heraldo: ganá cada objetivo que tu línea con ventaja te deje.",
        adc: "Después de la primera torre, agrupate en mid con tu soporte y farmeá las waves laterales seguras.",
        support: "Poné visión en el río y la jungla rival antes de cada dragón; acompañá a quien vaya a rotar." }[role];
      // El escalado es del EQUIPO (30-nov: decía "Escalás mejor" con Ahri vs Vladimir, que escala más que vos)
      const rivalL = role !== "jungle" && d.enemy[role] && tag(d.enemy[role]).scale === "L" && t.scale !== "L" ? d.enemy[role] : null;
      const ojoRival = rivalL ? ` Ojo: ${n(rivalL)} escala más que vos, no le regales oro en la línea.` : "";
      const ritmo = dLate >= 0.35 ? `Tu equipo escala mejor: no fuercen peleas parejas, farmeá y llegá a tus ítems.${ojoRival}`
        : dLate <= -0.35 ? "El rival escala mejor: esta es tu ventana, forzá objetivos antes del Barón (11:00)."
        : `Escalado parejo: gana el que llegue primero a los objetivos.${ojoRival}`;
      const ofensivo = t.front >= 2 || t.engage >= 2 || t.dive >= 2;
      const late = ofensivo
        ? `En las peleas ${t.engage >= 2 ? "iniciá" : "entrá"} sobre ${n(carryE)}, su carry, cuando hayan gastado su control.`
        : `En las peleas pegá desde atrás y no te adelantes: ${n(peor)} te va a buscar, guardá tu escape para él.`;
      return { early, mid: `${rota} ${ritmo}`, late: `${late} ${t.scale === "L" ? "Sos de los que más escalan: tu equipo juega para vos." : ""}`.trim() };
    }

    // ---------- plan de juego ----------
    // Lista de consejos en HTML corto (<b>…</b>; los nombres van escapados)
    function gamePlan(d, f) {
      const allies = Object.entries(d.ally).filter(([, k]) => k);
      const enemies = Object.entries(d.enemy).filter(([, k]) => k);
      if (allies.length < 2 || enemies.length < 2) return [];
      const keysA = allies.map(([, k]) => k);
      const keysE = enemies.map(([, k]) => k);
      const ap = teamProfile(keysA);
      const ep = teamProfile(keysE);
      const top = (keys, f, n = 2) => [...keys].sort((x, y) => tag(y)[f] - tag(x)[f]).filter((k) => tag(k)[f] >= 2).slice(0, n);
      const list = (ks) => ks.map((k) => esc(name(k))).join(" y ");
      const tips = [];

      // 1) Win condition según el estilo de la composición
      const myStyle = teamStyle(ap, keysA.length);
      const carriesA = keysA.filter((k) => tag(k).scale === "L" && (tag(k).range === "R" || tag(k).dmg !== "AD"));
      const mainCarry = carriesA.sort((a, b) => (stat(b, mainRole(b))?.adj || 50) - (stat(a, mainRole(a))?.adj || 50))[0] || d.ally.adc || d.ally.mid;
      const WC = {
        teamfight: () => `<b>Win condition: pelea 5 contra 5 en objetivos.</b> Iniciá con ${list(top(keysA, "engage")) || "tu engage"} y que el resto siga con su control. Forzá las peleas en dragón y Barón, no en la jungla abierta.`,
        poke: () => `<b>Win condition: poke y asedio.</b> Bajales vida con ${list(top(keysA, "poke")) || "tu poke"} antes de cada objetivo y tomá torres sin entrar a pelear de frente. No les des engage gratis.`,
        pick: () => `<b>Win condition: picks y flancos.</b> ${list(top(keysA, "dive")) || "Tus divers"} buscan a jugadores aislados o su backline. Poné visión en la jungla rival y jugá a atrapar a alguien antes del objetivo.`,
        protect: () => `<b>Win condition: proteger a ${esc(name(mainCarry))}.</b> El equipo juega alrededor de tu carry. ${list(top(keysA, "peel")) || "Tu soporte"} se queda a su lado para frenar a los que entren, y ${esc(name(mainCarry))} pega desde atrás.`,
      };
      tips.push(WC[myStyle]());

      // 2) Ritmo: ¿quién escala mejor?
      const lateA = ap.late / keysA.length;
      const lateE = ep.late / keysE.length;
      if (lateA - lateE >= 0.35)
        tips.push(`<b>Tu equipo escala mejor que el rival.</b> Aguanten el early, farmeá y evitá peleas parejas hasta tener tus primeros ítems. Cediles algún dragón temprano antes que pelear en desventaja.`);
      else if (lateE - lateA >= 0.35)
        tips.push(`<b>El rival escala mejor.</b> Tu ventana es el early y el mid game: invadí, peleá los primeros dragones y el Heraldo, y cerrá la partida antes del ancestral (19:00).`);
      else tips.push(`<b>Escalado parejo.</b> La partida se decide por objetivos: priorizá los dragones y llegá primero a las peleas con la visión puesta.`);

      // 3) Líneas: dónde jugar
      const best = [...f.laneRows].sort((a, b) => b.sc - a.sc)[0];
      const worst = [...f.laneRows].sort((a, b) => a.sc - b.sc)[0];
      if (best && best.sc >= 1.5)
        tips.push(`<b>Tu mejor línea: ${ROLE_NAME[best.r]}</b> (${esc(name(best.a))} vs ${esc(name(best.b))}). ${
          best.r === "jungle" ? "Tu jungla gana el duelo: invadí y robale campamentos." : "El jungla puede gankearla para hacerla crecer y que después rote a ayudar."
        }`);
      if (worst && worst.sc <= -1.5)
        tips.push(`<b>Línea difícil: ${ROLE_NAME[worst.r]}</b> (${esc(name(worst.a))} vs ${esc(name(worst.b))}). Que juegue seguro bajo torre y farmee. El jungla debería cubrirla en vez de forzar ganks del otro lado.`);

      // 4) Amenazas del rival
      const engE = top(keysE, "engage", 1)[0];
      const carryE = keysE.filter((k) => tag(k).scale === "L").sort((a, b) => (stat(b, mainRole(b))?.adj || 50) - (stat(a, mainRole(a))?.adj || 50))[0];
      if (engE) tips.push(`<b>Cuidado con ${esc(name(engE))}:</b> es su fuente de engage. Peleá cuando haya usado su habilidad clave (normalmente la R) o guardá Flash para esquivarla.`);
      if (carryE) tips.push(`<b>Focus en ${esc(name(carryE))}:</b> es su carry de late. ${ap.dive >= 6 ? "Tus divers tienen que saltarle encima en cada pelea." : "Presionalo en su línea temprano para que no escale."}`);
      if (ep.dive >= 6 && ap.peel < 4) tips.push(`<b>El rival tiene mucho dive.</b> Jugá agrupados y no dejes a tus carries solos. Rinden ítems defensivos como Ángel guardián o Reloj de arena.`);

      // 5) Ítems según daño rival
      const share = ep.ad / (ep.ad + ep.ap || 1);
      if (keysE.length >= 3 && share >= 0.75) tips.push(`<b>El rival es casi todo daño físico (${Math.round(share * 100)}%).</b> La armadura rinde mucho: los tanques y bruisers pueden ir con armadura completa.`);
      if (keysE.length >= 3 && share <= 0.25) tips.push(`<b>El rival es casi todo daño mágico (${Math.round((1 - share) * 100)}%).</b> Conviene armar resistencia mágica.`);
      return tips;
    }

    // ---------- roles rivales (en el draft del juego no se ven) ----------
    // Reparto más probable: el que maximiza el pick rate de cada campeón en su rol (Diamante+).
    // Devuelve un equipo { rol: campeón }. Es una estimación: la pantalla de carga la confirma.
    function guessRoles(keys) {
      const ks = keys.filter(Boolean).slice(0, 5);
      let best = {};
      let bs = -Infinity;
      const team = {};
      const go = (i, score) => {
        if (i === ks.length) {
          if (score > bs) (bs = score), (best = { ...team });
          return;
        }
        for (const r of ROLE_KEYS) {
          if (team[r]) continue;
          team[r] = ks[i];
          go(i + 1, score + Math.log((stat(ks[i], r, "1")?.pr || 0) + 0.05));
          delete team[r];
        }
      };
      go(0, 0);
      return Object.assign(emptyTeam(), best);
    }

    // ---------- buscar campeón por texto (bans escritos a mano) ----------
    // Primero los que empiezan igual, después los que lo contienen; a igual coincidencia, el más baneado
    function suggest(text, exclude = new Set()) {
      const q = normq(text);
      if (!q) return [];
      const scored = [];
      if (NICK[q] && CH[NICK[q]] && !exclude.has(NICK[q])) scored.push([-1, CH[NICK[q]]]);
      for (const c of D.champions) {
        if (exclude.has(c.key)) continue;
        const n = normq(c.name);
        const pos = n.startsWith(q) ? 0 : c.key.startsWith(q) ? 1 : n.includes(q) ? 2 : -1;
        if (pos >= 0) scored.push([pos, c]);
      }
      const banRate = (k) => Math.max(0, ...ROLES.map((r) => stat(k, r.k)?.br || 0));
      return scored.sort((a, b) => a[0] - b[0] || banRate(b[1].key) - banRate(a[1].key)).map((x) => x[1]);
    }

    // ---------- runas: la página recomendada (WildRiftCore) adaptada a esta partida ----------
    // RUNES = window.WR_RUNES (catálogo y lugar de cada ícono). cur = lo que tenés puesto
    // (WRReader.readRunes), o null. Devuelve la página sugerida, los motivos y qué tocar.
    function runeIndex(RUNES) {
      const ix = {};
      RUNES.keystones.forEach(([k, n], i) => (ix[k] = { k, name: n, key: true, i }));
      RUNES.branches.forEach((b, bi) => b.rows.forEach((row, r) => row.forEach(([k, n], i) => (ix[k] = { k, name: n, branch: b.k, bi, row: r, i, n: row.length }))));
      return ix;
    }
    // Situaciones de WildRiftCore ("Contra control de masas", ...) según el equipo rival
    function runeSituation(ctx, d) {
      const E = Object.values(d.enemy).filter(Boolean);
      if (!E.length) return null;
      const lista = (ks) => ks.slice(0, 3).map(name).join(", ");
      const c = ctx.toLowerCase();
      if (/control/.test(c)) {
        const cc = E.filter((k) => tag(k).cc >= 2);
        return cc.length >= 3 ? `tienen mucho control (${lista(cc)}): más tenacidad` : null;
      }
      if (/burst|asesin|explosi/.test(c)) {
        const b = E.filter((k) => tag(k).dive >= 3);
        return b.length >= 2 ? `tienen mucho daño explosivo que te salta encima (${lista(b)})` : null;
      }
      if (/tanque|frontline/.test(c)) {
        const t = E.filter((k) => tag(k).front >= 2);
        return t.length >= 2 ? `tienen varios tanques (${lista(t)})` : null;
      }
      if (/poke/.test(c)) {
        const p = E.filter((k) => tag(k).poke >= 2);
        return p.length >= 3 ? `te van a pokear mucho (${lista(p)})` : null;
      }
      if (/\bap\b|mágic|magic/.test(c)) {
        const ap = E.filter((k) => tag(k).dmg === "AP");
        return ap.length >= 3 ? `casi todo su daño es mágico (${lista(ap)})` : null;
      }
      if (/\bad\b|físic|fisic/.test(c)) {
        const ad = E.filter((k) => tag(k).dmg === "AD");
        return ad.length >= 4 ? `casi todo su daño es físico (${lista(ad)})` : null;
      }
      if (/melee|cuerpo/.test(c)) {
        const m = E.filter((k) => tag(k).range === "M");
        return m.length >= 4 ? `casi todos pelean cuerpo a cuerpo (${lista(m)})` : null;
      }
      return null;
    }
    function runePlan(d, RUNES, cur) {
      const me = d.myRole && d.ally[d.myRole];
      const b = me && D.builds?.[me];
      if (!b || !RUNES) return null;
      const ix = runeIndex(RUNES);
      const al = (k) => (RUNES.aliases || {})[k] || k;
      const val = (k, clave) => (ix[al(k)] && !!ix[al(k)].key === clave ? al(k) : null); // las que el juego no tiene: null
      const page = { keystone: val(b.keystone, true), runes: b.runes.slice(0, 3).map((k) => val(k, false)), secRune: val(b.runes[3], false) };
      const pr = page.runes.filter(Boolean);
      if (!page.keystone || !pr.length) return null;
      // las 3 primeras tienen que ser de una misma rama, una por fila
      if (pr.some((k) => ix[k].branch !== ix[pr[0]].branch)) return null;
      const motivos = {}; // runa -> por qué cambia respecto de la base
      for (const s of b.sit || []) {
        const por = runeSituation(s.ctx, d);
        const tk = val(s.to, false);
        const to = tk && ix[tk];
        if (!por || !to || page.runes.includes(tk) || page.secRune === tk) continue;
        // reemplaza a la runa "from" o a la que ocupa la misma fila de la misma rama
        const mismo = (k) => k && (k === al(s.from) || (ix[k].branch === to.branch && ix[k].row === to.row));
        const i = page.runes.findIndex(mismo);
        if (i >= 0 && ix[pr[0]].branch === to.branch) page.runes[i] = tk;
        else if (page.secRune && ix[page.secRune].branch === to.branch && mismo(page.secRune)) page.secRune = tk;
        else continue;
        motivos[tk] = `${s.ctx}: ${por}.`;
      }
      page.primary = ix[pr[0]].branch;
      page.secondary = page.secRune ? ix[page.secRune].branch : null;
      const out = { page, motivos, cambios: [], ok: false, name: (k) => ix[k]?.name || k };
      if (!cur || !cur.keystone) return out;

      // Qué tocar, en el orden en que conviene hacerlo. Si la rama cambia, primero la rama:
      // las runas de esa rama aparecen recién después de elegirla.
      const S = RUNES.layout;
      const kx = (i) => S.keystones.x0 + (i * (S.keystones.x1 - S.keystones.x0)) / (RUNES.keystones.length - 1);
      const runeXY = (side, k) => ({ x: S.runeX[side][ix[k].n][ix[k].i], y: S.rowY[ix[k].row] });
      const add = (k, tipo, pos) => out.cambios.push({ k, tipo, ...pos });
      if (cur.keystone !== page.keystone) add(page.keystone, "clave", { x: kx(ix[page.keystone].i), y: S.keystones.y });
      if (cur.primary !== page.primary) {
        const bi = RUNES.branches.findIndex((x) => x.k === page.primary);
        add(page.primary, "rama", { x: S.branchX.primary[bi], y: S.branchY });
      } else page.runes.forEach((k) => k && !cur.runes.includes(k) && add(k, "runa", runeXY("primary", k)));
      if (!page.secondary) {
        // sin dato de la secundaria: no se toca
      } else if (cur.secondary !== page.secondary) {
        const bi = RUNES.branches.findIndex((x) => x.k === page.secondary);
        add(page.secondary, "rama2", { x: S.branchX.secondary[bi], y: S.branchY });
      } else if (cur.secRune !== page.secRune) add(page.secRune, "runa", runeXY("secondary", page.secRune));
      out.ok = !out.cambios.length;
      return out;
    }

    // ---------- runas: 5 páginas para el panel (desde que elegís campeón hasta el final de la preparación) ----------
    // wd = la de Wild Draft (WildRiftCore adaptada a la partida), pop = la de wr-meta para tu línea (POP = window.WR_RUNAS_POP),
    // linea = contra tu rival de línea, equipo = para tu equipo, rival = contra el equipo rival. Cada una es la base de
    // WildRiftCore con 1 cambio como mucho (2 en la de Wild Draft), y cada cambio dice por qué. Si no hay motivo, queda la base.
    function runePages(d, RUNES, POP) {
      const rol = d.myRole, me = rol && d.ally[rol];
      if (!me || !RUNES) return null;
      const ix = runeIndex(RUNES);
      const al = (k) => (RUNES.aliases || {})[k] || k;
      const norm = (p) => {
        if (!p) return null;
        const ks = al(p.keystone), rs = (p.runes || []).slice(0, 3).map(al), sr = p.secRune ? al(p.secRune) : null;
        if (!ix[ks]?.key || rs.length < 3 || rs.some((k) => !ix[k] || ix[k].key)) return null;
        if (rs.some((k) => ix[k].branch !== ix[rs[0]].branch)) return null;
        const sec = sr && ix[sr] && !ix[sr].key && ix[sr].branch !== ix[rs[0]].branch ? sr : null;
        return { keystone: ks, primary: ix[rs[0]].branch, runes: rs, secondary: sec ? ix[sec].branch : null, secRune: sec };
      };
      const b = D.builds?.[me];
      const base = norm(b && { keystone: b.keystone, runes: b.runes.slice(0, 3), secRune: b.runes[3] });
      const pop = norm(POP?.campeones?.[me]?.[rol]);
      const raiz = base || pop;
      if (!raiz) return null;
      const copia = (p) => ({ ...p, runes: [...p.runes] });
      // Pone la runa k en la página sin romperla: clave por clave; de la rama principal, en su fila; si no, como secundaria
      function poner(p, k) {
        const r = ix[k];
        if (!r) return false;
        if (r.key) { if (p.keystone === k) return false; p.keystone = k; return true; }
        if (p.runes.includes(k) || p.secRune === k) return false;
        if (r.branch === p.primary) {
          const i = p.runes.findIndex((x) => ix[x].row === r.row);
          if (i < 0) return false;
          p.runes[i] = k;
          return true;
        }
        p.secRune = k;
        p.secondary = r.branch;
        return true;
      }
      const T = tag(me);
      const lista = (ks) => ks.slice(0, 3).map(name).join(", ");
      const E = Object.values(d.enemy).filter(Boolean);
      const A = Object.entries(d.ally).filter(([r, k]) => k && r !== rol).map(([, k]) => k);
      // "daño" = no es tanque ni encantador (a un encantador no le sirve Derribar ni Golpe bajo)
      const dañoMio = T.front < 2 && !(rol === "support" && T.peel >= 2);
      // Cada regla da sus candidatos en orden; la página toma el primero que se puede poner. Si ya viene en la base,
      // también vale (se dice que ya está) y no se busca otro.

      // Contra tu rival de línea (soporte y ADC: el ADC y el soporte rivales; jungla: el jungla rival)
      const rivales = (rol === "support" || rol === "adc" ? [d.enemy.adc, d.enemy.support] : [d.enemy[rol]]).filter(Boolean);
      function reglaLinea() {
        const c = [];
        for (const o of rivales) {
          const t = tag(o), n = name(o);
          if (t.dive >= 3) c.push({ k: "boneplating", por: `${n} te entra con daño explosivo` });
          if (t.poke >= 2 && t.range === "R" && T.range === "M") c.push({ k: "secondwind", por: `${n} te pokea desde lejos y vos sos cuerpo a cuerpo` });
          if (t.dmg === "AP" && t.poke >= 2) c.push({ k: "nullifyingorb", por: `el daño de ${n} es mágico y de lejos` });
          if (t.front >= 2 && dañoMio) c.push({ k: "cutdown", por: `${n} es tanque: más daño a mucha vida` });
        }
        const o = rivales[0];
        if (o && rol !== "jungle") {
          const sc = lane(me, o, rol).score;
          if (sc != null && sc <= -3) c.push({ k: "secondwind", por: `la línea contra ${name(o)} es difícil: aguantás más` });
        }
        return c;
      }
      // Para tu equipo
      function reglaEquipo() {
        if (!A.length) return [];
        const c = [];
        const suma = (f) => A.reduce((s, k) => s + tag(k)[f], 0);
        const cc = A.filter((k) => tag(k).cc >= 2);
        if (rol === "support" && T.peel >= 2) c.push({ k: "revitalize", por: d.ally.adc ? `tus curas y escudos sobre ${name(d.ally.adc)} rinden más` : "tus curas y escudos rinden más" });
        if (suma("front") <= 2 && T.front >= 1) c.push({ k: "overgrowth", por: "a tu equipo le falta frontline: aguantás vos" });
        if (cc.length >= 3 && dañoMio) c.push({ k: "cheapshot", por: `tu equipo tiene mucho control (${lista(cc)}): daño extra a los inmovilizados` });
        if (suma("poke") >= 6 && T.poke >= 1) c.push({ k: "scorch", por: "tu equipo pelea de lejos: más daño con cada habilidad" });
        return c;
      }
      // Contra el equipo rival: las situaciones de WildRiftCore primero; después, el perfil del rival
      function reglaRival() {
        const c = [];
        for (const s of b?.sit || []) {
          const por = runeSituation(s.ctx, d);
          if (por && ix[al(s.to)]) c.push({ k: al(s.to), por });
        }
        if (!E.length) return c;
        const f = (fn) => E.filter((k) => fn(tag(k)));
        const cc = f((t) => t.cc >= 2), ap = f((t) => t.dmg === "AP"), tq = f((t) => t.front >= 2), dv = f((t) => t.dive >= 3);
        if (cc.length >= 3) c.push({ k: "perseverance", por: `tienen mucho control (${lista(cc)})` });
        if (ap.length >= 3) c.push({ k: "nullifyingorb", por: `casi todo su daño es mágico (${lista(ap)})` });
        if (tq.length >= 2 && dañoMio) c.push({ k: "cutdown", por: `tienen varios tanques (${lista(tq)})` });
        if (dv.length >= 2) c.push({ k: "boneplating", por: `te saltan encima (${lista(dv)})` });
        return c;
      }
      const tiene = (p, k) => p.keystone === k || p.runes.includes(k) || p.secRune === k;
      const armar = (k, titulo, grupos, max) => {
        const p = copia(raiz), cambios = [];
        for (const g of grupos) {
          if (cambios.filter((c) => !c.ya).length >= max) break;
          for (const r of g) {
            if (!ix[r.k]) continue;
            // ya la puso otro motivo de esta página: el grupo queda cubierto sin repetirla
            if (cambios.some((c) => c.k === r.k)) break;
            if (tiene(p, r.k)) { cambios.push({ ...r, ya: true }); break; }
            const antes = copia(p);
            // un cambio no pisa otro anterior de la misma página
            if (poner(p, r.k) && cambios.every((c) => tiene(p, c.k))) { cambios.push(r); break; }
            Object.assign(p, antes);
          }
        }
        return { k, titulo, page: p, cambios };
      };
      const rl = reglaLinea(), re = reglaEquipo(), rr = reglaRival();
      const out = [armar("wd", "Recomendada por Wild Draft", [rr, rl, re], 2)];
      if (pop) out.push({ k: "pop", titulo: "Populares", page: pop, cambios: [] });
      out.push(armar("linea", rivales.length ? `Para tu línea · vs ${rivales.map(name).join(" y ")}` : "Para tu línea", [rl], 1));
      out.push(armar("equipo", "Para jugar en equipo", [re], 1));
      out.push(armar("rival", "Contra el equipo rival", [rr], 1));
      const nombres = {};
      for (const p of out) for (const k of [p.page.keystone, ...p.page.runes, p.page.secRune]) if (k) nombres[k] = ix[k].name;
      for (const br of RUNES.branches) nombres[br.k] = br.name;
      return { paginas: out, base: raiz, nombres, deBase: !!base };
    }

    return {
      runePlan, runeIndex, runePages,
      D, CH, ROLES, ROLE_KEYS, ROLE_NAME, TIERS, PICK_SEQ,
      setRank: (r) => void (rank = String(r)),
      getRank: () => rank,
      tag, name, stat, esc, fmt, normq, emptyTeam, emptyDraft, teclas, limpiar,
      lane, supVsAdc, laneEstimate, blindRisk,
      synergy, pairProfile, pairWeight, synergyList, opponents, mainRole,
      used, pickNo, draftTurn, teamProfile, teamStyle, compAnalysis, laneGuide, phasePlan, recommend, draftPicks, banPicks, compPenalty, forecast, gamePlan, suggest, guessRoles,
    };
  }

  root.WRCore = { create, ROLES, ROLE_KEYS, ROLE_NAME, TIERS, emptyTeam, emptyDraft };
})(typeof window !== "undefined" ? window : globalThis);
