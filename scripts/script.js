// ==========================================================================
// BATALLA POKÉMON - MODO 2 JUGADORES (LOCAL)
// ==========================================================================

const supabaseUrl="https://zckeuptgkgjixadjxhbk.supabase.co";
const supabaseAnonKey="sb_publishable_2Iupww-FXB4WmKKiWAC7XA_zJkjp1qe";
const clienteSupabase=window.supabase ? window.supabase.createClient(supabaseUrl, supabaseAnonKey) : null;

// Tablas globales requeridas
let tablaStats=[];
let tablaTipos={};

// Constantes de configuración en camelCase
const tamanoEquipo=3;
const tiempoDano=450;
const tiempoDebilitado=750;
const tiempoMensaje=1100;

// Estado de la selección
let seleccionP1=[];
let seleccionP2=[];
let turnoSeleccion=1; // 1: Jugador 1 | 2: Jugador 2

// Estado de la batalla
let equipoP1=[];
let equipoP2=[];
let indiceActivoP1=0;
let indiceActivoP2=0;

let jugadorEligiendo=1;
let accionP1=null; // { tipo: "movimiento" | "cambio", indice: number }
let accionP2=null;

let faseBatalla="eligiendo"; // "eligiendo" | "resolviendo" | "cambio-obligatorio" | "terminada"
let turnoActual=1;
let jugadorObligadoACambiar=null;

function esperar(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

// ==========================================================================
// 1. CARGA DE DATOS DESDE SUPABASE
// ==========================================================================
async function cargarDatosSupabase() {
    if (!clienteSupabase) {
        throw new Error("El cliente de Supabase no se ha cargado en la página.");
    }

    const [
        { data: listaPokemon, error: errorPokemon },
        { data: listaEfectividades, error: errorTipos },
        { data: listaMovimientos, error: errorMovs }
    ]=await Promise.all([
        clienteSupabase
            .from("pokemon")
            .select("*, movimientos(*)")
            .order("id", { ascending: true }),
        clienteSupabase
            .from("efectividades_tipos")
            .select("*"),
        clienteSupabase
            .from("movimientos")
            .select("*")
            .order("id", { ascending: true })
    ]);

    if (errorPokemon || errorTipos) {
        throw new Error(errorPokemon?.message || errorTipos?.message || errorMovs?.message || "Error al conectar con Supabase");
    }

    // Matriz de efectividades de tipos
    tablaTipos={};
    if (listaEfectividades && listaEfectividades.length > 0) {
        for (const fila of listaEfectividades) {
            const atq=String(fila.tipo_ataque).toLowerCase().trim();
            const def=String(fila.tipo_defensa).toLowerCase().trim();
            const mult=parseFloat(fila.multiplicador);
            if (!tablaTipos[atq]) {
                tablaTipos[atq]={};
            }
            tablaTipos[atq][def]=mult;
        }
    }

    // Mapeo de tablaStats asociando stats y los 4 movimientos
    tablaStats=listaPokemon.map(filaPokemon => {
        let movs=(filaPokemon.movimientos && filaPokemon.movimientos.length > 0)
            ? filaPokemon.movimientos
            : (listaMovimientos ? listaMovimientos.filter(m => m.pokemon_id===filaPokemon.id) : []);

        return {
            id: filaPokemon.id,
            nombre: filaPokemon.nombre,
            tipos: Array.isArray(filaPokemon.tipos) ? filaPokemon.tipos : [filaPokemon.tipos],
            stats: {
                hp: Number(filaPokemon.hp),
                ataque: Number(filaPokemon.ataque),
                defensa: Number(filaPokemon.defensa),
                ataqueEspecial: Number(filaPokemon.ataque_especial),
                defensaEspecial: Number(filaPokemon.defensa_especial),
                velocidad: Number(filaPokemon.velocidad)
            },
            movimientos: movs.map(m => ({
                id: m.id,
                nombre: m.nombre,
                tipo: String(m.tipo).toLowerCase().trim(),
                clase: String(m.clase).toLowerCase().trim(), // "fisico" o "especial"
                potencia: Number(m.potencia) || 50
            }))
        };
    });
}

// ==========================================================================
// 2. EFECTIVIDAD DE TIPOS Y CÁLCULO DE DAÑO
// ==========================================================================
function obtenerEfectividad(tipoAtaque, tiposDefensor) {
    if (!tipoAtaque || !tiposDefensor || tiposDefensor.length===0) return 1;
    let multiplicador=1;
    const atq=tipoAtaque.toLowerCase().trim();

    for (const tipoDef of tiposDefensor) {
        const def=tipoDef.toLowerCase().trim();
        const factor=tablaTipos[atq]?.[def];
        if (factor!==undefined) {
            multiplicador *= factor;
        }
    }
    return multiplicador;
}

function calcularDano(atacante, defensor, movimiento) {
    const nivel=atacante.nivel || 50;
    const potencia=movimiento.potencia || 50;

    let statA=atacante.stats.ataque;
    let statD=defensor.stats.defensa;
    if (movimiento.clase==="especial") {
        statA=atacante.stats.ataqueEspecial;
        statD=defensor.stats.defensaEspecial;
    }

    const multTipo=obtenerEfectividad(movimiento.tipo, defensor.tipos);
    if (multTipo===0) {
        return { dano: 0, multTipo: 0, esCritico: false, esStab: false };
    }

    // STAB (Same Type Attack Bonus): 1.5x si comparte tipo con el atacante
    const esStab=atacante.tipos.some(t => t.toLowerCase()===movimiento.tipo.toLowerCase());
    const stab=esStab ? 1.5 : 1.0;

    // Golpe crítico (6.25% de probabilidad)
    const esCritico=Math.random() < 0.0625;
    const critico=esCritico ? 1.5 : 1.0;

    // Variación aleatoria entre 0.85 y 1.00
    const variacion=0.85 + Math.random() * 0.15;

    const danoBase=Math.floor(((2 * nivel) / 5 + 2) * potencia * (statA / Math.max(1, statD)) / 50) + 2;
    const danoFinal=Math.max(1, Math.floor(danoBase * stab * multTipo * critico * variacion));

    return {
        dano: danoFinal,
        multTipo,
        esCritico,
        esStab
    };
}

function crearPokemonCombate(base, nivel=50) {
    const hpMax=Math.floor(((2 * base.stats.hp + 31) * nivel) / 100) + nivel + 10;
    const ataque=Math.floor(((2 * base.stats.ataque + 31) * nivel) / 100) + 5;
    const defensa=Math.floor(((2 * base.stats.defensa + 31) * nivel) / 100) + 5;
    const ataqueEspecial=Math.floor(((2 * base.stats.ataqueEspecial + 31) * nivel) / 100) + 5;
    const defensaEspecial=Math.floor(((2 * base.stats.defensaEspecial + 31) * nivel) / 100) + 5;
    const velocidad=Math.floor(((2 * base.stats.velocidad + 31) * nivel) / 100) + 5;

    return {
        id: base.id,
        nombre: base.nombre,
        tipos: [...base.tipos],
        nivel: nivel,
        hpMax: hpMax,
        hpActual: hpMax,
        stats: {
            hp: hpMax,
            ataque,
            defensa,
            ataqueEspecial,
            defensaEspecial,
            velocidad
        },
        movimientos: base.movimientos.map(m => ({ ...m }))
    };
}

// ==========================================================================
// 3. SELECCIÓN DE EQUIPOS (JUGADOR 1 Y JUGADOR 2)
// ==========================================================================
function renderizarPantallaSeleccion() {
    const contenedor=document.getElementById("contenedor-juego");
    const pantallaBatalla=document.getElementById("pantalla-batalla");
    pantallaBatalla.style.display="none";

    const msgCarga=document.getElementById("mensaje-carga-supabase");
    if (msgCarga) msgCarga.remove();

    let seccion=document.querySelector(".pantalla-seleccion");
    if (!seccion) {
        seccion=document.createElement("section");
        seccion.className="pantalla-seleccion";
        contenedor.insertBefore(seccion, pantallaBatalla);
    }
    seccion.style.display="flex";

    seccion.innerHTML=`
        <header class="cabecera-seleccion">
            <h1 class="titulo-seleccion">Selección de Equipos (2 Jugadores)</h1>
            <div class="estado-turno-seleccion" id="indicador-turno-seleccion" data-jugador="${turnoSeleccion}">
                ${obtenerTextoTurnoSeleccion()}
            </div>
            <div class="acciones-cabecera">
                <button type="button" class="btn-secundario" id="btn-aleatorio">Equipos Aleatorios</button>
                <button type="button" class="btn-secundario" id="btn-ver-stats">Ver Estadísticas Base</button>
                <button type="button" class="btn-secundario" id="btn-reiniciar-sel">Reiniciar Selección</button>
            </div>
        </header>

        <div class="resumen-equipos">
            <div class="caja-resumen-jugador" data-jugador="1">
                <strong id="titulo-resumen-p1">Jugador 1 (${seleccionP1.length}/${tamanoEquipo})</strong>
                <div class="slots-seleccionados" id="slots-p1"></div>
            </div>
            <div class="caja-resumen-jugador" data-jugador="2">
                <strong id="titulo-resumen-p2">Jugador 2 (${seleccionP2.length}/${tamanoEquipo})</strong>
                <div class="slots-seleccionados" id="slots-p2"></div>
            </div>
        </div>

        <div class="cuadricula-seleccion" id="cuadricula-pokemon"></div>

        <footer class="pie-seleccion">
            <button type="button" class="btn-comenzar" id="btn-comenzar" disabled>Comenzar Batalla</button>
        </footer>
    `;

    document.getElementById("btn-aleatorio").addEventListener("click", generarEquiposAleatorios);
    document.getElementById("btn-ver-stats").addEventListener("click", mostrarModalEstadisticas);
    document.getElementById("btn-reiniciar-sel").addEventListener("click", () => {
        seleccionP1=[];
        seleccionP2=[];
        turnoSeleccion=1;
        actualizarEstadoSeleccion();
    });

    document.getElementById("btn-comenzar").addEventListener("click", () => {
        if (seleccionP1.length===tamanoEquipo && seleccionP2.length===tamanoEquipo) {
            seccion.style.display="none";
            iniciarBatalla();
        }
    });

    // Renderizar las 18 tarjetas de Pokémon
    const cuadricula=document.getElementById("cuadricula-pokemon");
    cuadricula.innerHTML="";
    tablaStats.forEach(poke => {
        const tarjeta=document.createElement("div");
        tarjeta.className="tarjeta-seleccion";
        tarjeta.dataset.id=poke.id;

        const tiposHtml=poke.tipos.map(t => `<span class="insignia-tipo" data-tipo="${t.toLowerCase()}">${t}</span>`).join(" ");

        tarjeta.innerHTML=`
            <img src="assets/sprites/iconos/${poke.id}.png" alt="${poke.nombre}">
            <span class="tarjeta-nombre">${poke.nombre}</span>
            <div class="tarjeta-tipos">${tiposHtml}</div>
            <div class="tarjeta-stats-mini">PS:${poke.stats.hp} AT:${poke.stats.ataque} DF:${poke.stats.defensa} VEL:${poke.stats.velocidad}</div>
        `;

        tarjeta.addEventListener("click", () => {
            manejarClickTarjetaSeleccion(poke.id);
        });

        cuadricula.appendChild(tarjeta);
    });

    actualizarEstadoSeleccion();
}

function obtenerTextoTurnoSeleccion() {
    if (seleccionP1.length===tamanoEquipo && seleccionP2.length===tamanoEquipo) {
        return "¡Equipos listos para el combate!";
    }
    if (turnoSeleccion===1) {
        return `Turno de Jugador 1 (Elige ${tamanoEquipo - seleccionP1.length} más)`;
    } else {
        return `Turno de Jugador 2 (Elige ${tamanoEquipo - seleccionP2.length} más)`;
    }
}

function manejarClickTarjetaSeleccion(pokemonId) {
    // Deseleccionar si ya estaba elegido por ese jugador
    if (seleccionP1.includes(pokemonId)) {
        if (turnoSeleccion===1) {
            seleccionP1=seleccionP1.filter(id => id!==pokemonId);
            actualizarEstadoSeleccion();
        }
        return;
    }

    if (seleccionP2.includes(pokemonId)) {
        if (turnoSeleccion===2) {
            seleccionP2=seleccionP2.filter(id => id!==pokemonId);
            actualizarEstadoSeleccion();
        }
        return;
    }

    // Agregar Pokémon al equipo correspondiente
    if (turnoSeleccion===1) {
        if (seleccionP1.length < tamanoEquipo) {
            seleccionP1.push(pokemonId);
            if (seleccionP1.length===tamanoEquipo) {
                turnoSeleccion=2; // Pasa el turno al Jugador 2
            }
        }
    } else if (turnoSeleccion===2) {
        if (seleccionP2.length < tamanoEquipo) {
            seleccionP2.push(pokemonId);
        }
    }

    actualizarEstadoSeleccion();
}

function generarEquiposAleatorios() {
    const todos=[...tablaStats].map(p => p.id);
    todos.sort(() => Math.random() - 0.5);

    seleccionP1=todos.slice(0, tamanoEquipo);
    seleccionP2=todos.slice(tamanoEquipo, tamanoEquipo * 2);
    actualizarEstadoSeleccion();
}

function actualizarEstadoSeleccion() {
    const indicador=document.getElementById("indicador-turno-seleccion");
    if (indicador) {
        indicador.setAttribute("data-jugador", turnoSeleccion);
        indicador.textContent=obtenerTextoTurnoSeleccion();
    }

    const tituloP1=document.getElementById("titulo-resumen-p1");
    if (tituloP1) tituloP1.textContent=`Jugador 1 (${seleccionP1.length}/${tamanoEquipo})`;

    const tituloP2=document.getElementById("titulo-resumen-p2");
    if (tituloP2) tituloP2.textContent=`Jugador 2 (${seleccionP2.length}/${tamanoEquipo})`;

    // Actualizar slots de Jugador 1
    const slotsP1=document.getElementById("slots-p1");
    if (slotsP1) {
        slotsP1.innerHTML="";
        for (let i=0; i < tamanoEquipo; i++) {
            const slot=document.createElement("div");
            slot.className="slot-pokemon";
            if (seleccionP1[i]) {
                slot.classList.add("lleno");
                const poke=tablaStats.find(p => p.id===seleccionP1[i]);
                slot.innerHTML=`<img src="assets/sprites/iconos/${poke.id}.png" alt="${poke.nombre}" title="${poke.nombre}">`;
            }
            slotsP1.appendChild(slot);
        }
    }

    // Actualizar slots de Jugador 2
    const slotsP2=document.getElementById("slots-p2");
    if (slotsP2) {
        slotsP2.innerHTML="";
        for (let i=0; i < tamanoEquipo; i++) {
            const slot=document.createElement("div");
            slot.className="slot-pokemon";
            if (seleccionP2[i]) {
                slot.classList.add("lleno");
                const poke=tablaStats.find(p => p.id===seleccionP2[i]);
                slot.innerHTML=`<img src="assets/sprites/iconos/${poke.id}.png" alt="${poke.nombre}" title="${poke.nombre}">`;
            }
            slotsP2.appendChild(slot);
        }
    }

    // Clases en tarjetas seleccionadas
    const tarjetas=document.querySelectorAll(".tarjeta-seleccion");
    tarjetas.forEach(tarjeta => {
        const id=tarjeta.dataset.id;
        tarjeta.classList.remove("seleccionado-p1", "seleccionado-p2");
        if (seleccionP1.includes(id)) {
            tarjeta.classList.add("seleccionado-p1");
        } else if (seleccionP2.includes(id)) {
            tarjeta.classList.add("seleccionado-p2");
        }
    });

    const btnComenzar=document.getElementById("btn-comenzar");
    if (btnComenzar) {
        btnComenzar.disabled=!(seleccionP1.length===tamanoEquipo && seleccionP2.length===tamanoEquipo);
    }
}

function crearGraficaHexagonalSvg(statsObj, opciones={}) {
    const color=opciones.color || "#3b82f6";
    const maxHp=opciones.maxHp || 160;
    const maxStat=opciones.maxStat || 150;
    const textoPs=opciones.textoPs || String(statsObj.hp);

    const cx=140;
    const cy=115;
    const radio=68;

    const ejes=[
        { nombre: "PS", valor: statsObj.hp, texto: textoPs, max: maxHp, anchor: "middle", dx: 0, dy: -16 },
        { nombre: "Ataque", valor: statsObj.ataque, texto: String(statsObj.ataque), max: maxStat, anchor: "start", dx: 10, dy: -2 },
        { nombre: "Defensa", valor: statsObj.defensa, texto: String(statsObj.defensa), max: maxStat, anchor: "start", dx: 10, dy: 8 },
        { nombre: "Velocidad", valor: statsObj.velocidad, texto: String(statsObj.velocidad), max: maxStat, anchor: "middle", dx: 0, dy: 18 },
        { nombre: "Def. Esp.", valor: statsObj.defensaEspecial, texto: String(statsObj.defensaEspecial), max: maxStat, anchor: "end", dx: -10, dy: 8 },
        { nombre: "Atq. Esp.", valor: statsObj.ataqueEspecial, texto: String(statsObj.ataqueEspecial), max: maxStat, anchor: "end", dx: -10, dy: -2 }
    ];

    const punto=(indice, escala) => {
        const angulo=-Math.PI / 2 + (indice * Math.PI) / 3;
        const x=cx + Math.cos(angulo) * radio * escala;
        const y=cy + Math.sin(angulo) * radio * escala;
        return [x, y];
    };

    const anillos=[0.25, 0.5, 0.75, 1].map(nivel => {
        const coords=ejes.map((_, i) => punto(i, nivel).map(n => n.toFixed(1)).join(",")).join(" ");
        return `<polygon points="${coords}" fill="rgba(255,255,255,0.03)" stroke="rgba(255,255,255,0.2)" stroke-width="1"/>`;
    }).join("");

    const lineasEjes=ejes.map((_, i) => {
        const [x, y]=punto(i, 1);
        return `<line x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="rgba(255,255,255,0.2)" stroke-width="1"/>`;
    }).join("");

    const puntosDatos=ejes.map((eje, i) => {
        const proporcion=Math.max(0.12, Math.min(1, eje.valor / eje.max));
        return punto(i, proporcion);
    });

    const poligonoDatos=puntosDatos.map(p => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ");
    const nodosDatos=puntosDatos.map(p =>
        `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="3.5" fill="${color}" stroke="#ffffff" stroke-width="1.2"/>`
    ).join("");

    const etiquetas=ejes.map((eje, i) => {
        const [bx, by]=punto(i, 1);
        const lx=bx + eje.dx;
        const ly=by + eje.dy;
        return `
            <text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="${eje.anchor}" fill="#cbd5e1" font-size="10.5" font-weight="600">
                ${eje.nombre}
                <tspan x="${lx.toFixed(1)}" dy="12" fill="#ffffff" font-size="11.5">${eje.texto}</tspan>
            </text>
        `;
    }).join("");

    return `
        <div class="contenedor-grafica-hex">
            <svg class="grafica-hexagonal" viewBox="0 0 280 235" role="img" aria-label="Gráfica hexagonal de estadísticas">
                ${anillos}
                ${lineasEjes}
                <polygon points="${poligonoDatos}" fill="${color}" fill-opacity="0.38" stroke="${color}" stroke-width="2.5" stroke-linejoin="round"/>
                ${nodosDatos}
                ${etiquetas}
            </svg>
        </div>
    `;
}

function mostrarModalEstadisticas() {
    let modal=document.getElementById("modal-stats");
    if (!modal) {
        modal=document.createElement("div");
        modal.id="modal-stats";
        modal.className="modal-overlay";
        document.body.appendChild(modal);
    }

    let pokemonSeleccionado=tablaStats[0];

    const actualizarVistaDetalle=(poke) => {
        const detalle=document.getElementById("detalle-stats-base");
        if (!detalle || !poke) return;
        const tiposHtml=poke.tipos.map(t => `<span class="insignia-tipo" data-tipo="${t.toLowerCase()}">${t}</span>`).join(" ");
        detalle.innerHTML=`
            <div style="display:flex; align-items:center; gap:0.85rem;">
                <img src="assets/sprites/frente/${poke.id}.png" alt="${poke.nombre}" style="width:72px; height:72px; image-rendering:pixelated;">
                <div>
                    <div style="font-size:0.82rem; color:#cbd5e1;">Haz clic en cualquier Pokémon de la tabla</div>
                    <h3 style="margin:0.2rem 0;">${poke.nombre}</h3>
                    <div class="tarjeta-tipos" style="justify-content:flex-start;">${tiposHtml}</div>
                </div>
            </div>
            ${crearGraficaHexagonalSvg(poke.stats, { color: "#3b82f6", maxHp: 160, maxStat: 150 })}
        `;
    };

    modal.style.display="flex";
    modal.innerHTML=`
        <div class="modal-contenido">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:1rem;">
                <h2 style="margin:0;">Estadísticas Base de Pokémon</h2>
                <button type="button" class="btn-secundario" id="btn-cerrar-modal">✕ Cerrar</button>
            </div>
            <div id="detalle-stats-base" class="panel-detalle-stats-base"></div>
            <table class="tabla-stats-completa">
                <thead>
                    <tr>
                        <th>Pokémon</th>
                        <th>Tipos</th>
                        <th>PS</th>
                        <th>Ataque</th>
                        <th>Defensa</th>
                        <th>Atq. Esp.</th>
                        <th>Def. Esp.</th>
                        <th>Velocidad</th>
                    </tr>
                </thead>
                <tbody>
                    ${tablaStats.map((p, idx) => `
                        <tr class="fila-seleccionable-stats ${idx===0 ? "activa" : ""}" data-id-pokemon="${p.id}">
                            <td style="display:flex; align-items:center; gap:0.5rem; justify-content:flex-start;">
                                <img src="assets/sprites/iconos/${p.id}.png" alt="${p.nombre}" style="width:28px; height:28px;">
                                <strong>${p.nombre}</strong>
                            </td>
                            <td>${p.tipos.map(t => `<span class="insignia-tipo" data-tipo="${t.toLowerCase()}">${t}</span>`).join(" ")}</td>
                            <td>${p.stats.hp}</td>
                            <td>${p.stats.ataque}</td>
                            <td>${p.stats.defensa}</td>
                            <td>${p.stats.ataqueEspecial}</td>
                            <td>${p.stats.defensaEspecial}</td>
                            <td>${p.stats.velocidad}</td>
                        </tr>
                    `).join("")}
                </tbody>
            </table>
        </div>
    `;

    actualizarVistaDetalle(pokemonSeleccionado);

    modal.querySelectorAll(".fila-seleccionable-stats").forEach(fila => {
        fila.addEventListener("click", () => {
            modal.querySelectorAll(".fila-seleccionable-stats").forEach(f => f.classList.remove("activa"));
            fila.classList.add("activa");
            pokemonSeleccionado=tablaStats.find(p => p.id===fila.dataset.idPokemon);
            actualizarVistaDetalle(pokemonSeleccionado);
        });
    });

    document.getElementById("btn-cerrar-modal").addEventListener("click", () => {
        modal.style.display="none";
    });

    modal.addEventListener("click", (e) => {
        if (e.target===modal) modal.style.display="none";
    });
}

// ==========================================================================
// 4. MOTOR DE COMBATE POR TURNOS (LOCAL)
// ==========================================================================
function iniciarBatalla() {
    equipoP1=seleccionP1.map(id => crearPokemonCombate(tablaStats.find(p => p.id===id), 50));
    equipoP2=seleccionP2.map(id => crearPokemonCombate(tablaStats.find(p => p.id===id), 50));

    indiceActivoP1=0;
    indiceActivoP2=0;
    turnoActual=1;
    accionP1=null;
    accionP2=null;

    const pantallaBatalla=document.getElementById("pantalla-batalla");
    pantallaBatalla.style.display="flex";
    establecerFase("eligiendo");

    const zona1=document.getElementById("zona-jugador1");
    const zona2=document.getElementById("zona-jugador2");
    zona1.querySelector(".nombre-entrenador").textContent="Entrenador 1";
    zona2.querySelector(".nombre-entrenador").textContent="Entrenador 2";

    actualizarZonaCombatiente(1);
    actualizarZonaCombatiente(2);

    const pokeP1=equipoP1[indiceActivoP1];
    const pokeP2=equipoP2[indiceActivoP2];
    escribirMensaje(`¡Comienza el combate! Entrenador 1 envía a ${pokeP1.nombre}. ¡Entrenador 2 envía a ${pokeP2.nombre}!`);

    iniciarTurnoEleccion(1);
}

function establecerFase(fase) {
    faseBatalla=fase;
    const pantallaBatalla=document.getElementById("pantalla-batalla");
    if (pantallaBatalla) {
        pantallaBatalla.setAttribute("data-fase", fase);
    }
}

function escribirMensaje(texto) {
    const cuadro=document.getElementById("cuadro-mensajes");
    if (cuadro) {
        cuadro.textContent=texto;
    }
}

function actualizarZonaCombatiente(jugadorNum) {
    const zona=document.getElementById(`zona-jugador${jugadorNum}`);
    if (!zona) return;

    const equipo=jugadorNum===1 ? equipoP1 : equipoP2;
    const indiceActivo=jugadorNum===1 ? indiceActivoP1 : indiceActivoP2;
    const pokemon=equipo[indiceActivo];

    if (!pokemon) return;

    zona.querySelector(".nombre-pokemon").textContent=pokemon.nombre;
    zona.querySelector(".nivel-pokemon").textContent=`Nv. ${pokemon.nivel}`;

    const rellenoVida=zona.querySelector(".relleno-vida");
    const textoVida=zona.querySelector(".texto-vida");
    const porcentaje=Math.max(0, Math.min(100, Math.round((pokemon.hpActual / pokemon.hpMax) * 100)));

    rellenoVida.style.setProperty("--porcentaje-vida", `${porcentaje}%`);
    if (porcentaje > 50) {
        rellenoVida.setAttribute("data-nivel-vida", "alta");
    } else if (porcentaje > 20) {
        rellenoVida.setAttribute("data-nivel-vida", "media");
    } else {
        rellenoVida.setAttribute("data-nivel-vida", "baja");
    }

    textoVida.textContent=`${Math.max(0, pokemon.hpActual)} / ${pokemon.hpMax} PS`;

    const sprite=zona.querySelector(".sprite-pokemon");
    const rutaSprite=jugadorNum===1
        ? `assets/sprites/espalda/${pokemon.id}.png`
        : `assets/sprites/frente/${pokemon.id}.png`;

    if (sprite.getAttribute("src")!==rutaSprite) {
        sprite.src=rutaSprite;
    }
    sprite.alt=pokemon.nombre;

    actualizarFilaEquipo(jugadorNum);
}

function actualizarFilaEquipo(jugadorNum) {
    const zona=document.getElementById(`zona-jugador${jugadorNum}`);
    const filaEquipo=zona.querySelector(".fila-equipo");
    filaEquipo.innerHTML="";

    const equipo=jugadorNum===1 ? equipoP1 : equipoP2;
    const indiceActivo=jugadorNum===1 ? indiceActivoP1 : indiceActivoP2;

    equipo.forEach((poke, idx) => {
        const plantilla=document.getElementById("plantilla-icono-equipo");
        const clon=plantilla.content.cloneNode(true);
        const botonIcono=clon.querySelector(".icono-equipo");

        let estado="disponible";
        if (poke.hpActual <= 0) {
            estado="debilitado";
        } else if (idx===indiceActivo) {
            estado="activo";
        }

        botonIcono.setAttribute("data-estado", estado);
        botonIcono.setAttribute("title", `${poke.nombre} (${Math.max(0, poke.hpActual)}/${poke.hpMax} PS)`);
        botonIcono.dataset.indicePokemon=idx;

        botonIcono.addEventListener("click", () => {
            manejarClickIconoEquipo(jugadorNum, idx);
        });

        filaEquipo.appendChild(botonIcono);
    });
}

function actualizarPanelMovimientos(jugadorNum) {
    const panelAcciones=document.getElementById("panel-acciones");
    panelAcciones.setAttribute("data-jugador", jugadorNum);

    const equipo=jugadorNum===1 ? equipoP1 : equipoP2;
    const indiceActivo=jugadorNum===1 ? indiceActivoP1 : indiceActivoP2;
    const pokemonActivo=equipo[indiceActivo];

    const botones=panelAcciones.querySelectorAll(".boton-movimiento");
    botones.forEach((btn, idx) => {
        const mov=pokemonActivo?.movimientos[idx];
        const spanNombre=btn.querySelector(".nombre-movimiento");
        const spanDetalle=btn.querySelector(".detalle-movimiento");

        if (mov) {
            btn.disabled=false;
            btn.setAttribute("data-tipo", mov.tipo.toLowerCase());
            spanNombre.textContent=mov.nombre;
            const claseCapital=mov.clase.charAt(0).toUpperCase() + mov.clase.slice(1);
            spanDetalle.textContent=`Pot. ${mov.potencia} · ${claseCapital}`;
        } else {
            btn.disabled=true;
            btn.removeAttribute("data-tipo");
            spanNombre.textContent="-";
            spanDetalle.textContent="";
        }
    });
}

function establecerVistaAcciones(vista) {
    const panelAcciones=document.getElementById("panel-acciones");
    if (panelAcciones) {
        panelAcciones.setAttribute("data-vista", vista);
    }
}

function renderizarListaCambio(jugadorNum) {
    const lista=document.getElementById("lista-cambio-pokemon");
    if (!lista) return;

    const equipo=jugadorNum===1 ? equipoP1 : equipoP2;
    const indiceActivo=jugadorNum===1 ? indiceActivoP1 : indiceActivoP2;
    lista.innerHTML="";

    equipo.forEach((poke, idx) => {
        const porcentaje=Math.max(0, Math.min(100, Math.round((poke.hpActual / poke.hpMax) * 100)));
        const nivelVida=porcentaje > 50 ? "alta" : porcentaje > 20 ? "media" : "baja";
        const estaDebilitado=poke.hpActual <= 0;
        const esActivo=idx===indiceActivo;
        const estadoTexto=estaDebilitado ? "Debilitado" : esActivo ? "En combate" : "Disponible";
        const estadoDato=estaDebilitado ? "debilitado" : esActivo ? "activo" : "disponible";

        const boton=document.createElement("button");
        boton.type="button";
        boton.className="tarjeta-cambio";
        boton.setAttribute("data-estado", estadoDato);
        boton.disabled=estaDebilitado || esActivo;

        const tiposHtml=poke.tipos.map(t => `<span class="insignia-tipo" data-tipo="${t.toLowerCase()}">${t}</span>`).join(" ");
        boton.innerHTML=`
            <img src="assets/sprites/iconos/${poke.id}.png" alt="${poke.nombre}">
            <div class="info-tarjeta-cambio">
                <div class="cabecera-tarjeta-cambio">
                    <strong class="nombre-pokemon">${poke.nombre}</strong>
                    <span class="estado-tarjeta-cambio">${estadoTexto}</span>
                </div>
                <div class="tarjeta-tipos" style="justify-content:flex-start;">${tiposHtml}</div>
                <div class="barra-vida-mini">
                    <div class="relleno-vida" data-nivel-vida="${nivelVida}" style="--porcentaje-vida:${porcentaje}%"></div>
                </div>
                <span class="ps-tarjeta-cambio">${Math.max(0, poke.hpActual)} / ${poke.hpMax} PS</span>
            </div>
        `;

        boton.addEventListener("click", () => {
            manejarClickIconoEquipo(jugadorNum, idx);
        });

        lista.appendChild(boton);
    });
}

function mostrarModalEstadisticasBatalla() {
    let modal=document.getElementById("modal-stats");
    if (!modal) {
        modal=document.createElement("div");
        modal.id="modal-stats";
        modal.className="modal-overlay";
        document.body.appendChild(modal);
    }

    const pokeP1=equipoP1[indiceActivoP1];
    const pokeP2=equipoP2[indiceActivoP2];
    const equipoActual=jugadorEligiendo===1 ? equipoP1 : equipoP2;
    const indiceActivoActual=jugadorEligiendo===1 ? indiceActivoP1 : indiceActivoP2;
    const pokeRival=jugadorEligiendo===1 ? pokeP2 : pokeP1;

    const crearTarjetaActiva=(poke, numJugador, mostrarMovimientos) => {
        const tiposHtml=poke.tipos.map(t => `<span class="insignia-tipo" data-tipo="${t.toLowerCase()}">${t}</span>`).join(" ");
        const movsHtml=mostrarMovimientos ? `
            <div class="lista-movs-stats">
                ${poke.movimientos.map(m => {
                    const ef=obtenerEfectividad(m.tipo, pokeRival.tipos);
                    const etiquetaEf=ef > 1 ? `x${ef} Muy eficaz` : ef===0 ? "x0 Nulo" : ef < 1 ? `x${ef} Poco eficaz` : "x1 Normal";
                    return `
                        <div class="item-mov-stats">
                            <span><span class="insignia-tipo" data-tipo="${m.tipo.toLowerCase()}">${m.tipo}</span> ${m.nombre}</span>
                            <span>Pot. ${m.potencia} · ${etiquetaEf}</span>
                        </div>
                    `;
                }).join("")}
            </div>
        ` : "";

        const colorJugador=numJugador===1 ? "#3b82f6" : "#f97316";
        const graficaHex=crearGraficaHexagonalSvg(poke.stats, {
            color: colorJugador,
            maxHp: 240,
            maxStat: 165,
            textoPs: `${Math.max(0, poke.hpActual)}/${poke.hpMax}`
        });

        return `
            <div class="tarjeta-stats-batalla" data-jugador="${numJugador}">
                <div class="cabecera-stats-batalla">
                    <img src="assets/sprites/frente/${poke.id}.png" alt="${poke.nombre}">
                    <div>
                        <div style="font-size:0.8rem; color:#cbd5e1;">Jugador ${numJugador} (En combate)</div>
                        <strong style="font-size:1.1rem;">${poke.nombre}</strong> <span style="font-size:0.85rem;">Nv. ${poke.nivel}</span>
                        <div class="tarjeta-tipos" style="justify-content:flex-start; margin-top:0.2rem;">${tiposHtml}</div>
                    </div>
                </div>
                ${graficaHex}
                ${movsHtml}
            </div>
        `;
    };

    modal.style.display="flex";
    modal.innerHTML=`
        <div class="modal-contenido">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:1rem;">
                <h2 style="margin:0;">Estadísticas en Combate (Turno de Jugador ${jugadorEligiendo})</h2>
                <button type="button" class="btn-secundario" id="btn-cerrar-modal-batalla">✕ Cerrar</button>
            </div>
            <div class="comparativa-stats-batalla">
                ${crearTarjetaActiva(pokeP1, 1, jugadorEligiendo===1)}
                ${crearTarjetaActiva(pokeP2, 2, jugadorEligiendo===2)}
            </div>
            <h3 style="margin:0 0 0.5rem;">Tu Equipo (Jugador ${jugadorEligiendo})</h3>
            <table class="tabla-stats-completa">
                <thead>
                    <tr>
                        <th>Pokémon</th>
                        <th>Tipos</th>
                        <th>PS</th>
                        <th>Ataque</th>
                        <th>Defensa</th>
                        <th>Atq. Esp.</th>
                        <th>Def. Esp.</th>
                        <th>Velocidad</th>
                        <th>Estado</th>
                    </tr>
                </thead>
                <tbody>
                    ${equipoActual.map((p, idx) => {
                        const estado=p.hpActual <= 0 ? "Debilitado" : idx===indiceActivoActual ? "En combate" : "Disponible";
                        return `
                            <tr>
                                <td style="display:flex; align-items:center; gap:0.5rem; justify-content:flex-start;">
                                    <img src="assets/sprites/iconos/${p.id}.png" alt="${p.nombre}" style="width:28px; height:28px;">
                                    <strong>${p.nombre}</strong>
                                </td>
                                <td>${p.tipos.map(t => `<span class="insignia-tipo" data-tipo="${t.toLowerCase()}">${t}</span>`).join(" ")}</td>
                                <td>${Math.max(0, p.hpActual)}/${p.hpMax}</td>
                                <td>${p.stats.ataque}</td>
                                <td>${p.stats.defensa}</td>
                                <td>${p.stats.ataqueEspecial}</td>
                                <td>${p.stats.defensaEspecial}</td>
                                <td>${p.stats.velocidad}</td>
                                <td>${estado}</td>
                            </tr>
                        `;
                    }).join("")}
                </tbody>
            </table>
        </div>
    `;

    document.getElementById("btn-cerrar-modal-batalla").addEventListener("click", () => {
        modal.style.display="none";
    });

    modal.addEventListener("click", (e) => {
        if (e.target===modal) modal.style.display="none";
    });
}

function iniciarTurnoEleccion(jugadorNum) {
    jugadorEligiendo=jugadorNum;
    establecerFase("eligiendo");
    establecerVistaAcciones("menu");

    const indicadorTurno=document.getElementById("indicador-turno");
    const filaP1=document.querySelector("#zona-jugador1 .fila-equipo");
    const filaP2=document.querySelector("#zona-jugador2 .fila-equipo");
    const equipo=jugadorNum===1 ? equipoP1 : equipoP2;
    const indiceActivo=jugadorNum===1 ? indiceActivoP1 : indiceActivoP2;
    const hayDisponibles=equipo.some((p, idx) => idx!==indiceActivo && p.hpActual > 0);

    const btnCambiar=document.getElementById("btn-menu-cambiar");
    if (btnCambiar) {
        btnCambiar.disabled=!hayDisponibles;
        btnCambiar.title=hayDisponibles ? "Cambiar por otro Pokémon de tu equipo" : "No tienes otros Pokémon disponibles";
    }

    const btnVolverCambio=document.getElementById("btn-volver-cambio");
    if (btnVolverCambio) {
        btnVolverCambio.style.display="";
    }

    const tituloCambio=document.getElementById("titulo-subpanel-cambio");
    if (tituloCambio) {
        tituloCambio.textContent=`Jugador ${jugadorNum}: elige un Pokémon para cambiar`;
    }

    if (jugadorNum===1) {
        indicadorTurno.setAttribute("data-jugador", "1");
        indicadorTurno.textContent="Turno de Jugador 1: elige una acción";
        actualizarPanelMovimientos(1);
        renderizarListaCambio(1);
        filaP1.setAttribute("data-interactivo", "si");
        filaP2.setAttribute("data-interactivo", "no");
        escribirMensaje(`¿Qué debería hacer ${equipoP1[indiceActivoP1].nombre}?`);
    } else {
        indicadorTurno.setAttribute("data-jugador", "2");
        indicadorTurno.textContent="Turno de Jugador 2: elige una acción";
        actualizarPanelMovimientos(2);
        renderizarListaCambio(2);
        filaP1.setAttribute("data-interactivo", "no");
        filaP2.setAttribute("data-interactivo", "si");
        escribirMensaje(`¿Qué debería hacer ${equipoP2[indiceActivoP2].nombre}?`);
    }
}

function manejarSeleccionMovimiento(indiceMov) {
    if (faseBatalla!=="eligiendo") return;

    if (jugadorEligiendo===1) {
        accionP1={ tipo: "movimiento", indice: indiceMov };
        iniciarTurnoEleccion(2); // Le toca elegir al Jugador 2
    } else if (jugadorEligiendo===2) {
        accionP2={ tipo: "movimiento", indice: indiceMov };
        ejecutarResolucionTurno(); // Ambos han elegido -> resolver turno
    }
}

function manejarClickIconoEquipo(jugadorNum, indicePokemon) {
    const equipo=jugadorNum===1 ? equipoP1 : equipoP2;
    const indiceActivo=jugadorNum===1 ? indiceActivoP1 : indiceActivoP2;
    const pokeSeleccionado=equipo[indicePokemon];

    if (indicePokemon===indiceActivo || pokeSeleccionado.hpActual <= 0) {
        return;
    }

    // Cambio voluntario durante el turno
    if (faseBatalla==="eligiendo" && jugadorEligiendo===jugadorNum) {
        if (jugadorNum===1) {
            accionP1={ tipo: "cambio", indicePokemon };
            iniciarTurnoEleccion(2);
        } else if (jugadorNum===2) {
            accionP2={ tipo: "cambio", indicePokemon };
            ejecutarResolucionTurno();
        }
        return;
    }

    // Cambio obligatorio cuando cae un Pokémon
    if (faseBatalla==="cambio-obligatorio" && jugadorObligadoACambiar===jugadorNum) {
        ejecutarCambioObligatorio(jugadorNum, indicePokemon);
    }
}

// ==========================================================================
// 5. RESOLUCIÓN DE ACCIONES
// ==========================================================================
async function ejecutarResolucionTurno() {
    establecerFase("resolviendo");

    const filaP1=document.querySelector("#zona-jugador1 .fila-equipo");
    const filaP2=document.querySelector("#zona-jugador2 .fila-equipo");
    filaP1.setAttribute("data-interactivo", "no");
    filaP2.setAttribute("data-interactivo", "no");

    const indicadorTurno=document.getElementById("indicador-turno");
    indicadorTurno.textContent=`Turno ${turnoActual}: Resolviendo acciones...`;
    indicadorTurno.removeAttribute("data-jugador");

    // 1. Los cambios de Pokémon se realizan primero
    if (accionP1 && accionP1.tipo==="cambio") {
        await realizarCambio(1, accionP1.indicePokemon);
    }
    if (accionP2 && accionP2.tipo==="cambio") {
        await realizarCambio(2, accionP2.indicePokemon);
    }

    // 2. Determinar orden de ataque según Velocidad
    let orden=[];
    if (accionP1 && accionP1.tipo==="movimiento") {
        orden.push({ jugador: 1, accion: accionP1 });
    }
    if (accionP2 && accionP2.tipo==="movimiento") {
        orden.push({ jugador: 2, accion: accionP2 });
    }

    if (orden.length===2) {
        const vel1=equipoP1[indiceActivoP1].stats.velocidad;
        const vel2=equipoP2[indiceActivoP2].stats.velocidad;
        if (vel2 > vel1 || (vel2===vel1 && Math.random() < 0.5)) {
            orden.reverse(); // Jugador 2 ataca primero
        }
    }

    // 3. Ejecutar ataques
    for (const turno of orden) {
        if (faseBatalla==="terminada" || faseBatalla==="cambio-obligatorio") break;

        const atacanteNum=turno.jugador;
        const defensorNum=atacanteNum===1 ? 2 : 1;

        const equipoAtacante=atacanteNum===1 ? equipoP1 : equipoP2;
        const indiceAtacante=atacanteNum===1 ? indiceActivoP1 : indiceActivoP2;
        const atacante=equipoAtacante[indiceAtacante];

        const equipoDefensor=defensorNum===1 ? equipoP1 : equipoP2;
        const indiceDefensor=defensorNum===1 ? indiceActivoP1 : indiceActivoP2;
        const defensor=equipoDefensor[indiceDefensor];

        if (atacante.hpActual <= 0) continue;

        const movimiento=atacante.movimientos[turno.accion.indice];
        await ejecutarAtaque(atacanteNum, defensorNum, atacante, defensor, movimiento);

        if (defensor.hpActual <= 0) {
            const quedanVivos=equipoDefensor.some(p => p.hpActual > 0);
            if (!quedanVivos) {
                await finalizarBatalla(atacanteNum);
                return;
            } else {
                await gestionarDebilitado(defensorNum);
                return;
            }
        }
    }

    // 4. Continuar al siguiente turno si nadie cayó
    if (faseBatalla!=="terminada" && faseBatalla!=="cambio-obligatorio") {
        turnoActual++;
        accionP1=null;
        accionP2=null;
        iniciarTurnoEleccion(1);
    }
}

async function ejecutarAtaque(atacanteNum, defensorNum, atacante, defensor, movimiento) {
    const nombreEntrenador=atacanteNum===1 ? "Entrenador 1" : "Entrenador 2";
    escribirMensaje(`¡${nombreEntrenador}: ${atacante.nombre} usó ${movimiento.nombre}!`);
    await esperar(tiempoMensaje);

    const resultado=calcularDano(atacante, defensor, movimiento);

    if (resultado.multTipo===0) {
        escribirMensaje(`¡No afecta a ${defensor.nombre}! (Efectividad nula)`);
        await esperar(tiempoMensaje);
        return;
    }

    // Animación de sacudida de daño
    const zonaDefensor=document.getElementById(`zona-jugador${defensorNum}`);
    const spriteDefensor=zonaDefensor.querySelector(".sprite-pokemon");
    spriteDefensor.setAttribute("data-animacion", "dano");

    // Reducir PS
    defensor.hpActual=Math.max(0, defensor.hpActual - resultado.dano);
    actualizarZonaCombatiente(defensorNum);

    await esperar(tiempoDano);
    spriteDefensor.removeAttribute("data-animacion");

    if (resultado.esCritico) {
        escribirMensaje("¡Un golpe crítico!");
        await esperar(tiempoMensaje);
    }

    if (resultado.multTipo===4) {
        escribirMensaje("¡Es HIPEReficaz!");
        await esperar(tiempoMensaje);
    } else if (resultado.multTipo > 1) {
        escribirMensaje("¡Es muy eficaz!");
        await esperar(tiempoMensaje);
    } else if (resultado.multTipo < 1) {
        escribirMensaje("No es muy eficaz...");
        await esperar(tiempoMensaje);
    }
}

async function realizarCambio(jugadorNum, nuevoIndice) {
    const equipo=jugadorNum===1 ? equipoP1 : equipoP2;
    const indiceActual=jugadorNum===1 ? indiceActivoP1 : indiceActivoP2;
    const pokeAnterior=equipo[indiceActual];
    const pokeNuevo=equipo[nuevoIndice];

    if (jugadorNum===1) indiceActivoP1=nuevoIndice;
    else indiceActivoP2=nuevoIndice;

    const nombreEntrenador=jugadorNum===1 ? "Entrenador 1" : "Entrenador 2";
    escribirMensaje(`¡${nombreEntrenador} retira a ${pokeAnterior.nombre} y envía a ${pokeNuevo.nombre}!`);

    const zona=document.getElementById(`zona-jugador${jugadorNum}`);
    const sprite=zona.querySelector(".sprite-pokemon");
    sprite.removeAttribute("data-animacion");

    actualizarZonaCombatiente(jugadorNum);
    await esperar(tiempoMensaje);
}

async function gestionarDebilitado(defensorNum) {
    const equipo=defensorNum===1 ? equipoP1 : equipoP2;
    const indiceActual=defensorNum===1 ? indiceActivoP1 : indiceActivoP2;
    const faintedPoke=equipo[indiceActual];

    const zona=document.getElementById(`zona-jugador${defensorNum}`);
    const sprite=zona.querySelector(".sprite-pokemon");
    sprite.setAttribute("data-animacion", "debilitado");

    actualizarFilaEquipo(defensorNum);
    escribirMensaje(`¡${faintedPoke.nombre} se ha debilitado!`);
    await esperar(tiempoDebilitado + 300);

    establecerFase("cambio-obligatorio");
    jugadorObligadoACambiar=defensorNum;

    const panelAcciones=document.getElementById("panel-acciones");
    if (panelAcciones) {
        panelAcciones.setAttribute("data-jugador", defensorNum);
    }
    const btnVolverCambio=document.getElementById("btn-volver-cambio");
    if (btnVolverCambio) {
        btnVolverCambio.style.display="none";
    }
    const tituloCambio=document.getElementById("titulo-subpanel-cambio");
    if (tituloCambio) {
        tituloCambio.textContent=`¡Jugador ${defensorNum}, elige tu siguiente Pokémon!`;
    }
    renderizarListaCambio(defensorNum);
    establecerVistaAcciones("cambio");

    const nombreEntrenador=defensorNum===1 ? "Jugador 1" : "Jugador 2";
    const indicadorTurno=document.getElementById("indicador-turno");
    indicadorTurno.setAttribute("data-jugador", defensorNum);
    indicadorTurno.textContent=`¡${nombreEntrenador}, elige a tu siguiente Pokémon!`;

    const filaP1=document.querySelector("#zona-jugador1 .fila-equipo");
    const filaP2=document.querySelector("#zona-jugador2 .fila-equipo");
    filaP1.setAttribute("data-interactivo", defensorNum===1 ? "si" : "no");
    filaP2.setAttribute("data-interactivo", defensorNum===2 ? "si" : "no");

    escribirMensaje(`¡${faintedPoke.nombre} no puede continuar! Elige un Pokémon disponible para sacarlo.`);
}

async function ejecutarCambioObligatorio(jugadorNum, nuevoIndice) {
    if (jugadorNum===1) indiceActivoP1=nuevoIndice;
    else indiceActivoP2=nuevoIndice;

    const equipo=jugadorNum===1 ? equipoP1 : equipoP2;
    const nuevoPoke=equipo[nuevoIndice];

    const zona=document.getElementById(`zona-jugador${jugadorNum}`);
    const sprite=zona.querySelector(".sprite-pokemon");
    sprite.removeAttribute("data-animacion");

    actualizarZonaCombatiente(jugadorNum);

    const nombreEntrenador=jugadorNum===1 ? "Entrenador 1" : "Entrenador 2";
    escribirMensaje(`¡${nombreEntrenador} envía a ${nuevoPoke.nombre}!`);
    await esperar(tiempoMensaje);

    jugadorObligadoACambiar=null;
    turnoActual++;
    accionP1=null;
    accionP2=null;

    iniciarTurnoEleccion(1);
}

async function finalizarBatalla(ganadorNum) {
    establecerFase("terminada");

    const nombreGanador=ganadorNum===1 ? "¡Entrenador 1 ha ganado el combate!" : "¡Entrenador 2 ha ganado el combate!";
    escribirMensaje(`${nombreGanador}`);

    const indicadorTurno=document.getElementById("indicador-turno");
    indicadorTurno.setAttribute("data-jugador", ganadorNum);
    indicadorTurno.textContent=`¡Fin de la Batalla! Ganador: ${ganadorNum===1 ? "Jugador 1" : "Jugador 2"}`;

    const cuadro=document.getElementById("cuadro-mensajes");
    const btnRevancha=document.createElement("button");
    btnRevancha.type="button";
    btnRevancha.className="btn-secundario";
    btnRevancha.style.display="block";
    btnRevancha.style.marginTop="0.75rem";
    btnRevancha.textContent="🔄 Volver a la Selección de Equipos";
    btnRevancha.addEventListener("click", () => {
        seleccionP1=[];
        seleccionP2=[];
        turnoSeleccion=1;
        document.getElementById("pantalla-batalla").style.display="none";
        renderizarPantallaSeleccion();
    });
    cuadro.appendChild(btnRevancha);
}

// ==========================================================================
// 6. INICIALIZACIÓN
// ==========================================================================
async function iniciarJuego() {
    const botonesMovimiento=document.querySelectorAll(".boton-movimiento");
    botonesMovimiento.forEach(btn => {
        btn.addEventListener("click", () => {
            const idx=parseInt(btn.dataset.indiceMovimiento, 10);
            manejarSeleccionMovimiento(idx);
        });
    });

    const btnMenuAtacar=document.getElementById("btn-menu-atacar");
    if (btnMenuAtacar) {
        btnMenuAtacar.addEventListener("click", () => {
            if (faseBatalla==="eligiendo") {
                establecerVistaAcciones("movimientos");
            }
        });
    }

    const btnMenuCambiar=document.getElementById("btn-menu-cambiar");
    if (btnMenuCambiar) {
        btnMenuCambiar.addEventListener("click", () => {
            if (faseBatalla==="eligiendo") {
                renderizarListaCambio(jugadorEligiendo);
                establecerVistaAcciones("cambio");
            }
        });
    }

    const btnMenuEstadisticas=document.getElementById("btn-menu-estadisticas");
    if (btnMenuEstadisticas) {
        btnMenuEstadisticas.addEventListener("click", () => {
            if (faseBatalla==="eligiendo") {
                mostrarModalEstadisticasBatalla();
            }
        });
    }

    const botonesVolver=document.querySelectorAll(".btn-volver-menu");
    botonesVolver.forEach(btn => {
        btn.addEventListener("click", () => {
            if (faseBatalla==="eligiendo") {
                establecerVistaAcciones("menu");
            }
        });
    });

    const pantallaBatalla=document.getElementById("pantalla-batalla");
    pantallaBatalla.style.display="none";

    const contenedor=document.getElementById("contenedor-juego");
    const mensajeCarga=document.createElement("p");
    mensajeCarga.id="mensaje-carga-supabase";
    mensajeCarga.textContent="Conectando con Supabase y cargando datos de Pokémon...";
    contenedor.insertBefore(mensajeCarga, pantallaBatalla);

    try {
        await cargarDatosSupabase();
        renderizarPantallaSeleccion();
    } catch (error) {
        console.error("Error al cargar Supabase:", error);
        mensajeCarga.textContent="Error al conectar con la base de datos de Supabase: " + error.message;
        mensajeCarga.style.borderColor="var(--color-vida-baja)";
    }
}

if (document.readyState==="loading") {
    document.addEventListener("DOMContentLoaded", iniciarJuego);
} else {
    iniciarJuego();
}