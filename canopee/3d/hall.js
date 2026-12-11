// Hall d'entrée du rez-de-chaussée (visite à pied) : sol en pierre, mur en tasseaux de chêne et boîtes aux lettres,
// miroir, banc, plafond décroché à gorge lumineuse et spots, signalétique.
//
// Lumière : le hall n'a pas de fenêtre et le calcul Blender (outils/gi) ne couvre que les étages. Elle est donc
// calculée ici, à la construction, par sommet (spots lèche-mur, gorge lumineuse, ambiance, ombres de contact) et
// rangée dans l'attribut « shade » que lots.js multiplie à la couleur de sommet. Les matériaux du hall émettent
// cette lumière (cnpHall.x) : le hall est éclairé de la même façon à toute heure, comme un hall réel.

const HALL_KEYS = ['hallStone', 'hallWall', 'hallCeil', 'hallOak', 'hallDark', 'hallSteel', 'hallBrass', 'hallCoir', 'hallLeather', 'hallSign', 'hallRed', 'hallPlastic', 'hallFaience', 'hallGres', 'hallLacquer', 'hallInox', 'hallConc', 'hallSign2', 'hallRubber', 'hallPaint', 'hallChrome', 'hallTyre', 'hallTyreK', 'hallDecal', 'hallBlock', 'hallPark1', 'hallPark2'];
export { HALL_KEYS };

let decalC = null, decalT = null;   // marquages des cadres de vélo (texture partagée entre matériaux et géométrie)
export function hallMaterials(THREE, MAT, opt = {}) {
  const LAMPS = { value: Array.from({ length: 12 }, () => new THREE.Vector3(0, -1000, 0)) };   // réglettes du local poubelles (repère monde), pour les reflets
  const list = opt.disposables || [], U = { value: new THREE.Vector4(1.0, 0.22, 1, 1) }, PG = { value: 1 };   // x : lumière propre du hall · y : part de l'éclairage de la scène · z, w : gains rouge et bleu (viewer.js)
  const patch = (m, spec) => {
    const prev = Object.prototype.hasOwnProperty.call(m, 'onBeforeCompile') ? m.onBeforeCompile : null;
    const pk = Object.prototype.hasOwnProperty.call(m, 'customProgramCacheKey') ? m.customProgramCacheKey() : '';
    m.onBeforeCompile = function (sh, r) {
      if (prev) prev.call(this, sh, r);
      if (!sh.fragmentShader.includes('#include <opaque_fragment>')) return;
      sh.uniforms.cnpHall = U; sh.uniforms.cnpHallP = PG; sh.uniforms.cnpLamp = LAMPS;
      // reflet des réglettes (Blinn-Phong en repère caméra) : le plastique et la faïence brillent quand on se déplace
      const sp = spec ? 'float cnpS = 0.0; { vec3 cV = normalize( vViewPosition ); for ( int i = 0; i < 12; i ++ ) { vec3 cL = ( viewMatrix * vec4( cnpLamp[ i ], 1.0 ) ).xyz + vViewPosition; float cd = length( cL ); cL /= cd; vec3 cH = normalize( cL + cV ); cnpS += pow( max( dot( normal, cH ), 0.0 ), ' + spec[1].toFixed(1) + ' ) * step( 0.0, dot( normal, cL ) ) / ( 1.0 + 0.5 * cd * cd ); } float cF = pow( 1.0 - max( dot( normal, cV ), 0.0 ), 4.0 ); cnpS = ( cnpS * ' + spec[0].toFixed(3) + ' * ( 1.0 + 3.0 * cF ) + cF * ' + (spec[2] || 0).toFixed(3) + ' ) * clamp( 2.0 - 2.0 * roughnessFactor, 0.0, 1.6 ); }\n' : 'float cnpS = 0.0;\n';
      sh.fragmentShader = 'uniform vec4 cnpHall;\nuniform float cnpHallP;\nuniform vec3 cnpLamp[ 12 ];\n' + sh.fragmentShader.replace('#include <opaque_fragment>',
        sp + 'outgoingLight = outgoingLight * cnpHall.y + diffuseColor.rgb * vec3( cnpHall.z, 1.0, cnpHall.w ) * cnpHall.x * cnpHallP * ( 1.0 - 0.6 * metalnessFactor ) + vec3( cnpS ) * cnpHall.x;\n#include <opaque_fragment>');
    };
    m.customProgramCacheKey = () => pk + ':hall' + (spec ? spec.join('/') : '');
    return m;
  };
  const from = (src, name, p = {}) => {
    const m = src.clone(); m.name = name; m.userData = { ...src.userData };
    if (src.onBeforeCompile && Object.prototype.hasOwnProperty.call(src, 'onBeforeCompile')) m.onBeforeCompile = src.onBeforeCompile;
    if (Object.prototype.hasOwnProperty.call(src, 'customProgramCacheKey')) { const ck = src.customProgramCacheKey(); m.customProgramCacheKey = () => ck; }
    Object.assign(m, p); m.polygonOffset = false; m.polygonOffsetFactor = 0; m.polygonOffsetUnits = 0;   // sinon la peau du mur passe devant les plinthes et le cadre du miroir en vue rasante
    list.push(m); return patch(m);
  };
  const std = (name, color, p = {}, spec) => { const m = new THREE.MeshStandardMaterial({ name, color, roughness: 0.8, metalness: 0, ...p }); list.push(m); return patch(m, spec); };
  // signalétique : un seul atlas dessiné (étiquettes des boîtes, plaque d'étage, pictogrammes)
  const S = 2048, cv = document.createElement('canvas'); cv.width = cv.height = S; const g = cv.getContext('2d'); g.scale(2, 2);   // dessiné en coordonnées 1024, rendu en 2048 : les pancartes restent nettes de près
  g.fillStyle = '#f4f1ea'; g.fillRect(0, 0, S, S);
  const cell = (i, j, fn) => { g.save(); g.translate(i * 256, j * 128); g.beginPath(); g.rect(0, 0, 256, 128); g.clip(); fn(); g.restore(); };
  const names = ['101', '102', '201', '202', '301', '302', 'Syndic', 'Colis'];
  names.forEach((n, k) => cell(k % 4, Math.floor(k / 4), () => {
    g.fillStyle = '#f6f3ec'; g.fillRect(0, 0, 256, 128); g.strokeStyle = '#b9b3a6'; g.lineWidth = 3; g.strokeRect(4, 4, 248, 120);
    g.fillStyle = '#26282b'; g.font = '600 64px Helvetica, Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(n, 128, 68);
  }));
  // plaque d'étage (2 cellules de large, 2 de haut) : fond anthracite, lettres laiton
  g.save(); g.translate(0, 256); g.fillStyle = '#25282c'; g.fillRect(0, 0, 512, 256);
  g.fillStyle = '#d2b684'; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
  g.font = '300 30px Helvetica, Arial, sans-serif'; g.fillText('C A N O P É E', 40, 62);
  g.fillRect(40, 80, 432, 2);
  g.font = '600 84px Helvetica, Arial, sans-serif'; g.fillText('RDC', 40, 170);
  g.font = '400 26px Helvetica, Arial, sans-serif'; g.fillText('Ascenseur · Escalier   →', 40, 220);
  g.restore();
  // pictogramme extincteur (rouge) et sortie (vert)
  { const rr2 = (x, y, w, h, r) => { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); };
    // panneau « extincteur » : carré rouge, appareil et flammes blancs (dessiné écrasé dans une cellule 256 × 128)
    g.save(); g.translate(512, 256); g.beginPath(); g.rect(0, 0, 256, 128); g.clip(); g.scale(1, 0.5); g.fillStyle = '#c4161c'; g.fillRect(0, 0, 256, 256);
    g.strokeStyle = '#fff'; g.lineWidth = 5; rr2(11, 11, 234, 234, 16); g.stroke(); g.fillStyle = '#fff';
    rr2(58, 96, 66, 126, 16); g.fill(); g.fillRect(80, 74, 22, 26); rr2(70, 58, 42, 20, 5); g.fill();
    g.beginPath(); g.moveTo(74, 60); g.lineTo(40, 40); g.lineTo(46, 30); g.lineTo(104, 50); g.lineTo(104, 60); g.closePath(); g.fill();
    g.lineWidth = 10; g.lineCap = 'round'; g.lineJoin = 'round'; g.beginPath(); g.moveTo(110, 68); g.quadraticCurveTo(146, 66, 148, 100); g.lineTo(148, 124); g.stroke(); g.beginPath(); g.moveTo(138, 124); g.lineTo(158, 124); g.lineTo(152, 146); g.lineTo(144, 146); g.closePath(); g.fill();
    const flame = (x, y, k) => { g.beginPath(); g.moveTo(x, y); g.bezierCurveTo(x - 30 * k, y - 4 * k, x - 26 * k, y - 40 * k, x - 6 * k, y - 62 * k); g.bezierCurveTo(x - 8 * k, y - 44 * k, x + 4 * k, y - 40 * k, x + 8 * k, y - 78 * k); g.bezierCurveTo(x + 34 * k, y - 50 * k, x + 34 * k, y - 6 * k, x, y); g.fill(); };
    flame(190, 222, 1); flame(160, 222, 0.6); flame(216, 222, 0.5); g.restore();
    // étiquette de l'appareil (enroulée sur le corps)
    g.save(); g.translate(512, 384); g.beginPath(); g.rect(0, 0, 256, 128); g.clip(); g.fillStyle = '#f3f1ea'; g.fillRect(0, 0, 256, 128); g.fillStyle = '#a3171b'; g.fillRect(0, 0, 256, 6); g.fillRect(0, 122, 256, 6);
    g.fillStyle = '#1c1d1f'; g.textAlign = 'center'; g.textBaseline = 'alphabetic'; g.font = '700 17px Helvetica, Arial, sans-serif'; g.fillText('EXTINCTEUR', 128, 26); g.font = '600 10px Helvetica, Arial, sans-serif'; g.fillText('EAU PULVÉRISÉE + ADDITIF · 6 L', 128, 40);
    for (let k = 0; k < 3; k++) { const x = 66 + k * 44; g.fillStyle = '#1c1d1f'; g.fillRect(x, 48, 36, 30); g.fillStyle = '#f3f1ea'; g.font = '700 9px Helvetica, Arial, sans-serif'; g.fillText(String(k + 1), x + 7, 59); g.fillRect(x + 14, 54, 16, 3); g.fillRect(x + 14, 60, 12, 3); g.fillRect(x + 10, 68, 20, 4); }
    g.fillStyle = '#1c1d1f'; g.font = '700 12px Helvetica, Arial, sans-serif'; for (const [t, x] of [['A', 104], ['B', 152]]) { g.strokeStyle = '#1c1d1f'; g.lineWidth = 1.5; g.strokeRect(x - 12, 84, 24, 16); g.fillText(t, x, 97); }
    g.fillStyle = '#6d6f73'; for (let l = 0; l < 3; l++) g.fillRect(70, 105 + l * 5, 116 - l * 22, 1.6);
    g.restore(); }
  // plaque du bloc de sortie de secours : pictogramme normalisé (personnage qui court, flèche, porte), blanc sur vert.
  // Dessinée en 512 × 256 puis écrasée dans sa cellule 256 × 256 (la plaque réelle fait 36 × 18 cm).
  { g.save(); g.translate(768, 256); g.beginPath(); g.rect(0, 0, 256, 256); g.clip(); g.scale(0.5, 1);
    const gr = g.createLinearGradient(0, 0, 0, 256); gr.addColorStop(0, '#12a155'); gr.addColorStop(1, '#0a7f41'); g.fillStyle = gr; g.fillRect(0, 0, 512, 256);
    g.strokeStyle = '#fff'; g.fillStyle = '#fff'; g.lineCap = 'round'; g.lineJoin = 'round';
    g.lineWidth = 5; g.strokeRect(14, 14, 484, 228);
    g.beginPath(); g.arc(176, 62, 19, 0, 7); g.fill();                                                    // tête
    g.lineWidth = 24; const ln = (...p) => { g.beginPath(); g.moveTo(p[0], p[1]); for (let i = 2; i < p.length; i += 2) g.lineTo(p[i], p[i + 1]); g.stroke(); };
    ln(170, 98, 146, 150);                                                                                // buste penché
    g.lineWidth = 17; ln(170, 104, 212, 120); ln(166, 104, 128, 102, 110, 128);                           // bras
    g.lineWidth = 20; ln(146, 150, 192, 172, 184, 218); ln(146, 150, 112, 184, 72, 190);                  // jambes
    g.lineWidth = 22; ln(252, 128, 326, 128); g.beginPath(); g.moveTo(322, 92); g.lineTo(378, 128); g.lineTo(322, 164); g.closePath(); g.fill();   // flèche
    g.lineWidth = 12; g.lineJoin = 'miter'; g.strokeRect(410, 46, 62, 166); g.beginPath(); g.arc(424, 132, 5, 0, 7); g.fill();                     // porte
    g.restore(); }
  // tableau d'affichage : feuilles punaisées
  g.save(); g.translate(0, 512); g.fillStyle = '#8a7558'; g.fillRect(0, 0, 512, 512);
  for (let k = 0; k < 9000; k++) { g.fillStyle = `rgba(${40 + Math.random() * 60},${30 + Math.random() * 40},10,${0.10 * Math.random()})`; g.fillRect(Math.random() * 512, Math.random() * 512, 3, 3); }
  const sheet = (x, y, w, h, t) => { g.fillStyle = 'rgba(0,0,0,.18)'; g.fillRect(x + 4, y + 5, w, h); g.fillStyle = '#fbfaf6'; g.fillRect(x, y, w, h); g.fillStyle = '#2a2c30'; g.font = '600 20px Helvetica, Arial, sans-serif'; g.textAlign = 'left'; g.fillText(t, x + 14, y + 34);
    g.fillStyle = '#9a9c9f'; for (let l = 0; l < Math.floor((h - 60) / 16); l++) g.fillRect(x + 14, y + 52 + l * 16, (w - 28) * (0.55 + 0.45 * ((l * 7919) % 10) / 10), 4);
    g.fillStyle = '#b2302c'; g.beginPath(); g.arc(x + w / 2, y + 10, 6, 0, 7); g.fill(); };
  sheet(30, 34, 210, 290, 'Vie de la résidence'); sheet(268, 50, 214, 150, 'Collecte des déchets'); sheet(274, 226, 200, 250, 'Contacts utiles'); sheet(40, 352, 190, 130, 'Local vélos');
  g.restore();
  // local poubelles : plaque de porte, consignes de tri par bac, affichettes
  let tex2 = null;
  { const rr = (c, x, y, w, h, r) => { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); };
    // panneau imprimé : fond teinté, filet intérieur, pictogramme dans un cartouche blanc, titre, consigne, pied de page
    let G = g;
    const lab = (i, j, w, bg, fg, big, small, pic, foot) => { G.save(); G.translate(i * 256, j * 128); G.beginPath(); G.rect(0, 0, 256 * w, 128); G.clip(); G.fillStyle = bg; G.fillRect(0, 0, 256 * w, 128);
      const gr = G.createLinearGradient(0, 0, 0, 128); gr.addColorStop(0, 'rgba(255,255,255,.10)'); gr.addColorStop(0.5, 'rgba(255,255,255,0)'); gr.addColorStop(1, 'rgba(0,0,0,.10)'); G.fillStyle = gr; G.fillRect(0, 0, 256 * w, 128);
      G.strokeStyle = fg; G.globalAlpha = 0.85; G.lineWidth = 1.6; rr(G, 6, 6, 256 * w - 12, 116, 7); G.stroke(); G.globalAlpha = 1;
      if (pic) { G.fillStyle = '#ffffff'; rr(G, 15, 24, 70, 70, 9); G.fill(); G.save(); G.translate(15, 24); G.scale(70 / 84, 70 / 84); G.fillStyle = bg === '#f6f3ec' ? '#26282b' : bg === '#f2c21a' ? '#1d1d1b' : bg; G.strokeStyle = G.fillStyle; pic(G); G.restore(); }
      G.fillStyle = fg; G.textBaseline = 'alphabetic';
      const tx = pic ? 96 : w > 1 ? 66 : 22, room = 256 * w - tx - (w > 1 ? 66 : 16), fit = (t, wt, px) => { G.font = wt + ' ' + px + 'px Helvetica, Arial, sans-serif'; const m = G.measureText(t).width; if (m > room) G.font = wt + ' ' + (px * room / m).toFixed(1) + 'px Helvetica, Arial, sans-serif'; };
      G.textAlign = 'left'; fit(big, '700', w > 1 ? 46 : 30); G.fillText(big, tx, w > 1 ? 62 : 56);
      if (small) { fit(small, '500', w > 1 ? 22 : 15); G.fillText(small, tx, w > 1 ? 96 : 76); }
      if (foot) { G.globalAlpha = 0.7; G.fillRect(tx, 85, room, 0.8); G.globalAlpha = 0.9; fit(foot, '400', 9.5); G.fillText(foot, tx, 100); G.globalAlpha = 1; }
      G.restore(); };
    // pictogrammes dessinés dans un carré de 84
    const bin = (c) => { c.beginPath(); c.moveTo(24, 32); c.lineTo(60, 32); c.lineTo(56, 72); c.lineTo(28, 72); c.closePath(); c.fill(); rr(c, 19, 22, 46, 7, 2.5); c.fill(); rr(c, 35, 14, 14, 7, 2); c.fill(); c.fillStyle = '#ffffff'; for (const x of [33.5, 42, 50.5]) { rr(c, x - 1.6, 38, 3.2, 28, 1.6); c.fill(); } };
    const bottle = (c) => { c.beginPath(); c.moveTo(37, 12); c.lineTo(47, 12); c.lineTo(47, 28); c.bezierCurveTo(47, 36, 56, 37, 56, 46); c.lineTo(56, 69); c.quadraticCurveTo(56, 73, 52, 73); c.lineTo(32, 73); c.quadraticCurveTo(28, 73, 28, 69); c.lineTo(28, 46); c.bezierCurveTo(28, 37, 37, 36, 37, 28); c.closePath(); c.fill(); c.fillStyle = '#ffffff'; rr(c, 33, 48, 18, 14, 2); c.fill(); c.fillRect(37, 17, 10, 2.2); };
    const box = (c) => { c.fillRect(20, 38, 44, 34); c.beginPath(); c.moveTo(20, 38); c.lineTo(11, 25); c.lineTo(33, 25); c.lineTo(42, 38); c.closePath(); c.moveTo(64, 38); c.lineTo(73, 25); c.lineTo(51, 25); c.lineTo(42, 38); c.closePath(); c.globalAlpha = 0.6; c.fill(); c.globalAlpha = 1; c.fillStyle = '#ffffff'; c.fillRect(38, 38, 8, 12); c.beginPath(); c.moveTo(52, 66); c.lineTo(56, 59); c.lineTo(60, 66); c.closePath(); c.fill(); };
    const leaf = (c) => { c.beginPath(); c.moveTo(42, 30); c.bezierCurveTo(30, 20, 14, 30, 18, 50); c.bezierCurveTo(21, 66, 32, 76, 42, 70); c.bezierCurveTo(52, 76, 63, 66, 66, 50); c.bezierCurveTo(70, 30, 54, 20, 42, 30); c.closePath(); c.fill(); c.lineWidth = 3.4; c.lineCap = 'round'; c.beginPath(); c.moveTo(42, 29); c.quadraticCurveTo(42, 18, 47, 12); c.stroke(); c.beginPath(); c.ellipse(55, 15, 9, 4.5, -0.5, 0, 7); c.fill(); };
    const noBulk = (c) => { c.fillStyle = '#3a3d42'; rr(c, 20, 40, 44, 20, 4); c.fill(); rr(c, 24, 26, 36, 18, 5); c.fill(); rr(c, 14, 36, 10, 26, 4); c.fill(); rr(c, 60, 36, 10, 26, 4); c.fill(); c.fillRect(22, 60, 5, 7); c.fillRect(57, 60, 5, 7); c.strokeStyle = '#d5281f'; c.lineWidth = 6.5; c.beginPath(); c.arc(42, 42, 35, 0, 7); c.stroke(); c.beginPath(); c.moveTo(17.5, 66.5); c.lineTo(66.5, 17.5); c.stroke(); };
    const noDrink = (c) => { c.fillRect(14, 30, 44, 12); c.fillRect(46, 30, 12, 26); c.fillRect(27, 18, 8, 13); c.fillRect(17, 12, 28, 7); c.beginPath(); c.moveTo(52, 60); c.quadraticCurveTo(46, 70, 52, 74); c.quadraticCurveTo(58, 70, 52, 60); c.fill(); c.strokeStyle = '#d5281f'; c.lineWidth = 6.5; c.lineCap = 'round'; c.beginPath(); c.moveTo(12, 74); c.lineTo(72, 10); c.stroke(); };
    const F = 'Résidence Canopée · merci de respecter le tri';
    lab(2, 4, 2, '#2a2d31', '#e9e6df', 'LOCAL POUBELLES', 'Tri sélectif · merci de refermer la porte');
    lab(2, 5, 1, '#f2c21a', '#1d1d1b', 'EMBALLAGES', 'Papiers · cartons · plastiques', box, 'En vrac, sans sac · bien vidés');
    lab(3, 5, 1, '#1f8a4c', '#ffffff', 'VERRE', 'Bouteilles · pots · bocaux', bottle, 'Sans bouchon ni couvercle');
    lab(2, 6, 1, '#4a4f55', '#ffffff', 'ORDURES', 'Ménagères, en sac fermé', bin, 'Ni verre, ni carton, ni gravats');
    lab(3, 6, 1, '#7a4a25', '#ffffff', 'BIODÉCHETS', 'Restes alimentaires', leaf, 'Épluchures · marc de café · sans sac plastique');
    lab(2, 7, 1, '#f6f3ec', '#26282b', 'Encombrants', 'Interdits dans ce local', noBulk, 'À déposer en déchèterie');
    lab(3, 7, 1, '#1f5fa8', '#ffffff', 'EAU NON POTABLE', 'Réservée au lavage des bacs', noDrink);
    // second atlas (local vélos) : 2 × 4 cellules de 256 × 128, dessiné en 512 et rendu en 1024
    const c2 = document.createElement('canvas'); c2.width = c2.height = 1024; const g2 = c2.getContext('2d'); g2.scale(2, 2); g2.fillStyle = '#f4f1ea'; g2.fillRect(0, 0, 512, 512); G = g2;
    const bikeP = (c) => { c.lineWidth = 4.5; c.lineCap = 'round'; c.lineJoin = 'round'; for (const x of [21, 63]) { c.beginPath(); c.arc(x, 54, 14, 0, 7); c.stroke(); } c.beginPath(); c.moveTo(21, 54); c.lineTo(34, 31); c.lineTo(55, 31); c.lineTo(63, 54); c.moveTo(34, 31); c.lineTo(42, 54); c.lineTo(21, 54); c.moveTo(42, 54); c.lineTo(55, 31); c.moveTo(31, 25); c.lineTo(38, 25); c.moveTo(34, 31); c.lineTo(34, 25); c.moveTo(55, 31); c.lineTo(53, 22); c.lineTo(60, 22); c.stroke(); };
    const lockP = (c) => { rr(c, 23, 38, 38, 32, 5); c.fill(); c.lineWidth = 6.5; c.beginPath(); c.arc(42, 38, 12, Math.PI, 0); c.stroke(); c.fillStyle = '#ffffff'; c.beginPath(); c.arc(42, 51, 4.2, 0, 7); c.fill(); c.fillRect(40.2, 52, 3.6, 10); };
    const pramP = (c) => { c.beginPath(); c.moveTo(20, 40); c.lineTo(60, 40); c.arc(40, 40, 20, 0, Math.PI); c.closePath(); c.fill(); c.beginPath(); c.moveTo(40, 40); c.arc(40, 40, 20, Math.PI, Math.PI * 1.5); c.closePath(); c.fill(); c.lineWidth = 4.5; c.lineCap = 'round'; c.beginPath(); c.moveTo(60, 40); c.lineTo(72, 22); c.stroke(); for (const x of [30, 54]) { c.beginPath(); c.arc(x, 68, 6, 0, 7); c.fill(); } };
    const pumpP = (c) => { c.fillRect(38, 26, 9, 40); rr(c, 27, 17, 31, 7, 3); c.fill(); c.fillRect(41, 22, 3, 6); rr(c, 26, 66, 33, 6, 2); c.fill(); c.lineWidth = 3.2; c.lineCap = 'round'; c.beginPath(); c.moveTo(47, 60); c.bezierCurveTo(66, 62, 70, 44, 62, 34); c.stroke(); c.beginPath(); c.arc(42.5, 56, 6, 0, 7); c.fillStyle = '#ffffff'; c.fill(); };
    lab(0, 0, 2, '#2a2d31', '#e9e6df', 'LOCAL VÉLOS', 'Vélos · poussettes · trottinettes');
    lab(0, 1, 1, '#1f5fa8', '#ffffff', 'ACCROCHAGE', 'Par la roue avant', bikeP, 'Roue arrière contre la bande noire');
    lab(1, 1, 1, '#1f8a4c', '#ffffff', 'ANTIVOL', 'Cadre et roue attachés', lockP, 'Refermez la porte derrière vous');
    lab(0, 2, 1, '#f2c21a', '#1d1d1b', 'POUSSETTES', 'Emplacement réservé', pramP, 'Merci de les replier');
    lab(1, 2, 1, '#2a2d31', '#e9e6df', 'CAVES', 'Accès réservé aux résidents', null);
    lab(0, 3, 1, '#4a4f55', '#ffffff', 'GONFLAGE', 'Pompe à disposition', pumpP, 'À remettre en place après usage');
    lab(1, 3, 1, '#f6f3ec', '#26282b', 'Vélos inutilisés', 'À signaler au syndic', null);
    tex2 = new THREE.CanvasTexture(c2); tex2.colorSpace = THREE.SRGBColorSpace; tex2.anisotropy = 8; list.push(tex2); G = g; }
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8; list.push(tex);
  // carrelages du local poubelles : faïence blanche 20 × 20 aux murs, grès gris antidérapant 30 × 30 au sol
  const tileTex = (n, rep, base, joint, jw, noise) => { const c = document.createElement('canvas'); c.width = c.height = 512; const k = c.getContext('2d'), s = 512 / n; let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    k.fillStyle = joint; k.fillRect(0, 0, 512, 512);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { const v = base + (rnd() - 0.5) * 10; k.fillStyle = `rgb(${v | 0},${v | 0},${(v + 1) | 0})`; k.fillRect(i * s + jw / 2, j * s + jw / 2, s - jw, s - jw); }
    for (let q = 0; q < noise; q++) { const v = rnd(); k.fillStyle = v > 0.5 ? 'rgba(255,255,255,.05)' : 'rgba(0,0,0,.06)'; k.fillRect(rnd() * 512, rnd() * 512, 2, 2); }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1 / rep, 1 / rep); t.anisotropy = 8; list.push(t); return t; };
  // plastique injecté : grain fin (relief) et salissures (coulures, rayures d'usage)
  const grainTex = () => { const n = 256, c = document.createElement('canvas'); c.width = c.height = n; const k = c.getContext('2d'), h = new Float32Array(n * n); let sd = 11; const rnd = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < n * n; i++) h[i] = rnd(); const b = new Float32Array(n * n); for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { let a = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) a += h[((y + dy + n) % n) * n + (x + dx + n) % n]; b[y * n + x] = a / 9; }
    const im = k.createImageData(n, n); for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const dx = (b[y * n + (x + 1) % n] - b[y * n + (x + n - 1) % n]) * 6, dy = (b[((y + 1) % n) * n + x] - b[((y + n - 1) % n) * n + x]) * 6, l = Math.hypot(dx, dy, 1), o = (y * n + x) * 4; im.data[o] = 127.5 - 127.5 * dx / l; im.data[o + 1] = 127.5 - 127.5 * dy / l; im.data[o + 2] = 127.5 + 127.5 / l; im.data[o + 3] = 255; }
    k.putImageData(im, 0, 0); const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(5, 5); t.anisotropy = 4; list.push(t); return t; };
  const grimeTex = () => { const n = 512, c = document.createElement('canvas'); c.width = c.height = n; const k = c.getContext('2d'); let sd = 23; const rnd = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
    k.fillStyle = '#f2f2f2'; k.fillRect(0, 0, n, n);
    k.filter = 'blur(5px)'; for (let i = 0; i < 26; i++) { const x = rnd() * n, w = 8 + rnd() * 30, y = rnd() * n, l = 80 + rnd() * 260, g = k.createLinearGradient(0, y, 0, y + l); g.addColorStop(0, 'rgba(60,55,45,' + (0.03 + rnd() * 0.05) + ')'); g.addColorStop(1, 'rgba(60,55,45,0)'); k.fillStyle = g; for (const oy of [0, -n]) k.fillRect(x, y + oy, w, l); }
    k.filter = 'blur(0.6px)'; for (let i = 0; i < 140; i++) { const x = rnd() * n, y = rnd() * n, a = (rnd() - 0.5) * 0.9, l = 6 + rnd() * 30; k.strokeStyle = rnd() > 0.35 ? 'rgba(255,255,255,' + (0.05 + rnd() * 0.1) + ')' : 'rgba(40,40,40,' + (0.03 + rnd() * 0.05) + ')'; k.lineWidth = 0.5 + rnd() * 0.6; k.beginPath(); k.moveTo(x, y); k.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); k.stroke(); }
    k.filter = 'none'; for (let i = 0; i < 5000; i++) { k.fillStyle = 'rgba(90,80,65,' + rnd() * 0.04 + ')'; k.fillRect(rnd() * n, rnd() * n, 2, 2); }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1 / 0.9, 1 / 0.9); t.anisotropy = 8; list.push(t); return t; };
  // grès cérame du local poubelles : 36 carreaux de 30 cm tous différents (pas de motif visible), joints ciment en creux,
  // arêtes adoucies, grain « poivre et sel », encrassement le long des joints ; relief et brillance assortis
  const gresTex = () => { const n = 1024, T = 6, s = n / T, jw = 3.2, bev = 3; let sd = 97; const rnd = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
    const tone = Array.from({ length: T * T }, () => (rnd() - 0.5) * 9), dirt = Array.from({ length: T * T }, () => 0.4 + rnd() * 0.6), warm = Array.from({ length: T * T }, () => (rnd() - 0.5) * 3);
    const cloud = (x, y) => Math.sin(x * 0.0123 * 2 * Math.PI / 6.283 * 6.283 / n * 12 + 1.3) * Math.cos(y * 6.283 / n * 5 + 0.4) + 0.6 * Math.sin((x + y) * 6.283 / n * 9 + 2.1) * Math.cos((x - y) * 6.283 / n * 7);
    const mk = () => { const c = document.createElement('canvas'); c.width = c.height = n; return c; }, cD = mk(), cN = mk(), cR = mk(), kD = cD.getContext('2d'), kN = cN.getContext('2d'), kR = cR.getContext('2d');
    const iD = kD.createImageData(n, n), iN = kN.createImageData(n, n), iR = kR.createImageData(n, n), H = new Float32Array(n * n);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const tx = Math.floor(x / s), ty = Math.floor(y / s), id = ty * T + tx, fx = x - tx * s, fy2 = y - ty * s, d = Math.min(fx, s - fx, fy2, s - fy2), o = (y * n + x) * 4, g = rnd();
      const inJ = d < jw / 2, edge = Math.min(1, Math.max(0, (d - jw / 2) / bev));
      let v, r2;
      if (inJ) { v = 74 + g * 16 - 6; r2 = 255; H[y * n + x] = -1 + g * 0.15; }
      else { const sp = g > 0.985 ? -26 : g < 0.02 ? 18 : 0; v = 121 + tone[id] + (g - 0.5) * 9 + sp + cloud(x, y) * 3.5 - 16 * dirt[id] * Math.exp(-(d - jw / 2) / 7); r2 = 118 + g * 26 + 40 * dirt[id] * Math.exp(-(d - jw / 2) / 9); H[y * n + x] = -(1 - edge) * (1 - edge) * 0.7 + (g - 0.5) * 0.05; }
      iD.data[o] = v + (inJ ? 0 : warm[id]); iD.data[o + 1] = v; iD.data[o + 2] = v + (inJ ? -2 : 2 - warm[id]); iD.data[o + 3] = 255; iR.data[o] = 0; iR.data[o + 1] = r2; iR.data[o + 2] = 0; iR.data[o + 3] = 255; }
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const dx = (H[y * n + (x + 1) % n] - H[y * n + (x + n - 1) % n]) * 2.2, dy = (H[((y + 1) % n) * n + x] - H[((y + n - 1) % n) * n + x]) * 2.2, l = Math.hypot(dx, dy, 1), o = (y * n + x) * 4; iN.data[o] = 127.5 - 127.5 * dx / l; iN.data[o + 1] = 127.5 + 127.5 * dy / l; iN.data[o + 2] = 127.5 + 127.5 / l; iN.data[o + 3] = 255; }
    kD.putImageData(iD, 0, 0); kN.putImageData(iN, 0, 0); kR.putImageData(iR, 0, 0);
    // taches et traces de roulettes
    for (let i = 0; i < 14; i++) { const x = rnd() * n, y = rnd() * n, r = 30 + rnd() * 90, g = kD.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, 'rgba(40,38,34,' + (0.05 + rnd() * 0.07) + ')'); g.addColorStop(1, 'rgba(40,38,34,0)'); kD.fillStyle = g; kD.fillRect(x - r, y - r, 2 * r, 2 * r); }
    kD.strokeStyle = 'rgba(30,30,30,0.07)'; kD.lineWidth = 9; for (let i = 0; i < 5; i++) { kD.beginPath(); const y = rnd() * n; kD.moveTo(-20, y); kD.bezierCurveTo(n * 0.3, y + (rnd() - 0.5) * 240, n * 0.7, y + (rnd() - 0.5) * 240, n + 20, y + (rnd() - 0.5) * 120); kD.stroke(); }
    const fin = (c, srgb) => { const t = new THREE.CanvasTexture(c); if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1 / 1.8, 1 / 1.8); t.anisotropy = 16; list.push(t); return t; };
    return { map: fin(cD, true), normalMap: fin(cN, false), roughnessMap: fin(cR, false) }; };
  // dalle béton lissée : nuages de teinte, micro-grain, fissures fines, traces de pneus et taches (raccord invisible : motifs dessinés en bouclant)
  // pneu : bande de roulement (chevrons ou crampons) de part et d'autre de l'équateur extérieur, flancs avec jonc et marquage moulé
  const tyreTex = (knob) => { const w = 2048, h = 256, c = document.createElement('canvas'); c.width = w; c.height = h; const k = c.getContext('2d'); k.fillStyle = '#1c1c1e'; k.fillRect(0, 0, w, h);
    if (knob) { k.fillStyle = '#09090a'; k.fillRect(0, 0, w, h * 0.2); k.fillRect(0, h * 0.8, w, h * 0.2); k.fillStyle = '#242426'; for (let i = 0; i < 64; i++) for (let r = 0; r < 3; r++) { const x = (i + (r % 2) * 0.5) * w / 64, y = r * h * 0.066 + 3; k.fillRect(x, y, w / 64 * 0.58, h * 0.05); k.fillRect(x, h - y - h * 0.05, w / 64 * 0.58, h * 0.05); } }
    else { k.strokeStyle = '#08080a'; k.lineWidth = 5; for (let i = 0; i < 120; i++) { const x = i * w / 120; k.beginPath(); k.moveTo(x, h); k.lineTo(x + 9, h * 0.86); k.stroke(); k.beginPath(); k.moveTo(x, 0); k.lineTo(x + 9, h * 0.14); k.stroke(); } k.lineWidth = 3; for (const y of [0.05, 0.95]) { k.beginPath(); k.moveTo(0, y * h); k.lineTo(w, y * h); k.stroke(); } }
    k.strokeStyle = '#2c2c2f'; k.lineWidth = 2; for (const y of [0.21, 0.235, 0.765, 0.79]) { k.beginPath(); k.moveTo(0, y * h); k.lineTo(w, y * h); k.stroke(); }
    k.fillStyle = '#56565a'; k.font = 'bold 21px Arial, Helvetica, sans-serif'; k.textBaseline = 'middle'; const txt = knob ? '54-622 (29x2.10)    ORME  TRAIL    2.0-4.0 BAR' : '37-622 (700x35C)    ORME  TOUR    MAX 5.0 BAR / 73 PSI';
    for (const x of [120, 1144]) { k.save(); k.translate(x, h * 0.3); k.scale(0.55, 1); k.fillText(txt, 0, 0); k.restore(); k.save(); k.translate(x + 600, h * 0.7); k.rotate(Math.PI); k.scale(0.55, 1); k.fillText(txt, 0, 0); k.restore(); }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; list.push(t); return t; };
  // marquages des cadres : une ligne par vélo, dessinée au moment où le vélo est construit
  decalC = document.createElement('canvas'); decalC.width = 512; decalC.height = 1024; decalT = new THREE.CanvasTexture(decalC); decalT.colorSpace = THREE.SRGBColorSpace; decalT.anisotropy = 8; list.push(decalT);
  const concTex = () => { const n = 1024, c = document.createElement('canvas'); c.width = c.height = n; const k = c.getContext('2d'); let sd = 311; const rnd = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
    k.fillStyle = '#8b8c8a'; k.fillRect(0, 0, n, n);
    const wrap = (fn) => { for (const ox of [-n, 0, n]) for (const oy of [-n, 0, n]) { k.save(); k.translate(ox, oy); fn(); k.restore(); } };
    for (let i = 0; i < 90; i++) { const x = rnd() * n, y = rnd() * n, r = 60 + rnd() * 200, d = rnd() < 0.5, al = 0.03 + rnd() * 0.05; wrap(() => { const g = k.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, (d ? 'rgba(40,40,38,' : 'rgba(215,215,210,') + al + ')'); g.addColorStop(1, d ? 'rgba(40,40,38,0)' : 'rgba(215,215,210,0)'); k.fillStyle = g; k.fillRect(x - r, y - r, 2 * r, 2 * r); }); }
    const im = k.getImageData(0, 0, n, n), dt = im.data; for (let i = 0; i < dt.length; i += 4) { const v = (rnd() - 0.5) * 22; dt[i] += v; dt[i + 1] += v; dt[i + 2] += v; } k.putImageData(im, 0, 0);
    for (let i = 0; i < 2600; i++) { k.fillStyle = rnd() < 0.5 ? 'rgba(30,30,28,0.25)' : 'rgba(225,225,220,0.22)'; k.fillRect(rnd() * n, rnd() * n, 1 + rnd() * 1.6, 1 + rnd() * 1.6); }
    k.lineCap = 'round'; for (let i = 0; i < 7; i++) { let x = rnd() * n, y = rnd() * n, a = rnd() * 6.28; const pts = [[x, y]]; for (let j = 0; j < 16; j++) { a += (rnd() - 0.5) * 0.9; x += Math.cos(a) * 24; y += Math.sin(a) * 24; pts.push([x, y]); } wrap(() => { k.strokeStyle = 'rgba(35,35,33,0.34)'; k.lineWidth = 0.9; k.beginPath(); k.moveTo(pts[0][0], pts[0][1]); for (const q of pts) k.lineTo(q[0], q[1]); k.stroke(); }); }
    for (let i = 0; i < 9; i++) { const x = rnd() * n, y = rnd() * n, a = rnd() * 6.28, L = 180 + rnd() * 320, bd = (rnd() - 0.5) * 160, w = 7 + rnd() * 5; wrap(() => { k.strokeStyle = 'rgba(20,20,20,' + (0.05 + rnd() * 0.05) + ')'; k.lineWidth = w; k.beginPath(); k.moveTo(x, y); k.quadraticCurveTo(x + Math.cos(a) * L / 2 - Math.sin(a) * bd, y + Math.sin(a) * L / 2 + Math.cos(a) * bd, x + Math.cos(a) * L, y + Math.sin(a) * L); k.stroke(); }); }
    for (let i = 0; i < 5; i++) { const x = rnd() * n, y = rnd() * n, r = 14 + rnd() * 30; wrap(() => { const g = k.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, 'rgba(25,22,18,0.22)'); g.addColorStop(0.6, 'rgba(25,22,18,0.1)'); g.addColorStop(1, 'rgba(25,22,18,0)'); k.fillStyle = g; k.fillRect(x - r, y - r, 2 * r, 2 * r); }); }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1 / 3.2, 1 / 3.2); t.anisotropy = 16; list.push(t); return t; };
  // briques de terre cuite : 22 × 6,5 cm à joints croisés de 1 cm (4 briques × 12 assises par motif, raccord invisible), teinte propre
  // à chaque brique, grain, éclats d'arête, joints creux ombrés en tête et éclairés en pied, voiles de salpêtre
  const blockTex = () => { const n = 1024, c = document.createElement('canvas'); c.width = c.height = n; const k = c.getContext('2d'); let sd = 53; const rnd = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
    const bw = n / 4, bh = n / 12, jt = 11, PALB = [[152, 76, 54], [138, 64, 46], [166, 90, 62], [124, 58, 44], [174, 100, 72], [146, 70, 50], [98, 52, 44], [160, 84, 58]];
    k.fillStyle = '#b4ad9f'; k.fillRect(0, 0, n, n);
    for (let i = 0; i < 26000; i++) { k.fillStyle = rnd() < 0.5 ? 'rgba(70,64,54,0.2)' : 'rgba(235,230,218,0.22)'; k.fillRect(rnd() * n, rnd() * n, 1 + rnd() * 2.2, 1 + rnd() * 2.2); }
    for (let r = 0; r < 12; r++) { const row = [0, 1, 2, 3].map(() => { const b = PALB[Math.floor(rnd() * PALB.length) % PALB.length], v = 0.9 + rnd() * 0.2; return { col: b.map((u) => Math.round(u * v)), j: [rnd() * 3, rnd() * 3, rnd() * 3, rnd() * 3], ch: rnd(), st: rnd() }; });
      for (let cc = -1; cc < 5; cc++) { const B = row[((cc % 4) + 4) % 4], x = (cc + (r % 2) * 0.5) * bw + jt / 2 + B.j[0], y = r * bh + jt / 2 + B.j[1], w = bw - jt - B.j[0] - B.j[2], h = bh - jt - B.j[1] - B.j[3], [R, G, Bl] = B.col;
        k.fillStyle = 'rgb(' + R + ',' + G + ',' + Bl + ')'; k.fillRect(x, y, w, h);
        // nuance dans la masse : cœur un peu plus sombre ou plus clair, traînées de cuisson
        const g = k.createLinearGradient(x, y, x + w, y + h); g.addColorStop(0, 'rgba(255,220,190,' + (0.04 + B.st * 0.1) + ')'); g.addColorStop(0.5, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(30,10,5,' + (0.05 + (1 - B.st) * 0.12) + ')'); k.fillStyle = g; k.fillRect(x, y, w, h);
        // arêtes : pied de joint éclairé en tête de brique, ombre en sous-face et sur un flanc
        k.fillStyle = 'rgba(255,235,215,0.2)'; k.fillRect(x, y, w, 2.5); k.fillStyle = 'rgba(25,10,8,0.3)'; k.fillRect(x, y + h - 3, w, 3); k.fillStyle = 'rgba(25,10,8,0.16)'; k.fillRect(x + w - 2.5, y, 2.5, h);
        // éclat d'arête
        if (B.ch > 0.82) { const cx2 = B.ch > 0.8 ? x : x + w, cy2 = B.j[2] > 1.5 ? y : y + h, sz = 3 + B.ch * 5; k.fillStyle = '#aaa294'; k.beginPath(); k.moveTo(cx2, cy2); k.lineTo(cx2 + (cx2 === x ? sz : -sz), cy2); k.lineTo(cx2, cy2 + (cy2 === y ? sz * 0.6 : -sz * 0.6)); k.closePath(); k.fill(); } }
      // joint horizontal : ombre portée par l'assise du dessus
      k.fillStyle = 'rgba(30,24,18,0.34)'; k.fillRect(0, r * bh - jt / 2 + 0.5, n, 3.5); if (r === 0) k.fillRect(0, n - jt / 2 + 0.5, n, 3.5);
      for (let cc = -1; cc < 5; cc++) { const x = (cc + (r % 2) * 0.5) * bw - jt / 2; k.fillStyle = 'rgba(30,24,18,0.22)'; k.fillRect(x + 0.5, r * bh + jt / 2, 3, bh - jt); } }
    // grain de la terre cuite et piqûres
    const im = k.getImageData(0, 0, n, n), dt = im.data; for (let i = 0; i < dt.length; i += 4) { const v = (rnd() - 0.5) * 26; dt[i] += v; dt[i + 1] += v * 0.9; dt[i + 2] += v * 0.85; } k.putImageData(im, 0, 0);
    for (let i = 0; i < 5000; i++) { k.fillStyle = rnd() < 0.65 ? 'rgba(40,18,14,0.3)' : 'rgba(240,210,190,0.25)'; k.fillRect(rnd() * n, rnd() * n, 1 + rnd() * 2.4, 1 + rnd() * 1.6); }
    // salpêtre : voiles clairs
    for (let i = 0; i < 7; i++) { const x = rnd() * n, y = rnd() * n, rr = 70 + rnd() * 150, al = 0.07 + rnd() * 0.09; for (const ox of [-n, 0, n]) for (const oy of [-n, 0, n]) { const g = k.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, rr); g.addColorStop(0, 'rgba(236,230,220,' + al + ')'); g.addColorStop(1, 'rgba(236,230,220,0)'); k.fillStyle = g; k.fillRect(x + ox - rr, y + oy - rr, 2 * rr, 2 * rr); } }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1 / 0.92, 1 / 0.9); t.anisotropy = 16; list.push(t); return t; };
  // sol de parking : résine grise peinte au rouleau, joints sciés, lignes et numéros de place au pochoir, traces de pneus,
  // taches d'huile, poussière en pied de mur. Une image par garage (300 px par mètre), nord en haut, porte en bas.
  const parkTex = (w, d, o) => { const S = 300, W = Math.round(w * S), H = Math.round(d * S), c = document.createElement('canvas'); c.width = W; c.height = H; const k = c.getContext('2d');
    let sd = o.seed; const rnd = () => (sd = (sd * 16807) % 2147483647) / 2147483647, m = (v) => v * S;
    k.fillStyle = '#979b9e'; k.fillRect(0, 0, W, H);
    // nuances de la résine, passes de rouleau
    for (let i = 0; i < 160; i++) { const x = rnd() * W, y = rnd() * H, r = m(0.25 + rnd() * 0.9), dk = rnd() < 0.5, al = 0.025 + rnd() * 0.045; const g = k.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, (dk ? 'rgba(52,55,58,' : 'rgba(190,194,196,') + al + ')'); g.addColorStop(1, dk ? 'rgba(52,55,58,0)' : 'rgba(190,194,196,0)'); k.fillStyle = g; k.fillRect(x - r, y - r, 2 * r, 2 * r); }
    for (let x = 0; x < W; x += m(0.23)) { k.fillStyle = 'rgba(' + (rnd() < 0.5 ? '60,63,66' : '176,180,183') + ',' + (0.02 + rnd() * 0.03) + ')'; k.fillRect(x + rnd() * 6, 0, m(0.2 + rnd() * 0.05), H); }
    // usure du passage des roues : résine ternie puis gomme, deux traces par place
    k.lineCap = 'round'; k.lineJoin = 'round';
    for (const t of o.tracks) for (const sx of [-1, 1]) for (let p = 0; p < 5; p++) { const x = t.x + sx * 0.78 + (rnd() - 0.5) * 0.07, bend = (t.bend || 0) + (rnd() - 0.5) * 0.12;
      k.strokeStyle = p < 2 ? 'rgba(176,179,180,0.10)' : 'rgba(24,24,25,' + (0.05 + rnd() * 0.06) + ')'; k.lineWidth = m(p < 2 ? 0.3 : 0.13 + rnd() * 0.08);
      k.beginPath(); k.moveTo(m(x + bend), H + 10); k.bezierCurveTo(m(x + bend * 0.6), m(d - 1.4), m(x), m(d - 2.6), m(x), m(t.z0 + rnd() * 0.5)); k.stroke(); }
    // crissements courts près de la porte
    for (let i = 0; i < 6; i++) { const t = o.tracks[i % o.tracks.length], x = t.x + (rnd() < 0.5 ? -0.78 : 0.78) + (rnd() - 0.5) * 0.3, z = d - 0.4 - rnd() * 1.6, a = -1.57 + (rnd() - 0.5) * 0.9, L = 0.35 + rnd() * 0.5; k.strokeStyle = 'rgba(18,18,19,' + (0.1 + rnd() * 0.1) + ')'; k.lineWidth = m(0.14); k.beginPath(); k.moveTo(m(x), m(z)); k.quadraticCurveTo(m(x + Math.cos(a) * L / 2 + 0.08), m(z + Math.sin(a) * L / 2), m(x + Math.cos(a) * L), m(z + Math.sin(a) * L)); k.stroke(); }
    // joints sciés de la dalle
    const joint = (x0, z0, x1, z1) => { k.strokeStyle = 'rgba(28,29,30,0.75)'; k.lineWidth = 2.2; k.beginPath(); k.moveTo(m(x0), m(z0)); k.lineTo(m(x1), m(z1)); k.stroke(); k.strokeStyle = 'rgba(205,208,210,0.22)'; k.lineWidth = 1.2; k.beginPath(); k.moveTo(m(x0) + 2.4, m(z0) + 2.4); k.lineTo(m(x1) + 2.4, m(z1) + 2.4); k.stroke(); };
    for (const j of o.joints) joint(...j);
    // peinture : lignes de 10 cm, seuil jaune, numéros au pochoir
    const paint = (col) => (x0, z0, x1, z1) => { k.fillStyle = col; k.fillRect(m(x0), m(z0), m(x1 - x0), m(z1 - z0)); };
    const white = paint('#e4e5e1'), yellow = paint('#d6a51c');
    for (const l of o.lines) white(...l);
    if (o.sill) yellow(...o.sill);
    k.textAlign = 'center'; k.textBaseline = 'middle'; k.fillStyle = '#e4e5e1';
    for (const n of o.nums) { k.font = '900 ' + Math.round(m(0.62)) + 'px "Arial Narrow", Arial, sans-serif'; k.fillText(n.t, m(n.x), m(n.z)); }
    // peinture usée : éclats qui laissent voir la résine, salissure générale
    for (let i = 0; i < W * H / 260; i++) { k.fillStyle = rnd() < 0.6 ? 'rgba(120,124,127,0.5)' : 'rgba(70,72,74,0.3)'; k.fillRect(rnd() * W, rnd() * H, 1 + rnd() * 2.6, 1 + rnd() * 2.2); }
    for (const t of o.tracks) for (const sx of [-1, 1]) { const g = k.createLinearGradient(m(t.x + sx * 0.78 - 0.2), 0, m(t.x + sx * 0.78 + 0.2), 0); g.addColorStop(0, 'rgba(60,62,64,0)'); g.addColorStop(0.5, 'rgba(60,62,64,0.16)'); g.addColorStop(1, 'rgba(60,62,64,0)'); k.fillStyle = g; k.fillRect(m(t.x + sx * 0.78 - 0.2), m(t.z0), m(0.4), H); }
    // taches d'huile sous les moteurs, auréoles d'eau
    for (const s of o.stains) for (let i = 0; i < 4; i++) { const x = m(s[0] + (rnd() - 0.5) * 0.5), y = m(s[1] + (rnd() - 0.5) * 0.6), r = m(0.05 + rnd() * 0.14); const g = k.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, 'rgba(22,20,17,0.5)'); g.addColorStop(0.7, 'rgba(22,20,17,0.3)'); g.addColorStop(0.86, 'rgba(22,20,17,0.42)'); g.addColorStop(1, 'rgba(22,20,17,0)'); k.fillStyle = g; k.fillRect(x - r, y - r, 2 * r, 2 * r); }
    for (let i = 0; i < 5; i++) { const x = rnd() * W, y = H - rnd() * m(2.2), r = m(0.2 + rnd() * 0.4); k.strokeStyle = 'rgba(206,208,206,0.13)'; k.lineWidth = 3; k.beginPath(); k.ellipse(x, y, r, r * (0.5 + rnd() * 0.4), rnd() * 3, 0, 6.3); k.stroke(); }
    // poussière et noir en pied de mur
    for (const [x0, y0, x1, y1] of [[0, 0, 0.16, 0], [1, 0, -0.16, 0], [0, 0, 0, 0.16], [0, 1, 0, -0.16]]) { const g = k.createLinearGradient(x0 * W, y0 * H, x0 * W + m(x1), y0 * H + m(y1)); g.addColorStop(0, 'rgba(34,35,36,0.34)'); g.addColorStop(1, 'rgba(34,35,36,0)'); k.fillStyle = g; k.fillRect(0, 0, W, H); }
    // grain fin
    const im = k.getImageData(0, 0, W, H), dt = im.data; for (let i = 0; i < dt.length; i += 4) { const v = (rnd() - 0.5) * 15; dt[i] += v; dt[i + 1] += v; dt[i + 2] += v; } k.putImageData(im, 0, 0);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 16; list.push(t);
    const gn = grainTex(); gn.repeat.set(w / 0.45, d / 0.45);
    return { map: t, normalMap: gn, normalScale: new THREE.Vector2(0.2, 0.2), roughness: 0.46 }; };
  const PK = opt.park || [{ w: 4.85, d: 7.455 }, { w: 3.35, d: 9.255 }];
  const out = {
    hallBlock: std('hallBlock', 0xffffff, { map: blockTex(), roughness: 0.92, normalMap: grainTex(), normalScale: new THREE.Vector2(0.6, 0.6) }),
    hallConc: std('hallConc', 0xffffff, { map: concTex(), roughness: 0.62, normalMap: grainTex(), normalScale: new THREE.Vector2(0.25, 0.25) }, [0.12, 22, 0.03]),
    hallPark1: std('hallPark1', 0xffffff, parkTex(PK[0].w, PK[0].d, { seed: 71, tracks: [{ x: 1.2, z0: 1.9, bend: 0.5 }, { x: 3.48, z0: 1.6, bend: -0.25 }],
      joints: [[0, 3.7, PK[0].w, 3.7], [2.28, 0, 2.28, PK[0].d]], lines: [[2.23, 1.95, 2.33, PK[0].d - 0.25], [1.93, 1.85, 2.63, 1.95]], sill: [1.5, PK[0].d - 0.2, PK[0].w - 0.05, PK[0].d - 0.1],
      nums: [{ t: '1', x: 1.2, z: PK[0].d - 0.62 }, { t: '2', x: 3.48, z: PK[0].d - 0.62 }], stains: [[1.2, 5.2], [3.48, 5.0]] }), [0.24, 46, 0.045]),
    hallPark2: std('hallPark2', 0xffffff, parkTex(PK[1].w, PK[1].d, { seed: 137, tracks: [{ x: 1.65, z0: 0.9, bend: 0 }],
      joints: [[0, 3.1, PK[1].w, 3.1], [0, 6.2, PK[1].w, 6.2]], lines: [[0.3, 3.38, PK[1].w - 0.3, 3.48]], sill: [0.05, PK[1].d - 0.2, PK[1].w - 0.05, PK[1].d - 0.1],
      nums: [{ t: '3', x: 1.65, z: PK[1].d - 0.5 }, { t: '4', x: 1.65, z: 2.85 }], stains: [[1.65, 7.4], [1.65, 1.9]] }), [0.24, 46, 0.045]),
    hallSign2: std('hallSign2', 0xffffff, { map: tex2, roughness: 0.7 }),
    hallStone: from(MAT.tile, 'hallStone', { roughness: 0.42, envMapIntensity: 0.35 }),
    hallWall: from(MAT.wall, 'hallWall'),
    hallCeil: from(MAT.ceil, 'hallCeil'),
    hallOak: from(MAT.oak || MAT.wood, 'hallOak', { envMapIntensity: 0.25 }),
    hallDark: std('hallDark', 0x202224, { roughness: 0.72 }),
    hallSteel: from(MAT.steel || MAT.dark, 'hallSteel', { color: new THREE.Color(0x3a3d41), roughness: 0.42, metalness: 0.7, envMapIntensity: 0.5 }),
    hallBrass: from(MAT.brass || MAT.wood, 'hallBrass', { envMapIntensity: 0.6 }),
    hallCoir: std('hallCoir', 0x2b2a28, { roughness: 1 }),
    hallLeather: opt.leather ? from(opt.leather, 'hallLeather', { color: new THREE.Color(0x6d4a35) }) : std('hallLeather', 0x6d4a35, { roughness: 0.55 }),
    hallSign: std('hallSign', 0xffffff, { map: tex, roughness: 0.7 }),
    hallRubber: std('hallRubber', 0xffffff, { roughness: 0.92, normalMap: grainTex(), normalScale: new THREE.Vector2(0.5, 0.5) }, [0.05, 10, 0.012]),
    hallPaint: std('hallPaint', 0xffffff, { roughness: 0.18 }, [1.2, 60, 0.18]),                       // peinture vernie des cadres
    hallChrome: std('hallChrome', 0xd9dbde, { roughness: 0.12 }, [1.6, 90, 0.35]),                    // alu poli, chromes
    hallTyre: std('hallTyre', 0xffffff, { map: tyreTex(false), roughness: 0.92 }, [0.05, 10, 0.012]),
    hallTyreK: std('hallTyreK', 0xffffff, { map: tyreTex(true), roughness: 0.92 }, [0.05, 10, 0.012]),
    hallDecal: std('hallDecal', 0xffffff, { map: decalT, roughness: 0.18 }, [1.2, 60, 0.18]),
    hallRed: std('hallRed', 0xb3201f, { roughness: 0.35 }),
    hallLacquer: std('hallLacquer', 0xffffff, { roughness: 0.42, normalMap: grainTex(), normalScale: new THREE.Vector2(0.12, 0.12) }, [0.24, 46, 0.045]),   // tôle laquée au four : unie, légère peau d'orange
    hallInox: std('hallInox', 0xc4c8cc, { roughness: 0.3 }, [0.7, 90, 0.12]),
    hallPlastic: std('hallPlastic', 0xffffff, { roughness: 0.5, map: grimeTex(), normalMap: grainTex(), normalScale: new THREE.Vector2(0.35, 0.35) }, [0.16, 28, 0.035]),
    hallFaience: std('hallFaience', 0xffffff, { map: tileTex(4, 0.8, 236, '#b9b9b4', 5, 1500), roughness: 0.25 }, [0.5, 180, 0.05]),
    hallGres: std('hallGres', 0xffffff, { ...gresTex(), roughness: 1, normalScale: new THREE.Vector2(1, 1) }, [0.3, 70, 0.05]),
  };
  out.hallStone.color = new THREE.Color(0xe6dfd3);
  return { mats: out, uniform: U, planGain: PG, lamps: LAMPS };
}

export function buildHall(THREE, P, o) {
  const fy = P.fy, H = P.H, xW = o.xW, xE = o.xE, xN = o.xNiche, zS = o.zS, zN = o.zN, zB = o.zBranch, xB = o.xBranch, door = o.door;
  const V = THREE.Vector3;
  // ------------------------------------------------------------------ lumière
  const yC = H - 0.09;                                   // plafond décroché
  const washX = xW + 0.42, wash = [], cove = [], downs = [];
  for (let z = -0.75; z > zB + 0.3; z -= 1.3) wash.push([washX, yC, z]);
  for (let z = -1.5; z > zN + 0.15; z -= 0.25) cove.push([xE - 0.11, yC + 0.02, z]);
  for (const x of [xB + 1.1, xB + 2.6]) downs.push([x, yC, (zB + zN) / 2]);
  downs.push([xN - 0.25, yC, -0.6]);
  const occl = [];                                       // ombres de contact au sol : [x0, x1, z0, z1, force, flou]
  let zone = 0, wallAO = false; const binL = []; let ZL = binL;                         // zone 1 : local poubelles (ses propres réglettes, pas les spots du hall)
  const light = (px, py, pz, nx, ny, nz) => {
    if (zone === 1 && ZL.cave) {
      // caves : chaque hublot n'éclaire que sa pièce (les murs arrêtent la lumière), halo rond au plafond, pénombre entre deux hublots
      let E = ny < -0.5 ? 0.04 : 0.065 + 0.015 * ny;
      for (const L of ZL) { const b = L[3]; if (px < b[0] || px > b[1] || pz < b[2] || pz > b[3]) continue;
        const hx = L[0] - px, hz = L[2] - pz, hd = Math.hypot(hx, hz);
        if (ny < -0.5) { E += 0.75 * Math.exp(-hd / 0.2) + 0.16 * Math.exp(-hd / 0.7); continue; }
        const dy = L[1] - (py - fy), d2 = hx * hx + dy * dy + hz * hz + 0.12, nl = (nx * hx + ny * dy + nz * hz) / Math.sqrt(d2);
        E += 0.075 / (1 + hd * hd * 0.25);                                              // lumière renvoyée par les murs de la pièce
        if (nl > 0) E += 3.0 * nl / d2 * (0.35 + 0.65 * Math.min(1, Math.max(0, dy) / 0.35)); }   // le socle masque ce qui est au ras du plafond
      if (ny > 0.5 && py - fy < 0.05) for (const b of occl) { const ddx = Math.max(b[0] - px, 0, px - b[1]), ddz = Math.max(b[2] - pz, 0, pz - b[3]), dd = Math.hypot(ddx, ddz); E *= 1 - b[4] * Math.exp(-dd / b[5]); }
      if (wallAO && Math.abs(ny) < 0.5 && py - fy < 1.25) for (const b of occl) { const ddx = Math.max(b[0] - px, 0, px - b[1]), ddz = Math.max(b[2] - pz, 0, pz - b[3]), dd = Math.hypot(ddx, ddz); E *= 1 - 0.42 * Math.exp(-dd / 0.2) * Math.min(1, (1.25 - (py - fy)) / 0.35); }
      return 0.85 * (1 - Math.exp(-E / 0.85));
    }
    if (zone === 1) {
      let E = ny < -0.5 ? 0.5 : 0.24 + 0.05 * ny;
      if (ny < -0.5) for (const L of ZL) { const dx = Math.max(0, Math.abs(px - L[0]) - 0.6), dz = pz - L[2]; E += 0.75 * Math.exp(-Math.hypot(dx, dz) / 0.3); }
      for (const L of ZL) { const dx = L[0] - px, dy = L[1] - (py - fy), dz = L[2] - pz, d2 = dx * dx + dy * dy + dz * dz + 0.3, nl = (nx * dx + ny * dy + nz * dz) / Math.sqrt(d2); if (nl > 0) E += 5.2 * nl / d2; }
      if (ny > 0.5 && py - fy < 0.05) for (const b of occl) { const ddx = Math.max(b[0] - px, 0, px - b[1]), ddz = Math.max(b[2] - pz, 0, pz - b[3]), dd = Math.hypot(ddx, ddz); E *= 1 - b[4] * Math.exp(-dd / b[5]); }
      if (wallAO && Math.abs(ny) < 0.5 && py - fy < 1.25) for (const b of occl) { const ddx = Math.max(b[0] - px, 0, px - b[1]), ddz = Math.max(b[2] - pz, 0, pz - b[3]), dd = Math.hypot(ddx, ddz); E *= 1 - 0.42 * Math.exp(-dd / 0.2) * Math.min(1, (1.25 - (py - fy)) / 0.35); }
      return 1.25 * (1 - Math.exp(-E / 1.25));
    }
    let E = ny < -0.5 ? 0.6 : 0.15 + 0.04 * ny;
    const spot = (L, I, k) => { const dx = L[0] - px, dy = L[1] - (py - fy), dz = L[2] - pz, d2 = dx * dx + dy * dy + dz * dz + 0.02, d = Math.sqrt(d2), nl = (nx * dx + ny * dy + nz * dz) / d; if (nl <= 0) return; const c = dy / d; if (c <= 0) return; E += I * Math.pow(c, k) * nl / d2; };
    for (const L of wash) spot(L, 6.4, 6.5);
    for (const L of downs) spot(L, 6.0, 5);
    for (const L of cove) { const dx = L[0] - px, dy = L[1] - (py - fy), dz = L[2] - pz, d2 = dx * dx + dy * dy + dz * dz + 0.01, d = Math.sqrt(d2), nl = (nx * dx + ny * dy + nz * dz) / d; if (nl > 0 && dy > -0.02) E += 0.30 * nl / d2; }
    if (ny > 0.5 && py - fy < 0.05) for (const b of occl) { const ddx = Math.max(b[0] - px, 0, px - b[1]), ddz = Math.max(b[2] - pz, 0, pz - b[3]), dd = Math.hypot(ddx, ddz); E *= 1 - b[4] * Math.exp(-dd / b[5]); }
    return 1.25 * (1 - Math.exp(-E / 1.25));
  };
  const lit = (g) => {
    if (g.index) g = g.toNonIndexed();
    if (!g.attributes.normal) g.computeVertexNormals();
    const p = g.attributes.position, n = g.attributes.normal, s = new Float32Array(p.count);
    for (let i = 0; i < p.count; i++) s[i] = light(p.getX(i), p.getY(i), p.getZ(i), n.getX(i), n.getY(i), n.getZ(i));
    g.setAttribute('shade', new THREE.BufferAttribute(s, 1));
    return g;
  };
  const put = (mk, g, tint, keepUV = false) => P.push(mk, lit(g), { tint: tint || [1, 1, 1], keepUV });
  // boîte (y depuis le sol fini), subdivisée en hauteur pour le dégradé de lumière
  const box = (mk, x0, x1, y0, y1, z0, z1, tint, seg = 0) => {
    const g = new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0, 1, seg || Math.max(1, Math.round((y1 - y0) / 0.25)), 1);
    g.translate((x0 + x1) / 2, fy + (y0 + y1) / 2, (z0 + z1) / 2); put(mk, g, tint);
  };
  const cyl = (mk, r, h, x, y, z, tint, seg = 20, axis = 'y') => { const g = new THREE.CylinderGeometry(r, r, h, seg); if (axis === 'x') g.rotateZ(Math.PI / 2); if (axis === 'z') g.rotateX(Math.PI / 2); g.translate(x, fy + y, z); put(mk, g, tint); };
  // pan quadrillé : origine O, axes U et V (longueurs en m), normale N ; trous = [u0, u1, v0, v1]
  const pane = (mk, O, U, Vv, N, tint, holes = [], step = 0.14, uvr = null) => {
    const lu = Math.hypot(...U), lv = Math.hypot(...Vv);
    const cuts = (L, hs) => { const a = [0, L, ...hs.filter((h) => h > 0 && h < L)]; const n = Math.max(1, Math.round(L / step)); for (let i = 1; i < n; i++) a.push(L * i / n); return [...new Set(a.map((v) => Math.round(v * 1e4) / 1e4))].sort((p, q) => p - q); };
    const us = cuts(lu, holes.flatMap((h) => [h[0], h[1]])), vs = cuts(lv, holes.flatMap((h) => [h[2], h[3]]));
    const pos = [], nor = [], uv = [];
    const at = (u, v) => [O[0] + U[0] * u / lu + Vv[0] * v / lv, fy + O[1] + U[1] * u / lu + Vv[1] * v / lv, O[2] + U[2] * u / lu + Vv[2] * v / lv];
    // sens des triangles : face visible du côté de N
    const cx = U[1] * Vv[2] - U[2] * Vv[1], cyy = U[2] * Vv[0] - U[0] * Vv[2], cz = U[0] * Vv[1] - U[1] * Vv[0], flip = cx * N[0] + cyy * N[1] + cz * N[2] < 0;
    for (let i = 0; i < us.length - 1; i++) for (let j = 0; j < vs.length - 1; j++) {
      const um = (us[i] + us[i + 1]) / 2, vm = (vs[j] + vs[j + 1]) / 2;
      if (holes.some((h) => um > h[0] && um < h[1] && vm > h[2] && vm < h[3])) continue;
      const q = [[us[i], vs[j]], [us[i + 1], vs[j]], [us[i + 1], vs[j + 1]], [us[i], vs[j + 1]]];
      for (const k of (flip ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3])) { pos.push(...at(q[k][0], q[k][1])); nor.push(...N); if (uvr) uv.push(uvr[0] + (uvr[1] - uvr[0]) * q[k][0] / lu, uvr[2] + (uvr[3] - uvr[2]) * q[k][1] / lv); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    if (uvr) g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    put(mk, g, tint, !!uvr);
  };
  // cellule de l'atlas de signalétique (4 × 8 cellules de 256 × 128 px ; v vers le haut)
  const cellUV = (i, j, w = 1, h = 1) => [i / 4, (i + w) / 4, 1 - (j + h) / 8, 1 - j / 8];

  P.walkOnly(() => {
    const GREIGE = [0.80, 0.765, 0.715], WHITE = [1, 1, 1], e = 0.008;
    // mobilier posé (déclaré avant le sol pour ses ombres de contact)
    const bz0 = -7.35, bz1 = -5.75, bx1 = xW + 0.46;                       // banc, contre le mur ouest
    occl.push([xW, bx1, bz0, bz1, 0.42, 0.22]);
    occl.push([xN - 0.47, xN - 0.07, -0.82, -0.42, 0.62, 0.16]);             // bac de la plante, dans le renfoncement
    // ---------------------------------------------------------------- sol
    P.planToo(true);   // visible aussi en vue de dessus
    pane('hallStone', [xW, 0.006, zS], [xE - xW, 0, 0], [0, 0, zN - zS], [0, 1, 0], WHITE);
    pane('hallStone', [xE, 0.006, zS], [xN - xE, 0, 0], [0, 0, o.zNiche - zS], [0, 1, 0], WHITE);
    pane('hallStone', [xB, 0.006, zB], [xW - xB, 0, 0], [0, 0, zN - zB], [0, 1, 0], WHITE);
    // tapis d'entrée encastré, cadre laiton
    const mx0 = door[0] + 0.1, mx1 = door[1] - 0.06, mz0 = -1.75, mz1 = -0.12;
    pane('hallCoir', [mx0, 0.012, mz1], [mx1 - mx0, 0, 0], [0, 0, mz0 - mz1], [0, 1, 0], WHITE, [], 0.2);
    for (const [a, b, c, d] of [[mx0 - 0.012, mx1 + 0.012, mz1, mz1 + 0.012], [mx0 - 0.012, mx1 + 0.012, mz0 - 0.012, mz0], [mx0 - 0.012, mx0, mz0, mz1], [mx1, mx1 + 0.012, mz0, mz1]]) box('hallBrass', a, b, 0.004, 0.014, c, d, WHITE, 1);
    P.planToo(false);
    // ---------------------------------------------------------------- plafond décroché, joint creux, gorge à l'est
    const cg = 0.03, cE = xE - 0.16;
    pane('hallCeil', [xW + cg, yC, zS - cg], [cE - xW - cg, 0, 0], [0, 0, zN + cg - (zS - cg)], [0, -1, 0], WHITE, [], 0.2);
    pane('hallCeil', [cE, yC, zS - cg], [xN - cg - cE, 0, 0], [0, 0, o.zNiche + cg - (zS - cg)], [0, -1, 0], WHITE, [], 0.2);
    pane('hallCeil', [xB + cg, yC, zB - cg], [xW + cg - xB - cg, 0, 0], [0, 0, zN + cg - (zB - cg)], [0, -1, 0], WHITE, [], 0.2);
    box('hallCeil', cE - 0.012, cE, yC, H - 0.005, zN + cg, o.zNiche - 0.02, WHITE, 1);          // joue de la gorge
    box('hallDark', xW, xE, H - 0.012, H - 0.004, zN, zS, WHITE, 1);                              // fond sombre au-dessus du joint creux
    P.B('spot', xE - 0.075, xE - 0.045, H - 0.06, H - 0.05, zN + 0.1, o.zNiche - 0.06);           // ruban lumineux de la gorge
    for (const L of [...wash, ...downs]) { cyl('hallDark', 0.052, 0.006, L[0], yC - 0.002, L[2], WHITE, 28); const g = new THREE.CylinderGeometry(0.034, 0.034, 0.004, 24); g.translate(L[0], fy + yC - 0.006, L[2]); P.push('spot', g); }
    // ---------------------------------------------------------------- murs (peau devant les cloisons)
    const dH = 2.04;
    pane('hallWall', [xW + e, 0, zS], [0, 0, zB - zS], [0, H, 0], [1, 0, 0], GREIGE, [[zS - o.garage[1], zS - o.garage[0], 0, dH]]);          // ouest (porte du garage)
    pane('hallWall', [xE - e, 0, o.zNiche], [0, 0, zN - o.zNiche], [0, H, 0], [-1, 0, 0], GREIGE);                                              // est
    pane('hallWall', [door[1] + 0.02, 0, zS - e], [xN - door[1] - 0.02, 0, 0], [0, H, 0], [0, 0, -1], GREIGE);                                   // sud, à droite de la porte
    pane('hallWall', [xN - e, 0, zS], [0, 0, o.zNiche - zS], [0, H, 0], [-1, 0, 0], GREIGE);
    // embrasure de la porte d'entrée (le mur de façade est creux : on l'habille jusqu'au vantail)
    { const zD = o.zDoor, hD = o.doorH, xJ = door[1] + 0.02;
      pane('hallWall', [xW, hD, zS - e], [xJ - xW, 0, 0], [0, H - hD, 0], [0, 0, -1], GREIGE);            // imposte
      pane('hallWall', [xJ, 0, zS], [0, 0, zD - zS], [0, hD, 0], [-1, 0, 0], GREIGE, [], 0.08);           // tableau est
      pane('hallWall', [xW + e, 0, zS], [0, 0, zD - zS], [0, hD, 0], [1, 0, 0], GREIGE, [], 0.08);        // tableau ouest
      pane('hallWall', [xW, hD, zS], [xJ - xW, 0, 0], [0, 0, zD - zS], [0, -1, 0], GREIGE, [], 0.08);     // sous-face du linteau
      pane('hallStone', [xW, 0.006, zD], [xJ - xW, 0, 0], [0, 0, zS - zD], [0, 1, 0], WHITE, [], 0.08); } // seuil                                                      // renfoncement
    pane('hallWall', [xE, 0, o.zNiche + e], [xN - xE, 0, 0], [0, H, 0], [0, 0, 1], GREIGE);
    pane('hallWall', [xB, 0, zB - e], [xW - xB, 0, 0], [0, H, 0], [0, 0, -1], GREIGE);                                                            // branche vers l'ascenseur
    pane('hallWall', [xB, 0, zN + e], [xE - xB, 0, 0], [0, H, 0], [0, 0, 1], GREIGE, o.north.map(([a, b]) => [a - xB, b - xB, 0, dH]));
    // plinthes noires (7 cm)
    const sk = (x0, x1, z0, z1) => box('hallDark', x0, x1, 0.006, 0.076, z0, z1, WHITE, 1);
    sk(xW + e, xW + e + 0.012, o.garage[0], zB); sk(xW + e, xW + e + 0.012, zS - 0.02, o.garage[1]);
    sk(xE - e - 0.012, xE - e, zN, o.zNiche); sk(xN - e - 0.012, xN - e, o.zNiche, zS); sk(xE, xN, o.zNiche + e, o.zNiche + e + 0.012);
    sk(door[1] + 0.06, xN, zS - e - 0.012, zS - e); sk(xB, xW, zB - e - 0.012, zB - e);
    { let a = xB; for (const [h0, h1] of [...o.north, [xE, xE]]) { if (h0 > a) sk(a, h0, zN + e, zN + e + 0.012); a = h1; } }
    // ---------------------------------------------------------------- mur est : tasseaux de chêne sur feutre noir
    const sz0 = -6.6, sz1 = -1.55, sTop = yC - 0.02, bxz = [-4.55, -3.05], byy = [0.92, 1.78];   // bloc de boîtes aux lettres
    box('hallOak', xE - 0.018, xE - e, 0, sTop, sz0, sz1, [0.30, 0.27, 0.24]);
    for (let z = sz1 - 0.012; z > sz0 + 0.04; z -= 0.05) {
      const inBox = z < bxz[1] + 0.04 && z - 0.04 > bxz[0] - 0.04;
      const part = (y0, y1) => { const g = new THREE.BoxGeometry(0.02, y1 - y0, 0.039, 1, Math.max(2, Math.round((y1 - y0) / 0.2)), 1); g.translate(xE - 0.028, fy + (y0 + y1) / 2, z - 0.0195); const t = 0.9 + 0.14 * Math.abs(Math.sin(z * 37.7)), ng = g.toNonIndexed(), pp = ng.attributes.position, uu = ng.attributes.uv, off = Math.abs(Math.sin(z * 91.3)) * 3; for (let i = 0; i < pp.count; i++) uu.setXY(i, pp.getY(i) + off, (pp.getZ(i) + pp.getX(i)) * 1.0 + off); put('hallOak', ng, [t, t * 0.985, t * 0.96], true); };
      if (inBox) { part(0.08, byy[0] - 0.03); part(byy[1] + 0.03, sTop); } else part(0.08, sTop);
    }
    // boîtes aux lettres : caisson acier laqué anthracite, 2 rangées × 4 (6 logements, syndic, colis)
    const mxF = xE - 0.075;
    box('hallSteel', mxF, xE - e, byy[0], byy[1], bxz[0], bxz[1], WHITE, 3);
    const cw = (bxz[1] - bxz[0] - 0.03) / 4, ch = (byy[1] - byy[0] - 0.03) / 2;
    for (let r = 0; r < 2; r++) for (let c = 0; c < 4; c++) {
      const z1 = bxz[1] - 0.015 - c * cw, z0 = z1 - cw, y0 = byy[0] + 0.015 + (1 - r) * ch, y1 = y0 + ch, k = r * 4 + c;
      box('hallSteel', mxF - 0.006, mxF, y0 + 0.006, y1 - 0.006, z0 + 0.006, z1 - 0.006, [1.18, 1.18, 1.2], 1);                    // portillon
      box('hallDark', mxF - 0.008, mxF - 0.005, y1 - 0.075, y1 - 0.05, z0 + 0.05, z1 - 0.05, [0.25, 0.25, 0.25], 1);               // fente
      box('hallSteel', mxF - 0.012, mxF - 0.006, y1 - 0.047, y1 - 0.04, z0 + 0.04, z1 - 0.04, [1.9, 1.9, 1.9], 1);                 // volet de fente
      pane('hallSign', [mxF - 0.011, y0 + 0.075, z1 - 0.19], [0, 0, 0.13], [0, 0.045, 0], [-1, 0, 0], WHITE, [], 1, cellUV(k % 4, Math.floor(k / 4)));   // porte-nom
      cyl('hallBrass', 0.011, 0.006, mxF - 0.009, y0 + 0.097, z0 + 0.07, [0.95, 0.95, 0.95], 14, 'x');                              // serrure
    }
    // plaque d'étage et tableau d'affichage (mur est, après les tasseaux)
    pane('hallSign', [xE - e - 0.019, 1.25, -7.67], [0, 0, 0.62], [0, 0.31, 0], [-1, 0, 0], WHITE, [], 1, cellUV(0, 2, 2, 2));
    box('hallDark', xE - e - 0.011, xE - e, 1.235, 1.575, -7.685, -7.035, WHITE, 1);
    pane('hallSign', [xE - e - 0.02, 1.0, -9.2], [0, 0, 0.9], [0, 0.9, 0], [-1, 0, 0], WHITE, [], 1, cellUV(0, 4, 2, 4));
    for (const [a, b, c, d] of [[0.98, 1.92, -8.3, -8.28], [0.98, 1.92, -9.22, -9.2], [0.98, 1.0, -9.2, -8.3], [1.9, 1.92, -9.2, -8.3]]) box('hallSteel', xE - e - 0.03, xE - e, a, b, c, d, [1.6, 1.6, 1.6], 1);
    // extincteur et son pictogramme (mur nord de la branche)
    // ---------------------------------------------------------------- mur ouest : miroir, banc
    const gz0 = -4.9, gz1 = -2.3, gy0 = 0.096, gy1 = 2.42;
    { const g = new THREE.PlaneGeometry(gz1 - gz0, gy1 - gy0); g.rotateY(Math.PI / 2); g.translate(xW + 0.03, fy + (gy0 + gy1) / 2, (gz0 + gz1) / 2); P.push('mirror#901', g, { keepUV: true }); }
    box('hallDark', xW + e, xW + 0.022, gy0 - 0.02, gy1 + 0.02, gz0 - 0.02, gz1 + 0.02, WHITE);
    for (const [a, b, c, d] of [[gy0 - 0.02, gy0, gz0 - 0.02, gz1 + 0.02], [gy1, gy1 + 0.02, gz0 - 0.02, gz1 + 0.02], [gy0, gy1, gz0 - 0.02, gz0], [gy0, gy1, gz1, gz1 + 0.02]]) box('hallDark', xW + 0.028, xW + 0.04, a, b, c, d, [1.4, 1.4, 1.4], 1);
    P.planToo(true);   // visible aussi en vue de dessus
    // banc : piètement acier noir, assise chêne massif, galette cuir
    for (const z of [bz0 + 0.06, bz1 - 0.06]) { box('hallDark', xW + 0.05, bx1 - 0.03, 0.006, 0.03, z - 0.02, z + 0.02, WHITE, 1); box('hallDark', xW + 0.05, bx1 - 0.03, 0.39, 0.41, z - 0.02, z + 0.02, WHITE, 1); for (const x of [xW + 0.05, bx1 - 0.07]) box('hallDark', x, x + 0.04, 0.03, 0.39, z - 0.02, z + 0.02, WHITE, 2); }
    box('hallOak', xW + 0.03, bx1, 0.41, 0.455, bz0, bz1, [1.02, 1, 0.97], 1);
    // galette en cuir : coins arrondis, flancs cousus, passepoil, trois panneaux bombés séparés par des coutures creuses
    {
      const A = 0.195, B = (bz1 - bz0 - 0.36) / 2, R = 0.04, hs = 0.034, puff = 0.024, cx = xW + 0.245, cz = (bz0 + bz1) / 2, y0 = fy + 0.455;
      const seams = [-B / 3, B / 3];
      // carré → coins ronds ; renvoie aussi la distance au bord
      const warp = (x, z) => { const ax = Math.abs(x), az = Math.abs(z), qx = ax - (A - R), qz = az - (B - R); if (qx > 0 && qz > 0) { const m = Math.max(qx, qz), l = Math.hypot(qx, qz) || 1, k = m / l; return [Math.sign(x) * (A - R + qx * k), Math.sign(z) * (B - R + qz * k), R - m]; } return [x, z, Math.min(A - ax, B - az)]; };
      const top = (x, z, d) => { let s = 1; for (const zs of seams) s *= 1 - 0.62 * Math.exp(-Math.pow((z - zs) / 0.016, 2)); const e = 1 - Math.exp(-d / 0.03); const w = 0.0016 * Math.sin(x * 61 + z * 17) * Math.sin(z * 43 - x * 23); return hs + (puff * s + w) * e; };
      const occ = (z, d) => { let s = 1; for (const zs of seams) s *= 1 - 0.38 * Math.exp(-Math.pow((z - zs) / 0.011, 2)); return s * (0.8 + 0.2 * (1 - Math.exp(-d / 0.012))); };
      const nx = 22, nz = 96, pos = [], ao = [], idx = [];
      for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) { const [x, z, d] = warp(-A + 2 * A * i / nx, -B + 2 * B * j / nz); pos.push(cx + x, y0 + top(x, z, d), cz + z); ao.push(occ(z, d)); }
      for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const a = j * (nx + 1) + i, b2 = a + 1, c = a + nx + 1, d2 = c + 1; idx.push(a, c, b2, b2, c, d2); }
      const fin = (g, aoArr) => { g.computeVertexNormals(); g.setAttribute('ao', new THREE.Float32BufferAttribute(aoArr, 1)); const q = lit(g), sh = q.attributes.shade, k = q.attributes.ao; for (let i = 0; i < sh.count; i++) sh.setX(i, sh.getX(i) * k.getX(i)); q.deleteAttribute('ao'); return q; };
      const gt = new THREE.BufferGeometry(); gt.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); gt.setIndex(idx);
      P.push('hallLeather', fin(gt, ao), { tint: WHITE });
      // contour (sens horaire vu de dessus) pour les flancs et le passepoil
      const ring = []; const arc = (ox, oz, a0) => { for (let k = 0; k <= 8; k++) { const t = a0 + k / 8 * Math.PI / 2; ring.push([ox + R * Math.cos(t), oz + R * Math.sin(t)]); } };
      arc(A - R, B - R, 0); arc(-A + R, B - R, Math.PI / 2); arc(-A + R, -B + R, Math.PI); arc(A - R, -B + R, 1.5 * Math.PI);
      const dense = []; for (let k = 0; k < ring.length; k++) { const p0 = ring[k], p1 = ring[(k + 1) % ring.length], n = Math.max(1, Math.round(Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) / 0.03)); for (let m = 0; m < n; m++) dense.push([p0[0] + (p1[0] - p0[0]) * m / n, p0[1] + (p1[1] - p0[1]) * m / n]); }
      const N = dense.length, out = (k) => { const p0 = dense[(k + N - 1) % N], p1 = dense[(k + 1) % N], tx = p1[0] - p0[0], tz = p1[1] - p0[1], l = Math.hypot(tx, tz) || 1; return [tz / l, -tx / l]; };
      // flancs légèrement bombés
      { const ps = [], as = [], ix = [], rows = 5; for (let k = 0; k <= N; k++) { const p0 = dense[k % N], o2 = out(k % N); for (let r = 0; r <= rows; r++) { const t = r / rows, bul = 0.004 * Math.sin(Math.PI * t); ps.push(cx + p0[0] + o2[0] * bul, y0 + hs * t, cz + p0[1] + o2[1] * bul); as.push(0.62 + 0.38 * Math.sin(Math.PI * Math.min(1, t * 0.9 + 0.1) / 2)); } }
        for (let k = 0; k < N; k++) for (let r = 0; r < rows; r++) { const a = k * (rows + 1) + r, b2 = a + 1, c = a + rows + 1, d2 = c + 1; ix.push(a, b2, c, b2, d2, c); }
        const gs = new THREE.BufferGeometry(); gs.setAttribute('position', new THREE.Float32BufferAttribute(ps, 3)); gs.setIndex(ix); P.push('hallLeather', fin(gs, as), { tint: [0.9, 0.9, 0.9] }); }
      // passepoil : jonc de 4,5 mm sur l'arête haute et sur l'arête basse
      for (const [yy, rr] of [[hs, 0.0045], [0.003, 0.0035]]) { const pts = dense.map((p0) => new V(cx + p0[0], y0 + yy, cz + p0[1])); const gp = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, true, 'catmullrom', 0.1), N, rr, 6, true); put('hallLeather', gp, [0.78, 0.76, 0.74]); }
    }
    P.planToo(false);
    P.furniture.push({ kind: 'meuble', min: [xW, fy, bz0], max: [bx1, fy + 0.5, bz1] });
    // ---------------------------------------------------------------- côté porte : bouton de sortie, bac de la plante
    // bouton-poussoir de sortie : boîtier plastique blanc en saillie, collerette inox, poussoir vert bombé
    { const bx0 = door[1] + 0.2, bx1 = bx0 + 0.086, by = 1.12, zf = zS - e - 0.03, cx = (bx0 + bx1) / 2, IV = [0.9, 0.9, 0.88];
      box('hallPlastic', bx0, bx1, by - 0.043, by + 0.043, zf, zS - e, IV, 1);
      box('hallPlastic', bx0 + 0.004, bx1 - 0.004, by - 0.039, by + 0.039, zf - 0.003, zf, IV, 1);          // couvercle, léger retrait sur le pourtour
      cyl('hallInox', 0.027, 0.004, cx, by, zf - 0.005, [1, 1, 1], 28, 'z');
      cyl('hallPlastic', 0.021, 0.01, cx, by, zf - 0.011, [0.07, 0.5, 0.2], 28, 'z');
      cyl('hallPlastic', 0.017, 0.004, cx, by, zf - 0.017, [0.09, 0.58, 0.24], 28, 'z'); }
    // bloc de sortie de secours : caisson blanc en saillie, plaque verte au pictogramme, voyant de veille
    { const sx1 = door[1] + 0.52, sx0 = sx1 - 0.39, sy0 = 2.14, sy1 = 2.35, zf = zS - e - 0.048;
      box('hallPlastic', sx0, sx1, sy0, sy1, zf, zS - e, [0.93, 0.94, 0.94], 1);
      pane('hallSign', [sx1 - 0.015, sy0 + 0.015, zf - 0.001], [-0.36, 0, 0], [0, 0.18, 0], [0, 0, -1], [1.25, 1.25, 1.25], [], 1, cellUV(3, 2, 1, 2));
      cyl('hallPlastic', 0.004, 0.003, sx0 + 0.02, sy0 - 0.001 + 0.012, zf - 0.001, [0.1, 1.6, 0.4], 10, 'z'); }
    P.furniture.push({ kind: 'meuble', min: [xN - 0.52, fy, -0.88], max: [xN - 0.02, fy + 0.6, -0.36] });
  });
  if (o.bins) P.walkOnly(() => {
    const b = o.bins, e = 0.008, dH = 2.04, x0 = b.x0, x1 = b.x1, z0 = b.z0, z1 = b.z1, [da, db] = b.door, yT = 1.6, yC2 = H - 0.02, W = [1, 1, 1];
    const PAINT = [0.86, 0.87, 0.86], BODY = [0.2, 0.215, 0.23], RUB = [0.5, 0.5, 0.5];
    // -------- huisserie acier, seuil et vantail (ouvert contre le mur ouest) : éclairés par le hall
    const fz0 = z1 - 0.012, fz1 = zN + e + 0.012;
    const FR = [0.36, 0.39, 0.42];
    const doorFrame = (da, db) => {
    box('hallLacquer', da, da + 0.03, 0, dH, fz0, fz1, FR); box('hallLacquer', db - 0.03, db, 0, dH, fz0, fz1, FR); box('hallLacquer', da, db, dH - 0.03, dH, fz0, fz1, FR, 1);
    // feuillure : butée du vantail côté hall, joint caoutchouc, gâche inox
    { const s0 = z1 + 0.04; box('hallLacquer', da + 0.03, da + 0.044, 0, dH - 0.03, s0, fz1, FR); box('hallLacquer', db - 0.044, db - 0.03, 0, dH - 0.03, s0, fz1, FR); box('hallLacquer', da + 0.03, db - 0.03, dH - 0.044, dH - 0.03, s0, fz1, FR, 1);
      box('hallDark', da + 0.03, da + 0.038, 0, dH - 0.03, s0 - 0.005, s0, [0.6, 0.6, 0.6]); box('hallDark', db - 0.038, db - 0.03, 0, dH - 0.03, s0 - 0.005, s0, [0.6, 0.6, 0.6]); box('hallDark', da + 0.03, db - 0.03, dH - 0.038, dH - 0.03, s0 - 0.005, s0, [0.6, 0.6, 0.6], 1);
      box('hallInox', db - 0.0315, db - 0.03, 0.93, 1.13, z1 - 0.002, z1 + 0.03, W); box('hallDark', db - 0.032, db - 0.0314, 1.0, 1.06, z1 + 0.006, z1 + 0.022, [0.3, 0.3, 0.3]); }
    box('hallSteel', da + 0.03, db - 0.03, 0.004, 0.011, z1, zN + e, [1.5, 1.5, 1.5], 1); };
    doorFrame(da, db);
    zone = 1;
    for (const z of [z1 - 1.0, z0 + 1.0]) binL.push([(x0 + x1) / 2 + 0.3, yC2 - 0.08, z]);
    if (o.lamps) { let k = 0; for (const L of binL) for (const dx of [-0.4, 0, 0.4]) o.lamps.value[k++].set(L[0] + dx, fy + L[1], L[2]); }
    // emprises des bacs (ombres de contact au sol) : [x0, x1, z0, z1]
    const big = [[x0 + 0.55, x0 + 1.81], [x0 + 1.98, x0 + 3.24]], bz = [z0 + 0.06, z0 + 0.83];
    const small = [{ x: x1 - 1.02, z: z0 + 0.45, ry: 0, lid: [0.12, 0.45, 0.22] }, { x: x1 - 0.44, z: z0 + 1.55, ry: -Math.PI / 2, lid: [0.42, 0.25, 0.13] }, { x: x1 - 0.44, z: z0 + 2.25, ry: -Math.PI / 2, lid: [0.95, 0.72, 0.08] }];
    for (const [a, c] of big) occl.push([a + 0.08, c - 0.08, bz[0], bz[1], 0.5, 0.2]);
    for (const q of small) occl.push([q.x - 0.26, q.x + 0.26, q.z - 0.3, q.z + 0.3, 0.5, 0.16]);
    occl.push([da - 0.04, da + 0.06, z1 - 0.95, z1, 0.3, 0.1]);
    occl.push([x0 + 0.1, x0 + 0.34, z1 - 1.53, z1 - 1.29, 0.5, 0.09], [x0 + 0.27, x0 + 0.37, z1 - 2.9, z1 - 2.55, 0.4, 0.07]);
    // -------- sol, plafond, murs : faïence jusqu'à 1,60 m, peinture lessivable au-dessus
    P.planToo(true);   // visible aussi en vue de dessus
    pane('hallGres', [x0, 0.006, z1], [x1 - x0, 0, 0], [0, 0, z0 - z1], [0, 1, 0], W, [], 0.16);
    pane('hallGres', [da + 0.03, 0.006, zN + e], [db - da - 0.06, 0, 0], [0, 0, z1 - zN - e], [0, 1, 0], W, [], 0.12);
    P.planToo(false);
    pane('hallCeil', [x0, yC2, z1], [x1 - x0, 0, 0], [0, 0, z0 - z1], [0, -1, 0], W, [], 0.1);
    const skin = (O, U, N, holes = []) => { pane('hallFaience', O, U, [0, yT, 0], N, W, holes.map((h) => [h[0], h[1], 0, yT]), 0.1); pane('hallWall', [O[0], yT, O[2]], U, [0, H - yT, 0], N, PAINT, holes.map((h) => [h[0], h[1], 0, dH - yT]), 0.2); };
    wallAO = true;
    skin([x0, 0, z0 + e], [x1 - x0, 0, 0], [0, 0, 1]);                                   // nord
    skin([x1 - e, 0, z0], [0, 0, z1 - z0], [-1, 0, 0]);                                  // est
    skin([x0 + e, 0, z1], [0, 0, z0 - z1], [1, 0, 0]);                                   // ouest
    skin([x1, 0, z1 - e], [x0 - x1, 0, 0], [0, 0, -1], [[x1 - db, x1 - da]]);            // sud (porte)
    wallAO = false;
    // listel gris en tête de faïence
    box('hallPlastic', x0, x1, yT - 0.012, yT + 0.012, z0 + e, z0 + e + 0.006, [0.45, 0.46, 0.47], 1); box('hallPlastic', x1 - e - 0.006, x1 - e, yT - 0.012, yT + 0.012, z0, z1, [0.45, 0.46, 0.47], 1); box('hallPlastic', x0 + e, x0 + e + 0.006, yT - 0.012, yT + 0.012, z0, z1, [0.45, 0.46, 0.47], 1);
    // lisse pare-chocs (les bacs cognent les murs) : nord et est
    box('hallDark', x0 + 0.3, x1 - 0.1, 0.78, 0.9, z0 + e, z0 + e + 0.03, [1.6, 1.6, 1.6], 1); box('hallDark', x1 - e - 0.03, x1 - e, 0.78, 0.9, z0 + 0.1, z1 - 0.6, [1.6, 1.6, 1.6], 1);
    // -------- réglettes étanches au plafond
    // réglettes étanches : embase grise, vasque translucide bombée (deux tubes visibles au travers), embouts, grenouillères inox ;
    // alimentation en tube IRL gris apparent depuis l'interrupteur, boîtes de dérivation au plafond
    const GRY = [0.5, 0.51, 0.52], LEN = 1.27;
    const batten = (cx, cz, jx) => {
      box('hallPlastic', cx - LEN / 2 - 0.01, cx + LEN / 2 + 0.01, yC2 - 0.024, yC2, cz - 0.056, cz + 0.056, GRY, 1);
      { const nu = 28, nt = 22, pos = [], sh = [], idx = []; for (let i = 0; i <= nu; i++) for (let j = 0; j <= nt; j++) { const u = i / nu, t = j / nt * Math.PI, x = cx - LEN / 2 + LEN * u, dEnd = Math.min(u, 1 - u) * LEN;
          pos.push(x, fy + yC2 - 0.024 - 0.05 * Math.sin(t), cz + 0.05 * Math.cos(t));
          const tubes = Math.exp(-Math.pow((t - Math.PI / 2 - 0.42) / 0.2, 2)) + Math.exp(-Math.pow((t - Math.PI / 2 + 0.42) / 0.2, 2)), prism = 0.04 * Math.sin(j * 2.9);
          sh.push((0.6 + 0.2 * Math.sin(t) + 0.34 * tubes + prism) * (1 - 0.35 * Math.exp(-dEnd / 0.06))); }
        for (let i = 0; i < nu; i++) for (let j = 0; j < nt; j++) { const a2 = i * (nt + 1) + j, b2 = a2 + 1, c = a2 + nt + 1, d = c + 1; idx.push(a2, b2, c, b2, d, c); }
        const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('shade', new THREE.Float32BufferAttribute(sh, 1)); g.setIndex(idx); g.computeVertexNormals();
        if (g.attributes.normal.getY(Math.floor(nt / 2)) > 0) { for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; } g.setIndex(idx); g.computeVertexNormals(); }
        P.push('hallPlastic', g, { tint: [3.4, 3.4, 3.25] }); }
      for (const s of [-1, 1]) box('hallPlastic', cx + s * (LEN / 2 + 0.004) - 0.011, cx + s * (LEN / 2 + 0.004) + 0.011, yC2 - 0.082, yC2, cz - 0.058, cz + 0.058, GRY, 2);
      for (const s of [-1, 1]) for (const fx of [-0.45, -0.15, 0.15, 0.45]) box('hallPlastic', cx + fx * LEN - 0.012, cx + fx * LEN + 0.012, yC2 - 0.04, yC2 - 0.008, cz + s * 0.052 - 0.004, cz + s * 0.052 + 0.004, [0.72, 0.73, 0.74], 1);
      // dérivation : boîte ronde + tube jusqu'à l'embout
      cyl('hallPlastic', 0.036, 0.03, jx, yC2 - 0.015, cz, GRY, 20); cyl('hallPlastic', 0.0095, cx - LEN / 2 - 0.015 - jx, (jx + cx - LEN / 2 - 0.015) / 2, yC2 - 0.016, cz, GRY, 10, 'x'); };
    for (const L of binL) batten(L[0], L[2], db + 0.16);
    { const jx = db + 0.16, za = binL[0][2], zb = binL[1][2];
      cyl('hallPlastic', 0.0095, za - zb, jx, yC2 - 0.016, (za + zb) / 2, GRY, 10, 'z'); cyl('hallPlastic', 0.0095, z1 - e - 0.016 - za, jx, yC2 - 0.016, (z1 - e - 0.016 + za) / 2, GRY, 10, 'z');
      cyl('hallPlastic', 0.0095, yC2 - 0.016 - 1.14, jx, (yC2 - 0.016 + 1.14) / 2, z1 - e - 0.016, GRY, 10);
      for (let z = zb + 0.45; z < z1 - 0.2; z += 0.6) box('hallPlastic', jx - 0.016, jx + 0.016, yC2 - 0.03, yC2, z - 0.006, z + 0.006, [0.42, 0.43, 0.44], 1);
      for (const y of [1.45, 1.95]) box('hallPlastic', jx - 0.016, jx + 0.016, y - 0.006, y + 0.006, z1 - e - 0.03, z1 - e, [0.42, 0.43, 0.44], 1); }
    // -------- siphon de sol inox, robinet de puisage et tuyau, descente PVC, grille de ventilation, interrupteur
    const sx = (x0 + x1) / 2 - 0.2, sz = (z0 + z1) / 2 + 0.25;
    box('hallPlastic', sx - 0.1, sx + 0.1, 0.006, 0.0125, sz - 0.1, sz + 0.1, [0.5, 0.51, 0.52], 1); box('hallDark', sx - 0.082, sx + 0.082, 0.0125, 0.0128, sz - 0.082, sz + 0.082, [0.25, 0.25, 0.25], 1); for (let k = -4; k <= 4; k++) box('hallPlastic', sx - 0.082, sx + 0.082, 0.0125, 0.0145, sz + k * 0.0182 - 0.0055, sz + k * 0.0182 + 0.0055, [0.56, 0.57, 0.58], 1); for (const [cx2, cz2] of [[-0.088, -0.088], [0.088, 0.088]]) cyl('hallDark', 0.005, 0.002, sx + cx2, 0.0135, sz + cz2, [0.6, 0.6, 0.6], 8);
    { const gx = x1 - e, gz = z1 - 0.9, gy = Math.min(2.2, yC2 - 0.5); box('hallPlastic', gx - 0.012, gx, gy, gy + 0.3, gz - 0.2, gz + 0.2, [0.9, 0.9, 0.9], 1); for (let k = 0; k < 7; k++) box('hallDark', gx - 0.016, gx - 0.01, gy + 0.03 + k * 0.036, gy + 0.045 + k * 0.036, gz - 0.17, gz + 0.17, [0.5, 0.5, 0.5], 1); }
    box('hallPlastic', db + 0.12, db + 0.2, 1.06, 1.14, z1 - e - 0.012, z1 - e, W, 1);
    // -------- signalétique de tri (au-dessus de chaque bac) et affichette
    // -------- bacs roulants : coques à angles arrondis (profils lissés), couvercles bombés nervurés, roues à bandage,
    // étiquettes de tri collées en façade ; plastique anthracite, couvercles teintés masse
    const ANTH = [0.1, 0.098, 0.094], STEELG = [1.5, 1.5, 1.5];
    // pose : repère local du bac (origine au sol, façade vers +z) → monde ; ao(x, y, z) = ombre propre par sommet
    const place = (mk, g, q, tint, ao, keepUV) => {
      if (g.index && !g.attributes.normal) g.computeVertexNormals();
      if (ao) { const p = g.attributes.position, a = new Float32Array(p.count); for (let i = 0; i < p.count; i++) a[i] = ao(p.getX(i), p.getY(i), p.getZ(i)); g.setAttribute('ao', new THREE.BufferAttribute(a, 1)); }
      if (q.ry) g.rotateY(q.ry); g.translate(q.x, fy, q.z);
      const l = lit(g); if (ao) { const sh = l.attributes.shade, k = l.attributes.ao; for (let i = 0; i < sh.count; i++) sh.setX(i, sh.getX(i) * k.getX(i)); l.deleteAttribute('ao'); }
      P.push(mk, l, { tint, keepUV: !!keepUV });
    };
    // panneau rigide (PVC expansé 5 mm, angles arrondis, chant blanc) vissé au mur sur 4 entretoises inox ; q = { x, z, ry } du centre au nu du mur
    const board = (q, cell, w, h, y, mkS = 'hallSign', cu = cellUV) => { const r = 0.014, sh = new THREE.Shape(), a = w / 2, b = h / 2; sh.moveTo(-a + r, -b); sh.lineTo(a - r, -b); sh.absarc(a - r, -b + r, r, -Math.PI / 2, 0); sh.lineTo(a, b - r); sh.absarc(a - r, b - r, r, 0, Math.PI / 2); sh.lineTo(-a + r, b); sh.absarc(-a + r, b - r, r, Math.PI / 2, Math.PI); sh.lineTo(-a, -b + r); sh.absarc(-a + r, -b + r, r, Math.PI, Math.PI * 1.5);
      const zb = 0.008, th = 0.005, Q = () => ({ x: q.x, z: q.z, ry: q.ry });
      const body = new THREE.ExtrudeGeometry(sh, { depth: th, bevelEnabled: false, curveSegments: 5 }); body.translate(0, y, zb); place('hallPlastic', body, Q(), [0.93, 0.93, 0.92]);
      const face = new THREE.ShapeGeometry(sh, 5), uv = face.attributes.uv, c = cu(cell[0], cell[1], cell[2] || 1), k = 0.5 / 256 / 4, kv = 0.5 / 128 / 8; for (let i = 0; i < uv.count; i++) uv.setXY(i, c[0] + k + (c[1] - c[0] - 2 * k) * (uv.getX(i) / w + 0.5), c[2] + kv + (c[3] - c[2] - 2 * kv) * ((uv.getY(i)) / h + 0.5)); face.translate(0, y, zb + th + 0.0004); place(mkS, face, Q(), [0.97, 0.97, 0.97], null, true);
      // ombre portée douce sur le mur, sous et autour du panneau
      const shd = new THREE.PlaneGeometry(w - 0.01, h); shd.translate(0, y - 0.011, 0.0012); place('hallPlastic', shd, Q(), [0.52, 0.53, 0.54]);
      for (const sx of [-1, 1]) for (const sy of w > 3 * h ? [0] : [-1, 1]) { const px = sx * (a - 0.024), py = y + sy * (b - 0.024);
        const sp = new THREE.CylinderGeometry(0.006, 0.006, zb, 10); sp.rotateX(Math.PI / 2); sp.translate(px, py, zb / 2); place('hallSteel', sp, Q(), [1.2, 1.2, 1.2]);
        const cap = new THREE.CylinderGeometry(0.0085, 0.0095, 0.004, 16); cap.rotateX(Math.PI / 2); cap.translate(px, py, zb + th + 0.002); place('hallPlastic', cap, Q(), [0.74, 0.75, 0.77]);
        const hole = new THREE.CircleGeometry(0.003, 10); hole.translate(px, py, zb + th + 0.0042); place('hallPlastic', hole, Q(), [0.3, 0.3, 0.31]); } };
    board({ x: (big[0][0] + big[0][1]) / 2, z: z0 + e, ry: 0 }, [2, 6], 0.56, 0.28, 1.86); board({ x: (big[1][0] + big[1][1]) / 2, z: z0 + e, ry: 0 }, [2, 5], 0.56, 0.28, 1.86); board({ x: small[0].x, z: z0 + e, ry: 0 }, [3, 5], 0.56, 0.28, 1.86);
    board({ x: x1 - e, z: z0 + 1.55, ry: -Math.PI / 2 }, [3, 6], 0.56, 0.28, 1.86); board({ x: x1 - e, z: z0 + 2.25, ry: -Math.PI / 2 }, [2, 5], 0.56, 0.28, 1.86);
    board({ x: x1 - 0.7, z: z1 - e, ry: Math.PI }, [2, 7], 0.4, 0.2, 1.84);
    const rrect = (w, d, r, y, zc) => { const pts = [], cs = [[1, 1], [-1, 1], [-1, -1], [1, -1]]; for (let k = 0; k < 4; k++) { const cx = cs[k][0] * (w / 2 - r), cz = zc + cs[k][1] * (d / 2 - r); for (let m = 0; m <= 6; m++) { const t = (k + m / 6) * Math.PI / 2; pts.push([cx + r * Math.cos(t), y, cz + r * Math.sin(t)]); } const n = cs[(k + 1) % 4], t1 = (k + 1) * Math.PI / 2, ex = cx + r * Math.cos(t1), ez = cz + r * Math.sin(t1), fx = n[0] * (w / 2 - r) + r * Math.cos(t1), fz = zc + n[1] * (d / 2 - r) + r * Math.sin(t1); for (const f of [1 / 3, 2 / 3]) pts.push([ex + (fx - ex) * f, y, ez + (fz - ez) * f]); } return pts; };
    const mesh = (pos, idx, test) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); if (test(g.attributes.normal)) { for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; } g.setIndex(idx); g.computeVertexNormals(); } return g; };
    // coque : suite de sections [y, largeur, profondeur, rayon, centre z]
    const loft = (secs) => { const rings = secs.map((c) => rrect(c[1], c[2], c[3], c[0], c[4] || 0)), M = rings[0].length, pos = [], idx = []; for (const r of rings) for (const q of r) pos.push(...q);
      for (let i = 0; i < rings.length - 1; i++) for (let j = 0; j < M; j++) { const a2 = i * M + j, b2 = i * M + (j + 1) % M, c = a2 + M, d = b2 + M; idx.push(a2, c, b2, b2, c, d); }
      return mesh(pos, idx, (n) => n.getX(0) < 0); };
    // couvercle : dessus en champ de hauteur sur un contour arrondi + jupe
    const lidGeo = (hw, hd, R, sk, hf, nx, nz, zc) => { const warp = (x, z) => { const ax = Math.abs(x), az = Math.abs(z), qx = ax - (hw - R), qz = az - (hd - R); if (qx > 0 && qz > 0) { const m = Math.max(qx, qz), l = Math.hypot(qx, qz) || 1, k = m / l; return [Math.sign(x) * (hw - R + qx * k), Math.sign(z) * (hd - R + qz * k), R - m]; } return [x, z, Math.min(hw - ax, hd - az)]; };
      const pos = [], idx = []; for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) { const [x, z, d] = warp(-hw + 2 * hw * i / nx, -hd + 2 * hd * j / nz); pos.push(x, sk + hf(x, z, d), zc + z); }
      for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const a2 = j * (nx + 1) + i, b2 = a2 + 1, c = a2 + nx + 1, d = c + 1; idx.push(a2, c, b2, b2, c, d); }
      return [mesh(pos, idx, (n) => n.getY(Math.floor((nz / 2) * (nx + 1) + nx / 2)) < 0), loft([[0, 2 * hw, 2 * hd, R, zc], [sk, 2 * hw, 2 * hd, R, zc]])]; };
    const xcyl = (r, len, x, y, z, seg = 14) => { const g = new THREE.CylinderGeometry(r, r, len, seg); g.rotateZ(Math.PI / 2); g.translate(x, y, z); return g; };
    const bx = (w, h, d, x, y, z) => { const g = new THREE.BoxGeometry(w, h, d); g.translate(x, y, z); return g; };
    // -------- descente d'eaux usées en PVC gris Ø100 dans l'angle : tubes emboîtés (manchons à collerette), té de visite à tampon vissé,
    // colliers à embase vissés au mur, collerette au sol et rosace au plafond
    { const q = { x: x1 - 0.1, z: z0 + 0.1 }, PVC = [0.36, 0.37, 0.39], R = 0.05, aoP = (x, y, z) => (0.74 + 0.26 * Math.max(0, Math.min(1, 0.5 + (z - x) / 0.11))) * (0.86 + 0.14 * Math.min(1, y / 0.35));
      const yv = 0.62, J = [yv - 0.13, yv + 0.13, 1.62].filter((y) => y < yC2 - 0.3), pr = [[R, 0]];
      for (const y of J) pr.push([R, y - 0.002], [R + 0.0065, y], [R + 0.0065, y + 0.058], [R + 0.009, y + 0.06], [R + 0.009, y + 0.071], [R + 0.0045, y + 0.073], [R, y + 0.0735]);
      pr.push([R, yC2]);
      place('hallLacquer', new THREE.LatheGeometry(pr.map((v) => new THREE.Vector2(v[0], v[1])), 28), q, PVC, aoP);
      // té de visite : piquage court tourné vers la pièce, tampon vissé à carré de manœuvre
      { const T = (g) => { g.rotateX(Math.PI / 2); g.rotateY(-Math.PI / 4); return g; };   // axe du piquage : vers (−x, +z)
        const br = new THREE.LatheGeometry([[R - 0.004, 0], [R - 0.004, 0.066], [R + 0.004, 0.068], [R + 0.004, 0.082], [R - 0.002, 0.084], [R - 0.004, 0.09], [0, 0.092]].map((v) => new THREE.Vector2(v[0], v[1])), 24); T(br); br.translate(0, yv, 0); place('hallLacquer', br, q, PVC, (x, y, z) => 0.9);
        for (let k = 0; k < 12; k++) { const a = k * Math.PI / 6, g = new THREE.BoxGeometry(0.006, 0.012, 0.004); g.translate(0, 0.075, R + 0.0045); g.rotateY(a); T(g); g.translate(0, yv, 0); place('hallLacquer', g, q, PVC.map((v) => v * 0.8)); }
        const sq = new THREE.BoxGeometry(0.03, 0.012, 0.03); sq.translate(0, 0.097, 0); T(sq); sq.translate(0, yv, 0); place('hallLacquer', sq, q, PVC.map((v) => v * 0.92)); }
      // colliers : bande acier zinguée, oreilles boulonnées, tige filetée et platine au mur est
      for (const y of [0.3, 1.25, 2.2]) if (y < yC2 - 0.1) {
        { const g = new THREE.CylinderGeometry(R + 0.0035, R + 0.0035, 0.024, 28, 1, true); g.translate(0, y, 0); place('hallInox', g, q, [0.95, 0.96, 0.97], (x, yy, z) => aoP(x, 1, z)); }
        { const ear = (g) => { g.rotateY(-Math.PI / 4); return g; };   // oreilles de serrage tournées vers la pièce
          for (const dx of [-0.004, 0.004]) place('hallInox', ear(bx(0.003, 0.024, 0.022, dx, y, R + 0.013)), q, [0.75, 0.76, 0.77]); place('hallInox', ear(xcyl(0.0045, 0.022, 0, y, R + 0.015, 6)), q, [0.5, 0.5, 0.5]); }
        place('hallInox', xcyl(0.004, 0.1 - R, (0.1 + R) / 2, y, 0, 8), q, [0.6, 0.6, 0.6]); place('hallInox', xcyl(0.011, 0.012, R + 0.008, y, 0, 6), q, [0.7, 0.7, 0.7]);
        place('hallInox', bx(0.003, 0.05, 0.03, 0.1 - e - 0.0015, y, 0), q, [0.75, 0.76, 0.77]); for (const dy of [-0.017, 0.017]) place('hallInox', xcyl(0.0035, 0.002, 0.1 - e - 0.004, y + dy, 0, 8), q, [0.45, 0.45, 0.45]); }
      // collerette au sol (joint mortier) et rosace au plafond
      place('hallPlastic', new THREE.LatheGeometry([[R + 0.03, 0.006], [R + 0.026, 0.016], [R + 0.004, 0.024], [R, 0.024]].map((v) => new THREE.Vector2(v[0], v[1])), 24), q, [0.5, 0.5, 0.49], (x, y, z) => 0.8);
      place('hallLacquer', new THREE.LatheGeometry([[R, yC2 - 0.014], [R + 0.022, yC2 - 0.012], [R + 0.024, yC2 - 0.001]].map((v) => new THREE.Vector2(v[0], v[1])), 24), q, [0.85, 0.85, 0.85]); }
    // roue : bandage caoutchouc arrondi + jante claire
    const tyre = (r, w) => { const pr = [[0.45 * r, -w / 2], [0.86 * r, -w / 2], [0.96 * r, -w * 0.36], [r, -w * 0.15], [r, w * 0.15], [0.96 * r, w * 0.36], [0.86 * r, w / 2], [0.45 * r, w / 2]].map(([a2, b2]) => new THREE.Vector2(a2, b2)); const g = new THREE.LatheGeometry(pr, 22); g.rotateZ(Math.PI / 2); return g; };
    const wheelAt = (q, r, w, x, y, z, sw = 0) => { for (const [mk, g, t] of [['hallDark', tyre(r, w), [0.75, 0.75, 0.75]], ['hallPlastic', xcyl(0.5 * r, w * 0.9, 0, 0, 0, 16), [0.42, 0.42, 0.42]], ['hallSteel', xcyl(0.12 * r, w * 1.15, 0, 0, 0, 8), STEELG]]) { if (sw) g.rotateY(sw); g.translate(x, y, z); place(mk, g, q, t); } };
    const sticker = (q, cell, w, h, y, z, tilt) => { const g = new THREE.PlaneGeometry(w, h), uv = g.attributes.uv, c = cellUV(cell[0], cell[1]); for (let i = 0; i < uv.count; i++) uv.setXY(i, c[0] + (c[1] - c[0]) * uv.getX(i), c[2] + (c[3] - c[2]) * uv.getY(i)); if (tilt) g.rotateX(tilt); g.translate(0, y, z); place('hallSign', g, q, [0.92, 0.92, 0.92], null, true); };
    // bac deux roues 240 L (58 × 72 × 107 cm)
    const bin2 = (q) => { const bk = -0.33, zc = (d) => bk + d / 2, shade = (x, y) => (0.5 + 0.5 * Math.min(1, (y - 0.05) / 0.3)) * (y > 0.8 && y < 0.9 ? 0.72 + 0.28 * (0.9 - y) / 0.1 : 1);
      place('hallPlastic', loft([[0.05, 0.43, 0.47, 0.06, zc(0.47)], [0.12, 0.45, 0.5, 0.065, zc(0.5)], [0.88, 0.56, 0.64, 0.07, zc(0.64)], [0.9, 0.59, 0.675, 0.078, zc(0.67)], [0.96, 0.59, 0.675, 0.078, zc(0.67)]]), q, ANTH, shade);
      const [top, skirt] = lidGeo(0.303, 0.36, 0.08, 0.028, (x, z, d) => 0.02 * (1 - Math.exp(-d / 0.05)) + (Math.abs(x) < 0.2 && Math.abs(z) < 0.26 ? 0 : 0.004) * (1 - Math.exp(-d / 0.02)), 22, 26, 0.02);
      top.translate(0, 0.96, 0); skirt.translate(0, 0.96, 0); place('hallPlastic', top, q, q.lid, (x, y, z) => 0.92 + 4 * (y - 0.988)); place('hallPlastic', skirt, q, q.lid, () => 0.8);
      place('hallPlastic', loft([[0.945, 0.3, 0.05, 0.012, 0.385], [0.972, 0.3, 0.05, 0.012, 0.385]]), q, q.lid.map((v) => v * 0.8), () => 0.85);
      place('hallPlastic', xcyl(0.016, 0.47, 0, 0.975, bk - 0.045), q, ANTH); for (const s of [-1, 1]) place('hallPlastic', bx(0.035, 0.06, 0.08, s * 0.2, 0.955, bk - 0.01), q, ANTH);
      for (const s of [-1, 1]) wheelAt(q, 0.1, 0.05, s * 0.262, 0.1, bk + 0.06);
      place('hallSteel', xcyl(0.011, 0.52, 0, 0.1, bk + 0.06, 8), q, STEELG);
      sticker(q, q.cell, 0.26, 0.13, 0.64, bk + 0.598 + 0.004, 0.18);
      const c = Math.abs(Math.cos(q.ry || 0)), hx = c > 0.5 ? 0.3 : 0.37, hz = c > 0.5 ? 0.37 : 0.3; P.furniture.push({ kind: 'meuble', min: [q.x - hx, fy, q.z - hz], max: [q.x + hx, fy + 1.05, q.z + hz] }); };
    // bac quatre roues 660 L (126 × 77 × 120 cm), couvercle bombé nervuré
    const bin4 = (xa, xb, lid, cell, ry, seed, ajar = 0) => { const w = xb - xa, q = { x: (xa + xb) / 2, z: (bz[0] + bz[1]) / 2 + 0.03, ry };
      const shade = (x, y) => (0.45 + 0.55 * Math.min(1, (y - 0.26) / 0.35)) * (y > 0.9 && y < 0.995 ? 0.7 + 0.3 * (0.995 - y) / 0.095 : 1) * (y > 0.6 && y < 0.71 ? 0.8 + 0.2 * (0.71 - y) / 0.11 : 1);
      place('hallPlastic', loft([[0.26, w - 0.26, 0.5, 0.08], [0.3, w - 0.22, 0.55, 0.09], [0.7, w - 0.09, 0.68, 0.09], [0.715, w - 0.04, 0.725, 0.09], [0.99, w - 0.01, 0.745, 0.09], [1.0, w + 0.035, 0.8, 0.1], [1.05, w + 0.035, 0.8, 0.1]]), q, ANTH, shade);
      const hw = w / 2 + 0.024, hd = 0.408;
      const [top, skirt] = lidGeo(hw, hd, 0.1, 0.03, (x, z, d) => { const e = 1 - Math.exp(-d / 0.05), u = Math.abs(((x / 0.21) % 1 + 1.5) % 1 - 0.5), rib = Math.max(0, 1 - u / 0.11); return (0.072 * Math.sqrt(Math.max(0, 1 - Math.pow(z / hd, 2))) + 0.007 * rib * rib * (3 - 2 * rib)) * e; }, 72, 30, 0);
      const tilt = (g) => { if (ajar) { g.translate(0, -1.05, hd); g.rotateX(-ajar); g.translate(0, 1.05, -hd); } return g; };
      top.translate(0, 1.05, 0); skirt.translate(0, 1.05, 0); tilt(top); tilt(skirt); place('hallPlastic', top, q, lid, (x, y) => 0.8 + 2 * Math.min(0.1, y - 1.08)); place('hallPlastic', skirt, q, lid, () => 0.78);
      for (const s of [-1, 1]) place('hallPlastic', tilt(loft([[1.03, 0.16, 0.045, 0.012, hd + 0.012], [1.062, 0.16, 0.045, 0.012, hd + 0.012]]).translate(s * w * 0.27, 0, 0)), q, lid.map((v) => v * 0.8), () => 0.85);
      place('hallPlastic', xcyl(0.016, w * 0.92, 0, 1.075, -hd - 0.012), q, ANTH); for (const s of [-1, 0, 1]) place('hallPlastic', bx(0.08, 0.06, 0.05, s * w * 0.36, 1.06, -hd - 0.005), q, ANTH);
      for (const s of [-1, 1]) { place('hallPlastic', xcyl(0.028, 0.08, s * (w / 2 + 0.035), 0.9, 0), q, ANTH); place('hallPlastic', xcyl(0.046, 0.012, s * (w / 2 + 0.078), 0.9, 0, 18), q, ANTH); }
      place('hallPlastic', xcyl(0.02, 0.03, 0, 0, 0, 12).rotateY(Math.PI / 2).translate(w / 2 - 0.32, 0.36, 0.292), q, [0.5, 0.06, 0.05]);
      let k = 0; for (const sx2 of [-1, 1]) for (const sz2 of [-1, 1]) { const wx = sx2 * (w / 2 - 0.22), wz = sz2 * 0.19, sw = Math.sin(seed * 12.9 + (k++) * 4.1) * 0.9, off = 0.035;
        place('hallSteel', bx(0.1, 0.008, 0.1, wx, 0.256, wz), q, STEELG); for (const s of [-1, 1]) { const g = bx(0.006, 0.15, 0.06, s * 0.034, 0.18, -off * 0.5); g.rotateY(sw); g.translate(wx, 0, wz); place('hallSteel', g, q, STEELG); }
        wheelAt(q, 0.1, 0.05, wx - Math.sin(sw) * off, 0.1, wz - Math.cos(sw) * off, sw); }
      sticker(q, cell, 0.4, 0.2, 0.86, 0.376, 0.07);
      P.furniture.push({ kind: 'meuble', min: [xa, fy, bz[0]], max: [xb, fy + 1.2, bz[1] + 0.05] }); };
    P.planToo(true);   // visible aussi en vue de dessus
    bin4(big[0][0], big[0][1], [0.105, 0.105, 0.105], [2, 6], 0.025, 1); bin4(big[1][0], big[1][1], [0.62, 0.42, 0.02], [2, 5], -0.04, 2, 0.045);
    small[0].lid = [0.04, 0.26, 0.1]; small[0].cell = [3, 5]; small[0].ry = 0.05; small[1].lid = [0.24, 0.12, 0.05]; small[1].cell = [3, 6]; small[1].ry -= 0.06; small[2].lid = [0.62, 0.42, 0.02]; small[2].cell = [2, 5]; small[2].ry += 0.04;
    for (const q of small) bin2(q);
    // -------- cartons pliés posés contre le mur est, carton qui dépasse du bac jaune, balai contre le mur ouest
    { const CARD = [0.5, 0.36, 0.2], lean = (w, h, th, x, z, a, yaw) => { const g = new THREE.BoxGeometry(th, h, w, 1, 4, 1); g.translate(0, h / 2, 0); g.rotateZ(a); g.rotateY(yaw); place('hallPlastic', g.toNonIndexed(), { x, z }, CARD.map((v) => v * (0.9 + 0.2 * Math.abs(Math.sin(x * 9 + z * 7))))); };
      // (cartons pliés contre le mur retirés : de simples plaques beiges, peu crédibles de près)
      occl.push([x1 - 0.36, x1 - 0.02, z1 - 1.7, z1 - 0.85, 0.35, 0.12]);
      // ---- mur ouest : robinet de puisage en laiton sur tube cuivre, tuyau lové sur son support, seau, balai-brosse appuyé
      const tz = z1 - 1.75, wx = x0 + e, CU = [1.15, 0.6, 0.36], HOSE = [0.1, 0.27, 0.1];
      const tube = (pts, r, mk, tint, seg = 40) => { const g = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((q) => new V(q[0], fy + q[1], q[2])), false, 'catmullrom', 0.5), seg, r, 8, false); put(mk, g, tint); };
      cyl('hallBrass', 0.008, yC2 - 0.66, wx + 0.016, (yC2 + 0.66) / 2, tz, CU, 10);                                             // alimentation cuivre
      for (const y of [1.0, 1.65, 2.3]) if (y < yC2) { box('hallSteel', wx, wx + 0.03, y - 0.008, y + 0.008, tz - 0.016, tz + 0.016, [1.6, 1.6, 1.6], 1); }
      cyl('hallSteel', 0.026, 0.006, wx + 0.003, 0.66, tz, [1.8, 1.8, 1.8], 18, 'x');                                            // rosace
      cyl('hallBrass', 0.015, 0.075, wx + 0.04, 0.66, tz, W, 14, 'x'); cyl('hallBrass', 0.019, 0.016, wx + 0.05, 0.66, tz, W, 6, 'x');
      { const g = new THREE.TorusGeometry(0.03, 0.0115, 8, 12, Math.PI / 2); g.translate(wx + 0.075, fy + 0.63, tz); put('hallBrass', g, W); }
      cyl('hallBrass', 0.0115, 0.03, wx + 0.105, 0.615, tz, W, 12); cyl('hallBrass', 0.015, 0.018, wx + 0.105, 0.596, tz, [0.9, 0.9, 0.9], 6);
      cyl('hallBrass', 0.006, 0.03, wx + 0.05, 0.69, tz, W, 8); cyl('hallRed', 0.024, 0.009, wx + 0.05, 0.708, tz, [0.8, 0.8, 0.8], 8);   // tête et volant
      // tuyau : du nez du robinet, une boucle au sol, puis remonte au support
      const hz = tz - 0.62, hy = 1.12;
      tube([[wx + 0.105, 0.587, tz], [wx + 0.105, 0.45, tz - 0.005], [wx + 0.11, 0.2, tz - 0.05], [wx + 0.15, 0.05, tz - 0.14], [wx + 0.19, 0.013, tz - 0.24], [wx + 0.2, 0.013, tz - 0.34], [wx + 0.16, 0.013, tz - 0.43], [wx + 0.1, 0.06, tz - 0.48], [wx + 0.06, 0.4, tz - 0.5], [wx + 0.045, 0.8, tz - 0.5], [wx + 0.05, hy - 0.1, hz + 0.15]], 0.0095, 'hallPlastic', HOSE, 60);
      for (let k = 0; k < 6; k++) { const R = 0.165 + 0.012 * Math.sin(k * 2.3), g = new THREE.TorusGeometry(R, 0.0095, 8, 40); g.rotateY(Math.PI / 2); g.rotateX(0.05 * Math.sin(k * 1.7)); g.rotateZ(0.04 * Math.cos(k * 3.1)); g.translate(wx + 0.03 + k * 0.0185, fy + hy + 0.175 - R, hz + 0.008 * Math.sin(k * 4.4)); put('hallPlastic', g, HOSE.map((v) => v * (0.9 + 0.2 * Math.abs(Math.sin(k * 5.1))))); }
      tube([[wx + 0.125, hy - 0.01, hz - 0.1], [wx + 0.13, hy - 0.16, hz - 0.11], [wx + 0.125, hy - 0.4, hz - 0.085], [wx + 0.12, hy - 0.5, hz - 0.08]], 0.0095, 'hallPlastic', HOSE, 20);
      cyl('hallBrass', 0.012, 0.07, wx + 0.12, hy - 0.535, hz - 0.08, W, 10);                                                    // lance
      box('hallSteel', wx, wx + 0.006, hy + 0.08, hy + 0.24, hz - 0.05, hz + 0.05, [1.5, 1.5, 1.5], 1);                          // support mural : platine, bras, retour
      box('hallSteel', wx, wx + 0.15, hy + 0.158, hy + 0.166, hz - 0.035, hz + 0.035, [1.5, 1.5, 1.5], 1); box('hallSteel', wx + 0.144, wx + 0.15, hy + 0.166, hy + 0.205, hz - 0.035, hz + 0.035, [1.5, 1.5, 1.5], 1);
      pane('hallSign', [wx + 0.004, 1.3, tz + 0.52], [0, 0, -0.4], [0, 0.2, 0], [1, 0, 0], W, [], 1, cellUV(3, 7));
      // seau sous le robinet (paroi épaisse, intérieur visible), anse rabattue
      { const bq2 = { x: wx + 0.2, z: tz + 0.34 }, pr = [[0.001, 0.004], [0.118, 0], [0.128, 0.012], [0.152, 0.27], [0.16, 0.272], [0.16, 0.284], [0.147, 0.284], [0.122, 0.016], [0.001, 0.014]].map(([a2, b2]) => new THREE.Vector2(a2, b2));
        place('hallPlastic', new THREE.LatheGeometry(pr, 32), bq2, [0.05, 0.11, 0.26], (x, y) => 0.55 + 0.45 * Math.min(1, y / 0.2));
        const g = new THREE.TorusGeometry(0.158, 0.003, 6, 28, Math.PI); g.rotateX(-1.25); g.rotateY(0.5); g.translate(0, 0.262, 0); place('hallSteel', g, bq2, [1.7, 1.7, 1.7]); }
      // balai-brosse : tête au sol à 30 cm du mur, manche appuyé contre la faïence
      { const bq = { x: wx + 0.31, z: z1 - 2.72, ry: 0.22 }, th = 0.21;
        place('hallDark', loft([[0.0, 0.085, 0.33, 0.012], [0.03, 0.07, 0.31, 0.012], [0.06, 0.058, 0.3, 0.01]]), bq, [1.5, 1.25, 0.95], (x, y) => 0.55 + 0.45 * y / 0.06);
        place('hallOak', loft([[0.058, 0.066, 0.31, 0.014], [0.092, 0.066, 0.31, 0.014], [0.096, 0.05, 0.29, 0.014]]), bq, [1.0, 0.93, 0.82]);
        { const g = new THREE.CylinderGeometry(0.017, 0.02, 0.07, 12); g.translate(0, 0.03, 0); g.rotateZ(th); g.translate(0, 0.09, 0); place('hallPlastic', g, bq, [0.25, 0.25, 0.26]); }
        { const g = new THREE.CylinderGeometry(0.0125, 0.0125, 1.38, 12); g.translate(0, 0.72, 0); g.rotateZ(th); g.translate(0, 0.09, 0); place('hallOak', g, bq, [1.05, 0.98, 0.86]); } } }
    P.planToo(false);
    // -------- vantail : porte métallique laquée gris, plaque de propreté inox, béquilles
    const doorLeaf = (da, db) => { const lx0 = da - 0.002, lx1 = da + 0.04, lz1 = z1 - 0.01, lz0 = lz1 - (db - da - 0.07), hL = dH - 0.04, q0 = { x: 0, z: 0 }, LQ = [0.36, 0.39, 0.42], IX = [1, 1, 1], zh = lz0 + 0.065;
      // tôle : deux parements pliés sur une âme, chant en retrait de 1 mm (on lit le pli), bas un peu plus sombre
      { const g = new THREE.BoxGeometry(lx1 - lx0, hL - 0.008, lz1 - lz0, 1, 8, 4); g.translate((lx0 + lx1) / 2, (hL + 0.008) / 2, (lz0 + lz1) / 2); place('hallLacquer', g, q0, LQ, (x, y) => 0.9 + 0.1 * Math.min(1, y / 0.5)); }
      for (const z of [lz0 - 0.001, lz1]) place('hallLacquer', bx(0.012, hL - 0.008, 0.001, (lx0 + lx1) / 2, (hL + 0.008) / 2, z + 0.0005), q0, [0.2, 0.22, 0.24]);
      // têtière de serrure et pêne sur le chant libre
      place('hallInox', bx(0.022, 0.235, 0.0015, (lx0 + lx1) / 2, 1.02, lz0 - 0.0018), q0, IX); place('hallInox', bx(0.012, 0.034, 0.012, (lx0 + lx1) / 2, 1.05, lz0 - 0.007), q0, IX); place('hallInox', bx(0.012, 0.03, 0.004, (lx0 + lx1) / 2, 0.965, lz0 - 0.003), q0, [0.8, 0.8, 0.8]);
      for (const [x, sd] of [[lx0, -1], [lx1, 1]]) {
        // plaque de propreté inox vissée
        place('hallInox', bx(0.0015, 0.24, lz1 - lz0 - 0.05, x + sd * 0.00075, 0.15, (lz0 + lz1) / 2), q0, IX, (px, y) => 0.82 + 0.18 * Math.min(1, (y - 0.03) / 0.12));
        for (const fz of [0.04, 0.5, 0.96]) for (const y of [0.05, 0.25]) { const g = new THREE.CylinderGeometry(0.0045, 0.0045, 0.0012, 10); g.rotateZ(Math.PI / 2); g.translate(x + sd * 0.002, y, lz0 + 0.025 + fz * (lz1 - lz0 - 0.05)); place('hallInox', g, q0, [0.62, 0.63, 0.64]); }
        // garniture : plaque longue, béquille coudée, cylindre européen
        { const sh = new THREE.Shape(), a = 0.021, b = 0.12, r = 0.02; sh.moveTo(-a, -b + r); sh.absarc(-a + r, -b + r, r, Math.PI, Math.PI * 1.5); sh.absarc(a - r, -b + r, r, -Math.PI / 2, 0); sh.absarc(a - r, b - r, r, 0, Math.PI / 2); sh.absarc(-a + r, b - r, r, Math.PI / 2, Math.PI);
          const g = new THREE.ExtrudeGeometry(sh, { depth: 0.008, bevelEnabled: true, bevelThickness: 0.002, bevelSize: 0.002, bevelSegments: 2, curveSegments: 6 }); g.rotateY(sd * Math.PI / 2); g.translate(x, 0.99, zh); place('hallInox', g, q0, IX); }
        place('hallInox', xcyl(0.0105, 0.05, x + sd * 0.033, 1.05, zh, 16), q0, IX);
        { const pts = [[x + sd * 0.05, 1.05, zh - 0.004], [x + sd * 0.058, 1.05, zh], [x + sd * 0.06, 1.05, zh + 0.014], [x + sd * 0.06, 1.05, zh + 0.07], [x + sd * 0.06, 1.05, zh + 0.125], [x + sd * 0.052, 1.05, zh + 0.138]].map((v) => new THREE.Vector3(...v));
          place('hallInox', new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.3), 24, 0.0095, 12, false), q0, IX); for (const v of [pts[0], pts[5]]) { const c = new THREE.SphereGeometry(0.0095, 10, 8); c.translate(v.x, v.y, v.z); place('hallInox', c, q0, IX); } }
        place('hallInox', xcyl(0.0085, 0.014, x + sd * 0.016, 0.945, zh, 14), q0, [0.9, 0.86, 0.7]); place('hallInox', bx(0.014, 0.02, 0.009, x + sd * 0.016, 0.932, zh), q0, [0.9, 0.86, 0.7]); place('hallDark', bx(0.0006, 0.008, 0.0018, x + sd * 0.0233, 0.945, zh), q0, [0.4, 0.4, 0.4]);
      }
      // paumelles (3) sur le chant des gonds
      for (const y of [0.24, 1.02, 1.8]) for (const [dy, t] of [[0.027, [1, 1, 1]], [-0.027, [0.9, 0.9, 0.9]]]) { const g = new THREE.CylinderGeometry(0.008, 0.008, 0.052, 12); g.translate(lx0 - 0.007, y + dy, lz1 + 0.006); place('hallInox', g, q0, t); }
      // ferme-porte : corps alu en haut du vantail, axe, bras articulé jusqu'à la traverse de l'huisserie
      { const AL = [0.78, 0.79, 0.8], cz = lz1 - 0.17, yb = hL - 0.05, ya = dH - 0.019;
        const body = new THREE.BoxGeometry(0.046, 0.06, 0.24, 1, 1, 1); body.translate(lx1 + 0.023, yb, cz); place('hallInox', body, q0, AL);
        for (const s2 of [-1, 1]) place('hallPlastic', bx(0.048, 0.062, 0.012, lx1 + 0.024, yb, cz + s2 * 0.122), q0, [0.55, 0.56, 0.57]);
        const Pv = [lx1 + 0.023, cz + 0.07], E = [lx1 + 0.2, lz1 - 0.2], Sh = [da + 0.33, fz0 - 0.011];
        { const g = new THREE.CylinderGeometry(0.009, 0.009, ya - yb, 10); g.translate(Pv[0], (ya + yb) / 2 + 0.004, Pv[1]); place('hallInox', g, q0, [0.6, 0.6, 0.6]); }
        const bar = (A, B, y, w) => { const dx = B[0] - A[0], dz = B[1] - A[1], g = new THREE.BoxGeometry(Math.hypot(dx, dz) + 0.02, 0.006, w); g.rotateY(-Math.atan2(dz, dx)); g.translate((A[0] + B[0]) / 2, y, (A[1] + B[1]) / 2); place('hallInox', g, q0, AL); };
        bar(Pv, E, ya + 0.004, 0.022); bar(E, Sh, ya - 0.003, 0.018);
        { const g = new THREE.CylinderGeometry(0.008, 0.008, 0.016, 10); g.translate(E[0], ya, E[1]); place('hallInox', g, q0, [0.6, 0.6, 0.6]); }
        place('hallInox', bx(0.07, 0.022, 0.012, Sh[0], ya - 0.003, fz0 - 0.006), q0, AL); }
      // butoir caoutchouc au sol, derrière le vantail
      { const g = new THREE.CylinderGeometry(0.018, 0.022, 0.035, 14); g.translate(lx0 - 0.05, 0.024, lz0 + 0.12); place('hallDark', g, q0, [0.7, 0.7, 0.7]); }
    };
    doorLeaf(da, db); P.furniture.push({ kind: 'meuble', min: [da - 0.002, fy, z1 - 0.01 - (db - da - 0.07)], max: [da + 0.04, fy + dH, z1 - 0.01] });
    zone = 0;
    // plaque « Local poubelles » dans le hall, à gauche de la porte
    board({ x: da - 0.32, z: zN + e, ry: 0 }, [2, 4, 2], 0.44, 0.11, 1.56);
    // -------- extincteur à eau 6 L sur son support mural, et son panneau
    { const q = { x: xW - 0.5, z: zN + 0.105 }, V2 = (a) => a.map((v) => new THREE.Vector2(v[0], v[1])), R = 0.075, y0 = 0.46, aoE = (x, y, z) => 0.7 + 0.3 * Math.max(0, Math.min(1, 0.5 + z / 0.1));
      board({ x: q.x, z: zN + e, ry: 0 }, [2, 2], 0.2, 0.2, 1.62);
      place('hallRed', new THREE.LatheGeometry(V2([[0.058, y0 + 0.004], [R - 0.002, y0 + 0.012], [R, y0 + 0.03], [R, y0 + 0.345], [R - 0.003, y0 + 0.372], [R - 0.014, y0 + 0.398], [0.04, y0 + 0.418], [0.026, y0 + 0.424], [0.024, y0 + 0.44]]), 32), q, [1, 1, 1], aoE);
      place('hallPlastic', new THREE.LatheGeometry(V2([[0, y0 - 0.006], [R - 0.004, y0 - 0.006], [R + 0.002, y0 - 0.001], [R + 0.002, y0 + 0.024], [R, y0 + 0.028]]), 32), q, [0.07, 0.07, 0.075], aoE);
      // étiquette enroulée
      { const g = new THREE.CylinderGeometry(R + 0.0008, R + 0.0008, 0.19, 24, 1, true, -1.25, 2.5), uv = g.attributes.uv, c = cellUV(2, 3); for (let i = 0; i < uv.count; i++) uv.setXY(i, c[0] + (c[1] - c[0]) * uv.getX(i), c[2] + (c[3] - c[2]) * uv.getY(i)); g.translate(0, y0 + 0.2, 0); place('hallSign', g, q, [0.95, 0.95, 0.95], aoE, true); }
      // tête : robinet, manomètre, poignée de portage et levier de percussion, goupille à anneau jaune
      const yh = y0 + 0.44;
      { const g = new THREE.CylinderGeometry(0.021, 0.024, 0.05, 16); g.translate(0, yh + 0.025, 0); place('hallInox', g, q, [0.8, 0.8, 0.8]); }
      { const g = new THREE.CylinderGeometry(0.015, 0.015, 0.014, 16); g.rotateX(Math.PI / 2); g.translate(0, yh + 0.022, 0.026); place('hallInox', g, q, [0.75, 0.75, 0.75]); const f = new THREE.CircleGeometry(0.012, 16); f.translate(0, yh + 0.022, 0.0335); place('hallPlastic', f, q, [1, 1, 1]); const n = new THREE.CircleGeometry(0.0075, 10, 0.3, 1.2); n.translate(0, yh + 0.022, 0.0338); place('hallPlastic', n, q, [0.1, 0.5, 0.15]); }
      { const g = new THREE.BoxGeometry(0.13, 0.007, 0.024); g.translate(0.07, 0, 0); g.rotateZ(-0.06); g.translate(-0.015, yh + 0.05, 0); place('hallPlastic', g, q, [0.06, 0.06, 0.065]); }
      { const g = new THREE.BoxGeometry(0.14, 0.007, 0.026); g.translate(0.075, 0, 0); g.rotateZ(0.3); g.translate(-0.02, yh + 0.058, 0); place('hallPlastic', g, q, [0.75, 0.06, 0.05]); }
      { const g = new THREE.TorusGeometry(0.012, 0.0022, 6, 20); g.translate(-0.012, yh + 0.045, 0.026); place('hallPlastic', g, q, [0.95, 0.75, 0.08]); }
      // flexible noir : part du robinet, retombe le long du corps, tromblon en bas, sangle de maintien
      { const pts = [[-0.02, yh + 0.022, 0], [-0.055, yh + 0.026, 0.012], [-0.088, yh - 0.02, 0.03], [-0.093, yh - 0.16, 0.034], [-0.09, yh - 0.3, 0.036]].map((v) => new THREE.Vector3(...v));
        place('hallPlastic', new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 28, 0.008, 10, false), q, [0.06, 0.06, 0.065]);
        const nz = new THREE.CylinderGeometry(0.011, 0.014, 0.07, 12); nz.translate(-0.09, yh - 0.33, 0.036); place('hallPlastic', nz, q, [0.05, 0.05, 0.055]);
        const st = new THREE.CylinderGeometry(R + 0.002, R + 0.002, 0.016, 28, 1, true); st.translate(0, yh - 0.31, 0); place('hallPlastic', st, q, [0.05, 0.05, 0.055], aoE);
        place('hallPlastic', bx(0.03, 0.02, 0.012, -0.088, yh - 0.31, 0.036), q, [0.05, 0.05, 0.055]); }
      // support mural : platine vissée et crochet sous le col
      { const zw = zN + e - q.z; place('hallInox', bx(0.045, 0.2, 0.003, 0, yh - 0.03, zw + 0.0015), q, [0.75, 0.76, 0.77]); place('hallInox', bx(0.03, 0.004, -zw - 0.02, 0, yh - 0.004, (zw - 0.02) / 2), q, [0.7, 0.71, 0.72]);
        for (const dy of [-0.11, 0.05]) { const g = new THREE.CylinderGeometry(0.004, 0.004, 0.002, 8); g.rotateX(Math.PI / 2); g.translate(0, yh - 0.03 + dy, zw + 0.004); place('hallInox', g, q, [0.45, 0.45, 0.45]); } } }
    // =====================================================================================================
    // LOCAL VÉLOS : dalle béton, soubassement peint, réglettes étanches, crochets muraux (accrochage vertical
    // par la roue avant, hauteurs alternées), vélos modélisés, porte métallique, signalétique, pompe
    // =====================================================================================================
    if (o.bikes) {
      const b = o.bikes, x0 = b.x0, x1 = b.x1, z0 = b.z0, z1 = b.z1, [da, db] = b.door, cv = b.cave, yD = b.winY[0], yC2 = H - 0.02, q0 = { x: 0, z: 0 }, M4 = THREE.Matrix4;
      const cu2 = (i, j, w = 1) => [i / 2, (i + w) / 2, 1 - (j + 1) / 4, 1 - j / 4];
      const DADO = [0.3, 0.35, 0.39], PAINT = [0.88, 0.88, 0.86], BLK = [0.05, 0.05, 0.055], ALU = [0.85, 0.86, 0.87], DRK = [0.2, 0.2, 0.21], ZN = [0.8, 0.81, 0.82];
      // miroir en x d'une construction (porte ferrée de l'autre côté) : géométries retournées au moment de l'empilement
      const mirrorX = (g, cx) => { const p = g.attributes.position, n = g.attributes.normal; for (let i = 0; i < p.count; i++) { p.setX(i, 2 * cx - p.getX(i)); if (n) n.setX(i, -n.getX(i)); }
        if (g.index) { const ix = g.index; for (let i = 0; i < ix.count; i += 3) { const t = ix.getX(i + 1); ix.setX(i + 1, ix.getX(i + 2)); ix.setX(i + 2, t); } }
        else for (const k in g.attributes) { const at = g.attributes[k], sz = at.itemSize, ar = at.array; for (let i = 0; i + 2 < at.count; i += 3) for (let c = 0; c < sz; c++) { const t = ar[(i + 1) * sz + c]; ar[(i + 1) * sz + c] = ar[(i + 2) * sz + c]; ar[(i + 2) * sz + c] = t; } }
        return g; };
      const mirrored = (cx, fn) => { const orig = P.push; P.push = (mk, g, op) => orig(mk, mirrorX(g, cx), op); try { fn(); } finally { P.push = orig; } };
      const lampX = [x0 + 1.7, -0.3], zc = (z0 + z1) / 2, bikeL = lampX.map((x) => [x, yC2 - 0.08, zc]);
      // -------- huisserie (éclairée par le hall), puis tout le reste par les réglettes du local
      zone = 0; mirrored((da + db) / 2, () => doorFrame(da, db));
      zone = 1; ZL = bikeL;
      if (o.lamps) { let k = 6; for (const L of bikeL) for (const dx of [-0.4, 0, 0.4]) o.lamps.value[k++].set(L[0] + dx, fy + L[1], L[2]); }

      // -------- implantation
      const HI = 2.08, LO = 1.78;
      const westZ = [z0 + 0.93, z0 + 1.43, z0 + 1.93, z0 + 2.43];                              // entre les deux fenêtres
      const northX = [x0 + 1.53, x0 + 2.03, cv[1] + 0.38, cv[1] + 0.88, cv[1] + 1.38, cv[1] + 1.88];
      const stand = { x: -3.75, z: z1 - 0.56 }, kid = { x: -2.3, z: z1 - 0.36 }, pump = { x: -1.6, z: z1 - 0.2 }, scoot = { x: x0 + 0.55, z: z1 - 0.3 };
      // ombres de contact au sol
      occl.push([x0, x0 + 1.1, westZ[0] - 0.25, westZ[3] + 0.25, 0.22, 0.3], [northX[0] - 0.25, northX[1] + 0.25, z0, z0 + 1.1, 0.22, 0.3], [northX[2] - 0.25, northX[5] + 0.25, z0, z0 + 1.1, 0.22, 0.3]);
      occl.push([stand.x - 0.85, stand.x + 0.85, stand.z - 0.12, stand.z + 0.1, 0.4, 0.14], [kid.x - 0.5, kid.x + 0.5, kid.z - 0.14, kid.z + 0.14, 0.4, 0.12], [db - 0.04, db + 0.02, z1 - 0.95, z1, 0.3, 0.1]);

      // -------- sol, plafond, murs (soubassement gris-bleu jusqu'à l'appui des fenêtres, blanc au-dessus), plinthe caoutchouc
    P.planToo(true);   // visible aussi en vue de dessus
      pane('hallConc', [x0, 0.006, z1], [x1 - x0, 0, 0], [0, 0, z0 - z1], [0, 1, 0], W, [], 0.16);
      pane('hallConc', [da + 0.03, 0.006, zN + e], [db - da - 0.06, 0, 0], [0, 0, z1 - zN - e], [0, 1, 0], W, [], 0.12);
    P.planToo(false);
      pane('hallCeil', [x0, yC2, z1], [x1 - x0, 0, 0], [0, 0, z0 - z1], [0, -1, 0], W, [], 0.1);
      const wall = (O, U, N, holes = []) => {                                              // trous : [u0, u1, y0, y1]
        pane('hallWall', O, U, [0, yD, 0], N, DADO, holes.filter((h) => h[2] < yD).map((h) => [h[0], h[1], h[2], Math.min(h[3], yD)]), 0.12);
        pane('hallWall', [O[0], yD, O[2]], U, [0, H - yD, 0], N, PAINT, holes.filter((h) => h[3] > yD).map((h) => [h[0], h[1], Math.max(h[2], yD) - yD, h[3] - yD]), 0.2); };
      wallAO = true;
      wall([x0, 0, z0 + e], [x1 - x0, 0, 0], [0, 0, 1], [[cv[0] - x0 - 0.075, cv[1] - x0 + 0.075, 0, b.caveH + 0.075]]);          // nord (porte des caves)
      wall([x1 - e, 0, z0], [0, 0, z1 - z0], [-1, 0, 0]);                                                                    // est
      wall([x0 + e, 0, z1], [0, 0, z0 - z1], [1, 0, 0], b.win.map(([za, zb]) => [z1 - zb, z1 - za, b.winY[0], b.winY[1]]));   // ouest (fenêtres)
      wall([x1, 0, z1 - e], [x0 - x1, 0, 0], [0, 0, -1], [[x1 - db, x1 - da, 0, dH]]);                                         // sud (porte du hall)
      wallAO = false;
      { const SK = [1.1, 1.1, 1.1], t = 0.012, h = 0.08;
        box('hallDark', x0 + e, cv[0] - 0.08, 0.006, h, z0 + e, z0 + e + t, SK, 1); box('hallDark', cv[1] + 0.08, x1 - e, 0.006, h, z0 + e, z0 + e + t, SK, 1);
        box('hallDark', x0 + e, da, 0.006, h, z1 - e - t, z1 - e, SK, 1); box('hallDark', db, x1 - e, 0.006, h, z1 - e - t, z1 - e, SK, 1);
        box('hallDark', x0 + e, x0 + e + t, 0.006, h, z0, z1, SK, 1); box('hallDark', x1 - e - t, x1 - e, 0.006, h, z0, z1, SK, 1);
        // filet en tête de soubassement
        box('hallLacquer', x0 + e, cv[0] - 0.08, yD - 0.012, yD + 0.012, z0 + e, z0 + e + 0.003, [0.2, 0.23, 0.26], 1); box('hallLacquer', cv[1] + 0.08, x1 - e, yD - 0.012, yD + 0.012, z0 + e, z0 + e + 0.003, [0.2, 0.23, 0.26], 1);
        box('hallLacquer', x1 - e - 0.003, x1 - e, yD - 0.012, yD + 0.012, z0, z1, [0.2, 0.23, 0.26], 1); box('hallLacquer', x0 + e, da, yD - 0.012, yD + 0.012, z1 - e - 0.003, z1 - e, [0.2, 0.23, 0.26], 1); box('hallLacquer', db, x1 - e, yD - 0.012, yD + 0.012, z1 - e - 0.003, z1 - e, [0.2, 0.23, 0.26], 1); }

      // -------- réglettes, tube d'alimentation, interrupteur, détecteur de présence, grille de ventilation, collecteur PVC sous plafond
      { const GRY = [0.5, 0.51, 0.52], jx = lampX.map((x) => x - 1.27 / 2 - 0.25), yT = yC2 - 0.016, zs = z1 - e - 0.016;
        bikeL.forEach((L, i) => batten(L[0], L[2], jx[i]));
        cyl('hallPlastic', 0.0095, jx[1] - jx[0], (jx[0] + jx[1]) / 2, yT, zc, GRY, 10, 'x');
        cyl('hallPlastic', 0.0095, zs - zc, jx[1], yT, (zs + zc) / 2, GRY, 10, 'z'); cyl('hallPlastic', 0.0095, yT - 1.16, jx[1], (yT + 1.16) / 2, zs, GRY, 10);
        for (let z = zc + 0.4; z < zs - 0.1; z += 0.6) box('hallPlastic', jx[1] - 0.016, jx[1] + 0.016, yC2 - 0.03, yC2, z - 0.006, z + 0.006, [0.42, 0.43, 0.44], 1);
        for (const y of [1.5, 2.0]) box('hallPlastic', jx[1] - 0.016, jx[1] + 0.016, y - 0.006, y + 0.006, zs - 0.014, zs + 0.016, [0.42, 0.43, 0.44], 1);
        box('hallPlastic', jx[1] - 0.04, jx[1] + 0.04, 1.08, 1.16, z1 - e - 0.03, z1 - e, W, 1); box('hallPlastic', jx[1] - 0.022, jx[1] + 0.022, 1.097, 1.143, z1 - e - 0.034, z1 - e - 0.03, [0.9, 0.9, 0.9], 1);
        { const g = new THREE.SphereGeometry(0.045, 16, 8, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2); g.scale(1, 0.6, 1); g.translate((x0 + x1) / 2, yC2 - 0.012, zc + 0.9); place('hallPlastic', g, q0, [1, 1, 1]); cyl('hallPlastic', 0.05, 0.012, (x0 + x1) / 2, yC2 - 0.006, zc + 0.9, [0.95, 0.95, 0.95], 20); }
        // collecteur horizontal Ø100 le long du mur est, colliers sur tiges, coude dans l'angle
        { const px = x1 - 0.14, py = yC2 - 0.2, PVC = [0.36, 0.37, 0.39]; const g = new THREE.CylinderGeometry(0.05, 0.05, z1 - z0 - 0.02, 24, 1, true); g.rotateX(Math.PI / 2); g.translate(px, py, zc); place('hallLacquer', g, q0, PVC);
          for (const z of [z0 + 0.5, z0 + 1.7, z0 + 2.9]) { const cg = new THREE.CylinderGeometry(0.0535, 0.0535, 0.024, 24, 1, true); cg.rotateX(Math.PI / 2); cg.translate(px, py, z); place('hallInox', cg, q0, [0.95, 0.96, 0.97]); cyl('hallInox', 0.004, yC2 - py - 0.05, px, (yC2 + py + 0.05) / 2, z, [0.6, 0.6, 0.6], 6);
            const mg = new THREE.CylinderGeometry(0.0565, 0.0565, 0.07, 24, 1, true); mg.rotateX(Math.PI / 2); mg.translate(px, py, z + 0.45); place('hallLacquer', mg, q0, PVC); } } }

      // -------- signalétique (second atlas)
      const sign2 = (q, cell, w, h, y) => board(q, cell, w, h, y, 'hallSign2', cu2);
      sign2({ x: (cv[0] + cv[1]) / 2, z: z0 + e, ry: 0 }, [1, 2], 0.3, 0.15, b.caveH + 0.24);
      sign2({ x: pump.x, z: z1 - e, ry: Math.PI }, [0, 3], 0.4, 0.2, 1.5);
      sign2({ x: x1 - e, z: z0 + 1.75, ry: -Math.PI / 2 }, [0, 2], 0.5, 0.25, 1.62);

    P.planToo(true);   // visible aussi en vue de dessus
      // -------- marquage au sol : emplacement poussettes (angle nord-est), hachures jaunes un peu usées
      { const Y = [0.82, 0.62, 0.08], ax = x1 - 0.62, bx1 = x1 - 0.05, az = z0 + 1.2, bz = z0 + 2.6, yl = 0.0075, w = 0.05;
        const strip = (xa, xb, za, zb) => pane('hallLacquer', [xa, yl, zb], [xb - xa, 0, 0], [0, 0, za - zb], [0, 1, 0], Y, [], 0.3);
        strip(ax, bx1, az, az + w); strip(ax, bx1, bz - w, bz); strip(ax, ax + w, az, bz);
        for (let k = 1; k < 6; k++) { const g = new THREE.PlaneGeometry(0.62, 0.035); g.rotateX(-Math.PI / 2); g.rotateY(Math.PI / 4); g.translate((ax + bx1) / 2 + 0.02, yl, az + k * (bz - az) / 6); place('hallLacquer', g, q0, Y); } }

    P.planToo(false);
      // -------- tubes entre deux points
      const tb = (a, c, r, seg = 8, r2 = r) => { const A = new V(...a), d = new V(...c).sub(A), L = d.length(), g = new THREE.CylinderGeometry(r2, r, L, seg, 1); g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new V(0, 1, 0), d.normalize())); g.translate((a[0] + c[0]) / 2, (a[1] + c[1]) / 2, (a[2] + c[2]) / 2); return g; };

      // -------- crochet mural : platine zinguée vissée, bras rond, traverse gainée caoutchouc sous la jante, bande pare-pneu pour la roue arrière
      const hook = (px, pz, ry, yh) => { const q = { x: px, z: pz, ry };
        place('hallInox', bx(0.07, 0.46, 0.004, 0, yh - 0.13, 0.002), q, ZN); for (const dy of [0.07, -0.08, -0.33]) { const g = new THREE.CylinderGeometry(0.006, 0.006, 0.003, 8); g.rotateX(Math.PI / 2); g.translate(0.018 * (dy < -0.2 ? -1 : 1), yh + dy, 0.0055); place('hallInox', g, q, [0.5, 0.5, 0.5]); }
        const pts = [[-0.05, yh + 0.03, 0.004], [-0.05, yh - 0.004, 0.03], [-0.05, yh - 0.0095, 0.085], [-0.04, yh - 0.0095, 0.099], [0.0, yh - 0.0095, 0.1], [0.04, yh - 0.0095, 0.1], [0.052, yh - 0.004, 0.1], [0.055, yh + 0.035, 0.1]].map((v) => new V(...v));
        place('hallInox', new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.25), 40, 0.0065, 10, false), q, ZN);
        place('hallPlastic', xcyl(0.0092, 0.07, 0, yh - 0.0095, 0.1, 12), q, BLK); { const c = new THREE.SphereGeometry(0.0085, 8, 6); c.translate(0.055, yh + 0.037, 0.1); place('hallPlastic', c, q, BLK); }
        place('hallInox', bx(0.004, 0.05, 0.08, -0.05, yh - 0.03, 0.044), q, ZN);                                     // gousset
        place('hallPlastic', bx(0.07, 0.34, 0.008, 0, yh - 0.166 - 1.06, 0.004), q, [0.06, 0.06, 0.065]); };

      // -------- vélo : repère local x vers l'avant, y vers le haut, z vers la droite ; roues de 700, origine sous l'axe arrière.
      // Pneus caoutchouc, jantes à section en V, 28 rayons croisés, moyeux à flasques, selle galbée sur rails, câbles et gaines,
      // freins (étriers sur jante ou disques), pédalier à étoile, pédales à catadioptres, garde-chaîne, porte-bagages et panier en fil
      const RUB = [0.045, 0.045, 0.048], AMB = [0.95, 0.5, 0.04];
      const saddleGeo = (L, Wd, Hh) => { const g = new THREE.SphereGeometry(1, 28, 16), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const x = p.getX(i), z = p.getZ(i); let y = p.getY(i); const u = (x + 1) / 2;   // 0 : arrière → 1 : bec
          const wd = u < 0.45 ? 1 - 0.22 * Math.pow((0.45 - u) / 0.45, 2) : 0.26 + 0.74 * Math.pow(Math.cos(Math.min(1, (u - 0.45) / 0.5) * Math.PI / 2), 1.5);
          y = y > 0 ? y * (0.7 + 0.3 * (1 - Math.abs(z))) : y * 0.3; y += 0.4 * Math.pow(Math.max(0, 0.3 - u) / 0.3, 2) - 0.14 * Math.exp(-Math.pow((u - 0.52) / 0.2, 2));
          p.setXYZ(i, x * L, y * Hh, z * wd * Wd); } g.computeVertexNormals(); return g; };
      const cable = (pts, r = 0.0023) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((v) => new V(...v)), false, 'centripetal'), Math.max(12, pts.length * 8), r, 5, false);
      let decalRow = 0;
      const bike = (M, o2) => { const col = o2.col, type = o2.type || 'city', city = type === 'city', mtb = type === 'mtb', road = type === 'road', R = 0.34, t = mtb ? 0.027 : road ? 0.0125 : 0.0185, wb = 1.06, parts = [], add = (mk, g, tint, keep) => parts.push([mk, g, tint, keep]);
        const dark = mtb || o2.darkParts, MET = dark ? DRK : ALU;
        // ---- roues
        const wheel = (x, rear) => { const tg = new THREE.TorusGeometry(R - t, t, 12, 56); tg.translate(x, R, 0); add(mtb ? 'hallTyreK' : 'hallTyre', tg, [1, 1, 1], true);
          if (city) for (const a of [0.6, 0.6 + Math.PI]) { const g = new THREE.BoxGeometry(0.075, 0.02, 0.007); g.rotateZ(a + Math.PI / 2); g.translate(x + 0.2 * Math.cos(a), R + 0.2 * Math.sin(a), 0); add('hallPaint', g, AMB); }
          if (o2.wall) for (const s of [-1, 1]) { const sg = new THREE.TorusGeometry(R - 1.55 * t, t * 0.62, 6, 56); sg.scale(1, 1, 0.5); sg.translate(x, R, s * t * 0.62); add('hallRubber', sg, o2.wall); }
          const rc = R - 2 * t - 0.004, rg = new THREE.TorusGeometry(rc, 0.0125, 4, 56); rg.scale(1, 1, 0.95); rg.translate(x, R, 0); add('hallChrome', rg, mtb ? [0.12, 0.12, 0.125] : [0.9, 0.91, 0.92]);
          const hw = rear ? 0.05 : 0.036; { const hub = new THREE.CylinderGeometry(0.013, 0.013, hw * 2 + 0.02, 12); hub.rotateX(Math.PI / 2); hub.translate(x, R, 0); add('hallChrome', hub, MET); for (const s of [-1, 1]) { const fl = new THREE.CylinderGeometry(0.026, 0.026, 0.004, 16); fl.rotateX(Math.PI / 2); fl.translate(x, R, s * hw * 0.85); add('hallChrome', fl, MET); } }
          const rr = rc - 0.01, n = 28; for (let k = 0; k < n; k++) { const a = k / n * Math.PI * 2 + (rear ? 0.11 : 0), s = k % 2 ? 1 : -1, lead = (k % 4 < 2 ? 1 : -1) * 1.25; add('hallChrome', tb([x + 0.024 * Math.cos(a + lead), R + 0.024 * Math.sin(a + lead), s * hw * 0.85], [x + rr * Math.cos(a), R + rr * Math.sin(a), 0], 0.0012, 3), [0.78, 0.78, 0.8]); }
          { const a = rear ? 2.3 : 0.9; add('hallChrome', tb([x + (rc - 0.012) * Math.cos(a), R + (rc - 0.012) * Math.sin(a), 0], [x + (rc - 0.05) * Math.cos(a), R + (rc - 0.05) * Math.sin(a), 0], 0.003, 5), [0.75, 0.6, 0.3]); }                    // valve
          if (mtb) { const d = new THREE.CylinderGeometry(0.08, 0.08, 0.002, 28); d.rotateX(Math.PI / 2); d.translate(x, R, -hw - 0.004); add('hallChrome', d, [0.8, 0.8, 0.82]); }
          for (const s of [-1, 1]) { const nt = new THREE.CylinderGeometry(0.008, 0.008, 0.012, 6); nt.rotateX(Math.PI / 2); nt.translate(x, R, s * (hw + 0.018)); add('hallChrome', nt, MET); } };
        wheel(0, true); wheel(wb, false);
        // ---- cadre
        const step = city && o2.step, BB = [0.42, 0.275, 0], ST = [0.3, 0.78, 0], HT = [0.845, city ? 0.86 : 0.8, 0], HB = [0.895, 0.68, 0], rT = road ? 0.0135 : 0.0155;
        add('hallPaint', tb(BB, ST, rT, 14), col); add('hallPaint', tb(BB, HB, mtb ? 0.021 : rT + 0.002, 14), col); add('hallPaint', tb(HB, HT, mtb ? 0.022 : 0.0185, 14), col);
        const TT0 = step ? [0.35, 0.48, 0] : [ST[0] + 0.006, ST[1] - 0.025, 0], TT1 = step ? [HB[0] - 0.012, HB[1] + 0.055, 0] : [HT[0] - 0.008, HT[1] - 0.03, 0]; add('hallPaint', tb(TT0, TT1, rT - 0.001, 14), col);
        if (step) add('hallPaint', tb([0.335, 0.62, 0], [HT[0] - 0.008, HT[1] - 0.045, 0], 0.0115, 12), col);                                              // tube de renfort
        { const g = new THREE.CylinderGeometry(0.0215, 0.0215, 0.07, 16); g.rotateX(Math.PI / 2); g.translate(BB[0], BB[1], 0); add('hallPaint', g, col); }
        for (const [a, c] of [[HB, 0.12], [HB, 0.92]]) { const p = [a[0] + (HT[0] - HB[0]) * c, a[1] + (HT[1] - HB[1]) * c, 0], q = [p[0] + (HT[0] - HB[0]) * 0.07, p[1] + (HT[1] - HB[1]) * 0.07, 0]; add('hallChrome', tb(p, q, mtb ? 0.024 : 0.0205, 14), DRK); }   // cuvettes de direction
        { const f0 = 0.34, f1 = 0.68, rS = (mtb ? 0.021 : rT + 0.002) + 0.0007, A = new V(BB[0] + (HB[0] - BB[0]) * f0, BB[1] + (HB[1] - BB[1]) * f0, 0), d = new V((HB[0] - BB[0]) * (f1 - f0), (HB[1] - BB[1]) * (f1 - f0), 0), L = d.length(), row = decalRow++ % 16, lum = 0.3 * col[0] + 0.6 * col[1] + 0.1 * col[2];
          const k = decalC.getContext('2d'), sr = (v) => Math.round(255 * Math.pow(Math.min(1, v), 1 / 2.2)); k.fillStyle = 'rgb(' + col.map(sr).join(',') + ')'; k.fillRect(0, row * 64, 512, 64); k.fillStyle = o2.ink || (lum < 0.3 ? '#f2f2ee' : '#16181c'); k.font = 'italic 900 44px Arial, Helvetica, sans-serif'; k.textBaseline = 'middle'; k.textAlign = 'center';
          k.fillText(o2.name || ['ORME', 'CÈDRE', 'TILLEUL', 'ÉRABLE', 'FRÊNE', 'AULNE', 'CHARME', 'SAULE', 'HÊTRE'][row % 9], 256, row * 64 + 34); k.fillRect(24, row * 64 + 30, 60, 5); k.fillRect(428, row * 64 + 30, 60, 5); decalT.needsUpdate = true;
          for (const side of [0, 1]) { const g = new THREE.CylinderGeometry(rS, rS, L, 8, 1, true, side ? Math.PI / 2 : -Math.PI / 2, Math.PI), uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) { const u = uv.getX(i), v = uv.getY(i); uv.setXY(i, side ? 1 - v : v, 1 - (row + u) / 16); }
            g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new V(0, 1, 0), d.clone().normalize())); g.translate(A.x + d.x / 2, A.y + d.y / 2, 0); add('hallDecal', g, [1, 1, 1], true); } }
        { const g = new THREE.CylinderGeometry(rT + 0.004, rT + 0.004, 0.016, 12); g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new V(0, 1, 0), new V(ST[0] - BB[0], ST[1] - BB[1], 0).normalize())); g.translate(ST[0], ST[1], 0); add('hallChrome', g, MET); }   // collier de selle
        for (const s of [-1, 1]) { add('hallPaint', tb([BB[0] - 0.02, BB[1], s * 0.034], [0.012, R, s * 0.06], 0.009, 8, 0.0075), col); add('hallPaint', tb([ST[0] + 0.008, ST[1] - 0.045, s * 0.02], [0.012, R + 0.004, s * 0.06], 0.0075, 8, 0.0065), col);
          add('hallChrome', bx(0.035, 0.03, 0.005, 0.004, R, s * 0.06), MET);                                                                                    // pattes
          if (mtb) { add('hallChrome', tb([HB[0] + 0.004, HB[1] - 0.03, s * 0.055], [HB[0] + 0.06, HB[1] - 0.14, s * 0.055], 0.0145, 12), [0.85, 0.86, 0.87]); add('hallPaint', tb([HB[0] + 0.055, HB[1] - 0.13, s * 0.055], [wb, R, s * 0.055], 0.019, 12, 0.017), [0.06, 0.06, 0.065]); }
          else add('hallPaint', tb([HB[0] + 0.004, HB[1] - 0.03, s * 0.048], [wb, R, s * 0.05], 0.0115, 10, 0.0075), col); }
        add('hallPaint', tb([HB[0] + 0.004, HB[1] - 0.03, -0.062], [HB[0] + 0.004, HB[1] - 0.03, 0.062], mtb ? 0.017 : 0.0125, 10), mtb ? [0.06, 0.06, 0.065] : col);
        add('hallPaint', tb([0.19, 0.6, -0.026], [0.19, 0.6, 0.026], 0.007, 8), col); add('hallPaint', tb([0.23, 0.29, -0.036], [0.23, 0.29, 0.036], 0.008, 8), col);       // entretoises
        // ---- poste de pilotage
        const BAR = city ? [0.79, 1.06, 0] : road ? [0.94, 0.9, 0] : [0.91, 0.95, 0], S1 = [HT[0] - 0.022, HT[1] + 0.075, 0], lev = [];
        add('hallChrome', tb(HT, S1, 0.0135, 12), MET); add('hallChrome', tb(S1, BAR, 0.0125, 12), MET); add('hallChrome', tb([BAR[0], BAR[1], -0.022], [BAR[0], BAR[1], 0.022], 0.019, 12), MET);
        if (road) { const bw = 0.2; add('hallChrome', tb([BAR[0], BAR[1], -bw + 0.03], [BAR[0], BAR[1], bw - 0.03], 0.0118, 12), MET);
          for (const s of [-1, 1]) { const pts = [[BAR[0], BAR[1], s * (bw - 0.06)], [BAR[0] + 0.01, BAR[1], s * bw], [BAR[0] + 0.075, BAR[1] - 0.004, s * bw], [BAR[0] + 0.092, BAR[1] - 0.06, s * bw], [BAR[0] + 0.06, BAR[1] - 0.125, s * bw], [BAR[0] - 0.035, BAR[1] - 0.135, s * bw]];
            add('hallRubber', cable(pts, 0.0128), [0.06, 0.06, 0.063]); { const g = new THREE.SphereGeometry(1, 12, 8); g.scale(0.027, 0.036, 0.0145); g.rotateZ(-0.35); g.translate(BAR[0] + 0.098, BAR[1] + 0.012, s * bw); add('hallRubber', g, RUB); }
            add('hallChrome', tb([BAR[0] + 0.112, BAR[1] + 0.0, s * bw], [BAR[0] + 0.1, BAR[1] - 0.11, s * bw], 0.005, 6, 0.004), ALU); lev.push([BAR[0] + 0.012, BAR[1] - 0.012, s * 0.045]); } }
        else { const bw = mtb ? 0.34 : 0.29, sw = city ? 0.12 : 0.02, up = city ? 0.012 : 0.008;
          for (const s of [-1, 1]) { const e0 = [BAR[0], BAR[1], s * 0.02], e1 = [BAR[0] - sw * 0.75, BAR[1] + up, s * (bw - 0.115)], e2 = [BAR[0] - sw - (city ? 0.045 : 0.006), BAR[1] + up, s * bw], mid = [BAR[0] - sw * 0.12, BAR[1] + up * 0.6, s * (bw - 0.2)];
            add('hallChrome', cable([e0, mid, e1, [e1[0] * 0.3 + e2[0] * 0.7, e1[1], e1[2] * 0.3 + e2[2] * 0.7]], 0.0108), MET); add('hallRubber', tb(e1, e2, 0.0155, 12), RUB); { const g = new THREE.CylinderGeometry(0.019, 0.019, 0.006, 12); g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new V(0, 1, 0), new V(e2[0] - e1[0], 0, e2[2] - e1[2]).normalize())); g.translate(e1[0], e1[1], e1[2]); add('hallRubber', g, RUB); }
            const c0 = [e1[0] + 0.012, e1[1] - 0.004, e1[2] - s * 0.022]; add('hallChrome', bx(0.024, 0.02, 0.016, c0[0], c0[1], c0[2]), DRK); add('hallChrome', tb([c0[0] + 0.012, c0[1] - 0.004, c0[2]], [c0[0] + 0.05, c0[1] - 0.02, c0[2] + s * 0.085], 0.0048, 6, 0.0038), dark ? DRK : ALU); lev.push([c0[0] + 0.014, c0[1], c0[2] - s * 0.008]);
            if (!city) add('hallRubber', bx(0.03, 0.022, 0.026, c0[0] - 0.004, c0[1] - 0.012, c0[2] - s * 0.03), RUB); }                                         // manette
          if (city) { const g = new THREE.SphereGeometry(0.024, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2); g.translate(BAR[0] - 0.05, BAR[1] + 0.018, -0.115); add('hallChrome', g, [0.95, 0.95, 0.96]); add('hallChrome', bx(0.012, 0.012, 0.018, BAR[0] - 0.05, BAR[1] + 0.012, -0.115), DRK); } }
        // ---- selle sur rails et tige
        const SP = [ST[0] - 0.032, ST[1] + (city ? 0.13 : 0.17), 0], SC = o2.brown ? [0.2, 0.1, 0.045] : RUB; add('hallChrome', tb(ST, SP, 0.0118, 12), MET);
        { const g = saddleGeo(city ? 0.128 : 0.135, city ? 0.082 : 0.062, city ? 0.03 : 0.022); g.translate(SP[0] + 0.012, SP[1] + 0.034, 0); add('hallRubber', g, SC);
          for (const s of [-1, 1]) add('hallChrome', tb([SP[0] - 0.07, SP[1] + 0.022, s * 0.024], [SP[0] + 0.085, SP[1] + 0.018, s * 0.016], 0.0032, 5), MET); add('hallChrome', bx(0.04, 0.018, 0.05, SP[0], SP[1] + 0.012, 0), MET);
          if (city && o2.brown) for (const s of [-1, 1]) add('hallChrome', tb([SP[0] - 0.085, SP[1] + 0.03, s * 0.045], [SP[0] - 0.085, SP[1] + 0.005, s * 0.045], 0.009, 8), DRK); }               // ressorts
        add('hallRed', bx(0.012, 0.03, 0.05, SP[0] - 0.02, SP[1] - 0.05, 0), [1.25, 1.25, 1.25]);
        // ---- transmission
        const zD = 0.046, ph = o2.phi == null ? 0.7 : o2.phi, cgR = road ? 0.105 : 0.092, cogR = city ? 0.036 : 0.05;
        { const cr = new THREE.CylinderGeometry(cgR, cgR, 0.003, 44); cr.rotateX(Math.PI / 2); cr.translate(BB[0], BB[1], zD); add('hallChrome', cr, [0.3, 0.3, 0.31]); const ho = new THREE.CylinderGeometry(cgR - 0.022, cgR - 0.022, 0.0034, 36); ho.rotateX(Math.PI / 2); ho.translate(BB[0], BB[1], zD); add('hallChrome', ho, [0.1, 0.1, 0.105]);
          for (let k = 0; k < 5; k++) { const a = ph + k * Math.PI * 2 / 5; add('hallChrome', tb([BB[0], BB[1], zD + 0.004], [BB[0] + (cgR - 0.012) * Math.cos(a), BB[1] + (cgR - 0.012) * Math.sin(a), zD + 0.004], 0.008, 6, 0.0055), MET); }
          { const g = new THREE.CylinderGeometry(0.019, 0.019, 0.02, 14); g.rotateX(Math.PI / 2); g.translate(BB[0], BB[1], zD + 0.01); add('hallChrome', g, MET); }
          for (const s of [-1, 1]) { const ex = BB[0] + s * 0.17 * Math.cos(ph), ey = BB[1] + s * 0.17 * Math.sin(ph), zc3 = s * (zD + 0.022);
            const ag = new THREE.BoxGeometry(0.19, 0.022, 0.011); ag.rotateZ(ph + (s < 0 ? Math.PI : 0)); ag.translate((BB[0] + ex) / 2, (BB[1] + ey) / 2, zc3); add('hallChrome', ag, MET);
            add('hallChrome', tb([ex, ey, zc3], [ex, ey, zc3 + s * 0.03], 0.006, 6), ALU); add('hallRubber', bx(0.082, 0.013, 0.06, ex, ey, zc3 + s * 0.058), [0.07, 0.07, 0.073]); add('hallChrome', bx(0.088, 0.006, 0.066, ex, ey, zc3 + s * 0.058), DRK);
            for (const f of [-1, 1]) add('hallPaint', bx(0.003, 0.009, 0.032, ex + f * 0.0445, ey, zc3 + s * 0.058), AMB); }
          const cg = new THREE.CylinderGeometry(cogR, cogR, city ? 0.004 : 0.03, 28); cg.rotateX(Math.PI / 2); cg.translate(0, R, zD - (city ? 0 : 0.006)); add('hallChrome', cg, [0.55, 0.55, 0.57]);
          const lo = city ? [0, R - cogR, zD] : [0.045, R - 0.105, zD]; add('hallChrome', tb([BB[0], BB[1] + cgR, zD], [0, R + cogR, zD], 0.0035, 4), [0.22, 0.22, 0.23]); add('hallChrome', tb([BB[0], BB[1] - cgR, zD], lo, 0.0035, 4), [0.22, 0.22, 0.23]);
          if (!city) { for (const [px, py] of [[0.02, R - 0.065], [0.045, R - 0.115]]) { const j = new THREE.CylinderGeometry(0.019, 0.019, 0.006, 12); j.rotateX(Math.PI / 2); j.translate(px, py, zD); add('hallRubber', j, [0.08, 0.08, 0.083]); }
            add('hallChrome', bx(0.014, 0.075, 0.004, 0.033, R - 0.09, zD + 0.006), MET); add('hallChrome', bx(0.03, 0.03, 0.02, 0.012, R - 0.035, zD + 0.02), MET); add('hallChrome', tb([lo[0], lo[1], zD], [0.02, R - 0.046, zD], 0.0035, 4), [0.22, 0.22, 0.23]);
            add('hallChrome', bx(0.02, 0.05, 0.014, ST[0] + 0.045, BB[1] + cgR + 0.02, zD - 0.004), MET); }                                                       // dérailleur avant
          else { const g = new THREE.BoxGeometry(0.47, 0.062, 0.004); g.rotateZ(Math.atan2(BB[1] + 0.03 - R - 0.015, BB[0])); g.translate(BB[0] / 2 + 0.02, (BB[1] + R) / 2 + 0.058, zD + 0.012); add('hallPaint', g, o2.guard || [0.12, 0.12, 0.13]);
            const cv2 = new THREE.CylinderGeometry(cgR + 0.012, cgR + 0.012, 0.004, 28, 1, false, 0, Math.PI); cv2.rotateX(Math.PI / 2); cv2.rotateZ(Math.PI / 2 - 0.2); cv2.translate(BB[0], BB[1], zD + 0.012); add('hallPaint', cv2, o2.guard || [0.12, 0.12, 0.13]); } }
        // ---- freins et câbles
        const arch = (ax, toward, rear) => { const d = new V(toward[0] - ax, toward[1] - R, 0).normalize(), Mx = new M4().makeBasis(new V(0, 0, 1), d, new V().crossVectors(new V(0, 0, 1), d)); Mx.setPosition(ax + d.x * (R - 0.004), R + d.y * (R - 0.004), 0);
          const g = new THREE.TorusGeometry(t + 0.014, 0.0055, 6, 14, Math.PI); g.applyMatrix4(Mx); add('hallChrome', g, MET);
          for (const s of [-1, 1]) { const pg = new THREE.BoxGeometry(0.012, 0.045, 0.01); pg.translate(s * (t + 0.014), -0.02, 0); pg.applyMatrix4(Mx); add('hallChrome', pg, MET); const pad = new THREE.BoxGeometry(0.008, 0.012, 0.045); pad.translate(s * (t + 0.004), -0.036, 0); pad.applyMatrix4(Mx); add('hallRubber', pad, [0.12, 0.05, 0.04]); }
          return [ax + d.x * (R + t + 0.02), R + d.y * (R + t + 0.02), 0]; };
        let fb, rb; if (mtb) { add('hallChrome', bx(0.03, 0.05, 0.022, wb - 0.045, R + 0.07, -0.05), DRK); add('hallChrome', bx(0.05, 0.03, 0.022, 0.07, R + 0.05, -0.062), DRK); fb = [wb - 0.045, R + 0.1, -0.05]; rb = [0.08, R + 0.065, -0.062]; }
        else { fb = arch(wb, [HB[0] + 0.004, HB[1] - 0.03], false); rb = arch(0, [0.19, 0.6], true); }
        if (lev.length === 2) { const L = lev[0], Rr = lev[1];                                                                                                  // lev[0] : gauche (z < 0), lev[1] : droite
          add('hallRubber', cable([Rr, [Rr[0] + 0.045, Rr[1] - 0.005, Rr[2] * 0.6], [HT[0] + 0.07, HT[1] + 0.02, 0.025], [fb[0] + 0.02, fb[1] + 0.07, mtb ? -0.045 : 0.012], fb]), RUB);
          add('hallRubber', cable([L, [L[0] + 0.04, L[1] - 0.01, L[2] * 0.6], [HT[0] + 0.05, HT[1] - 0.01, -0.03], [TT1[0] - 0.03, TT1[1] - 0.012, -0.02], [(TT0[0] + TT1[0]) / 2, (TT0[1] + TT1[1]) / 2 - 0.018, -0.018], [TT0[0] + 0.02, TT0[1] - 0.016, -0.018], [ST[0] - 0.01, step ? 0.6 : ST[1] - 0.06, -0.022], rb]), RUB);
          if (!city) add('hallRubber', cable([[Rr[0] - 0.01, Rr[1] - 0.01, Rr[2] - 0.02], [Rr[0] + 0.035, Rr[1] - 0.03, Rr[2] * 0.5], [HT[0] + 0.045, HT[1] - 0.05, 0.028], [HB[0] - 0.05, HB[1] - 0.075, 0.021], [BB[0] + 0.1, BB[1] + 0.07, 0.021], [BB[0] - 0.01, BB[1] - 0.024, 0.03], [0.1, R - 0.03, 0.05], [0.03, R - 0.03, zD + 0.02]]), RUB); }
        // ---- équipement
        if (city) { for (const [x, st, arc] of [[0, 1.2, 2.3], [wb, 0.3, 2.25]]) { const g = new THREE.TorusGeometry(R + 0.017, 0.007, 6, 30, arc); g.scale(1, 1, 3.4); g.rotateZ(st); g.translate(x, R, 0); add('hallPaint', g, o2.guard || [0.12, 0.12, 0.13]); }
          for (const s of [-1, 1]) { const a1 = 1.2 + 2.25, a2 = 0.32; add('hallChrome', tb([0.012, R, s * 0.068], [(R + 0.017) * Math.cos(a1), R + (R + 0.017) * Math.sin(a1), s * 0.024], 0.0025, 4), ALU); add('hallChrome', tb([wb, R, s * 0.058], [wb + (R + 0.017) * Math.cos(a2), R + (R + 0.017) * Math.sin(a2), s * 0.024], 0.0025, 4), ALU); }
          { const g = new THREE.BoxGeometry(0.01, 0.05, 0.036); g.translate(-(R + 0.026), R - 0.02, 0); g.rotateZ(-0.35); g.translate(0, 0, 0); const g2 = g.clone(); add('hallRed', g2, [1.3, 1.3, 1.3]); }                       // feu arrière sur le garde-boue
          if (o2.rack !== false) { const yR = 0.74, xa = -0.2, xb = 0.15, zr = 0.062; for (const s of [-1, 1]) { add('hallChrome', tb([xa, yR, s * zr], [xb, yR, s * zr], 0.0045, 6), DRK); add('hallChrome', tb([0.012, R, s * 0.07], [-0.11, yR, s * zr], 0.0042, 6), DRK); add('hallChrome', tb([0.012, R, s * 0.07], [0.07, yR, s * zr], 0.0042, 6), DRK); add('hallChrome', tb([xb, yR, s * zr], [ST[0] + 0.012, ST[1] - 0.08, s * 0.02], 0.0042, 6), DRK); }
            for (const x of [xa, xa + 0.09, xa + 0.18, xa + 0.27, xb]) add('hallChrome', tb([x, yR, -zr], [x, yR, zr], x === xa || x === xb ? 0.0045 : 0.003, 5), DRK);
            add('hallChrome', cable([[xb - 0.02, yR + 0.004, -0.03], [xb - 0.1, yR + 0.02, -0.03], [xa + 0.04, yR + 0.008, -0.03]], 0.003), ALU); add('hallChrome', cable([[xb - 0.02, yR + 0.004, 0.03], [xb - 0.1, yR + 0.02, 0.03], [xa + 0.04, yR + 0.008, 0.03]], 0.003), ALU); add('hallChrome', tb([xa + 0.04, yR + 0.008, -0.03], [xa + 0.04, yR + 0.008, 0.03], 0.003, 5), ALU); }
          { const g = new THREE.CylinderGeometry(0.03, 0.02, 0.05, 16); g.rotateZ(-Math.PI / 2); g.translate(HB[0] + 0.075, HB[1] + 0.03, 0); add('hallChrome', g, dark ? DRK : [0.95, 0.95, 0.96]); const f = new THREE.CircleGeometry(0.027, 16); f.rotateY(Math.PI / 2); f.translate(HB[0] + 0.1005, HB[1] + 0.03, 0); add('hallPlastic', f, [1.7, 1.7, 1.55]); add('hallChrome', bx(0.05, 0.006, 0.014, HB[0] + 0.035, HB[1] + 0.012, 0), DRK); } }
        else { const f0 = 0.3, f1 = 0.7, dx = HB[0] - BB[0], dy = HB[1] - BB[1], nx = -dy / Math.hypot(dx, dy), ny = dx / Math.hypot(dx, dy), o = 0.052, p0 = [BB[0] + dx * f0 + nx * o, BB[1] + dy * f0 + ny * o, 0], p1 = [BB[0] + dx * f1 + nx * o, BB[1] + dy * f1 + ny * o, 0];
          add('hallPaint', tb(p0, [p0[0] + dx * 0.3, p0[1] + dy * 0.3, 0], 0.0335, 18), o2.bottle || [0.9, 0.9, 0.88]); add('hallPaint', tb([p0[0] + dx * 0.3, p0[1] + dy * 0.3, 0], [p0[0] + dx * 0.345, p0[1] + dy * 0.345, 0], 0.033, 18, 0.02), o2.bottle || [0.9, 0.9, 0.88]); add('hallRubber', tb([p0[0] + dx * 0.345, p0[1] + dy * 0.345, 0], [p0[0] + dx * 0.39, p0[1] + dy * 0.39, 0], 0.017, 12, 0.013), RUB);
          for (const s of [-1, 1]) add('hallChrome', cable([[p0[0] - nx * 0.03 - dx * 0.02, p0[1] - ny * 0.03 - dy * 0.02, 0], [p0[0] - dx * 0.03, p0[1] - dy * 0.03, s * 0.03], [p0[0] + dx * 0.16, p0[1] + dy * 0.16, s * 0.036], [p0[0] + dx * 0.25 - nx * 0.03, p0[1] + dy * 0.25 - ny * 0.03, s * 0.01]], 0.0028), MET); void p1; }
        if (o2.stand) { add('hallChrome', tb([0.3, 0.27, -0.045], [0.235, 0.03, -0.2], 0.0075, 8), DRK); add('hallChrome', bx(0.04, 0.02, 0.05, 0.3, 0.262, -0.03), DRK); }
        if (o2.train) for (const s of [-1, 1]) { const g = new THREE.CylinderGeometry(0.09, 0.09, 0.024, 20); g.rotateX(Math.PI / 2); g.translate(0.0, 0.1, s * 0.2); add('hallPaint', g, [0.9, 0.9, 0.88]); const tg = new THREE.TorusGeometry(0.092, 0.013, 8, 24); tg.translate(0, 0.1, s * 0.2); add('hallRubber', tg, RUB); add('hallChrome', tb([0.012, R, s * 0.07], [0, 0.1, s * 0.184], 0.007, 6), ALU); add('hallChrome', tb([0.012, R, s * 0.07], [0.012, R, s * 0.19], 0.005, 6), ALU); }
        if (o2.basket) { const hw2 = 0.17, hd = 0.12, bh = 0.2, cx = HB[0] + 0.175, cy = HT[1] + 0.11, yb = cy - bh, k2 = 0.82, WR = [0.16, 0.16, 0.165], rim = [[-hd, -hw2], [hd, -hw2], [hd, hw2], [-hd, hw2]];
          for (let i = 0; i < 4; i++) { const a = rim[i], c = rim[(i + 1) % 4]; add('hallChrome', tb([cx + a[0], cy, a[1]], [cx + c[0], cy, c[1]], 0.0045, 6), WR); add('hallChrome', tb([cx + a[0] * k2, yb, a[1] * k2], [cx + c[0] * k2, yb, c[1] * k2], 0.003, 5), WR); add('hallChrome', tb([cx + a[0] * (1 + k2) / 2, (cy + yb) / 2, a[1] * (1 + k2) / 2], [cx + c[0] * (1 + k2) / 2, (cy + yb) / 2, c[1] * (1 + k2) / 2], 0.002, 4), WR);
            const n = i % 2 ? 6 : 9; for (let j = 0; j <= n; j++) { const f = j / n, px = a[0] + (c[0] - a[0]) * f, pz = a[1] + (c[1] - a[1]) * f; add('hallChrome', tb([cx + px * k2, yb, pz * k2], [cx + px, cy, pz], 0.0018, 3), WR); } }
          for (let j = 1; j < 6; j++) { const z = (-1 + j / 3) * hw2 * k2; add('hallChrome', tb([cx - hd * k2, yb, z], [cx + hd * k2, yb, z], 0.0018, 3), WR); }
          add('hallChrome', tb([cx - hd, cy - 0.01, -0.05], [BAR[0] + 0.01, BAR[1], -0.05], 0.004, 5), DRK); add('hallChrome', tb([cx - hd, cy - 0.01, 0.05], [BAR[0] + 0.01, BAR[1], 0.05], 0.004, 5), DRK); add('hallChrome', tb([cx - hd * k2, yb, 0], [HB[0] + 0.02, HB[1] + 0.06, 0], 0.004, 5), DRK); }
        if (o2.helmet) { const g = new THREE.SphereGeometry(1, 24, 14, 0, Math.PI * 2, 0, Math.PI * 0.56), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i); p.setXYZ(i, x * (x < 0 ? 0.15 : 0.135), y * 0.105 * (1 - 0.12 * x), z * 0.108); } g.computeVertexNormals(); g.translate(-0.03, 0.765, 0); add('hallPaint', g, o2.helmet);
          for (const z of [-0.055, -0.02, 0.02, 0.055]) for (const x of [-0.075, -0.01, 0.055]) { const v = new THREE.SphereGeometry(1, 8, 6); v.scale(0.022, 0.004, 0.0045); const yy = 0.105 * Math.sqrt(Math.max(0.05, 1 - Math.pow(x / 0.14, 2) - Math.pow(z / 0.108, 2))); v.translate(-0.03 + x, 0.765 + yy + 0.001, z); add('hallRubber', v, [0.03, 0.03, 0.032]); }
          add('hallRubber', cable([[-0.03, 0.775, -0.105], [-0.02, 0.745, -0.09], [0.0, 0.742, 0.0], [-0.02, 0.745, 0.09], [-0.03, 0.775, 0.105]], 0.004), RUB); }
        for (const [mk, g, tint, keep] of parts) { g.applyMatrix4(M); place(mk, g, q0, tint, undefined, keep); } };

      // accroché : le « sol » du vélo devient le plan du mur, l'avant vers le haut, la jante posée sur la traverse du crochet
      const hung = (px, pz, n, yh, o2, sw = 0) => { const R = 0.34, t = o2.type === 'mtb' ? 0.027 : o2.type === 'road' ? 0.0125 : 0.0185, ri = R - 2 * t - 0.0165, dz = R - 0.1 + 0.008, drop = Math.sqrt(Math.max(0.0004, ri * ri - dz * dz));
        const X = new V(0, 1, 0), Y = new V(n[0], 0, n[1]), Z = new V().crossVectors(X, Y), M = new M4().makeBasis(X, Y, Z); M.setPosition(px + n[0] * 0.008, yh - drop - 1.06, pz + n[1] * 0.008); if (sw) M.multiply(new M4().makeRotationX(sw)); bike(M, o2); };
      const C = { red: [0.62, 0.07, 0.06], blue: [0.07, 0.2, 0.5], black: [0.045, 0.045, 0.05], white: [0.85, 0.85, 0.82], green: [0.1, 0.34, 0.22], orange: [0.85, 0.42, 0.04], sky: [0.42, 0.66, 0.7], cream: [0.84, 0.78, 0.62], grey: [0.34, 0.36, 0.38], pink: [0.85, 0.3, 0.45] };
    P.planToo(true);   // visible aussi en vue de dessus
      // mur ouest : 4 crochets, 3 vélos
      P.planToo(false); westZ.forEach((z, i) => hook(x0 + e, z, Math.PI / 2, i % 2 ? LO : HI)); P.planToo(true);
      hung(x0 + e, westZ[0], [1, 0], HI, { col: C.red, type: 'road', phi: 0.3, bottle: [0.85, 0.85, 0.83] }, 0.03);
      hung(x0 + e, westZ[1], [1, 0], LO, { col: C.sky, type: 'city', step: true, brown: true, phi: 1.3, guard: [0.42, 0.66, 0.7] }, -0.02);
      hung(x0 + e, westZ[3], [1, 0], LO, { col: C.black, type: 'mtb', phi: 2.1, bottle: [0.1, 0.3, 0.7] }, 0.02);
      // mur nord : 2 crochets à gauche de la porte des caves, 4 à droite
      P.planToo(false); northX.forEach((x, i) => hook(x, z0 + e, 0, i % 2 ? LO : HI)); P.planToo(true);
      hung(northX[1], z0 + e, [0, 1], LO, { col: C.orange, type: 'mtb', phi: 0.9, bottle: [0.08, 0.08, 0.08] }, -0.03);
      hung(northX[2], z0 + e, [0, 1], HI, { col: C.green, type: 'city', phi: 0.2, rack: true }, 0.02);
      hung(northX[3], z0 + e, [0, 1], LO, { col: C.white, type: 'road', phi: 1.8, bottle: [0.7, 0.1, 0.1] }, 0);
      hung(northX[5], z0 + e, [0, 1], LO, { col: C.blue, type: 'city', step: true, phi: 2.6, guard: [0.07, 0.2, 0.5] }, -0.02);
      // au sol, le long du mur sud : vélo de ville sur béquille (panier, casque sur le porte-bagages), vélo d'enfant à stabilisateurs
      { const M = new M4().makeTranslation(stand.x + 0.53, 0, stand.z).multiply(new M4().makeRotationY(Math.PI)).multiply(new M4().makeRotationX(-0.14)); bike(M, { col: C.cream, type: 'city', step: true, brown: true, stand: true, basket: true, wall: [0.5, 0.36, 0.2], helmet: [0.75, 0.12, 0.1], phi: 0.1, guard: [0.84, 0.78, 0.62] }); }
      { const M = new M4().makeTranslation(kid.x + 0.32, 0, kid.z).multiply(new M4().makeRotationY(Math.PI)).multiply(new M4().makeScale(0.58, 0.58, 0.58)); bike(M, { col: C.pink, type: 'city', step: true, rack: false, train: true, phi: 1.0, guard: [0.9, 0.9, 0.88] }); }
      // trottinette appuyée contre le mur sud, dans l'angle ouest
      { const T = [0.1, 0.42, 0.46], parts = [], add = (mk, g, tint) => parts.push([mk, g, tint]);
        add('hallLacquer', bx(0.5, 0.018, 0.11, 0.3, 0.075, 0), T); add('hallPlastic', bx(0.44, 0.003, 0.1, 0.3, 0.0855, 0), [0.07, 0.07, 0.075]);
        for (const x of [0.0, 0.66]) { const g = new THREE.CylinderGeometry(0.06, 0.06, 0.03, 18); g.rotateX(Math.PI / 2); g.translate(x, 0.06, 0); add('hallPlastic', g, [0.75, 0.75, 0.72]); const h = new THREE.CylinderGeometry(0.02, 0.02, 0.05, 10); h.rotateX(Math.PI / 2); h.translate(x, 0.06, 0); add('hallInox', h, ALU); }
        add('hallInox', tb([0.56, 0.08, 0], [0.62, 0.2, 0], 0.02, 8), ALU); add('hallInox', tb([0.62, 0.2, 0], [0.57, 0.92, 0], 0.017, 10), ALU); for (const s of [-1, 1]) { add('hallInox', tb([0.66, 0.06, s * 0.022], [0.62, 0.2, s * 0.02], 0.007, 6), ALU); add('hallPlastic', tb([0.57, 0.92, s * 0.07], [0.57, 0.92, s * 0.19], 0.016, 10), BLK); }
        add('hallInox', tb([0.57, 0.92, -0.08], [0.57, 0.92, 0.08], 0.012, 8), ALU); add('hallLacquer', bx(0.12, 0.05, 0.06, 0.02, 0.11, 0), T);
        const M = new M4().makeTranslation(scoot.x + 0.33, 0, scoot.z - 0.1).multiply(new M4().makeRotationY(Math.PI)).multiply(new M4().makeRotationX(-0.2));
        for (const [mk, g, tint] of parts) { g.applyMatrix4(M); place(mk, g, q0, tint); } }
    P.planToo(false);
      // station de gonflage murale : platine laquée vissée, corps de pompe inox tenu par deux colliers, tige et poignée en T,
      // manomètre, flexible noir qui retombe en boucle et se range sur son crochet, embout à levier
      { const q = { x: pump.x, z: z1 - e, ry: Math.PI }, RD = [0.72, 0.1, 0.06], zc2 = 0.075, y0 = 0.42, y1 = 1.0, ao = (x, y, z) => 0.78 + 0.22 * Math.min(1, z / 0.07);
        { const sh = new THREE.Shape(), a = 0.1, hb = 0.4, r = 0.02; sh.moveTo(-a + r, -hb); sh.lineTo(a - r, -hb); sh.absarc(a - r, -hb + r, r, -Math.PI / 2, 0); sh.lineTo(a, hb - r); sh.absarc(a - r, hb - r, r, 0, Math.PI / 2); sh.lineTo(-a + r, hb); sh.absarc(-a + r, hb - r, r, Math.PI / 2, Math.PI); sh.lineTo(-a, -hb + r); sh.absarc(-a + r, -hb + r, r, Math.PI, Math.PI * 1.5);
          const g = new THREE.ExtrudeGeometry(sh, { depth: 0.005, bevelEnabled: true, bevelThickness: 0.0015, bevelSize: 0.0015, bevelSegments: 1, curveSegments: 6 }); g.translate(0, 0.72, 0.001); place('hallLacquer', g, q, RD);
          for (const sx of [-1, 1]) for (const y of [0.37, 1.07]) { const c = new THREE.CylinderGeometry(0.007, 0.007, 0.004, 10); c.rotateX(Math.PI / 2); c.translate(sx * 0.075, y, 0.0085); place('hallInox', c, q, [0.6, 0.6, 0.6]); } }
        // corps, embouts, colliers et pattes
        { const g = new THREE.CylinderGeometry(0.03, 0.03, y1 - y0, 24); g.translate(0, (y0 + y1) / 2, zc2); place('hallInox', g, q, [1, 1, 1], ao); }
        for (const [y, h, r] of [[y0 - 0.012, 0.03, 0.034], [y1 + 0.01, 0.028, 0.034]]) { const g = new THREE.CylinderGeometry(r, r, h, 24); g.translate(0, y, zc2); place('hallPlastic', g, q, BLK, ao); }
        for (const y of [y0 + 0.07, y1 - 0.07]) { const g = new THREE.CylinderGeometry(0.0325, 0.0325, 0.03, 24, 1, true); g.translate(0, y, zc2); place('hallInox', g, q, [0.55, 0.56, 0.57], ao); place('hallInox', bx(0.05, 0.03, zc2 - 0.006, 0, y, (zc2 + 0.006) / 2), q, [0.55, 0.56, 0.57]); }
        // tige et poignée en T (légèrement relevée)
        { const g = new THREE.CylinderGeometry(0.007, 0.007, 0.13, 10); g.translate(0, y1 + 0.085, zc2); place('hallInox', g, q, ALU); } place('hallInox', xcyl(0.011, 0.26, 0, y1 + 0.155, zc2, 12), q, ALU);
        for (const sx of [-1, 1]) place('hallPlastic', xcyl(0.016, 0.1, sx * 0.09, y1 + 0.155, zc2, 14), q, BLK);
        // manomètre sur la platine
        { const gy = 0.98, gx = -0.062; const g = new THREE.CylinderGeometry(0.036, 0.036, 0.022, 24); g.rotateX(Math.PI / 2); g.translate(gx, gy, 0.018); place('hallInox', g, q, DRK); const f = new THREE.CircleGeometry(0.031, 24); f.translate(gx, gy, 0.0295); place('hallPlastic', f, q, [1.35, 1.35, 1.3]);
          const arc = new THREE.RingGeometry(0.02, 0.027, 16, 1, -0.3, 1.2); arc.translate(gx, gy, 0.0298); place('hallLacquer', arc, q, [0.1, 0.5, 0.15]); const arc2 = new THREE.RingGeometry(0.02, 0.027, 10, 1, 0.9, 0.7); arc2.translate(gx, gy, 0.0298); place('hallLacquer', arc2, q, [0.75, 0.1, 0.06]);
          const nd = new THREE.PlaneGeometry(0.003, 0.026); nd.translate(0, 0.011, 0); nd.rotateZ(0.9); nd.translate(gx, gy, 0.0302); place('hallPlastic', nd, q, [0.05, 0.05, 0.05]); }
        // flexible : sort du bas du corps, descend en boucle, remonte jusqu'au crochet de rangement ; embout à levier
        { const hx = 0.066, hy = 0.74; const pts = [[0, y0 - 0.02, zc2], [0.005, y0 - 0.1, zc2 + 0.01], [0.03, 0.2, zc2 + 0.015], [0.075, 0.17, zc2 + 0.005], [0.105, 0.32, 0.05], [0.09, 0.6, 0.04], [hx + 0.006, hy + 0.035, 0.04], [hx, hy + 0.05, 0.04], [hx - 0.004, hy + 0.02, 0.042]].map((v) => new V(...v));
          place('hallPlastic', new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 60, 0.0065, 8, false), q, BLK);
          place('hallInox', bx(0.012, 0.012, 0.05, hx, hy + 0.036, 0.026), q, DRK); place('hallInox', bx(0.012, 0.03, 0.006, hx, hy + 0.048, 0.053), q, DRK);                // crochet
          { const g = new THREE.CylinderGeometry(0.011, 0.011, 0.055, 10); g.translate(hx - 0.004, hy - 0.008, 0.042); place('hallInox', g, q, [0.8, 0.7, 0.35]); } place('hallPlastic', bx(0.008, 0.05, 0.012, hx - 0.004, hy + 0.0, 0.058), q, [0.75, 0.1, 0.06]); } }
      // -------- vantail (miroir : gonds côté est), plaque dans le hall, emprises de collision
      mirrored((da + db) / 2, () => doorLeaf(da, db));
      P.furniture.push({ kind: 'meuble', min: [db - 0.04, fy, z1 - 0.01 - (db - da - 0.07)], max: [db + 0.002, fy + dH, z1 - 0.01] });
      P.furniture.push({ kind: 'meuble', min: [x0, fy, westZ[0] - 0.3], max: [x0 + 1.12, fy + 2.3, westZ[3] + 0.3] }, { kind: 'meuble', min: [northX[0] - 0.3, fy, z0], max: [northX[1] + 0.3, fy + 2.3, z0 + 1.12] }, { kind: 'meuble', min: [northX[2] - 0.3, fy, z0], max: [northX[5] + 0.3, fy + 2.3, z0 + 1.12] });
      P.furniture.push({ kind: 'meuble', min: [stand.x - 0.9, fy, stand.z - 0.3], max: [stand.x + 0.9, fy + 1.1, z1] }, { kind: 'meuble', min: [kid.x - 0.5, fy, kid.z - 0.2], max: [kid.x + 0.5, fy + 0.7, z1] }, { kind: 'meuble', min: [scoot.x - 0.4, fy, scoot.z - 0.2], max: [scoot.x + 0.4, fy + 1.0, z1] });
      zone = 0; ZL = binL;
      board({ x: db + 0.32, z: zN + e, ry: 0 }, [0, 0, 2], 0.44, 0.11, 1.56, 'hallSign2', cu2);
    }
    // =====================================================================================================
    // CAVES : couloir et six caves en briques, dalle béton, hublots, portes métalliques numérotées
    // (une par lot) avec cadenas, et le contenu de chacune : étagères, cartons, casiers à vin, pneus, valises…
    // =====================================================================================================
    if (o.caves) {
      const c = o.caves, cx0 = c.x0, cx1 = c.x1, cz0 = c.z0, cz1 = c.z1, n = c.n, th = c.t, yC3 = H - 0.02, q0 = { x: 0, z: 0 };
      const cw = (cx1 - cx0) / n, zf = c.zp - th / 2, zk = c.zp + th / 2, zcor = (zk + cz1) / 2, zcell = (cz0 + zf) / 2, HP = Math.PI / 2;
      const WB = [1.0, 1.0, 1.0], PINE = [1.32, 1.17, 0.9], ZN = [0.78, 0.79, 0.81], CARD = [0.4, 0.27, 0.12], GRY = [0.5, 0.51, 0.52];
      const PAL = [[0.04, 0.12, 0.38], [0.42, 0.04, 0.03], [0.04, 0.24, 0.1], [0.6, 0.38, 0.03], [0.12, 0.12, 0.13], [0.7, 0.7, 0.68]];
      let sd = 97; const rnd = () => (sd = (sd * 16807) % 2147483647) / 2147483647, pick = (a) => a[Math.floor(rnd() * a.length) % a.length];
      const cells = Array.from({ length: n }, (_, i) => { const xa = cx0 + cw * i + (i ? th / 2 : 0), xb = cx0 + cw * (i + 1) - (i < n - 1 ? th / 2 : 0), xm = cx0 + cw * (i + 0.5); return { i, xa, xb, da: xm - 0.4, db: xm + 0.4 }; });
      const caveL = [];
      caveL.cave = true;
      for (const x of [cx0 + cw * 0.5, cx0 + cw * 2, cx0 + cw * 3.5, cx0 + cw * 5]) caveL.push([x, yC3 - 0.1, zcor, [cx0 - 0.1, cx1 + 0.1, zf - 0.03, cz1 + 0.2]]);
      for (const k of cells) caveL.push([(k.xa + k.xb) / 2, yC3 - 0.1, zcell, [k.xa - 0.02, k.xb + 0.02, cz0 - 0.1, zk]]);
      zone = 1; ZL = caveL;

      // -------- contenu : chaque objet déclare son emprise (ombre de contact, collision) puis sa construction
      const items = [];
      const add = (q, hx, zl0, zl1, h, fn) => items.push({ q, hx, zl0, zl1, h, fn });
      const aabb = (it) => { const cs = Math.cos(it.q.ry || 0), sn = Math.sin(it.q.ry || 0); let b = [1e9, -1e9, 1e9, -1e9]; for (const [lx, lz] of [[-it.hx, it.zl0], [it.hx, it.zl0], [it.hx, it.zl1], [-it.hx, it.zl1]]) { const x = it.q.x + lx * cs + lz * sn, z = it.q.z - lx * sn + lz * cs; b = [Math.min(b[0], x), Math.max(b[1], x), Math.min(b[2], z), Math.max(b[3], z)]; } return b; };
      const ycyl = (r, h, x, y, z, seg = 16) => { const g = new THREE.CylinderGeometry(r, r, h, seg); g.translate(x, y + h / 2, z); return g; };
      // objet posé sur une tablette : carton scotché, bac plastique à couvercle, pots de peinture
      const thing = (q, x, y, z, w, h, d, kind) => {
        if (kind < 0.5) { place('hallPlastic', bx(w, h, d, x, y + h / 2, z), q, CARD.map((v) => v * (0.82 + rnd() * 0.32)), (px, py) => 0.72 + 0.28 * Math.min(1, (py - y) / 0.12)); place('hallPlastic', bx(w + 0.002, 0.002, 0.05, x, y + h + 0.001, z), q, [0.66, 0.56, 0.4]); place('hallPlastic', bx(0.05, Math.min(0.06, h * 0.4), 0.002, x, y + h - Math.min(0.03, h * 0.2), z + d / 2 + 0.001), q, [0.66, 0.56, 0.4]);
          if (w > 0.3 && h > 0.2) { const lx = x - w * 0.22, ly = y + h * 0.42, zf2 = z + d / 2 + 0.001; place('hallPlastic', bx(0.1, 0.07, 0.001, lx, ly, zf2), q, [0.92, 0.92, 0.9]); for (const [dy2, ww] of [[0.02, 0.07], [0.006, 0.05], [-0.008, 0.06]]) place('hallDark', bx(ww, 0.004, 0.001, lx - (0.08 - ww) / 2, ly + dy2, zf2 + 0.0006), q, [0.5, 0.5, 0.5]); place('hallDark', bx(0.06, 0.012, 0.001, lx, ly - 0.024, zf2 + 0.0006), q, [0.5, 0.5, 0.5]); } }
        else if (kind < 0.78) { const col = pick(PAL); place('hallPlastic', bx(w, h * 0.86, d, x, y + h * 0.43, z), q, [0.62, 0.66, 0.7], (px, py) => 0.7 + 0.3 * Math.min(1, (py - y) / 0.12)); place('hallPlastic', bx(w + 0.014, h * 0.1, d + 0.014, x, y + h * 0.91, z), q, col); for (const s of [-1, 1]) place('hallPlastic', bx(0.02, 0.03, 0.08, x + s * (w / 2 + 0.008), y + h * 0.84, z), q, col); }
        else { const nc = Math.max(1, Math.floor(w / 0.17)), hc = Math.min(h, 0.19); for (let i = 0; i < nc; i++) { const cxx = x - w / 2 + 0.085 + i * 0.17, zz = z + (rnd() - 0.5) * 0.08; place('hallInox', ycyl(0.075, hc, cxx, y, zz, 18), q, [0.82, 0.83, 0.85]); place('hallPlastic', ycyl(0.0757, hc * 0.6, cxx, y + hc * 0.18, zz, 18), q, pick(PAL)); place('hallInox', ycyl(0.078, 0.006, cxx, y + hc, zz, 18), q, [0.6, 0.61, 0.63]); } }
      };
      // étagère en acier galvanisé : quatre montants en cornière, cinq tablettes, chargée
      const shelf = (q, L, D = 0.4, Hh = 1.8) => add(q, L / 2, 0, D, Hh, () => {
        for (const sx of [-1, 1]) for (const z of [0.015, D - 0.015]) place('hallInox', bx(0.03, Hh, 0.03, sx * (L / 2 - 0.015), Hh / 2, z), q, ZN, (x, y) => 0.75 + 0.25 * Math.min(1, y / 0.5));
        const lv = [0.1, 0.52, 0.94, 1.36, Hh - 0.02];
        for (const y of lv) place('hallInox', bx(L - 0.01, 0.03, D - 0.01, 0, y, D / 2), q, [0.68, 0.69, 0.71]);
        lv.forEach((y, li) => { const last = li === lv.length - 1; if (last && rnd() < 0.3) return; let x = -L / 2 + 0.05; const top = last ? 0.3 : lv[li + 1] - y - 0.07;
          while (x < L / 2 - 0.2) { const w = Math.min(0.24 + rnd() * 0.26, L / 2 - 0.04 - x); if (w < 0.15) break; const hh = Math.min(top, 0.16 + rnd() * 0.22), d = D - 0.06 - rnd() * 0.08;
            thing(q, x + w / 2, y + 0.015, D / 2 + (rnd() - 0.5) * 0.02, w, hh, d, rnd()); x += w + 0.02 + rnd() * 0.06; if (rnd() < 0.14) x += 0.22; } });
      });
      // pile de cartons de déménagement au sol
      const stack = (q, nb) => add(q, 0.33, -0.25, 0.25, nb * 0.36, () => { let y = 0.006;
        for (let i = 0; i < nb; i++) { const w = 0.5 + rnd() * 0.1, h = 0.3 + rnd() * 0.08, d = 0.38 + rnd() * 0.06, rr = (rnd() - 0.5) * 0.3, dx = (rnd() - 0.5) * 0.05, col = CARD.map((v) => v * (0.85 + rnd() * 0.3));
          const put2 = (mk, g, t, ao) => { g.rotateY(rr); g.translate(dx, 0, 0); place(mk, g, q, t, ao); }, y0 = y;
          put2('hallPlastic', bx(w, h, d, 0, y + h / 2, 0), col, (px, py) => 0.7 + 0.3 * Math.min(1, (py - y0) / 0.15)); put2('hallPlastic', bx(w + 0.002, 0.002, 0.05, 0, y + h + 0.001, 0), [0.66, 0.56, 0.4]); put2('hallPlastic', bx(0.05, h * 0.35, d + 0.002, 0, y + h * 0.83, 0), [0.66, 0.56, 0.4]);
          put2('hallPlastic', bx(0.16, 0.1, 0.002, w * 0.18, y + h * 0.5, d / 2 + 0.001), [0.9, 0.9, 0.88]); y += h + 0.002; } });
      // bouteille de vin (bordelaise) : verre sombre brillant, piqûre, épaule, bague ; capsule d'étain sur le col
      const BPR = [[0.0005, 0.012], [0.012, 0.006], [0.03, 0], [0.0365, 0.004], [0.0375, 0.012], [0.0375, 0.185], [0.036, 0.2], [0.03, 0.218], [0.021, 0.235], [0.0155, 0.25], [0.0145, 0.262], [0.0145, 0.292], [0.0162, 0.294], [0.0162, 0.3], [0.0005, 0.3]].map(([a2, b2]) => new THREE.Vector2(a2, b2));
      const CPR = [[0.0152, 0.252], [0.0152, 0.292], [0.0171, 0.294], [0.0171, 0.3012], [0.0005, 0.3012]].map(([a2, b2]) => new THREE.Vector2(a2, b2));
      const CAPS = [[0.16, 0.008, 0.012], [0.012, 0.012, 0.015], [0.26, 0.17, 0.035], [0.09, 0.006, 0.03], [0.16, 0.008, 0.012], [0.012, 0.012, 0.015]];
      // caisse de vin en bois : planches de 8 mm clouées, deux planches par côté, poignées défoncées dans les bouts, couvercle, marquage au fer
      const crate = (q, y, rr, dz, tn) => { const w = 0.5, h = 0.18, d = 0.33, t = 0.008, P2 = (mk, g, tt) => { g.rotateY(rr); g.translate(0, 0, dz); place(mk, g, q, tt); }, dk = tn.map((v) => v * 0.86);
        for (const sz of [-1, 1]) { for (const [ya, hh, tt] of [[0, 0.087, tn], [0.091, 0.089, tn.map((v) => v * 0.94)]]) P2('hallOak', bx(w, hh, t, 0, y + ya + hh / 2, sz * (d / 2 - t / 2)), tt);
          P2('hallDark', bx(w - 0.004, 0.006, 0.002, 0, y + 0.089, sz * (d / 2 - t / 2 - 0.002)), [0.25, 0.2, 0.15]);
          for (const sx of [-1, 1]) for (const yn of [0.025, 0.065, 0.115, 0.155]) P2('hallDark', bx(0.004, 0.004, 0.001, sx * (w / 2 - 0.006), y + yn, sz * (d / 2 + 0.0003)), [1.4, 1.4, 1.4]);
          P2('hallOak', bx(0.17, 0.011, 0.0006, 0.0, y + 0.062, sz * (d / 2 + 0.0002)), [0.42, 0.26, 0.14]); P2('hallOak', bx(0.1, 0.007, 0.0006, 0.0, y + 0.044, sz * (d / 2 + 0.0002)), [0.42, 0.26, 0.14]);
          for (const [sx, ww] of [[-1, 0.03], [1, 0.03]]) P2('hallOak', bx(ww, 0.003, 0.0006, sx * 0.11, y + 0.062, sz * (d / 2 + 0.0002)), [0.42, 0.26, 0.14]); }
        for (const sx of [-1, 1]) { P2('hallOak', bx(t, h, d - 2 * t, sx * (w / 2 - t / 2), y + h / 2, 0), dk); P2('hallDark', bx(0.0012, 0.024, 0.09, sx * (w / 2 + 0.0001), y + h * 0.66, 0), [0.35, 0.25, 0.18]); }
        P2('hallOak', bx(w - 2 * t, 0.006, d - 2 * t, 0, y + 0.003, 0), dk); P2('hallOak', bx(w + 0.002, 0.007, d + 0.002, 0, y + h + 0.0035, 0), tn.map((v) => v * 1.04));
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) P2('hallDark', bx(0.004, 0.001, 0.004, sx * (w / 2 - 0.02), y + h + 0.0072, sz * (d / 2 - 0.006)), [1.4, 1.4, 1.4]); };
      // casier à bouteilles en fil d'acier laqué noir : deux échelles, deux lisses par rang, picots entre les bouteilles couchées goulot vers l'avant ;
      // tablette en bois et caisse de vin posées dessus
      const rack = (q, cols, rows) => { const Wd = cols * 0.1 + 0.04, Hh = rows * 0.1 + 0.06, BK = [1.25, 1.25, 1.25];
        add(q, Wd / 2, 0, 0.34, Hh + 0.22, () => {
          const rod = (r, len, x, y, z, ax) => { const g = new THREE.CylinderGeometry(r, r, len, 8); if (ax === 'x') g.rotateZ(HP); if (ax === 'z') g.rotateX(HP); g.translate(x, y, z); place('hallDark', g, q, BK); };
          for (const sx of [-1, 1]) { for (const z of [0.05, 0.19]) { rod(0.006, Hh, sx * (Wd / 2 - 0.006), Hh / 2, z); const g = new THREE.CylinderGeometry(0.009, 0.009, 0.008, 8); g.translate(sx * (Wd / 2 - 0.006), 0.004, z); place('hallRubber', g, q, [0.06, 0.06, 0.06]); }
            for (const y of [0.03, Hh / 2, Hh - 0.006]) rod(0.005, 0.14, sx * (Wd / 2 - 0.006), y, 0.12, 'z'); }
          for (let r = 0; r < rows; r++) { const y0 = 0.045 + r * 0.1; for (const z of [0.05, 0.19]) rod(0.004, Wd - 0.012, 0, y0, z, 'x');
            for (let ci = 0; ci <= cols; ci++) rod(0.003, 0.03, -Wd / 2 + 0.02 + ci * 0.1, y0 + 0.015, 0.19);
            for (let ci = 0; ci < cols; ci++) { if (rnd() > 0.8) continue; const x = -Wd / 2 + 0.07 + ci * 0.1 + (rnd() - 0.5) * 0.008, yc = y0 + 0.004 + 0.0375, red = rnd() < 0.72, zb = 0.012 + rnd() * 0.012;
              const g = new THREE.LatheGeometry(BPR, 16); g.rotateX(HP); g.translate(x, yc, zb); place('hallLacquer', g, q, red ? [0.005, 0.011, 0.006] : [0.022, 0.03, 0.009]);
              const cg = new THREE.LatheGeometry(CPR, 14); cg.rotateX(HP); cg.translate(x, yc, zb); place('hallLacquer', cg, q, pick(CAPS)); } }
          place('hallOak', bx(Wd + 0.01, 0.018, 0.33, 0, Hh + 0.009, 0.17), q, [1.1, 0.98, 0.76]);
          crate(q, Hh + 0.018, (rnd() - 0.5) * 0.08, 0.172, [1.28, 1.14, 0.9]);
        }); };
      // quatre pneus sur jantes, empilés
      const tyres = (q) => add(q, 0.33, -0.33, 0.33, 0.84, () => { for (let i = 0; i < 4; i++) { const dx = (rnd() - 0.5) * 0.04, dz = (rnd() - 0.5) * 0.04, y = 0.105 + i * 0.204;
        const g = new THREE.TorusGeometry(0.215, 0.1, 10, 30); g.rotateX(HP); g.translate(dx, y, dz); place('hallRubber', g, q, [0.085, 0.085, 0.09], (px, py) => 0.75 + 0.25 * Math.min(1, py / 0.3));
        place('hallInox', ycyl(0.135, 0.15, dx, y - 0.075, dz, 20), q, [0.5, 0.51, 0.53]); place('hallDark', ycyl(0.04, 0.156, dx, y - 0.078, dz, 12), q, [1.2, 1.2, 1.2]); } });
      // valise rigide à roulettes
      const suitcase = (q, w, h, d, col) => add(q, w / 2, -d / 2, d / 2, h + 0.06, () => {
        place('hallPlastic', bx(w, h, d, 0, 0.05 + h / 2, 0), q, col, (x, y) => 0.75 + 0.25 * Math.min(1, y / 0.25)); for (let i = 1; i < 5; i++) place('hallPlastic', bx(0.012, h - 0.1, d + 0.006, -w / 2 + i * w / 5, 0.05 + h / 2, 0), q, col.map((v) => v * 0.6));
        place('hallDark', bx(0.16, 0.022, 0.03, 0, 0.05 + h + 0.011, 0), q, [1, 1, 1]); place('hallInox', bx(0.004, h * 0.9, d + 0.008, 0, 0.05 + h / 2, 0), q, [0.5, 0.5, 0.52]);
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) place('hallDark', ycyl(0.022, 0.05, sx * (w / 2 - 0.04), 0.004, sz * (d / 2 - 0.03), 10), q, [1, 1, 1]); });
      // paire de skis et bâtons appuyés contre le mur
      const skis = (q, col) => add(q, 0.16, 0, 0.3, 1.7, () => { const lean = (g, a, zb) => { g.rotateX(-a); g.translate(0, 0, zb); return g; };
        for (const s of [-1, 1]) { place('hallLacquer', lean(bx(0.085, 1.66, 0.012, s * 0.05, 0.83, 0), 0.13, 0.24 + s * 0.012), q, col); place('hallDark', lean(bx(0.07, 0.3, 0.03, s * 0.05, 0.8, 0.02), 0.13, 0.24 + s * 0.012), q, [1.2, 1.2, 1.2]);
          const pg = new THREE.CylinderGeometry(0.007, 0.007, 1.22, 8); pg.translate(0.16 + s * 0.02, 0.61, 0); place('hallInox', lean(pg, 0.16, 0.22), q, [0.8, 0.8, 0.82]);
          const gp = new THREE.CylinderGeometry(0.013, 0.013, 0.13, 8); gp.translate(0.16 + s * 0.02, 1.16, 0); place('hallDark', lean(gp, 0.16, 0.22), q, [1, 1, 1]); } });
      // escabeau aluminium appuyé
      const ladder = (q) => add(q, 0.24, 0, 0.45, 1.9, () => { const lean = (g) => { g.rotateX(-0.2); g.translate(0, 0, 0.4); return g; };
        for (const s of [-1, 1]) place('hallInox', lean(bx(0.025, 1.9, 0.06, s * 0.2, 0.95, 0)), q, [0.9, 0.9, 0.92]); for (let i = 0; i < 6; i++) place('hallInox', lean(bx(0.4, 0.025, 0.05, 0, 0.28 + i * 0.28, 0)), q, [0.8, 0.8, 0.82]);
        for (const s of [-1, 1]) place('hallDark', lean(bx(0.03, 0.03, 0.065, s * 0.2, 0.015, 0)), q, [1, 1, 1]); });
      // caisses de vin en bois empilées
      const crates = (q, nb) => add(q, 0.27, -0.18, 0.18, nb * 0.19, () => { for (let i = 0; i < nb; i++) crate(q, 0.006 + i * 0.188, (rnd() - 0.5) * 0.12, 0, [1.28 - rnd() * 0.15, 1.14, 0.9]); });
      // pack de six bouteilles d'eau 1,5 L : corps nervuré, étiquette, bouchon, poignée du pack
      const WPR = [[0.0005, 0.005], [0.03, 0], [0.042, 0.006], [0.044, 0.02], [0.044, 0.05], [0.0412, 0.055], [0.044, 0.06], [0.044, 0.09], [0.0412, 0.095], [0.044, 0.1], [0.044, 0.2], [0.0412, 0.205], [0.044, 0.21], [0.044, 0.225], [0.037, 0.255], [0.021, 0.284], [0.0135, 0.295], [0.0135, 0.308]].map(([a2, b2]) => new THREE.Vector2(a2, b2));
      const water = (q) => add(q, 0.15, -0.1, 0.1, 0.34, () => { for (let i = 0; i < 3; i++) for (let j = 0; j < 2; j++) { const x = (i - 1) * 0.09, z = (j - 0.5) * 0.09;
          const g = new THREE.LatheGeometry(WPR, 18); g.translate(x, 0.006, z); place('hallPaint', g, q, [0.62, 0.76, 0.88], (px, py) => 0.8 + 0.2 * Math.min(1, py / 0.15));
          const lb = new THREE.CylinderGeometry(0.0446, 0.0446, 0.088, 18, 1, true); lb.translate(x, 0.156, z); place('hallPlastic', lb, q, [0.1, 0.32, 0.72]);
          const l2 = new THREE.CylinderGeometry(0.0449, 0.0449, 0.02, 18, 1, true); l2.translate(x, 0.166, z); place('hallPlastic', l2, q, [0.9, 0.92, 0.95]);
          place('hallPlastic', ycyl(0.0155, 0.018, x, 0.31, z, 14), q, [0.08, 0.25, 0.65]); place('hallPlastic', ycyl(0.0165, 0.004, x, 0.306, z, 14), q, [0.08, 0.25, 0.65]); }
        place('hallPlastic', bx(0.21, 0.0015, 0.028, 0, 0.3345, 0), q, [0.75, 0.82, 0.9]); for (const sx of [-1, 1]) place('hallPlastic', bx(0.0015, 0.05, 0.028, sx * 0.105, 0.31, 0), q, [0.75, 0.82, 0.9]); });

      { const [k0, k1, k2, k3, k4, k5] = cells, E = (k, zc) => ({ x: k.xb - 0.012, z: zc, ry: -HP }), Wq = (k, zc) => ({ x: k.xa + 0.012, z: zc, ry: HP });
        shelf(E(k0, cz0 + 0.82), 1.5); tyres({ x: k0.xa + 0.4, z: cz0 + 0.4 }); stack({ x: k0.xa + 0.42, z: cz0 + 1.3, ry: 0.1 }, 2);
        shelf(Wq(k1, cz0 + 0.82), 1.5); rack({ x: k1.xb - 0.5, z: cz0 + 0.012 }, 7, 8); crates({ x: k1.xb - 0.24, z: zf - 0.45, ry: -HP }, 3); water({ x: k1.xb - 0.2, z: cz0 + 0.55 });
        shelf(E(k2, cz0 + 0.86), 1.6); skis(Wq(k2, cz0 + 0.75), [0.75, 0.08, 0.08]); suitcase({ x: k2.xa + 0.7, z: cz0 + 0.18 }, 0.46, 0.7, 0.27, [0.1, 0.16, 0.3]); suitcase({ x: k2.xa + 1.18, z: cz0 + 0.2, ry: 0.12 }, 0.38, 0.55, 0.23, [0.5, 0.08, 0.1]); stack({ x: k2.xa + 0.4, z: zf - 0.45, ry: -0.08 }, 3);
        shelf(Wq(k3, cz0 + 0.86), 1.6); ladder(E(k3, cz0 + 0.55)); stack({ x: k3.xb - 0.42, z: cz0 + 1.45, ry: 0.06 }, 2); water({ x: k3.xa + 0.75, z: cz0 + 0.18 }); water({ x: k3.xa + 1.08, z: cz0 + 0.16, ry: 0.1 });
        rack({ x: k4.xa + 0.5, z: cz0 + 0.012 }, 6, 9); shelf(E(k4, cz0 + 0.76), 1.4); suitcase({ x: k4.xa + 1.12, z: cz0 + 0.19 }, 0.42, 0.64, 0.25, [0.32, 0.33, 0.35]); crates({ x: k4.xa + 0.24, z: cz0 + 1.0, ry: HP }, 2);
        shelf(Wq(k5, cz0 + 0.86), 1.6); tyres({ x: k5.xb - 0.42, z: cz0 + 0.42 }); stack({ x: k5.xb - 0.42, z: cz0 + 1.32, ry: -0.12 }, 3); suitcase({ x: k5.xb - 1.0, z: cz0 + 0.19, ry: -0.06 }, 0.44, 0.66, 0.26, [0.08, 0.3, 0.2]); }
      for (const it of items) { const b = aabb(it); occl.push([b[0], b[1], b[2], b[3], 0.42, 0.14]); P.furniture.push({ kind: 'meuble', min: [b[0], fy, b[2]], max: [b[1], fy + Math.min(it.h, 2.2), b[3]] }); }

      // -------- sol, plafond brut, murs en briques (soupiraux et portes réservés)
      P.planToo(true);   // visible aussi en vue de dessus
      pane('hallConc', [cx0, 0.006, cz1], [cx1 - cx0, 0, 0], [0, 0, cz0 - cz1], [0, 1, 0], W, [], 0.16);
      P.planToo(false);
      pane('hallCeil', [cx0, yC3, cz1], [cx1 - cx0, 0, 0], [0, 0, cz0 - cz1], [0, -1, 0], [0.86, 0.86, 0.84], [], 0.2);
      const skin = (O, U, N, holes = []) => pane('hallBlock', O, U, [0, H, 0], N, WB, holes, 0.2);
      const wy = c.winY;
      wallAO = true;
      skin([cx1, 0, cz1 - e], [cx0 - cx1, 0, 0], [0, 0, -1], [[cx1 - c.door[1] - 0.075, cx1 - c.door[0] + 0.075, 0, c.doorH + 0.075]]);
      skin([cx0, 0, zk + e], [cx1 - cx0, 0, 0], [0, 0, 1], cells.map((k) => [k.da - cx0, k.db - cx0, 0, dH]));
      skin([cx0 + e, 0, cz1], [0, 0, zk - cz1], [1, 0, 0]);   // la fenêtre à cheval sur la cloison ne laisse ici qu'une fente de 15 cm : bouchée
      skin([cx1 - e, 0, zk], [0, 0, cz1 - zk], [-1, 0, 0]);
      for (const k of cells) {
        skin([k.xa, 0, cz0 + e], [k.xb - k.xa, 0, 0], [0, 0, 1], c.winN.filter(([a, b2]) => Math.min(b2, k.xb) - Math.max(a, k.xa) > 0.2).map(([a, b2]) => [Math.max(a, k.xa) - k.xa, Math.min(b2, k.xb) - k.xa, wy[0], wy[1]]));
        skin([k.xb, 0, zf - e], [k.xa - k.xb, 0, 0], [0, 0, -1], [[k.xb - k.db, k.xb - k.da, 0, dH]]);
        skin([k.xa + e, 0, zf], [0, 0, cz0 - zf], [1, 0, 0], k.i === 0 ? c.winW.map(([za, zb]) => [zf - zb, zf - za, wy[0], wy[1]]) : []);
        skin([k.xb - e, 0, cz0], [0, 0, zf - cz0], [-1, 0, 0]);
      }
      wallAO = false;

      // -------- hublots, tube d'alimentation, interrupteur, collecteur PVC sous plafond dans le couloir
      // hublot de cave : socle en fonte d'alu, vasque en verre opale allumée, grille de protection en fil d'acier, presse-étoupe
      for (const L of caveL) { const x = L[0], z = L[2], AL = [0.42, 0.43, 0.45], yb = yC3 - 0.045;
        cyl('hallInox', 0.105, 0.045, x, yC3 - 0.0225, z, AL, 28); cyl('hallInox', 0.112, 0.012, x, yb + 0.002, z, AL.map((v) => v * 0.85), 28);
        cyl('hallInox', 0.014, 0.03, x, yC3 - 0.022, z + 0.118, AL, 10, 'z');
        const g = new THREE.SphereGeometry(0.088, 24, 10, 0, Math.PI * 2, HP, HP); g.scale(1, 0.8, 1); g.translate(x, fy + yb, z);
        P.push('hallPlastic', g, { tint: [5.2, 4.8, 4.0] });
        for (const a of [0, HP]) { const t = new THREE.TorusGeometry(0.094, 0.0028, 6, 22, Math.PI); t.rotateX(Math.PI); t.scale(1, 0.82, 1); t.rotateY(a); t.translate(x, fy + yb, z); P.push('hallInox', t, { tint: [0.22, 0.22, 0.23] }); }
        { const t = new THREE.TorusGeometry(0.081, 0.0028, 6, 28); t.rotateX(HP); t.translate(x, fy + yb - 0.038, z); P.push('hallInox', t, { tint: [0.22, 0.22, 0.23] }); } }
      { const xa = caveL[0][0], xb = caveL[3][0], zt = zcor + 0.13, xs = c.door[1] + 0.2; cyl('hallPlastic', 0.0095, xb - Math.min(xa, xs), (xb + Math.min(xa, xs)) / 2, yC3 - 0.012, zt, GRY, 10, 'x');
        for (let i = 0; i < 4; i++) cyl('hallPlastic', 0.0095, 0.13, caveL[i][0], yC3 - 0.012, zcor + 0.065, GRY, 10, 'z');
        cyl('hallPlastic', 0.0095, cz1 - e - 0.016 - zt, xs, yC3 - 0.012, (cz1 - e - 0.016 + zt) / 2, GRY, 10, 'z'); cyl('hallPlastic', 0.0095, yC3 - 1.16, xs, (yC3 + 1.16) / 2, cz1 - e - 0.016, GRY, 10);
        box('hallPlastic', xs - 0.04, xs + 0.04, 1.08, 1.16, cz1 - e - 0.03, cz1 - e, W, 1); box('hallPlastic', xs - 0.022, xs + 0.022, 1.097, 1.143, cz1 - e - 0.034, cz1 - e - 0.03, [0.9, 0.9, 0.9], 1);
        // collecteur d'eaux usées PVC Ø100 : tubes de 2 m emboîtés (manchons à lèvre), coude qui remonte dans la dalle, tampon de visite,
        // colliers acier à garniture caoutchouc pendus par tige filetée ; eau froide en cuivre et eau chaude sous manchon isolant, sur colliers muraux
        const py = yC3 - 0.2, pz = zk + 0.13, PVC = [0.4, 0.41, 0.43], PVD = [0.33, 0.34, 0.36], xe = cx0 + 0.36, R = 0.09;
        cyl('hallLacquer', 0.05, cx1 - 0.004 - xe, (xe + cx1 - 0.004) / 2, py, pz, PVC, 28, 'x');
        { const g = new THREE.TorusGeometry(R, 0.05, 20, 14, HP); g.rotateZ(Math.PI); g.translate(xe, py + R, pz); place('hallLacquer', g, q0, PVC); }
        cyl('hallLacquer', 0.05, yC3 - py - R, xe - R, (yC3 + py + R) / 2, pz, PVC, 28); cyl('hallLacquer', 0.058, 0.05, xe - R, yC3 - 0.025, pz, PVD, 28);
        cyl('hallLacquer', 0.0575, 0.07, xe + 0.035, py, pz, PVD, 28, 'x'); cyl('hallLacquer', 0.061, 0.012, xe + 0.076, py, pz, PVD, 28, 'x');
        for (let x = xe + 2.0; x < cx1 - 0.5; x += 2.0) { cyl('hallLacquer', 0.0575, 0.1, x, py, pz, PVD, 28, 'x'); cyl('hallLacquer', 0.061, 0.012, x + 0.056, py, pz, PVD, 28, 'x'); cyl('hallLacquer', 0.0585, 0.004, x - 0.03, py, pz, [0.2, 0.2, 0.21], 28, 'x'); }
        cyl('hallLacquer', 0.075, 0.012, cx1 - e - 0.006, py, pz, PVD, 28, 'x');                                                          // rosace à la traversée du mur
        { const xt = xe + 3.1; cyl('hallLacquer', 0.0575, 0.16, xt, py, pz, PVD, 28, 'x'); cyl('hallLacquer', 0.05, 0.075, xt, py, pz + 0.07, PVD, 28, 'z'); cyl('hallLacquer', 0.057, 0.022, xt, py, pz + 0.115, PVC, 28, 'z');
          box('hallLacquer', xt - 0.03, xt + 0.03, py - 0.008, py + 0.008, pz + 0.126, pz + 0.136, PVC, 1); }
        for (let x = xe + 0.75; x < cx1 - 0.2; x += 1.5) { cyl('hallRubber', 0.0518, 0.034, x, py, pz, [0.07, 0.07, 0.07], 28, 'x'); cyl('hallInox', 0.0535, 0.024, x, py, pz, [0.95, 0.96, 0.97], 28, 'x');
          box('hallInox', x - 0.012, x + 0.012, py + 0.05, py + 0.072, pz - 0.012, pz + 0.012, [0.8, 0.8, 0.82], 1); for (const s of [-1, 1]) box('hallInox', x - 0.012, x + 0.012, py - 0.008, py + 0.008, pz + s * 0.054, pz + s * 0.068, [0.8, 0.8, 0.82], 1);
          cyl('hallInox', 0.004, yC3 - py - 0.07, x, (yC3 + py + 0.07) / 2, pz, [0.7, 0.7, 0.72], 8); cyl('hallInox', 0.022, 0.004, x, yC3 - 0.002, pz, [0.75, 0.75, 0.77], 14); cyl('hallInox', 0.008, 0.008, x, yC3 - 0.008, pz, [0.6, 0.6, 0.62], 6); }
        { const zc = zk + e + 0.028, yh = dH + 0.2, yc = dH + 0.13, CU = [0.95, 0.5, 0.3], xa2 = cx0 + 0.05, xb2 = cx1 - 0.004;
          cyl('hallInox', 0.008, xb2 - xa2, (xa2 + xb2) / 2, yc, zc, CU, 12, 'x'); cyl('hallRubber', 0.019, xb2 - xa2, (xa2 + xb2) / 2, yh, zc, [0.1, 0.1, 0.105], 16, 'x');
          for (let x = xa2 + 1.2; x < xb2; x += 2.4) { cyl('hallInox', 0.0095, 0.03, x, yc, zc, CU.map((v) => v * 0.8), 12, 'x'); cyl('hallPlastic', 0.0195, 0.03, x + 0.6, yh, zc, [0.75, 0.75, 0.75], 16, 'x'); }
          for (let x = xa2 + 0.4; x < xb2; x += 0.9) for (const y of [yc, yh]) { const r = y === yc ? 0.011 : 0.022; cyl('hallInox', r, 0.014, x, y, zc, [0.85, 0.85, 0.87], 14, 'x'); box('hallInox', x - 0.007, x + 0.007, y - 0.005, y + 0.005, zk + e, zc - r + 0.003, [0.8, 0.8, 0.82], 1); }
          // vanne quart de tour sur l'eau froide, à côté de l'entrée
          const xv = c.door[1] + 0.6; cyl('hallBrass', 0.0125, 0.055, xv, yc, zc, [1, 1, 1], 12, 'x'); cyl('hallBrass', 0.007, 0.02, xv, yc, zc + 0.02, [1, 1, 1], 8, 'z'); box('hallPlastic', xv - 0.01, xv + 0.075, yc - 0.004, yc + 0.004, zc + 0.03, zc + 0.045, [0.75, 0.06, 0.05], 1);
          for (const [x, y, col] of [[xv + 0.5, yc, null]]) { cyl('hallPlastic', 0.0085, 0.05, x, y, zc, [0.1, 0.35, 0.75], 12, 'x'); }
          cyl('hallPlastic', 0.0195, 0.05, xv + 0.5, yh, zc, [0.75, 0.1, 0.08], 16, 'x'); } }

      // -------- portes de cave métalliques : huisserie acier laquée anthracite, vantail tôle pliée gris clair à panneau embouti,
      // grilles de ventilation à lames haute et basse, béquille inox sur rosace, cylindre, paumelles, plaque gravée au numéro du lot
      const lot = (i) => cellUV(i % 4, Math.floor(i / 4));
      for (const k of cells) { const ang = k.i === 1 ? 1.66 : k.i === 4 ? 0.5 : 0, jw = 0.036, w = 0.8 - 2 * jw - 0.006, hL = dH - jw - 0.012, y0 = 0.008, tk = 0.04, q = { x: k.da + jw + 0.003, z: zk - tk + 0.004, ry: ang };
        const FR = [0.085, 0.09, 0.098], LQ = [0.55, 0.57, 0.56], IX = [1, 1, 1], zA = zf - 0.012, zB = zk + 0.012;
        // huisserie enveloppante + feuillure côté cave
        box('hallLacquer', k.da, k.da + jw, 0, dH, zA, zB, FR); box('hallLacquer', k.db - jw, k.db, 0, dH, zA, zB, FR); box('hallLacquer', k.da, k.db, dH - jw, dH, zA, zB, FR, 1);
        box('hallLacquer', k.da + jw, k.da + jw + 0.014, 0, dH - jw, zA, zk - tk + 0.002, FR); box('hallLacquer', k.db - jw - 0.014, k.db - jw, 0, dH - jw, zA, zk - tk + 0.002, FR); box('hallLacquer', k.da + jw, k.db - jw, dH - jw - 0.014, dH - jw, zA, zk - tk + 0.002, FR, 1);
        box('hallInox', k.db - jw - 0.0015, k.db - jw, 0.92, 1.12, zk - tk + 0.006, zk - 0.004, IX);                                   // gâche
        // vantail : âme, parements emboutis sur les deux faces
        const ao = (x, y) => 0.82 + 0.18 * Math.min(1, y / 0.5);
        place('hallLacquer', bx(w, hL, tk, w / 2, y0 + hL / 2, tk / 2), q, LQ.map((v) => v * 0.9), ao);
        for (const [zz, s] of [[tk + 0.0012, 1], [-0.0012, -1]]) { place('hallLacquer', bx(w - 0.11, hL - 0.11, 0.0024, w / 2, y0 + hL / 2, zz), q, LQ, ao);
          // grilles de ventilation : cadre, fond sombre, lames inclinées
          for (const yg of [0.3, hL - 0.26]) { const gw = 0.38, gh = 0.15, zc2 = zz + s * 0.002;
            place('hallDark', bx(gw, gh, 0.002, w / 2, yg, zc2), q, [0.25, 0.25, 0.25]);
            for (const [a2, b2, c2, d2] of [[gw + 0.03, 0.016, 0, gh / 2 + 0.008], [gw + 0.03, 0.016, 0, -gh / 2 - 0.008], [0.016, gh, gw / 2 + 0.007, 0], [0.016, gh, -gw / 2 - 0.007, 0]]) place('hallLacquer', bx(a2, b2, 0.006, w / 2 + c2, yg + d2, zc2 + s * 0.002), q, LQ.map((v) => v * 0.95));
            for (let i = 0; i < 7; i++) { const g = new THREE.BoxGeometry(gw, 0.02, 0.003); g.rotateX(s * 0.75); g.translate(w / 2, yg - gh / 2 + 0.012 + i * (gh - 0.024) / 6, zc2 + s * 0.006); place('hallLacquer', g, q, LQ.map((v) => v * (0.8 + 0.25 * i / 6))); } }
          // béquille sur rosace, cylindre
          { const hx = w - 0.07, hy = 1.03, zr = zz + s * 0.001; const ros = new THREE.CylinderGeometry(0.026, 0.026, 0.008, 22); ros.rotateX(HP); ros.translate(hx, hy, zr + s * 0.004); place('hallInox', ros, q, IX);
            const nk = new THREE.CylinderGeometry(0.009, 0.009, 0.05, 12); nk.rotateX(HP); nk.translate(hx, hy, zr + s * 0.03); place('hallInox', nk, q, IX);
            const lv = new THREE.CylinderGeometry(0.009, 0.009, 0.125, 12); lv.rotateZ(HP); lv.translate(hx - 0.0535, hy, zr + s * 0.052); place('hallInox', lv, q, IX);
            const sp = new THREE.SphereGeometry(0.009, 10, 8); sp.translate(hx, hy, zr + s * 0.052); place('hallInox', sp, q, IX); const sp2 = new THREE.SphereGeometry(0.009, 10, 8); sp2.translate(hx - 0.116, hy, zr + s * 0.052); place('hallInox', sp2, q, IX);
            const r2 = new THREE.CylinderGeometry(0.022, 0.022, 0.007, 20); r2.rotateX(HP); r2.translate(hx, hy - 0.09, zr + s * 0.0035); place('hallInox', r2, q, IX);
            const cy = new THREE.CylinderGeometry(0.0085, 0.0085, 0.012, 12); cy.rotateX(HP); cy.translate(hx, hy - 0.086, zr + s * 0.008); place('hallBrass', cy, q, IX); place('hallBrass', bx(0.009, 0.014, 0.012, hx, hy - 0.098, zr + s * 0.008), q, IX);
            place('hallDark', bx(0.002, 0.008, 0.002, hx, hy - 0.086, zr + s * 0.0146), q, [0.3, 0.3, 0.3]); } }
        // têtière et pêne sur le chant libre, paumelles côté cave
        place('hallInox', bx(0.0015, 0.22, 0.024, w + 0.0008, 1.02, tk / 2), q, IX);
        for (const y of [0.24, 1.0, hL - 0.2]) { const g = new THREE.CylinderGeometry(0.0085, 0.0085, 0.11, 12); g.translate(-0.004, y, -0.007); place('hallLacquer', g, q, FR); for (const dy of [-0.058, 0.058]) { const c2 = new THREE.CylinderGeometry(0.0095, 0.0095, 0.006, 12); c2.translate(-0.004, y + dy, -0.007); place('hallInox', c2, q, IX); } }
        // plaque gravée au numéro du lot : support inox vissé, étiquette
        place('hallInox', bx(0.17, 0.085, 0.002, w / 2, 1.55, tk + 0.0034), q, [0.9, 0.9, 0.9]);
        for (const sx of [-1, 1]) { const g = new THREE.CylinderGeometry(0.004, 0.004, 0.002, 8); g.rotateX(HP); g.translate(w / 2 + sx * 0.076, 1.55, tk + 0.0052); place('hallInox', g, q, [0.5, 0.5, 0.5]); }
        { const g = new THREE.PlaneGeometry(0.135, 0.0675), uv = g.attributes.uv, cu = lot(k.i); for (let i = 0; i < uv.count; i++) uv.setXY(i, cu[0] + (cu[1] - cu[0]) * uv.getX(i), cu[2] + (cu[3] - cu[2]) * uv.getY(i)); g.translate(w / 2, 1.55, tk + 0.0048); place('hallSign', g, q, W, undefined, true); }
        if (!ang) P.colliders.push({ a: [k.da, c.zp], b: [k.db, c.zp] });
        else { const tx = q.x + w * Math.cos(ang), tz = q.z - w * Math.sin(ang); P.colliders.push({ a: [q.x, q.z], b: [tx, tz] }); }
      }

      // -------- porte d'entrée des caves (depuis le local vélos) : huisserie acier enveloppante, vantail tôle à panneau embouti, plinthes inox,
      // béquilles, cylindre, ferme-porte, seuil inox ; ouverte et rabattue contre le mur du couloir sur son butoir pour laisser le passage
      { const [ea, eb] = c.door, eh = c.doorH, zb = cz1 + 0.15, zA = cz1 - 0.022, zB = zb + 0.022, FR = [0.085, 0.09, 0.098], LQ = [0.55, 0.57, 0.56], IX = [1, 1, 1], fw = 0.085, lin = 0.03;
        caveL.push([(ea + eb) / 2, yC3 - 0.1, zb + 0.9, [ea - 0.3, eb + 0.3, cz1 + 0.1, zb + 0.3]]);                                    // lumière du local vélos sur la face côté vélos
        for (const [za, zc2] of [[zA, cz1 - e], [zb + e, zB]]) { box('hallLacquer', ea - fw, ea + lin, 0, eh + fw, za, zc2, FR); box('hallLacquer', eb - lin, eb + fw, 0, eh + fw, za, zc2, FR); box('hallLacquer', ea + lin, eb - lin, eh - lin, eh + fw, za, zc2, FR, 1); }
        box('hallLacquer', ea, ea + lin, 0, eh, cz1 - e, zb + e, FR); box('hallLacquer', eb - lin, eb, 0, eh, cz1 - e, zb + e, FR); box('hallLacquer', ea + lin, eb - lin, eh - lin, eh, cz1 - e, zb + e, FR, 1);
        box('hallLacquer', ea + lin, ea + lin + 0.014, 0, eh - lin, cz1 + 0.03, zb + e, FR); box('hallLacquer', eb - lin - 0.014, eb - lin, 0, eh - lin, cz1 + 0.03, zb + e, FR); box('hallLacquer', ea + lin, eb - lin, eh - lin - 0.014, eh - lin, cz1 + 0.03, zb + e, FR, 1);   // feuillure
        box('hallInox', eb - lin - 0.0015, eb - lin, 0.92, 1.12, cz1 - 0.012, cz1 + 0.024, IX);                                          // gâche
        box('hallInox', ea + lin, eb - lin, 0, 0.007, zA + 0.01, zB - 0.01, [0.8, 0.8, 0.82], 1);                                         // seuil
        const w = eb - ea - 2 * lin - 0.008, hL = eh - lin - 0.014, y0 = 0.01, tk = 0.042, ang = 2.9, q = { x: ea + lin + 0.004, z: cz1 - 0.03, ry: ang }, ao = (x, y) => 0.82 + 0.18 * Math.min(1, y / 0.5);
        place('hallLacquer', bx(w, hL, tk, w / 2, y0 + hL / 2, tk / 2), q, LQ.map((v) => v * 0.9), ao);
        for (const [zz, s] of [[tk + 0.0012, 1], [-0.0012, -1]]) { place('hallLacquer', bx(w - 0.12, hL - 0.44, 0.0024, w / 2, y0 + 0.3 + (hL - 0.44) / 2, zz), q, LQ, ao);
          place('hallInox', bx(w - 0.012, 0.22, 0.0016, w / 2, y0 + 0.125, zz), q, [0.85, 0.85, 0.87]);                                  // plinthe inox
          const hx = w - 0.07, hy = 1.03, zr = zz + s * 0.001; const ros = new THREE.CylinderGeometry(0.026, 0.026, 0.008, 22); ros.rotateX(HP); ros.translate(hx, hy, zr + s * 0.004); place('hallInox', ros, q, IX);
          const nk = new THREE.CylinderGeometry(0.009, 0.009, 0.05, 12); nk.rotateX(HP); nk.translate(hx, hy, zr + s * 0.03); place('hallInox', nk, q, IX);
          const lv = new THREE.CylinderGeometry(0.009, 0.009, 0.125, 12); lv.rotateZ(HP); lv.translate(hx - 0.0535, hy, zr + s * 0.052); place('hallInox', lv, q, IX);
          for (const dx of [0, -0.116]) { const sp = new THREE.SphereGeometry(0.009, 10, 8); sp.translate(hx + dx, hy, zr + s * 0.052); place('hallInox', sp, q, IX); }
          const r2 = new THREE.CylinderGeometry(0.022, 0.022, 0.007, 20); r2.rotateX(HP); r2.translate(hx, hy - 0.09, zr + s * 0.0035); place('hallInox', r2, q, IX);
          const cy = new THREE.CylinderGeometry(0.0085, 0.0085, 0.012, 12); cy.rotateX(HP); cy.translate(hx, hy - 0.086, zr + s * 0.008); place('hallBrass', cy, q, IX); }
        place('hallInox', bx(0.0015, 0.22, 0.024, w + 0.0008, 1.02, tk / 2), q, IX);
        for (const y of [0.24, 1.0, hL - 0.2]) { const g = new THREE.CylinderGeometry(0.0095, 0.0095, 0.12, 12); g.translate(-0.005, y, -0.008); place('hallLacquer', g, q, FR); for (const dy of [-0.063, 0.063]) { const c2 = new THREE.CylinderGeometry(0.0105, 0.0105, 0.006, 12); c2.translate(-0.005, y + dy, -0.008); place('hallInox', c2, q, IX); } }
        // ferme-porte : corps alu en tête de vantail, bras articulé vers le linteau
        place('hallInox', bx(0.24, 0.05, 0.045, 0.16, hL - 0.05, tk + 0.0225), q, [0.72, 0.73, 0.75]); place('hallInox', bx(0.012, 0.012, 0.03, 0.2, hL - 0.018, tk + 0.03), q, [0.5, 0.5, 0.52]);
        { const g = new THREE.BoxGeometry(0.3, 0.008, 0.02); g.rotateY(-0.5); g.translate(0.08, hL - 0.012, tk + 0.1); place('hallInox', g, q, [0.6, 0.6, 0.62]); }
        // butoir au sol, là où s'arrête le vantail
        { const tx = q.x + (w - 0.1) * Math.cos(ang), tz = q.z - (w - 0.1) * Math.sin(ang); cyl('hallInox', 0.018, 0.035, tx + 0.01, 0.0175, tz - tk - 0.02, [0.8, 0.8, 0.82], 14); cyl('hallRubber', 0.02, 0.012, tx + 0.01, 0.036, tz - tk - 0.02, [0.07, 0.07, 0.07], 14);
          P.colliders.push({ a: [q.x, q.z], b: [q.x + w * Math.cos(ang), q.z - w * Math.sin(ang)] }); }
        caveL.pop();
      }

      // -------- le contenu
      P.planToo(true);   // visible aussi en vue de dessus
      for (const it of items) it.fn();
      P.planToo(false);
      zone = 0; ZL = binL;
    }
    // =====================================================================================================
    // GARAGES : passage encadré entre les garages 1-2 et 3-4 ; vraie porte de service entre le hall et le garage 3-4
    // =====================================================================================================
    if (o.gpass && o.gdoor) {
      const HP = Math.PI / 2, FR = [0.085, 0.09, 0.098], LQ = [0.55, 0.57, 0.56], IX = [1, 1, 1], eh = 2.04;
      // huisserie acier enveloppante autour d'une baie percée dans un mur parallèle à z
      const casing = (cx, t, a, b, fw, lin) => { for (const sx of [-1, 1]) { const x0 = cx + sx * t / 2, xa = Math.min(x0, x0 + sx * 0.02), xb = Math.max(x0, x0 + sx * 0.02);
          box('hallLacquer', xa, xb, 0, eh + fw, a - fw, a + lin, FR); box('hallLacquer', xa, xb, 0, eh + fw, b - lin, b + fw, FR); box('hallLacquer', xa, xb, eh - lin, eh + fw, a + lin, b - lin, FR, 1); }
        box('hallLacquer', cx - t / 2, cx + t / 2, 0, eh, a, a + lin, FR); box('hallLacquer', cx - t / 2, cx + t / 2, 0, eh, b - lin, b, FR); box('hallLacquer', cx - t / 2, cx + t / 2, eh - lin, eh, a + lin, b - lin, FR, 1); };
      { const g = o.gpass; casing(g.x, g.t, g.a, g.b, 0.06, 0.02); }
      { const g = o.gdoor, lin = 0.03, xg = g.x - g.t / 2, xh = g.x + g.t / 2; casing(g.x, g.t, g.a, g.b, 0.06, lin);
        box('hallLacquer', xh - 0.045, xh, 0, eh - lin, g.a + lin, g.a + lin + 0.014, FR); box('hallLacquer', xh - 0.045, xh, 0, eh - lin, g.b - lin - 0.014, g.b - lin, FR); box('hallLacquer', xh - 0.045, xh, eh - lin - 0.014, eh - lin, g.a + lin, g.b - lin, FR, 1);   // feuillure
        box('hallInox', xg - 0.01, xh + 0.01, 0, 0.007, g.a + lin, g.b - lin, [0.8, 0.8, 0.82], 1);                                         // seuil inox
        box('hallInox', xg + 0.01, xg + 0.05, 0.92, 1.12, g.a + lin, g.a + lin + 0.0015, IX);                                                // gâche
        // vantail tôle, panneau embouti, plinthes inox, béquilles, cylindre, paumelles, ferme-porte ; rabattu contre le mur du garage
        const w = g.b - g.a - 2 * lin - 0.008, hL = eh - lin - 0.014, y0 = 0.01, tk = 0.042, ang = HP + 2.9, q = { x: xg - 0.012, z: g.b - lin - 0.004, ry: ang }, ao = (x, y) => 0.82 + 0.18 * Math.min(1, y / 0.5);
        place('hallLacquer', bx(w, hL, tk, w / 2, y0 + hL / 2, tk / 2), q, LQ.map((v) => v * 0.9), ao);
        for (const [zz, s] of [[tk + 0.0012, 1], [-0.0012, -1]]) { place('hallLacquer', bx(w - 0.12, hL - 0.44, 0.0024, w / 2, y0 + 0.3 + (hL - 0.44) / 2, zz), q, LQ, ao);
          place('hallInox', bx(w - 0.012, 0.22, 0.0016, w / 2, y0 + 0.125, zz), q, [0.85, 0.85, 0.87]);
          const hx = w - 0.07, hy = 1.03, zr = zz + s * 0.001; const ros = new THREE.CylinderGeometry(0.026, 0.026, 0.008, 22); ros.rotateX(HP); ros.translate(hx, hy, zr + s * 0.004); place('hallInox', ros, q, IX);
          const nk = new THREE.CylinderGeometry(0.009, 0.009, 0.05, 12); nk.rotateX(HP); nk.translate(hx, hy, zr + s * 0.03); place('hallInox', nk, q, IX);
          const lv = new THREE.CylinderGeometry(0.009, 0.009, 0.125, 12); lv.rotateZ(HP); lv.translate(hx - 0.0535, hy, zr + s * 0.052); place('hallInox', lv, q, IX);
          for (const dx of [0, -0.116]) { const sp = new THREE.SphereGeometry(0.009, 10, 8); sp.translate(hx + dx, hy, zr + s * 0.052); place('hallInox', sp, q, IX); }
          const r2 = new THREE.CylinderGeometry(0.022, 0.022, 0.007, 20); r2.rotateX(HP); r2.translate(hx, hy - 0.09, zr + s * 0.0035); place('hallInox', r2, q, IX);
          const cy = new THREE.CylinderGeometry(0.0085, 0.0085, 0.012, 12); cy.rotateX(HP); cy.translate(hx, hy - 0.086, zr + s * 0.008); place('hallBrass', cy, q, IX); }
        place('hallInox', bx(0.0015, 0.22, 0.024, w + 0.0008, 1.02, tk / 2), q, IX);
        for (const y of [0.24, 1.0, hL - 0.2]) { const c1 = new THREE.CylinderGeometry(0.0095, 0.0095, 0.12, 12); c1.translate(-0.005, y, -0.008); place('hallLacquer', c1, q, FR); for (const dy of [-0.063, 0.063]) { const c2 = new THREE.CylinderGeometry(0.0105, 0.0105, 0.006, 12); c2.translate(-0.005, y + dy, -0.008); place('hallInox', c2, q, IX); } }
        place('hallInox', bx(0.24, 0.05, 0.045, 0.16, hL - 0.05, tk + 0.0225), q, [0.72, 0.73, 0.75]);
        { const a2 = new THREE.BoxGeometry(0.3, 0.008, 0.02); a2.rotateY(-0.5); a2.translate(0.08, hL - 0.012, tk + 0.1); place('hallInox', a2, q, [0.6, 0.6, 0.62]); }
        const tx = q.x + w * Math.cos(ang), tz = q.z - w * Math.sin(ang); P.colliders.push({ a: [q.x, q.z], b: [tx, tz] });
        cyl('hallInox', 0.018, 0.035, tx - tk - 0.03, 0.0175, tz - 0.1, [0.8, 0.8, 0.82], 14); cyl('hallRubber', 0.02, 0.012, tx - tk - 0.03, 0.036, tz - 0.1, [0.07, 0.07, 0.07], 14);
      }
    }
    // sols de parking peints (par-dessus la dalle), visibles aussi en vue de dessus
    if (o.park) { P.planToo(true);
      o.park.forEach((r, i) => pane('hallPark' + (i + 1), [r.x0, 0.006, r.z1], [r.x1 - r.x0, 0, 0], [0, 0, r.z0 - r.z1], [0, 1, 0], [1, 1, 1], [], 0.16, [0, 1, 0, 1]));
      if (o.gpass) { const r = o.park[0], g = o.gpass, wR = r.x1 - r.x0, dR = r.z1 - r.z0;   // seuil du passage entre les deux garages : même résine
        pane('hallPark1', [r.x1, 0.006, g.b], [o.park[1].x0 - r.x1, 0, 0], [0, 0, g.a - g.b], [0, 1, 0], [1, 1, 1], [], 0.16, [1 - 0.08 / wR, 1, (r.z1 - g.b) / dR, (r.z1 - g.a) / dR]); }
      P.planToo(false);
      // seuil sous les portes de garage : on voyait le terrain entre la résine et la porte
      pane('hallConc', [o.park[0].x0, 0.005, 0.18], [o.park[1].x1 - o.park[0].x0, 0, 0], [0, 0, -0.21], [0, 1, 0], [0.62, 0.63, 0.65]); }
    // gaine technique au fond du garage 1-2 : fermée en visite (le recoin était ouvert, sans sol, on y voyait l'herbe)
    if (o.gaine) { const g = o.gaine; pane('hallWall', [g.x0, 0, g.z], [g.x1 - g.x0, 0, 0], [0, H, 0], [0, 0, 1], g.tint || [0.8, 0.82, 0.84]); }
  });
  return { plant: [xN - 0.27, -0.62] };
}
