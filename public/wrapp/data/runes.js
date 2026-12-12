// Runas de Wild Rift en el orden en que aparecen en la página de runas del juego (curado a mano).
// Verificado contra una captura real (27-nov-2026): claves, Valor y Brujería. Las filas de Dominación
// (3-3-4) y Precisión (3-3-3) salen de las páginas de WildRiftCore (dos runas de la misma fila nunca van
// juntas); falta verlas en una captura para confirmar la posición de cada ícono.
// Íconos en img/runas/<clave>.avif (de wr-meta.com). Los nombres en español son los de LoL (revisar
// contra el juego cuando haga falta: en el panel se muestra el ícono, no el nombre).
window.WR_RUNES = {
  keystones: [
    ["electrocute", "Electrocutar"], ["darkharvest", "Cosecha oscura"], ["empowerment", "Empoderamiento"],
    ["lethaltempo", "Ritmo letal"], ["fleetfootwork", "Pies veloces"], ["conqueror", "Conquistador"],
    ["graspofundying", "Garras del inmortal"], ["guardian", "Guardián"], ["aery", "Invocar a Aery"],
    ["arcanecomet", "Cometa arcano"], ["phaserush", "Ráfaga de fase"], ["firststrike", "Primer golpe"],
    ["iceoverlord", "Señor del hielo"],
  ],
  // Ramas en el orden de los rombos; cada rama, sus filas de runas
  branches: [
    { k: "domination", name: "Dominación", rows: [
      [["cheapshot", "Golpe bajo"], ["suddenimpact", "Impacto repentino"], ["empoweredattack", "Ataque potenciado"]],
      [["chainassault", "Asalto en cadena"], ["tyrant", "Tirano"], ["hubris", "Arrogancia"]],
      // En el juego (7.3, capturas del 28-nov) esta fila tiene 3 runas, no 4: con "Guardián zombi" la aureola caía
      // en un hueco y la 3ra runa no se leía nunca. Orden sin confirmar con los nombres del cliente.
      [["eyeballcollection", "Colección de globos oculares"], ["ingenioushunter", "Cazador ingenioso"], ["relentlesshunter", "Cazador incansable"]],
    ] },
    { k: "precision", name: "Precisión", rows: [
      [["brutal", "Brutal"], ["triumph", "Triunfo"], ["battlezeal", "Fervor de batalla"]],
      [["laststand", "Último aliento"], ["cutdown", "Derribar"], ["coupdegrace", "Golpe de gracia"]],
      [["legendalacrity", "Leyenda: presteza"], ["legendhaste", "Leyenda: celeridad"], ["legendbloodline", "Leyenda: linaje"]],
    ] },
    { k: "resolve", name: "Valor", rows: [
      [["demolish", "Demoler"], ["fontoflife", "Fuente de vida"], ["courageofthecolossus", "Coraje del coloso"], ["unshakeable", "Inquebrantable"]],
      [["secondwind", "Segundo aire"], ["nullifyingorb", "Orbe anulador"], ["boneplating", "Placas de hueso"]],
      [["overgrowth", "Sobrecrecimiento"], ["revitalize", "Revitalizar"], ["perseverance", "Perseverancia"]],
    ] },
    { k: "sorcery", name: "Brujería", rows: [
      [["axiomarcanist", "Axioma arcano"], ["manaflowband", "Banda de flujo de maná"], ["botanist", "Botánico"], ["hextechflashtraption", "Destello hextech"]],
      [["transcendence", "Trascendencia"], ["celerity", "Celeridad"], ["absolutefocus", "Concentración absoluta"]],
      [["scorch", "Chamuscar"], ["nimbuscloak", "Manto de nimbo"], ["gatheringstorm", "Tormenta creciente"], ["ixtaliseedjar", "Frasco de semillas ixtali"]],
    ] },
  ],
  // Qué hace cada una, en corto (resumen de wr-meta.com), para explicar el porqué
  effect: {
    electrocute: "3 golpes o habilidades seguidas al mismo rival hacen daño extra: para combos rápidos",
    darkharvest: "daño extra a rivales con menos de 50 % de vida, que crece con cada alma",
    empowerment: "3 ataques seguidos dan daño extra y +8 % de daño mientras dure la pelea",
    lethaltempo: "más velocidad de ataque mientras le pegás a campeones",
    fleetfootwork: "cura y velocidad cada tanto: aguantás la línea",
    conqueror: "en peleas largas ganás fuerza y te curás con el daño",
    graspofundying: "cada 3 s tu golpe hace daño extra, te cura y suma vida para siempre",
    guardian: "protege al aliado que tenés cerca",
    aery: "cada ataque o habilidad manda a Aery: daño a rivales o escudo a aliados",
    arcanecomet: "tus habilidades tiran un cometa: poke desde lejos",
    phaserush: "3 golpes te dan velocidad y bajan tus enfriamientos: para entrar y salir",
    firststrike: "el primero en pegar hace daño verdadero extra y gana oro",
    iceoverlord: "al inmovilizar a un rival crea hielo que ralentiza y te da defensas",
    cheapshot: "daño verdadero extra a rivales ralentizados o inmovilizados",
    suddenimpact: "daño verdadero extra después de un dash o de salir de invisible",
    empoweredattack: "cada 8 s tu ataque hace daño extra",
    chainassault: "después de una habilidad, tus próximos golpes hacen daño extra",
    tyrant: "daño extra a rivales con menos de 50 % de vida",
    hubris: "cada asesinato te da fuerza por un rato",
    eyeballcollection: "cada asesinato suma fuerza para siempre",
    ingenioushunter: "baja el enfriamiento de los objetos activos",
    relentlesshunter: "más velocidad fuera de combate para rotar",
    zombieward: "romper guardianes te da visión y fuerza",
    brutal: "tus ataques hacen daño extra",
    triumph: "cada asesinato te cura y te da maná",
    battlezeal: "tus habilidades pegan más en peleas largas",
    laststand: "más daño cuando tenés poca vida",
    cutdown: "más daño a rivales con mucha vida (tanques)",
    coupdegrace: "más daño para rematar a rivales con poca vida",
    legendalacrity: "velocidad de ataque que crece durante la partida",
    legendhaste: "menos enfriamiento de habilidades que crece durante la partida",
    legendbloodline: "robo de vida que crece durante la partida",
    demolish: "tirás torres más rápido",
    fontoflife: "al pegarle a un rival curás al aliado con menos vida",
    courageofthecolossus: "al inmovilizar a un rival ganás un escudo",
    unshakeable: "más armadura y resistencia mágica cuanto más rivales tenés cerca",
    secondwind: "recuperás vida después de recibir daño: aguantás el poke",
    nullifyingorb: "escudo cuando un rival te deja con poca vida",
    boneplating: "recibís menos daño de los primeros golpes de una explosión",
    overgrowth: "vida máxima que crece para siempre",
    revitalize: "tus curas y escudos son más fuertes",
    perseverance: "10 % de tenacidad: el control te dura menos",
    axiomarcanist: "tu ulti pega, cura o protege más y vuelve antes",
    manaflowband: "más maná máximo: no te quedás seco",
    botanist: "oro extra y mejores plantas al romperlas",
    hextechflashtraption: "un salto corto mientras Destello está en enfriamiento",
    transcendence: "menos enfriamiento en tus habilidades",
    celerity: "más velocidad de movimiento",
    absolutefocus: "más fuerza mientras tenés la vida alta",
    scorch: "tus habilidades queman: más daño en la línea",
    nimbuscloak: "velocidad después de usar un hechizo de invocador",
    gatheringstorm: "fuerza que crece con el tiempo de partida: para escalar",
    ixtaliseedjar: "plantás frutas para controlar el mapa",
  },
  // Nombres de WildRiftCore que en el juego (y en wr-meta) se llaman distinto. "giantslayer" se toma
  // como Derribar (más daño a enemigos con mucha vida): confirmar. Las desconocidas se ignoran.
  aliases: { icetyrant: "iceoverlord", eyeballcollector: "eyeballcollection", graspoftheundying: "graspofundying", giantslayer: "cutdown" },
  // Dónde está cada cosa en la pantalla (fracción del ancho y alto; medido en 20:9, 2400×1080)
  layout: {
    keystones: { y: 0.247, x0: 0.1465, x1: 0.856 },
    branchY: 0.381,
    branchX: { primary: [0.2215, 0.2815, 0.3415, 0.4015], secondary: [0.6035, 0.6635, 0.7235, 0.7835] },
    rowY: [0.517, 0.664, 0.811],
    runeX: {
      primary: { 4: [0.19, 0.27, 0.35, 0.431], 3: [0.23, 0.31, 0.391] },
      secondary: { 4: [0.5735, 0.6535, 0.7335, 0.8145], 3: [0.6135, 0.6935, 0.7735] },
    },
  },
};
