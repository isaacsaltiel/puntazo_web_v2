/* Puntazo — panel de botones físicos (admin.html → pestaña Botones).
   Lee:     botones (estado que reporta cada uno cada 10 min), botones_canchas (qué placa ocupa cada cancha),
            botones_codigos (código de cada club) y los toques recientes de pending_pulses.
   Escribe: botones_ordenes/<placa> (parpadear, reiniciar, cambiar de cancha) y botones_codigos.
   El firmware que lo atiende está en esp-boton/firmware/puntazo_boton_universal (portal.h → ordenRevisa). */
(function () {
  "use strict";
  const VIVO_MIN = 12;                       // se reporta cada 10: con 12 sin saber de él, está fuera de línea
  const CLUB_NUEVO = "*";
  let subs = [], reloj = null, armado = false, aviso = "";
  let botones = {}, canchas = {}, codigos = {}, ordenes = {}, toques = {}, clubes = [];

  const $ = (id) => document.getElementById(id);
  const e = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const db = () => window.PuntazoFirebase.db();
  const ms = (t) => (t && t.toMillis ? t.toMillis() : 0);
  const di = (t, d) => window.showToast ? window.showToast(t, d) : alert(t);
  function hace(t) {
    if (!t) return "nunca";
    const m = Math.max(0, Math.round((Date.now() - t) / 60000));
    return m < 1 ? "hace un momento" : m < 60 ? "hace " + m + " min" : m < 2880 ? "hace " + Math.round(m / 60) + " h" : "hace " + Math.round(m / 1440) + " días";
  }
  const senal = (r) => (r == null || r === 0 ? "—" : (r >= -67 ? "Buena" : r >= -75 ? "Regular" : "Débil"));
  const numero = (id) => parseInt(String(id).split("cancha")[1], 10) || 0;
  const conOrdenes = (b) => !!b.hw && /^2led-3/.test(b.fw || "");

  // Un botón que cambió de cancha deja su reporte viejo: por placa solo cuenta el más reciente.
  function vigentes() {
    const porPlaca = {}, out = [];
    Object.entries(botones).forEach(([id, b]) => {
      const x = Object.assign({ id }, b);
      if (!b.hw) return out.push(x);
      if (!porPlaca[b.hw] || ms(porPlaca[b.hw].updated_at) < ms(b.updated_at)) porPlaca[b.hw] = x;
    });
    return out.concat(Object.values(porPlaca));
  }

  function filaBoton(b) {
    const visto = ms(b.updated_at), vivo = Date.now() - visto < VIVO_MIN * 60000, o = b.hw && ordenes[b.hw];
    const ultimo = toques[b.id], dueno = canchas[b.id];
    const notas = [];
    if (vivo && b.pend > 0) notas.push(b.pend + (b.pend === 1 ? " toque por entregar" : " toques por entregar"));
    if (vivo && b.rssi < -75) notas.push("Le llega poca señal: conviene un repetidor");
    if (b.hw && dueno && dueno.hw && dueno.hw !== b.hw) notas.push("Esta cancha ya la tomó otro botón");
    if (o && Date.now() - ms(o.enviada) < 86400000) {
      const que = { identificar: "parpadear", reiniciar: "reiniciarse", cancha: "pasar a la cancha " + o.valor, configurar: "abrir su red" }[o.orden] || o.orden;
      notas.push(visto > ms(o.enviada) ? "Ya leyó la orden de " + que : "Orden de " + que + " enviada: la lee en menos de 5 minutos" + (vivo ? "" : " cuando vuelva a tener internet"));
    }
    const acc = conOrdenes(b)
      ? '<button class="btn sm" data-orden="identificar" data-hw="' + e(b.hw) + '">Parpadear</button>' +
        '<button class="btn sm" data-orden="cancha" data-hw="' + e(b.hw) + '" data-id="' + e(b.id) + '">Cambiar cancha</button>' +
        '<button class="btn sm" data-orden="reiniciar" data-hw="' + e(b.hw) + '">Reiniciar</button>'
      : '<span style="font-size:.72rem;color:var(--muted)">Versión anterior: no recibe órdenes</span>';
    return '<div class="lado-row" style="flex-wrap:wrap;gap:8px 14px">' +
      '<b style="min-width:84px">Cancha ' + numero(b.id) + "</b>" +
      '<span class="pill ' + (vivo ? "pill-green" : "pill-red") + '">' + (vivo ? "En línea" : "Sin señal " + hace(visto)) + "</span>" +
      '<span style="font-size:.78rem;color:var(--muted);flex:1;min-width:210px">Señal <b style="color:var(--text)">' + senal(b.rssi) + "</b> (" + e(b.rssi) + ") · Último toque <b style=\"color:var(--text)\">" + (ultimo ? hace(ultimo) : "sin toques en 7 días") + "</b>" +
      (b.red ? " · WiFi " + e(b.red) : "") + " · " + e(String(b.fw || "").replace("2led-", "v")) + "</span>" +
      '<span style="display:flex;gap:6px;flex-wrap:wrap">' + acc + "</span>" +
      (notas.length ? '<div style="flex-basis:100%;font-size:.76rem;color:var(--gold)">' + notas.map(e).join(" · ") + "</div>" : "") + "</div>";
  }

  function pinta() {
    if (!armado) return;
    const l = vigentes(), porClub = {};
    l.forEach((b) => (porClub[b.club || "?"] = porClub[b.club || "?"] || []).push(b));
    Object.values(codigos).forEach((c) => { if (c.club && !porClub[c.club]) porClub[c.club] = []; });
    const vivos = l.filter((b) => Date.now() - ms(b.updated_at) < VIVO_MIN * 60000).length;
    $("btTotal").textContent = l.length + (l.length === 1 ? " botón · " : " botones · ") + vivos + " en línea";
    $("btAviso").innerHTML = aviso ? '<div class="info-box">⚠️ ' + e(aviso) + "</div>" : "";
    $("btLista").innerHTML = Object.keys(porClub).sort().map((club) => {
      const bs = porClub[club].sort((a, b) => numero(a.id) - numero(b.id)), cod = Object.entries(codigos).find(([, c]) => c.club === club);
      const faltan = cod ? (cod[1].canchas || []).filter((n) => !bs.some((b) => numero(b.id) === n)) : [];
      return '<div class="section"><div class="section-title">' + e(club === "_BANCO" ? "Pruebas (no generan clips)" : club) +
        (cod ? ' <span class="badge">Código ' + e(bonito(cod[0])) + "</span>" : "") + "</div>" + bs.map(filaBoton).join("") +
        (faltan.length ? '<div style="font-size:.76rem;color:var(--muted);margin-top:6px">Sin botón configurado: cancha ' + faltan.join(", ") + "</div>" : "") + "</div>";
    }).join("") || '<div class="empty-note">Todavía no se ha reportado ningún botón.</div>';
    pintaCodigos();
  }

  // ---------- Códigos de club ----------
  const bonito = (c) => (/^[A-Z]{4}\d{3}$/.test(c) ? c.slice(0, 4) + "-" + c.slice(4) : c);
  function codigoNuevo() {                    // sin letras que se confunden al leerlas (I, L, O, S, Z, B)
    const L = "ACDEFGHJKMNPQRTUVWXY", N = "2345679", r = new Uint32Array(7); crypto.getRandomValues(r);
    return Array.from(r, (x, i) => (i < 4 ? L[x % L.length] : N[x % N.length])).join("");
  }
  const PREFIJOS = { BreakPoint: "bp", Interpadel: "ip", "WellStreet-Pickleball": "ws", "WellStreet-Padel": "wspd" };
  function prefijoPara(club) {
    const usados = Object.values(codigos).map((c) => c.prefijo).concat(["test", "banco"], Object.keys(PREFIJOS).filter((k) => k !== club).map((k) => PREFIJOS[k]));
    if (PREFIJOS[club] && !usados.includes(PREFIJOS[club])) return PREFIJOS[club];
    const limpio = club.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase(), solo = limpio.replace(/\b(club|padel|pickleball|tenis|tennis|de|del|la|el|los|las)\b/g, "");
    const base = ((solo.replace(/[^a-z]/g, "") || limpio.replace(/[^a-z]/g, "")) + "xx").slice(0, 4);
    for (let i = 0; i < 27; i++) { const p = i ? base + String.fromCharCode(96 + i) : base; if (!usados.includes(p)) return p; }
    return null;
  }
  function leeCanchas(t) {                    // "1-4, 7" -> [1,2,3,4,7]
    const s = new Set();
    for (const parte of String(t).split(",")) {
      const m = parte.trim().match(/^(\d{1,2})(?:\s*-\s*(\d{1,2}))?$/); if (!m) return null;
      const a = +m[1], b = +(m[2] || m[1]); if (a < 1 || b < a) return null;
      for (let i = a; i <= b; i++) s.add(i);
    }
    return [...s].sort((a, b) => a - b);
  }
  function mensaje(cod, c) {
    return "Hola. Para conectar sus botones de Puntazo sigan esta guía desde el teléfono:\n" + location.origin + "/instalar-boton.html#" + bonito(cod) + "\n\nCódigo de su club: " + bonito(cod) + "\nCanchas: " + (c.canchas || []).join(", ");
  }
  function pintaCodigos() {
    const l = Object.entries(codigos).sort((a, b) => String(a[1].club).localeCompare(String(b[1].club)));
    $("btCodigos").innerHTML = l.map(([k, c]) => '<div class="lado-row" style="flex-wrap:wrap"><b style="min-width:150px">' + e(c.nombre || c.club) + '</b><span style="font-family:monospace;font-size:.95rem;font-weight:700">' + e(bonito(k)) +
      '</span><span style="flex:1;font-size:.78rem;color:var(--muted);min-width:120px">Canchas ' + e((c.canchas || []).join(", ") || "todas") + '</span><button class="btn sm" data-copia="' + e(k) + '">Copiar mensaje para el club</button>' +
      '<button class="btn sm" data-canchas="' + e(k) + '">Cambiar canchas</button></div>').join("") || '<div class="empty-note">Ningún club tiene código todavía.</div>';
    const s = $("btClub"), antes = s.value, con = Object.values(codigos).map((c) => c.club);
    s.innerHTML = '<option value="">Elige el club</option>' + clubes.filter((c) => !con.includes(c.id)).map((c) => '<option value="' + e(c.id) + '">' + e(c.nombre || c.id) + "</option>").join("") + '<option value="' + CLUB_NUEVO + '">Club nuevo</option>';
    s.value = antes; if (s.selectedIndex < 0) s.value = "";
  }

  async function creaCodigo() {
    const sel = $("btClub").value, nuevo = sel === CLUB_NUEVO, club = nuevo ? $("btNombre").value.trim() : sel, cs = leeCanchas($("btCanchas").value);
    if (!club) return di("Elige el club o escribe su nombre.", 3500);
    if (club.length > 31 || /["\\/]/.test(club)) return di("El nombre no puede llevar comillas ni diagonales, y máximo 31 letras.", 4500);
    if (Object.values(codigos).some((c) => c.club === club)) return di("Ese club ya tiene código.", 3500);
    if (!cs || !cs.length) return di("Escribe las canchas así: 1-4 o 1, 2, 5.", 3500);
    const prefijo = prefijoPara(club); if (!prefijo) return di("No encontré un prefijo libre.", 4000);
    let cod; do cod = codigoNuevo(); while (codigos[cod]);
    const c = clubes.find((x) => x.id === club);
    try {
      await db().collection("botones_codigos").doc(cod).set({ club, nombre: (c && c.nombre) || club, prefijo, canchas: cs, creado: firebase.firestore.FieldValue.serverTimestamp() });
      $("btClub").value = ""; $("btNombre").value = ""; $("btCanchas").value = ""; $("btNombreCaja").style.display = "none";
      di("Código " + bonito(cod) + " listo");
    } catch (x) { di("No se guardó: " + x.message, 4500); }
  }
  async function cambiaCanchas(k) {
    const t = prompt("Canchas con botón (por ejemplo 1-4 o 1, 2, 5):", (codigos[k].canchas || []).join(", ")); if (t === null) return;
    const cs = leeCanchas(t); if (!cs || !cs.length) return di("Escribe las canchas así: 1-4 o 1, 2, 5.", 3500);
    try { await db().collection("botones_codigos").doc(k).update({ canchas: cs }); di("Canchas guardadas"); } catch (x) { di("No se guardó: " + x.message, 4500); }
  }

  // ---------- Órdenes ----------
  async function manda(hw, orden, id) {
    let valor = "";
    if (orden === "reiniciar" && !confirm("¿Reiniciar este botón? Tarda unos 15 segundos en volver; los toques de ese rato no se registran.")) return;
    if (orden === "cancha") {
      const t = prompt("¿A qué número de cancha pasa este botón?"); if (t === null) return;
      const n = parseInt(t, 10); if (!(n >= 1 && n <= 99)) return di("Escribe un número de cancha.", 3000);
      const pre = id.split("-cancha")[0], c = Object.values(codigos).find((x) => x.prefijo === pre), o = canchas[pre + "-cancha" + n];
      if (c && c.canchas && c.canchas.length && !c.canchas.includes(n)) return di("Esa cancha no está dada de alta en el código del club.", 4500);
      if (o && o.hw && o.hw !== hw && !confirm("La cancha " + n + " ya tiene otro botón. ¿Ponerla en este de todos modos?")) return;
      valor = String(n);
    }
    try {
      await db().collection("botones_ordenes").doc(hw).set({ n: Math.floor(Date.now() / 1000), orden, valor, enviada: firebase.firestore.FieldValue.serverTimestamp() });
      di("Orden enviada");
    } catch (x) { di("No se envió: " + x.message, 4500); }
  }

  // ---------- Pantalla ----------
  function arma() {
    $("tab-buttons").innerHTML =
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:14px"><b id="btTotal">Cargando…</b><button class="btn sm" id="btOtra">Actualizar</button></div>' +
      '<div id="btAviso"></div><div id="btLista"></div>' +
      '<div class="section"><div class="section-title">Códigos de los clubes</div><div id="btCodigos"></div>' +
      '<div class="sub-section"><div class="sub-section-title">Dar de alta un club</div><div class="cfg-field-row">' +
      '<div class="cfg-field"><label for="btClub">Club</label><select class="cfg-input" id="btClub"></select></div>' +
      '<div class="cfg-field" id="btNombreCaja" style="display:none"><label for="btNombre">Nombre exacto, como lo usa su NUC</label><input class="cfg-input" id="btNombre" maxlength="31"></div>' +
      '<div class="cfg-field"><label for="btCanchas">Canchas con botón</label><input class="cfg-input" id="btCanchas" placeholder="1-4 o 1, 2, 5"></div>' +
      '<button class="btn primary" id="btCrea">Crear código</button></div></div></div>';
    $("btClub").onchange = () => { $("btNombreCaja").style.display = $("btClub").value === CLUB_NUEVO ? "" : "none"; };
    $("btCrea").onclick = creaCodigo;
    $("btOtra").onclick = leeToques;
    $("tab-buttons").addEventListener("click", (ev) => {
      const b = ev.target.closest("button"); if (!b) return;
      if (b.dataset.orden) manda(b.dataset.hw, b.dataset.orden, b.dataset.id);
      else if (b.dataset.canchas) cambiaCanchas(b.dataset.canchas);
      else if (b.dataset.copia) navigator.clipboard.writeText(mensaje(b.dataset.copia, codigos[b.dataset.copia])).then(() => di("Mensaje copiado"), () => prompt("Copia el mensaje:", mensaje(b.dataset.copia, codigos[b.dataset.copia])));
    });
    armado = true;
  }
  async function leeToques() {
    try {
      const s = await db().collection("pending_pulses").where("created_at", ">", new Date(Date.now() - 7 * 86400000)).orderBy("created_at", "desc").limit(500).get();
      toques = {};
      s.forEach((d) => { const x = d.data(); if (x.device_id && !toques[x.device_id]) toques[x.device_id] = Number(x.epoch_ms) || ms(x.created_at); });
    } catch (x) { console.error("[botones] toques", x); }
    pinta();
  }
  async function entra() {
    if (!armado) arma();
    sale();
    if (!(await window.waitFB(20))) { $("btTotal").textContent = "Sin conexión con la base de datos"; return; }
    if (!clubes.length) { try { clubes = (await (await fetch("/data/config_locations.json?cb=" + Date.now())).json()).locaciones || []; } catch (x) {} }
    const oye = (col, pon) => subs.push(db().collection(col).onSnapshot((s) => { const m = {}; s.forEach((d) => (m[d.id] = d.data())); pon(m); aviso = ""; pinta(); },
      (x) => { aviso = "No se pudo leer " + col + ": " + x.message; pinta(); }));
    oye("botones", (m) => (botones = m)); oye("botones_canchas", (m) => (canchas = m));
    oye("botones_codigos", (m) => (codigos = m)); oye("botones_ordenes", (m) => (ordenes = m));
    reloj = setInterval(pinta, 30000);
    leeToques();
  }
  function sale() { subs.forEach((f) => { try { f(); } catch (x) {} }); subs = []; clearInterval(reloj); }
  window.PuntazoBotonesAdmin = { entra, sale, _pruebas: { leeCanchas, prefijoPara, codigoNuevo } };
})();
