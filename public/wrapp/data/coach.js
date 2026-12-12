// Base de conocimiento del coach (editable a mano, como tags.js). La usa public/coach.js.
// Fuentes y marcas de cada regla: docs/coach-conocimiento.md. Diseño: docs/plan-coach.md.
//
// Cada tip:
//   id        único: "<momento>.<nombre>"
//   momento   pick | carga | inicio | revision (después de la partida; nada se muestra en vivo)
//   roles     [] = todos
//   elo       todos | bajo | alto (bajo = Hierro a Platino, alto = Gran Maestro en adelante;
//             el medio, Diamante y Maestro, recibe solo los tips "todos")
//   si        hechos que tienen que cumplirse: "hecho", "!hecho", "hecho>=n", "hecho<=n".
//             Si un hecho no se sabe (falta el dato), el tip no sale.
//   texto     con {variables}. Habilidades: "1ra, 2da, 3ra, ulti" (nunca Q/W/E/R)
//   prioridad 0-100 · tema: un solo tip por tema · plan: free | premium
//   tipo      solo revisión: error | oportunidad | bien · practicar: qué hacer la próxima
//   fuente / marca: ver docs/coach-conocimiento.md
window.WR_COACH = {
  parche: "7.3h",
  // Verificados en las notas oficiales: épicos del 6.2 (sin cambios en 7.x), cangrejo del 7.3.
  // 7.3h (9-dic): sin cambios en épicos, campamentos, cangrejo, torres ni súbditos. Teleport pasa a 180 s y suben
  // los umbrales de recompensa. Campeones tocados: data/parche.js.
  // Desde 7.3 las placas de torre ya no vencen. Segundos de partida.
  timers: { dragon: 360, dragonRe: 270, elementalesHasta: 1050, ancestral: 1140, ancestralRe: 300, heraldo: 360, heraldoHasta: 690, baron: 660, cangrejo: 90 },
  // Las fases terminan por acontecimientos; el reloj es el respaldo cuando no se sabe qué pasó
  fases: { early: { respaldo: 360 }, mid: { respaldo: 840 } },
  elo: {
    bajo: ["Hierro", "Bronce", "Plata", "Oro", "Platino"],
    // Elo alto = Gran Maestro para arriba (lo definió el usuario el 28-nov)
    alto: ["Gran Maestro", "Challenger", "Soberano"],
  },
  max: { pick: 2, carga: 4, inicio: 3 },
  tips: [
    // ---------- pick: mientras elegís ----------
    { id: "pick.falta-frontline", momento: "pick", roles: ["top", "jungle", "support"], si: ["faltaFrontline"], prioridad: 70, tema: "comp", plan: "free",
      texto: "A tu equipo le falta frontline: un tanque o un bruiser ordena todas las peleas.", fuente: "app (compPenalty)", marca: "nuestro" },
    { id: "pick.falta-ap", momento: "pick", roles: [], si: ["faltaAP"], prioridad: 66, tema: "dano", plan: "free",
      texto: "Tu equipo es casi todo daño físico: un pick de daño mágico les complica la armadura.", fuente: "app (compPenalty)", marca: "nuestro" },
    { id: "pick.falta-ad", momento: "pick", roles: [], si: ["faltaAD"], prioridad: 66, tema: "dano", plan: "free",
      texto: "Tu equipo es casi todo daño mágico: un pick de daño físico les complica la resistencia mágica.", fuente: "app (compPenalty)", marca: "nuestro" },
    { id: "pick.falta-engage", momento: "pick", roles: ["top", "jungle", "support", "mid"], si: ["faltaEngage"], prioridad: 60, tema: "comp", plan: "free",
      texto: "Nadie de tu equipo inicia peleas: sumá engage o van a depender de que el rival se equivoque.", fuente: "DIG-S", marca: "LoL→WR" },
    { id: "pick.a-ciegas", momento: "pick", roles: ["top", "mid"], si: ["aCiegas"], prioridad: 50, tema: "linea", plan: "free",
      texto: "Elegís antes que tu rival de línea: mejor uno sin counters duros o uno que juegues muy bien.", fuente: "app (blindRisk)", marca: "nuestro" },
    { id: "pick.rival-dive", momento: "pick", roles: ["top", "jungle", "support"], si: ["rivalDiveFuerte"], prioridad: 58, tema: "peel", plan: "free",
      texto: "El rival tiene mucho dive: un pick con control o protección les salva a los carries.", fuente: "app (gamePlan)", marca: "nuestro" },
    { id: "pick.duo-jg-mid", momento: "pick", roles: ["mid", "jungle"], si: ["socioJgMid"], prioridad: 45, tema: "duo", plan: "free",
      texto: "Pensá en el dúo con {socio}: jungla y mid con control encadenado ganan el río y pueden invadir.", fuente: "DIG-MJ", marca: "LoL→WR" },

    // ---------- carga: pantalla de carga, cómo jugar tu línea ----------
    { id: "carga.linea-dificil", momento: "carga", roles: ["top", "mid"], si: ["lineaPierde"], prioridad: 70, tema: "linea", plan: "free",
      texto: "Línea difícil contra {rival}: tradeá solo cuando haya gastado sus habilidades y no aceptes peleas largas.", fuente: "usuario (30-nov)", marca: "nuestro" },
    { id: "carga.trade-alcance", momento: "carga", roles: ["mid", "top", "adc"], si: ["alcanceMayor"], prioridad: 61, tema: "trade", plan: "premium",
      texto: "Tenés más alcance que {rival}: aprovechá tus habilidades para pokearlo a distancia y hacer combos cuando vaya a farmear.", fuente: "usuario (30-nov)", marca: "nuestro" },
    { id: "carga.linea-ganada", momento: "carga", roles: ["top", "mid"], si: ["lineaGana"], prioridad: 62, tema: "linea", plan: "free",
      texto: "Le ganás la línea a {rival}: pegale cada vez que vaya a farmear y empujá para tener prioridad en el río.", fuente: "app (phasePlan)", marca: "nuestro" },
    { id: "carga.rival-temprano", momento: "carga", roles: ["top", "mid", "adc", "support"], si: ["rivalTemprano", "!soyTemprano"], prioridad: 66, tema: "niveles", plan: "premium",
      texto: "{rival} pega fuerte los primeros niveles: no aceptes peleas largas hasta tu ulti. Después escalás mejor.", fuente: "DIG-D", marca: "LoL→WR" },
    { id: "carga.soy-temprano", momento: "carga", roles: ["top", "mid", "adc", "support"], si: ["soyTemprano", "rivalTardio"], prioridad: 66, tema: "niveles", plan: "premium",
      texto: "Sos más fuerte temprano que {rival}: buscá pelear en nivel 2 y 3 y sacá ventaja antes de que escale.", fuente: "DIG-D", marca: "LoL→WR" },
    { id: "carga.rival-sin-escape", momento: "carga", roles: ["mid", "support", "top"], si: ["rivalSinEscape", "tengoControl"], prioridad: 55, tema: "kill", plan: "premium",
      texto: "{rival} no tiene escape: si le acertás tu control con tu jungla cerca, es kill.", fuente: "app (perfilLinea)", marca: "nuestro" },
    { id: "carga.rival-entra", momento: "carga", roles: ["mid", "adc", "top"], si: ["rivalEntra", "!tengoControl"], prioridad: 54, tema: "escape", plan: "premium",
      texto: "{rival} te salta encima: guardá tu escape para cuando entre, no lo gastes para farmear.", fuente: "DIG-S", marca: "LoL→WR" },
    { id: "carga.jungla-temprana", momento: "carga", roles: ["top", "mid", "adc", "support"], si: ["junglaRivalTemprana", "!junglaGana"], prioridad: 64, tema: "jungla", plan: "premium",
      texto: "{jgRival} busca ganks temprano: ward en el cruce del río con el camino de atrás del dragón o del Barón, antes de tu nivel 3. Ahí ves si viene a tu línea o si se va a otra.", fuente: "GH-M, WC-V", marca: "WR guía" },
    { id: "carga.invadir", momento: "carga", roles: [], si: ["invadirConviene"], prioridad: 72, tema: "invasion", plan: "premium",
      texto: "Tu equipo es más fuerte en los primeros niveles: pueden invadir a {jgRival} al empezar. Todos juntos y con un objetivo claro: su buff o un campamento (estimado).", fuente: "DIG-I", marca: "LoL→WR" },
    { id: "carga.riesgo-invasion", momento: "carga", roles: [], si: ["riesgoInvasion"], prioridad: 70, tema: "invasion", plan: "premium",
      texto: "El rival es más fuerte de entrada: cuidado con la invasión. Cubran las entradas de su jungla y nadie solo en el río (estimado).", fuente: "DIG-I", marca: "LoL→WR" },
    { id: "carga.duo-mid", momento: "carga", roles: ["mid"], si: ["duoJgMidGana"], prioridad: 66, tema: "duo", plan: "premium",
      texto: "Tu dúo con {jgAliado} gana el río: cuando tu oleada choque contra la torre, salí primero y peleen juntos el cangrejo y los ganks.", fuente: "DIG-MJ", marca: "LoL→WR" },
    { id: "carga.duo-jungla", momento: "carga", roles: ["jungle"], si: ["duoJgMidGana"], prioridad: 66, tema: "duo", plan: "premium",
      texto: "Tu dúo con {midAliado} gana el río: jugá cerca de mid y, cuando empuje la oleada, invadan o gankeen juntos.", fuente: "DIG-MJ", marca: "LoL→WR" },
    { id: "carga.duo-rival", momento: "carga", roles: ["mid", "jungle"], si: ["duoJgMidPierde"], prioridad: 64, tema: "jungla", plan: "premium",
      texto: "El dúo rival ({jgRival} y {midRival}) gana el 2v2 del río: no pelees el cangrejo a ciegas; si se juntan, cedelo y tomá algo del otro lado.", fuente: "DIG-MJ", marca: "LoL→WR" },
    { id: "carga.bot-gana", momento: "carga", roles: ["adc", "support"], si: ["bot2v2Gana"], prioridad: 67, tema: "bot", plan: "free",
      texto: "{adcAliado} y {supAliado} ganan el 2v2 de bot: lleguen primero al nivel 2 y peleen cada vez que el rival vaya a farmear.", fuente: "DIG-D", marca: "LoL→WR" },
    { id: "carga.bot-pierde", momento: "carga", roles: ["adc", "support"], si: ["bot2v2Pierde"], prioridad: 67, tema: "bot", plan: "free",
      texto: "El 2v2 de bot es difícil: farmeen cerca de su torre, no peleen el nivel 2 y pidan a {jgAliado} que pase por bot.", fuente: "DIG-D", marca: "LoL→WR" },
    { id: "carga.freeze", momento: "carga", roles: ["top", "mid", "adc"], si: ["lineaPierde"], prioridad: 60, tema: "oleada", plan: "premium",
      texto: "No empujes la línea: esperá para dar los últimos golpes y dejá la oleada cerca de tu torre.", fuente: "usuario (28-nov)", marca: "nuestro" },
    { id: "carga.vision-rotacion", momento: "carga", roles: ["top", "mid", "adc"], si: ["lineaPierde"], prioridad: 58, tema: "vision", plan: "premium",
      texto: "Ward defensiva en el punto por donde llegaría {jgRival}: el cruce del río con el camino de atrás del dragón o del Barón. Si {rival} desaparece del mapa, ahí ves si rota a esa línea.", fuente: "OLA, WC-V", marca: "LoL→WR" },
    { id: "carga.mid-ayuda-bot", momento: "carga", roles: ["mid"], si: ["lineaGana", "bot2v2Pierde"], prioridad: 63, tema: "rotar", plan: "premium",
      texto: "Tu línea gana y bot pierde su 2v2: empujá la oleada y, con tu ulti (nivel 5), rotá a ayudar a bot. Avisá antes de irte.", fuente: "usuario (30-nov)", marca: "nuestro" },
    { id: "carga.vision-ofensiva", momento: "carga", roles: ["top", "mid"], si: ["lineaGana"], prioridad: 55, tema: "vision-profunda", plan: "premium",
      texto: "Cuando empujes y tengas prioridad, visión profunda en la entrada de la jungla rival para ver por dónde va {jgRival}. Solo si tu jungla te cubre.", fuente: "usuario (30-nov), WC-V", marca: "nuestro" },
    { id: "carga.jungla-escala", momento: "carga", roles: ["jungle"], si: ["escaloMas", "!invadirConviene"], prioridad: 60, tema: "jungla", plan: "premium",
      texto: "Tu equipo escala mejor: limpiá tus campamentos, no regales peleas parejas de jungla y llegá con visión al Barón (11:00).", fuente: "análisis del lote (30-nov)", marca: "nuestro" },
    { id: "carga.farmeo-o-rotar", momento: "carga", roles: ["mid"], si: ["lineaPierde"], prioridad: 52, tema: "rotar", plan: "premium",
      texto: "Hasta nivel 5, solo farmeá. Después rotá únicamente si tu oleada está empujada y la jungla rival está lejos.", fuente: "usuario (28-nov)", marca: "nuestro" },
    { id: "carga.no-morir", momento: "carga", roles: [], elo: "bajo", si: [], prioridad: 40, tema: "disciplina", plan: "free",
      texto: "Lo que más suma en tu rango: no morir. Si no ves a la jungla rival en el mapa, jugá más atrás.", fuente: "DIG-S", marca: "LoL→WR" },

    // ---------- inicio: plan de la partida ----------
    { id: "inicio.ganamos-5v5", momento: "inicio", roles: [], si: ["ganamos5v5"], prioridad: 70, tema: "pelea", plan: "free",
      texto: "Ganan las peleas 5 contra 5: agrúpense para cada dragón y el Barón, y peleen en la zona del objetivo.", fuente: "DIG-D", marca: "LoL→WR" },
    { id: "inicio.perdemos-5v5", momento: "inicio", roles: [], si: ["perdemos5v5Mucho"], prioridad: 72, tema: "pelea", plan: "free",
      texto: "Pierden las peleas 5 contra 5: no acepten peleas parejas en el foso. Jueguen a separarlos: picks, líneas laterales y cambiar objetivos.", fuente: "DIG-D", marca: "LoL→WR" },
    { id: "inicio.perdemos-5v5-poco", momento: "inicio", roles: [], si: ["perdemos5v5", "!perdemos5v5Mucho"], prioridad: 68, tema: "pelea", plan: "free",
      texto: "Pierden las peleas 5 contra 5 por poco: peleen solo con ventaja de números o de visión y no inicien parejo en el foso.", fuente: "análisis del lote (30-nov)", marca: "nuestro" },
    { id: "inicio.vision-defensiva", momento: "inicio", roles: [], si: ["perdemos5v5"], prioridad: 61, tema: "vision", plan: "premium",
      texto: "Pierden la pelea en grupo: antes de cada dragón y del Barón (11:00), ward defensiva en el cruce del río de tu lado. No wardees la jungla rival sin tu equipo.", fuente: "análisis del lote (30-nov), usuario", marca: "nuestro" },
    { id: "inicio.escaramuza", momento: "inicio", roles: [], si: ["ganamosEscaramuza", "!ganamos5v5"], prioridad: 60, tema: "pelea", plan: "premium",
      texto: "Ganan las peleas chicas (2v2, 3v3 en el río): búsquenlos cuando estén separados, antes de que se agrupen.", fuente: "nuestro (compPower)", marca: "nuestro" },
    { id: "inicio.escalamos", momento: "inicio", roles: [], si: ["escaloMas"], prioridad: 66, tema: "ritmo", plan: "premium",
      texto: "Escalan mejor: no fuercen peleas parejas hasta tener los primeros ítems. Si el primer dragón está difícil, suéltenlo y tomen otra cosa.", fuente: "DIG-S, DIG-D", marca: "LoL→WR" },
    { id: "inicio.rival-escala", momento: "inicio", roles: [], si: ["rivalEscalaMas"], prioridad: 66, tema: "ritmo", plan: "premium",
      texto: "{carryRival} y su equipo escalan mejor: su ventana es hasta el Barón (11:00). Peleen los primeros dragones y el Heraldo y cierren antes del ancestral.", fuente: "DIG-D", marca: "LoL→WR" },
    { id: "inicio.objetivos-temprano", momento: "inicio", roles: [], si: ["nosConvieneTemprano"], prioridad: 62, tema: "ritmo", plan: "premium",
      texto: "Objetivos a pelear: el primer dragón y el Heraldo (6:00). Lleguen 30 s antes, con la línea de al lado empujada.", fuente: "WM-O, WC-P", marca: "WR guía" },
    { id: "inicio.objetivos-tarde", momento: "inicio", roles: [], si: ["nosConvieneTarde"], prioridad: 62, tema: "ritmo", plan: "premium",
      texto: "Objetivos: soltá los primeros dragones si no llegan con prioridad; el Barón (11:00) y el ancestral (19:00) son para ustedes.", fuente: "WM-O, DIG-D", marca: "WR guía" },
    { id: "inicio.bot-gana-jungla", momento: "inicio", roles: ["jungle", "mid"], si: ["bot2v2Gana"], prioridad: 58, tema: "bot", plan: "premium",
      texto: "Bot gana su 2v2: el primer dragón (6:00) sale de ahí. Terminá tu ruta del lado de bot (el carril del dragón) antes de que aparezca.", fuente: "WC-P", marca: "WR guía" },
    { id: "inicio.bot-pierde-jungla", momento: "inicio", roles: ["jungle"], si: ["bot2v2Pierde"], prioridad: 58, tema: "bot", plan: "premium",
      texto: "Bot pierde su 2v2: cubrila antes del primer dragón; si cae, cambiá el dragón por el Heraldo del lado de top (el del Barón).", fuente: "DIG-D, WM-O", marca: "LoL→WR" },
    { id: "inicio.dive-rival", momento: "inicio", roles: [], si: ["rivalDiveFuerte"], prioridad: 64, tema: "peel", plan: "premium",
      texto: "El rival tiene mucho dive: los carries siempre detrás de la frontline; peleen agrupados y nadie solo en las líneas laterales.", fuente: "app (gamePlan)", marca: "nuestro" },
    { id: "inicio.poke-rival", momento: "inicio", roles: [], si: ["rivalPoke", "!somosPoke"], prioridad: 60, tema: "poke", plan: "premium",
      texto: "Los van a pokear antes de cada objetivo: o entran rápido o se van; no se queden debajo del poke. Cambien el objetivo por una torre.", fuente: "DIG-S", marca: "LoL→WR" },
    { id: "inicio.split", momento: "inicio", roles: ["top"], si: ["soySplit"], prioridad: 56, tema: "split", plan: "premium",
      texto: "Sos el split del equipo: empujá una línea lateral mientras el equipo amenaza el otro lado. Wardeá tu jungla y retirate si no ves a 2 rivales.", fuente: "GH-M, WM-O", marca: "WR guía" },
    { id: "inicio.perder-push", momento: "inicio", roles: ["top", "mid"], si: ["lineaPierde"], prioridad: 64, tema: "rotar", plan: "premium",
      texto: "Si {rival} te empuja la oleada, no la pelees: cambiá por placas de torre o un campamento, o poné visión profunda para atrapar a su jungla (depende de dónde esté tu jungla). Si rota, no lo sigas: cambiá por su torre.", fuente: "usuario (30-nov)", marca: "nuestro" },
    { id: "inicio.rival-escala-mid", momento: "inicio", roles: ["mid"], si: ["lineaPierde", "rivalTardio"], prioridad: 63, tema: "ritmo", plan: "premium",
      texto: "{rival} escala mejor que vos: buscá peleas chicas antes de que tenga sus primeros ítems y usá tu movilidad para rotar con tu jungla.", fuente: "usuario (28-nov)", marca: "nuestro" },
    { id: "inicio.no-pelear", momento: "inicio", roles: [], si: ["!ganamos5v5", "!perdemos5v5"], prioridad: 50, tema: "nopelear", plan: "free",
      texto: "La pelea en grupo está pareja: entren solo con ventaja de números o de visión. Cuándo NO pelear: con uno menos, si llegaste tarde a la zona o si no ves a 2 o más rivales en el mapa.", fuente: "DIG-D, WC-V", marca: "LoL→WR" },

    // ---------- revisión: después de la partida (cada foto del estado) ----------
    { id: "revision.vision-push-muerte", momento: "revision", tipo: "error", roles: ["top", "mid", "adc", "support"], si: ["pusheandoSinVision", "junglaRivalNoVista>=40", "murioPronto"], prioridad: 90, tema: "vision", plan: "free",
      texto: "{min} · empujaste tu línea sin visión, la jungla rival no se veía hacía {sinVer} s y te mataron.",
      practicar: "Antes de empujar, ward en el río de tu lado. Si la jungla rival no aparece en el mapa, empujá menos.", fuente: "OLA, WC-V", marca: "LoL→WR" },
    { id: "revision.vision-push", momento: "revision", tipo: "error", roles: ["top", "mid", "adc", "support"], si: ["pusheandoSinVision", "junglaRivalNoVista>=40", "!murioPronto"], prioridad: 62, tema: "vision", plan: "premium",
      texto: "{min} · empujaste sin visión y la jungla rival no se veía hacía {sinVer} s. Esta vez salió bien, pero es el gank más común.",
      practicar: "Antes de empujar, ward en el río de tu lado.", fuente: "OLA, WC-V", marca: "LoL→WR" },
    { id: "revision.uno-menos", momento: "revision", tipo: "error", roles: [], si: ["murioAhora", "conUnoMenos"], prioridad: 80, tema: "pelea", plan: "free",
      texto: "{min} · te mataron cuando tu equipo tenía uno menos vivo ({vivosA} contra {vivosR}).",
      practicar: "Antes de pelear, contá: si son menos, retrocedé y esperá.", fuente: "DIG-D", marca: "LoL→WR" },
    { id: "revision.tarde-dragon", momento: "revision", tipo: "error", roles: ["jungle", "support", "adc", "mid"], si: ["dragonPorSalir", "!enZonaDragon", "rivalTomoEseDragon"], prioridad: 72, tema: "objetivo", plan: "premium",
      texto: "{min} · el dragón salía en {faltan} s, no estabas cerca y se lo llevaron.",
      practicar: "Llegá a la zona del dragón 30 s antes de que salga, con tu línea empujada.", fuente: "WM-O, WC-P", marca: "WR guía" },
    { id: "revision.tarde-baron", momento: "revision", tipo: "error", roles: [], si: ["baronPorSalir", "!enZonaBaron", "rivalTomoEseBaron"], prioridad: 72, tema: "objetivo", plan: "premium",
      texto: "{min} · el Barón salía en {faltan} s, no estabas cerca y se lo llevaron.",
      practicar: "Llegá al Barón 30 s antes de que salga y barré la zona antes.", fuente: "WM-O", marca: "WR guía" },
    { id: "revision.rotar-perdido", momento: "revision", tipo: "oportunidad", roles: ["top", "mid", "adc"], si: ["lineaPusheada", "junglaRivalLejos", "!rotoDespues"], prioridad: 52, tema: "rotar", plan: "premium",
      texto: "{min} · la jungla rival estaba lejos y tu oleada empujada: era un buen momento para rotar o invadir con tu jungla.",
      practicar: "Cuando la jungla rival aparece del otro lado del mapa, empujá y rotá.", fuente: "GH-M, DIG-MJ", marca: "LoL→WR" },
    { id: "revision.dive-bot-perdido", momento: "revision", tipo: "oportunidad", roles: ["jungle"], si: ["diveBotPosible", "!fueABot"], prioridad: 60, tema: "dive", plan: "premium",
      texto: "{min} · bot tenía la oleada contra la torre rival, la jungla rival estaba del lado de top y tu bot tiene con qué entrar: era el momento de divear con ellos.",
      practicar: "Mirá dónde está la oleada de cada línea: oleada contra la torre rival + jungla rival lejos = dive.", fuente: "DIG-S", marca: "LoL→WR" },
    { id: "revision.dive-mid-perdido", momento: "revision", tipo: "oportunidad", roles: ["jungle"], si: ["diveMidPosible", "!fueAMid"], prioridad: 58, tema: "dive", plan: "premium",
      texto: "{min} · {midAliado} tenía la oleada contra la torre y la jungla rival estaba lejos: con su control, el dive en mid salía.",
      practicar: "Jugá cerca de tu mid cuando su oleada está empujada: juntos ganan el dive.", fuente: "DIG-MJ", marca: "LoL→WR" },
    { id: "revision.ward-dragon", momento: "revision", tipo: "bien", roles: [], si: ["dragonPorSalir", "wardEnZonaDragon"], prioridad: 50, tema: "vision", plan: "free",
      texto: "{min} · pusiste visión en el dragón antes de que saliera.", fuente: "GH-M", marca: "WR guía" },
    { id: "revision.dragon-tomado", momento: "revision", tipo: "bien", roles: [], si: ["tomamosDragon", "enZonaDragon"], prioridad: 45, tema: "objetivo", plan: "free",
      texto: "{min} · estuviste en el dragón que tomaron.", fuente: "WM-O", marca: "WR guía" },
    { id: "revision.push-con-vision", momento: "revision", tipo: "bien", roles: ["top", "mid", "adc", "support"], si: ["lineaPusheada", "wardRio"], prioridad: 35, tema: "vision", plan: "free",
      texto: "{min} · empujaste con visión en el río: así se juega.", fuente: "OLA", marca: "LoL→WR" },
  ],
};
