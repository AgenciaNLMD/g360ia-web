/* Coach de Wild Draft (WRCoach): sin DOM, como core.js. Lo comparten la web, el server y los tests.
   No decide nada por su cuenta: calcula HECHOS del draft (y del perfil) y elige los tips de
   window.WR_COACH (public/data/coach.js) cuyas condiciones se cumplen. Si un hecho no se sabe porque
   falta un dato, los tips que lo piden no salen. Pocos tips, uno por tema, los más importantes primero.

   const coach = WRCoach.create(core, window.WR_COACH);
   coach.tips({ momento: "carga", draft, perfil: { elo: "alto" }, vistos: [], guia, plan: "premium" })
     -> [{ id, texto, prioridad, tema, plan, estimado, porque }]
   La revisión después de la partida está en analisis.js (usa este mismo motor de reglas). */
(function (root) {
  "use strict";

  function create(C, K) {
    const tag = C.tag;
    const name = C.name;
    const T = K.timers;

    // ---------- perfil de cada campeón (con estimación si falta un campo opcional de tags.js) ----------
    const temprano = (t) => (t.scale === "E" ? 1 : t.scale === "M" ? 0.5 : 0);
    const tardio = (t) => (t.scale === "L" ? 1 : t.scale === "M" ? 0.5 : 0);
    const limpieza = (t) => t.clear ?? (t.poke >= 2 ? 2 : t.range === "R" ? 1.5 : 1);
    const escape = (t) => t.escape ?? (t.dive >= 2 ? 2 : 0);
    const nivel1 = (t) => temprano(t) * 1.5 + (t.cc >= 3 ? 0.5 : 0) + (t.engage >= 2 ? 0.3 : 0) + (t.pico === "1" ? 1 : 0);

    // ---------- composiciones ----------
    // Fuerza de un equipo { rol: campeón } en cada tipo de pelea, su curva y su fuerza de nivel 1-3.
    // Todo sale de tags.js: es una ESTIMACIÓN por perfil, no un dato medido.
    function compPower(team) {
      const e = Object.entries(team || {}).filter(([, k]) => k);
      if (!e.length) return null;
      const avg = (f, roles) => {
        const xs = e.filter(([r]) => !roles || roles.includes(r));
        return xs.length ? xs.reduce((s, [r, k]) => s + f(tag(k), r), 0) / xs.length : null;
      };
      let ws = 0;
      let es = 0;
      for (const [r, k] of e) {
        const w = r === "jungle" || r === "mid" ? 1.5 : 1; // el early lo mueven jungla y mid
        ws += w;
        es += temprano(tag(k)) * w;
      }
      return {
        n: e.length,
        teamfight: avg((t) => t.engage * 0.5 + t.cc * 0.35 + t.front * 0.35),
        escaramuza: avg((t) => t.dive * 0.4 + t.cc * 0.3 + temprano(t) * 1.2, ["jungle", "mid", "support"]),
        pick: avg((t) => t.dive * 0.4 + t.cc * 0.3),
        poke: avg((t) => t.poke * 0.5 + limpieza(t) * 0.15),
        early: es / ws,
        late: avg(tardio),
        nivel1: avg(nivel1),
      };
    }

    // Dúo jungla + mid: cadena de control, fuerza temprana, mid que mueve primero, sinergia de WildRiftCore
    function duoJgMid(team) {
      const j = team.jungle;
      const m = team.mid;
      if (!j || !m) return null;
      const tj = tag(j);
      const tm = tag(m);
      const cadena = (tj.engage >= 2 && tm.cc >= 2) || (tm.engage >= 2 && tj.cc >= 2) ? 1 : 0;
      const sy = C.synergy(j, m);
      const score = cadena + (temprano(tj) + temprano(tm)) * 0.8 + (limpieza(tm) >= 2 ? 0.5 : 0) + (sy ? sy.pts * 0.25 : 0) + (tj.dive + tm.dive) * 0.15;
      return { score: +score.toFixed(2), cadena: !!cadena, sinergia: sy ? sy.tier : null };
    }

    // 2v2 de bot: matchups reales de las dos líneas + soporte contra el ADC rival (en las dos direcciones)
    // + qué tan bien combina cada dúo. Positivo = gana nuestro bot.
    function bot2v2(d, f) {
      const { adc: a, support: s } = d.ally;
      const { adc: ea, support: es } = d.enemy;
      // Falta uno del dúo rival (la carga no lo leyó o todavía no eligió): se estima con el que se ve
      // (7-dic: Zyra+Twitch contra Orianna+Jhin no dio ningún consejo de dúo porque faltaba el soporte rival)
      if (!a || !s || (!ea && !es)) return null;
      const row = (r) => f.laneRows.find((x) => x.r === r);
      const ra = ea ? row("adc") : null;
      const rs = es ? row("support") : null;
      const n = (ra ? 1 : 0) + (rs ? 1 : 0);
      const lanes = n ? ((ra ? ra.sc : 0) + (rs ? rs.sc : 0)) / n : 0;
      const vsAdc = ((ea ? C.supVsAdc(s, ea).score : 0) - (es ? C.supVsAdc(es, a).score : 0)) * (ea && es ? 0.5 : 0.35);
      const duo = (x, y) => C.pairProfile(x, y, "adc", "support") + (C.synergy(x, y)?.pts || 0) * 0.3;
      const score = lanes + vsAdc + (ea && es ? duo(a, s) - duo(ea, es) : 0) * 0.3;
      return { score: +score.toFixed(2), estimado: !ea || !es || !!((ra && ra.est) || (rs && rs.est)) };
    }

    // ---------- hechos del draft ----------
    // H: hechos (true/false/número; undefined = no se sabe). V: variables para los textos.
    // EST: hechos que salen de una estimación por perfil (sin datos del matchup).
    function hechos(d) {
      const H = {};
      const V = {};
      const EST = new Set();
      const role = d.myRole;
      const me = role ? d.ally[role] : null;
      const A = d.ally;
      const E = d.enemy;
      const keysA = Object.values(A).filter(Boolean);
      const keysE = Object.values(E).filter(Boolean);
      const bot = role === "adc" || role === "support";
      const opp = bot ? E.adc : E[role];

      const nm = (k) => (k ? name(k) : null);
      Object.assign(V, {
        yo: nm(me), rival: nm(opp),
        jgAliado: nm(A.jungle), midAliado: nm(A.mid), adcAliado: nm(A.adc), supAliado: nm(A.support), topAliado: nm(A.top),
        jgRival: nm(E.jungle), midRival: nm(E.mid), adcRival: nm(E.adc), supRival: nm(E.support), topRival: nm(E.top),
      });

      // pick: lo que le falta a tu equipo mientras elegís
      if (!me && role) {
        H.aCiegas = !opp;
        if (keysA.length >= 3) {
          const p = C.teamProfile(keysA);
          const apShare = p.ap / (p.ad + p.ap || 1);
          H.faltaFrontline = p.front < 2;
          H.faltaEngage = p.engage < 2;
          H.faltaAP = apShare <= 0.2;
          H.faltaAD = apShare >= 0.8;
        }
        const socio = role === "mid" ? A.jungle : role === "jungle" ? A.mid : null;
        H.socioJgMid = !!socio;
        V.socio = nm(socio);
      }
      if (keysE.length >= 3) {
        const ep = C.teamProfile(keysE);
        const ap = C.teamProfile(keysA);
        H.rivalDiveFuerte = (ep.dive * 5) / keysE.length >= 8 && (!keysA.length || (ap.peel * 5) / keysA.length < 5);
      }

      const f = C.forecast(d);
      // tu línea (en bot, el 2v2 manda)
      const b2 = bot2v2(d, f);
      if (b2) {
        H.bot2v2 = b2.score;
        H.bot2v2Gana = b2.score >= 1.2;
        H.bot2v2Pierde = b2.score <= -1.2;
        if (b2.estimado) ["bot2v2Gana", "bot2v2Pierde"].forEach((x) => EST.add(x));
      }
      if (me && opp) {
        const row = f.laneRows.find((x) => x.r === role);
        const sc = bot ? (b2 ? b2.score : row ? row.sc : null) : row ? row.sc : null;
        if (sc != null) {
          H.lineaGana = sc >= 1;
          H.lineaPierde = sc <= -1;
          if ((row && row.est) || (bot && b2 && b2.estimado)) ["lineaGana", "lineaPierde"].forEach((x) => EST.add(x));
        }
        const to = tag(opp);
        const tm = tag(me);
        H.rivalTemprano = to.scale === "E";
        H.rivalTardio = to.scale === "L";
        H.soyTemprano = tm.scale === "E";
        H.rivalSinEscape = to.range === "R" && escape(to) === 0 && to.engage === 0;
        H.tengoControl = tm.cc >= 2;
        H.rivalEntra = to.engage >= 2 || to.dive >= 2;
        H.alcanceMayor = tm.range === "R" && to.range === "M";
      }
      if (me) H.soySplit = tag(me).split == null ? undefined : tag(me).split >= 2;
      const rj = f.laneRows.find((x) => x.r === "jungle");
      if (rj) H.junglaGana = rj.sc >= 1; // tu jungla le gana el duelo a la rival: su ventaja temprana pesa menos
      if (E.jungle) {
        const tj = tag(E.jungle);
        H.junglaRivalTemprana = tj.scale === "E" && (tj.dive >= 2 || tj.engage >= 2);
      }

      // composiciones (con 4 o más por lado)
      const cpA = compPower(A);
      const cpE = compPower(E);
      if (cpA && cpE && cpA.n >= 4 && cpE.n >= 4) {
        H.ganamos5v5 = cpA.teamfight - cpE.teamfight >= 0.3;
        H.perdemos5v5 = cpA.teamfight - cpE.teamfight <= -0.3;
        H.perdemos5v5Mucho = cpA.teamfight - cpE.teamfight <= -0.6; // 30-nov: el mismo mensaje para -0.3 y -1.0 era tosco
        H.ganamosEscaramuza = cpA.escaramuza != null && cpE.escaramuza != null && cpA.escaramuza - cpE.escaramuza >= 0.3;
        const pa = C.teamProfile(keysA);
        const pe = C.teamProfile(keysE);
        const dLate = pa.late / keysA.length - pe.late / keysE.length; // misma cuenta que phasePlan y gamePlan
        H.escaloMas = dLate >= 0.35;
        H.rivalEscalaMas = dLate <= -0.35;
        H.nosConvieneTemprano = cpA.early - cpE.early >= 0.15 && !H.escaloMas;
        H.nosConvieneTarde = H.escaloMas;
        H.invadirConviene = cpA.nivel1 - cpE.nivel1 >= 0.6;
        H.riesgoInvasion = cpA.nivel1 - cpE.nivel1 <= -0.6;
        H.rivalPoke = C.teamStyle(pe, keysE.length) === "poke";
        H.somosPoke = C.teamStyle(pa, keysA.length) === "poke";
        const carry = keysE.filter((k) => tag(k).scale === "L").sort((x, y) => (C.stat(y, C.mainRole(y))?.adj || 50) - (C.stat(x, C.mainRole(x))?.adj || 50))[0];
        V.carryRival = nm(carry || E.adc || E.mid);
      }
      const dA = duoJgMid(A);
      const dE = duoJgMid(E);
      if (dA) H.duoJgMidFuerte = dA.score >= 2.2 || dA.cadena;
      if (dA && dE) {
        H.duoJgMid = +(dA.score - dE.score).toFixed(2);
        H.duoJgMidGana = H.duoJgMid >= 0.6;
        H.duoJgMidPierde = H.duoJgMid <= -0.6;
      }
      // dive en bot con la jungla: la jungla entra y el soporte (o el ADC) sigue
      if (A.jungle && (A.support || A.adc)) {
        const tj = tag(A.jungle);
        const ts = A.support ? tag(A.support) : null;
        const ta = A.adc ? tag(A.adc) : null;
        H.comboBot = tj.dive + tj.engage >= 4 && ((ts && ts.engage + ts.cc >= 4) || (ta && ta.dive >= 2));
      }
      return { H, V, EST, comp: { aliado: cpA, rival: cpE, duo: { aliado: dA, rival: dE }, bot: b2 }, forecast: f };
    }

    // ---------- Composición (menú del escudo en partida, docs/plan-visual-20-composicion.md, maqueta 20e) ----------
    // Todo sale de tags.js y de los matchups: es una ESTIMACIÓN por perfil (la pantalla lo dice). Fijo desde la carga.
    // Devuelve datos (claves de campeones); la app arma el HTML (lector.js, htmlCompo).
    const ARQ = {
      allin: { n: "All in", c: "cl", t: "Mucho control y frontline: entran todos juntos." },
      area: { n: "Daño en área", c: "cl", t: "Mucho daño cuando se agrupan." },
      poke: { n: "Poke", c: "ca", t: "Pegan de lejos antes de pelear." },
      catch: { n: "Catch", c: "ca", t: "Atrapan al que anda solo." },
      protect: { n: "Protect carry", c: "ci", t: "Protegen a su carry y pelean alrededor de él." },
    };
    // a le gana a b (provisional, hasta tener stats propias)
    const LE_GANA = { allin: ["poke"], poke: ["protect"], protect: ["catch"], catch: ["poke"], area: ["allin"] };
    function arquetipos(keys) {
      const n = keys.length;
      const p = C.teamProfile(keys);
      const magos = keys.filter((k) => tag(k).dmg !== "AD" && tag(k).range === "R").length;
      const s = {
        allin: (p.engage * 0.6 + p.cc * 0.2 + p.front * 0.3) / n,
        area: (p.cc * 0.3 + p.poke * 0.2) / n + magos * 0.3,
        poke: (p.poke / n) * 1.0,
        catch: (p.dive / n) * 0.65 + (p.cc / n) * 0.15,
        protect: (p.peel / n) * 0.9,
      };
      const ord = Object.entries(s).sort((a, b) => b[1] - a[1]);
      const tipos = [ord[0][0]];
      if (ord[1][1] >= ord[0][1] - 0.25) tipos.push(ord[1][0]);
      const split = keys.filter((k) => tag(k).split != null && tag(k).split >= 2);
      return { tipos, split };
    }
    const flechas = (v, paso) => Math.max(-3, Math.min(3, Math.round(v / paso)));
    // Sinergias de tu equipo (5-dic): las parejas que más suman. Dato real de WildRiftCore (letra) o estimada por perfil.
    function sinergiasEquipo(d) {
      const al = ["top", "jungle", "mid", "adc", "support"].filter((r) => d.ally[r]);
      const pares = [];
      for (let i = 0; i < al.length; i++) for (let j = i + 1; j < al.length; j++) {
        const r1 = al[i], r2 = al[j], a = d.ally[r1], b = d.ally[r2];
        const w = C.pairWeight(r1, r2), sy = C.synergy(a, b);
        const n = sy ? sy.pts * w : C.pairProfile(a, b, r1, r2) * w * 0.7;
        pares.push({ a, b, r1, r2, n: +n.toFixed(2), real: sy ? sy.tier : null });
      }
      return pares.filter((x) => x.n > 0.05).sort((x, y) => y.n - x.n).slice(0, 4);
    }

    function composicion(d) {
      const role = d.myRole;
      const me = role && d.ally[role];
      const keysA = ROLES_.map((r) => d.ally[r]).filter(Boolean);
      const keysE = ROLES_.map((r) => d.enemy[r]).filter(Boolean);
      if (!me || keysA.length < 4 || keysE.length < 4) return null;
      const A = d.ally;
      const E = d.enemy;
      const aA = arquetipos(keysA);
      const aE = arquetipos(keysE);
      const cpA = compPower(A);
      const cpE = compPower(E);
      const pa = C.teamProfile(keysA);
      const pe = C.teamProfile(keysE);
      const f = C.forecast(d);

      // seis factores, −3 a +3 (+ = tu equipo)
      let vc = 0;
      aA.tipos.forEach((x, i) => aE.tipos.forEach((y, j) => {
        const w = i === 0 && j === 0 ? 2 : 1;
        if ((LE_GANA[x] || []).includes(y)) vc += w;
        if ((LE_GANA[y] || []).includes(x)) vc -= w;
      }));
      const lineas = f.laneRows.filter((x) => x.r !== "jungle");
      const avgLinea = lineas.length ? lineas.reduce((s, x) => s + x.sc, 0) / lineas.length : 0;
      const ctrl = (pa.cc + pa.engage) / keysA.length - (pe.cc + pe.engage) / keysE.length;
      const factores = [
        ["Composición", Math.max(-3, Math.min(3, vc))],
        ["Peleas", flechas(cpA.teamfight - cpE.teamfight, 0.3)],
        ["Escalado", flechas(pa.late / keysA.length - pe.late / keysE.length, 0.35)],
        ["Línea", flechas(avgLinea, 1)],
        ["Meta", flechas(f.parts.meta / 5, 1.5)],
        ["Control", flechas(ctrl, 0.5)],
      ];
      const general = +(factores.reduce((s, x) => s + x[1], 0) / factores.length).toFixed(2);

      // qué peleas ganan: hasta 3 = teamfight×0,4 + pick×0,6; 4-5 = teamfight; diferencia ×10
      const sub = (T, roles) => Object.fromEntries(roles.filter((r) => T[r]).map((r) => [r, T[r]]));
      const PELEAS = [["2 vs 2", "bot", ["adc", "support"]], ["2 vs 2", "jungla + mid", ["jungle", "mid"]], ["3 vs 3", "río", ["jungle", "mid", "support"]],
        ["4 vs 4", "dragón", ["jungle", "mid", "adc", "support"]], ["5 vs 5", "todos", ROLES_]];
      const peleas = PELEAS.map(([t, s, roles]) => {
        const a = sub(A, roles), e = sub(E, roles);
        const ca = compPower(a), ce = compPower(e);
        // 5-dic: con 3 o más por lado alcanza con que falte uno (no se leyó o todavía no se sabe): se marca estimada (falta)
        const min = roles.length >= 3 ? roles.length - 1 : roles.length;
        if (!ca || !ce || ca.n < min || ce.n < min) return null;
        const val = (c) => (roles.length <= 3 ? c.teamfight * 0.4 + c.pick * 0.6 : c.teamfight);
        // compPower promedia por campeón: con uno menos de un lado la comparación sigue siendo justa
        return { t, s, a: Object.values(a), e: Object.values(e), falta: ca.n < roles.length || ce.n < roles.length, n: Math.max(-9, Math.min(9, Math.round((val(ca) - val(ce)) * 10))) };
      }).filter(Boolean);

      // cómo jugás vos
      const tm = tag(me);
      const engA = keysA.filter((k) => tag(k).engage >= 2).sort((x, y) => tag(y).engage + tag(y).cc - tag(x).engage - tag(x).cc);
      const engE = keysE.filter((k) => tag(k).engage >= 2 || tag(k).dive >= 3).sort((x, y) => tag(y).engage + tag(y).dive - tag(x).engage - tag(x).dive);
      const inicia = tm.engage >= 2;
      const carryA = [A.adc, A.mid].filter((k) => k && k !== me && tag(k).range === "R")[0] || null;
      const atras = keysE.filter((k) => tag(k).range === "R" && tag(k).front < 2);
      const nm = (k) => name(k);
      const yo = { k: me, rol: role, inicia, filas: [] };
      if (inicia) yo.filas.push(["ESPERAR", carryA ? { txt: "Mejor entrar con", caras: [carryA], fin: "cerca." } : { txt: "Mejor entrar cuando tu equipo esté cerca." }]);
      else {
        const otros = engA.filter((k) => k !== me).slice(0, 2);
        yo.filas.push(["ESPERAR", otros.length ? { txt: "Que entren", caras: otros, sep: " u " } : { txt: "Que el rival gaste su control antes de entrar." }]);
      }
      const front = keysA.filter((k) => k !== me && tag(k).front >= 2)[0];
      yo.filas.push(["DÓNDE", { txt: tm.front >= 2 ? "Adelante, entre tu equipo y el suyo."
        : tm.dive >= 2 && tm.range === "M" ? "Por el costado, para llegar a su fila de atrás."
        : `Mejor detrás de ${front ? nm(front) : "tu frontline"}${carryA && carryA !== me ? `, cerca de ${nm(carryA)}` : ""}.` }]);
      const objetivo = atras.slice(0, 2);
      if (tm.peel >= 2 && !inicia && carryA && engE[0]) yo.filas.push(["A QUIÉN", { txt: `Cuidar a ${nm(carryA)} de ${nm(engE[0])}.` }]);
      else if (objetivo.length) yo.filas.push(["A QUIÉN", { txt: `${objetivo.map(nm).join(" o ")}, si quedan a tu alcance.` }]);

      // fases
      const cur = (cp, p, n) => [cp.early, (cp.early + cp.late) / 2 + (cp.teamfight - 1.5) * 0.2, cp.late];
      const ca = cur(cpA, pa, keysA.length), ce = cur(cpE, pe, keysE.length);
      const FTXT = {
        early: { a: "Conviene presionar y buscar los primeros objetivos.", e: "Conviene no invadir: farmear y cuidar tu río.", p: "Parejo: conviene pelear solo con prioridad de línea." },
        mid: { a: "Su mejor momento: conviene pelear cada objetivo juntos.", e: "Conviene no forzar: cambiar objetivos en el otro lado.", p: "Gana el que llegue primero a cada objetivo." },
        late: { a: "Conviene ir juntos al Barón y no andar solo.", e: "Conviene cerrar antes: en late ellos son más fuertes.", p: "Una pelea define: conviene no andar solo." },
      };
      const fases = ["early", "mid", "late"].map((k, i) => {
        const dlt = ca[i] - ce[i];
        const quien = dlt >= 0.08 ? "a" : dlt <= -0.08 ? "e" : "p";
        const poco = Math.abs(dlt) < 0.2;
        return { k, a: +ca[i].toFixed(2), e: +ce[i].toFixed(2), quien, chip: quien === "a" ? `Tu equipo${poco ? " un poco" : ""}` : quien === "e" ? `Rival${poco ? " un poco" : ""}` : "Parejo", txt: FTXT[k][quien] };
      });

      // cómo pelean
      const pelean = [];
      if (engA.length >= 2) {
        const cadena = [...engA.slice(0, 3)];
        if (!cadena.includes(me)) cadena.push(me);
        const yoPrimero = cadena[0] === me;
        pelean.push({ c: "cl", t: "TU EQUIPO · CADENA", caras: cadena, flechas: true, txt: `${nm(cadena[0])} engancha, ${cadena.slice(1).filter((k) => k !== me).map(nm).join(" y ") || "el resto"} sigue${cadena.slice(1).filter((k) => k !== me).length > 1 ? "n" : ""}.`,
          vos: yoPrimero ? "Te conviene entrar primero cuando estén cerca." : `Te conviene entrar después de ${nm(cadena[0])}.` });
      } else {
        pelean.push({ c: "ca", t: "TU EQUIPO · SIN CADENA", caras: engA.length ? engA : [me], txt: engA.length ? `${nm(engA[0])} entra solo; el resto tiene que acompañar rápido.` : "Nadie engancha: les sirve pokear y desenganchar.",
          vos: "Conviene no entrar primero: desenganchar y pokear." });
      }
      if (engE.length >= 2) {
        pelean.push({ c: "ca", t: "RIVAL · CADENA", caras: engE.slice(0, 3), flechas: true, txt: `${nm(engE[0])} engancha y ${engE.slice(1, 3).map(nm).join(" y ")} sigue${engE.length > 2 ? "n" : ""}.`,
          vos: "Conviene esperar que gasten el enganche y responder." });
      } else if (engE.length === 1) {
        const refugio = keysA.filter((k) => k !== me && (tag(k).front >= 2 || tag(k).peel >= 2))[0];
        pelean.push({ c: "ca", t: "RIVAL · SIN CADENA", caras: [engE[0], ...atras.slice(0, 2)], txt: `${nm(engE[0])} entra solo; el resto pokea y se va.`,
          vos: `Si entra ${nm(engE[0])}, conviene ${refugio ? `ir hacia ${nm(refugio)}` : "retroceder"} y no perseguir.` });
      } else {
        pelean.push({ c: "ca", t: "RIVAL · SIN ENGANCHE", caras: atras.slice(0, 3), txt: "No tienen quién entre: pelean de lejos.", vos: "Conviene cerrar la distancia todos juntos, no de a uno." });
      }
      if (aE.split.length) pelean.push({ c: "co", t: "SPLIT DEL RIVAL", caras: aE.split.slice(0, 1), txt: `${nm(aE.split[0])} empuja solo una línea lateral.`, vos: "Si no está, es buen momento para un objetivo." });
      else if (aA.split.length && aA.split[0] !== me) pelean.push({ c: "co", t: "SPLIT DE TU EQUIPO", caras: aA.split.slice(0, 1), txt: `${nm(aA.split[0])} empuja solo una línea lateral.`, vos: "Pelean 4 contra 5: conviene no forzar y esperar a que presione." });

      const tipoDe = (x) => ({ tipos: x.tipos.map((t) => ({ n: ARQ[t].n, c: ARQ[t].c })), split: x.split.length > 0, txt: ARQ[x.tipos[0]].t });
      return {
        aliados: keysA, rivales: keysE, yo, sinergias: sinergiasEquipo(d),
        tipo: { a: tipoDe(aA), e: tipoDe(aE) },
        ventaja: { general, factores },
        peleas, fases, pelean,
        vision: "Antes de entrar, conviene un ward en el cruce de tu río.",
      };
    }
    const ROLES_ = ["top", "jungle", "mid", "adc", "support"];

    // ---------- Ítems (menú del escudo en partida, docs/plan-visual-13-builds.md, maqueta 13d) ----------
    // Las builds y los objetos situacionales son de WildRiftCore (window.WR_BUILDS); acá solo se elige cuál conviene
    // contra los 5 rivales y se arma la fila con el objeto situacional. Botas primero. Curaciones: lista a mano.
    const CURAN = new Set(["aatrox", "soraka", "yuumi", "vladimir", "drmundo", "warwick", "sylas", "swain", "fiddlesticks", "nami", "sona",
      "seraphine", "briar", "olaf", "illaoi", "irelia", "maokai", "nasus", "masteryi", "renataglasc", "yone", "samira", "kayn", "volibear", "rakan", "milio"]);
    const AMENAZA = [
      { id: "cur", re: /curaci/i, n: "Anti-curación", quien: (k) => CURAN.has(k), min: 1, pos: 1 },
      { id: "ad", re: /burst AD/i, n: "Contra burst AD", quien: (k) => tag(k).dmg === "AD" && (tag(k).dive >= 2 || clases(k).includes("assassin")), min: 2, pos: 2 },
      { id: "ap", re: /burst AP/i, n: "Contra burst AP", quien: (k) => tag(k).dmg === "AP" && (tag(k).dive >= 2 || clases(k).includes("assassin")), min: 2, pos: 2 },
      { id: "tanq", re: /tanques/i, n: "Anti-tanques", quien: (k) => tag(k).front >= 2, min: 2, pos: 2 },
      { id: "mov", re: /movilidad/i, n: "Contra movilidad", quien: (k) => tag(k).dive >= 3, min: 2, pos: 3 },
      { id: "cc", re: /CC|lockdown/i, n: "Contra control", quien: (k) => tag(k).cc >= 3, min: 3, pos: 2 },
      { id: "esc", re: /escudos/i, n: "Anti-escudo", quien: (k) => tag(k).peel >= 3, min: 1, pos: 3 },
    ];
    // Situacionales por perfil (6-dic). WildRiftCore usa una plantilla por clase: a los tanques (Thresh, Malphite, Ornn…)
    // les da Danza de la Muerte, Divino Rompeestrellas y Rompesendas (de luchador) y a los encantadores (Lulu, Janna,
    // Soraka…) los de mago. Para esos dos perfiles va esta tabla; el resto usa los de la fuente. En cada amenaza, el
    // primero que no esté ya en tu build. Sin lista = esa amenaza no cambia la build (un tanque no compra anti-tanques).
    const SITU_PERFIL = {
      tanque: { cur: ["thornmail"], ad: ["randuins-omen", "frozen-heart"], ap: ["force-of-nature", "kaenic-rookern"] },
      "tanque-sop": { cur: ["thornmail"], ad: ["randuins-omen", "knights-vow"], ap: ["locket-of-the-iron-solari", "force-of-nature"] },
      encantador: { cur: ["morellonomicon"], ad: ["locket-of-the-iron-solari", "redemption"], ap: ["locket-of-the-iron-solari", "mikaels-blessing"], cc: ["mikaels-blessing"] },
    };
    const ENCANTA = new Set(["ardent-censer", "staff-of-flowing-water", "mikaels-blessing", "redemption", "shurelyas-battlesong", "harmonic-echo", "echoes-of-helia", "imperial-mandate"]);
    const INICIALES = new Set(["bulwark-of-the-mountain", "black-mist-scythe"]);
    // el perfil sale de la build estándar de esa línea: 3 o más defensivos = tanque; soporte con 2 de encantador = encantador
    function perfilDe(std, role, I) {
      if (!I) return null;
      const core = std.items.filter((i) => !INICIALES.has(i.k));
      if (core.filter((i) => I[i.k] && I[i.k].tipo === "defensa").length >= 3) return role === "support" ? "tanque-sop" : "tanque";
      if (role === "support" && core.filter((i) => ENCANTA.has(i.k)).length >= 2) return "encantador";
      return null;
    }
    const ETIQ = { cur: "Contra curación", ad: "Contra burst AD", ap: "Contra burst AP", tanq: "Contra 2+ tanques", mov: "Contra mucha movilidad", cc: "Contra cadenas de CC", esc: "Contra escudos" };
    function situDe(perfil, std, I) {
      const T = SITU_PERFIL[perfil];
      return AMENAZA.map((a) => {
        const k = (T[a.id] || []).find((x) => I[x] && !std.items.some((i) => i.k === x));
        return k ? { k, n: I[k].n, contra: ETIQ[a.id] } : null;
      }).filter(Boolean);
    }
    const clases = (k) => (C.CH[k] && C.CH[k].classes) || [];
    // Componentes (6-dic, pedido del jugador): no hace falta terminar el ítem situacional para tener lo que resuelve.
    // El Orbe del Olvido ya corta la curación, la Barrera Esmeralda ya bloquea una habilidad, el Guardabrazo ya te congela.
    // Se compra esa parte temprano (enseguida si la amenaza es tu rival de línea) y el ítem completo se termina después.
    // Recetas y efectos: data/items.js (scripts/items-wr.mjs, de Tencent). Qué efecto busca cada amenaza, en orden:
    const PARTE = { cur: ["anticuracion"], ad: ["estasis", "anti-velocidad", "armadura"], ap: ["escudo-magico", "limpiar", "regeneracion", "rm"], cc: ["limpiar"] };
    const PARA_QUE = { anticuracion: "ya corta la curación", "escudo-magico": "ya bloquea una habilidad", estasis: "ya te congela 2,5 s",
      limpiar: "ya te saca el control", armadura: "armadura temprana", rm: "resistencia mágica temprana",
      "anti-velocidad": "ya frena sus ataques", regeneracion: "ya te cura del daño mágico" };
    // busca: efectos en orden de preferencia. Si es solo estadística (armadura, rm), únicamente un intermedio, no una pieza básica
    function parteDe(sitK, busca, I) {
      const it = I && I[sitK];
      if (!busca || !it) return null;
      // componentes directos y los de ellos (2 niveles), sin repetir
      const comps = [...new Set(it.de.flatMap((c) => [c, ...((I[c] && I[c].de) || [])]))].filter((c) => I[c] && I[c].nivel < 3);
      for (const ef of busca) {
        // primero los intermedios (Cota de Malla antes que Armadura de Tela), después el más barato
        const c = comps.filter((x) => I[x].ef.includes(ef) && (I[x].nivel === 2 || !/^(rm|armadura)$/.test(ef))).sort((x, y) => I[y].nivel - I[x].nivel || I[x].precio - I[y].precio)[0];
        if (c && I[c].precio < it.precio) return { k: c, n: I[c].n, es: I[c].es, precio: I[c].precio, para: sitK, efecto: ef, txt: PARA_QUE[ef] };
      }
      return null;
    }
    function itemsPartida(d, B, I) {
      const role = d.myRole;
      const me = role && d.ally[role];
      const b = me && B && B[me];
      if (!b) return null;
      I = I || (typeof window !== "undefined" && window.WR_ITEMS && window.WR_ITEMS.items) || null;
      const E = ROLES_.map((r) => d.enemy[r]).filter(Boolean);
      const opp = role === "adc" || role === "support" ? d.enemy.adc : d.enemy[role];
      // tu rival de línea te gana (o te mata de un combo): su daño cuenta como amenaza aunque esté solo
      let sc = 0;
      try { const row = C.forecast(d).laneRows.find((x) => x.r === role); sc = row ? row.sc : 0; } catch (e) { sc = 0; }
      // (línea pareja también: la opción sale, pero sin pasar adelante de las demás)
      const oppPeligra = !!opp && (sc < 1 || clases(opp).includes("assassin") || tag(opp).dive >= 2);
      const oppPesa = sc <= -1 || (opp && (clases(opp).includes("assassin") || tag(opp).dive >= 2)) ? 1.5 : 0.5;
      // la build de TU línea (6-dic: la fuente trae una por línea; antes se usaba la primera para todas)
      const bR = b.roles ? b.roles[role] || Object.values(b.roles)[0] : b;
      const std = bR.builds.find((x) => x.key === "standard") || bR.builds[0];
      const botas = bR.botas;
      const perfil = perfilDe(std, role, I);
      const situ = perfil ? situDe(perfil, std, I) : bR.situ;
      const ccTotal = E.reduce((s, k) => s + tag(k).cc, 0);
      const filas = [];
      // las builds de la fuente: estándar siempre; las otras si el draft lo pide
      const divers = E.filter((k) => tag(k).dive >= 2);
      const burst = E.filter((k) => clases(k).includes("assassin") || tag(k).dive >= 3);
      const tanques = E.filter((k) => tag(k).front >= 2);
      const deAD = E.filter((k) => tag(k).dmg === "AD");
      const deAP = E.filter((k) => tag(k).dmg === "AP");
      const primero = (xs) => [...xs].sort((x, y) => (y === opp) - (x === opp) || tag(y).dive - tag(x).dive);
      const NOMBRE = { safety: "Seguridad", "anti-tank": "Anti-tanques", sustain: "Aguante", "anti-ad": "Contra daño AD", "anti-ap": "Contra daño AP",
        peel: "Proteger a tu tirador", "anti-dive": "Contra dive" };
      // qué parte ya sirve en cada build de la fuente (solo efectos de verdad, no estadísticas sueltas)
      const PARTE_BUILD = { safety: ["estasis", "escudo-magico", "limpiar"], "anti-ad": ["estasis", "anti-velocidad"], "anti-ap": ["escudo-magico", "limpiar", "regeneracion"] };
      for (const x of bR.builds) {
        // la fuente repite builds (otra variante del mismo tipo): una por tipo; peel y anti-dive son lo mismo para el coach
        if (filas.some((f) => f.key === x.key || (/peel|dive/.test(x.key) && /peel|dive/.test(f.key || "")))) continue;
        let peso = 0, caras = [], motivo = x.key === "standard" ? (perfil ? "Estándar" : "Estándar · daño máximo") : NOMBRE[x.key] || x.nombre.split("—")[0].trim() || "Alternativa";
        if (x.key === "safety") { const q = [...new Set([...divers, ...burst])]; if (q.length >= 2) (peso = q.length), (caras = q.slice(0, 2)); }
        else if (/tank|resist/.test(x.key)) { if (tanques.length >= 2) (peso = tanques.length), (caras = tanques.slice(0, 2)); }
        // daño cargado a un lado: 3 o más rivales de ese daño
        else if (x.key === "anti-ad") { if (deAD.length >= 3) (peso = deAD.length - 1), (caras = primero(deAD).slice(0, 2)); }
        else if (x.key === "anti-ap") { if (deAP.length >= 3) (peso = deAP.length - 1), (caras = primero(deAP).slice(0, 2)); }
        else if (/peel|dive/.test(x.key)) { if (divers.length >= 2) (peso = divers.length - 1), (caras = primero(divers).slice(0, 2)); }
        else if (x.key !== "standard") continue;
        if (x.key !== "standard" && !peso) continue;
        const fila = { key: x.key, motivo, caras, peso, items: x.items, cambia: x.key === "standard" ? [] : x.items.filter((i) => !std.items.some((s) => s.k === i.k)).map((i) => i.k) };
        // el defensivo nuevo (Zhonya, Randuin…) se arma por partes; la que ya protege va después del 1.er ítem
        // y el completo pasa al 4.º lugar
        if (PARTE_BUILD[x.key]) {
          for (const k of fila.cambia) {
            const parte = parteDe(k, PARTE_BUILD[x.key], I);
            const i = fila.items.findIndex((it) => it.k === k);
            if (!parte || i < 1) continue;
            const items = fila.items.slice();
            const [it] = items.splice(i, 1);
            items.splice(Math.max(i, 3), 0, it);
            Object.assign(fila, { items, parte: { ...parte, antes: 1 } });
            break;
          }
        }
        filas.push(fila);
      }
      // adaptaciones: la estándar con el objeto situacional que responde a lo que hay enfrente
      for (const a of AMENAZA) {
        const sit = situ.find((s) => a.re.test(s.contra));
        if (!sit || std.items.some((i) => i.k === sit.k) || filas.some((f) => f.items.some((i) => i.k === sit.k))) continue;
        // contra tanques ya está la build anti-resistencias de la fuente: no dos filas para lo mismo
        if (/tanques/.test(a.re.source) && filas.some((f) => /tank|resist/.test(f.key || ""))) continue;
        const quien = E.filter(a.quien);
        // burst AP / AD: tu rival de línea de ese daño que te gana la línea cuenta aunque no sea asesino
        const deDanio = /burst (AP|AD)/i.exec(a.re.source);
        if (deDanio && oppPeligra && tag(opp).dmg === deDanio[1] && !quien.includes(opp)) quien.unshift(opp);
        const deLinea = !!opp && quien.includes(opp);
        if (quien.length < a.min && !(deLinea && (deDanio || a.min <= 1))) continue;
        const parte = PARTE[a.id] ? parteDe(sit.k, PARTE[a.id], I) : null;
        const items = std.items.filter((i) => i.k !== sit.k).slice(0, 5);
        // con la parte comprada temprano, el ítem completo se termina más tarde (4.º); sin parte, donde siempre
        items.splice(Math.min(parte ? 3 : a.pos, items.length), 0, sit);
        // el rival de línea pesa doble
        const peso = quien.length - (deLinea && deDanio && quien.length === 1 ? 1 : 0) + (deLinea ? oppPesa : 0);
        const fila = { motivo: a.n, caras: quien.slice(0, 2), peso, items: items.slice(0, 5), cambia: [sit.k] };
        // la parte va enseguida después de las botas si la amenaza es tu rival de línea; si no, después del 1.er ítem
        if (parte) fila.parte = { ...parte, antes: deLinea ? 0 : 1 };
        filas.push(fila);
      }
      // la que más conviene primero; la estándar después de las que tienen motivo
      filas.sort((x, y) => y.peso - x.peso);
      const out = filas.slice(0, 4);
      if (!out.some((f) => !f.peso)) out[out.length - 1] = filas.find((f) => !f.peso) || out[out.length - 1];
      // botas: tenacidad si el rival tiene mucho control (y la fuente no puso ya otras de defensa)
      const tenacidad = ccTotal >= 11 && botas && botas.k !== "mercurys-treads";
      return {
        k: me, rol: role,
        filas: out.map((f, i) => ({ ...f, rec: i === 0 && f.peso > 0,
          botas: tenacidad && /burst|control|Seguridad/i.test(f.motivo) ? { k: "mercurys-treads", n: "Mercury's Treads", cambia: true } : botas })),
        nota: tenacidad ? "Mucho control enfrente: en las defensivas van botas de tenacidad." : "",
        adelanta: siSeAdelanta(d, E, opp, std, situ, I),
        aliados: conAliados(d, role, me, perfil, std, E, B, I),
      };
    }

    // ---------- Aliados (6-dic, pestaña propia del escudo) ----------
    // Ítems que potencian a tus compañeros (efectos verificados en los datos de Tencent, parche 7.3). Lo que más pesa es
    // el soporte: sus ítems le dan algo a otro. El tirador no tiene ítems para el soporte: cambia su orden de compra según
    // el soporte (regla propia, marcada así). Mid, jungla y top casi no tienen: la pestaña lo dice.
    const deAtaques = (k) => clases(k).includes("marksman") || (tag(k).dmg !== "AP" && clases(k).some((c) => c === "fighter" || c === "assassin"));
    function conAliados(d, role, me, perfil, std, E, B, I) {
      if (!I) return [];
      const A = ROLES_.filter((r) => r !== role && d.ally[r]).map((r) => [r, d.ally[r]]);
      const enStd = (k) => std.items.findIndex((i) => i.k === k) + 1;
      const tir = d.ally.adc && role !== "adc" ? d.ally.adc : null;
      const out = [];
      // item null = sin ítem que comprar (regla del tirador): solo el consejo
      const fila = (k, rolA, tipo, item, que, cuando, propia) =>
        (!item || I[item]) && out.push({ k, tipo: `${k === tir ? "Tu tirador" : rolA ? RNOMBRE[rolA] : "Tu equipo"} · ${tipo}`, item: item ? { k: item, n: I[item].n, es: I[item].es } : null, que,
          cuando: item && enStd(item) ? `ya está en tu build como ${enStd(item)}.º ítem.` : cuando, propia: !!propia });
      if (role === "support" && perfil === "encantador") {
        const ap = A.filter(([, k]) => tag(k).dmg === "AP");
        if (tir && deAtaques(tir)) fila(tir, "adc", "pega con ataques", "ardent-censer", "cada escudo o cura le da 30 % de velocidad de ataque.", "como 2.º ítem; si va adelante, 1.º.");
        for (const [r, k] of ap) fila(k, r, "daño AP", "staff-of-flowing-water", "escudarlo le da 40 de poder y 15 de aceleración.", tir && deAtaques(tir) ? `si ${name(tir)} va atrás, antes que el Pebetero.` : "como 2.º ítem.");
        for (const [r, k] of A) if (k !== tir && deAtaques(k) && tag(k).dive >= 2) fila(k, r, "pega con ataques", "ardent-censer", "el Pebetero también le da velocidad de ataque.", "con uno alcanza.");
        const atrapan = E.filter((k) => tag(k).cc >= 3);
        if (tir && atrapan.length >= 2) fila(tir, "adc", "lo atrapan", "mikaels-blessing", `le sacás el control (${atrapan.slice(0, 2).map(name).join(" y ")} enfrente).`, "como 3.er ítem.");
        if (A.filter(([, k]) => tag(k).engage >= 2).length >= 2) fila(A.find(([, k]) => tag(k).engage >= 2)[1], A.find(([, k]) => tag(k).engage >= 2)[0], "entra a pelear", "shurelyas-battlesong", "30 % de velocidad a todos para entrar o escapar juntos.", "como 2.º ítem si pelean en grupo desde temprano.");
      } else if (role === "support" && perfil === "tanque-sop") {
        if (tir && clases(tir).includes("marksman") && tag(tir).scale === "L") fila(tir, "adc", "escala y se muere solo", "knights-vow", "recibís parte del daño que le hacen y te curás con el daño que hace.", E.some((k) => tag(k).dive >= 2) ? "como 2.º ítem: le van a saltar encima." : "como 3.er ítem.");
        if (tir && clases(tir).includes("marksman") && tag(tir).scale === "E") fila(tir, "adc", "mata rápido", "imperial-mandate", "el rival que controlás recibe más daño unos segundos.", "como 2.º ítem.");
        if (A.filter(([, k]) => deAtaques(k)).length >= 3) fila(A.filter(([, k]) => deAtaques(k))[0][1], null, "3 o más pegan con ataques", "yordle-trap", "al frenar a un rival, vos y los aliados cerca ganan velocidad de ataque.", "como 2.º o 3.er ítem.");
      } else if (role === "adc" && d.ally.support && B && B[d.ally.support]) {
        // tu soporte cambia tu orden de compra (regla propia: no sale de datos)
        const sb = B[d.ally.support].roles ? B[d.ally.support].roles.support || Object.values(B[d.ally.support].roles)[0] : B[d.ally.support];
        const ps = perfilDe(sb.builds.find((x) => x.key === "standard") || sb.builds[0], "support", I);
        if (ps === "encantador" && !E.some((k) => clases(k).includes("assassin"))) fila(d.ally.support, "support", "te cubre", null, "te escuda: el ítem defensivo puede ir más tarde.", "solo si no hay asesino que te salte.", true);
        if (ps === "tanque-sop" && tag(d.ally.support).engage >= 2) fila(d.ally.support, "support", "entra a pelear", null, "la pelea es corta: tus ítems de daño primero.", "si engancha seguido desde el nivel 2.", true);
      }
      // la misma compra para dos: se dice en el segundo
      const visto = {};
      for (const r of out) {
        if (!r.item) continue;
        if (visto[r.item.k]) r.cuando = `es el mismo que para ${name(visto[r.item.k])}: no hace falta otro.`;
        else visto[r.item.k] = r.k;
      }
      return out;
    }

    // ---------- Si alguien se adelanta (6-dic, debajo de las builds) ----------
    // Una fila por rival, armada de antemano con el draft: la app no lee quién va adelante, así que dice qué conviene
    // contra cada uno y qué cambia si vas ganando (alcanza con la parte) o perdiendo (la parte apenas vuelvas y el completo
    // antes que el daño). La anti-curación conviene siempre.
    const RNOMBRE = { top: "Top", jungle: "Jungla", mid: "Mid", adc: "Tirador", support: "Soporte" };
    function amenazaDe(k, esOpp) {
      const g = tag(k), asesino = clases(k).includes("assassin");
      if (CURAN.has(k)) return ["cur", "cura"];
      // los tanques primero: aunque entren con daño, lo que cuesta es bajarlos
      if (g.front >= 2 && !asesino) return ["tanq", clases(k).includes("tank") ? "tanque" : "aguanta mucho"];
      if ((g.dmg === "AD" || g.dmg === "MIX") && (asesino || g.dive >= 2)) return ["ad", asesino ? "asesino" : "se tira encima"];
      if (g.dmg === "AP" && (asesino || g.dive >= 2 || esOpp)) return ["ap", asesino ? "asesino AP" : "daño AP"];
      if (g.dive >= 3) return ["mov", "muy móvil"];
      if (g.dmg === "AP") return ["ap", "daño AP"];
      if (g.dmg === "AD") return ["ad", "daño AD"];
      return null;
    }
    function siSeAdelanta(d, E, opp, std, situ, I) {
      if (!I) return [];
      const rolDe = (k) => ROLES_.find((r) => d.enemy[r] === k);
      const visto = {};
      const out = [];
      for (const k of E) {
        const esOpp = k === opp;
        const am = amenazaDe(k, esOpp);
        if (!am) continue;
        const [id, tipo] = am;
        const a = AMENAZA.find((x) => x.id === id);
        // el situacional de esa amenaza; si ya está en tu build, ese mismo (lo adelantás)
        const sit = situ.find((s) => a.re.test(s.contra));
        if (!sit || !I[sit.k]) continue;
        const it = I[sit.k], nom = it.es;
        const parte = PARTE[id] ? parteDe(sit.k, PARTE[id], I) : null;
        const yaEsta = std.items.some((i) => i.k === sit.k);
        // pestaña propia: hay lugar para nombrar la parte y el ítem
        const pn = parte && parte.es;
        let gana, pierde;
        if (id === "cur") {
          gana = `${pn || nom} igual: la cura les salva las peleas.`;
          pierde = pn ? `${pn} apenas vuelvas; ${nom} al final.` : `${nom} como 2.º ítem.`;
        } else if (id === "tanq") {
          gana = yaEsta ? `${nom}, como está en tu build.` : `${nom} como 3.er ítem.`;
          pierde = yaEsta ? `${nom}: adelantalo a 2.º ítem.` : `${nom} como 2.º ítem: sin eso no lo bajás.`;
        } else if (id === "mov") {
          gana = "nada extra: alcanza con tu build.";
          pierde = `${nom} como 2.º ítem, para frenarlo antes de que llegue.`;
        } else {
          gana = pn ? `alcanza con ${pn}${esOpp ? "; después, tu daño." : " después de tu 1.er ítem."}` : yaEsta ? "nada extra: ya está en tu build." : `${nom} después de tu 2.º ítem.`;
          pierde = pn ? `${pn} apenas vuelvas y ${nom} como 2.º ítem.` : `${nom} como 2.º ítem.`;
        }
        out.push({ k, id, tipo: `${esOpp ? "Tu línea" : RNOMBRE[rolDe(k)] || ""} · ${tipo}`, item: { k: sit.k, n: it.n, es: nom }, parte, gana, pierde });
      }
      // primero tu rival de línea, después los que más castigan (asesinos, curas)
      const ORD = { ad: 1, ap: 1, cur: 2, mov: 3, tanq: 4 };
      out.sort((x, y) => (y.k === opp) - (x.k === opp) || ORD[x.id] - ORD[y.id]);
      // la misma compra contra dos rivales: se dice en el segundo, para no comprar dos defensivos
      for (const r of out) {
        if (visto[r.item.k]) r.gana = r.gana.replace(/\.$/, ` (el mismo que contra ${name(visto[r.item.k])}).`);
        else visto[r.item.k] = r.k;
      }
      return out;
    }

    // ---------- Plan (menú del escudo en partida, docs/plan-visual-17-plan.md, maqueta 17i) ----------
    // Tu línea: vos contra tu rival y las junglas. La curva es ESTIMADA por perfil (escala + pico de tags.js).
    // Momentos del eje (segundos de partida; los niveles son aproximados para mid/top)
    const MOMENTOS = [[0, "0:00"], [90, "1:30"], [150, "nivel 3"], [270, "nivel 5"], [360, "6:00"], [510, "nivel 9"], [660, "11:00"], [1140, "19:00"]];
    function poder(k, t) {
      const g = tag(k);
      const x = Math.min(t, 1200) / 1200; // 0 = inicio, 1 = 20:00
      let p = g.scale === "E" ? 1.15 - x * 0.55 : g.scale === "L" ? 0.55 + x * 0.6 : 0.8 + Math.sin(x * Math.PI) * 0.25;
      if (g.pico === "1" && t <= 200) p += 0.25;
      if (g.pico === "5" && t >= 240 && t <= 420) p += 0.25;
      if (g.pico === "I1" && t >= 330 && t <= 600) p += 0.2;
      if (g.pico === "I2" && t >= 540 && t <= 900) p += 0.2;
      return p;
    }
    const ORDEN_ESC = { E: 0, M: 1, L: 2 };
    function planPartida(d) {
      const role = d.myRole;
      const me = role && d.ally[role];
      if (!me) return null;
      const bot = role === "adc" || role === "support";
      const opp = bot ? d.enemy.adc || d.enemy.support : d.enemy[role];
      if (!opp) return null;
      const ej = d.enemy.jungle;
      const nm = (k) => name(k);
      const f = C.forecast(d);
      const row = f.laneRows.find((x) => x.r === role);
      const b2 = bot ? bot2v2(d, f) : null;
      const sc = bot && b2 ? b2.score : row ? row.sc : 0;
      const est = !!((row && row.est) || (b2 && b2.estimado));
      const linea = sc >= 1 ? ["Ganás la línea", "cl"] : sc <= -1 ? ["Línea difícil", "ca"] : ["Línea pareja", "co"];
      const dEsc = ORDEN_ESC[tag(me).scale] - ORDEN_ESC[tag(opp).scale];
      const escala = dEsc > 0 ? ["Escalás mejor", "cl"] : dEsc < 0 ? [`${nm(opp)} escala mejor`, "ca"] : null;

      // curva y ventanas (dónde la diferencia pesa)
      // la ventaja de la línea pesa al principio y se diluye hacia el Barón
      const linea_ = (t) => Math.max(-0.3, Math.min(0.3, sc * 0.08)) * Math.max(0, 1 - t / 660);
      const curva = MOMENTOS.map(([t, txt]) => ({ t, txt, a: +(poder(me, t) + Math.max(0, linea_(t))).toFixed(2), e: +(poder(opp, t) + Math.max(0, -linea_(t))).toFixed(2) }));
      const ventanas = [];
      for (let i = 0; i < curva.length - 1; i++) {
        const dd = (curva[i].a + curva[i + 1].a - curva[i].e - curva[i + 1].e) / 2;
        const quien = dd >= 0.12 ? "a" : dd <= -0.12 ? "e" : null;
        const ult = ventanas[ventanas.length - 1];
        if (quien && ult && ult.quien === quien && ult.hasta === i) ult.hasta = i + 1;
        else if (quien) ventanas.push({ quien, desde: i, hasta: i + 1 });
      }
      const miVentana = ventanas.find((v) => v.quien === "a");
      const momentoMio = miVentana ? MOMENTOS[miVentana.desde][1] : null;
      const victoria = sc >= 1 ? `Ganar la línea y convertir la ventaja en objetivos antes que ${nm(opp)} escale.`
        : dEsc > 0 ? `Llegar parejo${momentoMio && momentoMio !== "0:00" ? ` a ${/^nivel/.test(momentoMio) ? "tu " : "las "}${momentoMio}` : ""} sin regalar oro: después sos más fuerte.`
        : dEsc < 0 ? `Sacar ventaja antes del 6:00: después ${nm(opp)} escala mejor.`
        : "Ganar la prioridad de la oleada para llegar primero a cada objetivo.";

      // por fase: quién es más fuerte (promedio de la curva en el tramo)
      const tramo = (t0, t1) => {
        const xs = curva.filter((c) => c.t >= t0 && c.t <= t1);
        const dd = xs.reduce((s, c) => s + c.a - c.e, 0) / (xs.length || 1);
        const poco = Math.abs(dd) < 0.2;
        return dd >= 0.06 ? [`Vos${poco ? " un poco" : ""}`, "cl", "a"] : dd <= -0.06 ? [`${nm(opp)}${poco ? " un poco" : ""}`, "ca", "e"] : ["Parejo", "cv", "p"];
      };
      const { H } = hechos(d);
      const otras = f.laneRows.filter((x) => x.r !== role && x.r !== "jungle" && !(bot && (x.r === "adc" || x.r === "support")));
      const gana = [...otras].sort((a, b) => b.sc - a.sc).find((x) => x.sc >= 1);
      const pierde = [...otras].sort((a, b) => a.sc - b.sc).find((x) => x.sc <= -1);
      const caras = (r) => (r === "adc" || r === "support" ? [d.ally.adc, d.ally.support] : [d.ally[r]]).filter(Boolean);
      const RNOM = { top: "Top", mid: "Mid", adc: "Bot", support: "Bot" };
      const ejN = ej ? nm(ej) : "su jungla";
      const tarde = dEsc > 0;
      const fases = [
        { k: "early", n: "EARLY", s: "0:00 a 6:00", chip: tramo(0, 360), filas: [
          ["ROTAR", "co", { txt: sc >= 1 ? "Con tu oleada empujada, conviene ir al río con tu jungla." : "Mejor no: primero cuidar tu línea." }],
          ["VISIÓN", "cv", { txt: "Ward en el cruce de tu río antes del nivel 3." }],
          ["INVASIÓN", "ci", { txt: H.invadirConviene ? "Buen momento: tu equipo gana el nivel 1." : H.riesgoInvasion ? `Mejor no: ${ejN} y su equipo ganan el nivel 1.` : "Solo si tu jungla la pide." }],
          ["OBJETIVO", "co", { txt: "Cangrejo solo con tu oleada empujada." }],
          ["SI SALE MAL", "ca", { txt: tarde ? "Farmear bajo torre: tu momento llega después." : `Farmear bajo torre y esperar a tu jungla${d.ally.jungle ? ` (${nm(d.ally.jungle)})` : ""}.` }],
        ] },
        { k: "mid", n: "MID", s: "6:00 a 11:00", chip: tramo(360, 660), filas: [
          ["ROTAR", "co", gana ? { txt: `A ${RNOM[gana.r].toLowerCase()}`, caras: caras(gana.r), fin: ": ganan su línea y suman rápido." } : { txt: "Conviene juntarse en el objetivo más cercano." }],
          ["VISIÓN", "cv", { txt: tramo(360, 660)[2] === "a" ? `Ward profunda en la jungla de ${ejN}.` : "Ward defensiva en tu jungla, cerca del dragón." }],
          ["INVASIÓN", "ci", { txt: `Buen momento si ${ejN} se muestra del otro lado del mapa.` }],
          ["OBJETIVO", "co", { txt: `Dragón y Heraldo, llegando antes que ${nm(opp)}.` }],
          ["SI SALE MAL", "ca", { txt: "Si te buscan dos, mejor retroceder hacia tu equipo." }],
        ] },
        { k: "late", n: "LATE", s: "Barón en adelante", chip: tramo(660, 1140), filas: [
          ["ROTAR", "co", pierde ? { txt: RNOM[pierde.r], caras: caras(pierde.r), fin: ` pierde con ${nm(d.enemy[pierde.r])}: mejor no ir solo.` } : { txt: "Mejor moverse con tu equipo." }],
          ["VISIÓN", "cv", { txt: "Barrer visión antes del Barón." }],
          ["INVASIÓN", "ci", { txt: `Solo con ${ejN} a la vista en el mapa.` }],
          ["OBJETIVO", "co", { txt: "Barón y ancestral, siempre con visión." }],
          ["SI SALE MAL", "ca", { txt: `Si falta ${ejN}, mejor esperar al lado del grupo.` }],
        ] },
      ];

      // cómo jugás la línea: la guía de WildRiftCore (o por perfil) en cuatro casillas
      const g = C.laneGuide(d);
      const prim = (t) => String(t || "").split(/(?<=\.)\s+/)[0];
      const PREF = ["La clave", "Cómo jugarla", "Momento crítico", "Evitá", "Vas bien si", "Tu duelo", "Dónde ir", "Cubrí"];
      const guia = PREF.map((k) => (g.rows.find(([x]) => x === k) || [])).filter((x) => x.length && x[1]).slice(0, 4)
        .map(([k, t]) => [k.toUpperCase(), C.teclas(k === "Evitá" ? "Evitá " + prim(t) : prim(t))]);
      const antes = role === "jungle" ? `Conviene un ward en la entrada de tu jungla: por ahí puede invadir ${ejN}.`
        : bot ? `Conviene un ward en el arbusto del río de bot: por ahí entra ${ejN}.`
        : `Conviene un ward en el cruce de tu río: por ahí entra ${ejN} a tu línea.`;
      return { k: me, rol: role, rival: opp, jungla: ej || null, linea, escala, est, victoria, curva, ventanas, fases, guia, antes };
    }

    // ---------- reglas ----------
    const COND = /^(!)?([A-Za-z0-9_]+)(?:(>=|<=)(-?[\d.]+))?$/;
    function cumple(si, H) {
      for (const c of si || []) {
        const m = COND.exec(c);
        if (!m) return false;
        const v = H[m[2]];
        if (v === undefined || v === null) return false; // no se sabe: no sale
        if (m[3]) {
          const ok = m[3] === ">=" ? v >= +m[4] : v <= +m[4];
          if (m[1] ? ok : !ok) return false;
        } else if (m[1] ? v : !v) return false;
      }
      return true;
    }
    // {variable} -> valor; si falta alguna, el tip no se puede decir: null
    function llenar(texto, V) {
      let falta = false;
      const out = texto.replace(/\{(\w+)\}/g, (_, k) => {
        if (V[k] == null || V[k] === "") falta = true;
        return V[k] ?? "";
      });
      return falta ? null : C.teclas(out);
    }
    function eloDe(perfil) {
      if (!perfil) return null;
      if (perfil.elo === "bajo" || perfil.elo === "alto") return perfil.elo;
      const r = perfil.rangoJugador;
      if (!r) return null;
      return K.elo.bajo.includes(r) ? "bajo" : K.elo.alto.includes(r) ? "alto" : null;
    }
    // Tips de K.tips que aplican: rol, elo, plan, no vistos y condiciones cumplidas
    function candidatos(momento, role, perfil, H, V, EST, opts = {}) {
      const elo = eloDe(perfil);
      const vistos = new Set(opts.vistos || []);
      const out = [];
      for (const t of K.tips) {
        if (t.momento !== momento || vistos.has(t.id)) continue;
        if (t.roles && t.roles.length && !t.roles.includes(role)) continue;
        if (t.elo && t.elo !== "todos" && t.elo !== elo) continue;
        if (opts.plan === "free" && t.plan !== "free") continue;
        if (!cumple(t.si, H)) continue;
        let texto = llenar(t.texto, V);
        if (!texto) continue;
        const estimado = (t.si || []).some((c) => EST.has(c.replace(/^!/, "").replace(/(>=|<=).*$/, "")));
        if (estimado && !/estimado/.test(texto)) texto += " (estimado)";
        out.push({ id: t.id, texto, prioridad: t.prioridad, tema: t.tema, plan: t.plan, estimado, porque: t.si || [], tip: t });
      }
      return out;
    }
    // Uno por tema, los de más prioridad primero, hasta `max`
    function elegir(list, max) {
      const temas = new Set();
      const out = [];
      for (const x of [...list].sort((a, b) => b.prioridad - a.prioridad)) {
        if (temas.has(x.tema)) continue;
        temas.add(x.tema);
        out.push(x);
        if (out.length >= max) break;
      }
      return out;
    }

    // ctx = { momento: "pick"|"carga"|"inicio", draft, perfil, vistos, guia (laneGuide), plan, max }
    function tips(ctx) {
      const d = ctx.draft;
      if (!d || !d.myRole) return [];
      if (ctx.momento !== "pick" && !d.ally[d.myRole]) return []; // carga e inicio: con tu campeón elegido
      const { H, V, EST } = hechos(d);
      let list = candidatos(ctx.momento, d.myRole, ctx.perfil, H, V, EST, ctx);
      // la guía de línea ya trae el texto real de WildRiftCore para tu cruce: no lo repetimos
      if (ctx.momento === "carga" && ctx.guia && (ctx.guia.rows || []).some(([k]) => k === "La clave")) list = list.filter((x) => x.tema !== "linea");
      const max = ctx.max || K.max[ctx.momento] || 3;
      return elegir(list, max).map(({ tip, ...x }) => x);
    }

    // ---------- paneles del draft (5-dic): los calcula el server; el celu los usa de respaldo sin conexión ----------
    const RN_ = { top: "Barón", jungle: "Jungla", mid: "Mid", adc: "ADC", support: "Soporte" };
    // Panel del pick (19a) con línea, equipo, sinergia y total. pool = tus campeones de esa línea.
    // Orden (11-dic, pedido de Pablo): 1) tu preselección (o lo que tenés marcado en la grilla), 2-4) los 3 de tier
    // más fuerte de la línea en el parche (de tu pool o no), 5-7) los 3 de tu pool que mejor le van a tu rival de
    // línea, y después el resto de tu pool de esa línea.
    // presel = la preselección que vio la app; si ya confirmaste, va tu campeón.
    function panelPick(d, poolDe, presel) {
      const rol = d.myRole;
      if (!rol) return null;
      const base = JSON.parse(JSON.stringify(d));
      base.ally[rol] = null;
      const todos = C.recommend(base);
      const elegido = d.ally[rol] || (presel && todos.some((r) => r.k === presel) ? presel : null);
      const pool = (poolDe || []).filter((k) => C.CH[k]);
      const lanePts = (r) => r.total - r.meta * 0.8 - r.team - r.syn;
      const opp = rol === "support" ? base.enemy.adc || base.enemy.support : base.enemy[rol];
      const usados = new Set(elegido ? [elegido] : []);
      const pre = elegido ? todos.filter((r) => r.k === elegido) : [];
      // a igual tier, primero el que mejor le va en este draft
      const tier = todos.filter((r) => r.s && !usados.has(r.k)).sort((a, b) => a.s.lvl - b.s.lvl || b.total - a.total).slice(0, 3);
      tier.forEach((r) => usados.add(r.k));
      // contra tu rival de línea (de a medio punto; a igual línea, el total). A ciegas, solo el total.
      const vsRival = (r) => (opp ? Math.round(lanePts(r) * 2) / 2 : 0);
      // sin pool: se sigue con lo mejor contra tu rival de línea entre los jugados en el rol
      const resto = (pool.length ? todos.filter((r) => pool.includes(r.k)) : todos.filter((r) => r.s).slice(0, 12))
        .filter((r) => !usados.has(r.k)).sort((a, b) => vsRival(b) - vsRival(a) || b.total - a.total).slice(0, pool.length ? 20 : 3);
      const aliados = ["top", "jungle", "mid", "adc", "support"].filter((r) => r !== rol);
      const fila = (r) => {
        const syn = aliados.map((ar) => {
          const ak = base.ally[ar];
          if (!ak) return { r: ar, k: null };
          const w = C.pairWeight(rol, ar);
          const sy = C.synergy(r.k, ak);
          return sy ? { r: ar, k: ak, n: +(sy.pts * w).toFixed(1), real: sy.tier } : { r: ar, k: ak, n: +(C.pairProfile(r.k, ak, rol, ar) * w * 0.7).toFixed(1), real: null };
        });
        const why = r.reasons.map(([c, t]) => ({ c, t: t.replace(/(\d)\.(\d)/g, "$1,$2").replace(/(\d)% WR/, "$1 % WR") }));
        const lineaWhy = (why.find((x) => opp && x.t.includes(name(opp))) || {}).t || "";
        const equipoWhy = (why.find((x) => /engage|peel|frontline|control|poke|divers|Protege|escalen|Frágil|CC/i.test(x.t)) || {}).t || "no suma";
        const con = JSON.parse(JSON.stringify(base));
        con.ally[rol] = r.k;
        const keys = Object.values(con.ally).filter(Boolean);
        const p = C.teamProfile(keys);
        const falta = [p.front < 2 ? "frontline" : null, p.engage < 2 ? "engage" : null].filter(Boolean);
        return { k: r.k, tier: r.s ? C.TIERS[r.s.lvl] : "–", wr: r.s ? r.s.adj : null, total: r.total, meta: r.meta * 0.8, linea: lanePts(r), team: r.team, syn: r.syn,
          lineaWhy: lineaWhy.replace(/^Le gana a /, "le gana a ").replace(/^Pierde contra /, "pierde con ") || (opp ? "estimado" : "a ciegas"), equipoWhy,
          sinergia: syn, motivos: why.slice(0, 5), falta, pct: keys.length >= 2 && Object.values(con.enemy).some(Boolean) ? C.forecast(con).pct : null, elegido: r.k === elegido };
      };
      const marca = (grupo) => (r) => ({ ...fila(r), grupo, fuera: pool.length > 0 && !pool.includes(r.k) });
      const nE = Object.values(base.enemy).filter(Boolean).length;
      const sinAl = aliados.filter((r) => !base.ally[r]).map((r) => RN_[r].toLowerCase());
      return { rol, opp, aliados: aliados.map((r) => base.ally[r] ? r : null).filter(Boolean),
        filas: [...pre.map(marca("pre")), ...tier.map(marca("tier")), ...resto.map((r, i) => marca(!pool.length ? "linea" : i < 3 ? "pool" : "resto")(r))], meta: [], conPool: pool.length > 0,
        parche: C.D.patch || null,
        sub: [`${nE ? `${nE === 5 ? "Los 5" : nE} rivales ya eligieron` : "Ningún rival eligió todavía"}`, sinAl.length ? `falta ${sinAl.join(" y ")} de tu equipo` : ""].filter(Boolean).join(" · ") };
    }
    // Panel de bloqueos (22d): contra tu preselección, para tu pool, para la compo y "pickeala".
    function panelBans(d, poolDe, primero, presel) {
      const rol = d.myRole;
      if (!rol) return null;
      // 5-dic (2): la preselección suma una sección arriba; tu pool y la compo siguen estando (como la maqueta 22d)
      const pool = (poolDe || []).filter((k) => k !== presel).slice(0, 4);
      const lista = C.banPicks(d, pool, 6, primero);
      const listaPre = presel ? C.banPicks(d, [presel], 3, false).filter((b) => !b.pick) : [];
      if (!lista.length && !listaPre.length) return null;
      const vs = (c, k, r) => { const m = C.lane(c, k, r); return m && m.score != null ? Math.round(m.score) : null; };
      const dato = (k, r) => { const s = C.stat(k, r); if (!s) return ""; return s.br >= 5 ? `lo banea el ${Math.round(s.br)} %` : `lo pickean el ${Math.round(s.pr)} %`; };
      const fila = (b, contra = pool) => ({ k: b.k, tier: b.tier, pick: b.pick,
        txt: b.pick ? `Tenés el 1er pick · ${b.tier} en ${RN_[rol].toLowerCase()}` : [b.vs ? `Le gana a tu ${name(b.vs)}` : `Tier ${b.tier} en ${RN_[rol].toLowerCase()}`, dato(b.k, rol)].filter(Boolean).join(" · "),
        pool: contra.map((c) => ({ k: c, n: vs(c, b.k, rol) })) });
      const pre = listaPre.slice(0, 2).map((b) => fila(b, [presel]));
      const enPre = new Set(pre.map((x) => x.k));
      const linea = lista.filter((b) => !b.pick && !enPre.has(b.k)).map((b) => fila(b));
      const pk = lista.filter((b) => b.pick).map((b) => fila(b));
      // para la compo: por cada aliado ya elegido (no vos), su peor counter jugado (pick ≥ 4 %) que siga libre
      const tomados = new Set([...(d.bans || []), ...Object.values(d.ally), ...Object.values(d.enemy)].filter(Boolean));
      const enLinea = new Set([...linea.map((x) => x.k), ...enPre]);
      const compo = [];
      for (const r of ROLES_) {
        const a = d.ally[r];
        if (!a || r === rol) continue;
        const stats = (C.D.stats[C.getRank()] || {})[r] || {};
        let peor = null;
        for (const k of Object.keys(stats)) {
          if (tomados.has(k) || enLinea.has(k) || stats[k].pr < 4) continue;
          const n = vs(a, k, r);
          if (n != null && n <= -2 && (!peor || n < peor.n)) peor = { k, n };
        }
        if (peor) compo.push({ k: peor.k, tier: C.TIERS[C.stat(peor.k, r).lvl], a, r, n: peor.n,
          txt: `Frena a tu ${name(a)} en ${RN_[r].toLowerCase()} · ${dato(peor.k, r)}` });
      }
      // 5-dic (4): más opciones (el panel llega hasta abajo)
      return { rol, primero, presel: presel || null, pre, linea: linea.slice(0, presel ? 4 : 5), compo: compo.slice(0, 3), pk, bans: d.bans || [] };
    }
    return { tips, hechos, composicion, planPartida, itemsPartida, panelPick, panelBans, compPower, duoJgMid, bot2v2, cumple, llenar, candidatos, elegir, eloDe, K, T };
  }

  root.WRCoach = { create };
})(typeof window !== "undefined" ? window : globalThis);
