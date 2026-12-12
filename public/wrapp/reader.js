/* WR · lector de pantallas del draft — lógica pura, sin DOM.
 * Recibe el texto que lee el OCR (ML Kit en el celu; el OCR de Windows en las pruebas) y dice en qué
 * pantalla está el juego y qué se ve: bans, picks, turno, roles, reloj. No sabe nada del recomendador:
 * el seguidor (tracker) junta las lecturas y arma el draft que usa core.js.
 *
 * Formato del OCR (líneas con su caja, en píxeles de la captura):
 *   { width, height, lines: [{ text, x, y, w, h, gold? }] }
 *   gold: true si el texto es dorado (lo mide la app en los píxeles). Tu fila del draft va en dorado,
 *   así que con eso no hace falta saber tu nombre de jugador.
 *
 *   const R = WRReader.create(window.WR_DATA.champions);
 *   R.read(ocr, { myName: "MiNick" })  -> { screen, ... }
 *   const T = WRReader.tracker(R);  T.update(ocr);  T.toDraft(core)
 *
 * Probado con un cliente en español a 2400×1080 (20:9). Las coordenadas están en esa escala; otros
 * formatos de pantalla se calibran en la beta.
 */
(function (root) {
  const W = 2400;
  const H = 1080;
  const ROLE_KEYS = ["top", "jungle", "mid", "adc", "support"];
  // Etiqueta de rol en la fila de un aliado que todavía no eligió
  const ROLE_LABEL = { "CARRIL CENTRAL": "mid", SOPORTE: "support", "CARRIL DEL DRAGON": "adc", "CARRIL DE BARON": "top", JUNGLA: "jungle" };
  // Centro vertical (aprox.) de las 5 filas de cada lado en el draft
  const ROWS_Y = [178, 322, 464, 608, 753];
  // Tarjetas de la pantalla de carga: orden fijo top, jungla, mid, ADC, soporte. Arriba aliados, abajo rivales.
  // Se recortan y agrandan ×3 antes del OCR (leídas enteras salen mal).
  const LOADING_CARDS = {
    xs: [446, 756, 1064, 1370, 1676],
    w: 276,
    ally: { y: 322, h: 84 },
    enemy: { y: 830, h: 115 },
  };

  const KDA = /\d+\s*\/\s*\d+\s*\/\s*\d+/; // "7/4/0" en el marcador final
  const upper = (s) => String(s).toUpperCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  const norm = (s) => String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z]/g, "");
  function lev(a, b) {
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
    for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++)
      for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    return d[a.length][b.length];
  }

  function create(champions) {
    const list = champions.map((c) => ({ key: c.key, name: c.name, n: norm(c.name) }));

    // Campeón por texto entero (títulos del draft, bans): tolera 1 letra mal cada 5
    function champExact(text) {
      const t = norm(text);
      if (t.length < 3) return null;
      let best = null;
      let bd = 99;
      for (const c of list) {
        const d = lev(t, c.n);
        if (d < bd) (bd = d), (best = c);
      }
      return best && bd <= Math.floor(best.n.length / 5) ? best.key : null;
    }
    // Campeón al principio de "nombre + skin" (pantalla de carga); el OCR a veces se come 1-2 letras iniciales
    function champPrefix(text) {
      const t = norm(text);
      let best = null;
      let bs = 0;
      for (const c of list) {
        for (let cut = 0; cut <= 2; cut++) {
          const part = c.n.slice(cut);
          if (part.length < 3) continue;
          const d = lev(t.slice(0, part.length), part);
          const score = (part.length - d - cut) / c.n.length;
          if (d <= Math.floor(part.length / 5) && score > bs) (bs = score), (best = c.key);
        }
      }
      return best;
    }

    // Pasa las cajas a la escala de referencia 2400×1080
    function scale(ocr) {
      const kx = (ocr.width || W) / W;
      const ky = (ocr.height || H) / H;
      return (ocr.lines || []).map((l) => ({ text: String(l.text || "").trim(), x: l.x / kx, y: l.y / ky, w: (l.w || 0) / kx, h: (l.h || 0) / ky, gold: !!l.gold, ring: l.ring }));
    }

    // ---------- ¿qué pantalla es? ----------
    function classify(L) {
      const head = L.filter((l) => l.y < 60 && l.x > 700 && l.x < 1700).map((l) => upper(l.text)).join(" ");
      const all = upper(L.map((l) => l.text).join(" | "));
      if (/BLOQUEOS DE ALIADOS|BLOQUEOS DE OPONENTES/.test(all)) return "ban-summary";
      // Tu turno cambia el título ("¡BLOQUEA A UN CAMPEÓN!", "¡ELIGE A TU CAMPEÓN!"); el OCR a veces parte
      // palabras ("CAM PEÓN"). "ESPERANDO A LOS DEMÁS" sale en la selección cuando ya elegiste.
      // "TU CARRIL: CENTRAL": unos segundos antes de los bloqueos, con el mapa entero (tu rol y de qué lado se ve)
      if (/TU CARRIL/.test(head)) return "lane";
      // "¡PRESELECCIONA UN CAMPEÓN!" viene pegada antes de los bloqueos: se trata como bloqueos (sin captura que
      // lo confirme todavía; si su pantalla es otra, las filas sin nombre de carril no se leen y no rompe nada)
      if (/FASE DE BLOQUEO|BLOQUEA A UN|PRESELECCIONA/.test(head)) return "ban";
      if (/EL.GE A TU|SELECCIONANDO|ESPERANDO A LOS DEM/.test(head)) return "pick";
      if (/FASE DE PREPARACI/.test(head)) return "prep";
      // Fin de la partida (antes que el reloj: el marcador final trae la duración "Wild Rift·18:30").
      // 1) el cartel grande "VICTORIA" / "DERROTA" con "CALCULANDO RECOMPENSAS..."; 2) el marcador final:
      // el resultado arriba al centro y las 10 filas con K/D/A; 3) las estadísticas (Rendimiento, DATOS, CONTINUAR).
      const kdas = L.filter((l) => KDA.test(l.text)).length;
      if (result(L) && (/RECOMPENSAS/.test(all) || kdas >= 6)) return kdas >= 6 ? "end" : "result";
      if (/CONTINUAR/.test(all) && /RENDIMIENTO|CONTRIBUCI|DATOS/.test(all)) return "end-stats";
      if (clock(L)) return "game";
      if (/RECOMENDADO|ARMADOS DE OBJETOS/.test(all)) return "shop";
      // Carga: sin título; nombres de jugadores en dos filas (aliados arriba, rivales abajo)
      const inBand = (y0, y1) => L.filter((l) => l.y > y0 && l.y < y1 && l.x > 400 && l.x < 2000).length;
      // Algunos celus muestran una línea suelta arriba al centro durante la carga: se acepta si es una sola y ya
      // hay campeones en las tarjetas (dic-2026: Xiaomi y HONOR a 2712/2442 de ancho)
      // (los números sueltos, como ping o FPS, no cuentan: Infinix X6886 muestra "200" y "35" arriba)
      const headN = L.filter((l) => l.y < 60 && l.x > 700 && l.x < 1700 && !/^[\d\s%.,:()msMS]+$/.test(l.text)).length;
      const champsEnBandas = L.filter((l) => ((l.y > 320 && l.y < 400) || (l.y > 780 && l.y < 940)) && champExact(l.text)).length;
      if ((!head || (headN <= 1 && champsEnBandas >= 2)) && inBand(320, 400) >= 4 && inBand(780, 940) >= 4) return "loading";
      return "unknown";
    }

    // "VICTORIA" o "DERROTA", grande y al centro (el cartel) o arriba al centro (el marcador). El OCR come letras
    // y mete comillas ('DE"ROTA 30'): se compara palabra por palabra con 1 letra de tolerancia.
    function result(L) {
      for (const l of L) {
        if (l.x + l.w / 2 < 700 || l.x + l.w / 2 > 1700 || l.y > 500) continue;
        for (const w of upper(l.text).split(/\s+/)) {
          const t = w.replace(/[^A-Z]/g, "");
          if (t.length >= 5 && lev(t, "VICTORIA") <= 1) return "victoria";
          if (t.length >= 5 && lev(t, "DERROTA") <= 1) return "derrota";
        }
      }
      return null;
    }
    // Duración, en el marcador final debajo del modo de juego ("Wild Rift·18:30"), arriba a la izquierda
    function duration(L) {
      for (const l of L) {
        if (l.x > 700 || l.y > 130) continue;
        const m = /(\d{1,2})[:.](\d{2})(?!\d)/.exec(l.text);
        if (m && +m[2] < 60 && +m[1] >= 3) return { text: `${m[1]}:${m[2]}`, seconds: +m[1] * 60 + +m[2] };
      }
      return null;
    }

    function clock(L) {
      const t = L.find((l) => /^\d{2}:\d{2}$/.test(l.text) && l.x > 1800 && l.y < 300);
      if (!t) return null;
      const [m, s] = t.text.split(":").map(Number);
      return { text: t.text, seconds: m * 60 + s };
    }

    // Filas de aliados del draft (izquierda): rol si todavía no eligió, campeón si ya eligió, y el jugador
    function allyRows(L, myName) {
      return ROWS_Y.map((y) => {
        const ls = L.filter((l) => l.x < 700 && l.y > y - 25 && l.y < y + 75 && l.text).sort((p, q) => p.y - q.y);
        if (!ls.length) return null;
        const top = ls[0];
        const player = ls[1]?.text ?? null;
        const role = ROLE_LABEL[upper(top.text)] || null;
        const champ = role ? null : champExact(top.text);
        const me = !!(ls[1]?.gold || (myName && player && lev(norm(player), norm(myName)) <= Math.floor(norm(myName).length / 5)));
        return { player, role, champ, me };
      });
    }
    // Filas de rivales (derecha): campeón confirmado o null ("Jugador N" = todavía no eligió)
    function enemyRows(L) {
      return ROWS_Y.map((y) => {
        const t = L.filter((l) => l.x >= 1800 && l.y > y - 25 && l.y < y + 75 && l.text).sort((p, q) => p.y - q.y)[0];
        return t && !/^Jugador/i.test(t.text) ? champExact(t.text) : null;
      });
    }
    // "Primera selección" aparece del lado del equipo que pickea primero
    function firstPick(L) {
      const f = L.find((l) => /PRIMERA SELECCI/.test(upper(l.text)));
      return f ? (f.x < W / 2 ? "ally" : "enemy") : null;
    }

    // ---------- leer una captura ----------
    function read(ocr, opts = {}) {
      const L = scale(ocr);
      const screen = classify(L);
      const out = { screen };
      if (screen === "lane") {
        // Tu rol, del título; y el lado del mapa: el ícono violeta del foso de Barón arriba = normal (lo mide la app)
        const head = upper(L.filter((l) => l.y < 60).map((l) => l.text).join(" "));
        const rol = [[/CENTRAL/, "mid"], [/BARON/, "top"], [/DRAGON/, "adc"], [/SOPORTE/, "support"], [/JUNGLA/, "jungle"]].find(([re]) => re.test(head));
        if (rol) out.myRole = rol[1];
        if (ocr.mapa && typeof ocr.mapa.y === "number") out.lado = ocr.mapa.y < 0.5 ? "normal" : "invertido";
      } else if (screen === "ban") {
        out.allies = allyRows(L, opts.myName);
        out.first = firstPick(L);
        // "¡Preselecciona!": la app mide el aro dorado de cada cara (como en tu turno de pick): el resaltado es tu preselección
        const grid = L.filter((l) => typeof l.ring === "number").map((l) => ({ k: champExact(l.text), ring: l.ring })).filter((g) => g.k);
        if (grid.length) out.grid = grid;
      } else if (screen === "ban-summary") {
        const bans = L.filter((l) => l.x > 700 && l.x < 1700 && l.y > 300).map((l) => ({ k: champExact(l.text), y: l.y })).filter((b) => b.k);
        out.bans = { ally: bans.filter((b) => b.y < 600).map((b) => b.k), enemy: bans.filter((b) => b.y >= 600).map((b) => b.k) };
        out.allies = allyRows(L, opts.myName);
      } else if (screen === "pick") {
        const head = upper(L.filter((l) => l.y < 60 && l.x > 700 && l.x < 1700).map((l) => l.text).join(" "));
        out.turn = /EL.GE/.test(head) ? "me" : /TU EQUIPO/.test(head) ? "ally" : "enemy";
        out.allies = allyRows(L, opts.myName);
        out.enemies = enemyRows(L);
        out.first = firstPick(L);
        // Tu turno: cuánto dorado tiene el aro de cada cara de la grilla (lo mide la app, ver Ocr.aro)
        const grid = L.filter((l) => typeof l.ring === "number").map((l) => ({ k: champExact(l.text), ring: l.ring })).filter((g) => g.k);
        if (grid.length) out.grid = grid;
      } else if (screen === "loading") {
        out.cards = readLoading(L, opts.myName);
      } else if (screen === "result" || screen === "end") {
        out.resultado = result(L);
        const d = screen === "end" ? duration(L) : null;
        if (d) (out.duracion = d.text), (out.duracionSeg = d.seconds);
      } else if (screen === "game") {
        const c = clock(L);
        out.clock = c.text;
        out.seconds = c.seconds;
        out.laneGuide = c.seconds <= 30; // la guía de líneas se muestra de la base a la torre
      }
      return out;
    }

    // Recortes de las 10 tarjetas de la carga, en píxeles de una captura de width×height
    function loadingCrops(width = W, height = H) {
      const kx = width / W;
      const ky = height / H;
      const out = [];
      for (const team of ["ally", "enemy"])
        LOADING_CARDS.xs.forEach((x, i) =>
          out.push({ team, role: ROLE_KEYS[i], x: Math.round(x * kx), y: Math.round(LOADING_CARDS[team].y * ky), w: Math.round(LOADING_CARDS.w * kx), h: Math.round(LOADING_CARDS[team].h * ky) }),
        );
      return out;
    }
    // Campeón de una tarjeta de carga (OCR del recorte). La última línea es el nombre del jugador.
    function readLoadingCard(ocr) {
      const lines = (ocr.lines || []).map((l) => String(l.text || ""));
      const text = lines.slice(0, Math.max(1, lines.length - 1)).join(" ");
      return champPrefix(text);
    }

    // Campeón en cualquier parte del texto (skins que van antes del nombre: "PROYECTO: Pyke"). El más largo.
    function champAnywhere(text) {
      const t = norm(text);
      let best = null;
      for (const c of list) if (c.n.length >= 3 && t.includes(c.n) && (!best || c.n.length > best.n.length)) best = c;
      return best ? best.key : null;
    }
    // Nombres cortos que usan las skins en la carga ("Yi Espada Eterna", "Fiddle Cabeza de Calabaza"): palabra suelta
    const CORTOS = { yi: "masteryi", fiddle: "fiddlesticks", mundo: "drmundo", kog: "kogmaw", xin: "xinzhao", lee: "leesin",
      jarvan: "jarvaniv", aurelion: "aurelionsol", tf: "twistedfate", nunu: "nunuwillump", velkoz: "velkoz", khazix: "khazix" };
    function champCorto(text) {
      for (const w of String(text).split(/[^A-Za-zÀ-ÿ']+/)) {
        const k = CORTOS[norm(w)];
        if (k && list.some((c) => c.key === k)) return k;
      }
      return null;
    }
    // Carga leída de la captura entera (ML Kit lee bien los nombres; al OCR de Windows le hacen falta
    // los recortes de loadingCrops). Por tarjeta: las líneas de arriba son campeón + skin y la última, el jugador.
    function readLoading(L, myName) {
      const out = { ally: [], enemy: [] };
      for (const team of ["ally", "enemy"]) {
        const band = LOADING_CARDS[team];
        for (const x of LOADING_CARDS.xs) {
          const ls = L.filter((l) => {
            const cx = l.x + l.w / 2;
            return l.text && cx > x && cx < x + LOADING_CARDS.w && l.y > band.y - 30 && l.y < band.y + band.h;
          }).sort((p, q) => p.y - q.y);
          if (!ls.length) {
            out[team].push(null);
            continue;
          }
          const text = ls.slice(0, Math.max(1, ls.length - 1)).map((l) => l.text).join(" ");
          // Tu tarjeta: la última línea es tu nombre de jugador
          const pl = ls[ls.length - 1];
          const esMio = pl.gold || (myName && norm(myName) && lev(norm(pl.text), norm(myName)) <= Math.floor(norm(myName).length / 5));
          if (team === "ally" && ls.length > 1 && esMio) out.me = LOADING_CARDS.xs.indexOf(x);
          out[team].push(champPrefix(text) || champAnywhere(text) || champCorto(text));
        }
      }
      return out;
    }

    // ---------- durante la partida y el final (6-dic): todo lo que se pueda, para analizar después ----------
    // Nada se muestra en vivo (política de Riot): esto solo se junta y se manda al server.

    /** Saca nombres de jugadores de un texto: "Pancho (Shyvana) derribó a Papai (Ashe)" -> "§ (Shyvana) derribó a § (Ashe)". */
    function sinNombres(t) {
      return String(t).replace(/(^|[|,.:;!¡]\s*|\s(?:a|de|por|y)\s+)([^()|,:;]{1,30}?)\s*\(([^)]{2,20})\)/g, (m, pre, nom, ch) =>
        champExact(ch) ? `${pre}§ (${ch})` : m);
    }

    /** HUD de arriba a la derecha (recorte x 1840-2300, y 0-90): kills de cada equipo, reloj, tu K/D/A, ping y FPS. */
    function hud(ocr) {
      const t = (ocr.lines || []).map((l) => String(l.text || "")).join(" | ");
      const out = {};
      let m = /(\d{1,3})\s*vs\.?\s*(\d{1,3})/i.exec(t);
      if (m) out.marcador = [+m[1], +m[2]];
      m = /(?<!\d)(\d{1,2}):(\d{2})(?!\d)/.exec(t);
      if (m && +m[2] < 60) (out.reloj = `${m[1]}:${m[2]}`), (out.s = +m[1] * 60 + +m[2]);
      m = /(?<![\d/])(\d{1,2})\s*\/\s*(\d{1,2})\s*[/,]\s*(\d{1,2})(?![\d/])/.exec(t);
      if (m) out.kda = [+m[1], +m[2], +m[3]];
      m = /(\d{1,4})\s*m[s5]?\b/i.exec(t);
      if (m) out.ping = +m[1];
      m = /F?PS\s*[:.]?\s*(\d{1,3})/i.exec(t);
      if (m) out.fps = +m[1];
      return out;
    }

    const ANUNCIOS = [
      [/primera sangre/i, "primera-sangre"], [/asesinato doble/i, "doble"], [/asesinato triple/i, "triple"],
      [/asesinato cu[aá]druple/i, "cuadruple"], [/masacre|pentakill|asesinato m[uú]ltiple/i, "masacre"],
      [/ace|aniquilaci/i, "ace"], [/racha|imparable|leyenda|dominando/i, "racha"], [/apagado|apag[oó] la racha|termin[oó] la racha/i, "fin-racha"],
      [/torre|torreta/i, "torre"], [/inhibidor/i, "inhibidor"], [/drag[oó]n/i, "dragon"], [/heraldo/i, "heraldo"],
      [/bar[oó]n/i, "baron"], [/anciano/i, "anciano"], [/portal/i, "portales"], [/rendir|rendici/i, "rendicion"],
      [/ataquen|retrocedan|cuidado|ayuda|reagrup|en camino/i, "aviso"], [/sub[ií]ditos/i, "subditos"],
    ];
    /** Cartel del centro (recorte x 800-1600, y 150-280): "¡El equipo enemigo mató al Barón Nashor!", "¡Asesinato doble!"... */
    function anuncio(ocr) {
      const t = (ocr.lines || []).map((l) => String(l.text || "").trim()).filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
      if (t.replace(/[^A-Za-zÁÉÍÓÚáéíóúñÑ]/g, "").length < 6) return null;
      const texto = sinNombres(t.replace(/^[iíl1|]\s*(?=[A-ZÁÉÍÓÚ])/, "¡").replace(/^[^A-Za-zÁÉÍÓÚ¡]+/, ""));
      // el OCR confunde I y l ("ASESlNATO"): se prueba también con las l cambiadas por i
      const tipo = (ANUNCIOS.find(([re]) => re.test(texto) || re.test(texto.replace(/l/g, "i"))) || [, "otro"])[1];
      // equipo = quién lo consiguió ("Tu equipo perdió una torreta" = lo consiguió el rival)
      const perdio = /perdi[oód]|destruy[oe]ron tu|tu .* fue destruid/i.test(texto);
      let equipo = /enemig|rival/i.test(texto) ? "rival" : /tu equipo|aliad|nuestro/i.test(texto) ? "aliado" : null;
      if (perdio) equipo = equipo === "rival" ? "aliado" : "rival";
      const out = { texto, tipo };
      if (equipo && tipo !== "aviso") out.equipo = equipo;
      const m = /drag[oó]n (?:de(?:l| la| los)? )?([A-Za-zÁÉÍÓÚáéíóúñ]+)/i.exec(texto);
      if (tipo === "dragon" && m) out.dragon = m[1].toLowerCase();
      return out;
    }

    /** Chat abierto (columna derecha): kills con su oro, mensajes y avisos del sistema. Sin nombres: solo campeones. */
    function chat(ocr) {
      const L = scale(ocr).filter((l) => l.x > 1650 && l.x < 2300 && l.y < 400 && l.text);
      // une las líneas partidas (una frase ocupa 2 renglones, ~32 px de separación)
      const frases = [];
      for (const l of L.sort((p, q) => p.y - q.y)) {
        const ult = frases[frases.length - 1];
        if (ult && l.y - ult.y1 < 18 && !/\(\w[^)]*\)\s*:/.test(l.text) && !/derrib|mat[oó]/.test(l.text)) (ult.t += " " + l.text), (ult.y1 = l.y + l.h);
        else frases.push({ t: l.text, y: l.y, y1: l.y + l.h });
      }
      const out = [];
      for (const f of frases) {
        const t = f.t.replace(/\s+/g, " ").trim();
        let m = /\(([^)]{2,20})\)\s*(?:derrib[oó]|mat[oó]|asesin[oó])\s+a\s+.*?\(([^)]{2,20})\)(?:.*?obtuvo\s+(\d{2,4})\s*de oro)?/i.exec(t);
        if (m) { out.push({ tipo: "kill", asesino: champExact(m[1]), victima: champExact(m[2]), oro: m[3] ? +m[3] : null }); continue; }
        m = /\(([^)]{2,20})\)\s*:\s*(.+)$/.exec(t);
        if (m) { out.push({ tipo: "mensaje", campeon: champExact(m[1]), texto: m[2].slice(0, 120) }); continue; }
        if (/rendir|rendici/i.test(t)) out.push({ tipo: "rendicion", texto: sinNombres(t).slice(0, 120) });
        else if (t.split(" ").length >= 3) out.push({ tipo: "sistema", texto: sinNombres(t).slice(0, 120) });
      }
      return out;
    }

    /** Estadísticas del final (Puntuación, Rendimiento..., DATOS): puntaje y el "Mejor N%" de cada barra (el largo de la
     *  barra lo mide la app en píxeles). */
    function finStats(ocr) {
      const L = scale(ocr);
      const out = {};
      const p = L.find((l) => /^\d{2,3}$/.test(l.text.trim()) && l.x < 420 && l.y > 150 && l.y < 280 && l.h > 40);
      if (p) out.puntaje = +p.text.trim();
      const barras = [["carriles", 380], ["celebracion", 490], ["carril", 600], ["equipo", 710]];
      out.mejor = {};
      for (const [k, y] of barras) {
        const l = L.find((x) => x.x > 950 && x.x < 1250 && Math.abs(x.y + x.h / 2 - (y + 42)) < 30);
        const m = l && /(\d{1,3})\s*%?\s*$/.exec(l.text.replace(/^.*?jor\s*/i, "").replace(/[lI]/g, "1").replace(/[oO]/g, "0"));
        out.mejor[k] = m ? +m[1] : null;
      }
      // DATOS: valores (si se ven) debajo de cada nombre
      out.datos = L.filter((l) => l.y > 940 && l.x < 1100 && /\d/.test(l.text)).map((l) => [l.text.slice(0, 20), Math.round(l.x)]);
      return out;
    }

    /** Marcador final: las 10 filas (orden de líneas: barón, jungla, mid, ADC, soporte) con K/D/A, oro y puntaje.
     *  Los nombres no se mandan. */
    function finMarcador(ocr) {
      const L = scale(ocr);
      const out = { resultado: result(L), duracion: duration(L)?.seconds ?? null, kills: null, filas: { ally: [], enemy: [] } };
      const k = L.filter((l) => l.y < 120 && /^\d{1,3}$/.test(l.text.trim()));
      const ka = k.find((l) => l.x > 850 && l.x < 1060), ke = k.find((l) => l.x > 1340 && l.x < 1550);
      if (ka && ke) out.kills = [+ka.text, +ke.text];
      const FILAS_Y = [230, 374, 518, 662, 806];
      for (const [lado, x0, x1] of [["ally", 600, 1200], ["enemy", 1600, 2200]]) {
        for (const y of FILAS_Y) {
          const fila = L.filter((l) => l.x > x0 && l.x < x1 && l.y > y - 30 && l.y < y + 70);
          const kda = fila.map((l) => /(\d{1,2})\s*\/\s*(\d{1,2})\s*\/\s*(\d{1,2})/.exec(l.text)).find(Boolean);
          const oro = fila.map((l) => /^(\d{1,2}\s?\d{3})$/.exec(l.text.trim())).find(Boolean);
          const pts = fila.filter((l) => /^\d{2,3}$/.test(l.text.trim()) && l.x > x0 + 380).map((l) => +l.text.trim());
          const mvp = fila.some((l) => /MVP|SVP/.test(upper(l.text)));
          out.filas[lado].push({ kda: kda ? [+kda[1], +kda[2], +kda[3]] : null, oro: oro ? +oro[1].replace(/\s/g, "") : null, puntaje: pts.length ? pts[pts.length - 1] : null, mvp: mvp || undefined });
        }
      }
      const pc = L.find((l) => /PUNTUACI.N DE CAMPE/.test(upper(l.text)));
      if (pc) {
        const ls = L.filter((l) => l.y > pc.y + 10 && l.y < pc.y + 60 && l.x >= pc.x - 10 && l.x < pc.x + 300).map((l) => l.text).join(" ");
        const m = /(\d{3,5})\s*\(?\s*([+-]?\s*\d{1,3})?/.exec(ls);
        if (m) out.puntuacionCampeon = { valor: +m[1], cambio: m[2] ? +m[2].replace(/\s/g, "") : null };
      }
      out.sancion = L.some((l) => /SANCI/.test(upper(l.text))) || undefined;
      return out;
    }

    /** Cuadro entero sin nombres de jugadores: cada línea con su posición (para re-analizar en el server). */
    function crudo(ocr) {
      return scale(ocr).filter((l) => l.text).slice(0, 140).map((l) => {
        const t = l.text.trim();
        const may = t === t.toUpperCase() && /[A-ZÁÉÍÓÚÑ]{3}/.test(t);
        const ok = champExact(t) || /^[\d\s:/.,%+()·xX-]+$/.test(t) || t.split(/\s+/).length >= 3 || (may && t.length > 4 && /^[A-ZÁÉÍÓÚÑ ]+$/.test(t) && !/\d/.test(t) && t.length < 30 && /[AEIOU]{1}/.test(t) && UI_FIJO.test(t));
        return [ok ? sinNombres(t).slice(0, 80) : "§", Math.round(l.x), Math.round(l.y), Math.round(l.w), Math.round(l.h)];
      });
    }
    const UI_FIJO = /CLASIFICATORIA|DERROTA|VICTORIA|DATOS|CONTINUAR|COMPARTIR|VOLVER|MEJOR|RENDIMIENTO|AVISO|ACEPTAR|PUNTUACI|TIENDA|RECOMENDADO|MVP|SVP/;

    return { read, classify: (ocr) => classify(scale(ocr)), loadingCrops, readLoadingCard, champExact, champPrefix, hud, anuncio, chat, finStats, finMarcador, crudo, sinNombres };
  }

  // ---------- seguidor: junta las lecturas de una partida ----------
  // Lo que en una pantalla no se ve (el rol de un aliado que ya eligió, los bans durante el draft)
  // se recuerda de las anteriores. Se reinicia con reset() al empezar otra partida.
  // opts.confirm = N: un campeón (pick o ban) se acepta recién cuando sale igual en N lecturas
  // seguidas (en el celu, 2: se lee varias veces por segundo y una lectura suelta puede fallar).
  function tracker(R, opts = {}) {
    const need = opts.confirm || 1;
    let votes = {};
    let next = {};
    const ok = (key) => {
      if (!(key in next)) next[key] = (votes[key] || 0) + 1;
      return next[key] >= need;
    };
    let st;
    // Tu nombre de jugador aprendido de tu fila del draft (dorada): sirve en la carga de las partidas siguientes
    // aunque la app arranque con el draft terminado (dic-2026: varios "sin-mi-campeon")
    let nombreVisto = null;
    const reset = () => {
      votes = {};
      st = {
        screen: null,
        turn: null,
        first: null,
        roleOf: {}, // jugador aliado -> rol (se ve en su fila mientras no eligió)
        allyOrder: [], // roles en orden de pick (orden actual de las filas)
        ally: {}, // rol -> campeón
        myRole: null,
        bans: [],
        enemyPicks: [], // en orden de pick
        loading: null, // { ally: {rol: campeón}, enemy: {rol: campeón} } confirmado en la carga
        clock: null,
        aroMin: {}, // campeón -> el menor dorado de su aro visto en este draft (cómo se ve sin resaltar)
        hover: null, // el que tenés resaltado en tu turno (si sos último, la fase termina sin verlo confirmado)
        // Bloqueos ("¡Preselecciona!"): aparte del pick, para que una lectura de ahí nunca pase a ser tu campeón
        presel: null,
        preselCand: null, // visto resaltado en el cuadro anterior: se confirma con 2 cuadros seguidos
        aroBan: {}, // campeón -> { n: cuadros vistos, min: menor dorado sin contar el primer cuadro }
        myGuess: false, // tu campeón salió del resaltado, no de tu fila
        lado: null, // "normal" | "invertido": cómo se ve el mapa (pantalla "TU CARRIL", antes de los bloqueos)
        resultado: null, // "victoria" | "derrota" (cartel del final o marcador)
        duracion: null, // segundos (marcador final)
      };
    };
    reset();

    // Las filas del draft van en orden de pick y pueden reordenarse (cambios de orden), así que el
    // rol de cada aliado se recuerda por su nombre de jugador. Se ve en su fila mientras no eligió.
    function takeAllies(rows) {
      const roles = rows.map((r) => {
        if (!r) return null;
        if (r.role && r.player) st.roleOf[r.player] = r.role;
        return r.role || (r.player && st.roleOf[r.player]) || null;
      });
      // Un solo aliado sin rol (ej: el OCR no leyó su nombre) y un solo rol libre: sale por descarte
      const free = ROLE_KEYS.filter((k) => !roles.includes(k));
      const unknown = roles.map((x, i) => (!x && rows[i] ? i : -1)).filter((i) => i >= 0);
      if (free.length === 1 && unknown.length === 1) roles[unknown[0]] = free[0];
      // Aliados que ya eligieron campeón pero cuyo rol nunca se vio (la app arrancó con el draft empezado):
      // se guardan aparte y toDraft() les reparte los roles libres según el pick rate
      st.unplaced = rows.filter((r, i) => r && r.champ && !roles[i]).map((r) => r.champ);
      rows.forEach((r, i) => {
        if (!r || !roles[i]) return;
        if (r.champ && ok(`ally:${roles[i]}=${r.champ}`)) st.ally[roles[i]] = r.champ;
        if (r.me) st.myRole = roles[i];
        if (r.me && r.player && norm(r.player).length >= 3) nombreVisto = r.player;
      });
      if (roles.every(Boolean) && new Set(roles).size === 5) st.allyOrder = roles;
    }

    // Resaltado en la grilla: el aro de la cara elegida se pone dorado. Algunas caras ya tienen dorado propio
    // (el pelo de Zoe), así que cuenta el que se enciende contra cómo se veía antes: ≥ 0,05 y el triple de su
    // mínimo. Si todavía no hay con qué comparar, tiene que destacarse de lejos del segundo.
    function takeHover(grid) {
      let best = null;
      const vals = grid.map((g) => g.ring).sort((a, b) => b - a);
      for (const g of grid) {
        const min = st.aroMin[g.k];
        const sube = min != null ? g.ring >= Math.max(0.05, 3 * min) : g.ring >= 0.06 && g.ring >= 1.8 * (vals[1] || 0) && g.ring === vals[0];
        if (sube && (!best || g.ring > best.ring)) best = g;
      }
      for (const g of grid) st.aroMin[g.k] = Math.min(st.aroMin[g.k] ?? 1, g.ring);
      if (best) st.hover = best.k;
    }

    // Preselección en los bloqueos (8-dic): antes usaba lo mismo que el pick y en todas las partidas salía Brand
    // sin elegirlo: su cara tiene fuego dorado propio y en el primer cuadro (sin con qué comparar) ganaba por
    // destacarse de las demás. Ahora no hay atajo: la cara tiene que encenderse contra cómo se veía antes (sin
    // contar el primer cuadro en que aparece, que puede venir con la pantalla a medio aparecer), ser la más
    // dorada del cuadro por lejos y repetirse en 2 cuadros seguidos. Si no, no hay preselección (mejor nada que otro).
    function takePresel(grid) {
      const vals = grid.map((g) => g.ring).sort((a, b) => b - a);
      let best = null;
      for (const g of grid) {
        const a = st.aroBan[g.k];
        const sube = a && a.min != null && g.ring >= Math.max(0.08, 3 * a.min) && g.ring === vals[0] && g.ring >= 1.8 * (vals[1] || 0);
        if (sube && (!best || g.ring > best.ring)) best = g;
      }
      for (const g of grid) {
        const a = (st.aroBan[g.k] = st.aroBan[g.k] || { n: 0, min: null });
        if (a.n > 0) a.min = Math.min(a.min ?? 1, g.ring);
        a.n++;
      }
      if (best && st.preselCand === best.k) st.presel = best.k;
      st.preselCand = best ? best.k : null;
    }

    function update(ocr) {
      const r = R.read(ocr, { myName: opts.myName || nombreVisto });
      next = {};
      st.screen = r.screen;
      if (r.first) st.first = r.first;
      // "TU CARRIL: X" es la fuente más segura de tu rol (texto del juego, no tu fila del draft)
      if (r.myRole && ok(`rol:${r.myRole}`)) st.myRole = r.myRole;
      if (r.lado && ok(`lado:${r.lado}`)) st.lado = r.lado;
      if (r.allies) takeAllies(r.allies);
      // Bans: la pantalla se completa con una animación y cada cuadro trae una lista distinta, así que no se
      // espera a que se repita la lista entera (nunca pasaba): se suman los que aparecen. Son nombres exactos
      // en la zona de bloqueos, así que una lectura falsa es muy rara.
      if (r.bans) st.bans = [...new Set([...st.bans, ...r.bans.ally, ...r.bans.enemy])].slice(0, 10);
      if (r.turn) st.turn = r.turn;
      if (r.grid) r.screen === "ban" ? takePresel(r.grid) : takeHover(r.grid);
      // Se terminó la selección sin ver tu campeón confirmado (pickeaste último): va el que tenías resaltado
      if ((r.screen === "prep" || r.screen === "loading") && st.myRole && !st.ally[st.myRole] && st.hover && !Object.values(st.ally).includes(st.hover)) {
        st.ally[st.myRole] = st.hover;
        st.myGuess = true;
      }
      if (r.enemies) for (const k of r.enemies) if (k && !st.enemyPicks.includes(k) && ok(`enemy:${k}`)) st.enemyPicks.push(k);
      if (r.screen === "game") st.clock = r.seconds;
      if (r.resultado && ok(`res:${r.resultado}`)) st.resultado = r.resultado;
      if (r.duracionSeg && ok(`dur:${r.duracionSeg}`)) st.duracion = r.duracionSeg;
      // Carga leída de la captura entera: se usa si trae al menos 8 de 10 (si no, mejor los recortes)
      // y si no es peor que una lectura anterior.
      // Se cuenta después del descarte con el draft: con skins de nombre raro ("Zumbeemo") la tarjeta no se lee,
      // pero el campeón ya se vio en el draft (28-nov: 7 de 10 leídos y la carga nunca se confirmaba).
      if (r.cards) {
        // Las tarjetas entran con una animación y cada cuadro lee algunas: se juntan las de todos los cuadros
        // de la carga (dic-2026: celus que nunca llegaban a 8 en un solo cuadro)
        // Votos por tarjeta: en la animación un cuadro puede leer una tarjeta corrida y repetir un campeón en otro rol
        // (7-dic: Jinx en mid y en jungla, Gwen perdida; Ahri en 3 roles). Cada tarjeta se queda con el más leído.
        const cv = st.cardVotes || (st.cardVotes = { ally: [{}, {}, {}, {}, {}], enemy: [{}, {}, {}, {}, {}] });
        for (const t of ["ally", "enemy"]) r.cards[t].forEach((k, i) => { if (k) cv[t][i][k] = (cv[t][i][k] || 0) + 1; });
        const acc = { ally: [], enemy: [] };
        for (const t of ["ally", "enemy"]) acc[t] = cv[t].map((v) => Object.keys(v).sort((p, q) => v[q] - v[p])[0] || null);
        // Un campeón en dos tarjetas: queda en la que más se leyó (empate: en ninguna, sale por descarte o por rol)
        for (const t of ["ally", "enemy"]) {
          for (const k of new Set(acc[t].filter(Boolean))) {
            const idx = acc[t].map((x, i) => (x === k ? i : -1)).filter((i) => i >= 0);
            if (idx.length < 2) continue;
            const n = idx.map((i) => cv[t][i][k]);
            const max = Math.max(...n);
            const gana = n.filter((x) => x === max).length === 1 ? idx[n.indexOf(max)] : -1;
            for (const i of idx) if (i !== gana) acc[t][i] = null;
          }
        }
        if (!st.myRole && typeof r.cards.me === "number") st.myRole = ROLE_KEYS[r.cards.me];
        const cards = completar({ ally: acc.ally.slice(), enemy: acc.enemy.slice() });
        // Sin rol propio (arrancó con el draft empezado): tu campeón resaltado en la grilla está en tu tarjeta
        if (!st.myRole && st.hover && cards.ally.includes(st.hover)) st.myRole = ROLE_KEYS[cards.ally.indexOf(st.hover)];
        const n = [...cards.ally, ...cards.enemy].filter(Boolean).length;
        if (n >= 8 && n >= (st.loadingCount || 0) && ok(`load:${JSON.stringify(cards)}`)) {
          applyLoading(cards);
          st.loadingCount = n;
        }
      }
      votes = next;
      return r;
    }

    // Carga: cards = { ally: [5 campeones|null], enemy: [...] } en orden top..soporte.
    // Si falta uno solo de un lado, sale por descarte contra lo que se vio en el draft.
    function completar(cards) {
      const seen = { ally: Object.values(st.ally), enemy: st.enemyPicks };
      const out = {};
      for (const team of ["ally", "enemy"]) {
        const got = cards[team].slice();
        const miss = got.map((k, i) => (k ? -1 : i)).filter((i) => i >= 0);
        const left = seen[team].filter((k) => !got.includes(k));
        if (miss.length === 1 && left.length === 1) got[miss[0]] = left[0];
        out[team] = got;
      }
      return out;
    }
    function applyLoading(cards) {
      const got = completar(cards);
      const out = { ally: {}, enemy: {} };
      for (const team of ["ally", "enemy"]) ROLE_KEYS.forEach((r, i) => (out[team][r] = got[team][i] || null));
      st.loading = out;
      return out;
    }

    // Campeones sueltos en los roles libres: la combinación con más pick rate de cada uno en su rol
    function porRol(core, ks, libres) {
      let best = {}, bs = -Infinity;
      const usado = new Set(), pick = {};
      const go = (i, s) => {
        if (i === ks.length) { if (s > bs) (bs = s), (best = { ...pick }); return; }
        for (const r of libres) {
          if (usado.has(r)) continue;
          usado.add(r); pick[r] = ks[i];
          go(i + 1, s + Math.log((core.stat(ks[i], r, "1")?.pr || 0) + 0.05));
          usado.delete(r); delete pick[r];
        }
      };
      go(0, 0);
      return best;
    }
    // Draft en el formato de core.js. Roles rivales: confirmados en la carga o estimados (guessRoles)
    function toDraft(core) {
      const d = core.emptyDraft();
      const L = st.loading;
      for (const r of ROLE_KEYS) d.ally[r] = (L && L.ally[r]) || st.ally[r] || null;
      if (!L && st.unplaced && st.unplaced.length) {
        const libres = ROLE_KEYS.filter((r) => !d.ally[r] && r !== st.myRole);
        const ks = st.unplaced.filter((k) => !Object.values(d.ally).includes(k));
        if (ks.length && ks.length <= libres.length) Object.assign(d.ally, porRol(core, ks, libres));
      }
      let enemyGuessed = false;
      if (L && ROLE_KEYS.some((r) => L.enemy[r])) {
        Object.assign(d.enemy, L.enemy);
        // Huecos de la carga (tarjeta sin leer o repetida): los rivales del draft que faltan, en el rol que más juegan
        const ks = st.enemyPicks.filter((k) => !Object.values(d.enemy).includes(k));
        const libres = ROLE_KEYS.filter((r) => !d.enemy[r]);
        if (ks.length && ks.length <= libres.length) Object.assign(d.enemy, porRol(core, ks, libres));
      }
      else if (st.enemyPicks.length) (d.enemy = core.guessRoles(st.enemyPicks)), (enemyGuessed = true);
      d.bans = st.bans.slice();
      if (st.myRole) d.myRole = st.myRole;
      if (st.first) d.first = st.first;
      if (st.allyOrder.length === 5) d.order.ally = st.allyOrder.slice();
      if (enemyGuessed) {
        // las filas rivales también van en orden de pick: los que ya eligieron, primero
        const picked = ROLE_KEYS.filter((r) => d.enemy[r]).sort((a, b) => st.enemyPicks.indexOf(d.enemy[a]) - st.enemyPicks.indexOf(d.enemy[b]));
        d.order.enemy = [...picked, ...ROLE_KEYS.filter((r) => !d.enemy[r])];
      }
      return { draft: d, enemyGuessed };
    }

    return { update, applyLoading, toDraft, reset, get state() { return st; } };
  }

  // ---------- página de runas ----------
  // La app manda `sat`: saturación 0-9 por celda (100 × 45). Lo marcado va a color, lo demás en gris.
  // Devuelve lo que tenés puesto: { keystone, primary, runes: [3 de la principal], secondary, secRune }
  const SAT_COLS = 100, SAT_ROWS = 45;
  function runeSlots(RUNES) {
    const L = RUNES.layout;
    const ks = RUNES.keystones.map(([k], i) => ({ k, x: L.keystones.x0 + (i * (L.keystones.x1 - L.keystones.x0)) / (RUNES.keystones.length - 1), y: L.keystones.y }));
    const branch = (side) => RUNES.branches.map((b, i) => ({ k: b.k, x: L.branchX[side][i], y: L.branchY }));
    const runes = (side, b) => b.rows.map((row, r) => row.map(([k], i) => ({ k, x: L.runeX[side][row.length][i], y: L.rowY[r] })));
    return { ks, branch, runes };
  }
  function readRunes(ocr, RUNES) {
    const s = ocr && ocr.sat;
    if (!s || s.length < SAT_COLS * SAT_ROWS) return null;
    // promedio de las 2×2 celdas del centro del ícono
    const at = (p) => {
      const cx = p.x * SAT_COLS - 0.5, cy = p.y * SAT_ROWS - 0.5;
      let t = 0;
      for (const dy of [0, 1]) for (const dx of [0, 1]) {
        const x = Math.max(0, Math.min(SAT_COLS - 1, Math.floor(cx) + dx)), y = Math.max(0, Math.min(SAT_ROWS - 1, Math.floor(cy) + dy));
        t += +s[y * SAT_COLS + x];
      }
      return t / 4;
    };
    const best = (list, min = 2) => {
      const v = list.map((p) => ({ p, v: at(p) })).sort((a, b) => b.v - a.v);
      return v[0] && v[0].v >= min && v[0].v - (v[1]?.v ?? 0) >= 1 ? v[0].p : null;
    };
    const S = runeSlots(RUNES);
    const out = { keystone: best(S.ks)?.k || null };
    for (const side of ["primary", "secondary"]) {
      const b = best(S.branch(side), 1.5);
      out[side] = b ? b.k : null;
    }
    const pb = RUNES.branches.find((b) => b.k === out.primary);
    out.runes = pb ? S.runes("primary", pb).map((row) => best(row)?.k || null) : [];
    const sb = RUNES.branches.find((b) => b.k === out.secondary);
    out.secRune = sb ? best(S.runes("secondary", sb).flat())?.k || null : null;
    return out;
  }

  root.WRReader = { create, tracker, LOADING_CARDS, ROWS_Y, readRunes, runeSlots };
})(typeof window !== "undefined" ? window : globalThis);
