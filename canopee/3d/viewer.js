// Canopée — visionneuse 3D temps réel.
// Rendu : AgX/ACES, ciel Preetham + environnement PMREM, soleil à ombres douces, GTAO, bloom léger.
// Modules du modèle (materials.js, building.js, landscape.js) chargés dynamiquement, avec remplacements internes.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Sky } from 'three/addons/objects/Sky.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { startTexturePool } from './texpool.js';

/* ------------------------------------------------------------------ */
/* Ombres douces « de ciel » (PCSS) pour les projecteurs des baies     */
/* Une baie est une source étendue : l'ombre d'un pied de chaise est   */
/* nette au contact et s'élargit avec la distance. Activé seulement    */
/* pour les projecteurs dont shadow.radius ≥ 1000 (le rayon code alors  */
/* la taille de source et le plan proche) ; soleil et autres lumières   */
/* gardent le filtrage PCF doux de three (extérieur inchangé).         */
/* ------------------------------------------------------------------ */
(function patchSoftSpotShadows() {
  const C = THREE.ShaderChunk;
  const call = 'directLight.color *= ( directLight.visible && receiveShadow ) ? getShadow( spotShadowMap[ i ], spotLightShadow.shadowMapSize, spotLightShadow.shadowBias, spotLightShadow.shadowRadius, vSpotLightCoord[ i ] ) : 1.0;';
  if (/[?&]pcss=0/.test(location.search) || !C.lights_fragment_begin.includes(call) || !C.shadowmap_pars_fragment.includes('vec2 cubeToUV(')) return;
  // disque de Vogel (offsets constants, tournés par pixel) ; boucles déroulées : sur Metal/ANGLE, une boucle
  // GLSL de lectures de texture dans une fonction appelée 5 fois coûtait ~100 ms par image
  const disk = (N, ph) => Array.from({ length: N }, (_, k) => { const r = Math.sqrt((k + 0.5) / N), t = k * 2.39996323 + ph; return `vec2( ${(r * Math.cos(t)).toFixed(4)}, ${(r * Math.sin(t)).toFixed(4)} )`; });
  const NB = 6, NF = 8;
  // biais « plan du récepteur » : dérivées écran de (u, v, profondeur) prises hors du test (flot uniforme)
  C.lights_fragment_begin = C.lights_fragment_begin.replace(call, `{
			float shS = 1.0;
			if ( spotLightShadow.shadowRadius > 999.0 ) {   // test sur un uniforme : flot uniforme, dérivées valides
				vec3 qS = vec3( vSpotLightCoord[ i ].xy / vSpotLightCoord[ i ].w, vSpotLightCoord[ i ].w ); vec3 dxS = dFdx( qS ), dyS = dFdy( qS );
				if ( directLight.visible && receiveShadow ) shS = getSpotShadowSoft( spotShadowMap[ i ], spotLightShadow.shadowMapSize, spotLightShadow.shadowBias, spotLightShadow.shadowRadius, vSpotLightCoord[ i ], dxS, dyS );
			} else if ( directLight.visible && receiveShadow ) shS = getShadow( spotShadowMap[ i ], spotLightShadow.shadowMapSize, spotLightShadow.shadowBias, spotLightShadow.shadowRadius, vSpotLightCoord[ i ] );
			directLight.color *= shS;
		}`);
  C.shadowmap_pars_fragment = C.shadowmap_pars_fragment.replace('vec2 cubeToUV(', `#if NUM_SPOT_LIGHT_SHADOWS > 0
	// profondeur linéaire (m, le long de l'axe du projecteur) d'un texel de la carte d'ombre
	float cnpZ( sampler2D m, vec2 uv, float A, float B ) { return B / max( 1e-4, A - unpackRGBAToDepth( texture2D( m, uv ) ) ); }
	float cnpCmp( sampler2D m, vec2 uv, float zc, vec2 size, float A, float B ) {
		vec2 tc = uv * size - 0.5; vec2 f = fract( tc ); vec2 t = 1.0 / size; vec2 b = ( floor( tc ) + 0.5 ) * t;
		vec4 s4 = step( vec4( zc ), vec4( cnpZ( m, b, A, B ), cnpZ( m, b + vec2( t.x, 0.0 ), A, B ), cnpZ( m, b + vec2( 0.0, t.y ), A, B ), cnpZ( m, b + t, A, B ) ) );
		return mix( mix( s4.x, s4.y, f.x ), mix( s4.z, s4.w, f.x ), f.y );
	}
	float getSpotShadowSoft( sampler2D m, vec2 size, float bias, float code, vec4 sc, vec3 ddx, vec3 ddy ) {
		vec2 p = sc.xy / sc.w;
		if ( p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0 ) return 1.0;
		// code = 1000 + 10·round(100·K) + near, K = taille de source / (2 tan angle) ; far = near + 14
		float c = code - 1000.0, k10 = floor( c / 10.0 ), n = c - k10 * 10.0, f = n + 14.0;
		float A = f / ( f - n ), B = f * n / ( f - n ), K = k10 * 0.01, zr = sc.w, tx = 1.0 / size.x;
		if ( zr > f ) return 1.0;
		float phi = 6.2831853 * fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
		mat2 rot = mat2( cos( phi ), sin( phi ), - sin( phi ), cos( phi ) );
		// pente de la profondeur (m par unité d'UV) du plan récepteur, bornée (bords d'objets, incidences rasantes)
		float det = ddx.x * ddy.y - ddx.y * ddy.x;
		vec2 dz = abs( det ) > 1e-12 ? vec2( ddy.y * ddx.z - ddx.y * ddy.z, ddx.x * ddy.z - ddy.x * ddx.z ) / det : vec2( 0.0 );
		float dzl = length( dz ); dz *= min( 1.0, 60.0 / max( dzl, 1e-6 ) );
		float eps = 0.012 + 0.004 * zr;
		// recherche des bloqueurs ; biais linéaire croissant avec le rayon (récepteurs rasants : sol, murs)
		float sr = clamp( K * ( zr - n ) / ( n * zr ), 2.0 * tx, 0.024 ), sum = 0.0, cnt = 0.0, z; vec2 o;
		${disk(NB, 0).map((v) => `o = rot * ${v} * sr; z = cnpZ( m, p + o, A, B ); if ( z < zr + dot( dz, o ) - eps ) { sum += z; cnt += 1.0; }`).join('\n\t\t')}
		if ( cnt < 0.5 ) return 1.0;
		float zb = sum / cnt;
		// pénombre : nette au contact, large loin de l'objet (source étendue)
		float pr = clamp( K * ( zr - zb ) / ( zb * zr ), 0.8 * tx, 0.024 ), s = 0.0;
		${disk(NF, 1.3).map((v) => `o = rot * ${v} * pr; s += cnpCmp( m, p + o, zr + dot( dz, o ) - eps, size, A, B );`).join('\n\t\t')}
		return s / ${NF}.0;
	}
	#endif
	vec2 cubeToUV(`);
})();

/* ------------------------------------------------------------------ */
/* Paramètres d'URL (utiles pour les captures et le débogage)          */
/* ?view=1..8  ?hour=17.5  ?q=auto|high|medium|low  ?ui=0  ?intro=0    */
/* ?fallback=1 (force les remplacements)  ?tm=agx|aces  ?exp=1.0       */
/* ------------------------------------------------------------------ */
const URLP = new URLSearchParams(location.search);
const HOUR_MIN = 6, HOUR_MAX = 22;   // curseur de l'heure : soirées et nuits d'été, matins d'hiver
// Maquette affichée : la résidence par défaut. Une autre page peut déclarer window.MAQUETTE avant ce script
// (voir tour/index.html) : modules du bâtiment et du paysage, points de vue, échelle de la navigation, ambiance.
const MAQ = Object.assign({
  building: './building.js', landscape: './landscape.js', lots: true, nav: true, views: null, look: null,
  far: 1600, maxDist: 90, targetRadius: 26, targetY: [0.5, 16], cursorY: 6, probeY: 6.5, maxPolar: Math.PI / 2 + 0.2, thumbs: '../img/',
}, window.MAQUETTE || {});
const PARAMS = {
  view: clampInt(URLP.get('view'), 1, 8, 1) - 1,
  hour: URLP.has('hour') ? THREE.MathUtils.clamp(parseFloat(URLP.get('hour')) || 18, HOUR_MIN, HOUR_MAX) : 18,
  quality: ['auto', 'native', 'high', 'medium', 'low'].includes(URLP.get('q')) ? URLP.get('q') : 'auto',
  ui: URLP.get('ui') !== '0',
  lm: URLP.get('lm') !== '0',   // lm=0 : sans la texture de lumière calculée par Blender (comparaison) ; lm=gris : facteur d'ombrage seul
  lmFull: URLP.get('lm') !== 'gris',
  gi: URLP.get('gi') !== '0',   // gi=0 : sans la lumière précalculée (comparaison)
  rooms: URLP.get('rooms') === 'sim' ? 'sim' : 'real',   // rooms=sim : pièces simulées derrière les vitrages (comparaison)
  intro: URLP.get('intro') !== '0',
  fallback: URLP.get('fallback') === '1',
  toneMapping: URLP.get('tm') === 'aces' ? 'aces' : URLP.get('tm') === 'agx' ? 'agx' : (MAQ.toneMapping || 'agx'),   // AgX dehors aussi (courbe du rendu Blender : tons sombres relevés, hautes lumières douces)
  exposure: URLP.has('exp') ? parseFloat(URLP.get('exp')) || 1 : null,
  season: ['ete', 'equinoxe', 'hiver'].includes(URLP.get('date')) ? URLP.get('date') : 'ete',
  lot: (URLP.get('lot') || '').replace(/[^\w-]/g, '').slice(0, 12) || null,
};
function clampInt(v, a, b, d) { const n = parseInt(v, 10); return Number.isFinite(n) ? Math.min(b, Math.max(a, n)) : d; }

// Normales perturbées (cartes de normales sans tangentes) : quand les dérivées écran du repère tangent dégénèrent
// (tissu bouclé tranché par la coupe à ~0,1 m du sol, en mouvement), normalize() rendait NaN ; le halo (flou séparable)
// étalait ce pixel en un grand rectangle noir sur toute l'image. On retombe sur la normale géométrique (test sur les bits :
// insensible aux optimisations « fast-math » du compilateur Metal).
THREE.ShaderChunk.normal_fragment_maps = THREE.ShaderChunk.normal_fragment_maps.replace(
  'normal = normalize( tbn * mapN );',
  `vec3 cnpPN = tbn * mapN; float cnpPD = dot( cnpPN, cnpPN );
	normal = ( cnpPD > 1e-12 && ( floatBitsToUint( cnpPD ) & 0x7f800000u ) != 0x7f800000u ) ? cnpPN * inversesqrt( cnpPD ) : nonPerturbedNormal;`);
const REDUCED_MOTION = matchMedia('(prefers-reduced-motion: reduce)').matches;
const TOUCH = matchMedia('(hover: none) and (pointer: coarse)').matches;
document.documentElement.classList.add(TOUCH ? 'touch' : 'notouch');
if (!PARAMS.ui) document.body.classList.add('noui');
// interface refondue (résidence) : activée par <body data-ux="2"> ; les autres maquettes gardent l'ancienne
const UX2 = document.body.dataset.ux === '2';
if (PARAMS.lot) PARAMS.intro = false;   // arrivée depuis le site : pas d'intro longue

const BRASS = new THREE.Color('#4f86ff');
// réglages d'ambiance (ajustés par comparaison avec les rendus de référence)
const LOOK = {
  turbidity: 2.5, rayleigh: 1.2, mie: 0.003, mieG: 0.8,                 // ciel Preetham
  skyScale: 0.5, skySat: 1.2, skyTint: [0.95, 1.0, 1.25], skyPop: 0.8,  // fond : bleu franc
  envScale: 1.15, envSat: 0.4, envTint: [1.03, 1.0, 0.96], ground: 1,     // environnement : ciel désaturé, ombres neutres
  sun: 1.7, hemi: 0.9, hemiSky: '#dfe3e8', exposure: 1.45,                // lumières (×) et exposition : soleil franc, ombres nettes (rendu Blender de la façade)
  fog: 0.0012, fogWarm: 0.45,                                             // perspective atmosphérique légère
  greens: 0.3, lift: 0.25, warm: 0.1, contrast: 0.4, sat: 1.15, shadeWB: [0.95, 1.0, 1.06], // étalonnage : blancs neutres, ombres un peu froides
};
if (MAQ.look) Object.assign(LOOK, MAQ.look);
// ?look={...} : surcharge de réglages pour la mise au point (ignorée si invalide)
try { if (URLP.has('look')) Object.assign(LOOK, JSON.parse(URLP.get('look'))); } catch (e) { /* réglages par défaut */ }
const DEG = Math.PI / 180;

/* ------------------------------------------------------------------ */
/* Points de vue : reproduisent les 8 rendus de référence              */
/* pos / tgt en mètres, fov vertical pour l'aspect de la référence     */
/* ------------------------------------------------------------------ */
const VIEWS = MAQ.views || [
  { id: 'p01', t: 'Façade sur rue', s: 'Rue', d: 'Le socle des garages, puis trois niveaux de balcons plantés.', pos: [0.2, 8.5, 27], tgt: [0.3, 6.4, -8.5], fov: 38, aspect: 4 / 3},
  { id: 'p02', t: "À l'angle", s: 'Angle', d: 'Les balcons filants qui se retournent sur la façade anthracite.', pos: [25, 2.2, 11.5], tgt: [-1, 6.2, -8], fov: 42, aspect: 4 / 3, crop: 0.7, portrait: { pos: [25, 2.4, 11.5], tgt: [-0.5, 7.4, -8], fov: 66 }},
  { id: 'p03', t: 'Survol de la façade', s: 'Survol', d: 'Le toit-terrasse apparaît : salon, table et prairie.', pos: [18.1, 24.25, 27.0], tgt: [-0.5, 4.0, -7.0], fov: 35, aspect: 4 / 3},
  { id: 'p04', t: 'Trois-quarts aérien', s: 'Aérien', d: 'La façade blanche se dévoile le long du jardin.', pos: [-20.6, 27.9, 22.9], tgt: [-0.1, 4.8, -7.6], fov: 35, aspect: 4 / 3},
  { id: 'p05', t: "Côté jardin, vu d'en haut", s: 'Jardin haut', d: 'Une toiture entièrement plantée au-dessus des arbres.', pos: [-28.0, 42.4, 31.2], tgt: [0, 7.5, -7.6], fov: 26, aspect: 16 / 9},
  { id: 'p06', t: 'Côté jardin, plus près', s: 'Jardin', d: 'Le rythme des fenêtres et le noyau anthracite.', pos: [-23.3, 36.1, 24.8], tgt: [0, 7.0, -7.6], fov: 26, aspect: 16 / 9},
  { id: 'p07', t: 'Façade jardin', s: 'Côté jardin', d: 'Le long du jardin, au-dessus des massifs : fenêtres et cage d’escalier.', pos: [-36.4, 7.1, -7.4], tgt: [0, 7.1, -7.4], fov: 38, aspect: 4 / 3, crop: 0.55},
  { id: 'p08', t: 'Vu du ciel', s: 'Ciel', d: 'Le plan du toit-terrasse, entre prairie et salon d’été.', pos: [0, 47, -7.25], tgt: [0, 6, -7.3], fov: 40, aspect: 4 / 3},
];

/* Réglages par niveau de qualité */
const DPR = Math.min(window.devicePixelRatio || 1, 2);
const QUALITY = {
  // écrans Retina (DPR ≥ 2) : définition native (2), image identique en mouvement et au repos ; la marche et les
  // changements d'étage passent à une cadence régulière plus basse (30 i/s) plutôt qu'à une définition réduite.
  // MSAA 2× (la définition native suffit à lisser) : ~0,55 Go de cibles en 3456 × 2234 (2 × [couleur MSAA + profondeur
  // MSAA + couleur résolue + profondeur résolue]) contre ~1 Go en 4×
  native: { label: 'Native', realRooms: true, pr: Math.min(DPR, 2),   shadow: 4096, ao: true, aoScale: 0.4, aoSamples: 10, pdSamples: 10, msaa: 2, bloom: true,  cheapGlass: false, sharp: 0.18 },
  // écrans ordinaires (DPR 1) : image calculée plus grande que l'écran (1,5× / 1,25×) puis réduite → traits et textures plus nets
  high:   { label: 'Haute',   realRooms: true, pr: DPR < 1.5 ? 1.5 : Math.min(DPR, 1.5),  shadow: 4096, ao: true, aoScale: 0.75, aoSamples: 16, pdSamples: 16, msaa: 4, bloom: true,  cheapGlass: false },
  medium: { label: 'Moyenne', pr: DPR < 1.25 ? 1.25 : Math.min(DPR, 1.25), shadow: 2048, ao: true, aoScale: 0.5, aoSamples: 12, pdSamples: 12, msaa: 4, bloom: true,  cheapGlass: true },
  low:    { label: 'Basse',   pr: 1,                   shadow: 2048, ao: true, aoScale: 0.5, aoSamples: 8,  pdSamples: 8,  msaa: 2, bloom: false, cheapGlass: true, aoFoliage: false },
};
const QUALITY_ORDER = ['native', 'high', 'medium', 'low'];
const AUTO_TOP = DPR >= 2 ? 'native' : 'high';   // plus haut niveau de la qualité automatique

/* Clés de matériaux du contrat (pour compléter un M partiel) */
const MATERIAL_KEYS = ['renderWhite', 'cladding', 'slabWhite', 'glass', 'glassRail', 'frameDark', 'interiorWarm', 'woodSoffit', 'deck',
  'garageDoor', 'doorDark', 'doorIn', 'doorIn2', 'doorInMetal', 'doorInGlass', 'paver', 'sidewalk', 'asphalt', 'curb', 'grass', 'soil', 'leafA', 'leafB', 'leafC', 'bark', 'planter',
  'greenRoof', 'fabric', 'metal'];

const DEFAULT_LEVELS = [
  { key: 0, name: 'RDC', y0: 0, y1: 3 }, { key: 1, name: 'R+1', y0: 3, y1: 6 }, { key: 2, name: 'R+2', y0: 6, y1: 9 },
  { key: 3, name: 'R+3', y0: 9, y1: 12 }, { key: 4, name: 'Toit', y0: 12, y1: 13.2 },
];
const DEFAULT_BOUNDS = { minX: -5.6, maxX: 5.6, minZ: -19, maxZ: 1.5, height: 14.7 };

/* ------------------------------------------------------------------ */
/* Éléments d'interface                                                */
/* ------------------------------------------------------------------ */
const $ = (id) => document.getElementById(id);
const ui = {
  canvas: $('scene'), loader: $('loader'), bar: $('loadBar'), step: $('loadStep'), pct: $('loadPct'), err: $('loadErr'),
  capN: $('capN'), capT: $('capT'), capD: $('capD'), cap: $('cap'),
  views: $('views'), floors: $('floors'), hour: $('hour'), hourOut: $('hourOut'),
  rotate: $('tRotate'), fs: $('tFs'), qBtn: $('tQuality'), qPanel: $('qPanel'), qLabel: $('qLabel'), qNote: $('qNote'), fps: $('fps'),
  hint: $('hint'),
  floorList: $('floorList'), lotsPanel: $('lotsPanel'), lotList: $('lotList'), lotsCount: $('lotsCount'), legend: $('legend'),
  fTypo: $('fTypo'), fStatus: $('fStatus'), fSurf: $('fSurf'), fSurfOut: $('fSurfOut'), fFav: $('fFav'),
  cmpBar: $('cmpBar'), cmpTxt: $('cmpTxt'), cmpGo: $('cmpGo'), cmpClear: $('cmpClear'), cmpDlg: $('compare'), cmpTable: $('cmpTable'),
  sheet: $('sheet'), sheetBody: $('sheetBody'), labels: $('labels'), tip: $('tip'), navRoot: $('navRoot'), navMode: $('navMode'),
  tLots: $('tLots'), tAvail: $('tAvail'), tHelp: $('tHelp'), help: $('help'), dock: $('dock'),
  mmCam: $('mmCam'), mmLots: $('mmLots'), mmCap: $('mmCap'), lotsClose: $('lotsClose'), mmNorth: $('mmNorth'),
  brand: document.querySelector('.brand'), backBtn: $('backBtn'), lift: $('lift'), liftBtns: $('liftBtns'), toast: $('toast'),
  lSort: $('lSort'), sunBar: $('sunBar'), tLotsT: $('tLotsT'), tabLotsT: $('tabLotsT'), navTip: $('navTip'), welcome: $('welcome'),
  sun: $('sun'), sunToggle: $('sunToggle'), sunSum: $('sunSum'), fToggle: $('fToggle'), seasons: [...document.querySelectorAll('.seasons [data-season]')],
};

let loadShown = 0;
function progress(p, label) {
  loadShown = Math.max(loadShown, p);
  ui.bar.style.width = `${Math.round(loadShown * 100)}%`;
  ui.pct.textContent = `${Math.round(loadShown * 100)} %`;
  if (label) ui.step.textContent = label;
}
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));
const idle = () => new Promise((r) => setTimeout(r, 0));

function fail(msg) {
  ui.err.hidden = false;
  ui.err.innerHTML = msg;
  ui.step.textContent = 'Chargement interrompu';
}

/* ------------------------------------------------------------------ */
/* Modèle du soleil (heure d'été, latitude moyenne, façade rue au SSO)  */
/* ------------------------------------------------------------------ */
const SITE = { lat: 48.9, lon: 2.35, facadeAz: 200 };   // rue au sud (SSO) ; +X vers l'est-sud-est
Object.assign(SITE, MAQ.site || {});   // site réel de la maquette (latitude, longitude, azimut de l'axe +Z)
const SEASONS = { ete: { doy: 172, tz: 2 }, equinoxe: { doy: 80, tz: 1 }, hiver: { doy: 355, tz: 1 } };
// position du soleil (algorithme NOAA simplifié), heure légale locale
function solarPosition(hour, season = 'ete') {
  const S = SEASONS[season] || SEASONS.ete;
  const g = 2 * Math.PI / 365 * (S.doy - 1 + (hour - S.tz - 12) / 24);
  const eqt = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
  const decl = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
  const tst = hour * 60 + eqt + 4 * SITE.lon - 60 * S.tz;
  const ha = (tst / 4 - 180) * DEG, lat = SITE.lat * DEG;
  const cz = THREE.MathUtils.clamp(Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl) * Math.cos(ha), -1, 1);
  const zen = Math.acos(cz);
  const ca = THREE.MathUtils.clamp((Math.sin(lat) * cz - Math.sin(decl)) / (Math.cos(lat) * Math.sin(zen) || 1e-6), -1, 1);
  const th = Math.acos(ca) / DEG;
  const az = ha > 0 ? (th + 180) % 360 : (540 - th) % 360;
  return { elev: 90 - zen / DEG, az };
}
function sunState(hour) {
  const { elev, az } = solarPosition(hour, state.season);
  const rel = (az - SITE.facadeAz) * DEG, e = Math.max(elev, -8) * DEG;
  const dir = new THREE.Vector3(-Math.sin(rel) * Math.cos(e), Math.sin(e), Math.cos(rel) * Math.cos(e)).normalize();
  // couleur et intensité selon la hauteur : heure dorée sous ~7°, heure bleue sous l'horizon
  const stops = [[-6, '#6d7fb0'], [0, '#ff7a30'], [5, '#ff9c55'], [12, '#ffc488'], [24, '#ffdba8'], [40, '#ffe6c2'], [60, '#fff3e2']];
  const col = new THREE.Color();
  for (let i = 0; i < stops.length - 1; i++) {
    const [e0, c0] = stops[i], [e1, c1] = stops[i + 1];
    if (elev <= e1 || i === stops.length - 2) { col.set(c0).lerp(new THREE.Color(c1), THREE.MathUtils.clamp((elev - e0) / (e1 - e0), 0, 1)); break; }
  }
  const day = THREE.MathUtils.smoothstep(elev, -1, 20);       // 0 à l'horizon, 1 en plein jour
  const twilight = THREE.MathUtils.smoothstep(elev, -7, 1);   // lumière résiduelle de l'heure bleue
  return { elev, az, dir, color: col, day, twilight, intensity: 3.1 * Math.pow(day, 0.7) };
}
function formatHour(h) {
  const hh = Math.floor(h), mm = Math.round((h - hh) * 60);
  return `${hh} h ${String(mm).padStart(2, '0')}`;
}

/* ------------------------------------------------------------------ */
/* Remplacements internes (si les modules ne sont pas encore livrés)   */
/* ------------------------------------------------------------------ */
function createFallbackMaterials() {
  const std = (color, rough = 0.85, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: rough, ...extra });
  return {
    renderWhite: std('#efeee9', 0.9), cladding: std('#34373b', 0.6), slabWhite: std('#f4f3ef', 0.5),
    glass: new THREE.MeshPhysicalMaterial({ color: '#1d2228', roughness: 0.05, metalness: 0, envMapIntensity: 1.2 }),
    glassRail: new THREE.MeshPhysicalMaterial({ color: '#cfdcd6', roughness: 0.05, transparent: true, opacity: 0.25 }),
    frameDark: std('#202326', 0.35, { metalness: 0.6 }),
    interiorWarm: std('#f3d9a8', 0.9, { emissive: new THREE.Color('#ffb766'), emissiveIntensity: 1.2 }),
    woodSoffit: std('#9a6a42', 0.7), deck: std('#8a5a3b', 0.75), garageDoor: std('#2b2e31', 0.5), doorDark: std('#2b2e31', 0.5), doorIn: std('#3c4147', 0.5), doorIn2: std('#494f56', 0.5), doorInMetal: std('#9b9ea2', 0.35), doorInGlass: std('#c4d3dd', 0.25),
    paver: std('#b9b8b3', 0.9), sidewalk: std('#cfcdc6', 0.9), asphalt: std('#5d6064', 0.95), curb: std('#bdbbb5', 0.85),
    grass: std('#5f7f3a', 1), soil: std('#4a3a2a', 1), leafA: std('#4f7a32', 0.8), leafB: std('#3f6a2a', 0.8), leafC: std('#6a8a3a', 0.8),
    bark: std('#5a4a3c', 0.95), planter: std('#2f3236', 0.6), greenRoof: std('#6d7f3c', 1), fabric: std('#e8e2d4', 0.95), metal: std('#2a2c2e', 0.4, { metalness: 0.8 }),
  };
}

function createFallbackBuilding(M) {
  const g = new THREE.Group();
  g.name = 'building';
  const box = (x0, x1, y0, y1, z0, z1, m, shadow = true) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0), m);
    mesh.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    mesh.castShadow = shadow; mesh.receiveShadow = true;
    g.add(mesh);
    return mesh;
  };
  box(-5.6, 5.6, 0, 3, -19, 0.4, M.renderWhite);
  box(-3.35, -0.65, 0, 2.35, 0.4, 0.43, M.garageDoor);
  box(-0.5, 2.2, 0, 2.35, 0.4, 0.43, M.garageDoor);
  box(2.35, 3.45, 0, 2.35, 0.4, 0.43, M.doorDark);
  box(-5, 5, 3, 12, -19, -1.2, M.renderWhite);
  box(-4.05, -0.5, 3, 12, -1.2, 0, M.cladding);
  box(-5, -4.05, 3, 12.35, -1.2, 0.25, M.renderWhite);
  box(5, 5.03, 3, 12, -19, -1.2, M.cladding);
  box(-5.03, -5, 3, 12, -6.4, -5.2, M.cladding);
  box(-5.03, -5, 3, 12, -11.6, -10.1, M.cladding);
  for (let i = 0; i < 3; i++) {
    const y = 3 + i * 3;
    box(-3.7, -0.9, y + 0.35, y + 2.55, 0, 0.03, M.glass);
    box(-0.4, 4.9, y + 0.15, y + 2.6, -1.2, -1.17, M.interiorWarm);
    box(-0.5, 5.6, y - 0.35, y, -1.2, 1.5, M.slabWhite);
    box(5, 6.4, y - 0.35, y, -6, -1.2, M.slabWhite);
    box(-0.5, 5.6, y, y + 1, 1.44, 1.5, M.glassRail, false);
    for (const z of [-1.6, -3.4, -7.6, -9.0, -13.2, -14.8, -17.4]) box(-5.06, -5, y + 0.95, y + 2.0, z - 0.475, z + 0.475, M.interiorWarm);
  }
  box(-0.5, 5.6, 11.65, 12.35, -1.2, 1.5, M.slabWhite);
  box(-5, 5, 12, 12.35, -19, -1.2, M.slabWhite);
  box(-4.8, 4.8, 12.35, 12.45, -7.5, -0.3, M.deck);
  box(-4.8, 4.8, 12.35, 12.6, -18.7, -7.5, M.greenRoof);
  box(-3, -0.6, 12, 14.7, -9.8, -7.2, M.cladding);
  g.userData = { levels: DEFAULT_LEVELS, planters: [], bounds: { ...DEFAULT_BOUNDS } };
  return g;
}

function createFallbackLandscape(M) {
  const g = new THREE.Group();
  g.name = 'landscape';
  const ground = new THREE.Mesh(new THREE.CircleGeometry(120, 64), M.grass);
  ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true;
  g.add(ground);
  const slab = (x0, x1, z0, z1, h, m) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, h, z1 - z0), m);
    mesh.position.set((x0 + x1) / 2, h / 2, (z0 + z1) / 2); mesh.receiveShadow = true;
    g.add(mesh);
  };
  slab(-80, 80, 7.5, 15, 0.02, M.asphalt);
  slab(-80, 80, 4.5, 7.5, 0.12, M.sidewalk);
  slab(-3.5, 2.3, 0.4, 4.5, 0.05, M.paver);
  const trees = [];
  const leaves = ['#4f7a32', '#3f6a2a', '#6a8a3a'].map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.8 }));
  const rnd = mulberry32(7);
  const addTree = (x, z, h) => {
    const r = h * 0.32;
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.2, h * 0.55, 6), M.bark);
    trunk.position.set(x, h * 0.275, z); trunk.castShadow = true;
    g.add(trunk);
    for (let k = 0; k < 3; k++) {
      const blob = new THREE.Mesh(new THREE.IcosahedronGeometry(r * (0.7 + rnd() * 0.3), 1), leaves[k % 3]);
      blob.position.set(x + (rnd() - 0.5) * r, h * 0.62 + rnd() * r * 0.5, z + (rnd() - 0.5) * r);
      blob.castShadow = blob.receiveShadow = true;
      g.add(blob);
    }
    trees.push({ x, z, height: h, radius: r });
  };
  addTree(-8, 5.6, 5.5); addTree(8, 5.6, 5.5);
  for (const [x, z, h] of [[-12, -4, 9], [-13, -14, 11], [-10, -24, 10], [3, -27, 12], [12, -20, 9], [13, -9, 8], [-20, 2, 10], [20, -2, 11]]) addTree(x, z, h);
  for (let i = 0; i < 40; i++) {
    const a = rnd() * Math.PI * 2, d = 38 + rnd() * 40;
    const x = Math.cos(a) * d, z = Math.sin(a) * d - 8;
    if (z > 3 && z < 18) continue;
    addTree(x, z, 9 + rnd() * 6);
  }
  g.userData.trees = trees;
  return g;
}
function mulberry32(a) { return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

async function tryImport(path) {
  if (PARAMS.fallback) return null;
  try { return await import(path); } catch (e) { console.warn(`[viewer] ${path} indisponible : remplacement interne.`, e && e.message); return null; }
}
async function tryCall(fn, args, label) {
  if (typeof fn !== 'function') return null;
  try { return await fn(...args); } catch (e) { console.warn(`[viewer] ${label} a échoué : remplacement interne.`, e); return null; }
}

/* ------------------------------------------------------------------ */
/* Ciel : un Sky pour l'arrière-plan (cubemap), un autre sans disque    */
/* solaire pour l'éclairage d'environnement (PMREM)                     */
/* ------------------------------------------------------------------ */
function makeSky(withSunDisc) {
  const sky = new Sky();
  sky.scale.setScalar(1000);
  const m = sky.material;
  m.uniforms.skyScale = { value: 1 };
  m.uniforms.skySat = { value: 1 };
  m.uniforms.skyTint = { value: new THREE.Vector3(1, 1, 1) };
  let fs = m.fragmentShader.replace('uniform vec3 up;', 'uniform vec3 up;\nuniform float skyScale;\nuniform float skySat;\nuniform vec3 skyTint;')
    .replace('gl_FragColor = vec4( retColor, 1.0 );', 'retColor = max( mix( vec3( dot( retColor, vec3( 0.2126, 0.7152, 0.0722 ) ) ), retColor, skySat ), 0.0 );\n\t\t\tgl_FragColor = vec4( retColor * skyTint * skyScale, 1.0 );');
  if (!withSunDisc) fs = fs.replace('19000.0', '0.0');
  m.fragmentShader = fs;
  const u = m.uniforms;
  u.turbidity.value = 4; u.rayleigh.value = 1.5; u.mieCoefficient.value = 0.004; u.mieDirectionalG.value = 0.8;
  return sky;
}

/* ------------------------------------------------------------------ */
/* Passe de sortie : tone mapping + sRGB, comme OutputPass, mais avec un */
/* fondu continu ACES → AgX piloté par l'éclairage intérieur             */
/* ------------------------------------------------------------------ */
const TonePassShader = {
  uniforms: { tDiffuse: { value: null }, toneMappingExposure: { value: 1 }, uAgx: { value: 0 }, uBaseAgx: { value: 0 } },
  vertexShader: /* glsl */`varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */`
    #include <tonemapping_pars_fragment>
    uniform sampler2D tDiffuse; uniform float uAgx, uBaseAgx; varying vec2 vUv;
    void main(){
      vec4 c = texture2D(tDiffuse, vUv);
      float w = max(uAgx, uBaseAgx);
      vec3 a = w < 0.999 ? ACESFilmicToneMapping(c.rgb) : vec3(0.0);
      vec3 b = w > 0.001 ? AgXToneMapping(c.rgb) : vec3(0.0);
      gl_FragColor = sRGBTransferOETF(vec4(mix(a, b, w), c.a));
    }`,
};

/* ------------------------------------------------------------------ */
/* Passe finale : vignette douce et légère saturation (espace sRGB)     */
/* ------------------------------------------------------------------ */
const FinishShader = {
  uniforms: { tDiffuse: { value: null }, aspect: { value: 1 }, vignette: { value: 0.16 }, saturation: { value: 1.05 }, warm: { value: 0 }, contrast: { value: 0 }, greens: { value: 0 }, lift: { value: 0 }, skyPop: { value: 0 }, shadeWB: { value: new THREE.Vector3(1, 1, 1) } },
  vertexShader: /* glsl */`varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse; uniform float aspect, vignette, saturation, warm, contrast, greens, lift, skyPop; uniform vec3 shadeWB; varying vec2 vUv;
    float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main(){
      vec4 c = texture2D(tDiffuse, vUv);
      float l = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
      // verts tirés vers l'olive doré des références, ombres légèrement relevées
      float gm = clamp((c.g - max(c.r, c.b)) * 5.0, 0.0, 1.0) * greens;
      c.rgb = mix(c.rgb, vec3(c.r * 1.3 + 0.025, c.g * 1.1, c.b * 0.55), gm);
      c.rgb = mix(c.rgb, pow(max(c.rgb, 0.0), vec3(0.82)), lift);
      l = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
      c.rgb = mix(vec3(l), c.rgb, saturation);
      // hautes lumières légèrement dorées, ombres un peu plus froides (étalonnage « fin d'après-midi »)
      // le ciel (bleu dominant) est épargné par le réchauffement et retrouve un bleu franc
      float skyM = clamp((c.b - max(c.r, c.g)) * 8.0, 0.0, 1.0);
      vec3 warmK = mix(vec3(1.0 - 0.02 * warm, 1.0, 1.0 + 0.03 * warm), vec3(1.0 + 0.05 * warm, 1.0 + 0.012 * warm, 1.0 - 0.06 * warm), smoothstep(0.15, 0.85, l));
      c.rgb *= mix(warmK, vec3(1.0 - 0.1 * skyPop, 1.0 - 0.03 * skyPop, 1.0 + 0.08 * skyPop), skyM);
      // ombres et tons moyens réchauffés (le ciel bleu y laisse sinon une dominante froide)
      c.rgb *= mix(vec3(1.0), shadeWB, (1.0 - smoothstep(0.45, 0.85, l)) * (1.0 - skyM));
      c.rgb = mix(c.rgb, c.rgb * c.rgb * (3.0 - 2.0 * c.rgb), contrast);
      vec2 d = vUv - 0.5; d.x *= aspect;
      c.rgb *= mix(1.0 - vignette, 1.0, smoothstep(1.05, 0.28, length(d)));
      c.rgb += (hash(gl_FragCoord.xy) - 0.5) / 255.0; // tramage contre les bandes du ciel
      gl_FragColor = c;
    }`,
};

/* ------------------------------------------------------------------ */
/* Démarrage                                                            */
/* ------------------------------------------------------------------ */
/* ------------------------------------------------------------------ */
/* Cellule d'exposition (intérieurs) : moyenne logarithmique pondérée   */
/* au centre de la luminance de la scène (avant exposition et bloom),   */
/* lue sur une vignette 16 × 10 quelques fois par seconde. L'appareil   */
/* s'adapte lentement en passant d'une pièce claire à une pièce sombre. */
/* ------------------------------------------------------------------ */
const METER_W = 16, METER_H = 10;
class MeterPass extends Pass {
  constructor() {
    super();
    this.needsSwap = false;
    this.rt = new THREE.WebGLRenderTarget(METER_W, METER_H, { depthBuffer: false });
    this.buf = new Uint8Array(METER_W * METER_H * 4);
    this.want = false; this.value = null;
    this.quad = new FullScreenQuad(new THREE.ShaderMaterial({
      uniforms: { tDiffuse: { value: null } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `uniform sampler2D tDiffuse; varying vec2 vUv;
        void main(){
          vec2 cell = vec2(${(1 / METER_W).toFixed(6)}, ${(1 / METER_H).toFixed(6)});
          float s = 0.0;
          for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++) {
            vec3 c = texture2D(tDiffuse, vUv + (vec2(float(x), float(y)) - 1.5) * 0.25 * cell).rgb;
            s += log2(max(dot(c, vec3(0.2126, 0.7152, 0.0722)), 1e-5));
          }
          gl_FragColor = vec4(clamp((s / 16.0 + 14.0) / 20.0, 0.0, 1.0), 0.0, 0.0, 1.0);
        }`,
      depthTest: false, depthWrite: false,
    }));
  }
  render(r, writeBuffer, readBuffer) {
    if (!this.want) return;
    this.want = false;
    this.quad.material.uniforms.tDiffuse.value = readBuffer.texture;
    const prev = r.getRenderTarget();
    r.setRenderTarget(this.rt); this.quad.render(r);
    // lecture ASYNCHRONE (tampon de pixels + barrière) : readPixels synchrone attendait que le GPU ait fini toutes
    // les images en file (~50–60 ms toutes les 160 ms en balade : la saccade périodique)
    const gl = r.getContext();
    if (!this.pbo) { this.pbo = gl.createBuffer(); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.pbo); gl.bufferData(gl.PIXEL_PACK_BUFFER, this.buf.byteLength, gl.STREAM_READ); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null); }
    if (!this.fence) {
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.pbo);
      gl.readPixels(0, 0, METER_W, METER_H, gl.RGBA, gl.UNSIGNED_BYTE, 0);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      this.fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
    }
    r.setRenderTarget(prev);
    this.poll(gl);
  }
  poll(gl) {
    if (!this.fence) return;
    const st = gl.clientWaitSync(this.fence, 0, 0);
    if (st !== gl.ALREADY_SIGNALED && st !== gl.CONDITION_SATISFIED) { this.want = true; return; }   // pas prêt : on réessaie à l'image suivante
    gl.deleteSync(this.fence); this.fence = null;
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.pbo); gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, this.buf); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    let s = 0, ws = 0;
    for (let y = 0; y < METER_H; y++) for (let x = 0; x < METER_W; x++) {
      const dx = (x + 0.5) / METER_W - 0.5, dy = (y + 0.5) / METER_H - 0.5, w = 1 - 1.6 * (dx * dx + dy * dy);
      s += w * (this.buf[(y * METER_W + x) * 4] / 255 * 20 - 14); ws += w;
    }
    this.value = s / ws;   // log2 de la luminance moyenne
  }
  dispose() { this.rt.dispose(); this.quad.dispose(); }
}
let meterPass = null;

let renderer, scene, camera, controls, composer, renderPass, gtaoPass, bloomPass, outputPass, finishPass;
let sun, hemi, skyBg, skyEnv, skyScene, skyEnvScene, envGround, cubeRT, cubeCam, pmrem, envRT = null;
let building, landscape, M, levels, bounds;
let levelUniform, highlight = null;
const state = {
  // auto : la qualité haute (définition ×1,5) dépasse 4 Mpx sur un Retina plein écran et ne tient pas 60 i/s en
  // mouvement ; on part alors de la moyenne (vérifié ensuite par la mesure au chargement)
  quality: PARAMS.quality === 'auto' ? (DPR >= 2 ? 'native' : 'high') : PARAMS.quality,
  auto: PARAMS.quality === 'auto',
  hour: PARAMS.hour,
  season: PARAMS.season,
  view: PARAMS.view,
  free: false,
  level: null,
  levelDim: 0, levelDimTarget: 0,
  anim: null,
  needsRender: true,
  activeUntil: 0,
  sun: null,
  fpsAcc: 0, fpsFrames: 0, lastFrame: 0, fps: 0, qualityChangedAt: 0, lowFpsStreak: 0,
  ready: false,
  interiorBase: null,
};

start().catch((e) => {
  console.warn('[viewer] erreur au démarrage', e);
  fail('La maquette n’a pas pu démarrer. <a href="../index.html">Revenir au site</a>.');
});

// Aperçu anticipé : dès que le bâtiment et le jardin existent, on rend une image de la résidence (même chaîne de
// rendu, même pose de départ que l'intro) et on la pose en fond de l'écran de chargement. La construction des
// logements, qui bloque ~2,5 s, se fait ensuite derrière cette image ; à la fin, l'écran de chargement se fond
// vers la scène vivante, cadrée à l'identique. Tout échec ici est sans conséquence : on garde l'écran d'origine.
async function peekExterior() {
  if (URLP.get('apercu') === '0' || !MAQ.lots) return;   // sans logements à construire (la tour), l'aperçu n'apporte rien
  try {
    buildPost();
    envRT = pmrem.fromScene(skyEnvScene, 0, 1, 3000);
    scene.environment = envRT.texture;
    const f0 = framing(VIEWS[state.view]);
    if (PARAMS.intro && !REDUCED_MOTION) {
      const sph = new THREE.Spherical().setFromVector3(f0.pos.clone().sub(f0.tgt));
      sph.radius *= 1.55; sph.theta -= 0.9; sph.phi = Math.max(0.5, sph.phi - 0.35);
      camera.position.copy(f0.tgt).add(new THREE.Vector3().setFromSpherical(sph));
    } else camera.position.copy(f0.pos);
    camera.fov = f0.fov; camera.zoom = f0.zoom || 1; camera.updateProjectionMatrix();
    camera.lookAt(f0.tgt); camera.updateMatrixWorld();
    await Promise.all([compileForComposer(scene), compileForComposer(skyScene, camera, skyScene), compileForComposer(skyEnvScene, camera, skyEnvScene)]);
    applyHour(state.hour, true);
    render();
    const url = ui.canvas.toDataURL('image/jpeg', 0.9);   // même tâche que le rendu : le tampon de dessin est encore valide
    if (!url || url.length < 20000) return;
    const st = document.createElement('style');
    st.textContent = '.loader.peek{place-items:end center}.loader.peek .in{margin-bottom:max(28px,6vh);padding:14px 18px 12px;border-radius:16px;background:rgba(8,18,40,.74);-webkit-backdrop-filter:blur(14px);backdrop-filter:blur(14px);width:min(300px,80vw);box-shadow:0 10px 40px rgba(0,0,0,.35)}.loader.peek .eyebrow,.loader.peek h2,.loader.peek h1{display:none}';
    document.head.appendChild(st);
    const img = new Image(); img.src = url;
    try { await img.decode(); } catch (e) { /* affichée dès que possible */ }
    ui.loader.style.background = `#0b1730 url(${url}) center / 100% 100% no-repeat`;
    ui.loader.classList.add('peek');
    await nextFrame(); await nextFrame();   // l'image est à l'écran avant le calcul bloquant
  } catch (e) { console.warn('[viewer] aperçu anticipé indisponible', e); }
}
async function start() {
  // textures procédurales calculées en parallèle (workers) pendant l'initialisation du rendu
  const texPool = startTexturePool();
  progress(0.03, 'Initialisation du rendu…');
  await nextFrame();

  // --- Rendu
  try {
    renderer = new THREE.WebGLRenderer({ canvas: ui.canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
  } catch (e) {
    fail('Votre navigateur ne prend pas en charge WebGL 2. Essayez un navigateur récent, ou <a href="../index.html">revenez au site</a>.');
    return;
  }
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = PARAMS.toneMapping === 'aces' ? THREE.ACESFilmicToneMapping : THREE.AgXToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;           // la scène est statique : ombres recalculées seulement si le soleil bouge
  renderer.info.autoReset = false;                 // statistiques cumulées sur toutes les passes d'une image
  renderer.setPixelRatio(QUALITY[state.quality].pr);
  renderer.setSize(innerWidth, innerHeight, false);

  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.2, MAQ.far);

  // --- Ciel et environnement
  progress(0.08, 'Ciel et lumière…');
  skyBg = makeSky(true);
  skyEnv = makeSky(false);
  skyScene = new THREE.Scene(); skyScene.add(skyBg);
  skyEnvScene = new THREE.Scene(); skyEnvScene.add(skyEnv);
  envGround = new THREE.Mesh(new THREE.CircleGeometry(900, 48), new THREE.MeshBasicMaterial({ color: 0x334022 }));
  envGround.rotation.x = -Math.PI / 2; envGround.position.y = -3;
  skyEnvScene.add(envGround);
  cubeRT = new THREE.WebGLCubeRenderTarget(512, { type: THREE.HalfFloatType, generateMipmaps: false });
  cubeCam = new THREE.CubeCamera(1, 3000, cubeRT);
  pmrem = new THREE.PMREMGenerator(renderer);
  scene.background = cubeRT.texture;
  scene.fog = new THREE.FogExp2(0xbfd2e6, 0.0052);

  sun = new THREE.DirectionalLight(0xfff1d6, 3);
  sun.castShadow = true;
  sun.shadow.mapSize.set(QUALITY[state.quality].shadow, QUALITY[state.quality].shadow);
  sun.shadow.bias = -0.0003;
  sun.shadow.normalBias = 0.035;
  scene.add(sun, sun.target);
  hemi = new THREE.HemisphereLight(0xc9dcff, 0x5d5a3e, 0.4);
  scene.add(hemi);

  // --- Modules du modèle (en parallèle)
  progress(0.12, 'Chargement des modules…');
  const [matMod, bldMod, lndMod] = await Promise.all([tryImport('./materials.js'), tryImport(MAQ.building), tryImport(MAQ.landscape)]);
  progress(0.25, 'Matériaux procéduraux…');
  await nextFrame();

  await texPool.ready('mat:');
  const FM = createFallbackMaterials();
  M = await tryCall(matMod && matMod.createMaterials, [THREE, renderer], 'createMaterials');
  if (!M || typeof M !== 'object') M = FM;
  else for (const k of MATERIAL_KEYS) if (!M[k]) M[k] = FM[k];

  progress(0.42, 'Construction du bâtiment…');
  await nextFrame();
  building = await tryCall(bldMod && bldMod.createBuilding, [THREE, M], 'createBuilding');
  if (!building || !building.isObject3D) building = createFallbackBuilding(M);
  building.name = building.name || 'building';
  const bud = building.userData || (building.userData = {});
  levels = Array.isArray(bud.levels) && bud.levels.length ? bud.levels : DEFAULT_LEVELS;
  bounds = bud.bounds && Number.isFinite(bud.bounds.minX) ? bud.bounds : computeBounds(building);
  bud.levels = levels; bud.bounds = bounds; bud.planters = bud.planters || [];
  scene.add(building);

  progress(0.6, 'Jardin et végétation…');
  await nextFrame();
  landscape = await tryCall(lndMod && lndMod.createLandscape, [THREE, M, bud], 'createLandscape');
  if (!landscape || !landscape.isObject3D) landscape = createFallbackLandscape(M);
  scene.add(landscape);
  // circulation sur la rue (cars.js) : trois voitures, deux sens
  if (MAQ.lots && (bud.site || 'residence') === 'residence' && URLP.get('trafic') !== '0') { const cm = await tryImport('./cars.js'); if (cm && cm.createTraffic) { try { traffic = cm.createTraffic(THREE); scene.add(traffic.group); } catch (e) { console.warn('[viewer] circulation indisponible', e); } } }

  await peekExterior();   // la résidence est visible pendant que les logements se construisent
  progress(0.68, 'Logements et navigation…');
  await nextFrame();
  await texPool.ready('deco:');
  await setupConfigurator(bud);

  progress(0.74, 'Lumière du jour…');
  await nextFrame();
  // setupNeighbourWindows();   // désactivé : sans façades voisines modélisées, les baies flottent au-dessus des arbres
  setupClipping();
  setupLevelDimming();
  if (!composer) buildPost();
  setupControls();
  await setupNavigation();
  setupInteriorLighting();
  // environnement provisoire (même format que le définitif) puis compilation parallèle de la scène et des ciels :
  // la sonde de reflets des vitrages (applyHour) rend jardin et rue avec des programmes déjà prêts
  if (!envRT) envRT = pmrem.fromScene(skyEnvScene, 0, 1, 3000);
  scene.environment = envRT.texture;
  await Promise.all([compileForComposer(scene), compileForComposer(skyScene, camera, skyScene), compileForComposer(skyEnvScene, camera, skyEnvScene)]);
  applyHour(state.hour, true);
  onResize();

  progress(0.82, 'Compilation des shaders…');
  await nextFrame();
  // pose de départ (avant l'intro)
  const v0 = VIEWS[state.view];
  const f0 = framing(v0);
  if (PARAMS.intro && !REDUCED_MOTION) {
    const off = f0.pos.clone().sub(f0.tgt);
    const sph = new THREE.Spherical().setFromVector3(off);
    sph.radius *= 1.55; sph.theta -= 0.9; sph.phi = Math.max(0.5, sph.phi - 0.35);
    camera.position.copy(f0.tgt).add(new THREE.Vector3().setFromSpherical(sph));
    controls.target.copy(f0.tgt);
  } else {
    camera.position.copy(f0.pos); controls.target.copy(f0.tgt);
  }
  camera.fov = f0.fov; camera.zoom = f0.zoom || 1; camera.updateProjectionMatrix();
  controls.update();
  await compileForComposer(scene);
  await precompileSections();

  progress(0.94, 'Premier rendu…');
  await nextFrame();
  buildUI();
  // préchauffage, sous l'écran de chargement : un rendu de chaque étage en coupe envoie ses géométries à la
  // carte graphique (sinon saccade de ~40 ms la première fois que la coupe fait apparaître un étage)
  // Le rendu passe par toute la chaîne (composer : cible HalfFloat MSAA, G-buffer GTAO, ombres découpées) :
  // Metal crée ses états de pipeline par format de cible ; un simple renderer.render() vers l'écran laissait
  // ~50 ms de compilation à la première apparition du RDC pendant l'animation.
  try {
    if (lots && lots.floors) {
      const prev = lots.floor ?? null, pf = cfg.floor, py = cfg.cut.y, pp = camera.position.clone(), pt = controls.target.clone();
      setSections(true);
      for (const f of lots.floors) {
        const fp = floorPose(f.key);
        camera.position.copy(fp.pos); controls.target.copy(fp.tgt); camera.lookAt(fp.tgt); camera.updateMatrixWorld();
        cfg.floor = f.key; lots.setFloor(f.key); setCutY(f.cutY);
        if (xfadePass) xfadePass.enabled = f === lots.floors[0];   // compile aussi la passe de fondu
        render();
        if (xfadePass) xfadePass.enabled = false;
      }
      measureFrameCost();   // coût d'une image en coupe (cadence des changements d'étage)
      // qualité « auto » : le niveau le plus fin qui tient 60 i/s réguliers en mouvement (le mouvement est rendu
      // avec le réglage du repos : pas de changement de netteté à l'arrêt). Sur un Retina plein écran, la qualité
      // haute (définition 1,5) coûte ~22 ms par image : on retient la moyenne (1,25), ~14 ms.
      if (state.auto && MOTION.cost > MOTION_BUDGET * 45 && state.quality === 'high') {   // toujours en haute définition : la cadence s'adapte (30 i/s), on ne baisse que si même 25 i/s ne tiennent pas
        setQuality('medium', true);
        render(); measureFrameCost();
      }
      cfg.floor = pf; lots.setFloor(prev); setCutY(py);
      camera.position.copy(pp); controls.target.copy(pt); camera.lookAt(pt);
      setSections(false);
      renderer.shadowMap.needsUpdate = true;
    }
  } catch (e) { /* préchauffage facultatif */ }
  render();
  await nextFrame();
  progress(1, 'Prêt');
  state.ready = true;
  ui.loader.classList.add('done');
  import('./cars.js').then((m) => m.releaseModels && m.releaseModels()).catch(() => {});   // voitures : téléchargées après l'affichage
  ui.loader.setAttribute('aria-busy', 'false');
  setTimeout(() => ui.loader.remove(), 1400);
  goToView(state.view, { duration: PARAMS.intro && !REDUCED_MOTION ? 2.6 : 0 });
  invalidate(2500);
  requestAnimationFrame(loop);
  window.__viewer = api();
  setupModels();
  // arrivée depuis le site avec ?lot=ID : étage en coupe, lot sélectionné, fiche ouverte
  if (PARAMS.lot && lots && lotData(PARAMS.lot)) setTimeout(() => selectLot(PARAMS.lot, { fly: true }), 120);
  else if (PARAMS.lot) toast(`Lot ${PARAMS.lot} introuvable : voici la résidence.`);
  if (UX2) uxStart();
}

// mobilier photogrammétrique (models.js) : chargé quand un étage s'affiche, permuté avec ses doublures au repos
function setupModels() {
  const Mo = lots && lots.models; if (!Mo) return;
  Mo.hooks.renderer = renderer;
  Mo.hooks.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  // platelage et bois du mobilier de terrasse : lames de terrasse photographiées (Poly Haven CC0, wood_floor_deck)
  if (M.deck && Mo.upgrade) Mo.upgrade(M.deck, 'deck', { tile: [1.7], ns: 0.9, rough: 0.62, eager: true });
  if (M.paver && Mo.upgrade) Mo.upgrade(M.paver, 'paver', { tile: [2.15], ns: 0.9, rough: 0.72, eager: true });   // dalles des terrasses : pierre scannée
  // rue : enrobé, dalles de trottoir et béton des bordures scannés (asphalt_04, concrete_pavement_02)
  if (Mo.upgrade) { if (M.asphalt) Mo.upgrade(M.asphalt, 'asphalt', { tile: [4.04], ns: 0.8, rough: 1.0, eager: true }); if (M.sidewalk) Mo.upgrade(M.sidewalk, 'sidewalk', { tile: [1.8], ns: 0.7, rough: 1.0, eager: true }); if (M.curb) Mo.upgrade(M.curb, 'curb', { tile: [2.6], ns: 0.5, rough: 1.0, eager: true }); }
  if (M.sidewalk) M.sidewalk.color.setScalar(0.82); if (M.curb) M.curb.color.setScalar(0.78); if (M.asphalt) M.asphalt.color.setScalar(0.9);   // au soleil, le béton clair saturait
  // enduit de façade et rives de balcon : crépi blanc scanné (white_stucco_02), 1,80 m par répétition
  for (const k of ['renderWhite', 'slabWhite']) if (M[k] && Mo.upgrade) Mo.upgrade(M[k], 'render', { tile: [1.8], ns: 0.45, rough: 1.0, eager: true });
  if (M.deck) M.deck.color.setRGB(0.78, 0.86, 0.9);   // le scan tire sur l'acajou : ramené vers un bois brun plus neutre
  Mo.hooks.prepare = (m) => { patchDim(m); if (/canopee_salon\w*_bois$/.test(m.name || '')) m.color.setRGB(1, 1, 1);   // teck clair plutôt qu'acajou
    if (/^model:canopee_(?!salon|terrasse)/.test(m.name || '') && lots && lots.patchLight) lots.patchLight(m); };   // modèles sculptés : lumière Blender par sommet
  Mo.hooks.busy = () => !!(state.anim || cfg.cut.anim || (xfadePass && xfadePass.enabled));
  Mo.hooks.compile = async (obj) => {
    // même environnement « pièce » que les autres matériaux d'intérieur (sinon recompilation à la permutation)
    const cur = (interiorMaterials()[0] || {}).envMap || null;
    obj.traverse((o) => { if (o.isMesh && o.material.envMap !== cur) o.material.envMap = cur; });
    await compileForComposer(obj, camera, scene);
  };
  Mo.hooks.onSwap = () => { lampWarmN++; IN.envMats = null; lampMats = null; renderer.shadowMap.needsUpdate = true; if (lots && lots.applyLV) LM.vc.forEach((d, k) => lots.applyLV(k, d.info, d.vc)); invalidate(300); };
  Mo.arm();
  if (lots.floor != null) Mo.request(lots.floor);
}

function computeBounds(obj) {
  const b = new THREE.Box3().setFromObject(obj);
  if (b.isEmpty()) return { ...DEFAULT_BOUNDS };
  return { minX: b.min.x, maxX: b.max.x, minZ: b.min.z, maxZ: b.max.z, height: b.max.y };
}

/* ------------------------------------------------------------------ */
/* Post-traitement                                                      */
/* ------------------------------------------------------------------ */
function buildPost() {
  const q = QUALITY[state.quality];
  const w = innerWidth, h = innerHeight, pr = q.pr;
  const rt = new THREE.WebGLRenderTarget(Math.round(w * pr), Math.round(h * pr), { type: THREE.HalfFloatType, samples: q.msaa });
  // profondeur pleine définition de l'image (résolue depuis le MSAA, déjà recopiée par three à chaque image) :
  // sert à l'agrandissement bilatéral de l'occlusion ambiante calculée à définition réduite
  rt.depthTexture = new THREE.DepthTexture(rt.width, rt.height); rt.depthTexture.type = THREE.UnsignedIntType;
  composer = new EffectComposer(renderer, rt);
  composer.setPixelRatio(pr);
  renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);

  gtaoPass = new GTAOPass(scene, camera, w * pr * q.aoScale, h * pr * q.aoScale);
  gtaoPass.output = GTAOPass.OUTPUT.Default;
  gtaoPass.blendIntensity = 1.0;
  // rayon ~1,4 m : assez pour les sous-faces de balcons et les pieds de façade ; scale > 1 accentue le contraste de l'occlusion
  gtaoPass.updateGtaoMaterial({ radius: 1.4, distanceExponent: 1.3, thickness: 2.0, scale: 2.0, samples: q.aoSamples, distanceFallOff: 1.0, screenSpaceRadius: false });
  gtaoPass.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: q.pdSamples });
  patchGtaoGBuffer(gtaoPass);
  patchGtaoDeferred(gtaoPass);
  gtaoPass.enabled = q.ao;
  composer.addPass(gtaoPass);
  meterPass = new MeterPass();
  composer.addPass(meterPass);

  bloomPass = new UnrealBloomPass(new THREE.Vector2(w, h), 0.08, 0.45, 0.95);
  // garde-fou : un pixel non fini (NaN/Inf) en entrée du halo serait étalé en rectangle noir par le flou séparable
  { const hp = bloomPass.materialHighPassFilter;
    if (hp && hp.fragmentShader.includes('vec4 texel = texture2D( tDiffuse, vUv );')) {
      hp.fragmentShader = hp.fragmentShader.replace('vec4 texel = texture2D( tDiffuse, vUv );',
        `vec4 texel = texture2D( tDiffuse, vUv );
			float cnpS = dot( texel.rgb, vec3( 1.0 ) );
			if ( !( cnpS >= 0.0 && cnpS < 1e6 ) || ( floatBitsToUint( cnpS ) & 0x7f800000u ) == 0x7f800000u ) texel = vec4( 0.0, 0.0, 0.0, 1.0 );`);
      hp.needsUpdate = true;
    } }
  bloomPass.enabled = q.bloom;
  // le halo n'est plus ajouté par une passe plein écran à lui : la passe tonalité+finition lit sa texture et
  // l'additionne (même opération que le mélange additif d'origine), une écriture plein écran de moins
  { const fq = bloomPass.fsQuad, r0 = fq.render.bind(fq);
    fq.render = (r) => { if (fq.material === bloomPass.blendMaterial && bloomPass.cnpDeferred) return; r0(r); }; }
  composer.addPass(bloomPass);

  outputPass = new ShaderPass(TonePassShader);   // = OutputPass, avec fondu ACES ↔ AgX (intérieurs)
  outputPass.material.toneMapped = false;        // jamais de second tone mapping automatique
  finishPass = new ShaderPass(FinishShader);
  // Tonalité et finition en UNE passe plein écran (mêmes calculs, mêmes uniformes partagés avec outputPass et
  // finishPass, qui restent les poignées de réglage) : une écriture plein écran de moins, ~2 ms par image en Retina
  composer.addPass(makeToneFinishPass());
  xfadePass = new ShaderPass(XFadeShader);   // fondu enchaîné des changements de définition (désactivé au repos)
  xfadePass.enabled = false;
  composer.addPass(xfadePass);
  setCheapGlass(q.cheapGlass);
}

// Netteté : la scène est rendue à 1,25–1,5 × (Retina 2 ×) puis agrandie par le navigateur — d'où le flou.
// Accentuation adaptative au contraste (CAS, AMD FidelityFX) dans la passe finale : poids négatif des 4 voisins
// réglé sur le contraste local (pas de halo sur les arêtes fortes, pas d'amplification du bruit en aplat).
// Même passe en mouvement et au repos : aucune différence de netteté entre les deux.
const PARAMS_SHARP = (() => { const v = parseFloat(new URLSearchParams(location.search).get('sharp')); return Number.isFinite(v) ? v : null; })();
const sharpFor = (q) => PARAMS_SHARP != null ? PARAMS_SHARP : (q && q.sharp != null ? q.sharp : 0.3);   // accentuation : moindre en définition native
let toneFinishMat = null;
const CAS_GLSL = `vec2 casT = 1.0 / vec2(textureSize(tDiffuse, 0));
      vec4 c0 = texture2D(tDiffuse, vUv);
      if (uSharp > 0.001) {
        vec3 cN = texture2D(tDiffuse, vUv + vec2(0.0, casT.y)).rgb, cS = texture2D(tDiffuse, vUv - vec2(0.0, casT.y)).rgb;
        vec3 cE = texture2D(tDiffuse, vUv + vec2(casT.x, 0.0)).rgb, cW = texture2D(tDiffuse, vUv - vec2(casT.x, 0.0)).rgb;
        // amplitude sur des valeurs comprimées (HDR) : x / (1 + x)
        vec3 q0 = c0.rgb / (1.0 + c0.rgb), qN = cN / (1.0 + cN), qS = cS / (1.0 + cS), qE = cE / (1.0 + cE), qW = cW / (1.0 + cW);
        vec3 mn = min(q0, min(min(qN, qS), min(qE, qW))), mx = max(q0, max(max(qN, qS), max(qE, qW)));
        vec3 amp = sqrt(clamp(min(mn, 1.0 - mx) / max(mx, 1e-4), 0.0, 1.0));
        vec3 wq = -amp / mix(8.0, 5.0, clamp(uSharp, 0.0, 1.0));
        vec3 sh = (c0.rgb + wq * (cN + cS + cE + cW)) / (1.0 + 4.0 * wq);
        c0.rgb = max(sh, vec3(0.0));
      }`;
function makeToneFinishPass() {
  const tf = TonePassShader.fragmentShader, ff = FinishShader.fragmentShader;
  const toneBody = tf.slice(tf.indexOf('void main(){') + 'void main(){'.length, tf.lastIndexOf('}'))
    .replace('vec4 c = texture2D(tDiffuse, vUv);', 'vec4 c0 = texture2D(tDiffuse, vUv);')
    .replace('gl_FragColor = sRGBTransferOETF(vec4(mix(a, b, w), c.a));', 'vec4 c = sRGBTransferOETF(vec4(mix(a, b, w), c0.a));')
    .replace(/\bc\.rgb\b/g, 'c0.rgb');
  const frag = ff.replace('uniform sampler2D tDiffuse;', '#include <tonemapping_pars_fragment>\n    uniform sampler2D tDiffuse, tBloom, tAO, tAODepthFull, tAODepthLow; uniform float uAgx, uBaseAgx, uBloom, uSharp, aoK; uniform vec2 aoSize, camNF;\n    float cnpLin( float d ) { return camNF.x * camNF.y / ( camNF.y - d * ( camNF.y - camNF.x ) ); }')
    .replace('vec4 c = texture2D(tDiffuse, vUv);', toneBody.replace('vec4 c0 = texture2D(tDiffuse, vUv);', CAS_GLSL + AO_GLSL + ' c0.rgb += uBloom * texture2D(tBloom, vUv).rgb;'));
  const mat = new THREE.ShaderMaterial({
    uniforms: Object.assign({}, outputPass.material.uniforms, finishPass.material.uniforms, { tDiffuse: { value: null }, tBloom: { value: null }, uBloom: { value: 0 }, uSharp: { value: sharpFor(QUALITY[state.quality]) }, tAO: { value: null }, tAODepthFull: { value: null }, tAODepthLow: { value: null }, aoK: { value: 0 }, aoSize: { value: new THREE.Vector2(1, 1) }, camNF: { value: new THREE.Vector2(0.2, 1600) } }),
    vertexShader: FinishShader.vertexShader, fragmentShader: frag,
  });
  mat.toneMapped = false; toneFinishMat = mat;
  const pass = new ShaderPass(mat), r0 = pass.render.bind(pass);
  pass.isToneFinish = true;
  pass.render = (renderer, writeBuffer, readBuffer, dt, mask) => {
    const on = !!(bloomPass && bloomPass.enabled);
    bloomPass.cnpDeferred = true;
    mat.uniforms.uBloom.value = on ? 1 : 0;
    mat.uniforms.tBloom.value = on ? bloomPass.renderTargetsHorizontal[0].texture : null;
    const ap = AO_DEF.pass, aoOn = !!(ap && ap.enabled && AO_DEF.depth), u = mat.uniforms;
    u.aoK.value = aoOn ? ap.blendIntensity : 0;
    if (aoOn) { u.tAO.value = ap.pdRenderTarget.texture; u.tAODepthFull.value = AO_DEF.depth; u.tAODepthLow.value = ap.depthTexture; u.aoSize.value.set(ap.width, ap.height); u.camNF.value.set(camera.near, camera.far); }
    r0(renderer, writeBuffer, readBuffer, dt, mask);
  };
  return pass;
}

// Agrandissement bilatéral de l'occlusion : la GTAO est calculée à 0,5–0,75 × la définition de l'image ; un
// agrandissement bilinéaire faisait déborder, le long des arêtes de premier plan (banc, lit, chambranles devant un
// mur ou une plinthe), un texel d'occlusion de l'arrière-plan — liseré crénelé. Chaque pixel pondère maintenant les
// quatre texels voisins par l'écart (relatif) entre leur profondeur (G-buffer de la GTAO) et la sienne (profondeur
// pleine définition de l'image) : l'occlusion s'arrête net aux arêtes. Dans la passe de mélange existante.
// Occlusion différée : la GTAO ne recopie plus l'image ni ne la mélange (deux passes plein écran en moins, ~6 ms
// en définition native) ; elle ne calcule que l'occlusion débruitée, appliquée dans la passe tonalité + finition
// (agrandissement bilatéral sur la profondeur pleine définition, même pondération qu'avant)
const AO_DEF = { pass: null, depth: null };
function patchGtaoDeferred(pass) {
  pass.needsSwap = false;
  AO_DEF.pass = pass;
  pass.render = function (renderer, writeBuffer, readBuffer) {
    if (this._renderGBuffer) { this.overrideVisibility(); this.renderOverride(renderer, this.normalMaterial, this.normalRenderTarget, 0x7777ff, 1.0); this.restoreVisibility(); }
    const u = this.gtaoMaterial.uniforms;
    u.cameraNear.value = this.camera.near; u.cameraFar.value = this.camera.far;
    u.cameraProjectionMatrix.value.copy(this.camera.projectionMatrix); u.cameraProjectionMatrixInverse.value.copy(this.camera.projectionMatrixInverse); u.cameraWorldMatrix.value.copy(this.camera.matrixWorld);
    this.renderPass(renderer, this.gtaoMaterial, this.gtaoRenderTarget, 0xffffff, 1.0);
    this.pdMaterial.uniforms.cameraProjectionMatrixInverse.value.copy(this.camera.projectionMatrixInverse);
    this.renderPass(renderer, this.pdMaterial, this.pdRenderTarget, 0xffffff, 1.0);
    AO_DEF.depth = readBuffer.depthTexture || null;
  };
}
const AO_GLSL = `
      if ( aoK > 0.001 ) {
        vec2 ats = 1.0 / aoSize, apl = vUv * aoSize - 0.5, afr = fract( apl ), ab0 = ( floor( apl ) + 0.5 ) * ats;
        float aZ = cnpLin( texture2D( tAODepthFull, vUv ).x );
        float aacc = 0.0, aws = 0.0;
        for ( int k = 0; k < 4; k ++ ) {
          vec2 o = vec2( float( k & 1 ), float( k >> 1 ) ), q = ab0 + o * ats;
          float bw = ( o.x > 0.5 ? afr.x : 1.0 - afr.x ) * ( o.y > 0.5 ? afr.y : 1.0 - afr.y );
          float rel = abs( cnpLin( texture2D( tAODepthLow, q ).x ) - aZ ) / max( aZ, 0.05 );
          float w = bw * ( exp( - rel * rel * 3000.0 ) + 1e-4 );
          aacc += texture2D( tAO, q ).r * w; aws += w;
        }
        c0.rgb *= mix( 1.0, aacc / max( aws, 1e-6 ), aoK );
      }`;
function patchGtaoUpsample(pass) {
  const bm = pass.blendMaterial;
  Object.assign(bm.uniforms, { tDepthFull: { value: null }, tDepthLow: { value: pass.depthTexture }, lowSize: { value: new THREE.Vector2(1, 1) }, camNF: { value: new THREE.Vector2(0.2, 1600) } });
  bm.fragmentShader = bm.fragmentShader
    .replace('uniform sampler2D tDiffuse;', 'uniform sampler2D tDiffuse, tDepthFull, tDepthLow; uniform vec2 lowSize, camNF;\n\t\tfloat cnpLin( float d ) { return camNF.x * camNF.y / ( camNF.y - d * ( camNF.y - camNF.x ) ); }')
    .replace('vec4 texel = texture2D( tDiffuse, vUv );', `vec2 ts = 1.0 / lowSize, pl = vUv * lowSize - 0.5, fr = fract( pl ), b0 = ( floor( pl ) + 0.5 ) * ts;
			float Z = cnpLin( texture2D( tDepthFull, vUv ).x );
			vec4 acc = vec4( 0.0 ); float ws = 0.0;
			for ( int k = 0; k < 4; k ++ ) {
				vec2 o = vec2( float( k & 1 ), float( k >> 1 ) ), q = b0 + o * ts;
				float bw = ( o.x > 0.5 ? fr.x : 1.0 - fr.x ) * ( o.y > 0.5 ? fr.y : 1.0 - fr.y );
				float rel = abs( cnpLin( texture2D( tDepthLow, q ).x ) - Z ) / max( Z, 0.05 );
				float w = bw * ( exp( - rel * rel * 3000.0 ) + 1e-4 );
				acc += texture2D( tDiffuse, q ) * w; ws += w;
			}
			vec4 texel = acc / max( ws, 1e-6 );`);
  bm.needsUpdate = true;
  const r0 = pass.render.bind(pass);
  pass.render = function (renderer, writeBuffer, readBuffer, dt, mask) {
    const u = bm.uniforms;
    u.tDepthFull.value = readBuffer.depthTexture || null; u.tDepthLow.value = this.depthTexture;
    u.lowSize.value.set(this.width, this.height); u.camNF.value.set(camera.near, camera.far);
    return r0(renderer, writeBuffer, readBuffer, dt, mask);
  };
}
// Le G-buffer de la GTAO ignore par défaut l'alphaTest (feuillages) et les verres :
// on substitue un matériau de normales par objet, avec découpe alpha, et on masque les transparents.
function patchGtaoGBuffer(pass) {
  const base = pass.normalMaterial;
  base.clippingPlanes = CLIP; base.clipIntersection = true;
  const cache = new Map();
  // logements et parties communes (lots.js, decor.js, models.js) : jamais coupés au rendu, donc pas non plus dans le
  // G-buffer — sinon, l'œil au-dessus du plan de coupe (escalier), l'occlusion « voyait » à travers les murs de la cage
  const inLots = (m) => !!(m.userData && (m.userData.lotsPlan || m.userData.decor || m.userData.model || m.userData.car));
  const baseNoClip = base.clone(); baseNoClip.clippingPlanes = null; baseNoClip.blending = THREE.NoBlending;
  const normalFor = (m) => {
    if (!m) return base;
    const alpha = m.alphaTest > 0 ? (m.alphaMap || m.map) : null, nc = inLots(m);
    if (!alpha && m.side === THREE.FrontSide) return nc ? baseNoClip : base;
    const useG = !!alpha && alpha === m.alphaMap;
    const wide = m.clippingPlanes === CLIP_WIDE;
    const key = `${alpha ? alpha.uuid : '-'}|${m.side}|${useG}|${m.alphaTest}|${nc}|${wide}`;
    let nm = cache.get(key);
    if (!nm) {
      nm = new THREE.MeshNormalMaterial({ side: m.side });
      nm.blending = THREE.NoBlending;
      if (!nc) { nm.clippingPlanes = wide ? CLIP_WIDE : CLIP; nm.clipIntersection = true; }
      if (alpha) {
        nm.defines = { USE_UV: '' };
        const cut = m.alphaTest;
        nm.onBeforeCompile = (s) => {
          s.uniforms.tCut = { value: alpha };
          s.uniforms.cutUvT = { value: alpha.matrix };
          s.fragmentShader = 'uniform sampler2D tCut;\nuniform mat3 cutUvT;\n' + s.fragmentShader.replace('#include <normal_fragment_begin>',
            `if ( texture2D( tCut, ( cutUvT * vec3( vUv, 1.0 ) ).xy ).${useG ? 'g' : 'a'} < ${cut.toFixed(3)} ) discard;\n#include <normal_fragment_begin>`);
        };
        nm.customProgramCacheKey = () => `cnp-cut-${useG ? 'g' : 'a'}-${cut.toFixed(3)}`;
      }
      cache.set(key, nm);
    }
    return nm;
  };
  const skip = (m) => !m || m.visible === false || m.userData.noAO || (m.transmission > 0) || (m.transparent && m.opacity < 0.98 && !(m.alphaTest > 0)) || m.depthWrite === false;
  const swapped = [], hidden = [];
  pass.renderOverride = function (r, overrideMaterial, target, clearColor, clearAlpha) {
    r.getClearColor(this.originalClearColor);
    const oa = r.getClearAlpha(), oc = r.autoClear;
    r.setRenderTarget(target);
    r.autoClear = false;
    r.setClearColor(clearColor); r.setClearAlpha(clearAlpha || 0); r.clear();
    const bg = scene.background;
    scene.background = null;
    scene.traverseVisible((o) => {
      if (o.isLine || o.isPoints || o.isSprite || o.userData.noAO) { hidden.push(o); return; }
      // pièces simulées d'interiors.js : masquées par shader dans la tranche de l'étage affiché ;
      // le G-buffer ne voit pas ce masquage (l'AO dessinerait des meubles « fantômes ») → exclues dès qu'un étage est coupé
      if (lots && lots.floor != null && o.isMesh && /^interieurs:/.test(o.name || '')) { hidden.push(o); return; }   // étage affiché (suit la coupe)
      if (!o.isMesh) return;
      const m = o.material;
      // qualité basse : le feuillage instancié est exclu du G-buffer (moitié moins de sommets à traiter)
      if (QUALITY[state.quality].aoFoliage === false && o.isInstancedMesh && m && m.alphaTest > 0) { hidden.push(o); return; }
      // logements visités : le feuillage des plantes d'intérieur (feuilles découpées ou modélisées) n'occulte pas — il
      // laissait sur le mur derrière un halo gris bruité (l'ombre portée des feuilles, elle, reste)
      if (IN.k > 0.5 && m && !Array.isArray(m) && (m.alphaTest > 0 || /Leaf|leaves/i.test(m.name || ''))) { hidden.push(o); return; }
      if (Array.isArray(m)) {
        if (m.every(skip)) { hidden.push(o); return; }
        swapped.push(o, m); o.material = m.map((x) => normalFor(x));
      } else {
        if (skip(m)) { hidden.push(o); return; }
        swapped.push(o, m); o.material = normalFor(m);
      }
    });
    for (const o of hidden) o.visible = false;
    withoutShadowPass(() => r.render(scene, camera));
    for (const o of hidden) o.visible = true;
    for (let i = 0; i < swapped.length; i += 2) swapped[i].material = swapped[i + 1];
    hidden.length = 0; swapped.length = 0;
    scene.background = bg;
    r.autoClear = oc; r.setClearColor(this.originalClearColor); r.setClearAlpha(oa);
  };
  // la visibilité est gérée ci-dessus
  pass.overrideVisibility = () => {};
  pass.restoreVisibility = () => {};
}

// Verre de garde-corps en transmission : coûteux (passe opaque supplémentaire), remplacé par de l'alpha en qualité réduite
const glassBackup = new Map();
function setCheapGlass(on) {
  const mats = new Set();
  scene.traverse((o) => { if (o.isMesh) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => m && mats.add(m)); });
  for (const m of mats) {
    if (on && m.transmission > 0 && !glassBackup.has(m)) {
      glassBackup.set(m, { transmission: m.transmission, transparent: m.transparent, opacity: m.opacity, depthWrite: m.depthWrite });
      m.transmission = 0; m.transparent = true; m.opacity = Math.min(m.opacity, 0.3); m.depthWrite = false; m.needsUpdate = true;
    } else if (!on && glassBackup.has(m)) {
      Object.assign(m, glassBackup.get(m)); m.needsUpdate = true; glassBackup.delete(m);
    }
  }
}

/* ------------------------------------------------------------------ */
/* Mise en lumière d'un étage : patch des matériaux (atténuation hors   */
/* de la tranche y0–y1) + volume translucide laiton                    */
/* ------------------------------------------------------------------ */
// Fenêtres éclairées des voisins (nuit) : ~250 baies réparties sur une dizaine de façades fictives au-delà des arbres,
// un tiers allumées au hasard (graine fixe), teintes chaudes variées, certaines voilées (stores, rideaux : plus
// faibles). Un seul maillage additif non éclairé ; couleur pilotée par la nuit (noire = invisible le jour)
let neighbourMat = null;
function setupNeighbourWindows() {
  const R = mulberry32(2207), pos = [], col = [];
  const cx = (bounds.minX + bounds.maxX) / 2, cz = (bounds.minZ + bounds.maxZ) / 2;
  for (let b = 0; b < 11; b++) {
    const a = b / 11 * Math.PI * 2 + (R() - 0.5) * 0.35, rr = 44 + R() * 22, bx = cx + Math.sin(a) * rr, bz = cz + Math.cos(a) * rr;
    const nx = -Math.sin(a), nz = -Math.cos(a), tx = Math.cos(a), tz = -Math.sin(a);   // façade tournée vers le site
    const cols = 5 + Math.floor(R() * 6), floors = 3 + Math.floor(R() * 4), pitch = 3.1 + R() * 0.6;
    for (let f = 0; f < floors; f++) for (let c = 0; c < cols; c++) {
      if (R() > 0.33) continue;
      const u = (c - (cols - 1) / 2) * pitch, y = 1.0 + f * 3.0, w = 0.9 + R() * 0.4, h = 1.1 + R() * 0.3;
      const veiled = R() < 0.4, k = (veiled ? 0.35 : 0.75) * (0.7 + 0.3 * R());
      const c0 = new THREE.Color().setHSL(0.08 + R() * 0.04, 0.75, 0.55).multiplyScalar(k);
      const P = (du, dy) => [bx + tx * (u + du) - nx * 0.0, y + dy, bz + tz * (u + du)];
      const q = [P(-w / 2, 0), P(w / 2, 0), P(w / 2, h), P(-w / 2, h)];
      for (const i of [0, 1, 2, 0, 2, 3]) { pos.push(...q[i]); col.push(c0.r, c0.g, c0.b); }
    }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  neighbourMat = new THREE.MeshBasicMaterial({ name: 'neighbourWindows', vertexColors: true, color: 0x000000, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false, toneMapped: true });
  const m = new THREE.Mesh(g, neighbourMat); m.name = 'voisins:fenetres'; m.userData.noAO = true; m.castShadow = false; m.receiveShadow = false; m.frustumCulled = false;
  scene.add(m);
}
function setupLevelDimming() {
  levelUniform = { value: new THREE.Vector4(-1e4, 1e4, 0, 0) }; // y0, y1, intensité
  // nuit vue de l'intérieur : matériaux de l'extérieur seul (bâtiment, paysage, pas ceux des logements) assombris
  // vers un bleu nuit ; vitrages : léger reflet chaud de la pièce éclairée. Mêmes programmes (uniformes, compilés au
  // chargement), intensité nulle hors des logements — vues de maquette inchangées
  const inLots = new Set(); if (lots && lots.group) lots.group.traverse((o) => { if (o.isMesh) for (const m of [].concat(o.material)) if (m) inLots.add(m); });
  for (const root of [building, landscape]) if (root) root.traverse((o) => { if (o.isMesh) for (const m of [].concat(o.material)) if (m && !inLots.has(m)) { m.userData.cnpExt = true; if (m === M.glass || m === M.glassRail || /glass|vitr/i.test(m.name || '')) m.userData.cnpGlass = true; } });
  const done = new Set();
  scene.traverse((o) => {
    if (!o.isMesh) return;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      if (!m || done.has(m) || m.isShaderMaterial || m.isRawShaderMaterial) continue;
      done.add(m);
      patchDim(m);
    }
  });
}
// logements réels vus de dehors : part de l'éclairage extérieur gardée (jour / nuit), lampes du soir, ambiance de jour
const OUT_LOOK = { day: 0.3, night: 0.9, lamp: 0.5, fill: 0.03, roomExpo: 0.4, roomDay: 0.4, refl: 0.3 };   // de jour : pièces sombres derrière le vitrage, comme sur le rendu Blender de la façade
try { if (URLP.has('outlook')) Object.assign(OUT_LOOK, JSON.parse(URLP.get('outlook'))); } catch (e) { /* défaut */ }
const OUTD = { done: 0, busy: false, still: 0, last: 0, cam: new THREE.Matrix4() };
// Un étage à la fois, caméra au repos : programmes compilés hors image, puis l'étage remplace ses pièces simulées.
// Rien au chargement ; qualités moyenne et basse : pièces simulées conservées (3 M de triangles en moins).
function outdoorTick(now) {
  if (!lots || !lots.setOutside || !state.ready || MAQ.lots === false || MAQ.realRooms === false) return;
  if (!OUTD.t0) OUTD.t0 = now;
  if (!GI.started && now - OUTD.t0 > 800) loadGI(); else if (GI.started) lmTick();
  if (!QUALITY[state.quality].realRooms || PARAMS.rooms === 'sim') { if (lots.outside) { lots.setOutside(0); invalidate(200); } return; }
  if (!OUTD.cam.equals(camera.matrixWorld)) { OUTD.cam.copy(camera.matrixWorld); OUTD.still = now; }
  if (!OUTD.t0) OUTD.t0 = now;
  const still = now - OUTD.still > 350 && now - OUTD.t0 > 1200 && !state.anim && !cfg.cut.anim && !state.userMoving && !(xfadePass && xfadePass.enabled) && !(nav && nav.mode !== 'orbit');
  if (!still || OUTD.busy || now - OUTD.last < 300) return;
  if (lots.outside < OUTD.done) { lots.setOutside(lots.outside + 1); OUTD.last = performance.now(); invalidate(300); return; }
  if (OUTD.done >= 3) return;
  const g = lots.stageOutside(OUTD.done + 1);
  if (!g) { OUTD.done = 3; return; }
  OUTD.busy = true;
  compileForComposer(g, camera, scene).then(() => { OUTD.done++; OUTD.busy = false; OUTD.last = performance.now(); invalidate(); });
}
// Lumière du ciel précalculée (outils/gi : lancer de rayons maison, un octet par sommet : assets/gi/gi-K.bin) : chargée après l'affichage,
// étage par étage, appliquée caméra au repos. Absente (404) : occlusion analytique d'origine.
const GI = { started: false, floors: [2, 1, 3], done: [], lm: [] };
const visitBusy = () => performance.now() - (state.visitT ?? -1e9) < 12000;   // une visite vient de démarrer : priorité à son étage et à ses meubles
async function loadGI() {
  if (GI.started || !lots || !lots.applyGI || PARAMS.gi === false) return;
  GI.started = true;
  const rest = () => new Promise((res) => { const t = () => (!state.userMoving && !state.anim && !cfg.cut.anim ? res() : setTimeout(t, 200)); setTimeout(t, 200); });
  // L'étage affiché ou visité passe en premier ; pendant qu'une visite charge ses meubles, les autres étages
  // attendent (20 Mo de lumière qui ne servent pas à la pièce où l'on entre).
  const todo = [...GI.floors];
  while (todo.length) {
    const cur = +cfg.floor, i = todo.indexOf(cur), k = todo.splice(i >= 0 ? i : 0, 1)[0];
    if (k !== cur) { while (visitBusy()) await new Promise((r) => setTimeout(r, 500)); if (todo.includes(+cfg.floor)) { todo.unshift(k); continue; } }
    try {
      const ir = await fetch(new URL(`./assets/gi/gi-${k}.json?v=${GI_V}`, import.meta.url)); if (!ir.ok) continue;
      const index = await ir.json();
      const br = await fetch(new URL(`./assets/gi/gi-${k}.bin?v=${GI_V}`, import.meta.url)); if (!br.ok) continue;
      const bytes = new Uint8Array(await br.arrayBuffer());
      await rest();
      if (lots.applyGI(k, index, bytes)) { GI.done.push(k); invalidate(300); }
    } catch (e) { /* lumière précalculée facultative */ }
  }
  GI.ready = true; invalidate(300);
}
// Grandes surfaces : texture de lumière calculée par Blender (outils/gi/blender_lm.py), une par étage, décodée hors du fil
// principal. L'étage affiché d'abord ; les autres ensuite, sauf sur téléphone et tablette (mémoire : chargés à la demande).
const LM = { req: new Set(), busy: false, vc: new Map() };
function lmTick() {
  if (state.ready && !loadLounge.done) loadLounge();
  if (state.ready && !loadPlants.done) loadPlants();
  if (LM.busy || PARAMS.lm === false || !lots || !lots.applyLM) return;
  // un étage reçoit sa texture de lumière dès que sa lumière par sommet est posée (sans attendre les deux autres)
  const k = (TOUCH || visitBusy() ? [+cfg.floor] : [+cfg.floor, ...LM_FLOORS]).find((f) => LM_FLOORS.includes(f) && !LM.req.has(f) && (GI.ready || GI.done.includes(f)));
  if (k) loadLM(k);
}
// Salon de jardin du toit-terrasse : modèles sculptés (bois scanné, coussins en toile), aux emplacements de building.js
async function loadLounge() {
  const L = building && building.userData && building.userData.lounge; if (!L || !L.length || loadLounge.done) return;
  loadLounge.done = true;
  try {
    const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js'), ld = new GLTFLoader();
    const url = (id) => new URL(`./assets/models/${id}/${id}.gltf?v=${GI_V}`, import.meta.url).href;
    const [sofa, chair] = await Promise.all([ld.loadAsync(url('canopee_salon')), ld.loadAsync(url('canopee_salon_fauteuil'))]);
    const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    for (const g of [sofa, chair]) g.scene.traverse((o) => {
      if (!o.isMesh) return; o.castShadow = true; o.receiveShadow = true;
      const m = o.material; m.clippingPlanes = CLIP; m.clipIntersection = true; m.envMapIntensity = 0.6; m.aoMapIntensity = 0.9;
      for (const k of ['map', 'normalMap', 'roughnessMap']) if (m[k]) m[k].anisotropy = aniso; if (/_bois$/.test(m.name || '')) m.color.setRGB(1, 1, 1);
    });
    for (const p of L) {
      const src = p.w > 1.3 ? sofa : chair, o = src.scene.clone(true);
      o.position.set(p.x, p.y, p.z); o.rotation.y = p.ry; o.scale.setScalar(p.w > 1.3 ? p.w / 2.2 : 1); o.name = 'salon de jardin';
      building.add(o);
    }
    renderer.shadowMap.needsUpdate = true; invalidate(600);
  } catch (e) { console.warn('[viewer] salon de jardin indisponible', e && e.message); }
}
// Plantes des jardinières : les cartes plates (strelitzia, palmes) prennent la forme et la matière de plantes scannées
// (Poly Haven CC0 : calathea, anthurium, fougère), aux mêmes emplacements et à la même hauteur.
async function loadPlants() {
  if (loadPlants.done) return; loadPlants.done = true;
  try {
    const targets = []; scene.traverse((o) => { if (o.isInstancedMesh && /^(strelitzia|palm)\d$/.test(o.name)) targets.push(o); });
    if (!targets.length) return;
    const [{ GLTFLoader }, { mergeGeometries }] = await Promise.all([import('three/addons/loaders/GLTFLoader.js'), import('three/addons/utils/BufferGeometryUtils.js')]);
    const ld = new GLTFLoader(), url = (id) => new URL(`./assets/models/${id}/${id}.gltf?v=w1`, import.meta.url).href;
    const [cal, ant, fern] = await Promise.all(['calathea_orbifolia_01', 'anthurium_botany_01', 'fern_02'].map((id) => ld.loadAsync(url(id))));
    const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    // une variante = un nœud de premier niveau du fichier : géométries fusionnées, recentrées, posées sur y = 0
    const variants = (g) => g.scene.children.map((node) => {
      node.updateWorldMatrix(true, true); const geos = []; let mat = null;
      node.traverse((o) => { if (!o.isMesh) return; const q = o.geometry.clone(); for (const n of Object.keys(q.attributes)) if (!['position', 'normal', 'uv'].includes(n)) q.deleteAttribute(n); q.applyMatrix4(o.matrixWorld); geos.push(q.index ? q.toNonIndexed() : q); mat = mat || o.material; });
      if (!geos.length) return null;
      const geo = geos.length > 1 ? mergeGeometries(geos, false) : geos[0]; geo.computeBoundingBox(); const b = geo.boundingBox;
      geo.translate(-(b.min.x + b.max.x) / 2, -b.min.y, -(b.min.z + b.max.z) / 2); geo.computeBoundingBox();
      return { geo, mat, h: geo.boundingBox.max.y };
    }).filter(Boolean).sort((a, b) => b.h - a.h);
    const prep = (m) => { m.side = THREE.DoubleSide; m.alphaTest = 0.5; m.transparent = false; m.alphaToCoverage = true; m.clippingPlanes = CLIP_WIDE; m.clipIntersection = true; m.envMapIntensity = 0.7; if (m.map) m.map.anisotropy = aniso; return m; };
    const pool = { strelitzia: [...variants(cal).slice(0, 2), ...variants(ant).slice(0, 1)], palm: variants(fern).slice(0, 3) };
    for (const o of targets) {
      const kind = o.name.replace(/\d$/, ''), k = +o.name.slice(-1), v = pool[kind][k % pool[kind].length]; if (!v) continue;
      o.geometry.computeBoundingBox(); const h0 = o.geometry.boundingBox.max.y - Math.min(0, o.geometry.boundingBox.min.y);
      const geo = v.geo.clone(); const sc = (h0 * (kind === 'palm' ? 0.8 : 0.75)) / v.h; geo.scale(sc, sc, sc);
      o.geometry = geo; o.material = prep(v.mat.clone()); o.customDepthMaterial = undefined; o.customDistanceMaterial = undefined;
      o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false;
    }
    renderer.shadowMap.needsUpdate = true; invalidate(600);
  } catch (e) { console.warn('[viewer] plantes scannées indisponibles', e && e.message); }
}
async function loadLM(k) {
  LM.req.add(k); LM.busy = true;
  const rest = () => new Promise((res) => { const t = () => (!state.userMoving && !state.anim && !cfg.cut.anim ? res() : setTimeout(t, 200)); setTimeout(t, 200); });
  try {
    const u = (f) => new URL(`./assets/gi/lm-${k}.${f}?v=${GI_V}`, import.meta.url);
    const [ir, ur, tr] = await Promise.all([fetch(u('json')), fetch(u('uv.bin')), fetch(u('webp'))]);
    if (ir.ok && ur.ok && tr.ok) {
      const info = await ir.json(), index = info.list, uv = new Uint16Array(await ur.arrayBuffer());
      const bmp = await createImageBitmap(await tr.blob(), { imageOrientation: 'flipY' });
      const tex = new THREE.Texture(bmp);
      tex.flipY = false; tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
      tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter; tex.needsUpdate = true;
      await rest();
      let vc = null;
      if (info.vlist) { try { const vr = await fetch(u('vc.bin')); if (vr.ok) vc = new Uint8Array(await vr.arrayBuffer()); } catch (e) { /* tissus : lumière par sommet facultative */ } }
      await rest();
      LM.vc.set(k, { info, vc });   // gardé : les modèles chargés plus tard reçoivent leur lumière au remplacement de la doublure
      if (lots.applyLM(k, index, uv, tex, info, vc)) { GI.lm.push(k); invalidate(300); } else tex.dispose();
    }
  } catch (e) { /* texture de lumière facultative */ }
  LM.busy = false; invalidate(300);
}
const GI_V = '44', LM_FLOORS = [2, 1, 3];
// Baies coulissantes (building.js : userData.leaves) : en promenade, le vantail devant le visiteur glisse derrière
// son voisin quand on s'en approche, et se referme quand on s'éloigne.
const _leafV = new THREE.Vector3();
// circulation : les voitures avancent toujours ; on ne redessine que si l'une d'elles est dans le champ
let traffic = null; const _trF = new THREE.Frustum(), _trM = new THREE.Matrix4(), _trS = new THREE.Sphere(new THREE.Vector3(), 3.2);
function stepTraffic(dt) {
  if (!traffic) return false;
  traffic.update(dt);
  _trF.setFromProjectionMatrix(_trM.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  for (const c of traffic.cars) { if (!c.g.visible) continue; _trS.center.copy(c.g.position); _trS.center.y = 0.8; if (_trF.intersectsSphere(_trS) && camera.position.distanceTo(_trS.center) < 260) return true; }
  return false;
}
function stepLeaves(dt) {
  const Ls = building && building.userData && building.userData.leaves;
  if (!Ls || !Ls.length) return false;
  let best = null, bd = 1e9;
  if (nav && nav.mode === 'walk') for (const L of Ls) {
    if (Math.abs(camera.position.y - L.c[1]) > 1.7) continue;
    _leafV.set(camera.position.x - L.c[0], 0, camera.position.z - L.c[2]);
    const along = Math.abs(_leafV.x * L.dir[0] + _leafV.z * L.dir[2]), perp = Math.abs(_leafV.x * L.inward[0] + _leafV.z * L.inward[2]);
    const reach = L.k > 0.01 ? 2.1 : 1.45;                 // s'ouvre à 1,45 m, se referme au-delà de 2,1 m
    if (perp < reach && along < L.w / 2 + 0.3) { const d = perp + along; if (d < bd) { bd = d; best = L; } }
  }
  let moved = false;
  for (const L of Ls) {
    const t = L === best ? 1 : 0;
    if (L.k === t) continue;
    L.k = t > L.k ? Math.min(1, L.k + dt / 0.9) : Math.max(0, L.k - dt / 1.1);
    const e = L.k * L.k * (3 - 2 * L.k), d = L.slide * (L.w - 0.07) * e;
    L.group.position.set(L.dir[0] * d, L.dir[1] * d, L.dir[2] * d);
    L.group.updateMatrixWorld(true);
    moved = true;
  }
  return moved;
}
// Porte du hall (building.js : userData.hallDoor) : en promenade, elle s'ouvre vers le hall quand on arrive devant
// (de la rue comme du hall) et se referme derrière soi. Le passage n'est libre que vantail ouvert. En promenade
// libre depuis la rue, le rez-de-chaussée meublé (hall, garages) est affiché dès l'approche : derrière la porte,
// on voit le hall et non la coque vide du bâtiment.
const HD = { k: 0, gap: false, closed: null, opened: null };
const HALL_LOOK = { gain: 1.22, exp: 1.03, scene: 0.05, night: 1.0, r: 0.05, b: -0.15 };
const _hdM = new THREE.Matrix4(), _hdT = new THREE.Matrix4();
function enterGroundWalk() {
  cfg.walkFloor = 0;
  MOTION.graceUntil = performance.now() + 1200;
  setFloor(0, { fly: false, view: 'walk' });
  if (cfg.cut.anim) { cfg.cut.anim = null; lots.setFloor(0); cfg.cut.ready = true; updateLabelSet(); }
  // on est encore dehors : résidence entière, sans coupe (même état que la sortie à pied du rez-de-chaussée)
  cfg.outdoor = true; setCutY(1e4); setSections(false);
  if (M.glass && M.glass.userData.uOut) M.glass.userData.uOut.value = 1;
  refreshBoxes('walk');
  if (lots.models) { lots.models.request(0); lots.models.request(1); }
  syncFloorUI();
  setCaption('Extérieur · à pied', 'Rue', 'Joystick, ZQSD ou flèches pour marcher · Échap pour sortir.');
  renderer.shadowMap.needsUpdate = true;
}
function stepHallDoor(dt) {
  const D = building && building.userData && building.userData.hallDoor;
  if (!D || !nav || navIsStub) return false;
  const p = camera.position;
  const walk = nav.mode === 'walk' && !cfg.immersive && p.y < 2.6;
  const d = walk ? Math.hypot(p.x - D.c[0], p.z - D.c[1]) : 1e9;
  if (walk && d < 3.2 && cfg.walkFloor == null && !cfg.cut.anim && !state.anim) enterGroundWalk();
  const t = walk && cfg.walkFloor === 0 && d < (HD.k > 0.01 ? 2.4 : 1.7) ? 1 : 0;   // s'ouvre à 1,7 m, se referme au-delà de 2,4 m
  if (HD.k === t) return false;
  HD.k = t > HD.k ? Math.min(1, HD.k + dt / 1.0) : Math.max(0, HD.k - dt / 1.3);
  const e = HD.k * HD.k * (3 - 2 * HD.k), [hx, hz] = D.hinge;
  _hdM.makeTranslation(hx, 0, hz).multiply(_hdT.makeRotationY(e * 1.5)).multiply(_hdT.makeTranslation(-hx, 0, -hz));
  D.group.matrix.copy(_hdM); D.group.updateMatrixWorld(true);
  const gap = HD.k > 0.7;
  if (gap !== HD.gap && HD.opened && nav.setColliders) { HD.gap = gap; nav.setColliders({ building: gap ? HD.opened : HD.closed }); }
  renderer.shadowMap.needsUpdate = true;
  return true;
}
const NIGHT_U = { tint: { value: new THREE.Vector4(0.1, 0.14, 0.3, 0) }, refl: { value: new THREE.Vector3(0.05, 0.035, 0.022) } };
function patchDim(m) {
  const prev = m.onBeforeCompile;
  const ownKey = Object.prototype.hasOwnProperty.call(m, 'customProgramCacheKey') ? m.customProgramCacheKey.bind(m) : null;
  const prevSrc = prev ? prev.toString() : '';
  m.onBeforeCompile = function (s, r) {
    if (prev) prev.call(this, s, r);
    // shaders remplacés (intérieurs simulés) : on ajoute les blocs de clipping pour le plan de coupe
    if (!s.vertexShader.includes('clipping_planes_vertex') && s.vertexShader.includes('#include <project_vertex>') && s.fragmentShader.includes('#include <common>')) {
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\n#include <clipping_planes_pars_vertex>')
        .replace('#include <project_vertex>', '#include <project_vertex>\n#include <clipping_planes_vertex>');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\n#include <clipping_planes_pars_fragment>')
        .replace(/void\s+main\s*\(\s*\)\s*\{/, (mm) => mm + '\n#include <clipping_planes_fragment>');
    }
    if (!s.vertexShader.includes('#include <project_vertex>') || !s.fragmentShader.includes('#include <dithering_fragment>')) return;
    s.uniforms.cnpLevel = levelUniform;
    s.vertexShader = 'varying float vCnpY;\n' + s.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
      vec4 cnpW = vec4( transformed, 1.0 );
      #ifdef USE_INSTANCING
        cnpW = instanceMatrix * cnpW;
      #endif
      vCnpY = ( modelMatrix * cnpW ).y;`);
    s.fragmentShader = 'uniform vec4 cnpLevel;\nvarying float vCnpY;\n' + s.fragmentShader.replace('#include <dithering_fragment>', `#include <dithering_fragment>
      if ( cnpLevel.z > 0.001 ) {
        float cnpIn = smoothstep( cnpLevel.x - 0.06, cnpLevel.x + 0.02, vCnpY ) * ( 1.0 - smoothstep( cnpLevel.y - 0.02, cnpLevel.y + 0.06, vCnpY ) );
        float cnpK = cnpLevel.z * ( 1.0 - cnpIn );
        float cnpL = dot( gl_FragColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) );
        gl_FragColor.rgb = mix( gl_FragColor.rgb, vec3( cnpL ) * vec3( 0.88, 0.92, 0.96 ), 0.45 * cnpK ) * ( 1.0 - 0.38 * cnpK );
      }
      if ( cnpExt > 0.5 && cnpNight.w > 0.001 ) {
        #if defined( STANDARD ) || defined( PHYSICAL )
        // embrasures et tableaux tout proches : inchangés ; le dehors (au-delà de ~2–5 m) passe au bleu nuit
        float cnpD = smoothstep( 1.3, 3.5, length( vViewPosition ) );
        #else
        float cnpD = 1.0;
        #endif
        if ( cnpExt < 1.5 ) gl_FragColor.rgb = mix( gl_FragColor.rgb, gl_FragColor.rgb * cnpNight.rgb, cnpNight.w * cnpD );
        #if defined( STANDARD ) || defined( PHYSICAL )
        if ( cnpExt > 1.5 ) { float cnpFr = 1.0 - abs( dot( normalize( normal ), normalize( vViewPosition ) ) ); gl_FragColor.rgb += cnpRefl * ( 0.22 + 0.78 * cnpFr * cnpFr * cnpFr ) * cnpNight.w; }
        #endif
      }
      #ifdef DOUBLE_SIDED
        // faces arrière visibles seulement à travers la coupe : « tranche » pleine et sombre, façon maquette
        if ( cnpSection > 0.5 && !gl_FrontFacing ) gl_FragColor = vec4( 0.028, 0.026, 0.024, 1.0 );
      #endif`);
    s.uniforms.cnpSection = { value: this.userData.cnpSection ? 1 : 0 };
    s.uniforms.cnpExt = { value: this.userData.cnpExt ? (this.userData.cnpGlass ? 2 : 1) : 0 };
    s.uniforms.cnpNight = NIGHT_U.tint; s.uniforms.cnpRefl = NIGHT_U.refl;
    s.fragmentShader = 'uniform float cnpSection, cnpExt; uniform vec4 cnpNight; uniform vec3 cnpRefl;\n' + s.fragmentShader;
  };
  m.customProgramCacheKey = () => (ownKey ? ownKey() : prevSrc) + '|cnp-dim' + (m.userData.cnpSection ? '|sec' : '');
  m.needsUpdate = true;
}

function setLevel(key) {
  const lv = levels.find((l) => l.key === key) || null;
  state.level = lv ? lv.key : null;
  if (highlight) { scene.remove(highlight); highlight.traverse((o) => { o.geometry && o.geometry.dispose(); }); highlight = null; }
  if (lv) {
    const isTop = lv === levels[levels.length - 1];
    const pad = 0.28;
    const y0 = lv.y0 + (lv.y0 > 0 ? 0.01 : 0.02), y1 = isTop ? Math.max(lv.y1, bounds.height) + 0.12 : lv.y1;
    const w = bounds.maxX - bounds.minX + pad * 2, d = bounds.maxZ - bounds.minZ + pad * 2, h = y1 - y0;
    const geo = new THREE.BoxGeometry(w, h, d);
    const fill = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: BRASS, transparent: true, opacity: 0.16, depthWrite: false, fog: false }));
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: BRASS.clone().multiplyScalar(1.6), transparent: true, opacity: 0.95, fog: false }));
    highlight = new THREE.Group();
    highlight.add(fill, edges);
    highlight.position.set((bounds.minX + bounds.maxX) / 2, y0 + h / 2, (bounds.minZ + bounds.maxZ) / 2);
    highlight.userData.noAO = true; fill.userData.noAO = true; edges.userData.noAO = true;
    fill.renderOrder = 5; edges.renderOrder = 6;
    highlight.scale.set(1, 0.001, 1);
    highlight.userData.born = performance.now();
    scene.add(highlight);
    levelUniform.value.x = lv.y0; levelUniform.value.y = isTop ? 99 : lv.y1;
    state.levelDimTarget = 1;
  } else {
    state.levelDimTarget = 0;
  }
  invalidate(700);
}

/* ------------------------------------------------------------------ */
/* Heure du jour : soleil, ciel, environnement, brouillard              */
/* ------------------------------------------------------------------ */
let envTimer = 0, envPending = false, lastEnvAt = 0, hourAt = 0, hourDrag = false;
const fogRT = new THREE.WebGLRenderTarget(8, 8, { type: THREE.FloatType });
const fogCam = new THREE.PerspectiveCamera(30, 1, 1, 3000);

function applyHour(h, immediate = false) {
  state.hour = h;
  hourAt = performance.now(); hourDrag = !immediate;
  const s = sunState(h);
  state.sun = s;
  // soleil
  const c = new THREE.Vector3((bounds.minX + bounds.maxX) / 2, 5, (bounds.minZ + bounds.maxZ) / 2);
  sun.position.copy(c).addScaledVector(s.dir, 120);
  sun.target.position.copy(c);
  sun.target.updateMatrixWorld();
  sun.color.copy(s.color);
  sun.intensity = s.intensity * LOOK.sun;
  fitShadowCamera(s.dir);
  // ciel
  for (const sky of [skyBg, skyEnv]) {
    const u = sky.material.uniforms;
    u.sunPosition.value.copy(s.dir);
    u.skyScale.value = LOOK.skyScale;
    u.skySat.value = LOOK.skySat;
    u.skyTint.value.set(...LOOK.skyTint);
    u.turbidity.value = LOOK.turbidity; u.rayleigh.value = LOOK.rayleigh;
    u.mieCoefficient.value = LOOK.mie; u.mieDirectionalG.value = LOOK.mieG;
  }
  // l'environnement (diffus + reflets) utilise un ciel désaturé et légèrement réchauffé :
  // le fond reste bleu franc, mais les ombres ne virent plus au bleu marine
  skyEnv.material.uniforms.skyScale.value = LOOK.skyScale * LOOK.envScale;
  skyEnv.material.uniforms.skySat.value = LOOK.envSat;
  skyEnv.material.uniforms.skyTint.value.set(...LOOK.envTint);
  scene.fog.density = LOOK.fog;
  // appoint hémisphérique et sol réfléchi dans l'environnement
  hemi.intensity = (0.05 + 0.13 * s.twilight + 0.22 * s.day) * LOOK.hemi;
  hemi.color.set(LOOK.hemiSky).lerp(new THREE.Color('#ffc59a'), (1 - s.day) * 0.6);
  hemi.groundColor.set('#5e5a4e');   // rebond du sol neutre : évite les ombres verdâtres
  const gi = (0.05 + 0.11 * s.day) * LOOK.ground;
  envGround.material.color.setRGB(0.38 * gi, 0.37 * gi, 0.3 * gi).lerp(s.color.clone().multiplyScalar(gi * 0.5), 0.3);
  // fenêtres plus présentes en soirée
  const dusk = 1 - THREE.MathUtils.smoothstep(s.elev, 4, 22), night = 1 - THREE.MathUtils.smoothstep(s.elev, -4, 5);
  if (M && M.interiorWarm && M.interiorWarm.emissive) {
    if (state.interiorBase === null) state.interiorBase = M.interiorWarm.emissiveIntensity;
    M.interiorWarm.emissiveIntensity = state.interiorBase * (1 + 0.9 * dusk + 1.2 * night);
  }
  setInteriorGain(1 + 0.35 * dusk + 0.6 * night);
  if (building.userData.onLight) building.userData.onLight(dusk, night);   // éclairage propre à la maquette (tour : bureaux allumés)
  if (neighbourMat) neighbourMat.color.setScalar(0.45 * THREE.MathUtils.smoothstep(night, 0.15, 1));   // voisins : s'allument au crépuscule
  // de jour, une pièce vue de la rue est bien plus sombre que la façade ensoleillée (rapport ~1:5 en photo) :
  // intérieurs simulés d'interiors.js atténués, et leur reflet de ciel uniforme réduit (le verre de façade
  // porte désormais les vrais reflets : arbres, rue, ciel)
  if (!state.daylightUni) { state.daylightUni = null; building.traverse((o) => { if (!state.daylightUni && o.userData && o.userData.daylight) state.daylightUni = o.userData.daylight; }); }
  const DLu = state.daylightUni;
  if (DLu) {
    if (DLu.uExpo) DLu.uExpo.value = THREE.MathUtils.lerp(1, OUT_LOOK.roomExpo, s.day);
    if (DLu.uRoomDayK) DLu.uRoomDayK.value = THREE.MathUtils.lerp(1, OUT_LOOK.roomDay, s.day);
    if (DLu.uRefl) DLu.uRefl.value = THREE.MathUtils.lerp(0.5, OUT_LOOK.refl, s.day);
  }
  // logements réels vus de dehors (lots.js) : même rapport de jour que les pièces simulées ; le soir, lampes allumées
  if (lots && lots.outdoor) {
    const lampK = Math.max(night, 0.55 * dusk);
    lots.outdoor.k.value.x = THREE.MathUtils.lerp(OUT_LOOK.night, OUT_LOOK.day, s.day);
    if (lots.outdoor.lmP) lots.outdoor.lmP.value.z = PARAMS.lmFull ? THREE.MathUtils.smoothstep(s.day, 0.35, 0.85) : 0;   // éclairage entièrement cuit : de jour seulement
    if (lots.outdoor.gi) lots.outdoor.gi.value = THREE.MathUtils.lerp(0.35, 1, s.day);   // la nuit, les lampes éclairent : lumière du ciel précalculée atténuée
    lots.outdoor.lamp.value.set(1, 0.78, 0.56).multiplyScalar(OUT_LOOK.fill * s.day + OUT_LOOK.lamp * lampK);
  }
  renderer.toneMappingExposure = (PARAMS.exposure ?? LOOK.exposure) * (1 + 0.12 * dusk + 0.25 * night);
  // hall du rez-de-chaussée (hall.js) : sa lumière propre est constante — on annule pour lui l'exposition et la
  // dominante de l'heure (réglées pour l'extérieur), sinon le hall devient gris-bleu la nuit
  if (lots && lots.hall) { const hv = lots.hall.value, nk = night; hv.x = HALL_LOOK.gain * (1 + HALL_LOOK.night * night) * HALL_LOOK.exp / renderer.toneMappingExposure; hv.y = HALL_LOOK.scene; hv.z = 1 + HALL_LOOK.r * nk; hv.w = 1 + HALL_LOOK.b * nk; }
  state.baseExposure = renderer.toneMappingExposure; state.baseHemi = hemi.intensity; state.baseSun = sun.intensity;
  if (finishPass) { const fu = finishPass.uniforms; fu.warm.value = LOOK.warm; fu.contrast.value = LOOK.contrast; fu.saturation.value = LOOK.sat; fu.greens.value = LOOK.greens; fu.lift.value = LOOK.lift; fu.skyPop.value = LOOK.skyPop; fu.shadeWB.value.set(...LOOK.shadeWB); }
  if (bloomPass) { bloomPass.strength = 0.07 + 0.3 * dusk; bloomPass.threshold = 0.95 - 0.35 * dusk; bloomPass.radius = 0.45; state.bloomBase = { s: bloomPass.strength, t: bloomPass.threshold }; }
  MIR.dirty = true;
  if (IN.ready && lots) lampGlow(Math.max(THREE.MathUtils.smoothstep(h, 18.75, 19.75), 1 - s.day));
  if (IN.ready && IN.k > 0) applyInterior();
  // arrière-plan : cubemap du ciel (peu coûteux)
  cubeCam.update(renderer, skyScene);
  renderer.shadowMap.needsUpdate = true;
  // environnement PMREM + couleur du brouillard : limité à ~4 mises à jour/s
  if (immediate) updateEnvironment();
  else scheduleEnv();
  invalidate(120);
}
let interiorUniforms = null;
function setInteriorGain(g) {
  if (!interiorUniforms) {
    interiorUniforms = [];
    building.traverse((o) => { if (o.isMesh && o.material && o.material.userData && o.material.userData.uniforms && o.material.userData.uniforms.uGain) interiorUniforms.push(o.material.userData.uniforms.uGain); });
  }
  for (const u of interiorUniforms) u.value = g;
}
function scheduleEnv() {
  envPending = true;
  const wait = IN.ready && IN.k > 0.5 ? 170 : Math.max(0, 260 - (performance.now() - lastEnvAt));
  clearTimeout(envTimer);
  envTimer = setTimeout(() => { if (envPending) updateEnvironment(); }, wait);
}
function updateEnvironment() {
  envPending = false;
  lastEnvAt = performance.now();
  hourDrag = false;
  if (IN.roomEnvLate) { IN.roomEnvLate = false; applyInterior(); }
  const rt = pmrem.fromScene(skyEnvScene, 0, 1, 3000);
  if (envRT) envRT.dispose();
  envRT = rt;
  scene.environment = rt.texture;
  updateGlassProbe();
  updateFogColor();
  invalidate(60);
}
// Sonde de reflets des vitrages : cube capturé depuis le cœur du bâtiment (bâtiment et logements masqués),
// donc arbres, rue, jardin et ciel réels au lieu d'un ciel uniforme ; mise à jour avec l'environnement.
let glassProbe = null;
// Rendus hors écran (sonde de verre, miroirs, G-buffer) : ils ne doivent jamais « consommer » une mise à jour
// des cartes d'ombre demandée pour l'image principale (shadowMap.autoUpdate = false). Sinon la carte est
// recalculée bâtiment masqué (sonde) ou jardin masqué (miroirs) et reste figée : taches de feuillage
// sur les murs des pièces aveugles, soleil qui traverse les dalles.
function withoutShadowPass(fn) {
  const sm = renderer.shadowMap, nu = sm.needsUpdate;
  sm.needsUpdate = false;
  try { return fn(); } finally { sm.needsUpdate = nu; }
}
function updateGlassProbe() {
  if (!M || !M.glass || !building || !landscape) return;
  try {
    if (!glassProbe) {
      const rtc = new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType });
      glassProbe = { rtc, cam: new THREE.CubeCamera(0.5, 900, rtc), env: null };
      glassProbe.cam.position.set((bounds.minX + bounds.maxX) / 2, MAQ.probeY, (bounds.minZ + bounds.maxZ) / 2);
      glassProbe.cam.updateMatrixWorld(true);
    }
    const hidden = [building, lots && lots.group, highlight, ...MIR.active].filter((o) => o && o.visible);
    const cut = hPlane ? hPlane.constant : null;
    if (hPlane) hPlane.constant = 1e4;           // arbres entiers, même pendant une coupe d'étage
    // fond = ciel d'environnement (désaturé, avec sol) plutôt que le bleu « carte postale » de l'arrière-plan
    const bg = scene.background; if (scene.environment) scene.background = scene.environment;
    for (const o of hidden) o.visible = false;
    withoutShadowPass(() => glassProbe.cam.update(renderer, scene));
    for (const o of hidden) o.visible = true;
    scene.background = bg;
    if (hPlane && cut != null) hPlane.constant = cut;
    const env = pmrem.fromCubemap(glassProbe.rtc.texture);
    if (glassProbe.env) glassProbe.env.dispose();
    glassProbe.env = env;
    M.glass.envMap = env.texture; M.glass.envMapIntensity = 1.3;   // verre à couche : reflets nets mais discrets de face
  } catch (e) { /* reflets du ciel seul */ }
}
// couleur du brouillard = horizon du ciel, à 90° du soleil (perspective atmosphérique cohérente avec le fond)
const fogPix = new Float32Array(8 * 8 * 4);
function updateFogColor() {
  const s = state.sun;
  const side = new THREE.Vector3(s.dir.z, 0, -s.dir.x).normalize();
  fogCam.position.set(0, 0, 0);
  fogCam.lookAt(side.x, 0.04, side.z);
  const prev = renderer.getRenderTarget();
  renderer.setRenderTarget(fogRT);
  renderer.render(skyScene, fogCam);
  renderer.setRenderTarget(prev);
  let r = 0, g = 0, b = 0;
  try {
    renderer.readRenderTargetPixels(fogRT, 0, 0, 8, 8, fogPix);
    for (let i = 0; i < 64; i++) { r += fogPix[i * 4]; g += fogPix[i * 4 + 1]; b += fogPix[i * 4 + 2]; }
    r /= 64; g /= 64; b /= 64;
  } catch (e) { r = 0.55; g = 0.65; b = 0.8; }
  if (!(r + g + b > 0) || !Number.isFinite(r + g + b)) { r = 0.55; g = 0.65; b = 0.8; }
  // horizon légèrement plus laiteux et un peu plus sombre que le ciel pour fondre les lointains
  const fc = new THREE.Color(r, g, b).multiplyScalar(0.92);
  // teinte chaude (poussière dorée de fin de journée) plutôt que gris-bleu
  fc.lerp(new THREE.Color(0.78, 0.72, 0.56).multiplyScalar((r + g + b) / 3 / 0.68), LOOK.fogWarm);
  scene.fog.color.copy(fc);
}

// Caméra d'ombre serrée sur le bâtiment, ses abords et les arbres proches
const _m4 = new THREE.Matrix4(), _v = new THREE.Vector3();
function fitShadowCamera(dir) {
  const b = new THREE.Box3(
    new THREE.Vector3(bounds.minX - 9, -0.5, bounds.minZ - 9),
    new THREE.Vector3(bounds.maxX + 9, bounds.height + 0.6, bounds.maxZ + 7),
  );
  const trees = (landscape && landscape.userData && landscape.userData.trees) || [];
  for (const t of trees) {
    const dx = Math.max(bounds.minX - t.x, 0, t.x - bounds.maxX), dz = Math.max(bounds.minZ - t.z, 0, t.z - bounds.maxZ);
    if (Math.hypot(dx, dz) < 13) {
      const r = t.radius || 3;
      b.expandByPoint(_v.set(t.x - r, 0, t.z - r)); b.expandByPoint(_v.set(t.x + r, t.height || 10, t.z + r));
    }
  }
  const cam = sun.shadow.camera;
  sun.updateMatrixWorld();
  _m4.lookAt(sun.position, sun.target.position, THREE.Object3D.DEFAULT_UP);
  _m4.setPosition(sun.position);
  const inv = _m4.clone().invert();
  const lb = new THREE.Box3();
  for (let i = 0; i < 8; i++) {
    _v.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).applyMatrix4(inv);
    lb.expandByPoint(_v);
  }
  cam.left = lb.min.x - 0.5; cam.right = lb.max.x + 0.5;
  cam.bottom = lb.min.y - 0.5; cam.top = lb.max.y + 0.5;
  cam.near = Math.max(0.5, -lb.max.z - 20); cam.far = -lb.min.z + 5;
  cam.updateProjectionMatrix();
}

/* ------------------------------------------------------------------ */
/* Navigation                                                           */
/* ------------------------------------------------------------------ */
function setupControls() {
  controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.07;
  controls.minDistance = 2.5;                    // assez près pour regarder à travers une fenêtre
  controls.zoomToCursor = true;                  // la molette rapproche de ce qui est visé, pas du centre
  controls.maxDistance = MAQ.maxDist;
  controls.maxPolarAngle = MAQ.maxPolar;          // légère contre-plongée possible (vues piétonnes) ; le sol reste borné à part
  controls.rotateSpeed = 0.6;
  controls.zoomSpeed = 0.9;
  controls.panSpeed = 0.8;
  controls.cursor.set((bounds.minX + bounds.maxX) / 2, MAQ.cursorY, (bounds.minZ + bounds.maxZ) / 2);
  controls.maxTargetRadius = MAQ.targetRadius;                 // limite du déplacement latéral (balcons et loggias compris)
  controls.autoRotateSpeed = 0.55;
  let freeTimer = 0;
  controls.addEventListener('change', () => {
    invalidate();
    if (!state.anim && !state.free && state.ready) { clearTimeout(freeTimer); freeTimer = setTimeout(checkFree, 250); }
  });
  controls.addEventListener('start', () => {
    ui.canvas.classList.add('drag');
    if (state.anim) state.anim = null;
    hideHint();
    state.userMoving = true;
  });
  controls.addEventListener('end', () => {
    ui.canvas.classList.remove('drag');
    state.userMoving = false;
    checkFree();
  });
}

function checkFree() {
  if (state.free || state.anim) return;
  const f = framing(VIEWS[state.view]);
  if (camera.position.distanceTo(f.pos) > 0.6 || controls.target.distanceTo(f.tgt) > 0.6) setFree(true);
}
function setFree(on) {
  state.free = on;
  if (on && cfg.floor != null) { ui.views.querySelectorAll('.vbtn').forEach((b) => b.setAttribute('aria-pressed', 'false')); return; }
  if (on) {
    ui.capN.textContent = UX2 ? 'Résidence' : `— / 0${VIEWS.length}`;
    ui.capT.textContent = UX2 ? 'Vue libre' : 'Navigation libre';
    ui.capD.textContent = UX2 ? EXT_HINT() : 'Choisissez une vignette pour revenir à un point de vue.';
    ui.views.querySelectorAll('.vbtn').forEach((b) => b.setAttribute('aria-pressed', 'false'));
  }
}

// nav.js ramène la focale à sa valeur d'orbite : l'angle voulu est obtenu par le zoom optique de la caméra
function withZoom(f) {
  const base = navFov || f.fov;
  f.zoom = Math.tan(base * DEG / 2) / Math.tan(f.fov * DEG / 2);
  f.fov = base;
  return f;
}
// adapte le cadrage d'une vue à l'aspect de l'écran (on conserve le champ horizontal de la référence)
const MAX_VFOV = 66;
function framing(v) {
  if (camera.aspect < 1 && v.portrait) {
    // pose dédiée au portrait (l'emprise complète obligerait à reculer derrière les arbres)
    const P = v.portrait, pos = new THREE.Vector3(...P.pos), tgt = new THREE.Vector3(...P.tgt);
    return withZoom({ pos, tgt, fov: P.fov });
  }
  const tgt = new THREE.Vector3(...v.tgt), pos = new THREE.Vector3(...v.pos);
  const aspect = camera.aspect;
  // en portrait on accepte de rogner les bords de la référence (le bâtiment en occupe le centre)
  const ra = (v.aspect || 4 / 3) * (aspect < 1 ? (v.crop || 0.8) : 1);
  let fov = v.fov, k = 1;
  if (aspect < ra) {
    const hHalf = Math.atan(Math.tan(v.fov * DEG / 2) * ra);
    let vHalf = Math.atan(Math.tan(hHalf) / aspect);
    const cap = MAX_VFOV * DEG / 2;
    if (vHalf > cap) { k = Math.tan(hHalf) / (Math.tan(cap) * aspect); vHalf = cap; }
    fov = vHalf * 2 / DEG;
  }
  if (PARAMS.ui) k *= aspect < 1 ? 1.04 : 1.14;   // laisse respirer le bâtiment entre la barre du haut et le dock
  if (k !== 1) pos.sub(tgt).multiplyScalar(k).add(tgt);
  if (aspect < 1) fitBuilding(pos, tgt, fov, aspect);
  if (pos.y < 1.6) pos.y = Math.max(pos.y, Math.min(1.6, v.pos[1]));   // reculer ne doit pas enterrer une vue basse
  avoidTrees(pos, tgt);
  if (aspect < 1) clearSight(pos, tgt);
  return withZoom({ pos, tgt, fov });
}

function goToView(i, { duration } = {}) {
  i = ((i % VIEWS.length) + VIEWS.length) % VIEWS.length;
  if (cfg.floor != null) setFloor(null, { fly: false });
  state.view = i;
  setFree(false);
  const v = VIEWS[i];
  const f = framing(v);
  const dur = flyTo(f, { duration });
  // interface
  ui.views.querySelectorAll('.vbtn').forEach((btn, k) => btn.setAttribute('aria-pressed', String(k === i)));
  const btn = ui.views.querySelectorAll('.vbtn')[i];
  if (btn && btn.scrollIntoView && ui.views.scrollWidth > ui.views.clientWidth) btn.scrollIntoView({ inline: 'center', block: 'nearest', behavior: REDUCED_MOTION ? 'auto' : 'smooth' });
  setCaption(UX2 ? 'Résidence' : `${String(i + 1).padStart(2, '0')} / ${String(VIEWS.length).padStart(2, '0')}`, v.t, v.d);
  invalidate(dur * 1000 + 300);
}

// Vol de la caméra vers une pose {pos, tgt, fov} (orbite) ; hors orbite, la navigation s'en charge
function flyTo(f, { duration } = {}) {
  if (nav && nav.mode !== 'orbit') {
    nav.setMode('orbit', { target: f.tgt.toArray(), position: f.pos.toArray() });
    camera.zoom = f.zoom || 1; camera.updateProjectionMatrix();
    return 1.6;
  }
  // cible dans les bornes de la boucle (0,5…16 m), pour arriver exactement où la caméra restera
  if (f.tgt.y < MAQ.targetY[0] || f.tgt.y > MAQ.targetY[1]) f = { ...f, tgt: f.tgt.clone().setY(THREE.MathUtils.clamp(f.tgt.y, MAQ.targetY[0], MAQ.targetY[1])) };
  controls.maxDistance = Math.max(MAQ.maxDist, f.pos.distanceTo(f.tgt) + 1);
  // durée selon l'amplitude du mouvement
  const a = new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target));
  const b = new THREE.Spherical().setFromVector3(f.pos.clone().sub(f.tgt));
  let dTheta = b.theta - a.theta; dTheta = Math.atan2(Math.sin(dTheta), Math.cos(dTheta));
  const amp = Math.abs(dTheta) + Math.abs(b.phi - a.phi) + Math.abs(Math.log(b.radius / a.radius)) + controls.target.distanceTo(f.tgt) * 0.04;
  const dur = duration !== undefined ? duration : REDUCED_MOTION ? 0 : THREE.MathUtils.clamp(0.9 + amp * 0.75, 1.1, 2.8);
  if (dur <= 0) {
    state.anim = null;
    camera.position.copy(f.pos); controls.target.copy(f.tgt); camera.fov = f.fov; camera.zoom = f.zoom || 1; camera.updateProjectionMatrix();
    controls.update();
  } else {
    const now = performance.now(), prev = state.anim;
    const an = { t0: now, dur: dur * 1000, fromT: controls.target.clone(), toT: f.tgt, a, b, dTheta, fovFrom: camera.fov, fovTo: f.fov, zFrom: camera.zoom, zTo: f.zoom || 1, vo: { x: cfg.vo.x, y: cfg.vo.y } };
    // nouveau trajet pendant un trajet (second clic) : on garde la vitesse courante au lieu de repartir de zéro
    if (prev && !REDUCED_MOTION) {
      const e1 = animEval(prev, now), e0 = animEval(prev, now - 6), v = {};
      for (const key of ANIM_KEYS) v[key] = (e1[key] - e0[key]) / 6;
      an.v = v;
    }
    state.anim = an;
  }
  invalidate(dur * 1000 + 300);
  return dur;
}
const EXT_HINT = () => (TOUCH ? 'Glissez pour tourner autour de la résidence, ou choisissez un logement.' : 'Glissez pour tourner autour de la résidence, ou choisissez un logement.');
function setCaption(n, t, d) {
  if (UX2 && /^—/.test(n || '')) n = 'Résidence';
  ui.capN.hidden = !n;
  ui.capN.textContent = n; ui.capT.textContent = t; ui.capD.textContent = d || '';
  ui.cap.classList.remove('swap'); void ui.cap.offsetWidth; ui.cap.classList.add('swap');
}

// recul minimal pour que les 8 coins de l'emprise tiennent dans la zone sûre (portrait : bandeau du haut et dock)
const _fitCam = new THREE.PerspectiveCamera();
function fitBuilding(pos, tgt, fov, aspect) {
  const corners = [];
  for (let i = 0; i < 8; i++) corners.push(new THREE.Vector3(i & 1 ? bounds.maxX : bounds.minX, i & 2 ? bounds.height : 0, i & 4 ? bounds.maxZ : bounds.minZ));
  const dir = pos.clone().sub(tgt), d0 = dir.length(); dir.normalize();
  _fitCam.fov = fov; _fitCam.aspect = aspect; _fitCam.near = 0.5; _fitCam.far = 2000; _fitCam.updateProjectionMatrix();
  const ok = (d) => {
    _fitCam.position.copy(tgt).addScaledVector(dir, d); _fitCam.lookAt(tgt); _fitCam.updateMatrixWorld();
    return corners.every((c) => { const p = c.clone().project(_fitCam); return p.z < 1 && Math.abs(p.x) < 0.9 && p.y < 0.5 && p.y > -0.62; });
  };
  let d = d0;
  for (let i = 0; i < 24 && !ok(d); i++) d *= 1.06;
  pos.copy(tgt).addScaledVector(dir, d);
}
// si une pose tombe dans un houppier (le paysage peut évoluer), on avance la caméra vers la cible
function avoidTrees(pos, tgt) {
  const trees = (landscape && landscape.userData && landscape.userData.trees) || [];
  const dir = tgt.clone().sub(pos);
  const len = dir.length();
  dir.normalize();
  const inside = (p) => trees.some((t) => {
    const h = t.height || 10, r = (t.radius || 3) * 1.15;
    const cy = h * 0.62, ry = h * 0.42;
    return ((p.x - t.x) ** 2 + (p.z - t.z) ** 2) / (r * r) + ((p.y - cy) ** 2) / (ry * ry) < 1;
  });
  for (let i = 0; i < 60 && inside(pos) && len - (i + 1) * 0.5 > 9; i++) pos.addScaledVector(dir, 0.5);
}
// portrait : la caméra a reculé ; si un houppier masque la façade, on s'élève un peu au-dessus
function clearSight(pos, tgt) {
  const trees = (landscape && landscape.userData && landscape.userData.trees) || [];
  const blocked = () => {
    for (let t = 0.05; t < 0.75; t += 0.05) {
      const q = _v.copy(pos).lerp(tgt, t);
      if (trees.some((T) => { const h = T.height || 10, r = (T.radius || 3) * 0.9; return ((q.x - T.x) ** 2 + (q.z - T.z) ** 2) / (r * r) + ((q.y - h * 0.62) / (h * 0.4)) ** 2 < 1; })) return true;
    }
    return false;
  };
  for (let i = 0; i < 16 && blocked(); i++) pos.y += 1;
}

const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const _sph = new THREE.Spherical();
// canaux du trajet caméra à l'instant now : aisance + terme de vitesse héritée v·t(1−t)²·durée (nul aux deux bouts,
// pente v au départ, pente nulle à l'arrivée)
const ANIM_KEYS = ['tx', 'ty', 'tz', 'lr', 'ph', 'th', 'fov', 'zm', 'vx', 'vy'];
function animEval(an, now) {
  const L = THREE.MathUtils.lerp, t = THREE.MathUtils.clamp((now - an.t0) / an.dur, 0, 1), k = ease(t);
  const o = {
    t, tx: L(an.fromT.x, an.toT.x, k), ty: L(an.fromT.y, an.toT.y, k), tz: L(an.fromT.z, an.toT.z, k),
    lr: L(Math.log(an.a.radius), Math.log(an.b.radius), k), ph: L(an.a.phi, an.b.phi, k), th: an.a.theta + an.dTheta * k,
    fov: L(an.fovFrom, an.fovTo, k), zm: L(an.zFrom ?? 1, an.zTo ?? 1, k),
    vx: an.vo ? L(an.vo.x, an.voT ? an.voT.x : cfg.vo.tx, k) : cfg.vo.x, vy: an.vo ? L(an.vo.y, an.voT ? an.voT.y : cfg.vo.ty, k) : cfg.vo.y,
  };
  if (an.v) { const g = t * (1 - t) * (1 - t) * an.dur; for (const key of ANIM_KEYS) o[key] += an.v[key] * g; }
  return o;
}
function stepAnim(now) {
  const an = state.anim;
  if (!an) return;
  if (an.vo) {
    if (!an.voT) an.voT = { x: cfg.vo.tx, y: cfg.vo.ty };
    else if (an.voT.x !== cfg.vo.tx || an.voT.y !== cfg.vo.ty) {
      // la cible du cadrage change en route (panneau, sortie vers l'extérieur) : relais à l'animation propre du
      // cadrage, vitesse conservée (sinon saut d'une image)
      const t = THREE.MathUtils.clamp((now - an.t0) / an.dur, 0, 1), dk = easeD(t) / an.dur;
      cfg.vo.an = { fx: cfg.vo.x, fy: cfg.vo.y, tx: cfg.vo.tx, ty: cfg.vo.ty, t0: now, dur: REDUCED_MOTION ? 1 : 900,
        v: { x: (an.voT.x - an.vo.x) * dk, y: (an.voT.y - an.vo.y) * dk } };
      an.vo = null;
    }
  }
  const o = animEval(an, now);
  controls.target.set(o.tx, o.ty, o.tz);
  _sph.radius = Math.exp(o.lr); _sph.phi = o.ph; _sph.theta = o.th;
  camera.position.copy(controls.target).add(_v.setFromSpherical(_sph));
  camera.fov = o.fov;
  camera.zoom = o.zm;
  // décalage du cadrage (panneaux) sur la même courbe que la caméra : il arrive avec elle, sans traîne
  if (an.vo) { cfg.vo.x = o.vx; cfg.vo.y = o.vy; applyViewOffset(); }
  else camera.updateProjectionMatrix();
  camera.lookAt(controls.target);
  if (o.t >= 1) state.anim = null;
  invalidate();
}

/* ------------------------------------------------------------------ */
/* Boucle de rendu (à la demande : rien n'est recalculé à l'arrêt)      */
/* ------------------------------------------------------------------ */
/* ------------------------------------------------------------------ */
/* Mouvement net : cadence régulière pendant les changements d'étage     */
/* Une image qui dépasse la période d'affichage (Retina 120 Hz : 8,3 ms) */
/* est présentée tantôt après 2, tantôt après 3 périodes : le trajet      */
/* saccade même à 50 i/s. Pendant le mouvement on vise donc une cadence   */
/* entière (1 image sur D) que le GPU tient avec de la marge, au besoin   */
/* en rendant à une définition un peu plus basse ; à l'arrivée, l'image   */
/* pleine définition apparaît en fondu enchaîné (aucun saut de netteté).  */
/* ------------------------------------------------------------------ */
const MOTION = {
  arm: false, phase: 'idle', div: 1, pr: 0, restPr: 0, anchor: 0, last: 0,
  vs: new Float32Array(48), vi: 0, vn: 0, hold: 0, ticks: 0, tailUntil: 0, vsync: 1000 / 60, cost: 0, costPr: 0,
  snap: null, snapOk: false, xfq: null,
};
function trackVsync(dt) {
  if (!(dt > 3 && dt < 60)) return;
  MOTION.vs[MOTION.vi] = dt; MOTION.vi = (MOTION.vi + 1) % MOTION.vs.length; MOTION.vn = Math.min(MOTION.vs.length, MOTION.vn + 1);
  if (MOTION.vn >= 12 && MOTION.vi % 8 === 0) {
    const a = Array.from(MOTION.vs.subarray(0, MOTION.vn)).sort((x, y) => x - y);
    MOTION.vsync = a[a.length >> 1];   // période d'affichage (médiane)
  }
}
// coût GPU d'une image (ms), mesuré une fois sous l'écran de chargement (rendu + lecture synchrone d'un pixel)
function measureFrameCost() {
  try {
    const gl = renderer.getContext(), px = new Uint8Array(4), a = [];
    const sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    for (let i = 0; i < 4; i++) { sync(); const t = performance.now(); composer.render(); sync(); a.push(performance.now() - t); }
    a.sort((x, y) => x - y);
    MOTION.cost = a[1]; MOTION.costPr = composer._pixelRatio || renderer.getPixelRatio();
  } catch (e) { MOTION.cost = 0; }
}
// coût estimé à la définition pr : ≈ 30 % fixe (géométrie, ombres) + 70 % proportionnel au nombre de pixels
const costAt = (pr) => MOTION.cost * (0.3 + 0.7 * (pr / MOTION.costPr) ** 2);
// Le mouvement est rendu avec EXACTEMENT le réglage du repos (même définition, mêmes effets) : rien ne change
// de netteté à l'arrêt. Seule la cadence s'adapte : une image sur D rappels rAF, D choisi pour que le GPU tienne
// chaque image avec de la marge (120 Hz → 60 i/s si possible, sinon 40). La qualité « auto » est choisie au
// chargement pour tenir 60 i/s (chooseAutoQuality).
const MOTION_BUDGET = 0.88;
function planMotion() {
  const q = QUALITY[state.quality], vs = Math.max(4, MOTION.vsync);
  MOTION.restPr = q.pr;
  let div = 1;
  if (MOTION.cost && !REDUCED_MOTION) div = Math.max(1, Math.min(state.quality === 'native' ? 5 : 4, Math.ceil(costAt(q.pr) / (MOTION_BUDGET * vs))));
  if (state.quality === 'native' && !REDUCED_MOTION) div = Math.max(div, Math.round(33.4 / vs));   // natif : changements d'étage à 30 i/s réguliers
  MOTION.div = div;
}
// Fondu enchaîné dans la chaîne de rendu (franchissement de dalle, sortie vers l'extérieur) : l'image affichée est
// copiée (copie GPU du tampon d'écran juste après son rendu), puis mélangée aux images suivantes selon une suite
// de coefficients, une valeur par image rendue (cadence régulière, indépendante du temps).
const XFadeShader = {
  uniforms: { tDiffuse: { value: null }, tSnap: { value: null }, mixK: { value: 0 } },
  vertexShader: /* glsl */`varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */`uniform sampler2D tDiffuse, tSnap; uniform float mixK; varying vec2 vUv;
    void main(){ vec4 a = texture2D(tDiffuse, vUv); gl_FragColor = vec4(mix(a.rgb, texture2D(tSnap, vUv).rgb, mixK), a.a); }`,
};
let xfadePass = null;
const _xfOrigin = new THREE.Vector2();
function snapFrame() {
  const W = renderer.domElement.width, H = renderer.domElement.height;
  if (!MOTION.snap || MOTION.snap.image.width !== W || MOTION.snap.image.height !== H) {
    if (MOTION.snap) MOTION.snap.dispose();
    MOTION.snap = new THREE.FramebufferTexture(W, H);
  }
  renderer.setRenderTarget(null);
  renderer.copyFramebufferToTexture(_xfOrigin, MOTION.snap);
  MOTION.snapOk = true; MOTION.snapFresh = true; Promise.resolve().then(() => { MOTION.snapFresh = false; });
}
// lance un fondu depuis l'image figée : ks = coefficients de l'image figée pour les prochaines images rendues
function startXFade(ks) {
  if (!xfadePass || !MOTION.snapOk) return;
  xfadePass.uniforms.tSnap.value = MOTION.snap;
  MOTION.xfq = ks.slice();
  MOTION.snapOk = false;   // une image figée ne sert qu'une fois
  invalidate();
}
function xfBeforeRender() {
  const q = MOTION.xfq;
  if (q && q.length) { xfadePass.uniforms.mixK.value = q[0]; xfadePass.enabled = true; }
  else if (xfadePass && xfadePass.enabled) xfadePass.enabled = false;
}
function xfAfterRender() {
  const q = MOTION.xfq;
  if (q && q.length) { q.shift(); invalidate(); if (!q.length) MOTION.xfq = null; }
}
function stopXFade() { if (xfadePass) xfadePass.enabled = false; MOTION.xfq = null; }
const XF_SLAB = [0.4];                                    // dalle franchie en pleine vitesse : 3 images
const XF_SLAB_STILL = [0.6, 0.3];               // dalle franchie caméra immobile (remontée)
const XF_STILL = [0.8, 0.6, 0.4, 0.2, 0.07];   // caméra immobile : ~80 ms
// appelé par setFloor() au départ d'un changement d'étage animé
function motionBegin() {
  if (REDUCED_MOTION || !composer) return;
  MOTION.tailUntil = 0;
  if (MOTION.phase === 'run') { MOTION.hold = 0; return; }
  MOTION.snapOk = MOTION.snapOk && MOTION.snapFresh;   // (image figée à l'instant par setFloor : gardée)   // déjà en mouvement : on continue (vitesse conservée)
  planMotion();
  MOTION.arm = true;
}
const motionActive = () => !!(state.anim || cfg.cut.anim || cfg.vo.an);
// Les premières images après un repos sont lentes (le GPU remonte en fréquence) : on en rend quelques-unes à la
// pose de départ avant de lancer l'horloge, pour que le trajet démarre sur une cadence déjà régulière.
const MOTION_HOLD = 1;
function motionPre(now) {
  if (MOTION.phase === 'run' && MOTION.hold > 0) {
    if (state.anim) state.anim.t0 = now;
    if (cfg.cut.anim) cfg.cut.anim.t0 = now;
    if (cfg.vo.an) cfg.vo.an.t0 = now;
  }
}
// faut-il sauter cette image pour tenir la cadence ? (trajet, puis 700 ms d'arrivée : fondus des étiquettes et teintes)
// balade / drone / regard : même cadence entière quand on rend en continu (marche, rotation). Le diviseur part
// de la période d'affichage (120 Hz → 1 image sur 2) et monte d'un cran si le GPU manque des images ; jamais de
// changement de réglage de rendu (image identique en mouvement et à l'arrêt).
const walkPacing = (now) => !!(nav && nav.mode !== 'orbit') && MOTION.phase === 'idle' && now - MOTION.last < (state.quality === 'native' ? 2.5 * (MOTION.walkMs || 1000 / 30) : 3.5 * MOTION.vsync);
function walkDivFor() {
  if (!MOTION.walkDiv) {
    // cadence de marche : la plus rapide qui tient le coût mesuré d'une image (40 i/s à 120 Hz en définition 1,25 ;
    // 30 i/s en définition native, une image sur quatre à 120 Hz, une sur deux à 60 Hz)
    const vs = Math.max(4, MOTION.vsync), base = MOTION.vsync < 11 ? 2 : 1;
    const need = MOTION.cost ? Math.ceil(costAt(QUALITY[state.quality].pr) / (MOTION_BUDGET * vs)) : base;
    const nat = state.quality === 'native' ? Math.round(33.4 / vs) : 1;   // natif : 30 i/s réguliers d'emblée (le coût des intérieurs dépasse celui mesuré au chargement)
    MOTION.walkDiv = Math.max(base, nat, Math.min(4, need));
  }
  return MOTION.walkDiv;
}
// verre dépoli de l'interface (backdrop-filter) : recalculé à chaque image tant que la scène bouge — pendant la
// marche, voile plus dense sans flou (même teinte perçue), rétabli 0,35 s après l'arrêt
let _uiMoving = false, _uiTimer = 0;
function walkMovingUI(moved) {
  if (!moved) return;
  if (!_uiMoving) { _uiMoving = true; document.body.classList.add('walk-moving'); }
  // au repos, plus aucune image n'est rendue : le retour du flou est minuté
  clearTimeout(_uiTimer);
  _uiTimer = setTimeout(() => { _uiMoving = false; document.body.classList.remove('walk-moving'); }, 350);
}
function trackWalkPacing(now) {
  if (!(nav && nav.mode !== 'orbit')) { MOTION.wLate = 0; MOTION.wN = 0; if (_uiMoving) { _uiMoving = false; document.body.classList.remove('walk-moving'); } return; }
  const dt = now - MOTION.last;
  if (state.quality === 'native') {   // natif : > 10 % d'images au-delà de la cible → cible plus lente (24 i/s)
    const ms = MOTION.walkMs || NATIVE_MS;
    // seules comptent les images où l'on marche (caméra en mouvement) : les à-coups du repos (chargement des
    // modèles, captures des sondes, textures) ne doivent pas faire tomber la cadence
    const moved = !_walkCam.equals(camera.matrixWorld); _walkCam.copy(camera.matrixWorld);
    walkMovingUI(moved);
    // repli 24 i/s non définitif : chaque nouvelle marche (après 1,2 s d'arrêt) repart à 30 i/s
    // (au repos, aucune image n'est rendue : le test se fait à la reprise du mouvement)
    if (moved) { if (MOTION.walkMs && now - (MOTION.wMoveAt || 0) > 1200) { MOTION.walkMs = 0; MOTION.wN = 0; MOTION.wLate = 0; } MOTION.wMoveAt = now; }
    // changement d'étage dans l'escalier (géométrie, modèles, panneau des étages) : 1,2 s non comptées
    if (now < (MOTION.graceUntil || 0)) return;
    if (!moved || !(dt < 2.5 * ms)) return;
    // retard franc seulement (au moins un créneau d'affichage manqué : > cible + 1,5 période), sur 60 images
    MOTION.wN = (MOTION.wN || 0) + 1; if (dt > ms + 1.5 * Math.max(4, MOTION.vsync)) MOTION.wLate = (MOTION.wLate || 0) + 1;
    if (MOTION.wN >= 60) { if (MOTION.wLate > 6 && ms < 41 && !MOTION.noFallback) MOTION.walkMs = 1000 / 24; MOTION.wN = 0; MOTION.wLate = 0; }
    return;
  }
  if (!(dt < 3.5 * MOTION.vsync)) return;   // reprise après un arrêt : pas un retard
  const div = walkDivFor();
  MOTION.wN = (MOTION.wN || 0) + 1;
  if (dt > (div + 0.5) * MOTION.vsync) MOTION.wLate = (MOTION.wLate || 0) + 1;
  if (MOTION.wN >= 40) {
    if (MOTION.wLate > 4 && div < (state.quality === 'native' ? 5 : 4)) MOTION.walkDiv = div + 1;   // natif : jusqu'à 24 i/s réguliers à 120 Hz   // > 10 % d'images en retard : cadence plus lente mais régulière
    MOTION.wN = 0; MOTION.wLate = 0;
  }
}
// définition native : cadence réglée sur le temps (30 i/s visés, 24 si ça ne tient pas), indépendante de l'estimation
// de la fréquence d'affichage — une image n'est rendue qu'une fois l'intervalle cible écoulé
const NATIVE_MS = 1000 / 30;
const _walkCam = new THREE.Matrix4();
function nativePaced(now, key) {
  const vs = Math.max(4, MOTION.vsync), ms = MOTION[key] || NATIVE_MS;
  return now - MOTION.last < ms - 0.5 * vs;
}
function motionSkip(now) {
  if (state.quality === 'native' && !REDUCED_MOTION) {
    if (walkPacing(now)) return nativePaced(now, 'walkMs');
    if (MOTION.phase === 'run' || now < MOTION.tailUntil) return nativePaced(now, 'animMs');
    return false;
  }
  if (walkPacing(now)) {
    const div = walkDivFor();
    if (div < 2) return false;
    MOTION.ticks++;
    if (now - MOTION.last > (div + 0.5) * MOTION.vsync) MOTION.ticks = 0;
    return MOTION.ticks % div !== 0;
  }
  const paced = MOTION.phase === 'run' || now < MOTION.tailUntil;
  if (!paced || MOTION.div < 2) return false;
  // on compte les rappels rAF (un par période d'affichage) : insensible à l'erreur d'estimation de la période
  MOTION.ticks++;
  if (now - MOTION.last > (MOTION.div + 0.5) * MOTION.vsync) MOTION.ticks = 0;   // retard : on se recale
  return MOTION.ticks % MOTION.div !== 0;
}
// après un rendu : machine d'états départ / mouvement / arrivée
function motionPost(now) {
  trackWalkPacing(now);
  MOTION.last = now;
  if (MOTION.arm) {
    MOTION.arm = false;
    if (!motionActive()) return;
    MOTION.phase = 'run'; MOTION.hold = MOTION_HOLD; MOTION.ticks = 0;
    return;
  }
  if (MOTION.phase !== 'run') return;
  if (MOTION.hold > 0) { MOTION.hold--; return; }
  if (!motionActive()) { MOTION.phase = 'idle'; MOTION.tailUntil = now + 700; return; }
  // franchissement de dalle imminent (à la prochaine image rendue) : on fige l'image actuelle pour le fondu
  const an = cfg.cut.anim;
  MOTION.snapOk = false;
  if (an && an.follow) {
    // (fenêtre de 2,5 images : une image en retard ne fait pas manquer la copie ; on recopie à chaque image)
    const next = now + 2.5 * MOTION.div * MOTION.vsync;
    if (shownFloorFor(cutAt(an, next)) !== an.shown || (an.endSwap && next >= an.t0 + an.dur)) snapFrame();
  }
}
// à appeler avant tout changement de taille ou de qualité
function motionAbort() {
  stopXFade();
  MOTION.walkDiv = 0; MOTION.walkMs = 0; MOTION.wN = 0; MOTION.wLate = 0;   // la cadence de balade se réévalue (taille, qualité)
  MOTION.arm = false; MOTION.phase = 'idle'; MOTION.tailUntil = 0;
}

function invalidate(ms = 0) {
  state.needsRender = true;
  if (ms) state.activeUntil = Math.max(state.activeUntil, performance.now() + ms);
}
let lastLoop = 0, liftTick = 0, loopRendered = false;
function loop(now) {
  requestAnimationFrame(loop);
  const dt = lastLoop ? Math.min(0.1, (now - lastLoop) / 1000) : 0.016;
  if (lastLoop && !loopRendered) trackVsync(now - lastLoop);   // intervalle après une image sans rendu = période d'affichage
  loopRendered = false;
  lastLoop = now;
  motionPre(now);
  const orbit = !nav || nav.mode === 'orbit';
  if (nav && nav.update(dt)) invalidate();
  if (lots && lots.update && lots.update(dt)) invalidate();
  if (stepInterior(dt)) invalidate();
  if (stepProbes(dt, now)) invalidate();
  stepMirrors();
  if (lots && lots.models) lots.models.tick(camera, now);
  outdoorTick(now);
  if (stepLeaves(dt)) invalidate();
  if (stepTraffic(dt)) invalidate();
  if (stepHallDoor(dt)) invalidate();
  const animating = !!state.anim;
  if (!animating && orbit) {
    controls.autoRotate = ui.rotate.getAttribute('aria-pressed') === 'true';
  } else controls.autoRotate = false;
  controls.update();            // amortissement (neutralisé par nav.js hors orbite)
  if (animating) { if (orbit) stepAnim(now); else state.anim = null; }
  // garde-fou : en vue d'ensemble, la caméra ne traverse pas les murs (dedans, on voyait la coque vide de l'immeuble) ;
  // elle est repoussée vers la façade la plus proche. Sans effet en coupe d'étage, en visite ou pendant une animation.
  if (orbit && !animating && MAQ.lots && cfg.floor == null && IN.k < 0.01 && bounds.floorMinX != null) {
    const p = camera.position, m = 0.7, x0 = bounds.floorMinX - m, x1 = bounds.floorMaxX + m, z0 = bounds.minZ - m, z1 = (bounds.socleMaxZ ?? bounds.maxZ) + m, top = 12.6;
    if (p.x > x0 && p.x < x1 && p.z > z0 && p.z < z1 && p.y < top) {
      const d = [p.x - x0, x1 - p.x, p.z - z0, z1 - p.z, (top - p.y) * 1.5], k = d.indexOf(Math.min(...d));
      if (k === 0) p.x = x0; else if (k === 1) p.x = x1; else if (k === 2) p.z = z0; else if (k === 3) p.z = z1; else p.y = top;
      camera.lookAt(controls.target); invalidate();
    }
  }
  // garde-fous : jamais sous le sol, cible raisonnable
  if (camera.position.y < 1.1) { camera.position.y = 1.1; if (orbit) camera.lookAt(controls.target); }
  stepCut(now);
  stepViewOffset(now);
  if (nav && nav.mode === 'walk' && (++liftTick % 10) === 0) updateLift();
  updateOutdoorWalk();
  if (cfg.pointer.dirty) updateHover();
  controls.target.y = THREE.MathUtils.clamp(controls.target.y, MAQ.targetY[0], MAQ.targetY[1]);
  if (controls.autoRotate) { invalidate(); if (!state.free) setFree(true); }
  // fondu de la mise en lumière d'étage
  if (Math.abs(state.levelDim - state.levelDimTarget) > 0.001) {
    state.levelDim += (state.levelDimTarget - state.levelDim) * 0.12;
    if (Math.abs(state.levelDim - state.levelDimTarget) < 0.002) state.levelDim = state.levelDimTarget;
    levelUniform.value.z = state.levelDim * 0.85;
    if (state.levelDim === 0) { levelUniform.value.x = -1e4; levelUniform.value.y = 1e4; }
    invalidate();
  }
  if (highlight) {
    const t = Math.min(1, (now - highlight.userData.born) / 650);
    const s = REDUCED_MOTION ? 1 : ease(t);
    if (highlight.scale.y !== s) { highlight.scale.y = Math.max(0.001, s); invalidate(); }
  }
  if (state.needsRender || now < state.activeUntil) {
    // cadence régulière pendant un changement d'étage : image sautée (scène, étiquettes et mini-carte restent
    // synchrones ; l'état est recalculé à l'heure de la prochaine image rendue)
    if (motionSkip(now)) return;
    xfBeforeRender();
    render();
    xfAfterRender();
    updateLabels();
    updateMinimap();
    measure(now);
    motionPost(now);
    loopRendered = true;
    state.needsRender = false;
  } else {
    state.lastFrame = 0;
  }
}
// Plan proche : 0,20 m dehors (précision de profondeur sur 1,6 km), 0,05 m en balade dans un logement.
// Les marges de collision intérieures (cloisons 0,22 m, meubles 0,12 m) sont plus petites que la demi-diagonale
// du plan proche à 0,20 m (≈ 0,32 m à 70°) : on voyait à travers cloisons, armoires et huisseries en les longeant.
// À 0,05 m la demi-diagonale tombe à ≈ 0,08 m ; au-delà de 20 m (vues par les baies) l'erreur de profondeur reste < 1 cm.
const NEAR_OUT = 0.2, NEAR_IN = 0.05;
function updateNearPlane() {
  const st = nav && nav.getState ? nav.getState() : null;
  // dans l'immeuble, rez-de-chaussée compris (garages, hall, caves) : plan proche court, sinon un mur longé de biais
  // était découpé et laissait voir la pièce voisine (distance de collision 0,22 m, plan proche 0,2 m)
  const p = camera.position, inB = st && st.mode === 'walk' && bounds && p.y < 14 && p.x > bounds.minX - 0.5 && p.x < bounds.maxX + 0.5 && p.z > bounds.minZ - 0.5 && p.z < (bounds.socleMaxZ ?? bounds.maxZ) + 0.5;
  let want = st && st.mode === 'walk' && (st.indoor || inB) ? NEAR_IN : NEAR_OUT;
  // grande maquette (ville autour) : en hauteur, plan proche reculé avec l'altitude pour garder la précision au loin
  if (MAQ.nearScale && !(st && st.mode === 'walk')) want = Math.round(THREE.MathUtils.clamp(camera.position.y * MAQ.nearScale, NEAR_OUT, 2) * 20) / 20;
  if (camera.near !== want) { camera.near = want; camera.updateProjectionMatrix(); }
}
// Rayon d'AO proportionnel à la distance : 1,4 m convient en vue d'ensemble,
// mais en gros plan sur une fenêtre il produit des taches granuleuses dans les pièces.
let aoRadius = 1.4;
let aoBlend = 1;
let aoThick = 2.0;
function updateAoRadius() {
  if (!gtaoPass || !controls) return;
  // hors orbite (balade, drone, regard), la cible des OrbitControls n'a plus de sens : on se règle sur le mode
  const mode = nav && nav.getState ? nav.getState().mode : 'orbit';
  const indoor = !!(nav && nav.getState && nav.getState().indoor);
  let r;
  if (mode === 'walk' || mode === 'look') r = THREE.MathUtils.lerp(0.35, IN_LOOK.aoRadius, IN.k);
  else if (mode === 'drone') r = 0.9;
  else r = THREE.MathUtils.clamp(camera.position.distanceTo(controls.target) * 0.06, 0.25, 1.4);
  if (Math.abs(r - aoRadius) > 0.02) { aoRadius = r; gtaoPass.updateGtaoMaterial({ radius: r }); }
  // épaisseur supposée des occultants : 2 m dehors (balcons, façades) ; 0,5 m dans les logements — avec 2 m, l'arête
  // d'un banc ou d'un lit devant le mur « occultait » la plinthe un pixel sur deux (liseré crénelé)
  const th = mode === 'walk' || mode === 'look' ? +THREE.MathUtils.lerp(2.0, 0.5, IN.k).toFixed(2) : 2.0;
  if (th !== aoThick) { aoThick = th; gtaoPass.updateGtaoMaterial({ thickness: th }); }
  // en intérieur (éclairage réel) : occlusion de contact plus courte, un peu atténuée
  const blend = indoor ? +THREE.MathUtils.lerp(1, IN_LOOK.ao, IN.k).toFixed(3) : 1;
  if (blend !== aoBlend) { aoBlend = blend; gtaoPass.blendIntensity = blend; }
}

/* ------------------------------------------------------------------ */
/* Éclairage intérieur (visite à pied)                                 */
/* - lumière du ciel : un projecteur ombré par baie du logement visité, */
/*   placé dehors et tourné vers la pièce (les murs bloquent, pas de    */
/*   fuite à travers les cloisons) ;                                    */
/* - environnement « pièce » (PMREM d'une boîte claire percée d'une     */
/*   fenêtre côté façade) pour le diffus et les reflets des matériaux   */
/*   d'intérieur, au lieu du ciel extérieur ;                           */
/* - lampes le soir : abat-jour et ampoules (M.lampShade, M.bulb) et    */
/*   spots de plafond deviennent de vraies sources ;                    */
/* - exposition, étalonnage, AO et biais d'ombre propres à l'intérieur. */
/* ------------------------------------------------------------------ */
const IN = {
  ready: false, k: 0, target: 0, lotId: null, floor: null, key: '',
  sky: [], lamps: [], downs: [], windows: null, lampPos: new Map(), envRT: null, envScene: null, envMats: null,
  mats: new Set(), lastCheck: 0, skyColor: new THREE.Color(), on: false, roomEnvKey: '',
};
const IN_LOOK = {
  // Calé le 24/11/2026 sur le rendu Blender de référence (outils/pano, même vue du séjour 201, mesures mur / parquet /
  // tapis) : exposition 2,5 → 1,3, cellule moins active, image moins chaude et plus contrastée.
  exposure: 0.941,      // × exposition extérieure (l'appareil s'expose pour la pièce) ; 1,3 × 1,05 / 1,45 depuis le calage de la façade
  sky: 4.0,             // luminance du ciel vue par les baies (passe 7 : murs plus clairs près des baies)
  sun: 1.45,            // soleil direct (identique : la tache au sol doit « brûler » légèrement)
  hemi: 0.106,          // part de l'hémisphérique conservée (sans ombre : fuit partout) ; 0,05 × 1,9 / 0,9 depuis le calage de la façade
  sunIn: 0.559,         // soleil vu de l'intérieur = 0,95 / 1,7 du soleil de façade (calage intérieur inchangé)
  env: 0.6,             // gain (passe 6 : la sonde par pièce apporte le rebond coloré) de l'environnement « pièce »
  lift: 0.0, contrast: 0.55, sat: 1.02, warm: 0.12, vignette: 0.2,   // passe 2 : moins plat (contraste, occlusion, taches de soleil, flaques des lampes)
  lamp: 3.2, down: 6.5,   // passe nuit : flaques maîtrisées (5 / 10 surexposaient l'hiver)  // lampes (cd) et spots de plafond (cd) en soirée
  ao: 0.8, aoRadius: 0.55,
  bounce: 0.8,          // rebond sol → plafond (× lumière de la baie)
  sunBounce: 1.05,       // rebond de la tache de soleil (chêne → murs et plafond voisins, chaud)
  skySoft: 0.45,        // taille de source des ombres de ciel (× petite dimension de la baie) ; 0 = PCF
  probe: 0.75,
  dusk: 0.45,           // heure bleue vue de l'intérieur à 19 h 30 (tons sombres refroidis, lampes chaudes)
          // rebond par pièce (sonde SH capturée au repos), en plus de l'environnement « pièce »
  nightOut: 0.9,       // extérieur vu des baies la nuit : bleu-noir (0 = inchangé)
  night: 0.42,          // fermeture de l'exposition la nuit (× (1 − night) dans le noir complet)
  meter: 0.8,           // part d'adaptation de la cellule (0 = exposition « modèle » seule, 1 = pleine)
  bloom: 0.13,          // halo des baies vues de l'intérieur
  key: 0.2,             // clé de la cellule (luminance moyenne visée après exposition)
};
// ombres de ciel PCSS : qualité haute seulement (moyenne et basse : PCF de three, moins coûteux)
const softShadowsOn = () => IN_LOOK.skySoft > 0 && state.quality === 'high';
try { if (URLP.has('inlook')) Object.assign(IN_LOOK, JSON.parse(URLP.get('inlook'))); } catch (e) { /* défaut */ }
const N_SKY = 5, N_LAMP = 4, N_DOWN = 4;
const N_SOFT = 2;   // ombres de ciel PCSS sur les deux plus grandes baies (les autres : PCF, budget ≈ +2 ms)

function setupInteriorLighting() {
  const mk = (L) => { L.visible = false; scene.add(L); if (L.target) scene.add(L.target); return L; };
  for (let i = 0; i < N_SKY; i++) {
    const L = mk(new THREE.SpotLight(0xdfe8f4, 0, 0, 0.9, 0.85, 2));
    L.castShadow = true;
    L.shadow.mapSize.set(512, 512);
    L.shadow.bias = -0.0006; L.shadow.normalBias = 0.02;
    L.shadow.camera.near = 0.3; L.shadow.camera.far = 16;
    L.shadow.autoUpdate = true;
    IN.sky.push(L);
  }
  // rebond du sol éclairé par chaque baie : projecteur sans ombre posé au sol, tourné vers le plafond
  IN.bounce = [];
  for (let i = 0; i < N_SKY; i++) IN.bounce.push(mk(new THREE.SpotLight(0xfff1e0, 0, 5, 1.25, 1, 2)));
  for (let i = 0; i < N_LAMP; i++) IN.lamps.push(mk(new THREE.PointLight(0xffcf9c, 0, 4.5, 2)));
  for (let i = 0; i < N_DOWN; i++) IN.downs.push(mk(new THREE.SpotLight(0xffdbb0, 0, 4.5, 0.85, 0.9, 2)));
  // sonde de lumière (harmoniques sphériques) : rebond coloré par les murs et le sol de la pièce occupée ; présente
  // dès le démarrage (les programmes sont compilés avec USE_LIGHT_PROBES), intensité nulle hors des logements
  IN.probe = new THREE.LightProbe(); IN.probe.intensity = 0; scene.add(IN.probe);
  IN.probeCur = new THREE.SphericalHarmonics3(); IN.probeMap = new Map(); IN.probeLast = new Map(); IN.probeFade = 0;
  // les vitrages ne portent pas d'ombre : le soleil entre par les baies (et éclaire les coupes)
  scene.traverse((o) => { if (o.isMesh && o.material && (o.material === M.glass || /:glass$/.test(o.name || ''))) o.castShadow = false; });
  // environnement « pièce »
  const es = new THREE.Scene();
  const box = new THREE.Mesh(new THREE.BoxGeometry(7, 2.7, 7), [0, 1, 2, 3, 4, 5].map(() => new THREE.MeshBasicMaterial({ side: THREE.BackSide })));
  const win = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 2.1), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  const win2 = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 1.4), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  const patch = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 1.6), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  es.add(box, win, win2, patch);
  IN.envScene = { scene: es, box, win, win2, patch };
  IN.ready = true;
}

// Vitrages du bâtiment regroupés en baies (rectangles verticaux alignés sur x ou z)
function findWindows() {
  if (IN.windows) return IN.windows;
  const rects = [];
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
  building.updateMatrixWorld(true);
  building.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh || !(o.material === M.glass || /:glass$/.test(o.name || ''))) return;
    const pos = o.geometry.attributes.position, idx = o.geometry.index, cnt = idx ? idx.count : pos.count;
    for (let t = 0; t + 2 < cnt; t += 3) {
      const ia = idx ? idx.getX(t) : t, ib = idx ? idx.getX(t + 1) : t + 1, ic = idx ? idx.getX(t + 2) : t + 2;
      a.fromBufferAttribute(pos, ia).applyMatrix4(o.matrixWorld); b.fromBufferAttribute(pos, ib).applyMatrix4(o.matrixWorld); c.fromBufferAttribute(pos, ic).applyMatrix4(o.matrixWorld);
      n.crossVectors(e1.subVectors(b, a), e2.subVectors(c, a));
      const ax = Math.abs(n.x), az = Math.abs(n.z), ay = Math.abs(n.y);
      if (ay > Math.max(ax, az)) continue;
      const axis = ax > az ? 'x' : 'z', h = axis === 'x' ? 'z' : 'x';
      const r = { axis, p: (a[axis] + b[axis] + c[axis]) / 3, u0: Math.min(a[h], b[h], c[h]), u1: Math.max(a[h], b[h], c[h]), y0: Math.min(a.y, b.y, c.y), y1: Math.max(a.y, b.y, c.y) };
      if (r.u1 - r.u0 < 0.12 || r.y1 - r.y0 < 0.3) continue;
      rects.push(r);
    }
  });
  // fusion (meneaux, vantaux) : même plan à 12 cm près, rectangles jointifs à 15 cm près
  let merged = true;
  while (merged) {
    merged = false;
    for (let i = 0; i < rects.length && !merged; i++) for (let j = i + 1; j < rects.length; j++) {
      const p = rects[i], q = rects[j];
      if (p.axis !== q.axis || Math.abs(p.p - q.p) > 0.12) continue;
      if (p.u0 > q.u1 + 0.15 || q.u0 > p.u1 + 0.15 || p.y0 > q.y1 + 0.15 || q.y0 > p.y1 + 0.15) continue;
      p.u0 = Math.min(p.u0, q.u0); p.u1 = Math.max(p.u1, q.u1); p.y0 = Math.min(p.y0, q.y0); p.y1 = Math.max(p.y1, q.y1); p.p = (p.p + q.p) / 2;
      rects.splice(j, 1); merged = true; break;
    }
  }
  IN.windows = rects.map((r) => ({ ...r, w: r.u1 - r.u0, h: r.y1 - r.y0, cu: (r.u0 + r.u1) / 2, cy: (r.y0 + r.y1) / 2 }));
  return IN.windows;
}
function pointInPoly(P, x, z) {
  let ins = false;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
    const [xi, zi] = P[i], [xj, zj] = P[j];
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) ins = !ins;
  }
  return ins;
}
function roomsOfFloor(k) {
  const out = [];
  for (const L0 of allLots()) {
    const L = lotData(L0.id);
    if (!L || L.level !== k) continue;
    for (const r of L.rooms || []) if (Array.isArray(r.poly)) out.push({ lot: String(L.id), name: r.name, poly: r.poly });
  }
  // parties communes (paliers, cage d'escalier) : éclairage intérieur comme un logement
  if (lots && lots.commonRooms) for (const r of lots.commonRooms(k)) out.push({ lot: 'commun:' + k, name: r.name, poly: r.poly });
  return out;
}
// lot (et pièce) contenant la caméra, sur l'étage visité
function interiorAt(x, z, k) {
  for (const r of roomsOfFloor(k)) if (pointInPoly(r.poly, x, z)) return r;
  return null;
}
// centres des objets d'un matériau donné dans les maillages de l'étage (groupés par proximité)
function clusterCenters(test, k, cell = 0.35) {
  const out = [], seen = new Map(), v = new THREE.Vector3(), fy = lots.floorY(k);
  lots.group.updateMatrixWorld(true);
  lots.group.traverse((o) => {
    if (!o.isMesh || !o.geometry || !o.geometry.attributes.position) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    if (!mats.some(test) && !test(null, o)) return;
    const pos = o.geometry.attributes.position;
    const im = o.isInstancedMesh ? o.count : 0;
    const add = (p) => {
      if (p.y < fy - 0.1 || p.y > fy + 3.2) return;
      const key = `${Math.floor(p.x / cell)},${Math.floor(p.y / cell)},${Math.floor(p.z / cell)}`;
      let c = seen.get(key);
      if (!c) { c = { x: 0, y: 0, z: 0, n: 0, minY: 1e9, maxY: -1e9 }; seen.set(key, c); }
      c.x += p.x; c.y += p.y; c.z += p.z; c.n++; c.minY = Math.min(c.minY, p.y); c.maxY = Math.max(c.maxY, p.y);
    };
    const step = Math.max(1, Math.floor(pos.count / 6000));
    if (im) {
      const m4 = new THREE.Matrix4();
      for (let i = 0; i < im; i++) { o.getMatrixAt(i, m4); m4.premultiply(o.matrixWorld); for (let j = 0; j < pos.count; j += Math.max(1, Math.floor(pos.count / 40))) add(v.fromBufferAttribute(pos, j).applyMatrix4(m4)); }
    } else for (let j = 0; j < pos.count; j += step) add(v.fromBufferAttribute(pos, j).applyMatrix4(o.matrixWorld));
  });
  // fusion des cellules voisines
  const cells = [...seen.values()];
  const used = new Set();
  for (let i = 0; i < cells.length; i++) {
    if (used.has(i)) continue;
    const g = { x: 0, y: 0, z: 0, n: 0, minY: 1e9, maxY: -1e9 }, stack = [i]; used.add(i);
    while (stack.length) {
      const c = cells[stack.pop()];
      g.x += c.x; g.y += c.y; g.z += c.z; g.n += c.n; g.minY = Math.min(g.minY, c.minY); g.maxY = Math.max(g.maxY, c.maxY);
      const cx = c.x / c.n, cy = c.y / c.n, cz = c.z / c.n;
      for (let j = 0; j < cells.length; j++) {
        if (used.has(j)) continue;
        const d = cells[j];
        if (Math.abs(d.x / d.n - cx) < cell * 1.6 && Math.abs(d.y / d.n - cy) < cell * 1.6 && Math.abs(d.z / d.n - cz) < cell * 1.6) { used.add(j); stack.push(j); }
      }
    }
    out.push({ x: g.x / g.n, y: g.y / g.n, z: g.z / g.n, minY: g.minY, maxY: g.maxY });
  }
  return out;
}
function lampsOfFloor(k) {
  if (IN.lampPos.has(k)) return IN.lampPos.get(k);
  const isLamp = (m) => !!m && (m === M.lampShade || m === M.bulb || (m.userData && (m.userData.lamp || m.userData.lampShade || m.userData.bulb)) || /shade|bulb/i.test(m.name || ''));
  const isSpot = (m, o) => (!!m && /spot/i.test(m.name || '')) || (!!o && /:walk:spot$/.test(o.name || ''));
  let lamps = [], spots = [];
  try { lamps = clusterCenters(isLamp, k, 0.3); spots = clusterCenters((m, o) => isSpot(m, o), k, 0.25); } catch (e) { /* pas de lampes */ }
  const fy = lots.floorY(k);
  // une ampoule au plafond (suspension) se comporte comme un spot ; un abat-jour bas comme une lampe
  const r = { lamps: lamps.filter((l) => l.y < fy + 2.3), downs: spots.concat(lamps.filter((l) => l.y >= fy + 2.3)) };
  IN.lampPos.set(k, r);
  return r;
}
// matériaux propres aux intérieurs visités (non partagés avec l'extérieur) : environnement « pièce »
function interiorMaterials() {
  if (IN.envMats) return IN.envMats;
  const inside = new Set(), outside = new Set();
  const collect = (root, set) => root.traverse((o) => { if (o.isMesh) for (const m of Array.isArray(o.material) ? o.material : [o.material]) if (m && !m.isShaderMaterial && 'envMap' in m) set.add(m); });
  collect(lots.group, inside);
  // plafonds de visite : lots.js y bake une occlusion uniforme de 0,78 (bord haut) qui les grise ;
  // l'occlusion réelle vient désormais de la GTAO et des ombres → on la compense sur le matériau
  lots.group.traverse((o) => { if (o.isMesh && /:walk:ceil$/.test(o.name || '') && o.material && !o.material.userData.ceilFix) { o.material.userData.ceilFix = true; o.material.color.multiplyScalar(1.22); } });
  // plafonds en léger recul de profondeur : leur rive, posée à 1 mm derrière le nu des murs voisins, perçait en liseré
  // d'un pixel vue en rasante (cage d'escalier : arêtes des paliers voisins sur les parois)
  lots.group.traverse((o) => { if (o.isMesh && /:walk:ceil$/.test(o.name || '') && o.material && !o.material.polygonOffset) { o.material.polygonOffset = true; o.material.polygonOffsetFactor = 1; o.material.polygonOffsetUnits = 4; } });
  // voilages et objets translucides : pas d'ombre portée (le soleil filtre à travers)
  lots.group.traverse((o) => { if (o.isMesh && o.castShadow) { const m = Array.isArray(o.material) ? o.material[0] : o.material; if (m && m.transparent && m.opacity < 0.95) o.castShadow = false; } });
  collect(building, outside); collect(landscape, outside);
  IN.envMats = [...inside].filter((m) => !outside.has(m) && !(m.transparent && m.opacity < 0.5 && m !== M.glassClear));
  return IN.envMats;
}
function updateRoomEnv(outDir, s) {
  const E = IN.envScene; if (!E) return;
  const day = s.day, tw = s.twilight;
  const sky = IN.skyColor;
  // radiances (unités de la scène) : murs éclairés par la baie, sol chêne, fenêtre lumineuse
  // tache de soleil dans la pièce : le rebond éclaircit toute la pièce
  const sd = new THREE.Vector3(s.dir.x, 0, s.dir.z).normalize();
  const facing = Math.max(0, sd.dot(outDir)) * THREE.MathUtils.smoothstep(s.elev, 2, 12);
  const amb = (0.03 + 0.2 * day + 0.1 * facing * day) * IN_LOOK.env;
  const wall = new THREE.Color('#e9e7e2').multiplyScalar(amb), ceil = new THREE.Color('#f3f2ee').multiplyScalar(amb * 0.75);
  // sol éclairé par les baies : rebond vers le plafond et le bas des murs, teinté par le chêne
  // (plus chaud quand la tache de soleil est au sol) — c'est le « color bleeding » du parquet
  const floor = new THREE.Color('#c4b9ab').lerp(new THREE.Color('#cfae86'), 0.2 + 0.3 * facing * day).multiplyScalar(amb * 1.7);
  const mats = E.box.material; // +x, -x, +y, -y, +z, -z
  for (const i of [0, 1, 4, 5]) mats[i].color.copy(wall);
  // le mur qui fait face à la baie est le plus lumineux de la pièce (il reçoit le ciel en direct) ;
  // le mur de la baie, lui, ne voit que la pièce : un mur du fond plus clair débouche les trumeaux
  const ix = Math.abs(outDir.x) > Math.abs(outDir.z), wi = ix ? (outDir.x > 0 ? 0 : 1) : (outDir.z > 0 ? 4 : 5), oi = wi ^ 1;
  mats[oi].color.copy(wall).multiplyScalar(1.45);
  mats[wi].color.copy(wall).multiplyScalar(0.8);
  mats[2].color.copy(ceil); mats[3].color.copy(floor);
  const winL = (0.3 + 2.4 * day + 0.3 * tw) * IN_LOOK.env;
  E.win.material.color.copy(sky).multiplyScalar(winL);
  E.win2.material.color.copy(sky).multiplyScalar(winL * 0.8);
  E.patch.material.color.copy(s.color).lerp(new THREE.Color(1, 1, 1), 0.4).multiplyScalar(0.6 * facing * day * IN_LOOK.env);
  E.patch.visible = facing > 0.02;
  // orientation : fenêtre principale dans la direction de la façade du séjour, une seconde sur un côté
  const ang = Math.atan2(outDir.x, outDir.z);
  // la caméra du PMREM est à l'origine : boîte centrée (sol à −1,35 m, plafond à +1,35 m)
  E.win.position.set(Math.sin(ang) * 3.49, -0.05, Math.cos(ang) * 3.49); E.win.lookAt(0, -0.05, 0);
  E.win2.position.set(Math.cos(ang) * 3.49, 0.0, -Math.sin(ang) * 3.49); E.win2.lookAt(0, 0.0, 0);
  E.patch.position.set(Math.sin(ang) * 1.4, -1.34, Math.cos(ang) * 1.4); E.patch.rotation.set(-Math.PI / 2, 0, ang);
  const rt = withoutShadowPass(() => pmrem.fromScene(E.scene, 0.02, 0.05, 20));
  if (IN.envRT) IN.envRT.dispose();
  IN.envRT = rt;
}

// baies du logement : un projecteur ombré par baie (les plus grandes d'abord)
function assignSkyLights(lotId, k) {
  const rooms = roomsOfFloor(k).filter((r) => r.lot === lotId);
  const fy = lots.floorY(k), wins = findWindows().filter((w) => w.cy > fy + 0.3 && w.cy < fy + 2.9);
  const picked = [];
  for (const w of wins) {
    // côté intérieur = celui qui tombe dans une pièce du logement
    let inDir = 0, room = null;
    for (const sg of [1, -1]) {
      const px = w.axis === 'x' ? w.p + sg * 0.45 : w.cu, pz = w.axis === 'z' ? w.p + sg * 0.45 : w.cu;
      const r = rooms.find((rr) => pointInPoly(rr.poly, px, pz));
      if (r) { inDir = sg; room = r; break; }
    }
    if (!inDir) continue;
    picked.push({ ...w, inDir, room, area: w.w * w.h });
  }
  picked.sort((p, q) => q.area - p.area);
  const s = state.sun, main = picked[0];
  const outDir = main ? (main.axis === 'x' ? new THREE.Vector3(-main.inDir, 0, 0) : new THREE.Vector3(0, 0, -main.inDir)) : new THREE.Vector3(0, 0, 1);
  IN.outDir = outDir; IN.lotOutDir = outDir.clone();
  IN.skyWins = picked.slice(0, N_SKY);
  IN.sky.forEach((L, i) => {
    const w = IN.skyWins[i];
    L.userData.win = w || null;
    if (!w) { L.intensity = 0; L.position.set(0, -500, 0); L.target.position.set(0, -501, 0); L.target.updateMatrixWorld(); return; }
    const n = w.axis === 'x' ? new THREE.Vector3(w.inDir, 0, 0) : new THREE.Vector3(0, 0, w.inDir);
    const c = w.axis === 'x' ? new THREE.Vector3(w.p, w.cy, w.cu) : new THREE.Vector3(w.cu, w.cy, w.p);
    const half = 0.5 * Math.hypot(w.w, w.h), d = Math.max(0.9, 0.62 * Math.max(w.w, w.h));
    // axe horizontal, plan proche juste derrière le vitrage : les menuiseries ne portent pas d'ombre
    // « de ciel » (qui serait trop nette pour une source aussi étendue) ; les murs, eux, arrêtent la lumière
    // source à hauteur de linteau : le ciel éclaire vers le bas, jamais le plafond en direct
    // (au ras du plafond : le plafond ne reçoit que des rayons rasants, il est éclairé par le rebond)
    L.position.copy(c).addScaledVector(n, -d); L.position.y = Math.max(w.y1 + 0.08, fy + (lots.walkCeilingY ? lots.walkCeilingY(k) - fy : 2.5) - 0.03);
    L.target.position.copy(L.position).addScaledVector(n, 4);
    L.target.updateMatrixWorld();
    L.angle = Math.min(1.3, Math.atan(half / d) + 0.3);
    L.penumbra = 0.9;
    const near = Math.round((d + 0.09) * 100) / 100;
    L.shadow.camera.near = near; L.shadow.camera.far = near + 14;
    L.shadow.camera.updateProjectionMatrix();
    // ombre douce (PCSS) : taille de source ≈ ouverture utile de la baie, exprimée en UV de la carte
    const Ls = IN_LOOK.skySoft * Math.min(w.w, w.h);
    L.userData.softCode = 1000 + 10 * THREE.MathUtils.clamp(Math.round(100 * Ls / (2 * Math.tan(L.angle))), 1, 99) + near;
    L.shadow.radius = softShadowsOn() && i < N_SOFT ? L.userData.softCode : 1;
    L.userData.n = n; L.userData.d = d;
    const Bn = IN.bounce[i];
    Bn.position.copy(c).addScaledVector(n, 1.1); Bn.position.y = fy + 0.15;
    Bn.target.position.copy(Bn.position).addScaledVector(n, 1.2); Bn.target.position.y = fy + 3;
    Bn.target.updateMatrixWorld();
    // cage d'escalier : pas de sol devant la baie (volées, trémie) — posé là, le rebond collait au mur d'échiffre
    // (tache surexposée de ~60 cm). Remplacé par un éclairage zénithal doux : source au centre de la cage, sous le
    // fond de cage (≥ 1,1 m de chaque paroi), tournée vers le bas ; les parois sont lavées en rasant, sans point chaud
    Bn.userData.cage = false;
    const S = lots.stair;
    if (S && w.room && /Escalier/.test(w.room.name || '')) {
      const cx = (S.xW + S.xE) / 2;
      // rebond du palier d'étage (R+3 : du palier du débouché, sous le plafond bas de l'édicule), cône serré
      // incliné vers le centre de la cage : plafonds et sous-faces des volées éclairés, parois en rasant
      const yh = (k >= 3 ? lots.floorY(4) : fy) + 0.15, zh = (S.nS + S.zl) / 2;
      Bn.position.set(cx, yh, zh + 0.1); Bn.target.position.set(cx, yh + 3, zh + 0.6);
      Bn.target.updateMatrixWorld(); Bn.userData.cage = true;
    }
    Bn.userData.base = { pos: Bn.position.clone(), tgt: Bn.target.position.clone() };
    Bn.userData.c = c; Bn.userData.fy = fy;
  });
  IN.bounce.forEach((Bn, i) => { if (!IN.skyWins[i]) { Bn.userData.base = null; Bn.position.set(0, -500, 0); Bn.target.position.set(0, -501, 0); Bn.target.updateMatrixWorld(); } });
  IN.sunKey = '';
  // lampes du logement
  const lp = lampsOfFloor(k);
  const inLot = (p) => rooms.some((r) => pointInPoly(r.poly, p.x, p.z));
  IN.lampList = lp.lamps.filter(inLot);
  IN.downList = lp.downs.filter((p) => inLot(p) && p.y > fy + 2.2);
}
// Tache de soleil de chaque baie : centre au sol et part du vitrage réellement ensoleillée
// (rayons vers le soleil lancés contre le bâtiment : balcons, débords et refends masquent).
// Calculé seulement quand l'heure ou le logement change.
// Masques du soleil : gros œuvre seulement (façades, balcons, toiture, rez-de-chaussée), triangles en repère monde
// relevés une fois. Le lancer de rayons de three parcourait à chaque rayon tous les maillages du bâtiment
// (mobilier et pièces simulées compris) : ~17 ms par rayon, soit plus d'une demi-seconde par changement d'heure.
let sunOcc = null;
function sunOccluders() {
  if (sunOcc) return sunOcc;
  const out = [], v = new THREE.Vector3();
  building.updateMatrixWorld(true);
  building.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh || !o.geometry || !o.geometry.attributes.position) return;
    const m = o.material, nm = o.name || '';
    if (!m || Array.isArray(m) || m.transparent || m === M.glass) return;
    if (/^(interieurs|mobilier|canopee_|models)/.test(nm)) return;
    const pa = o.geometry.attributes.position, ix = o.geometry.index, n = ix ? ix.count : pa.count;
    for (let i = 0; i < n; i++) { v.fromBufferAttribute(pa, ix ? ix.getX(i) : i).applyMatrix4(o.matrixWorld); out.push(v.x, v.y, v.z); }
  });
  sunOcc = new Float32Array(out);
  return sunOcc;
}
// vrai si le segment o + t·d (0 < t < far) touche un masque (Möller–Trumbore, sans tri : la première touche suffit)
function sunBlocked(o, d, far) {
  const T = sunOccluders(), ox = o.x, oy = o.y, oz = o.z, dx = d.x, dy = d.y, dz = d.z;
  for (let i = 0; i < T.length; i += 9) {
    const ax = T[i], ay = T[i + 1], az = T[i + 2];
    const e1x = T[i + 3] - ax, e1y = T[i + 4] - ay, e1z = T[i + 5] - az, e2x = T[i + 6] - ax, e2y = T[i + 7] - ay, e2z = T[i + 8] - az;
    const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
    const det = e1x * px + e1y * py + e1z * pz;
    if (det > -1e-9 && det < 1e-9) continue;
    const inv = 1 / det, tx = ox - ax, ty = oy - ay, tz = oz - az;
    const u = (tx * px + ty * py + tz * pz) * inv; if (u < 0 || u > 1) continue;
    const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
    const w = (dx * qx + dy * qy + dz * qz) * inv; if (w < 0 || u + w > 1) continue;
    const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
    if (t > 1e-4 && t < far) return true;
  }
  return false;
}
function sunPatches() {
  const s = state.sun; if (!s) return;
  const key = `${IN.lotId}|${IN.floor}|${state.hour.toFixed(2)}|${state.season}`;
  if (key === IN.sunKey) return;
  IN.sunKey = key;
  const dir = s.dir.clone().normalize(), up = dir.y > 0.03 && s.day > 0.05;
  IN.bounce.forEach((Bn, i) => {
    const L = IN.sky[i], w = L && L.userData.win, b = Bn.userData.base;
    Bn.userData.sun = 0;
    if (!w || !b || !up || Bn.userData.cage) return;   // cage : pas de tache de soleil au sol (volées)
    const outN = L.userData.n.clone().negate(), cosI = outN.dot(dir);
    if (cosI < 0.03) return;
    const c = Bn.userData.c, fy = Bn.userData.fy;
    // visibilité du soleil : 5 points du vitrage
    const hor = w.axis === 'x' ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0);
    let vis = 0;
    for (const [a, h] of [[0, 0], [-0.35, -0.35], [0.35, -0.35], [-0.35, 0.35], [0.35, 0.35]]) {
      const o = c.clone().addScaledVector(hor, a * w.w).add(new THREE.Vector3(0, h * w.h, 0)).addScaledVector(outN, 0.12);
      if (!sunBlocked(o, dir, 40)) vis += 0.2;
    }
    if (vis <= 0) return;
    // centre de la tache au sol (le rayon descend de la baie vers l'intérieur), limité à 4 m de la baie
    let t = Math.min((c.y - fy) / Math.max(dir.y, 0.05), 4 / Math.max(0.05, Math.hypot(dir.x, dir.z)));
    const P = new THREE.Vector3();
    const inR = (x, z) => !w.room || pointInPoly(w.room.poly, x, z);
    for (let k = 0; k < 6; k++, t *= 0.7) { P.copy(c).addScaledVector(dir, -t); if (inR(P.x, P.z)) break; }
    // source tenue à ~0,8 m des murs (sinon point chaud sur la cloison voisine)
    const inner = c.clone().addScaledVector(L.userData.n, 1.0);
    for (let k = 0; k < 6 && !(inR(P.x + 0.8, P.z) && inR(P.x - 0.8, P.z) && inR(P.x, P.z + 0.8) && inR(P.x, P.z - 0.8)); k++) P.lerp(inner, 0.35);
    P.y = fy + 0.3;
    Bn.userData.sun = vis * cosI * w.area;
    Bn.userData.patch = P;
  });
}
function placePracticals() {
  const cx = camera.position.x, cz = camera.position.z;
  const byDist = (arr) => arr.slice().sort((p, q) => Math.hypot(p.x - cx, p.z - cz) - Math.hypot(q.x - cx, q.z - cz));
  const lamps = byDist(IN.lampList || []), downs = byDist(IN.downList || []);
  IN.lamps.forEach((L, i) => {
    const p = lamps[i]; L.userData.on = !!p;
    if (p) L.position.set(p.x, (p.minY + p.maxY) / 2, p.z); else L.position.set(0, -500, 0);
  });
  IN.downs.forEach((L, i) => {
    const p = downs[i]; L.userData.on = !!p;
    if (p) { L.position.set(p.x, p.minY - 0.03, p.z); L.target.position.set(p.x, p.minY - 3, p.z); } else { L.position.set(0, -500, 0); L.target.position.set(0, -501, 0); }
    L.target.updateMatrixWorld();
  });
}
let lampMats = null;
function lampGlow(t) {
  if (!lampMats) {
    lampMats = new Set();
    if (M.lampShade) lampMats.add(M.lampShade);
    if (M.bulb) lampMats.add(M.bulb);
    lots.group.traverse((o) => { if (o.isMesh) for (const m of Array.isArray(o.material) ? o.material : [o.material]) if (m && m.emissive && m.userData && (m.userData.lamp || m.userData.lampShade || m.userData.bulb)) lampMats.add(m); });
    for (const m of lampMats) if (m.userData.baseEmissive == null) m.userData.baseEmissive = m === M.lampShade ? 1.4 : m === M.bulb ? 5 : (m.emissiveIntensity || 1);
  }
  for (const m of lampMats) {
    const bulb = m === M.bulb || /bulb/i.test(m.name || '') || m.userData.bulb;
    m.emissiveIntensity = m.userData.baseEmissive * (bulb ? 0.03 + 0.97 * t : t);
  }
}
// baies de l'étage, côté intérieur résolu (toutes les pièces de tous les lots) — pour le fondu au passage d'une baie
const floorWinCache = new Map();
function windowsOfFloor(k) {
  if (floorWinCache.has(k)) return floorWinCache.get(k);
  const rooms = roomsOfFloor(k), fy = lots.floorY(k), out = [];
  for (const w of findWindows()) {
    if (w.cy < fy + 0.3 || w.cy > fy + 2.9) continue;
    for (const sg of [1, -1]) {
      const px = w.axis === 'x' ? w.p + sg * 0.45 : w.cu, pz = w.axis === 'z' ? w.p + sg * 0.45 : w.cu;
      const r = rooms.find((rr) => pointInPoly(rr.poly, px, pz));
      if (r) { out.push({ ...w, inDir: sg, room: r }); break; }
    }
  }
  floorWinCache.set(k, out);
  return out;
}
function interiorTarget() {
  if (!nav || !nav.getState || cfg.immersive) return { t: 0 };
  // étage visité : balade de la maquette, ou étage coupé en vue « visite » (expérience pilotée)
  let k = cfg.walkFloor != null ? cfg.walkFloor : (cfg.viewMode === 'walk' ? cfg.floor : null);
  if (k == null) return { t: 0 };
  const st = nav.getState();
  if (st.mode !== 'walk' && st.mode !== 'look') return { t: 0 };
  const p = camera.position;
  // toit, dans l'édicule (palier de l'ascenseur du débouché) : même éclairage que le débouché du R+3 — pas de saut
  // de lumière au passage R+3 → toit
  const inEd = (x, z) => x > -6.05 && x < -1.9 && z > -11.55 && z < -7.6;
  const kd = k === 4 && inEd(p.x, p.z) ? 3 : k;
  if (kd !== k) { const fy3 = lots.floorY(3), r3 = interiorAt(p.x, p.z, 3) || interiorAt(-4.45, -10.8, 3); return p.y > fy3 && p.y < fy3 + 5.4 && r3 ? { t: 1, lot: r3.lot, k: 3, room: r3 } : { t: 0 }; }
  const fy = lots.floorY(k);
  // R+3 : la cage monte jusqu'au débouché du toit (plafond de l'édicule à +5,25 m) — éclairage intérieur maintenu
  const top = k === 3 && ((lots.inCage && lots.inCage(p.x, p.z)) || inEd(p.x, p.z)) ? fy + 5.4 : fy + 3.2;
  if (p.y < fy || p.y > top) return { t: 0 };
  const r = interiorAt(p.x, p.z, k);
  // au droit d'une baie : fondu continu selon la profondeur de la caméra (de 20 cm dehors à 50 cm dedans),
  // pour que l'exposition ne saute pas quand on franchit le vitrage
  let near = null, best = 9;
  for (const w of windowsOfFloor(k)) {
    const u = w.axis === 'x' ? p.z : p.x, d = ((w.axis === 'x' ? p.x : p.z) - w.p) * w.inDir;
    if (u < w.u0 - 0.4 || u > w.u1 + 0.4 || d < -2.5 || d > 0.9 || p.y > w.y1 + 0.6) continue;
    if (Math.abs(d) < best) { best = Math.abs(d); near = { w, d }; }
  }
  if (near) {
    const x = THREE.MathUtils.clamp((near.d + 0.2) / 0.7, 0, 1), t = x * x * (3 - 2 * x);
    return { t, lot: (r || near.w.room).lot, k, room: r || near.w.room };
  }
  return r ? { t: 1, lot: r.lot, k, room: r } : { t: 0 };
}

/* ------------------------------------------------------------------ */
/* Miroirs du logement visité : reflet plan réel (Reflector), 1 à 2     */
/* miroirs proches et face à la caméra, basse résolution, recalculés    */
/* seulement quand la caméra bouge ; légère teinte, biseau, défauts.    */
/* ------------------------------------------------------------------ */
const MirrorShader = {
  name: 'CanopeeMirror',
  uniforms: { color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null }, uSize: { value: new THREE.Vector2(1, 1) }, uRound: { value: 0 }, uRR: { value: 0 } },
  vertexShader: /* glsl */`
    uniform mat4 textureMatrix; varying vec4 vUvP; varying vec2 vUv0;
    #include <common>
    void main() { vUv0 = uv; vUvP = textureMatrix * vec4( position, 1.0 ); gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }`,
  fragmentShader: /* glsl */`
    uniform vec3 color; uniform sampler2D tDiffuse; uniform vec2 uSize; uniform float uRound, uRR; varying vec4 vUvP; varying vec2 vUv0;
    float hsh( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
    float vn( vec2 p ) { vec2 i = floor( p ), f = fract( p ); f = f * f * ( 3.0 - 2.0 * f );
      return mix( mix( hsh( i ), hsh( i + vec2( 1, 0 ) ), f.x ), mix( hsh( i + vec2( 0, 1 ) ), hsh( i + vec2( 1, 1 ) ), f.x ), f.y ); }
    void main() {
      vec2 m = vUv0 * uSize;                                   // position sur le miroir (m)
      // distance au bord (m) : rectangle ou disque
      float d = uRound > 0.5 ? ( 0.5 * uSize.x - length( m - 0.5 * uSize ) ) : min( min( m.x, uSize.x - m.x ), min( m.y, uSize.y - m.y ) );
      if ( uRound < 0.5 && uRR > 0.0 ) { vec2 q = abs( m - 0.5 * uSize ) - ( 0.5 * uSize - vec2( uRR ) ); d = -( length( max( q, 0.0 ) ) + min( max( q.x, q.y ), 0.0 ) - uRR ); }
      // planéité imparfaite (ondulation de la glace) et biseau qui dévie le reflet
      vec2 w = vec2( vn( m * 3.1 ), vn( m * 3.1 + 7.3 ) ) - 0.5;
      float bev = 1.0 - smoothstep( 0.0, 0.012, d );
      vec4 uvp = vUvP; uvp.xy += ( w * 0.0025 + vec2( bev * 0.012 ) ) * uvp.w;
      vec3 c = texture2DProj( tDiffuse, uvp ).rgb;
      c *= color;                                              // argenture ~90 %, verre légèrement vert
      float smudge = vn( m * 9.0 ) * vn( m * 2.3 + 3.0 );
      c *= 1.0 - 0.05 * smudge;
      c = mix( c, c * 1.35 + 0.02, bev * 0.8 );                 // biseau : arête plus claire
      c *= 1.0 - 0.6 * ( 1.0 - smoothstep( 0.0, 0.0018, d ) ); // tranche sombre au ras du cadre
      gl_FragColor = vec4( c, 1.0 );
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
};
const MIR = { list: new Map(), active: [], dirty: true, frame: 0 };
function mirrorsOfFloor(k) {
  if (MIR.list.has(k)) return MIR.list.get(k);
  const out = [];
  try {
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
    const tris = [];
    lots.group.updateMatrixWorld(true);
    lots.group.traverse((o) => {
      if (!o.isMesh || !o.geometry || !new RegExp(`^lots:${k}:`).test(o.name || '')) return;
      const m = Array.isArray(o.material) ? o.material[0] : o.material;
      if (!o.userData.mirror && !/:mirror(#\d+)?$/.test(o.name || '') && !(m && (m === M.mirror || /mirror/i.test(m.name || '')))) return;
      const pos = o.geometry.attributes.position, idx = o.geometry.index, cnt = idx ? idx.count : pos.count;
      for (let t = 0; t + 2 < cnt; t += 3) {
        a.fromBufferAttribute(pos, idx ? idx.getX(t) : t).applyMatrix4(o.matrixWorld);
        b.fromBufferAttribute(pos, idx ? idx.getX(t + 1) : t + 1).applyMatrix4(o.matrixWorld);
        c.fromBufferAttribute(pos, idx ? idx.getX(t + 2) : t + 2).applyMatrix4(o.matrixWorld);
        n.subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a));
        if (n.lengthSq() < 1e-10) continue;
        n.normalize();
        tris.push({ n: n.clone(), p: [a.clone(), b.clone(), c.clone()], d: n.dot(a) });
      }
    });
    // regroupement : même plan, triangles jointifs
    const groups = [];
    for (const t of tris) {
      let g = groups.find((G) => G.n.dot(t.n) > 0.995 && Math.abs(G.d - t.d) < 0.01 && t.p.some((q) => G.box.distanceToPoint(q) < 0.02));
      if (!g) { g = { n: t.n, d: t.d, box: new THREE.Box3(), pts: [], tri: 0 }; groups.push(g); }
      for (const q of t.p) { g.box.expandByPoint(q); g.pts.push(q); }
      g.tri++;
    }
    for (const g of groups) {
      const nn = g.n.clone(), u = Math.abs(nn.y) < 0.9 ? new THREE.Vector3(0, 1, 0).cross(nn).normalize() : new THREE.Vector3(1, 0, 0);
      const v = new THREE.Vector3().crossVectors(nn, u);
      let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
      for (const q of g.pts) { const x = q.dot(u), y = q.dot(v); u0 = Math.min(u0, x); u1 = Math.max(u1, x); v0 = Math.min(v0, y); v1 = Math.max(v1, y); }
      const W = u1 - u0, H = v1 - v0;
      if (W < 0.15 || H < 0.15) continue;
      const ctr = u.clone().multiplyScalar((u0 + u1) / 2).add(v.clone().multiplyScalar((v0 + v1) / 2)).add(nn.clone().multiplyScalar(g.d));
      out.push({ n: nn, u, v, W, H, round: g.tri > 8 && Math.abs(W - H) < 0.03 * Math.max(W, H), rr: g.tri > 8 ? Math.min(W, H) * 0.25 : 0, c: ctr, refl: null });   // rr : miroir rectangulaire à angles arrondis (decor.js rectMirror)
    }
  } catch (e) { /* pas de miroir */ }
  MIR.list.set(k, out);
  return out;
}
function makeReflector(mr) {
  let geo = mr.round ? new THREE.CircleGeometry(mr.W / 2, 48) : new THREE.PlaneGeometry(mr.W, mr.H);
  if (!mr.round && mr.rr) {   // angles arrondis : forme du miroir, UV ramenées à [0,1]²
    const s = new THREE.Shape(), hw = mr.W / 2, hh = mr.H / 2, r = mr.rr;
    s.moveTo(-hw + r, -hh); s.lineTo(hw - r, -hh); s.quadraticCurveTo(hw, -hh, hw, -hh + r); s.lineTo(hw, hh - r); s.quadraticCurveTo(hw, hh, hw - r, hh); s.lineTo(-hw + r, hh); s.quadraticCurveTo(-hw, hh, -hw, hh - r); s.lineTo(-hw, -hh + r); s.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
    geo = new THREE.ShapeGeometry(s, 12); const p = geo.attributes.position, uv = geo.attributes.uv;
    for (let i = 0; i < p.count; i++) uv.setXY(i, (p.getX(i) + hw) / mr.W, (p.getY(i) + hh) / mr.H);
  }
  // UV du disque : CircleGeometry les donne déjà en [0,1]² sur le carré englobant
  // reflet net comme la pièce : ~1 texel par pixel d'écran pour un miroir vu à 1–2 m, MSAA en qualité haute
  // (grand miroir du hall, 2,6 m : 512 px étirés sur tout l'écran donnaient un reflet flou et moiré — la définition suit
  // maintenant la taille du miroir, ~700 px par mètre en qualité haute)
  const hi = state.quality === 'high' && !MIR_TOUCH, big = Math.max(mr.W, mr.H);
  const res = Math.round(hi ? THREE.MathUtils.clamp(big * 700, 512, 1792) : MIR_TOUCH ? THREE.MathUtils.clamp(big * 320, 320, 768) : THREE.MathUtils.clamp(big * 450, 448, 1152)), tw = Math.round(mr.W >= mr.H ? res : res * mr.W / mr.H), th = Math.round(mr.W >= mr.H ? res * mr.H / mr.W : res);
  const R = new Reflector(geo, { textureWidth: Math.max(64, tw), textureHeight: Math.max(64, th), clipBias: 0.003, multisample: hi ? 4 : 0, color: new THREE.Color(0.86, 0.9, 0.89), shader: MirrorShader });
  R.material.uniforms.color.value.setRGB(0.86, 0.9, 0.89);
  // miroir vu de loin : la texture est alors plus fine que l'écran — mipmaps + anisotropie, sinon les lignes fines scintillent
  { const rt = R.getRenderTarget && R.getRenderTarget(); if (rt && res > 600) { rt.texture.generateMipmaps = true; rt.texture.minFilter = THREE.LinearMipmapLinearFilter; rt.texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy()); } }
  R.material.uniforms.uSize.value.set(mr.W, mr.H);
  R.material.uniforms.uRound.value = mr.round ? 1 : 0; R.material.uniforms.uRR.value = mr.rr || 0;
  R.position.copy(mr.c).addScaledVector(mr.n, 0.0025);
  R.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(mr.u, mr.v, mr.n));
  R.name = 'miroir:reflet'; R.userData.noAO = true; R.renderOrder = 1;
  R.visible = false;
  // reflet recalculé seulement si la caméra (ou la lumière) a changé
  const render = R.onBeforeRender, last = new THREE.Matrix4(), lastP = new THREE.Matrix4();
  let primed = false;
  R.onBeforeRender = function (r, sc, cam) {
    if (cam !== camera) return;
    if (primed && !MIR.dirty && last.equals(cam.matrixWorld) && lastP.equals(cam.projectionMatrix)) return;
    // en mouvement : une image sur deux suffit (le reflet suit avec 16 ms de retard, imperceptible)
    // (plus de saut d'une image sur deux : le reflet gardé d'une image précédente ne couvrait plus le bord de l'écran
    // quand on tourne — plaque étirée en rayures au bord du miroir — et pouvait rester figé ainsi à l'arrêt)
    primed = true; last.copy(cam.matrixWorld); lastP.copy(cam.projectionMatrix);
    // pas de miroir dans le miroir (évite la récursion entre deux miroirs actifs) ; le jardin (feuillage
    // instancié, coûteux) n'est pas rendu dans le reflet : les miroirs sont en salle d'eau / entrée
    const others = MIR.active.filter((x) => x !== R && x.visible); others.forEach((x) => { x.visible = false; });
    const lv = landscape && landscape.visible; if (lv) landscape.visible = false;
    // dans le reflet : ombres de ciel PCF simples (le PCSS y doublerait le coût pour un détail invisible)
    const rad = IN.sky.map((L) => L.shadow.radius); IN.sky.forEach((L) => { L.shadow.radius = 1; });
    // cadrage décalé (setViewOffset, panneau ouvert ou étage visité) : la caméra du reflet est l'image miroir de la
    // nôtre, son décalage horizontal doit donc être inversé — sinon une bande du miroir (2 × le décalage) sort de la
    // texture et s'étire en rayures horizontales au bord de l'écran
    const pe = cam.projectionMatrix.elements, e8 = pe[8];
    pe[8] = -e8;
    try { withoutShadowPass(() => render.call(this, r, sc, cam)); } finally { pe[8] = e8; }
    IN.sky.forEach((L, i) => { L.shadow.radius = rad[i]; });
    if (lv) landscape.visible = true;
    others.forEach((x) => { x.visible = true; });
  };
  scene.add(R);
  return R;
}
const _mf = new THREE.Frustum(), _mm = new THREE.Matrix4(), _ms = new THREE.Sphere();
// reflets vivants selon la qualité : 2 en haute, 1 en moyenne (et sur écran tactile), aucun en basse
// (le miroir garde alors son reflet d'environnement de pièce) ; la qualité auto peut donc les couper
const MIR_TOUCH = matchMedia('(pointer: coarse)').matches;
const MIR_MAX = { high: 2, medium: 1, low: 0 };
function stepMirrors() {
  const want = [];
  const maxLive = Math.min(MIR_MAX[state.quality] ?? 1, MIR_TOUCH ? 1 : 2);
  if (maxLive > 0 && IN.k > 0.5 && IN.floor != null) {
    _mm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); _mf.setFromProjectionMatrix(_mm);
    const cp = camera.position, cand = [];
    for (const mr of mirrorsOfFloor(IN.floor)) {
      const toCam = cp.clone().sub(mr.c), dist = toCam.length();
      if (dist > 7 || toCam.dot(mr.n) < 0.05 * dist) continue;
      _ms.set(mr.c, 0.5 * Math.hypot(mr.W, mr.H));
      if (!_mf.intersectsSphere(_ms)) continue;
      cand.push({ mr, dist });
    }
    cand.sort((p, q) => p.dist - q.dist);
    for (const cd of cand.slice(0, maxLive)) { if (!cd.mr.refl) cd.mr.refl = makeReflector(cd.mr); want.push(cd.mr.refl); }
  }
  for (const R of MIR.active) if (!want.includes(R)) R.visible = false;
  for (const R of want) R.visible = true;
  MIR.active = want;
}

// appelée à chaque image (léger) : fondu intérieur/extérieur et réaffectation des sources
// ---- rebond par pièce : au repos, une capture cubique 32 px au centre de chaque pièce du logement visité (une pièce
// par image, caméra immobile), convertie en harmoniques sphériques (LightProbeGenerator) ; en marchant, la sonde
// unique de la scène glisse vers celle de la pièce occupée (aucun rendu supplémentaire, fondu de ~0,4 s)
let LPG = null, LPGp = null;
const _probeTmp = new THREE.SphericalHarmonics3(), _probeCam = new THREE.Matrix4();
let probeStill = 0, probeAt = 0;
function probeKey(room) { return `${IN.floor}|${IN.lotId}|${room.name}|${state.hour.toFixed(2)}|${state.season}`; }
function captureProbe(room) {
  if (!LPG) { if (!LPGp) LPGp = import('three/addons/lights/LightProbeGenerator.js').then((m) => { LPG = m.LightProbeGenerator; }); return false; }
  if (!IN.probeRT) { IN.probeRT = new THREE.WebGLCubeRenderTarget(32, { type: THREE.HalfFloatType, generateMipmaps: false }); IN.probeCC = new THREE.CubeCamera(0.05, 30, IN.probeRT); IN.probeCC.layers.mask = camera.layers.mask; }
  let [cx, cz] = polyCentroid(room.poly);
  if (!pointInPoly(room.poly, cx, cz)) { const p = room.poly; cx = (p[0][0] + p[2 % p.length][0]) / 2; cz = (p[0][1] + p[2 % p.length][1]) / 2; }
  const fy = lots.floorY(IN.floor);
  IN.probeCC.position.set(cx, fy + 1.35, cz); IN.probeCC.updateMatrixWorld(true);
  const pi = IN.probe.intensity, au = IN.sky.map((L) => L.shadow.autoUpdate), nu = renderer.shadowMap.needsUpdate;
  IN.probe.intensity = 0; IN.sky.forEach((L) => { L.shadow.autoUpdate = false; }); renderer.shadowMap.needsUpdate = false;
  try {
    IN.probeCC.update(renderer, scene);
    const sh = LPG.fromCubeRenderTarget(renderer, IN.probeRT).sh.clone();
    IN.probeMap.set(probeKey(room), sh); IN.probeLast.set(`${IN.floor}|${IN.lotId}|${room.name}`, sh);
  }
  catch (e) { IN.probeMap.set(probeKey(room), null); }
  finally { IN.probe.intensity = pi; IN.sky.forEach((L, i) => { L.shadow.autoUpdate = au[i]; }); renderer.shadowMap.needsUpdate = nu; }
  return true;
}
// escalier : au repos dans la cage, envoi au GPU des géométries de visite des étages voisins (rendu 1 × 1, une fois
// par étage) — la bascule d'étage en montant ne déclenche plus de téléversement de tampons pendant la marche
const stairWarm = new Set(); let stairRT = null;
function warmStairFloors(still) {
  if (!still || cfg.walkFloor == null || !lots.inCage || !lots.inCage(camera.position.x, camera.position.z)) return false;
  const k = cfg.walkFloor, todo = [k - 1, k + 1].filter((j) => j >= 0 && j <= 3 && !stairWarm.has(j));
  if (!todo.length) return false;
  const j = todo[0]; stairWarm.add(j);
  const root = lots.group.getObjectByName('plan:' + j); if (!root) return false;
  if (!stairRT) stairRT = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
  const vis = root.visible, sh = renderer.shadowMap.autoUpdate, nu = renderer.shadowMap.needsUpdate;
  root.visible = true; renderer.shadowMap.autoUpdate = false; renderer.shadowMap.needsUpdate = false;
  const prevRT = renderer.getRenderTarget();
  try { renderer.setRenderTarget(stairRT); renderer.render(scene, camera); } catch (e) { /* facultatif */ }
  finally { renderer.setRenderTarget(prevRT); root.visible = vis; renderer.shadowMap.autoUpdate = sh; renderer.shadowMap.needsUpdate = nu; }
  return false;
}
// Lampes du logement : allumées le soir et en hiver seulement. Leur allumage change le nombre de sources, donc la
// variante de chaque programme d'affichage : la première fois, tout se compilait d'un coup au changement d'heure ou
// de saison (image figée plusieurs secondes). L'autre état (allumé si éteint, et inversement) est donc préparé au
// repos, en parallèle (compileAsync), dès qu'on est dans un logement et après chaque arrivée de mobilier.
let lampWarmKey = '', lampWarmAt = 0, lampWarmN = 0;
function warmLampPrograms(now) {
  const key = `${IN.lotId}|${IN.floor}|${IN.nSky}|${lampWarmN}`;
  if (key === lampWarmKey || now - lampWarmAt < 1500) return;
  lampWarmKey = key; lampWarmAt = now;
  const pr = [...IN.lamps, ...IN.downs], vis = pr.map((L) => L.visible);
  try { pr.forEach((L, i) => { L.visible = !vis[i]; }); compileForComposer(scene); }
  catch (e) { /* compilé à la volée */ }
  finally { pr.forEach((L, i) => { L.visible = vis[i]; }); }
}
function stepProbes(dt, now) {
  if (!IN.probe || !lots) return false;
  if (!_probeCam.equals(camera.matrixWorld)) { _probeCam.copy(camera.matrixWorld); probeStill = now; }
  const still = now - probeStill > 350 && !state.anim && !(cfg.cut && cfg.cut.anim);
  warmStairFloors(still);
  if (still && now - hourAt > 320 && IN.on && IN.k > 0.99 && IN.lotId) warmLampPrograms(now);
  // captures au repos : la pièce occupée d'abord, puis les autres pièces du logement
  if (still && now - hourAt > 320 && now - probeAt > 140 && IN.k > 0.5 && IN.lotId && IN.floor != null) {
    const L = lots.lot && lots.lot(IN.lotId), rooms = L ? L.rooms : [];
    const order = IN.curRoom ? [rooms.find((r) => r.name === IN.curRoom.name), ...rooms].filter(Boolean) : rooms;
    const next = order.find((r) => !IN.probeMap.has(probeKey(r)));
    if (next) { probeAt = now; captureProbe(next); return true; }
  }
  // heure ou saison changée : la sonde précédente de la pièce reste en place jusqu'à la nouvelle capture (pas de trou de lumière)
  const sh = IN.curRoom && IN.k > 0.01 ? IN.probeMap.get(probeKey(IN.curRoom)) || IN.probeLast.get(`${IN.floor}|${IN.lotId}|${IN.curRoom.name}`) || null : null;
  const f0 = IN.probeFade, a = 1 - Math.exp(-dt * 6);
  IN.probeFade = f0 + ((sh ? 1 : 0) - f0) * a;
  let moved = Math.abs(IN.probeFade - f0) > 1e-3;
  if (sh) {
    const c = IN.probeCur.coefficients; let d = 0;
    for (let i = 0; i < 9; i++) { const v = c[i], t = sh.coefficients[i]; d = Math.max(d, v.distanceTo(t)); v.lerp(t, IN.probeFade < 0.02 ? 1 : a); }
    if (d > 1e-4) moved = true;
  }
  const I = IN_LOOK.probe * IN.k * IN.probeFade;
  if (Math.abs(IN.probe.intensity - I) > 1e-4) { IN.probe.intensity = I; moved = true; }
  if (moved) IN.probe.sh.copy(IN.probeCur);
  return moved;
}
function stepInterior(dt) {
  if (!IN.ready || !lots) return false;
  const now = performance.now();
  let changed = false;
  const T = interiorTarget();
  IN.target = T.t; IN.curRoom = T.t ? T.room || null : null;
  if (T.t && (T.lot !== IN.lotId || T.k !== IN.floor)) IN.lastCheck = 0;
  if (now - IN.lastCheck > 150) {
    IN.lastCheck = now;
    if (T.t && (T.lot !== IN.lotId || T.k !== IN.floor)) {
      IN.lotId = T.lot; IN.floor = T.k;
      assignSkyLights(T.lot, T.k);
      IN.roomEnvKey = '';
      renderer.shadowMap.needsUpdate = true;
      changed = true;
    }
    if (IN.k > 0 && IN.lotId) placePracticals();
    // exposition « de pièce » : l'appareil compense une pièce peu vitrée (rapport surface vitrée / surface au sol)
    if (T.t && T.room) {
      let A = 0; const P = T.room.poly;
      for (let i = 0; i < P.length; i++) { const [x0, z0] = P[i], [x1, z1] = P[(i + 1) % P.length]; A += x0 * z1 - x1 * z0; }
      A = Math.abs(A) / 2;
      const wa = (IN.skyWins || []).filter((w) => w.room && w.room.name === T.room.name).reduce((a, w) => a + w.area, 0);
      // environnement orienté vers la plus grande baie de la pièce occupée (sinon celle du logement)
      const wr = (IN.skyWins || []).filter((w) => w.room && w.room.name === T.room.name).sort((a, b) => b.area - a.area)[0];
      const od = wr ? (wr.axis === 'x' ? new THREE.Vector3(-wr.inDir, 0, 0) : new THREE.Vector3(0, 0, -wr.inDir)) : (IN.lotOutDir || IN.outDir);
      if (od && (!IN.outDir || !od.equals(IN.outDir))) { IN.outDir = od.clone(); IN.roomEnvKey = ''; changed = true; }
      IN.roomExp = THREE.MathUtils.clamp(Math.sqrt(0.2 / Math.max(0.04, wa / Math.max(1, A))), 1, 1.3);
    }
  }
  const e0 = IN.roomExpCur ?? 1;
  IN.roomExpCur = e0 + ((IN.roomExp ?? 1) - e0) * Math.min(1, dt * 2.5);
  if (Math.abs(IN.roomExpCur - e0) > 0.002) changed = true;
  // cellule : exposition visée = clé / (exposition modèle × luminance moyenne), adaptation partielle (IN_LOOK.meter)
  if (meterPass && IN.k > 0.01 && IN_LOOK.meter > 0) {
    if (now - (IN.meterAt || 0) > (TOUCH || state.quality === 'low' ? 320 : 160)) { IN.meterAt = now; meterPass.want = true; }
    if (meterPass.value != null && IN.modelExp) {
      const ev = Math.log2(IN_LOOK.key) - (meterPass.value + Math.log2(IN.modelExp));
      const nightK = IN.nightK || 0;   // la nuit, la cellule ne rouvre pas (sinon brouillard laiteux) et peut fermer davantage
      IN.meterT = THREE.MathUtils.clamp(Math.pow(2, ev * IN_LOOK.meter), 0.72 - 0.22 * nightK, 3.0 - 2.0 * nightK);   // jour : jusqu'à × 3 dans les pièces côté ombre (comme un photographe qui ouvre)
    }
  } else if (IN.k <= 0.01) { IN.meterT = 1; IN.meterC = 1; if (meterPass) meterPass.value = null; }
  const c0 = IN.meterC ?? 1, cT = IN.meterT ?? 1;
  // l'œil (et l'appareil) s'ouvre lentement dans le sombre, se ferme plus vite dans le clair
  IN.meterC = c0 + (cT - c0) * Math.min(1, dt * (cT > c0 ? 1.4 : 2.4));
  const meterMoved = Math.abs(IN.meterC - c0) > 0.0015;
  const k0 = IN.k;
  const rate = dt / 0.3;
  IN.k = IN.target > IN.k ? Math.min(IN.target, IN.k + rate) : Math.max(IN.target, IN.k - rate);
  if (IN.k !== k0 || changed) { applyInterior(); return true; }
  // adaptation de la cellule seule : exposition mise à jour sans relancer reflets ni sources
  if (meterMoved) { applyInterior(true); return true; }
  return false;
}
const _bounceSky = new THREE.Color('#f3dcc0'), _bounceSun = new THREE.Color('#ffd6ae');
function applyInterior(exposureOnly = false) {
  const k = IN.k, s = state.sun; if (!s) return;
  if (!exposureOnly) MIR.dirty = true;
  const on = k > 0.001;
  const sm = k * k * (3 - 2 * k);
  // heure dorée : la lumière qui entre (ciel bas, façades et sol éclairés par le soleil couchant) se réchauffe
  const gold = 1 - THREE.MathUtils.smoothstep(s.elev, 6, 28);
  IN.skyColor.set('#dde6f2').lerp(new THREE.Color('#ffdcb8'), Math.max((1 - s.day) * 0.7, 0.75 * gold));
  // qualité basse : trois baies ombrées seulement (les plus grandes)
  const nSky = state.quality === 'low' ? 3 : N_SKY;
  const soft = softShadowsOn();
  if (on !== IN.on || nSky !== IN.nSky || soft !== IN.soft) {
    IN.on = on; IN.nSky = nSky; IN.soft = soft;
    IN.sky.forEach((L, i) => { L.visible = on && i < nSky; L.shadow.radius = soft && i < N_SOFT && L.userData.softCode ? L.userData.softCode : 1; });
    IN.bounce.forEach((L, i) => { L.visible = on && i < nSky; });
    renderer.shadowMap.needsUpdate = true;
    // environnement « pièce » pour les matériaux d'intérieur
    if (on && !IN.envRT) IN.roomEnvKey = '';
  }
  if (on) {
    const key = `${IN.lotId}|${state.hour.toFixed(2)}|${state.season}`;
    if (key !== IN.roomEnvKey) {
      if (hourDrag && IN.envRT) IN.roomEnvLate = true;   // curseur en mouvement : reflets de pièce au repos du curseur
      else { IN.roomEnvKey = key; updateRoomEnv(IN.outDir || new THREE.Vector3(0, 0, 1), s); }
    }
  }
  const envOn = on && k > 0.5 && IN.envRT;
  for (const m of interiorMaterials()) { const e = envOn ? IN.envRT.texture : null; if (m.envMap !== e) m.envMap = e; }
  // lumière du ciel par les baies
  const sd = new THREE.Vector3(s.dir.x, 0, s.dir.z); const sdl = sd.length() || 1; sd.divideScalar(sdl);
  if (on && IN.lotId) sunPatches();
  // ciel moins lumineux quand le soleil descend (heure dorée)
  // « soir » selon la lumière réelle (21 déc. : nuit dès 17 h ; 21 juin : 19 h 30), plus selon l'heure seule
  const eve = Math.max(THREE.MathUtils.smoothstep(state.hour, 18.75, 19.75) * (1 - s.day), 1 - THREE.MathUtils.smoothstep(s.day, 0.05, 0.6));
  const skyL = (0.04 * s.twilight + 0.36 * s.day * (0.55 + 0.45 * THREE.MathUtils.smoothstep(s.elev, 5, 30))) * IN_LOOK.sky * (1 - 0.3 * eve);
  for (const L of IN.sky) {
    const w = L.userData.win;
    if (!w) { L.intensity = 0; const Bn = IN.bounce[IN.sky.indexOf(L)]; if (Bn) Bn.intensity = 0; continue; }
    const outN = L.userData.n.clone().negate();
    const sunSide = 1 + 0.7 * Math.max(0, outN.dot(sd)) * s.day;          // ciel plus lumineux côté soleil (et sol éclairé)
    const dd = L.userData.d + 2.5;
    L.intensity = skyL * w.area * sunSide * (dd * dd) / 6.25 * sm;
    L.color.copy(IN.skyColor);
    const Bn = IN.bounce[IN.sky.indexOf(L)];
    if (Bn) {
      // rebond du ciel (sol près de la baie) + rebond de la tache de soleil sur le chêne (chaud, local)
      const skyB = skyL * w.area * sunSide * IN_LOOK.bounce;
      const sunB = (Bn.userData.sun || 0) * sun.intensity * 0.45 / Math.PI * IN_LOOK.sunBounce * (1 - 0.5 * eve);
      Bn.intensity = (skyB + sunB) * sm * (Bn.userData.cage ? 0.75 : 1);
      const f = sunB / Math.max(1e-6, skyB + sunB), b = Bn.userData.base;
      Bn.color.copy(IN.skyColor).lerp(_bounceSky, 0.5).lerp(_bounceSun, f);
      if (b) {
        if (f > 0.15 && Bn.userData.patch) { Bn.position.copy(Bn.userData.patch); Bn.target.position.copy(Bn.userData.patch).setY(Bn.userData.patch.y + 3); Bn.angle = 1.35; }
        else { Bn.position.copy(b.pos); Bn.target.position.copy(b.tgt); Bn.angle = Bn.userData.cage ? 0.5 : 1.25; }
        Bn.target.updateMatrixWorld();
      }
    }
  }
  // lampes le soir (≥ 19 h) — et un peu par temps sombre
  const lampK = Math.max(eve, 1 - s.day) * sm;
  // lampes allumées seulement le soir : en journée elles ne coûtent rien (≈ 2,5 ms/image évitées)
  const practOn = on && lampK > 0.005;
  for (const L of [...IN.lamps, ...IN.downs]) if (L.visible !== practOn) L.visible = practOn;
  for (const L of IN.lamps) L.intensity = L.userData.on ? IN_LOOK.lamp * lampK : 0;
  for (const L of IN.downs) L.intensity = L.userData.on ? IN_LOOK.down * lampK : 0;
  // matériaux lumineux (abat-jour, ampoules) : éteints le jour, allumés le soir
  lampGlow(Math.max(eve, 1 - s.day));
  // exposition, ambiance, étalonnage (AgX en intérieur : blancs et bois plus neutres qu'ACES)
  IN.agx = sm;   // fondu ACES → AgX dans la passe de sortie (pas de saut au passage de la baie)
  const base = state.baseExposure ?? renderer.toneMappingExposure;
  // nuit : l'exposition extérieure est relevée (vue de maquette) — à l'intérieur on repart de celle du jour, et
  // l'appareil s'expose pour les lampes (photo d'appartement de nuit : flaques chaudes, recoins sombres)
  const dayBase = (PARAMS.exposure ?? LOOK.exposure), inBase = THREE.MathUtils.lerp(base, dayBase, eve);
  IN.modelExp = inBase * IN_LOOK.exposure * (1 - IN_LOOK.night * eve);
  const metered = IN_LOOK.meter > 0 && meterPass && IN.meterT != null;
  renderer.toneMappingExposure = THREE.MathUtils.lerp(base, inBase * IN_LOOK.exposure * (metered ? IN.meterC ?? 1 : IN.roomExpCur ?? 1) * (1 - IN_LOOK.night * eve), sm);
  if (bloomPass && state.bloomBase) {
    bloomPass.strength = THREE.MathUtils.lerp(state.bloomBase.s, Math.max(state.bloomBase.s * (1 - 0.6 * eve), IN_LOOK.bloom), sm);
    // en intérieur, seules les vraies sources (ampoules, abat-jour) dépassent le seuil : plus de murs blancs qui « fument »
    bloomPass.threshold = THREE.MathUtils.lerp(state.bloomBase.t ?? 0.95, 1.6, sm);
    bloomPass.radius = THREE.MathUtils.lerp(0.45, 0.6, sm);
  }
  hemi.intensity = state.baseHemi * THREE.MathUtils.lerp(1, IN_LOOK.hemi, sm);
  if (state.baseSun != null) sun.intensity = state.baseSun * THREE.MathUtils.lerp(1, IN_LOOK.sunIn, sm);   // dedans : soleil du calage intérieur, quel que soit le réglage de façade
  sun.shadow.normalBias = THREE.MathUtils.lerp(0.035, 0.012, sm);
  sun.shadow.bias = THREE.MathUtils.lerp(-0.0003, -0.0002, sm);
  if (finishPass) {
    const fu = finishPass.uniforms, lerp = THREE.MathUtils.lerp;
    fu.lift.value = lerp(LOOK.lift, IN_LOOK.lift, sm); fu.contrast.value = lerp(LOOK.contrast, IN_LOOK.contrast, sm);
    fu.saturation.value = lerp(LOOK.sat, IN_LOOK.sat, sm); fu.warm.value = lerp(LOOK.warm, IN_LOOK.warm, sm);
    fu.greens.value = lerp(LOOK.greens, 0.4, sm); fu.vignette.value = lerp(0.16, IN_LOOK.vignette, sm);
    // heure bleue (vue de l'intérieur) : les tons moyens et sombres — ciel, arbres et façades par les baies, recoins
    // éclairés par le ciel — basculent vers le bleu ; les hautes lumières (flaques des lampes, abat-jour) restent chaudes
    const eveB = eve * sm * IN_LOOK.dusk;
    NIGHT_U.tint.value.w = eve * sm * IN_LOOK.nightOut;   // extérieur bleu nuit vu de l'intérieur
    IN.nightK = eve;
    fu.shadeWB.value.set(lerp(lerp(LOOK.shadeWB[0], 1.02, sm), 0.86, eveB), lerp(LOOK.shadeWB[1], 0.95, eveB), lerp(lerp(LOOK.shadeWB[2], 0.98, sm), 1.16, eveB));   // dedans : balance du calage intérieur
    fu.skyPop.value = lerp(LOOK.skyPop, Math.max(LOOK.skyPop, 2.2), Math.min(1, eveB / Math.max(0.01, IN_LOOK.dusk)));   // ciel des baies : bleu franc
  }
  invalidate(60);
}

function render() {
  renderer.info.reset();
  if (outputPass && outputPass.uniforms && outputPass.uniforms.uAgx) {
    const u = outputPass.uniforms;
    u.toneMappingExposure.value = renderer.toneMappingExposure;
    u.uAgx.value = IN.agx || 0;
    u.uBaseAgx.value = renderer.toneMapping === THREE.AgXToneMapping ? 1 : 0;
  }
  updateAoRadius();
  updateNearPlane();
  updateShadowClip();
  composer.render();
  MIR.dirty = false; MIR.frame = (MIR.frame + 1) | 0;
}

/* Mesure de fluidité et qualité automatique */
function measure(now) {
  // images cadencées volontairement (changement d'étage, arrivée) : hors mesure, sinon la qualité auto
  // lirait 40 ou 60 i/s « choisis » comme un manque de fluidité
  if (MOTION.phase !== 'idle' || now < MOTION.tailUntil || ((MOTION.walkDiv > 1 || state.quality === 'native') && nav && nav.mode !== 'orbit')) { state.lastFrame = 0; return; }
  if (state.lastFrame) {
    const dt = now - state.lastFrame;
    if (dt < 250) { state.fpsAcc += dt; state.fpsFrames++; }
  }
  state.lastFrame = now;
  if (state.fpsAcc > 1500) {
    state.fps = (1000 * state.fpsFrames) / state.fpsAcc;
    state.fpsAcc = 0; state.fpsFrames = 0;
    ui.fps.textContent = `${Math.round(state.fps)} i/s`;
    if (state.auto && now - state.qualityChangedAt > 3000 && !motionActive()) {
      // définition native : on accepte 30 i/s réguliers ; on ne descend que si même 30 ne tient pas
      if (state.fps < (state.quality === 'native' || state.quality === 'high' ? 22 : 40)) {
        state.lowFpsStreak++;
        const idx = QUALITY_ORDER.indexOf(state.quality);
        if (state.lowFpsStreak >= 1 && idx < QUALITY_ORDER.length - 1) {
          setQuality(QUALITY_ORDER[idx + 1], true);
          ui.qNote.textContent = `Fluidité mesurée : ${Math.round(state.fps)} i/s. Qualité abaissée automatiquement.`;
        }
      } else state.lowFpsStreak = 0;
    }
  }
}

function setQuality(name, fromAuto = false) {
  const q = QUALITY[name];
  if (!q) return;
  motionAbort();
  state.quality = name;
  state.qualityChangedAt = performance.now();
  state.fpsAcc = 0; state.fpsFrames = 0; state.lowFpsStreak = 0;
  renderer.setPixelRatio(q.pr);
  composer.renderTarget1.samples = q.msaa; composer.renderTarget2.samples = q.msaa;
  composer.renderTarget1.dispose(); composer.renderTarget2.dispose();
  composer.setPixelRatio(q.pr);
  gtaoPass.enabled = q.ao;
  gtaoPass.updateGtaoMaterial({ samples: q.aoSamples });
  gtaoPass.updatePdMaterial({ samples: q.pdSamples });
  bloomPass.enabled = q.bloom;
  if (sun.shadow.mapSize.x !== q.shadow) {
    sun.shadow.mapSize.set(q.shadow, q.shadow);
    if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
  }
  setCheapGlass(q.cheapGlass);
  if (toneFinishMat) toneFinishMat.uniforms.uSharp.value = sharpFor(q);
  renderer.shadowMap.needsUpdate = true;
  if (IN.ready && IN.k > 0) applyInterior();
  onResize();
  updateQualityUI(fromAuto);
}
function updateQualityUI(fromAuto) {
  ui.qLabel.textContent = state.auto ? `Auto · ${QUALITY[state.quality].label}` : QUALITY[state.quality].label;
  ui.qPanel.querySelectorAll('.opt').forEach((b) => b.setAttribute('aria-pressed', String(state.auto ? b.dataset.q === 'auto' : b.dataset.q === state.quality)));
  if (!fromAuto) ui.qNote.textContent = state.auto ? 'La qualité s’adapte à la fluidité mesurée.' : `Qualité fixée : ${QUALITY[state.quality].label.toLowerCase()}.`;
}

function onResize() {
  motionAbort();
  const w = innerWidth, h = innerHeight, q = QUALITY[state.quality];
  camera.aspect = w / h;
  renderer.setSize(w, h, false);
  composer.setPixelRatio(q.pr);
  composer.setSize(w, h);
  gtaoPass.setSize(Math.round(w * q.pr * q.aoScale), Math.round(h * q.pr * q.aoScale));
  // halo calculé à demi-définition (effet très flou, intensité 0,08 : identique à l'œil, ~1 ms de moins par image)
  bloomPass.setSize(Math.round(w * q.pr / 2), Math.round(h * q.pr / 2));
  finishPass.uniforms.aspect.value = w / h;
  if (state.ready) { updateViewOffsetTarget(); cfg.vo.x = cfg.vo.tx; cfg.vo.y = cfg.vo.ty; }
  applyViewOffset();
  // si l'on est sur un point de vue, on recadre pour le nouvel aspect
  if (state.ready && !state.free && !state.anim && cfg.floor == null && (!nav || nav.mode === 'orbit')) {
    const f = framing(VIEWS[state.view]);
    camera.position.copy(f.pos); controls.target.copy(f.tgt); camera.fov = f.fov; camera.zoom = f.zoom || 1;
    controls.maxDistance = Math.max(MAQ.maxDist, f.pos.distanceTo(f.tgt) + 1);
  }
  camera.updateProjectionMatrix();
  if (state.ready) controls.update();
  invalidate(100);
}

/* ------------------------------------------------------------------ */
/* Interface                                                            */
/* ------------------------------------------------------------------ */
function buildUI() {
  // vignettes des points de vue
  ui.views.innerHTML = UX2 ? '<span class="vlab" aria-hidden="true">Points de vue</span>' : '';
  VIEWS.forEach((v, i) => {
    const b = document.createElement('button');
    b.className = 'vbtn';
    b.type = 'button';
    b.setAttribute('aria-pressed', String(i === state.view));
    b.setAttribute('aria-label', `Vue ${i + 1} : ${v.t}`);
    b.title = `${v.t} (${i + 1})`;
    b.innerHTML = `<img src="${MAQ.thumbs}${v.id}-thumb.jpg" alt="" loading="lazy" decoding="async"><b>${String(i + 1).padStart(2, '0')}</b><span>${UX2 && v.s ? v.s : v.t}</span>`;
    b.addEventListener('click', () => goToView(i));
    ui.views.appendChild(b);
  });

  buildConfiguratorUI();

  // curseur d'heure
  const syncHour = () => {
    const h = parseFloat(ui.hour.value);
    const txt = formatHour(h);
    ui.hourOut.textContent = txt;
    ui.hour.setAttribute('aria-valuetext', txt);
    ui.hour.style.setProperty('--p', `${((h - HOUR_MIN) / (HOUR_MAX - HOUR_MIN)) * 100}%`);
    syncSunSum(h);
    return h;
  };
  ui.hour.value = String(state.hour);
  ui.seasons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.season === state.season)));
  syncHour();
  ui.hour.addEventListener('input', () => applyHour(syncHour()));
  ui.hour.addEventListener('change', () => { clearTimeout(envTimer); updateEnvironment(); });

  // rotation automatique
  ui.rotate.addEventListener('click', () => toggleRotate());

  // plein écran
  const fsSupported = document.fullscreenEnabled || document.webkitFullscreenEnabled;
  if (!fsSupported) ui.fs.hidden = true;
  ui.fs.addEventListener('click', toggleFullscreen);
  const onFs = () => {
    const on = !!(document.fullscreenElement || document.webkitFullscreenElement);
    ui.fs.setAttribute('aria-pressed', String(on));
    ui.fs.setAttribute('aria-label', on ? 'Quitter le plein écran' : 'Plein écran');
  };
  document.addEventListener('fullscreenchange', onFs);
  document.addEventListener('webkitfullscreenchange', onFs);

  // qualité
  ui.qBtn.addEventListener('click', (e) => { e.stopPropagation(); toggleQPanel(); });
  ui.qPanel.addEventListener('click', (e) => e.stopPropagation());
  ui.qPanel.querySelectorAll('.opt').forEach((b) => b.addEventListener('click', () => {
    const q = b.dataset.q;
    if (q === 'auto') { state.auto = true; setQuality(AUTO_TOP); }
    else { state.auto = false; setQuality(q); }
  }));
  document.addEventListener('click', () => toggleQPanel(false));
  updateQualityUI();

  addEventListener('keydown', onKey);

  addEventListener('resize', onResize);
  // l'indication de navigation s'efface d'elle-même
  setTimeout(hideHint, 6000);
  for (const ev of ['wheel', 'pointerdown', 'touchstart']) addEventListener(ev, hideHint, { passive: true, once: true });
  if (REDUCED_MOTION) ui.rotate.setAttribute('aria-pressed', 'false');
}
function toggleRotate(force) {
  const on = force !== undefined ? force : ui.rotate.getAttribute('aria-pressed') !== 'true';
  ui.rotate.setAttribute('aria-pressed', String(on));
  if (on) { state.anim = null; setFree(true); }
  invalidate(300);
}
function toggleFullscreen() {
  const el = document.documentElement;
  if (document.fullscreenElement || document.webkitFullscreenElement) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
  else (el.requestFullscreen || el.webkitRequestFullscreen).call(el).catch?.(() => {});
}
function toggleQPanel(force) {
  const open = force !== undefined ? force : ui.qPanel.hidden;
  ui.qPanel.hidden = !open;
  document.body.classList.toggle('q-open', open);
  ui.qBtn.setAttribute('aria-expanded', String(open));
}
let hintHidden = false;
function hideHint() { if (hintHidden) return; hintHidden = true; ui.hint.classList.add('off'); }

/* ================================================================== */
/* Configurateur : lots, étages en coupe, navigation au joystick        */
/* ================================================================== */
let lots = null, nav = null, lotsData = null, navIsStub = true, navFov = 0;
const cfg = {
  cut: { y: 1e4, anim: null, ready: false },
  floor: null,                 // étage en coupe (clé) ou null
  hover: null, selected: null, availability: false,
  filter: { typo: null, status: new Set(), surf: 0, fav: false }, sort: 'dispo',
  favs: new Set(), cmp: [],
  walkFloor: null, viewMode: 'plan', immersive: null,
  pointer: { x: 0, y: 0, dirty: false, down: null, inside: false },
  labels: new Map(), labelSize: new Map(),
  sections: [],
  clipMats: [], shadowClip: false, shadowCutY: 1e4,
  vo: { x: 0, y: 0, tx: 0, ty: 0 },     // décalage de la vue (centre de la zone libre)
  liftKey: '',
};
// Plans de coupe : horizontal (y > cutY) ET dans l'emprise du bâtiment (clipIntersection) :
// le paysage hors emprise (arbres, sol) n'est jamais découpé, les plantes des balcons le sont.
const CLIP = [];
const CLIP_WIDE = [];
let hPlane = null;
const FMT_EUR = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
const ZONE_LABEL = { A: 'côté rue', B: 'côté jardin' };
const LEVEL_NAME = (k) => (levels && (levels.find((l) => l.key === k) || {}).name) || `Niveau ${k}`;
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const MOBILE_MQ = window.matchMedia ? matchMedia('(max-width:760px), (max-height:520px) and (max-width:1000px)') : null;
const isMobile = () => (MOBILE_MQ ? MOBILE_MQ.matches : innerWidth <= 760);

function statusOf(st) {
  const s = (lotsData && lotsData.statuts && lotsData.statuts[st]) || {};
  return { label: s.label || st, color: s.color || '#999' };
}
const lotCache = new Map();
function lotData(id) {
  if (!lots || id == null) return null;
  id = String(id);
  if (lotCache.has(id)) return lotCache.get(id);
  let L = null;
  try { L = lots.lot(id) || null; } catch (e) { L = null; }
  if (L) {
    // étiquette ancrée sur le séjour (pièce de vie), à hauteur de lecture
    const sej = (L.rooms || []).find((r) => /séjour/i.test(r.name || '') && Array.isArray(r.poly) && (r.level == null || r.level === L.level));
    if (sej) { const [cx, cz] = polyCentroid(sej.poly); L.labelAnchor = new THREE.Vector3(cx, lots.floorY(L.level) + 1.9, cz); }
    lotCache.set(id, L);
  }
  return L;
}
function allLots() { return (lotsData && lotsData.lots) || []; }
function polyCentroid(P) {
  let a = 0, cx = 0, cz = 0;
  for (let i = 0; i < P.length; i++) { const [x0, z0] = P[i], [x1, z1] = P[(i + 1) % P.length], c = x0 * z1 - x1 * z0; a += c; cx += (x0 + x1) * c; cz += (z0 + z1) * c; }
  if (Math.abs(a) < 1e-9) { let x = 0, z = 0; P.forEach((p) => { x += p[0]; z += p[1]; }); return [x / P.length, z / P.length]; }
  a /= 2; return [cx / (6 * a), cz / (6 * a)];
}

async function setupConfigurator(bud) {
  // données (source unique, aussi lue par le site)
  try {
    if (!MAQ.lots) throw new Error('maquette sans logements');
    const r = await fetch('./lots.json', { cache: 'no-cache' });
    lotsData = await r.json();
  } catch (e) {
    console.warn('[viewer] lots.json indisponible', e && e.message);
    lotsData = { lots: [], zones: {}, statuts: {} };
  }
  try { (JSON.parse(localStorage.getItem('canopee-favs') || '[]') || []).forEach((id) => cfg.favs.add(String(id))); } catch (e) { /* stockage indisponible */ }
  const mod = MAQ.lots ? await tryImport('./lots.js') : null;
  if (mod && mod.preload) { try { await mod.preload(); } catch (e) { /* mobilier sculpté facultatif */ } }
  lots = await tryCall(mod && mod.createLots, [THREE, M, bud, lotsData], 'createLots');
  if (!lots || !lots.group) lots = createLotsStub(bud, lotsData);
  lots.group.name = lots.group.name || 'lots';
  lots.group.traverse((o) => { o.userData.noClip = true; });
  if (lots.setLabelsVisible && lots.roomLabels) lots.setLabelsVisible(false);
  scene.add(lots.group);
}

/* Remplacement minimal de lots.js (zones en plan + volumes par statut) */
function createLotsStub(bud, data) {
  const group = new THREE.Group(); group.name = 'lots';
  const lv = bud.levels || DEFAULT_LEVELS;
  const lvOf = (k) => lv.find((l) => l.key === k) || { y0: k * 3, y1: k * 3 + 3 };
  const fy = (k) => (k === 0 ? 0.05 : lvOf(k).y0 + 0.4);
  const floors = lv.map((l) => ({ key: l.key, name: l.name, y0: l.y0, cutY: fy(l.key) + 1.2 }));
  const items = new Map(), pickables = [];
  let filter = null, hover = null, sel = null, mode = 'none', floor = null;
  for (const d of data.lots || []) {
    const poly = data.zones && data.zones[d.zone] && data.zones[d.zone].poly;
    if (!poly) continue;
    const st = statusOf(d.status), y = fy(d.level), L = lvOf(d.level);
    const shape = new THREE.Shape(poly.map(([x, z]) => new THREE.Vector2(x, -z)));
    const plan = new THREE.Mesh(new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: st.color, transparent: true, opacity: 0.45, depthWrite: false, side: THREE.DoubleSide }));
    plan.position.y = y + 0.03; plan.renderOrder = 3; plan.visible = false; plan.userData.lotId = d.id; plan.userData.noAO = true;
    const [cx, cz] = polyCentroid(poly);
    const vg = new THREE.ExtrudeGeometry(shape, { depth: L.y1 - L.y0 - 0.3, bevelEnabled: false }).rotateX(-Math.PI / 2);
    vg.translate(-cx, 0, -cz); vg.scale(1.04, 1, 1.04); vg.translate(cx, 0, cz);
    const vol = new THREE.Mesh(vg, new THREE.MeshBasicMaterial({ color: st.color, transparent: true, opacity: 0.4, depthWrite: false }));
    vol.position.y = L.y0 + 0.15; vol.visible = false; vol.userData.lotId = d.id; vol.userData.noAO = true; vol.renderOrder = 4;
    group.add(plan, vol); pickables.push(plan, vol);
    const front = d.zone === 'A';
    items.set(String(d.id), {
      d, plan, vol,
      info: {
        ...d, center: new THREE.Vector3(cx, y + 1.2, cz), labelAnchor: new THREE.Vector3(cx, y + 2.2, cz),
        viewpoint: front ? { pos: [2.6, y + 1.6, 1.0], tgt: [2.2, y + 1.1, 14], fov: 62 } : { pos: [5.3, y + 1.6, -16.5], tgt: [18, y + 1.0, -17], fov: 62 },
        entry: { pos: [cx, y + 1.65, cz], yaw: front ? Math.PI : 0 },
        rooms: [{ name: 'Logement', surface: d.surface, poly }],
      },
    });
  }
  const refresh = () => {
    for (const [id, it] of items) {
      const out = filter && !filter(it.d);
      it.plan.visible = floor === it.d.level;
      it.vol.visible = mode === 'availability';
      const k = id === sel ? 0.75 : id === hover ? 0.62 : out ? 0.1 : 0.42;
      it.plan.material.opacity = k; it.vol.material.opacity = k * 0.85;
    }
  };
  const fp = bud.bounds || DEFAULT_BOUNDS;
  const x0 = fp.floorMinX ?? -6, x1 = fp.floorMaxX ?? 6;
  return {
    group, floors, pickables,
    setFloor(k) { floor = k; refresh(); }, setMode(m) { mode = m; refresh(); },
    setHover(id) { hover = id == null ? null : String(id); refresh(); }, setSelected(id) { sel = id == null ? null : String(id); refresh(); },
    setFilter(p) { filter = p; refresh(); },
    lot: (id) => (items.get(String(id)) || {}).info || null,
    colliders: () => [{ a: [x0, 0], b: [x1, 0] }, { a: [x1, 0], b: [x1, -19] }, { a: [x1, -19], b: [x0, -19] }, { a: [x0, -19], b: [x0, 0] }],
    floorY: fy, update() {}, dispose() {},
  };
}

/* ---------------------- clipping et tranche de coupe ---------------------- */
function setupClipping() {
  const m = 0.4;
  hPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 1e4);
  CLIP.push(hPlane,
    new THREE.Plane(new THREE.Vector3(1, 0, 0), -(bounds.maxX + m)),
    new THREE.Plane(new THREE.Vector3(-1, 0, 0), bounds.minX - m),
    new THREE.Plane(new THREE.Vector3(0, 0, 1), -(bounds.maxZ + m)),
    new THREE.Plane(new THREE.Vector3(0, 0, -1), bounds.minZ - m));
  // plantes des balcons et du toit : leurs feuilles débordent de l'emprise, d'où une marge plus large (sinon des bouts flottent)
  const mw = 2.6;
  CLIP_WIDE.push(hPlane,
    new THREE.Plane(new THREE.Vector3(1, 0, 0), -(bounds.maxX + mw)),
    new THREE.Plane(new THREE.Vector3(-1, 0, 0), bounds.minX - mw),
    new THREE.Plane(new THREE.Vector3(0, 0, 1), -(bounds.maxZ + mw)),
    new THREE.Plane(new THREE.Vector3(0, 0, -1), bounds.minZ - mw));
  renderer.localClippingEnabled = true;
  patchShadowPass();
  const interiors = new Set();
  building.traverse((o) => { if (/interieur/i.test(o.name || '')) o.traverse((c) => interiors.add(c)); });
  const lotObjs = new Set(); lots.group.traverse((o) => lotObjs.add(o));
  const done = new Set();
  const visit = (o, section) => {
    if (!o.isMesh || lotObjs.has(o)) return;
    for (const mt of Array.isArray(o.material) ? o.material : [o.material]) {
      if (!mt || done.has(mt)) continue;
      done.add(mt);
      mt.clippingPlanes = CLIP; mt.clipIntersection = true;
      cfg.clipMats.push(mt);
      // matériaux opaques de l'enveloppe : faces arrière peintes en « tranche » quand on coupe
      const opaque = !mt.transparent && !(mt.transmission > 0) && !(mt.alphaTest > 0) && mt.side === THREE.FrontSide && !mt.isShaderMaterial;
      if (section && opaque && (mt.isMeshStandardMaterial || mt.isMeshLambertMaterial || mt.isMeshPhongMaterial)) {
        mt.userData.cnpSection = true;
        mt.shadowSide = THREE.BackSide;           // ombres inchangées quand la face devient double
        cfg.sections.push(mt);
      }
      mt.needsUpdate = true;
    }
  };
  building.traverse((o) => visit(o, !interiors.has(o)));
  landscape.traverse((o) => visit(o, false));
  const hb = new THREE.Box3();
  landscape.traverse((o) => {
    if (!o.isMesh || !o.material || Array.isArray(o.material)) return;
    if (o.isInstancedMesh) { if (!o.boundingBox) o.computeBoundingBox(); hb.copy(o.boundingBox).applyMatrix4(o.matrixWorld); } else hb.setFromObject(o);
    if (hb.min.y > 2 && o.material.clippingPlanes === CLIP) { o.material.clippingPlanes = CLIP_WIDE; o.material.needsUpdate = true; }
  });
}
// faces doubles seulement pendant la coupe (programmes compilés une fois au chargement)
function setSections(on) {
  for (const mt of cfg.sections) {
    const side = on ? THREE.DoubleSide : THREE.FrontSide;
    if (mt.side !== side) { mt.side = side; mt.needsUpdate = true; }
  }
}
async function precompileSections() {
  setSections(true);
  await compileForComposer(scene);
  // variante « visite » : sources intérieures allumées (évite un à-coup à l'entrée dans un logement)
  const inL = [...IN.sky, ...(IN.bounce || [])];
  if (inL.length) {
    inL.forEach((L) => { L.visible = true; });
    await compileForComposer(scene);
    inL.forEach((L) => { L.visible = false; });
  }
  setSections(false);
}
// Compilation parallèle (KHR_parallel_shader_compile) des variantes réellement utilisées. Deux écarts de
// renderer.compile() avec le rendu réel faisaient compiler des variantes jamais utilisées, les bonnes se
// compilant ensuite une à une, bloquantes, au 1er rendu (≈ 8 s à la première visite) :
// - l'image est rendue dans la cible HalfFloat du composer (sortie linéaire, sans tone mapping), pas à l'écran ;
// - compile() ne fixe pas l'état de découpe de chaque matériau : il garde celui du dernier objet rendu. On compile
//   donc par lots de même découpe (CLIP de l'enveloppe et du jardin, aucune pour les logements…), l'état étant
//   positionné avant chaque lot par un rendu 1×1 d'un objet découpé de la même façon.
const clipProbe = { rt: null, scene: null, cam: null, mat: null };
function setClipState(planes, inter) {
  if (!clipProbe.rt) {
    clipProbe.rt = new THREE.WebGLRenderTarget(1, 1);
    clipProbe.mat = new THREE.MeshBasicMaterial();
    const m = new THREE.Mesh(new THREE.PlaneGeometry(), clipProbe.mat); m.frustumCulled = false;
    clipProbe.scene = new THREE.Scene(); clipProbe.scene.add(m);
    clipProbe.cam = new THREE.OrthographicCamera();
  }
  clipProbe.mat.clippingPlanes = planes; clipProbe.mat.clipIntersection = inter;
  const prev = renderer.getRenderTarget();
  withoutShadowPass(() => { renderer.setRenderTarget(clipProbe.rt); renderer.render(clipProbe.scene, clipProbe.cam); });
  renderer.setRenderTarget(prev);
}
async function compileForComposer(obj, cam = camera, target = null) {
  if (!renderer.compileAsync) return;
  const groups = new Map();
  obj.traverse((o) => {
    const mt = Array.isArray(o.material) ? o.material[0] : o.material; if (!mt) return;
    const cp = renderer.localClippingEnabled && mt.clippingPlanes && mt.clippingPlanes.length ? mt.clippingPlanes : null;
    const key = cp ? cp.length + (mt.clipIntersection ? 'i' : 'u') : '0';
    const g = groups.get(key) || { planes: cp, inter: !!(cp && mt.clipIntersection), objs: new Set() };
    g.objs.add(o); groups.set(key, g);
  });
  const prev = renderer.getRenderTarget(), pending = [], saved = new Map();
  try {
    for (const g of groups.values()) {
      // hors lot : matériau retiré le temps de la compilation (compile() ignore les objets sans matériau)
      obj.traverse((o) => { if (o.material && !g.objs.has(o)) { saved.set(o, o.material); o.material = null; } });
      try {
        setClipState(g.planes, g.inter);
        renderer.setRenderTarget(composer ? composer.readBuffer : null);
        pending.push(renderer.compileAsync(obj, cam, target));
      } finally {
        for (const [o, m] of saved) o.material = m;
        saved.clear();
        renderer.setRenderTarget(prev);
      }
    }
  } catch (e) { /* compilé à la volée */ }
  try { await Promise.all(pending); } catch (e) { /* compilé à la volée */ }
}
const CUT_TOP = () => bounds.height + 1.6;
// Ombres et coupe. Vue plongeante sur un étage coupé (plan, « maison de poupée » de l'expérience) : comme sur
// une maquette sectionnée, la partie enlevée ne porte plus d'ombre (clipShadows) et le soleil entre dans l'étage.
// Caméra sous la coupe (balade dans le logement) : tout le bâtiment porte ombre — dalle haute, étages et
// balcons du dessus — et le soleil n'entre que par les baies.
// Pour la passe d'ombre, la coupe descend au niveau du sol de l'étage : l'enveloppe de l'étage coupé ne porte
// pas non plus d'ombre (le soleil du soir rase la maquette au lieu d'être arrêté par 1,2 m d'allège), seuls
// les cloisons et le mobilier des logements en portent.
function updateShadowClip() {
  const on = cfg.cut.y < 1e3 && camera.position.y > cfg.cut.y + 0.05;
  let y = cfg.cut.y;
  // étage pris en compte : celui qui est affiché (pendant l'animation, l'étage traversé par la coupe) ; l'ombre
  // ne change donc qu'au franchissement d'une dalle, en même temps que l'étage affiché (avant : saut de l'ombre
  // portée sur le jardin à la 1re image d'une descente, et carte d'ombre recalculée à chaque image)
  const fk = cfg.cut.anim && cfg.cut.anim.follow ? (lots.floor ?? null) : cfg.floor;
  if (on && fk != null) { try { const f = lots.floorY(fk); if (Number.isFinite(f)) y = Math.min(y, f + 0.05); } catch (e) { /* coupe */ } }
  if (on === cfg.shadowClip && (!on || Math.abs(y - cfg.shadowCutY) < 1e-3)) return;
  if (on !== cfg.shadowClip) for (const mt of cfg.clipMats) mt.clipShadows = on;
  cfg.shadowClip = on; cfg.shadowCutY = y;
  renderer.shadowMap.needsUpdate = true;
}
function patchShadowPass() {
  const sm = renderer.shadowMap, orig = sm.render;
  sm.render = function (lights, sc, cam) {
    if (!cfg.shadowClip || !hPlane) return orig.call(this, lights, sc, cam);
    const c = hPlane.constant;
    hPlane.constant = cfg.shadowCutY;
    // logements meublés (hors CLIP : cloisons, doublages, rideaux, rangements hauts) : pas d'ombre non plus en vue
    // en coupe — sinon le soleil rasant du soir, arrêté par les doublages et les voilages, laisse le plan gris ;
    // la GTAO suffit à poser le mobilier
    const off = [];
    lots.group.traverse((o) => { if (o.isMesh && o.castShadow) { off.push(o); o.castShadow = false; } });
    try { return orig.call(this, lights, sc, cam); } finally { hPlane.constant = c; for (const o of off) o.castShadow = true; }
  };
}
// épaisseurs de dalle traversées par la coupe : elle les franchit d'un coup (sinon la tranche noire de la
// dalle s'affiche quelques images au milieu de l'animation)
const SLAB_BELOW = 0.85;   // dalle + sous-face des balcons
function slabSkips(from, to) {
  const lo = Math.min(from, to), hi = Math.max(from, to), out = [];
  for (const f of (lots && lots.floors) || []) {
    if (!f.key) continue;
    const fy = lots.floorY(f.key); if (!Number.isFinite(fy)) continue;
    const a = Math.max(lo, fy - SLAB_BELOW), b = Math.min(hi, fy + 0.02);
    if (b > a) out.push([a, b]);
  }
  return out.sort((p, q) => p[0] - q[0]);
}
// position de la coupe pour une progression u (0…1) le long du trajet, dalles exclues
function cutAlong(an, u) {
  const dir = an.to >= an.from ? 1 : -1, total = Math.abs(an.to - an.from), skip = an.skips.reduce((a, s) => a + s[1] - s[0], 0);
  let d = u * Math.max(0, total - skip), y = an.from;
  const segs = dir > 0 ? an.skips : [...an.skips].reverse();
  for (const [a, b] of segs) {
    const edge = dir > 0 ? a : b, gap = Math.abs(edge - y);
    if (d <= gap) return y + dir * d;
    d -= gap; y = dir > 0 ? b : a;
  }
  return THREE.MathUtils.clamp(y + dir * d, Math.min(an.from, an.to), Math.max(an.from, an.to));
}
// coupe hors bâtiment : juste au-dessus du toit (au-delà, la coupe ne change plus rien à l'image)
const CUT_EXT = () => bounds.height + 0.05;
// fin de la remontée vers l'extérieur : la coupe du toit-terrasse. Au-delà, la coupe ne ferait que franchir d'un
// coup le dessus de l'édicule (surface horizontale) ; ce reste apparaît dans le fondu final, caméra immobile.
// durée de la remontée : plus courte que la descente (rien ne bouge à la caméra) ; pas de longue traîne d'aisance
const extRiseDur = () => { const y = cfg.cut.y > 1e3 ? riseTop() : cfg.cut.y; return REDUCED_MOTION ? 1 : THREE.MathUtils.clamp(300 + Math.abs(riseTop() - y) * 70, 350, 900); };
const riseTop = () => { const f = floorInfo(4); return f && Number.isFinite(f.cutY) ? Math.min(CUT_EXT(), f.cutY) : CUT_EXT(); };
const easeD = (t) => (t < 0.5 ? 12 * t * t : 3 * (2 - 2 * t) ** 2);   // dérivée de ease
const cutLen = (an) => Math.max(1e-6, Math.abs(an.to - an.from) - an.skips.reduce((a, q) => a + q[1] - q[0], 0));
// progression le long du trajet : courbe d'aisance + terme de vitesse initiale c·t(1−t)² (vitesse héritée d'un
// trajet interrompu : pas d'arrêt net au second clic)
function cutProgress(an, now) {
  const t = THREE.MathUtils.clamp((now - an.t0) / an.dur, 0, 1);
  return { t, p: THREE.MathUtils.clamp(ease(t) + (an.c || 0) * t * (1 - t) * (1 - t), -0.12, 1) };   // < 0 : demi-tour en douceur
}
function cutAt(an, now) { const { t, p } = cutProgress(an, now); return t >= 1 ? an.to : cutAlong(an, p); }
// vitesse verticale de la coupe le long du trajet (m/ms, > 0 vers le haut), hors sauts de dalle
function cutSpeed(an, now) {
  const t = THREE.MathUtils.clamp((now - an.t0) / an.dur, 0, 1);
  if (t >= 1) return 0;
  const dp = (easeD(t) + (an.c || 0) * (1 - t) * (1 - 3 * t)) / an.dur;
  return (an.to >= an.from ? 1 : -1) * cutLen(an) * dp;
}
// étage traversé par la coupe y (même seuil que le saut de dalle, fy + 0,02 : l'étage change exactement quand
// la coupe franchit la dalle)
function shownFloorFor(y) {
  let kc = null, ky = -Infinity;
  for (const f of (lots && lots.floors) || []) { const fy = lots.floorY(f.key); if (Number.isFinite(fy) && fy + 0.02 <= y + 1e-6 && fy > ky) { kc = f.key; ky = fy; } }
  return kc;
}
function animateCut(to, onEnd, durMs) {
  const now = performance.now(), prev = cfg.cut.anim;
  const from = cfg.cut.y > 1e3 ? riseTop() : cfg.cut.y;
  const dur = REDUCED_MOTION ? 1 : (durMs || THREE.MathUtils.clamp(500 + Math.abs(to - from) * 90, 450, 1400));
  const an = { from, to, t0: now, dur, onEnd, skips: slabSkips(from, to), c: 0 };
  if (prev && !REDUCED_MOTION) {
    const v = cutSpeed(prev, now) * (to >= from ? 1 : -1);   // vitesse dans le sens du nouveau trajet
    an.c = THREE.MathUtils.clamp(v * dur / cutLen(an), -0.8, 1);
    if (prev.follow) { an.follow = true; an.shown = prev.shown; }
  }
  cfg.cut.anim = an;
  if (from !== cfg.cut.y) setCutY(from);
  invalidate(dur + 100);
}
function setCutY(y) {
  cfg.cut.y = y;
  hPlane.constant = y;
  if (lots && lots.setCutLimit) lots.setCutLimit(y);
  renderer.shadowMap.needsUpdate = true;
}
function stepCut(now) {
  const an = cfg.cut.anim;
  if (!an) return;
  const t = Math.min(1, (now - an.t0) / an.dur);
  cfg.cut.y = cutAt(an, now);
  hPlane.constant = cfg.cut.y;
  if (lots && lots.setCutLimit) lots.setCutLimit(cfg.cut.y);
  // carte d'ombre : recalculée par updateShadowClip() seulement quand la coupe d'ombre change (franchissement de dalle)
  // l'étage affiché suit la coupe (descente comme montée) : on voit toujours l'étage meublé que la coupe traverse
  if (an.follow && lots && lots.floors) {
    const kc = shownFloorFor(cfg.cut.y);
    if (kc != null && kc !== an.shown) {
      an.shown = kc; lots.setFloor(kc);
      // franchissement de dalle : fondu sur 3 images depuis l'image d'avant (figée par motionPost) au lieu d'un saut
      startXFade(state.anim ? XF_SLAB : XF_SLAB_STILL);
    }
  }
  invalidate();
  if (t >= 1) { cfg.cut.anim = null; if (an.onEnd) an.onEnd(); }
}

/* ------------------------------ étages ------------------------------ */
function floorInfo(k) { return (lots.floors || []).find((f) => f.key === k) || null; }
function floorCenter(k) {
  const y = lots.floorY(k);
  return new THREE.Vector3(((bounds.floorMinX ?? bounds.minX) + (bounds.floorMaxX ?? bounds.maxX)) / 2, y, (bounds.minZ + Math.min(0, bounds.maxZ)) / 2);
}
// vue plongeante 3/4 sur l'étage, en gardant l'azimut courant (ou avant-gauche par défaut)
function floorPose(k, focus) {
  const tgt = focus ? focus.clone() : floorCenter(k);
  if (focus) { tgt.lerp(floorCenter(k), 0.3); tgt.y = lots.floorY(k); }
  const off = camera.position.clone().sub(controls.target);
  let theta = Math.atan2(off.x, off.z);
  if (!Number.isFinite(theta) || off.lengthSq() < 1) theta = -0.6;
  const portrait = camera.aspect < 1;
  const phi = 0.8;
  // distance qui fait tenir l'emprise de l'étage dans le cadre (zone libre ≈ 62 % de la largeur en desktop)
  const vFov = 40 * DEG, hFov = 2 * Math.atan(Math.tan(vFov / 2) * camera.aspect);
  const need = portrait ? 15 : 23;                     // diagonale utile de l'étage (m)
  const r = THREE.MathUtils.clamp(need / 2 / Math.tan(Math.min(vFov, hFov * (portrait ? 0.95 : 0.62)) / 2), 22, 62) * (focus ? 0.92 : 1);
  const pos = tgt.clone().add(new THREE.Vector3().setFromSphericalCoords(r, phi, theta));
  return { pos, tgt, fov: 40 };
}
function setFloor(k, { fly = true, focus = null, view = 'plan' } = {}) {
  if (k == null) {
    if (cfg.floor == null && !cfg.cut.anim) return;
    cfg.floor = null; cfg.cut.ready = false;
    if (lots.setViewMode) lots.setViewMode('plan');
    cfg.viewMode = 'plan';
    if (!fly) {
      // expérience (fly: false) : elle pilote la coupe elle-même et termine l'animation aussitôt
      lots.setFloor(null);
      animateCut(CUT_TOP(), () => { if (cfg.floor == null) { setCutY(1e4); setSections(false); } });
    } else {
      // remontée : comme la descente, l'étage meublé suit la coupe ; la coupe s'arrête au ras du toit, puis la
      // maquette repasse en vue extérieure (plans retirés) par un fondu, caméra immobile
      const prev = lots.floor ?? null;
      if (cfg.cut.y < 1e3 && Math.abs(riseTop() - cfg.cut.y) < 0.05 && !cfg.cut.anim) {
        // déjà au niveau du toit : passage direct à la vue extérieure, en fondu (image actuelle figée d'abord)
        render(); snapFrame();
        cfg.cut.anim = null; lots.setFloor(null); setCutY(1e4); setSections(false);
        startXFade(XF_STILL);
      } else animateCut(riseTop(), () => {
        if (cfg.floor != null) return;
        lots.setFloor(null); setCutY(1e4); setSections(false);
        if (lots.update) lots.update(10);   // teintes et volumes des lots directement à leur état final (sous le fondu)
        startXFade(state.anim ? XF_SLAB_STILL : XF_STILL);
      }, extRiseDur());
      const an = cfg.cut.anim;
      if (an) { an.follow = true; if (an.shown === undefined) an.shown = prev; an.endSwap = true; }
      motionBegin();
    }
    cfg.walkFloor = null;
    document.body.classList.remove('cut-on');
    syncFloorUI();
    renderMinimapLots();
    if (state.free && !cfg.immersive) ui.views.querySelectorAll('.vbtn').forEach((b) => b.setAttribute('aria-pressed', 'false'));
    if (state.free && !cfg.immersive) setCaption('— / 08', UX2 ? 'Résidence entière' : 'Vue extérieure', UX2 ? EXT_HINT() : 'Choisissez une vignette, un étage ou un logement.');
    updateViewOffsetTarget();
    invalidate(1600);
    return;
  }
  const f = floorInfo(k);
  if (!f) return;
  if (cfg.availability) setAvailability(false);
  const changing = cfg.floor !== k;
  // depuis la vue extérieure : la coupe démarre au niveau du toit-terrasse (le dessus de l'édicule et le plan du toit
  // apparaissent dans un fondu pendant la mise en route, caméra encore immobile, au lieu d'un saut en début de trajet)
  const fromExt = changing && cfg.cut.y > 1e3 && view !== 'walk' && fly && !REDUCED_MOTION && (!nav || nav.mode === 'orbit') && !!composer;
  if (fromExt) { render(); snapFrame(); }   // image extérieure actuelle, figée pour le fondu
  cfg.floor = k;
  document.body.classList.add('cut-on');
  if (UX2) { hideWelcome(); if (isMobile() && view !== 'walk') showPane('floors', true); }
  setSections(true);
  cfg.viewMode = view;
  if (lots.setViewMode) lots.setViewMode(view);
  const target = view === 'walk' ? walkCeiling(k) : f.cutY;
  const onReady = () => { if (cfg.floor === k) { lots.setFloor(k); cfg.cut.ready = true; updateLabelSet(); applyLotFilter(); invalidate(400); } };
  if (changing || !cfg.cut.ready) {
    // le plan et les étiquettes n'apparaissent qu'une fois la coupe arrivée à l'étage ;
    // en visite à pied, l'étage est affiché tout de suite (on y entre en fondu)
    cfg.cut.ready = false;
    const prev = fromExt ? shownFloorFor(riseTop()) : (lots.floor ?? null);
    lots.setFloor(view === 'walk' ? k : prev);
    updateLabelSet();
    // caméra et coupe partent et arrivent ensemble, sur la même courbe (sinon la caméra glisse encore
    // une seconde après la coupe et les étiquettes apparaissent pendant qu'elle bouge)
    let camDur = 0;
    if (fly) { state.free = true; camDur = flyTo(floorPose(k, focus), { duration: REDUCED_MOTION ? 0 : 1.0 }); fly = false; if (camDur > 0 && (!nav || nav.mode === 'orbit')) motionBegin(); }   // changement d'étage : 1 s, net
    animateCut(target, onReady, camDur > 0 && camDur < 2.2 ? camDur * 1000 : undefined);
    if (view !== 'walk' && cfg.cut.anim) { cfg.cut.anim.follow = true; cfg.cut.anim.shown = prev; }
    if (fromExt) startXFade(XF_STILL);
  } else if (Math.abs(cfg.cut.y - target) > 0.01) animateCut(target);
  if (fly) { state.free = true; flyTo(floorPose(k, focus)); }
  if (nav && nav.setHome) nav.setHome(floorCenter(k));
  refreshBoxes();
  if (view !== 'walk') floorCaption(k);
  syncFloorUI();
  renderMinimapLots();
  updateViewOffsetTarget();
  invalidate(1600);
}
const DRONE_ONLY = new Set(['corps', 'socle', 'lame', 'toiture', 'edicule']);   // édicule : parois de visite dans lots.js (débouché de l'escalier)
// Toit-terrasse de l'attique (building.js, « Mobilier de la terrasse » et grands bacs) : emprises au sol pour
// la balade (le mobilier et les bacs appartiennent à building.js, que lots.collisionBoxes() ne couvre pas)
let roofBoxCache = null;
function roofTerraceBoxes() {
  if (roofBoxCache) return roofBoxCache;
  const out = [], D = 12.45, SX = 1.2, X = (v) => v * SX, mb = (x0, x1, z0, z1, h) => out.push({ kind: 'meuble', min: [x0, D, z0], max: [x1, D + h, z1] });
  mb(X(0.8) - 1.1, X(0.8) + 1.1, -5.5, -4.6, 0.62);            // canapé 3 places
  mb(X(-0.95) - 0.45, X(-0.95) + 0.45, -4.18, -3.32, 0.62);    // fauteuils
  mb(X(2.55) - 0.45, X(2.55) + 0.45, -4.18, -3.32, 0.62);
  mb(X(0.8) - 0.6, X(0.8) + 0.6, -4.05, -3.45, 0.38);          // table basse
  mb(X(1.4) - 1.0, X(1.4) + 1.0, -2.65, -0.5, 0.88);           // table de 8 et ses chaises, jusqu’au garde-corps (pas de passage de 30 cm derrière les dossiers)
  for (const q of (building && building.userData && building.userData.planters) || []) {
    if (q.kind !== 'roof') continue;
    out.push({ kind: 'meuble', min: [q.x - q.w / 2 - 0.035, D, q.z - q.d / 2 - 0.035], max: [q.x + q.w / 2 + 0.035, q.y + 0.06, q.z + q.d / 2 + 0.035] });
  }
  roofBoxCache = out;
  return out;
}
function boxesFor(mode) {
  if (!lots.collisionBoxes) return [];
  try {
    const all = lots.collisionBoxes() || [];
    return mode === 'drone' ? all : all.filter((b) => !DRONE_ONLY.has(b.kind)).concat(roofTerraceBoxes());
  } catch (e) { return []; }
}
function refreshBoxes(mode) {
  if (!nav || navIsStub || !nav.setColliders) return;
  nav.setColliders({ boxes: boxesFor(mode || nav.mode) });
}
// balade au RDC, dehors (rue, jardin, allée) : la résidence entière, sans coupe — tous les étages, façades, toiture ;
// retour à la coupe du RDC en rentrant. Bascule par fondu de l'image (caméra en mouvement : 3 images)
let _outTick = 0;
function updateOutdoorWalk() {
  const walk = nav && nav.mode === 'walk' && cfg.walkFloor === 0 && !cfg.immersive;
  // vitrage vu de dehors, de jour : sombre et réfléchissant ; clair dès qu'on est dans un logement
  if (M.glass && M.glass.userData.uDayOut) { const inside = (nav && (nav.mode === 'walk' || nav.mode === 'look') && !cfg.outdoor) || IN.k > 0.01; M.glass.userData.uDayOut.value = inside ? 0 : (state.sun ? state.sun.day : 1); }
  if (!walk) { if (cfg.outdoor && M.glass && M.glass.userData.uOut) M.glass.userData.uOut.value = 0; cfg.outdoor = false; return; }
  if ((++_outTick % 3) !== 0 && !cfg.outdoor) return;
  const p = camera.position, m = 0.35;
  // emprise du rez-de-chaussée (socle) : sous les balcons en débord, devant la porte, on est déjà dehors
  const x0 = bounds.floorMinX ?? bounds.minX, x1 = bounds.floorMaxX ?? bounds.maxX, z1 = bounds.socleMaxZ ?? bounds.maxZ;
  const out = p.x < x0 - m || p.x > x1 + m || p.z < bounds.minZ - m || p.z > z1 + m;
  if (out === !!cfg.outdoor || cfg.cut.anim) return;
  render(); snapFrame();
  cfg.outdoor = out;
  MOTION.graceUntil = performance.now() + 1200;   // bascule (carte d'ombre, étages) : non comptée dans la cadence
  if (M.glass && M.glass.userData.uOut) M.glass.userData.uOut.value = out ? 1 : 0;
  if (out) { setCutY(1e4); setSections(false); setCaption(`Extérieur · à pied`, 'Rue', 'Joystick, ZQSD ou flèches pour marcher · Échap pour sortir.'); }
  else {
    setSections(true); setCutY(walkCeiling(0));
    const r = interiorAt(p.x, p.z, 0);
    setCaption(`${LEVEL_NAME(0)} · à pied`, (r && r.name) || 'Palier', 'Joystick, ZQSD ou flèches pour marcher · Échap pour sortir.');
  }
  startXFade(state.anim ? XF_SLAB : XF_SLAB_STILL);
  invalidate();
}
function walkCeiling(k) {
  try {
    if (lots.walkCeilingY) {
      const y = lots.walkCeilingY(k);
      if (Number.isFinite(y)) return y + 0.02;
      if (y === null && k === 4) return CUT_TOP();   // toit-terrasse à ciel ouvert : pas de coupe (édicule entier)
    }
  } catch (e) { /* repli */ }
  return lots.floorY(k) + 2.5;
}
// nom d'étage en clair : « R+2 » → « 2e étage »
function floorLong(f) {
  const m = /^R\+(\d+)$/.exec(f.name || '');
  if (m) return +m[1] === 1 ? '1er étage' : `${m[1]}e étage`;
  if (/^RDC$/i.test(f.name || '')) return 'Rez-de-chaussée';
  if (/^Toit$/i.test(f.name || '')) return 'Toit-terrasse';
  return f.name;
}
function floorCaption(k) {
  const f = floorInfo(k);
  if (!f) return;
  const fl = allLots().filter((d) => d.level === k);
  const dispo = fl.filter((d) => d.status === 'disponible').length;
  const commun = ((lotsData && lotsData.communs) || []).find((c) => c.level === k);
  if (UX2) {
    const nm = floorLong(f);
    setCaption(`${nm} · vu de dessus`, fl.length ? `${nm} : ${fl.length} logement${fl.length > 1 ? 's' : ''}` : (commun ? commun.label : nm),
      fl.length ? `${dispo ? `${dispo} disponible${dispo > 1 ? 's' : ''}` : 'Complet'} · ${TOUCH ? 'touchez' : 'cliquez'} un logement pour ouvrir sa fiche.` : (commun ? commun.items.join(' · ') : ''));
    return;
  }
  setCaption(`${f.name} · en coupe`, fl.length ? `${f.name} — ${fl.length} logement${fl.length > 1 ? 's' : ''}` : (commun ? commun.label : f.name),
    fl.length ? `${dispo} disponible${dispo > 1 ? 's' : ''} · survolez ou touchez un logement pour sa fiche.` : (commun ? commun.items.join(' · ') : ''));
}
function stepFloor(dir) {
  const keys = (lots.floors || []).map((f) => f.key).sort((a, b) => a - b);
  if (!keys.length) return;
  if (cfg.floor == null) { setFloor(dir > 0 ? keys[keys.length - 1] : keys[1] ?? keys[0]); return; }
  const i = keys.indexOf(cfg.floor) + (dir > 0 ? 1 : -1);
  if (i >= 0 && i < keys.length) setFloor(keys[i]);
}
function onFloorButton(k) {
  if (cfg.floor === k) {
    // reclic sur l'étage actif : on ferme la fiche et on recadre l'étage (« Extérieur » sert à sortir)
    closeSheet();
    if (nav && nav.mode !== 'orbit') setNavMode('orbit');
    else { state.free = true; flyTo(floorPose(k)); }
    if (cfg.viewMode === 'walk') setFloor(k, { fly: false, view: 'plan' });
    return;
  }
  setFloor(k);
}
let floorUiT = 0;
function syncFloorUI() {
  ui.floorList.classList.add('instant'); clearTimeout(floorUiT); floorUiT = setTimeout(() => ui.floorList.classList.remove('instant'), 1500);
  ui.floorList.querySelectorAll('.lvl').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.key === String(cfg.floor ?? 'ext'))));
  syncBack();
  updateLabelSet();
}

/* -------------------------- disponibilités -------------------------- */
function setAvailability(on) {
  cfg.availability = !!on;
  if (on && cfg.floor != null) setFloor(null, { fly: false });
  lots.setMode(on ? 'availability' : 'none');
  if (ui.tAvail) ui.tAvail.setAttribute('aria-pressed', String(cfg.availability));
  if (on) {
    const n = allLots().filter((d) => d.status === 'disponible').length;
    setCaption('Disponibilités', `${n} logement${n > 1 ? 's' : ''} disponible${n > 1 ? 's' : ''}`, UX2 ? `En façade : vert disponible, orange réservé, rouge vendu. ${TOUCH ? 'Touchez' : 'Cliquez'} un logement pour ouvrir sa fiche.` : 'Couleurs en façade : disponible, réservé, vendu. Touchez un volume pour sa fiche.');
  } else if (cfg.floor == null && ui.capN.textContent === 'Disponibilités') {
    setCaption('— / 08', UX2 ? 'Résidence entière' : 'Vue extérieure', UX2 ? EXT_HINT() : 'Choisissez une vignette, un étage ou un logement.');
  }
  updateLabelSet();
  invalidate(400);
}

/* ------------------------- sélection et fiche ------------------------- */
function selectLot(id, { fly = true, open = true } = {}) {
  const L = lotData(id);
  if (!L) return;
  ui.tip.hidden = true;
  if (UX2) { hideWelcome(); if (String(id) !== cfg.selected) ui.sheet.classList.remove('full'); }
  if (cfg.immersive) {
    // sélection pendant la vue depuis un lot : on quitte l'interface immersive
    cfg.immersive = null;
    document.body.classList.remove('immersive');
    syncBack();
    if (nav && !navIsStub && nav.mode === 'look') { const pose = floorPose(L.level, L.center); nav.setMode('orbit', { target: pose.tgt.toArray(), position: pose.pos.toArray() }); fly = false; }
  }
  cfg.selected = String(id);
  lots.setSelected(cfg.selected);
  if (open) openSheet(cfg.selected);
  if (cfg.floor !== L.level || cfg.viewMode === 'walk') setFloor(L.level, { fly, focus: L.center });
  else if (fly) { state.free = true; flyTo(floorPose(L.level, L.center)); }
  ui.lotList.querySelectorAll('.lcard').forEach((c) => c.setAttribute('aria-current', String(c.dataset.id === cfg.selected)));
  ui.brand.href = `../index.html?lot=${encodeURIComponent(cfg.selected)}#logements`;
  applyLotFilter();
  updateLabelSet();
  updateViewOffsetTarget();
  invalidate(300);
}
let sheetOrigin = null;
function closeSheet() {
  if (ui.sheet.hidden && !cfg.selected) return;
  const hadFocus = UX2 && !ui.sheet.hidden && ui.sheet.contains(document.activeElement);
  ui.sheet.hidden = true;
  ui.sheet.classList.remove('full');
  document.body.classList.remove('sheet-open');
  // le focus revient à l'élément qui a ouvert la fiche (ou à la maquette s'il a disparu)
  if (hadFocus) { const o = sheetOrigin && sheetOrigin.isConnected && sheetOrigin !== document.body ? sheetOrigin : renderer.domElement; try { o.focus({ preventScroll: true }); } catch (e) { /* sans focus */ } }
  sheetOrigin = null;
  cfg.selected = null; lots.setSelected(null);
  ui.brand.href = '../index.html';
  ui.lotList.querySelectorAll('.lcard').forEach((c) => c.setAttribute('aria-current', 'false'));
  applyLotFilter();
  updateLabelSet();
  updateViewOffsetTarget();
  invalidate(200);
}
function planSVG(L, rooms, caption) {
  rooms = (rooms || []).filter((r) => Array.isArray(r.poly) && r.poly.length > 2);
  const zone = lotsData.zones && lotsData.zones[L.zone] && lotsData.zones[L.zone].poly;
  const shapes = rooms.length ? rooms : (zone ? [{ name: `${L.typo} · ${L.surface} m²`, poly: zone }] : []);
  if (!shapes.length) return '';
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const r of shapes) for (const [x, z] of r.poly) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
  const pad = 0.8, w = x1 - x0 + pad * 2, h = z1 - z0 + pad * 2 + 1.2, fsMax = Math.max(w, h) / 30;
  const tint = (n) => /séjour|salon|cuisine/i.test(n) ? '#efe2c9' : /chambre|suite/i.test(n) ? '#e7eadf' : /bain|eau|wc|douche/i.test(n) ? '#dce7ee'
    : /balcon|loggia|terrasse/i.test(n) ? '#e3ecd8' : /entrée|dégagement|couloir|palier/i.test(n) ? '#ecebe6' : '#ebe5da';
  const parts = shapes.map((r) => {
    const [cx, cz] = polyCentroid(r.poly);
    let ar = 0; r.poly.forEach(([xa, za], i) => { const [xb, zb] = r.poly[(i + 1) % r.poly.length]; ar += xa * zb - xb * za; });
    const fs = Math.min(fsMax, Math.max(fsMax * 0.55, Math.sqrt(Math.abs(ar / 2)) * 0.2));   // petites pièces : texte réduit
    const pts = r.poly.map(([x, z]) => `${x.toFixed(2)},${z.toFixed(2)}`).join(' ');
    const surf = r.surface ? `<tspan x="${cx.toFixed(2)}" dy="${(fs * 1.15).toFixed(2)}" fill="#6b6a64">${esc(String(r.surface).replace('.', ','))} m²</tspan>` : '';
    return `<polygon points="${pts}" fill="${tint(r.name || '')}" stroke="#2a2b2c" stroke-width="${(fsMax * 0.12).toFixed(3)}" stroke-linejoin="round"/>
      <text x="${cx.toFixed(2)}" y="${(cz - (r.surface ? fs * 0.3 : -fs * 0.3)).toFixed(2)}" font-size="${fs.toFixed(2)}" text-anchor="middle" font-family="Jost,sans-serif" font-weight="600" fill="#2a2b2c">${esc(r.name)}${surf}</text>`;
  }).join('');
  const st = statusOf(L.status);
  return `<svg viewBox="${(x0 - pad).toFixed(2)} ${(z0 - pad).toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)}" role="img" aria-label="${esc(caption)} du logement ${esc(L.id)}">
    ${parts}
    <rect x="${(x0 - pad * 0.4).toFixed(2)}" y="${(z0 - pad * 0.4).toFixed(2)}" width="${(x1 - x0 + pad * 0.8).toFixed(2)}" height="${(z1 - z0 + pad * 0.8).toFixed(2)}" fill="none" stroke="${st.color}" stroke-width="${(fsMax * 0.16).toFixed(3)}" stroke-dasharray="${(fsMax * 0.5).toFixed(2)} ${(fsMax * 0.35).toFixed(2)}" rx="${(fsMax * 0.3).toFixed(2)}"/>
    <text x="${((x0 + x1) / 2).toFixed(2)}" y="${(z1 + pad + fsMax * 0.9).toFixed(2)}" font-size="${(fsMax * 0.8).toFixed(2)}" text-anchor="middle" font-family="Jost,sans-serif" letter-spacing="${(fsMax * 0.15).toFixed(2)}" fill="#8a877f">RUE · SUD ↓</text>
  </svg>`;
}
// fiche (interface refondue) : une action principale (visiter), la vue en second, le contact ensuite ;
// sur téléphone en portrait, la poignée déplie la fiche (aperçu → détail)
function sheetHTML(L, o) {
  const full = ui.sheet.classList.contains('full');
  const terr = (L.exterieurs || []).some((e) => /terrasse/i.test(e.type || '')) && !(L.exterieurs || []).some((e) => /balcon/i.test(e.type || ''));
  const eye = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="2.8"/></svg>';
  const man = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="13" cy="4.5" r="1.8"/><path d="M9 21l2.5-6 2.5 2v4M11.5 15l1-5.5 3 3 3 1M12.5 9.5L9 11l-1.5 3"/></svg>';
  const arrow = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>';
  const visit = `<button class="btn-l ${o.sold ? '' : 'main'}" data-act="walk" ${navIsStub ? 'disabled' : ''}>${man}<span class="lg">Visiter ce logement à pied</span><span class="sm">Visiter à pied</span></button>`;
  const view = L.viewpoint ? `<button class="btn-l" data-act="view">${eye}<span class="lg">Voir la vue depuis ${terr ? 'la terrasse' : 'le balcon'}</span><span class="sm">Vue ${terr ? 'terrasse' : 'balcon'}</span></button>` : '';
  const contact = `<a class="btn-l ${o.sold ? 'main' : 'alt'}" href="${o.href}"><span class="lg">${o.sold ? 'Être prévenu·e d’une revente' : `Être recontacté·e pour le lot ${esc(L.id)}`}</span><span class="sm">${o.sold ? 'Être prévenu·e' : 'Être recontacté·e'}</span>${arrow}</a>`;
  return `
    <button class="sh-grip" type="button" data-act="grip" aria-expanded="${full}" aria-controls="sheetBody"><i aria-hidden="true"></i><span>${full ? 'Réduire la fiche' : 'Voir le plan et le détail'}</span></button>
    <div class="sh-in" id="sheetBody">
    <div class="sh-top">
      <div>
        <div class="sh-k">${esc(LEVEL_NAME(L.level))} · ${esc(ZONE_LABEL[L.zone] || '')}${L.attique ? ' · attique' : ''}</div>
        <h2 id="shT" tabindex="-1">Lot <em>${esc(L.id)}</em></h2>
        <div class="sh-sub">${esc(L.typo)} · ${esc(L.surface)} m² · <span class="stt" style="--c:${o.st.color}">${esc(o.st.label)}</span></div>
      </div>
      <div class="sh-acts">
        <button class="ib" data-act="close" aria-label="Fermer la fiche" title="Fermer (Échap)"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
      </div>
    </div>
    ${o.price}
    <div class="facts">
      <div><b>${esc(L.surface)} m²</b><span>habitables</span></div>
      <div><b>${esc(parseInt(String(L.typo || '').replace(/\D/g, ''), 10) || '—')}</b><span>pièces · ${esc(L.typo)}</span></div>
      <div><b>${o.extTotal ? o.extTotal + ' m²' : '—'}</b><span>extérieurs</span></div>
    </div>
    <div class="sh-tools">
      <button class="chip fav" data-act="fav" aria-pressed="${o.fav}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/></svg>${o.fav ? 'Dans mes favoris' : 'Favori'}</button>
      <button class="chip" data-act="cmp" aria-pressed="${o.cmp}"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="7" height="14" rx="1"/><rect x="14" y="5" width="7" height="14" rx="1"/></svg>Comparer</button>
      <button class="chip d-only" data-act="sun"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2"/></svg>Ensoleillement</button>
    </div>
    <div class="sh-h">Plan · ${esc(LEVEL_NAME(L.level))}</div>
    <div class="plan">${planSVG(L, o.here.length ? o.here : o.all, 'Plan')}</div>
    ${o.other.length ? `<div class="sh-h">Plan · ${esc(o.otherLevelName === 'Toit' ? 'niveau toit' : o.otherLevelName)}</div><div class="plan">${planSVG(L, o.other, 'Plan du niveau toit')}</div>` : ''}
    <details class="rooms-d"${isMobile() ? '' : ' open'}><summary>Pièces et surfaces</summary><ul class="rooms">${o.roomsHTML}</ul></details>
    ${o.ext ? `<div class="sh-h">Extérieurs</div><div class="exts">${o.ext}</div>` : ''}
    ${L.orientation ? `<div class="sh-h">Orientation</div><p style="font-size:14px">${esc(L.orientation)}</p>` : ''}
    ${cfg.cmp.length === 2 && o.cmp ? `<div class="cta" style="margin-top:16px"><button class="btn-l" data-act="cmpgo">Comparer les lots ${esc(cfg.cmp[0])} et ${esc(cfg.cmp[1])}</button></div>` : ''}
    </div>
    <div class="sh-foot">
      <div class="cta">${o.sold ? contact + visit + view : visit + view + contact}</div>
      <p class="sh-note">Plans, surfaces et prix indicatifs, non contractuels.</p>
    </div>`;
}
function openSheet(id) {
  const L = lotData(id);
  if (!L) return;
  const st = statusOf(L.status), sold = L.status === 'vendu';
  // pièces de l'étage du lot ; celles d'un autre niveau (toit-terrasse du 302) forment un second plan
  const all = (L.rooms || []).filter((r) => r.name);
  const here = all.filter((r) => r.level == null || r.level === L.level);
  const other = (L.roomsOther && L.roomsOther.length ? L.roomsOther : all.filter((r) => r.level != null && r.level !== L.level));
  const roomRow = (r) => `<li><span>${esc(r.name)}</span><span>${r.surface ? esc(String(r.surface).replace('.', ',')) + ' m²' : ''}</span></li>`;
  const roomsHTML = here.length && here.some((r) => r.surface)
    ? here.map(roomRow).join('') + (other.length ? `<li style="border:0;padding-top:10px;color:rgba(255,255,255,.6);font-size:12px;letter-spacing:.14em;text-transform:uppercase"><span>Niveau toit</span><span></span></li>${other.map(roomRow).join('')}` : '')
    : (L.pieces || []).map((p) => `<li><span>${esc(p)}</span><span></span></li>`).join('');
  const ext = (L.exterieurs || []).map((e) => `<span>${esc(e.type)} · ${esc(e.surface)} m²</span>`).join('');
  const extTotal = (L.exterieurs || []).reduce((a, e) => a + (e.surface || 0), 0);
  const price = sold ? '<div class="price sold"><span>Prix</span><b>Vendu</b></div>'
    : `<div class="price"><span>${L.status === 'reserve' ? 'Réservé · prix' : 'Prix'}</span><b>${L.prix ? FMT_EUR.format(L.prix) : 'Nous consulter'}</b></div>`;
  const fav = cfg.favs.has(String(L.id)), cmp = cfg.cmp.includes(String(L.id));
  const otherLevelName = other.length ? (other[0].level != null ? LEVEL_NAME(other[0].level) : 'Niveau toit') : '';
  const href = sold ? `../index.html?lot=${encodeURIComponent(L.id)}&revente=1#contact` : `../index.html?lot=${encodeURIComponent(L.id)}#contact`;
  ui.sheet.innerHTML = UX2 ? sheetHTML(L, { st, sold, price, fav, cmp, here, all, other, otherLevelName, roomsHTML, ext, extTotal, href }) : `
    <div class="sh-in" id="sheetBody">
    <div class="sh-top">
      <div>
        <div class="sh-k">${esc(LEVEL_NAME(L.level))} · ${esc(ZONE_LABEL[L.zone] || '')}${L.attique ? ' · attique' : ''}</div>
        <h2 id="shT" tabindex="-1">Lot <em>${esc(L.id)}</em></h2>
        <div class="sh-sub">${esc(L.typo)} · ${esc(L.surface)} m² · <span class="stt" style="--c:${st.color}">${esc(st.label)}</span></div>
      </div>
      <div class="sh-acts">
        <button class="ib star" data-act="fav" aria-pressed="${fav}" aria-label="${fav ? 'Retirer des favoris' : 'Ajouter aux favoris'}" title="Favori"><svg viewBox="0 0 24 24"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/></svg></button>
        <button class="ib" data-act="cmp" aria-pressed="${cmp}" aria-label="Comparer ce logement" title="Comparer"><svg viewBox="0 0 24 24"><rect x="3" y="5" width="7" height="14" rx="1"/><rect x="14" y="5" width="7" height="14" rx="1"/></svg></button>
        <button class="ib" data-act="close" aria-label="Fermer la fiche" title="Fermer (Échap)"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
      </div>
    </div>
    ${price}
    <div class="facts">
      <div><b>${esc(L.surface)} m²</b><span>habitables</span></div>
      <div><b>${esc(parseInt(String(L.typo || '').replace(/\D/g, ''), 10) || '—')}</b><span>pièces · ${esc(L.typo)}</span></div>
      <div><b>${extTotal ? extTotal + ' m²' : '—'}</b><span>extérieurs</span></div>
    </div>
    <div class="sh-h">Plan · ${esc(LEVEL_NAME(L.level))}</div>
    <div class="plan">${planSVG(L, here.length ? here : all, 'Plan')}</div>
    ${other.length ? `<div class="sh-h">Plan · ${esc(otherLevelName === 'Toit' ? 'niveau toit' : otherLevelName)}</div><div class="plan">${planSVG(L, other, 'Plan du niveau toit')}</div>` : ''}
    <details class="rooms-d"${isMobile() ? '' : ' open'}><summary>Pièces et surfaces</summary><ul class="rooms">${roomsHTML}</ul></details>
    ${ext ? `<div class="sh-h">Extérieurs</div><div class="exts">${ext}</div>` : ''}
    ${L.orientation ? `<div class="sh-h">Orientation</div><p style="font-size:14px">${esc(L.orientation)}</p>` : ''}
    ${cfg.cmp.length === 2 && cmp ? `<div class="cta" style="margin-top:16px"><button class="btn-l" data-act="cmpgo"><svg viewBox="0 0 24 24"><rect x="3" y="5" width="7" height="14" rx="1"/><rect x="14" y="5" width="7" height="14" rx="1"/></svg>Comparer les lots ${esc(cfg.cmp[0])} et ${esc(cfg.cmp[1])}</button></div>` : ''}
    </div>
    <div class="sh-foot">
      <div class="cta">
        <div class="row2">
          <button class="btn-l" data-act="view"><svg viewBox="0 0 24 24"><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="2.8"/></svg>Vue depuis le lot</button>
          <button class="btn-l" data-act="walk" ${navIsStub ? 'disabled' : ''}><svg viewBox="0 0 24 24"><circle cx="13" cy="4.5" r="1.8"/><path d="M9 21l2.5-6 2.5 2v4M11.5 15l1-5.5 3 3 3 1M12.5 9.5L9 11l-1.5 3"/></svg>Visiter à pied</button>
        </div>
        <a class="btn-l main" href="${href}">${sold ? 'Être prévenu·e d’une revente' : 'Je suis intéressé·e'}<svg viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6"/></svg></a>
      </div>
      <p class="sh-note">Plans, surfaces et prix indicatifs, non contractuels.</p>
    </div>`;
  ui.sheet.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', () => {
    const a = b.dataset.act;
    if (a === 'close') closeSheet();
    else if (a === 'fav') { toggleFav(L.id); openSheet(L.id); }
    else if (a === 'cmp') { toggleCmp(L.id); openSheet(L.id); }
    else if (a === 'view') viewFromLot(L.id);
    else if (a === 'walk') visitLot(L.id);
    else if (a === 'cmpgo') openCompare();
    else if (a === 'sun') toggleSun(true);
    else if (a === 'grip') {
      const full = !ui.sheet.classList.contains('full');
      ui.sheet.classList.toggle('full', full);
      b.setAttribute('aria-expanded', String(full));
      b.querySelector('span').textContent = full ? 'Réduire la fiche' : 'Voir le plan et le détail';
    }
  }));
  const wasHidden = ui.sheet.hidden;
  ui.sheet.hidden = false;
  document.body.classList.add('sheet-open');
  if (wasHidden) { sheetOrigin = document.activeElement; const h = $('shT'); if (h) h.focus({ preventScroll: true }); }
  updateViewOffsetTarget();
}
function toggleFav(id) {
  id = String(id);
  if (cfg.favs.has(id)) cfg.favs.delete(id); else cfg.favs.add(id);
  try { localStorage.setItem('canopee-favs', JSON.stringify([...cfg.favs])); } catch (e) { /* stockage indisponible */ }
  renderLotList();
}
function toggleCmp(id) {
  id = String(id);
  const i = cfg.cmp.indexOf(id);
  if (i >= 0) cfg.cmp.splice(i, 1); else { cfg.cmp.push(id); if (cfg.cmp.length > 2) cfg.cmp.shift(); }
  renderCmpBar();
  renderLotList();
}
function renderCmpBar() {
  ui.cmpBar.hidden = cfg.cmp.length === 0;
  ui.cmpTxt.textContent = cfg.cmp.length === 2 ? `Lots ${cfg.cmp.join(' et ')}` : `Lot ${cfg.cmp[0] || ''} · choisissez-en un second`;
  ui.cmpGo.disabled = cfg.cmp.length < 2;
}
function openCompare() {
  const [a, b] = cfg.cmp.map(lotData);
  if (!a || !b) return;
  const ext = (L) => (L.exterieurs || []).map((e) => `${e.type} ${e.surface} m²`).join(', ') || '—';
  const pr = (L) => (L.status === 'vendu' ? 'Vendu' : L.prix ? FMT_EUR.format(L.prix) : '—');
  const ppm = (L) => (L.status !== 'vendu' && L.prix ? FMT_EUR.format(Math.round(L.prix / L.surface)) + ' / m²' : '—');
  const sa = a.surface >= b.surface, sb = b.surface >= a.surface;
  const rows = [
    ['Étage', LEVEL_NAME(a.level), LEVEL_NAME(b.level)],
    ['Typologie', a.typo, b.typo],
    ['Surface', `<span class="${sa ? 'best' : ''}">${a.surface} m²</span>`, `<span class="${sb ? 'best' : ''}">${b.surface} m²</span>`],
    ['Extérieurs', ext(a), ext(b)],
    ['Orientation', a.orientation || '—', b.orientation || '—'],
    ['Statut', `<span class="stt" style="--c:${statusOf(a.status).color}">${statusOf(a.status).label}</span>`, `<span class="stt" style="--c:${statusOf(b.status).color}">${statusOf(b.status).label}</span>`],
    ['Prix', pr(a), pr(b)],
    ['Prix au m²', ppm(a), ppm(b)],
  ];
  ui.cmpTable.innerHTML = `<table><thead><tr><th></th><th scope="col">Lot ${esc(a.id)}</th><th scope="col">Lot ${esc(b.id)}</th></tr></thead>
    <tbody>${rows.map((r) => `<tr><th scope="row">${r[0]}</th><td>${r[1]}</td><td>${r[2]}</td></tr>`).join('')}</tbody></table>`;
  openModal(ui.cmpDlg);
}
function openModal(d) {
  if (!d.open) d.showModal();
  if (nav && nav.setEnabled) nav.setEnabled(false);
}
let toastTimer = 0;
function toast(msg, ms = 4200) {
  ui.toast.textContent = msg;
  ui.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { ui.toast.hidden = true; }, ms);
}

/* --------------------- vue depuis le lot, visite à pied --------------------- */
function viewFromLot(id) {
  const L = lotData(id);
  if (!L || !L.viewpoint) return;
  if (cfg.availability) setAvailability(false);
  const back = { floor: cfg.floor, lot: String(L.id) };
  const pos = new THREE.Vector3(...L.viewpoint.pos), far = new THREE.Vector3(...L.viewpoint.tgt);
  const d = far.clone().sub(pos);
  const yaw = Math.atan2(-d.x, -d.z), pitch = Math.atan2(d.y, Math.hypot(d.x, d.z));
  // la coupe disparaît : on regarde depuis le vrai balcon
  if (cfg.floor != null) setFloor(null, { fly: false });
  enterImmersive(back);
  setCaption(`Lot ${L.id}`, 'Vue depuis le logement', `${(L.exterieurs || []).map((e) => e.type).join(' et ') || 'Depuis le séjour'} · orientation ${L.orientation || ''}`.trim());
  if (nav && !navIsStub) {
    nav.setMode('look', { pos, yaw, pitch, fov: camera.aspect < 1 ? 75 : THREE.MathUtils.clamp(L.viewpoint.fov || 60, 50, 70), fade: true, onExit: () => exitImmersive() });
    if (nav.setOnLookMove) nav.setOnLookMove(() => walkFromView(String(L.id)));
  } else {
    const tgt = pos.clone().add(d.normalize().multiplyScalar(3));
    state.free = true;
    flyTo({ pos, tgt, fov: L.viewpoint.fov || 60 });
  }
}
function enterImmersive(back) {
  cfg.immersive = back;
  document.body.classList.add('immersive');
  ui.backBtn.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>Retour au lot ${esc(back.lot)}`;
  syncBack();
  ui.backBtn.focus({ preventScroll: true });
  updateViewOffsetTarget();
}
function exitImmersive() {
  const back = cfg.immersive;
  if (!back) return;
  cfg.immersive = null;
  document.body.classList.remove('immersive');
  syncBack();
  updateViewOffsetTarget();
  // retour à l'étage du lot, fiche ouverte
  const L = lotData(back.lot);
  if (nav && !navIsStub && nav.mode !== 'orbit') {
    const pose = floorPose(L.level, L.center);
    nav.setMode('orbit', { target: pose.tgt.toArray(), position: pose.pos.toArray() });
  }
  selectLot(back.lot, { fly: !nav || navIsStub });
}
// depuis « Vue depuis le lot », avancer fait entrer en visite à pied à l'endroit où l'on se tient
function walkFromView(id) {
  const L = lotData(id);
  if (!L || !nav || navIsStub) return;
  cfg.immersive = null;
  document.body.classList.remove('immersive');
  cfg.visit = String(L.id);
  updateViewOffsetTarget();
  const c = camera.position, e = new THREE.Euler().setFromQuaternion(camera.quaternion, 'YXZ');
  // niveau de marche = celui du point de vue (attique : le toit-terrasse privatif, niveau 4, et non le R+3 en dessous)
  let k = L.level;
  try { if (L.attique && Number.isFinite(lots.floorY(4)) && c.y > lots.floorY(4) + 0.8) k = 4; } catch (e2) { /* niveau du lot */ }
  setFloor(k, { fly: false, view: 'walk' });
  cfg.walkFloor = k;
  refreshBoxes('walk');
  const fy = (() => { try { const f = lots.walkFloorAt && lots.walkFloorAt(k, c.x, c.z); return Number.isFinite(f) ? f : lots.floorY(k); } catch (e2) { return lots.floorY(k); } })();
  const y = fy + 1.65;
  // le point de vue est souvent au bord du balcon ou dans une loggia : on marche sur place si l'on peut
  // y faire quelques pas (zone praticable connexe, portes-fenêtres comprises), sinon on entre au séjour
  let pos = [c.x, y, c.z], moved = false;
  const D = nav.debug;
  if (D && D.walkResolve && L.entry) {
    // remplissage depuis le point (maille 10 cm, jusqu'à 5 m) : 2,5 m² atteignables suffisent — une loggia
    // de 2,6 m² ouverte sur le séjour dépasse largement ce seuil dès que la porte-fenêtre est franchissable
    const s = 0.1, R = 50, N = 2 * R + 1, NEED = 250, seen = new Uint8Array(N * N), st = [R * N + R];
    const o = { x: c.x, z: c.z };   // origine de la maille = point de départ retenu (ci-dessous)
    const free = (i, j) => { const q = { x: o.x + (i - R) * s, z: o.z + (j - R) * s }; D.walkResolve(q, y); return Math.hypot(q.x - o.x - (i - R) * s, q.z - o.z - (j - R) * s) < 1e-3; };
    let n = 0;
    // point de vue légèrement dans un obstacle (jardinière, garde-corps) : on part du point libre le plus proche
    const q0 = { x: c.x, z: c.z }; D.walkResolve(q0, y);
    if (Math.hypot(q0.x - c.x, q0.z - c.z) < 0.35) { pos = [q0.x, y, q0.z]; moved = Math.hypot(q0.x - c.x, q0.z - c.z) > 1e-3; }
    else {
      // dans un meuble (table de terrasse…) : point libre le plus proche, jusqu'à 1,5 m
      let best = null;
      for (let r = 0.1; r <= 1.5 && !best; r += 0.1) {
        for (let a = 0; a < 16; a++) {
          const qx = c.x + r * Math.cos(a * Math.PI / 8), qz = c.z + r * Math.sin(a * Math.PI / 8), q = { x: qx, z: qz };
          D.walkResolve(q, y);
          if (Math.hypot(q.x - qx, q.z - qz) < 1e-3) { best = [qx, qz]; break; }
        }
      }
      if (best) { pos = [best[0], y, best[1]]; moved = true; }
    }
    o.x = pos[0]; o.z = pos[2];
    const i0 = R, j0 = R;
    if (free(i0, j0)) { seen[j0 * N + i0] = 1; } else st.length = 0;
    while (st.length && n < NEED) {
      const kk0 = st.shift(), i = kk0 % N, j = (kk0 / N) | 0; n++;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const ii = i + di, jj = j + dj; if (ii < 0 || jj < 0 || ii >= N || jj >= N) continue;
        const kk = jj * N + ii; if (seen[kk]) continue; seen[kk] = 1;
        if (free(ii, jj)) st.push(kk);
      }
    }
    if (n < NEED) { pos = L.entry.pos; moved = true; k = L.level; }
  }
  if (k !== cfg.walkFloor) { setFloor(k, { fly: false, view: 'walk' }); cfg.walkFloor = k; refreshBoxes('walk'); }
  // sur place : aucun vol (l'arc de transition faisait monter la caméra de ~30 cm) ; ailleurs : fondu
  const far = moved && Math.hypot(pos[0] - c.x, pos[2] - c.z) > 0.6;
  nav.teleport({ pos, yaw: e.y, pitch: far ? 0 : THREE.MathUtils.clamp(e.x, -0.2, 0.1), mode: 'walk', duration: 0, fade: far });
  setCaption(`Lot ${L.id}`, k === 4 ? 'Toit-terrasse' : 'Visite à pied', UX2 ? 'Parcourez le logement librement. Le bouton « Retour » vous ramène à sa fiche.' : 'Joystick, ZQSD ou flèches pour marcher · Maj pour courir · Échap pour sortir.');
  closeSheetKeepSelection();
  toggleLots(false);
  syncBack(); gestureToast('walk', 6000);
  invalidate(2000);
}
function visitLot(id) {
  const L = lotData(id);
  if (!L || !L.entry || !nav || navIsStub) return;
  cfg.visit = String(L.id); state.visitT = performance.now();
  setFloor(L.level, { fly: false, view: 'walk' });
  cfg.walkFloor = L.level;
  refreshBoxes('walk');
  nav.teleport({ pos: L.entry.pos, yaw: L.entry.yaw || 0, pitch: 0, mode: 'walk', fade: true });
  setCaption(`Lot ${L.id}`, 'Visite à pied', UX2 ? 'Parcourez le logement librement. Le bouton « Retour » vous ramène à sa fiche.' : 'Joystick, ZQSD ou flèches pour marcher · Maj pour courir · Échap pour sortir.');
  closeSheetKeepSelection();
  toggleLots(false);
  syncBack(); gestureToast('walk', 6000);
  invalidate(2000);
}
function closeSheetKeepSelection() {
  ui.sheet.hidden = true;
  document.body.classList.remove('sheet-open');
  updateViewOffsetTarget();
}

/* ------------------------------ ascenseur ------------------------------ */
function liftStopOf(k) {
  try { if (lots.liftStop) { const s = lots.liftStop(k); if (s && s.pos) return s; } } catch (e) { /* repli */ }
  const pal = lotsData.zones && (lotsData.zones.palier || lotsData.zones.noyau);
  if (!pal) return null;
  const [cx, cz] = polyCentroid(pal.poly);
  return { pos: [cx, lots.floorY(k) + 1.65, cz], yaw: Math.PI };
}
function updateLift() {
  let html = '', key = '';
  if (nav && nav.mode === 'walk' && !cfg.immersive) {
    const p = camera.position;
    for (const f of lots.floors || []) {
      const s = liftStopOf(f.key);
      if (!s) continue;
      if (Math.abs(p.y - s.pos[1]) < 1.2 && Math.hypot(p.x - s.pos[0], p.z - s.pos[2]) < 2.6) {
        key = String(f.key);
        html = (lots.floors || []).filter((g) => g.key !== f.key && liftStopOf(g.key)).sort((a, b) => a.key - b.key)
          .map((g) => `<button type="button" data-k="${g.key}" aria-label="${g.key > f.key ? 'Monter' : 'Descendre'} au ${esc(g.name)}">${esc(g.name)}</button>`).join('');
        break;
      }
    }
  }
  if (key === cfg.liftKey) return;
  cfg.liftKey = key;
  ui.lift.hidden = !key;
  ui.liftBtns.innerHTML = html;
  ui.liftBtns.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => takeLift(+b.dataset.k)));
}
// changement d'étage en marchant dans l'escalier : même bascule que l'ascenseur, sans fondu ni vol (la cage est
// modélisée sur trois niveaux dans chaque étage : rien n'apparaît ni ne disparaît autour du promeneur)
function stairSwitch(k) {
  if (k === cfg.walkFloor) return;
  cfg.walkFloor = k;
  MOTION.graceUntil = performance.now() + 1200;
  setFloor(k, { fly: false, view: 'walk' });
  // coupe placée d'un coup (pas de balayage animé ni de cadence « changement d'étage » pendant la marche)
  if (cfg.cut.anim) { cfg.cut.anim = null; setCutY(walkCeiling(k)); lots.setFloor(k); cfg.cut.ready = true; updateLabelSet(); }
  refreshBoxes('walk');
  if (lots.models) { lots.models.request(k); if (k < 3) lots.models.request(k + 1); if (k > 0) lots.models.request(k - 1); }
  syncFloorUI();
  setCaption(`${LEVEL_NAME(k)} · à pied`, 'Escalier', 'Joystick, ZQSD ou flèches pour marcher · Échap pour sortir.');
}
function takeLift(k) {
  const s = liftStopOf(k);
  if (!s || !nav) return;
  setFloor(k, { fly: false, view: 'walk' });
  cfg.walkFloor = k;
  refreshBoxes('walk');
  nav.teleport({ pos: s.pos, yaw: s.yaw ?? Math.PI, pitch: 0, mode: 'walk', fade: true });
  setCaption(`${LEVEL_NAME(k)} · à pied`, 'Palier', 'Joystick, ZQSD ou flèches pour marcher · Échap pour sortir.');
  cfg.liftKey = '';
}

/* ----------------------------- navigation ----------------------------- */
async function setupNavigation() {
  const mod = MAQ.nav ? await tryImport('./nav.js') : null;
  const fp = bounds;
  const sx0 = fp.minX, sx1 = fp.maxX, sz0 = fp.minZ, sz1 = fp.socleMaxZ ?? 0.4;
  // façade de la rue : fermée au droit de la porte du hall tant que le vantail n'est pas ouvert (stepHallDoor)
  const lay = building.userData && building.userData.layout;
  const door = (lay && lay.rdc && lay.rdc.door) || [2.82, 4.14];
  const dA = door[0] - 0.05, dB = door[1] + 0.05;
  const buildingSegs = [
    { a: [sx0, sz1], b: [sx1, sz1] }, { a: [sx1, sz1], b: [sx1, sz0] },
    { a: [sx1, sz0], b: [sx0, sz0] }, { a: [sx0, sz0], b: [sx0, sz1] },
  ];
  HD.closed = buildingSegs;
  HD.opened = [{ a: [sx0, sz1], b: [dA, sz1] }, { a: [dB, sz1], b: [sx1, sz1] }, ...buildingSegs.slice(1)];
  // garde-corps des balcons (rive avant et retour droit) pour la balade à l'étage
  const fx1 = fp.maxX, bz1 = fp.maxZ;
  const rails = [{ a: [-0.6, bz1], b: [fx1, bz1] }, { a: [fx1, bz1], b: [fx1, -11] }];
  const trees = ((landscape && landscape.userData && landscape.userData.trees) || []).map((t) => ({ x: t.x, z: t.z, radius: t.radius || 2 }));
  const inFoot = (x, z) => x > fp.minX - 0.05 && x < fp.maxX + 0.05 && z > fp.minZ - 0.05 && z < fp.maxZ + 0.05;
  const floorKeyAt = (eyeY) => {
    let best = null, bd = 1.2;
    for (const f of lots.floors || []) { const d = Math.abs(lots.floorY(f.key) + 1.65 - eyeY); if (d < bd) { bd = d; best = f.key; } }
    return best;
  };
  const inDoor = (x, z) => x > dA && x < dB && z > sz1 - 2.5 && z < sz1 + 0.6;
  const colliders = {
    building: buildingSegs, trees, buildingHeight: fp.height,
    groundY: (x, z) => ((z > 4.5 && z < 7.5) || (z > 14.95 && z < 17.1) ? 0.14 : 0),   // trottoirs (rue au sud)
    indoor: (x, z, y) => {
      // dans la cage d'escalier : murs de l'étage affiché (la hauteur de l'œil y est entre deux niveaux)
      const cage = cfg.walkFloor != null && lots.inCage && lots.inCage(x, z);
      const k = cage ? cfg.walkFloor : y > 2.4 ? floorKeyAt(y) : (inFoot(x, z) || inDoor(x, z) ? 0 : null);
      if (k == null) return null;
      try {
        const segs = (lots.colliders(k) || []).concat(k > 0 ? rails : []);
        // R+3, au niveau du débouché sur le toit : garde-corps de la trémie (volée 1) et parois du palier de l'ascenseur
        const S = lots.stair;
        if (S && k === 3 && y - 1.65 > lots.floorY(3) + 2.5) segs.push({ a: [S.S2a, S.zl], b: [S.S2b, S.zl] }, { a: [-3.3, -9.4], b: [-2.12, -9.4] }, { a: [-2.12, S.nS], b: [-2.12, -11.1] }, { a: [-2.12, -10.0], b: [-2.12, -9.4] });
        return segs;
      } catch (e) { return null; }
    },
    floorAt: (x, z, eyeY) => {
      // escalier : rampe continue le long des volées, bascule de l'étage affiché au-delà des paliers de demi-niveau
      if (cfg.walkFloor != null && lots.stairFloor && (lots.inCage(x, z) || (cfg.walkFloor === 3 && eyeY - 1.65 > lots.floorY(3) + 2.7 && x > -6.05 && x < -1.85 && z > -11.6 && z < -7.55))) {
        const foot = eyeY - 1.65, k2 = lots.stairLevel(cfg.walkFloor, foot, x, z);
        if (k2 !== cfg.walkFloor) stairSwitch(k2);
        // R+3 au-dessus du palier de demi-niveau : coupe levée (débouché sur le toit, toiture visible par la porte)
        if (cfg.walkFloor === 3) { const up = foot > lots.floorY(3) + 1.6, want = up ? CUT_TOP() : walkCeiling(3); if (Math.abs(cfg.cut.y - want) > 0.01 && !cfg.cut.anim) setCutY(want); }
        const f = lots.stairFloor(cfg.walkFloor, x, z, foot);
        if (f != null) return f;
      }
      if (cfg.walkFloor == null || !inFoot(x, z) || eyeY < 2.4) return null;
      // sol de visite local (dallage surélevé des loggias, seuils) quand lots.js le fournit
      try { if (lots.walkFloorAt) { const f = lots.walkFloorAt(cfg.walkFloor, x, z); if (Number.isFinite(f)) return f; } } catch (e) { /* repli */ }
      return lots.floorY(cfg.walkFloor);
    },
    ceilingAt: (x, z, y) => {
      if (!inFoot(x, z)) return null;
      if (cfg.walkFloor != null && lots.inCage && lots.inCage(x, z)) return null;   // cage ouverte sur deux niveaux
      const k = y > 2.4 ? floorKeyAt(y) : 0;
      if (k == null) return null;
      try { return lots.walkCeilingY ? lots.walkCeilingY(k) : lots.floorY(k) + 2.5; } catch (e) { return null; }
    },
  };
  colliders.boxes = boxesFor('orbit');
  if (mod && typeof mod.createNavigation === 'function') {
    try {
      navFov = camera.fov;
      nav = mod.createNavigation({ THREE, camera, controls, domElement: renderer.domElement, uiRoot: ui.navRoot, colliders, onChange: onNavChange, onExit: () => exitImmersive() });
      navIsStub = false;
    } catch (e) { console.warn('[viewer] createNavigation a échoué : orbite seule.', e); nav = null; }
  }
  if (!nav) {
    nav = { mode: 'orbit', setMode() {}, teleport() {}, update: () => false, setEnabled() {}, getState: () => ({ mode: 'orbit' }), setHome() {}, setColliders() {}, dispose() {} };
    ui.navMode.querySelectorAll('[data-mode="drone"],[data-mode="walk"]').forEach((b) => { b.disabled = true; b.title = 'Navigation indisponible'; });
  }
  if (nav.setHome) nav.setHome(new THREE.Vector3((fp.minX + fp.maxX) / 2, 6, (fp.minZ + fp.maxZ) / 2));
  syncModeUI(nav.mode);
}
let lastNavMode = 'orbit';
function onNavChange(st) {
  if (st && st.modeChange && st.mode !== 'orbit' && camera.zoom !== 1) { camera.zoom = 1; camera.updateProjectionMatrix(); }
  if (st && st.modeChange) {
    syncModeUI(st.mode);
    // retour en orbite depuis la balade : l'étage revient en plan (coupe à 1,2 m)
    if (st.mode === 'orbit' && lastNavMode === 'walk' && cfg.floor != null && cfg.viewMode === 'walk') setFloor(cfg.floor, { fly: false, view: 'plan' });
    if (st.mode === 'orbit' && lastNavMode === 'look' && cfg.immersive) exitImmersive();
    syncBack();
    lastNavMode = st.mode;
  }
  invalidate();
}
/* ---------------- interface refondue : gestes, retour, accueil, ensoleillement ---------------- */
// rappel du geste propre à chaque façon de se déplacer (version tactile et version clavier)
const GESTURE = (m) => (TOUCH
  ? { orbit: 'Un doigt pour tourner · deux doigts pour zoomer', drone: 'Joystick pour voler · glissez pour regarder · flèches à droite pour monter et descendre', walk: 'Joystick pour avancer · glissez pour regarder autour de vous' }
  : { orbit: 'Glissez pour tourner · molette pour zoomer', drone: 'Z Q S D pour voler · E / C pour monter et descendre · glissez pour regarder', walk: 'Z Q S D ou flèches pour marcher · Maj pour courir · glissez pour regarder' })[m] || '';
let quietMode = false;
// le rappel permanent sous le sélecteur suffit sur ordinateur et tablette ; sur téléphone (pas de rappel), un message bref
function gestureToast(m, ms = 4000) { if (UX2 && PARAMS.ui && isMobile()) toast(GESTURE(m), ms); }
// une seule sortie par état : « Retour à la fiche », « Quitter la promenade », « Quitter le survol », « Résidence entière »
function backLabel() {
  if (cfg.immersive) return `Retour au lot ${cfg.immersive.lot}`;
  const m = nav ? nav.mode : 'orbit';
  if (m === 'walk') return cfg.visit ? `Retour à la fiche du lot ${cfg.visit}` : 'Quitter la promenade';
  if (m === 'drone') return 'Quitter le survol';
  if (cfg.floor != null && !isMobile()) return 'Résidence entière';
  return '';
}
function syncBack() {
  if (!UX2 || !ui.backBtn) return;
  const t = backLabel();
  document.body.classList.toggle('has-back', !!t);
  document.body.classList.toggle('visiting', !!cfg.visit && !!nav && nav.mode === 'walk');
  if (t && ui.backBtn.dataset.t !== t) {
    ui.backBtn.dataset.t = t;
    ui.backBtn.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg><span>${esc(t)}</span><span class="kbd k-only" aria-hidden="true">Échap</span>`;
  }
}
function goBack() {
  if (cfg.immersive) { if (nav && nav.mode === 'look' && nav.exitLook) nav.exitLook(); else exitImmersive(); return; }
  const m = nav ? nav.mode : 'orbit';
  if (m === 'walk' && cfg.visit) {
    const id = cfg.visit;
    quietMode = true; setNavMode('orbit'); quietMode = false;
    ui.sheet.classList.remove('full');
    selectLot(id, { fly: false });
    return;
  }
  if (m !== 'orbit') { setNavMode('orbit'); return; }
  if (UX2 && cfg.floor != null) { closeSheet(); setFloor(null); }
}
function showWelcome() {
  if (!ui.welcome || !PARAMS.ui || PARAMS.lot) return;
  try { if (sessionStorage.getItem('canopee-accueil')) return; } catch (e) { /* stockage indisponible */ }
  ui.welcome.hidden = false;
  document.body.classList.add('welcome-on');
}
function hideWelcome() {
  if (!ui.welcome || ui.welcome.hidden) return;
  ui.welcome.hidden = true;
  document.body.classList.remove('welcome-on');
  try { sessionStorage.setItem('canopee-accueil', '1'); } catch (e) { /* stockage indisponible */ }
}
const SEASON_NAME = { hiver: 'hiver', equinoxe: 'mi-saison', ete: 'été' };
function syncSunSum(h = state.hour) { if (ui.sunSum) ui.sunSum.textContent = `${formatHour(h)} · ${SEASON_NAME[state.season] || ''}`; }
function toggleSun(force) {
  if (!ui.sun || !ui.sunToggle) return;
  const on = force !== undefined ? !!force : !ui.sun.classList.contains('open');
  ui.sun.classList.toggle('open', on);
  ui.sunToggle.setAttribute('aria-expanded', String(on));
}
function uxStart() {
  syncBack();
  if (ui.navTip) ui.navTip.textContent = GESTURE('orbit');
  // téléphone : les disponibilités se lisent sur la façade dès l'arrivée
  if (isMobile() && !PARAMS.lot && lots) setAvailability(true);
  showWelcome();
}
function buildUX() {
  const on = (id, fn) => { const el = $(id); if (el) el.addEventListener('click', fn); };
  on('qHelp', () => { toggleQPanel(false); openModal(ui.help); });
  on('qFs', () => { toggleQPanel(false); toggleFullscreen(); });
  on('qClose', () => toggleQPanel(false));
  on('wlGo', () => { hideWelcome(); toggleLots(true); });
  on('wlFree', () => hideWelcome());
  on('sunToggle', () => toggleSun());
  if (ui.fToggle) ui.fToggle.addEventListener('click', () => {
    const o = !ui.lotsPanel.classList.contains('f-open');
    ui.lotsPanel.classList.toggle('f-open', o);
    ui.fToggle.setAttribute('aria-expanded', String(o));
  });
  const fsBtn = $('qFs'); if (fsBtn && !(document.fullscreenEnabled || document.webkitFullscreenEnabled)) fsBtn.hidden = true;
  syncSunSum();
}
function setNavMode(m) {
  if (!nav || navIsStub) return;
  if (m === nav.mode) return;
  state.anim = null;
  if (cfg.immersive && m !== 'look') { cfg.immersive = null; document.body.classList.remove('immersive'); }
  if (m !== 'walk') cfg.visit = null;
  if (UX2 && m !== 'orbit') hideWelcome();
  if (m === 'orbit') {
    cfg.walkFloor = null;
    const tgt = cfg.floor != null ? floorCenter(cfg.floor) : new THREE.Vector3(0, 6, (bounds.minZ + bounds.maxZ) / 2);
    if (cfg.floor != null && cfg.viewMode === 'walk') setFloor(cfg.floor, { fly: false, view: 'plan' });
    const pose = cfg.floor != null ? floorPose(cfg.floor) : null;
    nav.setMode('orbit', pose ? { target: tgt.toArray(), position: pose.pos.toArray() } : { target: tgt.toArray() });
    if (cfg.floor == null) ui.views.querySelectorAll('.vbtn').forEach((b) => b.setAttribute('aria-pressed', 'false'));
    if (cfg.floor == null) setCaption('— / 08', UX2 ? 'Résidence entière' : 'Orbite', UX2 ? EXT_HINT() : 'Glissez pour tourner autour de la résidence.');
    else floorCaption(cfg.floor);
  } else {
    if (m !== 'walk') cfg.walkFloor = null;
    if (m === 'walk' && cfg.floor != null) setFloor(cfg.floor, { fly: false, view: 'walk' });
    refreshBoxes(m);
    nav.setMode(m);
    toggleLots(false);
    if (UX2) setCaption(m === 'drone' ? 'Survol' : 'Promenade', m === 'drone' ? 'Vous survolez la résidence' : 'Vous vous promenez à pied', m === 'drone' ? 'Prenez de la hauteur pour voir la résidence et ses abords.' : 'Approchez de la résidence à hauteur d’œil.');
    else setCaption('—', m === 'drone' ? 'Drone' : 'Balade', m === 'drone'
      ? 'Joystick ou ZQSD pour voler · E / C pour monter et descendre · glisser pour regarder.'
      : 'Joystick ou ZQSD pour marcher · Maj pour courir · glisser pour regarder.');
  }
  state.free = true;
  syncModeUI(m);
  if (!quietMode) gestureToast(m);
  hideHint();
}
function syncModeUI(m) {
  refreshBoxes(m);
  ['orbit', 'drone', 'walk', 'look'].forEach((k) => document.body.classList.toggle(`m-${k}`, k === m));
  ui.navMode.querySelectorAll('[data-mode]').forEach((b) => { b.setAttribute('aria-checked', String(b.dataset.mode === m)); b.tabIndex = b.dataset.mode === (m === 'look' ? 'orbit' : m) ? 0 : -1; });
  if (m !== 'walk') ui.lift.hidden = true, cfg.liftKey = '';
  if (m !== 'walk' && m !== 'look') cfg.visit = null;
  if (ui.navTip) ui.navTip.textContent = GESTURE(m === 'look' ? 'orbit' : m);
  syncBack();
  updateLabelSet();
  invalidate(200);
}

/* ------------------------- survol (raycasting) ------------------------- */
const raycaster = new THREE.Raycaster();
const _ndc = new THREE.Vector2();
function shown(o) { for (let p = o; p; p = p.parent) if (!p.visible) return false; return true; }
function pickAt(x, y) {
  if (!lots || !lots.pickables) return null;
  const objs = lots.pickables.filter(shown);
  if (!objs.length) return null;
  const r = ui.canvas.getBoundingClientRect();
  _ndc.set(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(_ndc, camera);
  const hit = raycaster.intersectObjects(objs, false)[0];
  return hit ? String(hit.object.userData.lotId ?? '') || null : null;
}
function setupPicking() {
  const c = ui.canvas, P = cfg.pointer;
  c.addEventListener('pointermove', (e) => {
    P.x = e.clientX; P.y = e.clientY; P.inside = true;
    if (e.pointerType === 'mouse' && !e.buttons) P.dirty = true;
  });
  c.addEventListener('pointerleave', () => { P.inside = false; setHover(null); });
  c.addEventListener('pointerdown', (e) => { P.down = { x: e.clientX, y: e.clientY, t: performance.now() }; ui.tip.hidden = true; });
  c.addEventListener('pointerup', (e) => {
    const d = P.down; P.down = null;
    if (!d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6 || performance.now() - d.t > 600) return;
    if (nav && nav.mode !== 'orbit') return;
    if (cfg.floor != null && !cfg.cut.ready) return;
    const id = pickAt(e.clientX, e.clientY);
    ui.tip.hidden = true;
    if (id) selectLot(id, { fly: cfg.floor == null || cfg.availability });
  });
}
function updateHover() {
  const P = cfg.pointer;
  P.dirty = false;
  if (!P.inside || (nav && nav.mode !== 'orbit') || (cfg.floor != null && !cfg.cut.ready)) { setHover(null); return; }
  setHover(pickAt(P.x, P.y), true);
}
function setHover(id, fromPointer = false) {
  id = id == null ? null : String(id);
  if (id === cfg.hover) { if (id && fromPointer) placeTip(); return; }
  cfg.hover = id;
  lots && lots.setHover(id);
  ui.canvas.style.cursor = id ? 'pointer' : '';
  ui.lotList.querySelectorAll('.lcard').forEach((c) => c.classList.toggle('hov', c.dataset.id === id));
  cfg.labels.forEach((el, k) => el.classList.toggle('hov', k === id));
  const L = id && lotData(id);
  if (L && fromPointer) {
    const st = statusOf(L.status);
    ui.tip.innerHTML = `<b>${esc(L.id)}</b>${esc(L.typo)} · ${esc(L.surface)} m² <span class="stt" style="--c:${st.color}">${esc(st.label)}</span>
      <em>${esc(LEVEL_NAME(L.level))} · ${esc(ZONE_LABEL[L.zone] || '')}${L.status !== 'vendu' && L.prix ? ' · ' + FMT_EUR.format(L.prix) : ''} · cliquez pour la fiche</em>`;
    ui.tip.hidden = false;
    placeTip();
  } else ui.tip.hidden = true;
  invalidate(120);
}
function placeTip() {
  const P = cfg.pointer, w = ui.tip.offsetWidth, h = ui.tip.offsetHeight;
  const x = Math.min(innerWidth - w - 8, P.x + 16), y = Math.max(8, P.y - h - 14);
  ui.tip.style.transform = `translate(${x}px, ${y}px)`;
}

/* ------------------------- étiquettes flottantes ------------------------- */
const roomEls = [];
function updateRoomLabels() {
  for (const el of roomEls) el.remove();
  roomEls.length = 0;
  const walking = nav && (nav.mode === 'walk' || nav.mode === 'look');
  if (!lots.roomLabels || cfg.floor == null || !cfg.cut.ready || cfg.viewMode !== 'plan' || walking || cfg.immersive) return;
  let list = [];
  try { list = lots.roomLabels(cfg.floor) || []; } catch (e) { list = []; }
  for (const r of list) {
    const el = document.createElement('span');
    el.className = 'rl hide';
    el.innerHTML = `${esc(r.text)}${r.sub ? ` <small>${esc(r.sub)}</small>` : ''}`;
    el._pos = new THREE.Vector3(...(Array.isArray(r.pos) ? r.pos : [r.pos.x, r.pos.y, r.pos.z]));
    ui.labels.appendChild(el);
    roomEls.push(el);
  }
}
function updateLabelSet() {
  if (!lots) return;
  updateRoomLabels();
  const want = new Set();
  const walking = nav && (nav.mode === 'walk' || nav.mode === 'look');
  if (!walking && !cfg.immersive) {
    for (const d of allLots()) {
      const id = String(d.id);
      if ((cfg.floor != null && cfg.cut.ready && d.level === cfg.floor) || (cfg.availability && cfg.floor == null)) want.add(id);
    }
  }
  for (const [id, el] of cfg.labels) if (!want.has(id)) { el.remove(); cfg.labels.delete(id); cfg.labelSize.delete(id); }
  for (const id of want) {
    let el = cfg.labels.get(id);
    if (!el) {
      const L = lotData(id); if (!L) continue;
      const st = statusOf(L.status);
      el = document.createElement('button');
      el.className = 'l3 hide'; el.type = 'button';
      el.innerHTML = `<span class="dot" style="--c:${st.color}"></span>${esc(L.id)} <small>${esc(L.typo)} · ${esc(L.surface)} m²</small>${UX2 && L.status !== 'disponible' ? ` <small class="s">${esc(st.label)}</small>` : ''}`;
      el.setAttribute('aria-label', `Lot ${L.id}, ${L.typo}, ${L.surface} m², ${st.label}`);
      el.addEventListener('click', () => selectLot(id, { fly: cfg.availability }));
      el.addEventListener('pointerenter', () => setHover(id));
      el.addEventListener('pointerleave', () => setHover(null));
      ui.labels.appendChild(el);
      cfg.labels.set(id, el);
    }
    el.classList.toggle('sel', id === cfg.selected);
    el.classList.toggle('dim', !!cfg.selected && id !== cfg.selected);
    el.classList.toggle('out', !lotMatches(lotData(id)));
  }
  invalidate();
}
// ancre « disponibilités » : milieu de la face extérieure du lot la plus tournée vers la caméra
const _av = new THREE.Vector3();
function availabilityAnchor(L, out) {
  const poly = lotsData.zones && lotsData.zones[L.zone] && lotsData.zones[L.zone].poly;
  const lv = levels.find((l) => l.key === L.level) || { y0: L.level * 3, y1: L.level * 3 + 3 };
  const y = (lv.y0 + lv.y1) / 2 + 0.2;
  if (!poly) return out.copy(L.labelAnchor);
  const fx0 = bounds.floorMinX ?? -6, fx1 = bounds.floorMaxX ?? 6;
  let best = -Infinity, found = false;
  for (let i = 0; i < poly.length; i++) {
    const [x0, z0] = poly[i], [x1, z1] = poly[(i + 1) % poly.length];
    const onFacade = (Math.abs(x0 - x1) < 1e-3 && (Math.abs(x0 - fx0) < 0.05 || Math.abs(x0 - fx1) < 0.05)) || (Math.abs(z0 - z1) < 1e-3 && (Math.abs(z0) < 0.05 || Math.abs(z0 + 19) < 0.05));
    if (!onFacade) continue;
    const mx = (x0 + x1) / 2, mz = (z0 + z1) / 2;
    const nx = Math.abs(x0 - x1) < 1e-3 ? Math.sign(x0) : 0, nz = Math.abs(z0 - z1) < 1e-3 ? (z0 > -9.5 ? 1 : -1) : 0;
    const vx = camera.position.x - mx, vz = camera.position.z - mz, vl = Math.hypot(vx, vz) || 1;
    const facing = (nx * vx + nz * vz) / vl;
    const score = facing * Math.min(1, Math.hypot(x1 - x0, z1 - z0) / 4);
    if (facing > 0.12 && score > best) { best = score; out.set(mx + nx * 0.4, y, mz + nz * 0.4); found = true; }
  }
  return found ? out : null;
}
const _lv = new THREE.Vector3();
function updateLabels() {
  if (!cfg.labels.size && !roomEls.length) return;
  const W = innerWidth, H = innerHeight;
  const topSafe = isMobile() ? 150 : 84, botSafe = H - (parseFloat(document.documentElement.style.getPropertyValue('--dock-h')) || 110) - 24;   // style en ligne (posé par syncDock) : pas de recalcul de style forcé à chaque image
  const placed = [];
  const items = [];
  for (const [id, el] of cfg.labels) {
    const L = lotData(id);
    if (!L) continue;
    let p = null;
    if (cfg.availability && cfg.floor == null) p = availabilityAnchor(L, _lv);
    else p = _lv.copy(L.labelAnchor);
    let vis = !!p;
    let x = 0, y = 0;
    if (p) {
      p.project(camera);
      vis = p.z < 1 && Math.abs(p.x) < 1.05 && Math.abs(p.y) < 1.05;
      x = (p.x + 1) / 2 * W; y = (1 - p.y) / 2 * H;
    }
    let sz = cfg.labelSize.get(id);
    if (!sz && vis) { sz = { w: el.offsetWidth || 120, h: el.offsetHeight || 28 }; cfg.labelSize.set(id, sz); }
    items.push({ id, el, vis, x, y, sz });
  }
  // anti-chevauchement : du haut vers le bas, on décale vers le bas l'étiquette qui en recouvre une autre
  items.sort((a, b) => a.y - b.y);
  for (const it of items) {
    if (!it.vis) { it.el.classList.add('hide'); continue; }
    const w = it.sz.w, h = it.sz.h + 8;
    let x = THREE.MathUtils.clamp(it.x, 12 + w / 2, W - 12 - w / 2), y = it.y;
    for (let k = 0; k < 6; k++) {
      const hit = placed.find((q) => Math.abs(q.x - x) < (q.w + w) / 2 + 4 && Math.abs(q.y - y) < (q.h + h) / 2);
      if (!hit) break;
      y = hit.y + (hit.h + h) / 2 + 2;
    }
    y = THREE.MathUtils.clamp(y, topSafe + h, botSafe);
    placed.push({ x, y, w, h });
    it.el.classList.remove('hide');
    it.el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, calc(-100% - 8px))`;
  }
  // noms des pièces : jamais décalés, masqués s'ils chevauchent une étiquette déjà posée
  for (const el of roomEls) {
    _lv.copy(el._pos).project(camera);
    if (!(_lv.z < 1 && Math.abs(_lv.x) < 1 && Math.abs(_lv.y) < 1)) { el.classList.add('hide'); continue; }
    if (!el._w) { el.classList.remove('hide'); el._w = el.offsetWidth || 80; el._h = el.offsetHeight || 20; }
    const x = (_lv.x + 1) / 2 * W, y = (1 - _lv.y) / 2 * H, w = el._w, h = el._h;
    const hit = y < topSafe || y > botSafe || x - w / 2 < 4 || x + w / 2 > W - 4 || placed.some((q) => Math.abs(q.x - x) < (q.w + w) / 2 + 2 && Math.abs((q.y - q.h / 2) - y) < (q.h + h) / 2);
    el.classList.toggle('hide', hit);
    if (hit) continue;
    placed.push({ x, y: y + h / 2, w, h });
    el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -50%)`;
  }
}

/* -------------------- cadrage dans la zone libre (setViewOffset) -------------------- */
function updateViewOffsetTarget() {
  const W = innerWidth, H = innerHeight, vo = cfg.vo;
  if (UX2 && isMobile() && !cfg.immersive && !ui.sheet.hidden) {
    const land = W > H;
    vo.tx = land ? THREE.MathUtils.clamp(Math.min(360, W * 0.46) / 2, 0, W * 0.3) : 0;
    vo.ty = land ? 0 : THREE.MathUtils.clamp(H / 2 - (64 + H * 0.54) / 2, 0, H * 0.2);
    invalidate(800); return;
  }
  if (isMobile() || cfg.immersive || (cfg.floor == null && ui.sheet.hidden)) { vo.tx = 0; vo.ty = 0; invalidate(600); return; }
  let left = 0, right = W, top = 72, bottom = H - (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--dock-h')) || 110) - 20;
  const rl = document.body.classList.contains('lots-open') ? ui.lotsPanel.getBoundingClientRect() : null;
  if (rl && rl.width) left = rl.right;
  if (!ui.sheet.hidden) right = ui.sheet.getBoundingClientRect().left - 70;
  else if (cfg.floor != null) right = W - 170;
  vo.tx = THREE.MathUtils.clamp(W / 2 - (left + right) / 2, -W * 0.3, W * 0.3);
  vo.ty = THREE.MathUtils.clamp(H / 2 - (top + bottom) / 2, -H * 0.2, H * 0.2);
  invalidate(800);
}
// décalage du cadrage hors trajet caméra (ouverture/fermeture de panneau, sortie vers l'extérieur) : même courbe
// d'aisance que les trajets, en temps réel (l'ancienne approche exponentielle partait à pleine vitesse : à-coup
// à la première image), vitesse conservée si la cible change en route
function voEval(an, now) {
  const t = THREE.MathUtils.clamp((now - an.t0) / an.dur, 0, 1), k = ease(t), g = t * (1 - t) * (1 - t) * an.dur;
  return { t, x: THREE.MathUtils.lerp(an.fx, an.tx, k) + an.v.x * g, y: THREE.MathUtils.lerp(an.fy, an.ty, k) + an.v.y * g };
}
function stepViewOffset(now = performance.now()) {
  const vo = cfg.vo;
  if (state.anim && state.anim.vo) { vo.an = null; return; }   // suit la caméra (stepAnim)
  if (vo.x === vo.tx && vo.y === vo.ty) { vo.an = null; return; }
  let an = vo.an;
  if (!an || an.tx !== vo.tx || an.ty !== vo.ty) {
    let v = { x: 0, y: 0 };
    if (an) { const e1 = voEval(an, now), e0 = voEval(an, now - 6); v = { x: (e1.x - e0.x) / 6, y: (e1.y - e0.y) / 6 }; }
    an = vo.an = { fx: vo.x, fy: vo.y, tx: vo.tx, ty: vo.ty, t0: now, dur: REDUCED_MOTION ? 1 : 900, v };
  }
  const e = voEval(an, now);
  if (e.t >= 1) { vo.x = vo.tx; vo.y = vo.ty; vo.an = null; } else { vo.x = e.x; vo.y = e.y; }
  applyViewOffset();
  invalidate();
}
function applyViewOffset() {
  const vo = cfg.vo, W = innerWidth, H = innerHeight;
  if (Math.abs(vo.x) < 0.01 && Math.abs(vo.y) < 0.01) camera.clearViewOffset();
  else camera.setViewOffset(W, H, vo.x, vo.y, W, H);
  camera.updateProjectionMatrix();
}

/* ------------------------------ mini-carte ------------------------------ */
const _dir = new THREE.Vector3();
let mmLast = '';
function updateMinimap() {
  if (!ui.mmCam || isMobile()) return;
  camera.getWorldDirection(_dir);
  const cx = 0, cz = (bounds.minZ + bounds.maxZ) / 2 - 2;
  let x = camera.position.x - cx, z = camera.position.z - cz;
  const d = Math.hypot(x, z), R = 25;
  if (d > R) { x *= R / d; z *= R / d; }
  const ang = Math.atan2(_dir.x, -_dir.z) / DEG;
  const key = `${x.toFixed(1)}|${z.toFixed(1)}|${ang.toFixed(0)}`;
  if (key === mmLast) return;
  mmLast = key;
  ui.mmCam.setAttribute('transform', `translate(${(x + cx).toFixed(2)} ${(z + cz).toFixed(2)}) rotate(${ang.toFixed(1)})`);
}
function renderMinimapLots() {
  if (!ui.mmLots) return;
  const k = cfg.floor;
  const zonePoly = (d) => lotsData.zones && lotsData.zones[d.zone] && lotsData.zones[d.zone].poly;
  let html = '';
  if (k != null) {
    html = allLots().filter((d) => d.level === k).map((d) => {
      const poly = zonePoly(d);
      return poly ? `<polygon points="${poly.map(([x, z]) => `${x},${z}`).join(' ')}" fill="${statusOf(d.status).color}" fill-opacity="${String(d.id) === cfg.selected ? '.85' : '.55'}" stroke="#fff" stroke-width=".2"/>` : '';
    }).join('');
  } else {
    // hors coupe : emprise des zones de logements (rue / jardin) et lot sélectionné
    const zs = new Set(allLots().map((d) => d.zone));
    html = [...zs].map((z) => { const p = lotsData.zones && lotsData.zones[z] && lotsData.zones[z].poly; return p ? `<polygon points="${p.map(([x, zz]) => `${x},${zz}`).join(' ')}" fill="rgba(216,189,140,.14)" stroke="rgba(216,189,140,.5)" stroke-width=".18"/>` : ''; }).join('');
    const sel = cfg.selected && allLots().find((d) => String(d.id) === cfg.selected);
    const sp = sel && zonePoly(sel);
    if (sp) html += `<polygon points="${sp.map(([x, z]) => `${x},${z}`).join(' ')}" fill="${statusOf(sel.status).color}" fill-opacity=".7"/>`;
  }
  ui.mmLots.innerHTML = html;
}

/* ------------------------------ liste des lots ------------------------------ */
function lotMatches(d) {
  if (!d) return false;
  const f = cfg.filter;
  if (f.typo && d.typo !== f.typo) return false;
  if (f.status.size && !f.status.has(d.status)) return false;
  if (f.surf && d.surface < f.surf) return false;
  if (f.fav && !cfg.favs.has(String(d.id))) return false;
  return true;
}
// filtre des plans et volumes : critères de la liste, et lot sélectionné mis en avant
function applyLotFilter() {
  const f = cfg.filter;
  const active = f.typo || f.status.size || f.surf || f.fav;
  const sel = cfg.selected;
  lots.setFilter(active || sel ? (d) => lotMatches(d) && (!sel || String(d.id) === sel || d.level !== cfg.floor) : null);
}
function applyFilter() {
  applyLotFilter();
  renderLotList();
  updateLabelSet();
  invalidate(200);
}
const STATUS_ORDER = { disponible: 0, reserve: 1, vendu: 2 };
function renderLotList() {
  const list = allLots().slice();
  const by = cfg.sort;
  list.sort((a, b) => {
    if (by === 'prix') return (a.status === 'vendu') - (b.status === 'vendu') || (a.prix || 9e9) - (b.prix || 9e9);
    if (by === 'surface') return b.surface - a.surface;
    if (by === 'etage') return b.level - a.level || String(a.id).localeCompare(String(b.id));
    return (STATUS_ORDER[a.status] ?? 3) - (STATUS_ORDER[b.status] ?? 3) || b.level - a.level || String(a.id).localeCompare(String(b.id));
  });
  const n = list.filter(lotMatches).length, dispo = list.filter((d) => d.status === 'disponible').length;
  if (ui.tLotsT) ui.tLotsT.innerHTML = `<span class="xl">Voir les </span>${dispo} logement${dispo > 1 ? 's' : ''} disponible${dispo > 1 ? 's' : ''}`;
  if (ui.tabLotsT) ui.tabLotsT.innerHTML = `Logements <b>${dispo}</b>`;
  ui.lotsCount.textContent = n === list.length ? `${dispo} disponible${dispo > 1 ? 's' : ''} sur ${list.length} logements` : `${n} logement${n > 1 ? 's' : ''} sur ${list.length} correspond${n > 1 ? 'ent' : ''}`;
  ui.lotList.innerHTML = list.map((d) => {
    const st = statusOf(d.status), ok = lotMatches(d), fav = cfg.favs.has(String(d.id));
    return `<li><button class="lcard${ok ? '' : ' out'}" data-id="${esc(d.id)}" style="--sc:${st.color}" aria-current="${String(d.id) === cfg.selected}"
      aria-label="Lot ${esc(d.id)}, ${esc(d.typo)}, ${esc(d.surface)} m², ${esc(LEVEL_NAME(d.level))}, ${esc(st.label)}${fav ? ', favori' : ''}">
      <span class="num">${esc(d.id)}</span>
      <span class="ti">${esc(d.typo)} · ${esc(d.surface)} m²${fav ? ' <span aria-hidden="true" style="color:var(--brass-2)">★</span>' : ''}${cfg.cmp.includes(String(d.id)) ? ' <span aria-hidden="true" style="color:var(--brass-2);font-size:12px">⇆</span>' : ''}</span>
      <span class="pr">${d.status === 'vendu' ? '—' : d.prix ? FMT_EUR.format(d.prix) : ''}<small class="stt" style="--c:${st.color}">${esc(st.label)}</small></span>
      <span class="su">${esc(LEVEL_NAME(d.level))} · ${esc(ZONE_LABEL[d.zone] || '')}${d.attique ? ' · attique' : ''}</span>
    </button></li>`;
  }).join('') || '<li class="lempty">Aucun logement.</li>';
  ui.lotList.querySelectorAll('.lcard').forEach((b) => {
    b.addEventListener('click', () => selectLot(b.dataset.id));
    b.addEventListener('pointerenter', () => { if (cfg.floor != null || cfg.availability) setHover(b.dataset.id); });
    b.addEventListener('pointerleave', () => setHover(null));
  });
  renderFloorCounts();
}
function renderFloorCounts() {
  ui.floorList.querySelectorAll('.lvl[data-key]').forEach((b) => {
    const k = b.dataset.key; if (k === 'ext') return;
    const fl = allLots().filter((d) => String(d.level) === k);
    const n = fl.filter((d) => d.status === 'disponible' && lotMatches(d)).length;
    const small = b.querySelector('small');
    if (small && UX2) small.innerHTML = fl.length ? (n ? `<b><span class="lg">${n} disponible${n > 1 ? 's' : ''}</span><span class="sm">${n} dispo.</span></b><span class="lg"> sur ${fl.length}</span>` : 'Complet') : '<span class="lg">Parties communes</span><span class="sm">Commun</span>';
    else if (small) small.innerHTML = fl.length ? (n ? `<b>${n}</b> dispo. / ${fl.length}` : `0 / ${fl.length} dispo.`) : 'Parties communes';
  });
}
function toggleLots(force) {
  const on = force !== undefined ? !!force : !document.body.classList.contains('lots-open');
  document.body.classList.toggle('lots-open', on);
  ui.tLots.setAttribute('aria-pressed', String(on));
  if (UX2) {
    if (on) hideWelcome();
    // la liste et la façade colorée vont ensemble : ouvrir l'une allume l'autre (vue extérieure seulement)
    if (!isMobile()) {
      if (on && cfg.floor == null && !cfg.availability && (!nav || nav.mode === 'orbit') && !cfg.immersive) { setAvailability(true); cfg.availAuto = true; }
      else if (!on && cfg.availAuto) { cfg.availAuto = false; if (cfg.availability) setAvailability(false); }
    }
  }
  if (isMobile() && on) showPane('lotsPanel');
  if (nav && nav.setInsets) nav.setInsets(on && !isMobile() ? { left: 352 } : {});
  updateViewOffsetTarget();
  invalidate(100);
}
// mobile : un seul volet ouvert à la fois ; retoucher l'onglet actif replie le volet
function showPane(id, keepSheet = false) {
  const tabs = document.querySelectorAll('.tab');
  tabs.forEach((x) => x.setAttribute('aria-expanded', String(x.dataset.pane === id)));
  document.querySelectorAll('.dock .pane').forEach((p) => p.classList.toggle('on', p.id === id));
  if (id && id !== 'lotsPanel') document.body.classList.remove('lots-open');
  if (id && !keepSheet) closeSheetKeepSelection();
}

/* ------------------------- course du soleil (UI) ------------------------- */
function renderSunBar() {
  const stops = [];
  for (let h = HOUR_MIN; h <= HOUR_MAX + 0.001; h += 0.1) {
    const e = solarPosition(h, state.season).elev;
    const c = e < -6 ? 'rgba(40,50,80,.7)' : e < 0 ? '#7f9fd8' : e < 7 ? '#7fa6ff' : 'rgba(255,255,255,.14)';
    stops.push(`${c} ${(((h - HOUR_MIN) / (HOUR_MAX - HOUR_MIN)) * 100).toFixed(1)}%`);
  }
  ui.sunBar.style.background = `linear-gradient(90deg, ${stops.join(', ')})`;
}

function buildConfiguratorUI() {
  // étages, du toit au rez-de-chaussée
  ui.floorList.innerHTML = '';
  [...(lots.floors || [])].sort((a, b) => b.key - a.key).forEach((f) => {
    const b = document.createElement('button');
    b.className = 'lvl'; b.type = 'button'; b.dataset.key = String(f.key);
    b.setAttribute('aria-pressed', 'false');
    b.setAttribute('aria-label', UX2 ? `${floorLong(f)} : voir l'intérieur` : `${f.name} en coupe`);
    if (UX2) b.title = floorLong(f);
    b.innerHTML = `<span>${esc(f.name)}</span><i aria-hidden="true"></i><small></small>`;
    b.addEventListener('click', () => onFloorButton(f.key));
    ui.floorList.appendChild(b);
  });
  const ext = document.createElement('button');
  ext.className = 'lvl ext'; ext.type = 'button'; ext.dataset.key = 'ext';
  ext.setAttribute('aria-pressed', 'true');
  ext.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20V9l8-5 8 5v11z"/></svg>${UX2 ? 'Résidence entière' : 'Extérieur'}`;
  ext.setAttribute('aria-label', UX2 ? 'Résidence entière : revenir à la vue extérieure' : 'Quitter la coupe : vue extérieure');
  ext.title = UX2 ? 'Résidence entière (0)' : 'Vue extérieure (0)';
  ext.addEventListener('click', () => { closeSheet(); setFloor(null); if (nav && nav.mode !== 'orbit') setNavMode('orbit'); });
  if (UX2) ui.floorList.prepend(ext); else ui.floorList.appendChild(ext);

  // légende des statuts et filtres
  const sts = Object.keys((lotsData && lotsData.statuts) || {});
  ui.legend.innerHTML = sts.map((k) => `<span><i class="dot" style="--c:${statusOf(k).color}"></i>${esc(statusOf(k).label)}</span>`).join('');
  const typos = [...new Set(allLots().map((d) => d.typo))].sort();
  ui.fTypo.innerHTML = ['Toutes', ...typos].map((t, i) => `<button class="chip" data-typo="${i ? esc(t) : ''}" aria-pressed="${i === 0}">${esc(t)}</button>`).join('');
  ui.fTypo.querySelectorAll('.chip').forEach((b) => b.addEventListener('click', () => {
    cfg.filter.typo = b.dataset.typo || null;
    ui.fTypo.querySelectorAll('.chip').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    applyFilter();
  }));
  ui.fStatus.innerHTML = sts.map((k) => `<button class="chip" data-st="${esc(k)}" aria-pressed="false"><i class="dot" style="--c:${statusOf(k).color}"></i>${esc(statusOf(k).label)}</button>`).join('');
  ui.fStatus.querySelectorAll('.chip').forEach((b) => b.addEventListener('click', () => {
    const k = b.dataset.st;
    if (cfg.filter.status.has(k)) cfg.filter.status.delete(k); else cfg.filter.status.add(k);
    b.setAttribute('aria-pressed', String(cfg.filter.status.has(k)));
    applyFilter();
  }));
  const surfs = allLots().map((d) => d.surface);
  if (surfs.length) { ui.fSurf.min = String(Math.floor(Math.min(...surfs) / 2) * 2); ui.fSurf.max = String(Math.ceil(Math.max(...surfs) / 2) * 2); ui.fSurf.value = ui.fSurf.min; }
  const syncSurf = () => {
    const v = +ui.fSurf.value, min = +ui.fSurf.min;
    cfg.filter.surf = v > min ? v : 0;
    ui.fSurfOut.textContent = cfg.filter.surf ? `≥ ${v} m²` : 'Toutes';
    ui.fSurf.setAttribute('aria-valuetext', ui.fSurfOut.textContent);
    ui.fSurf.style.setProperty('--p', `${((v - min) / Math.max(1, +ui.fSurf.max - min)) * 100}%`);
  };
  syncSurf();
  ui.fSurf.addEventListener('input', () => { syncSurf(); applyFilter(); });
  ui.fFav.addEventListener('click', () => {
    cfg.filter.fav = !cfg.filter.fav;
    ui.fFav.setAttribute('aria-pressed', String(cfg.filter.fav));
    applyFilter();
  });
  ui.lSort.addEventListener('change', () => { cfg.sort = ui.lSort.value; renderLotList(); });
  ui.cmpGo.addEventListener('click', openCompare);
  ui.cmpClear.addEventListener('click', () => { cfg.cmp.length = 0; renderCmpBar(); renderLotList(); if (cfg.selected && !ui.sheet.hidden) openSheet(cfg.selected); });
  renderLotList();
  renderCmpBar();

  // outils
  ui.tLots.addEventListener('click', () => toggleLots());
  ui.lotsClose.addEventListener('click', () => toggleLots(false));
  if (ui.tAvail) ui.tAvail.addEventListener('click', () => setAvailability(!cfg.availability));
  ui.tHelp.addEventListener('click', () => openModal(ui.help));
  ui.backBtn.addEventListener('click', () => { if (UX2) goBack(); else if (nav && nav.mode === 'look' && nav.exitLook) nav.exitLook(); else exitImmersive(); });
  for (const d of [ui.help, ui.cmpDlg]) {
    d.addEventListener('close', () => { if (nav && nav.setEnabled) nav.setEnabled(true); });
    d.addEventListener('click', (e) => { if (e.target === d || e.target.closest('[data-close]')) d.close(); });
  }
  ui.navMode.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => setNavMode(b.dataset.mode)));
  // groupe radio : flèches pour passer d'un mode à l'autre (un seul arrêt de tabulation)
  ui.navMode.addEventListener('keydown', (e) => {
    const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!d) return;
    const bs = [...ui.navMode.querySelectorAll('[data-mode]:not(:disabled)')], i = bs.indexOf(document.activeElement);
    if (i < 0) return;
    e.preventDefault(); e.stopPropagation();
    const b = bs[(i + d + bs.length) % bs.length];
    setNavMode(b.dataset.mode); b.focus();
  });
  if (UX2) buildUX();

  // saisons (course du soleil)
  ui.seasons.forEach((b) => b.addEventListener('click', () => {
    state.season = b.dataset.season;
    ui.seasons.forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    syncSunSum();
    renderSunBar();
    applyHour(state.hour, true);
  }));
  renderSunBar();

  // onglets mobiles : un seul volet, retoucher l'onglet actif le replie
  document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => {
    const open = t.getAttribute('aria-expanded') === 'true';
    showPane(open ? null : t.dataset.pane);
    if (UX2) hideWelcome();
    if (t.dataset.pane === 'lotsPanel') document.body.classList.toggle('lots-open', !open);
  }));

  // hauteur du dock (pour placer joystick, panneaux et fiche au-dessus)
  const syncDock = () => {
    document.documentElement.style.setProperty('--dock-h', `${Math.round(ui.dock.getBoundingClientRect().height)}px`);
    updateViewOffsetTarget();
  };
  syncDock();
  if (window.ResizeObserver) new ResizeObserver(syncDock).observe(ui.dock);

  setupPicking();
  syncFloorUI();
}

/* ------------------------------ clavier ------------------------------ */
function onKey(e) {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const tag = (e.target && e.target.tagName) || '';
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  if (ui.help.open || ui.cmpDlg.open) return;
  hideHint();
  const k = e.key, c = e.code || '';
  const dm = /^(?:Digit|Numpad)([0-9])$/.exec(c);
  const digit = dm ? +dm[1] : (k >= '0' && k <= '9' ? +k : -1);
  if (digit >= 1 && digit <= VIEWS.length && !cfg.immersive) goToView(digit - 1);
  else if (digit === 0) { closeSheet(); setFloor(null); setAvailability(false); }
  else if (k === 'PageUp') { e.preventDefault(); stepFloor(1); }
  else if (k === 'PageDown') { e.preventDefault(); stepFloor(-1); }
  else if (k === 'r' || k === 'R') toggleRotate();
  else if (k === 'f' || k === 'F') toggleFullscreen();
  else if (k === 'l' || k === 'L') toggleLots();
  else if (k === 'v' || k === 'V') setAvailability(!cfg.availability);
  else if (k === 'n' || k === 'N') { const ms = ['orbit', 'drone', 'walk']; setNavMode(ms[(ms.indexOf(nav ? nav.mode : 'orbit') + 1) % 3]); }
  else if (k === '?' || k === 'h' || k === 'H') openModal(ui.help);
  else if (k === 'Escape') {
    if (!ui.qPanel.hidden) { toggleQPanel(false); ui.qBtn.focus(); }
    else if (cfg.immersive) { if (!(nav && nav.mode === 'look')) exitImmersive(); }
    else if (!ui.sheet.hidden) closeSheet();
    else if (nav && nav.mode !== 'orbit') { if (UX2) goBack(); else setNavMode('orbit'); }
    else if (UX2 && cfg.floor != null) goBack();
  }
}

/* API de test / pilotage (console : __viewer) */
function api() {
  return {
    THREE, scene, camera, controls, renderer, composer, M, building, landscape,
    goToView: (i, instant = false) => goToView(i, instant ? { duration: 0 } : {}),
    setHour: (h) => { ui.hour.value = String(THREE.MathUtils.clamp(+h, HOUR_MIN, HOUR_MAX)); ui.hour.dispatchEvent(new Event('input')); updateEnvironment(); },
    setLevel, setQuality: (q) => { state.auto = q === 'auto'; setQuality(q === 'auto' ? AUTO_TOP : q); },
    render: () => { renderer.shadowMap.needsUpdate = true; render(); },
    get state() { return { ...state, sun: undefined }; },
    stats: () => ({ calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, textures: renderer.info.memory.textures, geometries: renderer.info.memory.geometries, programs: renderer.info.programs.length, fps: state.fps, quality: state.quality }),
    views: VIEWS,
    get lots() { return lots; }, get nav() { return nav; }, cfg, motion: MOTION,
    setFloor: (k, o) => setFloor(k, o), selectLot: (id, o) => selectLot(id, o), closeSheet, setAvailability, setNavMode,
    viewFromLot, visitLot, toggleLots, goBack, toggleSun, pickAt, takeLift, exitImmersive, solarPosition, updateLift,
    projectLot: (id) => { const L = lotData(id); if (!L) return null; const v = L.labelAnchor.clone().project(camera); return { x: (v.x + 1) / 2 * innerWidth, y: (1 - v.y) / 2 * innerHeight, z: v.z }; },
    // éclairage intérieur : état et réglages en direct
    interior: () => ({ k: IN.k, lot: IN.lotId, floor: IN.floor, windows: (IN.skyWins || []).map((w) => ({ axis: w.axis, p: +w.p.toFixed(2), cu: +w.cu.toFixed(2), w: +w.w.toFixed(2), h: +w.h.toFixed(2), inDir: w.inDir, room: w.room && w.room.name })), lamps: IN.lampList, downs: IN.downList, sky: IN.sky.map((L) => +L.intensity.toFixed(3)), meter: { log: meterPass && meterPass.value, model: IN.modelExp, t: IN.meterT, c: IN.meterC, exp: renderer.toneMappingExposure }, bounce: IN.bounce.map((B) => +B.intensity.toFixed(2)), look: { ...IN_LOOK } }),
    tuneInterior: (o = {}) => { Object.assign(IN_LOOK, o); IN.roomEnvKey = ''; applyInterior(); return { ...IN_LOOK }; },
    // réglages en direct (mise au point de la lumière)
    tune: (o = {}) => {
      Object.assign(LOOK, o);
      if (o.tm) renderer.toneMapping = o.tm === 'aces' ? THREE.ACESFilmicToneMapping : THREE.AgXToneMapping;
      applyHour(state.hour, true);
      return { ...LOOK };
    },
  };
}
