/* Revisión después de la partida (WRAnalisis): sin DOM, como core.js y coach.js.
   Durante la partida la app NO muestra nada: solo guarda fotos del estado (contrato en docs/plan-coach.md §4).
   Al terminar, esto recorre la línea de tiempo, calcula los hechos de cada foto (mirando también lo que pasó
   después: si te mataron, si se llevaron el dragón) y evalúa los tips "revision" de data/coach.js con el mismo
   motor de reglas del coach. Si una foto no trae un dato, los tips que lo necesitan no salen.

   const an = WRAnalisis.create(coach);   // coach = WRCoach.create(core, WR_COACH)
   an.revision({ draft, perfil, fotos, resultado, plan })
     -> { errores: [...], bien: [...], practicar, eventos, resultado }   (cada uno con id, t, min, texto, veces) */
(function (root) {
  "use strict";

  // Zonas del minimapa por NOMBRE de carril (top = Barón, bot = dragón), no por posición en pantalla: en Wild Rift el mapa
  // se ve invertido según el lado, así que "arriba/abajo" de acá significa top/bot, nunca arriba/abajo de la pantalla.
  // Cuando se lea el minimapa hay que normalizar por lado antes de llenar las zonas.
  const MITAD = {
    "top-linea": "arriba", "top-rio": "arriba", "foso-baron": "arriba", "jungla-aliada-arriba": "arriba", "jungla-rival-arriba": "arriba",
    "top-torre-aliada": "arriba", "top-torre-rival": "arriba",
    "bot-linea": "abajo", "bot-rio": "abajo", "foso-dragon": "abajo", "jungla-aliada-abajo": "abajo", "jungla-rival-abajo": "abajo",
    "bot-torre-aliada": "abajo", "bot-torre-rival": "abajo",
    "mid-linea": "medio", base: "base",
  };
  const OLEADA = { top: "top", jungle: null, mid: "mid", adc: "bot", support: "bot" };
  const LINEA = { top: ["top-linea", "top-torre-rival"], mid: ["mid-linea"], adc: ["bot-linea", "bot-torre-rival"], support: ["bot-linea", "bot-torre-rival"] };
  const RIO = { top: ["top-rio", "foso-baron"], mid: ["top-rio", "bot-rio"], adc: ["bot-rio", "foso-dragon"], support: ["bot-rio", "foso-dragon"] };
  const ZONA_DRAGON = ["foso-dragon", "bot-rio", "jungla-aliada-abajo", "jungla-rival-abajo"];
  const ZONA_BARON = ["foso-baron", "top-rio", "jungla-aliada-arriba", "jungla-rival-arriba"];
  const LEJOS_DE_MID = ["top-linea", "bot-linea", "top-torre-aliada", "bot-torre-aliada", "top-torre-rival", "bot-torre-rival", "foso-baron", "foso-dragon", "base"];
  const MI_MITAD = { top: "arriba", mid: "medio", adc: "abajo", support: "abajo", jungle: null };
  const WARD_DURA = 90; // [sin verificar] duración de la ward del amuleto en WR
  const VENTANA = 45; // "por salir": hasta 45 s antes del objetivo
  const JUNTAR = 60; // el mismo error dentro de 60 s es uno solo

  const min = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
  // y lógico con "no se sabe": false gana, después undefined, después true
  const y = (...xs) => (xs.some((x) => x === false) ? false : xs.some((x) => x === undefined || x === null) ? undefined : true);

  function create(coach) {
    const K = coach.K;
    const T = K.timers;

    function revision({ draft: d, perfil, fotos = [], resultado = null, plan = "premium" }) {
      const role = d.myRole;
      const base = coach.hechos(d); // hechos del draft (comboBot, duoJgMidFuerte...) y nombres
      const fs = [...fotos].filter((f) => f && typeof f.t === "number").sort((a, b) => a.t - b.t);
      const eventos = [];

      // estado que se arrastra de foto en foto
      let jgVisto = null; // { t, zona } última vez que se vio a la jungla rival
      const dragones = { aliado: null, rival: null };
      const barones = { aliado: null, rival: null };
      let proxDragon = T.dragon;
      let proxBaron = T.baron;
      const jgRival = (f) => (f.campeones || []).find((c) => c.lado === "rival" && c.rol === "jungle");
      const cuenta = (f, lado, cosa) => {
        const e = f.equipos && f.equipos[lado];
        if (!e || e[cosa] == null) return null;
        return Array.isArray(e[cosa]) ? e[cosa].length : +e[cosa];
      };
      // ¿pasa algo en las fotos de (t, t+seg]? true si pasa, false si se sabe que no, undefined si no hay datos
      const despues = (i, seg, fn) => {
        let sabe = false;
        for (let j = i + 1; j < fs.length && fs[j].t - fs[i].t <= seg; j++) {
          const v = fn(fs[j], j);
          if (v === true) return true;
          if (v === false) sabe = true;
        }
        return sabe ? false : undefined;
      };
      const zonaYo = (f) => (f.yo && f.yo.zona) || null;
      const vivos = (f, lado) => {
        const cs = (f.campeones || []).filter((c) => c.lado === lado);
        return { n: cs.filter((c) => !c.muerto).length, total: cs.length };
      };

      fs.forEach((f, i) => {
        const prev = fs[i - 1];
        const t = f.t;
        const yo = f.yo || {};
        const H = { ...base.H };
        const V = { ...base.V, min: min(t) };

        // jungla rival: última vez vista (de esta foto o de antes)
        const jg = jgRival(f);
        if (jg && jg.visto && jg.visto.t != null) jgVisto = { t: jg.visto.t, zona: jg.visto.zona };
        if (f.campeones) {
          if (!jg) H.junglaRivalNoVista = undefined;
          else if (jg.muerto) H.junglaRivalNoVista = 0;
          else H.junglaRivalNoVista = Math.max(0, Math.round(t - (jgVisto ? jgVisto.t : 0)));
          V.sinVer = H.junglaRivalNoVista;
        }
        const reciente = jgVisto && t - jgVisto.t <= 20 && jg && !jg.muerto;
        const mitadJg = reciente ? MITAD[jgVisto.zona] : null;
        if (jg && f.campeones) {
          if (!reciente) H.junglaRivalLejos = false;
          else if (role === "mid") H.junglaRivalLejos = LEJOS_DE_MID.includes(jgVisto.zona);
          else if (MI_MITAD[role]) H.junglaRivalLejos = mitadJg !== MI_MITAD[role] && mitadJg !== "medio";
        }

        // tu línea y la visión
        const vivo = yo.muerto === true ? false : yo.muerto === false ? true : undefined;
        const ol = OLEADA[role];
        if (ol && f.oleadas && f.oleadas[ol] != null) H.lineaPusheada = f.oleadas[ol] === "rival";
        if (LINEA[role] && zonaYo(f)) H.enMiLinea = LINEA[role].includes(zonaYo(f));
        if (RIO[role] && Array.isArray(f.wards)) H.wardRio = f.wards.some((w) => RIO[role].includes(w.zona) && (w.t == null || t - w.t <= WARD_DURA));
        if (vivo !== false) H.pusheandoSinVision = y(H.lineaPusheada, H.enMiLinea, H.wardRio === undefined ? undefined : !H.wardRio);
        if (H.lineaPusheada === true) H.lineaPusheada = y(true, H.enMiLinea, vivo);
        if (H.wardRio === true && !H.lineaPusheada) H.wardRio = false; // "empujaste con visión": solo si empujabas
        H.murioPronto = despues(i, 20, (g) => (g.yo && g.yo.muerto != null ? g.yo.muerto === true : undefined));
        H.rotoDespues = despues(i, 30, (g) => {
          const z = zonaYo(g);
          if (!z) return undefined;
          return !(LINEA[role] || []).includes(z) && z !== "base";
        });

        // muerte con uno menos (cuenta de todo el mapa, en la foto de antes)
        if (prev && prev.yo && prev.yo.muerto === false && yo.muerto === true) {
          H.murioAhora = true;
          const a = vivos(prev, "aliado");
          const r = vivos(prev, "rival");
          const yoEnLista = (prev.campeones || []).some((c) => c.lado === "aliado" && c.rol === role);
          const nA = a.n + (yoEnLista ? 0 : 1);
          if (r.total === 5 && a.total + (yoEnLista ? 0 : 1) === 5) {
            H.conUnoMenos = nA < r.n;
            V.vivosA = nA;
            V.vivosR = r.n;
          }
        } else if (prev && prev.yo && prev.yo.muerto != null) H.murioAhora = false;

        // objetivos: dragón y Barón (horario de las notas del parche; lo que lea el visual lo corrige)
        for (const lado of ["aliado", "rival"]) {
          const n = cuenta(f, lado, "dragones");
          if (n != null) {
            if (dragones[lado] != null && n > dragones[lado]) {
              if (lado === "aliado") H.tomamosDragon = true;
              proxDragon = t + T.dragonRe < T.elementalesHasta ? t + T.dragonRe : null;
            }
            dragones[lado] = n;
          }
          const b = cuenta(f, lado, "barones");
          if (b != null) {
            if (barones[lado] != null && b > barones[lado]) proxBaron = null; // la reaparición del Barón no está verificada
            barones[lado] = b;
          }
        }
        if (H.tomamosDragon === undefined && dragones.aliado != null) H.tomamosDragon = false;
        const ob = f.objetivos || {};
        const saleDragon = ob.dragon && ob.dragon.sale != null ? ob.dragon.sale : proxDragon;
        const saleBaron = ob.baron && ob.baron.sale != null ? ob.baron.sale : proxBaron;
        const z = zonaYo(f);
        if (saleDragon != null) {
          const faltan = saleDragon - t;
          H.dragonPorSalir = faltan >= 0 && faltan <= VENTANA;
          if (H.dragonPorSalir) V.faltan = Math.round(faltan);
          if (z) H.enZonaDragon = ZONA_DRAGON.includes(z);
          const r0 = dragones.rival;
          H.rivalTomoEseDragon = despues(i, VENTANA + 90, (g) => {
            const n = cuenta(g, "rival", "dragones");
            return n == null || r0 == null ? undefined : n > r0;
          });
        }
        if (H.enZonaDragon === undefined && z && H.tomamosDragon) H.enZonaDragon = ZONA_DRAGON.includes(z);
        if (Array.isArray(f.wards)) H.wardEnZonaDragon = f.wards.some((w) => (w.zona === "foso-dragon" || w.zona === "bot-rio") && (w.t == null || t - w.t <= 60));
        if (saleBaron != null) {
          const faltan = saleBaron - t;
          H.baronPorSalir = faltan >= 0 && faltan <= VENTANA;
          if (H.baronPorSalir) V.faltan = Math.round(faltan);
          if (z) H.enZonaBaron = ZONA_BARON.includes(z);
          const r0 = barones.rival;
          H.rivalTomoEseBaron = despues(i, VENTANA + 90, (g) => {
            const n = cuenta(g, "rival", "barones");
            return n == null || r0 == null ? undefined : n > r0;
          });
        }

        // jungla: oportunidades de dive (oleada contra la torre rival + jungla rival lejos + combinación)
        if (role === "jungle" && f.oleadas) {
          const arriba = jg && f.campeones ? (reciente ? mitadJg === "arriba" : false) : undefined;
          if (f.oleadas.bot != null) H.diveBotPosible = y(f.oleadas.bot === "rival", arriba, base.H.comboBot);
          if (f.oleadas.mid != null) {
            const lejosMid = jg && f.campeones ? (reciente ? LEJOS_DE_MID.includes(jgVisto.zona) : false) : undefined;
            H.diveMidPosible = y(f.oleadas.mid === "rival", lejosMid, base.H.duoJgMidFuerte);
          }
          H.fueABot = despues(i, 30, (g) => (zonaYo(g) ? ["bot-linea", "bot-torre-rival", "bot-rio", "foso-dragon"].includes(zonaYo(g)) : undefined));
          H.fueAMid = despues(i, 30, (g) => (zonaYo(g) ? zonaYo(g) === "mid-linea" : undefined));
        }

        for (const x of coach.candidatos("revision", role, perfil, H, V, new Set(), { plan: "premium" })) {
          const clave = /dragon/.test(x.id) && saleDragon != null ? `${x.id}@${saleDragon}` : /baron/.test(x.id) && saleBaron != null ? `${x.id}@${saleBaron}` : null;
          eventos.push({ id: x.id, tipo: x.tip.tipo, t, min: V.min, texto: x.texto, prioridad: x.prioridad, practicar: x.tip.practicar || null, plan: x.plan, clave });
        }
      });

      // juntar repetidos: misma clave de objetivo, o el mismo id dentro de 60 s
      const juntos = [];
      for (const e of eventos) {
        const igual = juntos.find((j) => j.id === e.id && (e.clave ? j.clave === e.clave : e.t - j.ultimo <= JUNTAR));
        if (igual) {
          igual.ultimo = e.t;
          continue;
        }
        juntos.push({ ...e, ultimo: e.t, veces: 1 });
      }
      // cuántas veces pasó cada id en la partida (separadas por más de 60 s)
      const veces = {};
      for (const j of juntos) veces[j.id] = (veces[j.id] || 0) + 1;
      const limpio = (j) => ({ id: j.id, tipo: j.tipo, t: j.t, min: j.min, texto: j.texto, veces: veces[j.id] });
      const peso = (j) => j.prioridad + (veces[j.id] - 1) * 5;
      const primero = (list) => {
        const vistos = new Set();
        return list.filter((j) => !vistos.has(j.id) && vistos.add(j.id));
      };
      const malos = primero(juntos.filter((j) => j.tipo !== "bien").sort((a, b) => peso(b) - peso(a)));
      const buenos = primero(juntos.filter((j) => j.tipo === "bien").sort((a, b) => peso(b) - peso(a)));
      const aPracticar = [...malos].filter((j) => j.practicar).sort((a, b) => veces[b.id] - veces[a.id] || b.prioridad - a.prioridad)[0];
      const gratis = plan === "free";
      return {
        resultado,
        errores: malos.slice(0, gratis ? 1 : 3).map(limpio),
        bien: buenos.slice(0, gratis ? 1 : 2).map(limpio),
        practicar: aPracticar ? { id: aPracticar.id, texto: aPracticar.practicar, veces: veces[aPracticar.id] } : null,
        eventos: gratis ? undefined : juntos.map(limpio),
      };
    }

    return { revision, min };
  }

  root.WRAnalisis = { create };
})(typeof window !== "undefined" ? window : globalThis);
