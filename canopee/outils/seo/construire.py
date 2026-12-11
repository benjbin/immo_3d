#!/usr/bin/env python3
"""Référencement du site Walklot : à relancer après chaque modification de index.html, maquettes.html ou i18n.js.

    python3 outils/seo/construire.py            (depuis canopee/)

Ce que fait le script :
  1. écrit dans chaque page française le bloc « seo » de l'en-tête (canonical, hreflang, aperçu de partage, données structurées) ;
  2. produit les pages anglaises en/index.html et en/maquettes.html, déjà traduites dans le HTML (dictionnaire de i18n.js) ;
  3. écrit sitemap.xml et robots.txt.

Le domaine de production se règle dans outils/seo/site.json : {"domaine": "https://www.exemple.fr"}.
Tant qu'il est vide, les balises qui exigent une adresse complète (canonical, hreflang, og:url, og:image, sitemap,
données structurées) ne sont PAS écrites : une adresse fausse ferait plus de mal que pas d'adresse.
"""
import html, json, os, re, sys

ICI = os.path.dirname(os.path.abspath(__file__))
SITE = os.path.normpath(os.path.join(ICI, '..', '..'))
CONF = json.load(open(os.path.join(ICI, 'site.json'), encoding='utf-8'))
DOM = (CONF.get('domaine') or '').rstrip('/')

# ---------------------------------------------------------------- dictionnaire (le même que le navigateur)
JS = open(os.path.join(SITE, 'i18n.js'), encoding='utf-8').read()
a = JS.index('const EN = ') + 11; b = JS.index(';\n  const RULES = ')
EN = json.loads(JS[a:b])
c = b + len(';\n  const RULES = '); d = JS.index('.map(([a, b]) => [new RegExp(a), b]);')
RULES = [(re.compile(p), re.sub(r'\$(\d)', r'\\g<\1>', t)) for p, t in json.loads(JS[c:d])]
norm = lambda s: re.sub(r'\s+', ' ', s).strip()


def tr(s):
    k = norm(s)
    if not k or not re.search(r'[A-Za-zÀ-ÿ€]', k): return None
    if k in EN: return EN[k]
    m = re.match(r'^Vue (\d+) : (.+)$', k)
    if m: return f'View {m[1]}: {tr(m[2]) or m[2]}'
    m = re.match(r'^(.+) \((\d)\)$', k)
    if m and tr(m[1]) is not None: return f'{tr(m[1])} ({m[2]})'
    hit = False
    if ' · ' in k:
        ps = [EN.get(p) for p in k.split(' · ')]
        if any(p is not None for p in ps): k = ' · '.join(p if p is not None else q for p, q in zip(ps, k.split(' · '))); hit = True
    for rx, to in RULES:
        if rx.search(k): k = rx.sub(to, k, count=1); hit = True
    return k if hit else None


ATTR = re.compile(r'\b(alt|aria-label|title|placeholder|data-alt)="([^"]*)"')
TOK = re.compile(r'(<script\b.*?</script>|<style\b.*?</style>|<!--.*?-->|<[^>]+>)', re.S)
reste = []


def traduire(page):
    """Traduit les textes et attributs du HTML ; ne touche ni aux scripts ni aux styles."""
    out = []
    for i, t in enumerate(TOK.split(page)):
        if i % 2:  # balise, script, style ou commentaire
            if t.startswith('<') and not t.startswith(('<script', '<style', '<!--')):
                def at(m):
                    v = tr(html.unescape(m[2]))
                    return m[0] if v is None else f'{m[1]}="{html.escape(v, quote=True)}"'
                t = ATTR.sub(at, t)
                if t.startswith('<meta') and re.search(r'(name="description"|property="og:(title|description|image:alt)")', t):
                    t = re.sub(r'content="([^"]*)"', lambda m: 'content="%s"' % html.escape(tr(html.unescape(m[1])) or html.unescape(m[1]), quote=True), t)
            out.append(t); continue
        v = tr(html.unescape(t))
        if v is None:
            k = norm(html.unescape(t))
            if k and re.search(r'[éèàçêùâîô]|\b(le|la|les|des|une|votre|vos|pour|du|dans|avec)\b', k) and not re.fullmatch(r'Canopée|.*façade.*', k): reste.append(k[:80])
            out.append(t)
        else:
            out.append(re.sub(r'^(\s*).*?(\s*)$', lambda m: m[1] + html.escape(v, quote=False) + m[2], t, flags=re.S))
    return ''.join(out)


# ---------------------------------------------------------------- bloc d'en-tête
PAGES = {
    'index.html': dict(fr='/', en='/en/', img='img/og-accueil.jpg', alt="Façade de la résidence Canopée côté rue, balcons plantés et toit-terrasse"),
    'maquettes.html': dict(fr='/maquettes.html', en='/en/maquettes.html', img='img/og-accueil.jpg', alt="Vue aérienne de la maquette 3D de Canopée : façade, balcons plantés et toit-terrasse jardin"),
}
VIEWERS = {
    '3d/index.html': dict(fr='/3d/', img='img/og-accueil.jpg'),
    '3d/tour/index.html': dict(fr='/3d/tour/', img='img/og-tour.jpg'),
}
M1, M2 = '<!-- seo : bloc écrit par outils/seo/construire.py, ne pas modifier à la main -->', '<!-- /seo -->'
esc = lambda s: html.escape(s, quote=True)
T = lambda s, lang: (tr(s) or s) if lang == 'en' else s


def meta(page, tag):
    m = re.search(r'<title>(.*?)</title>', page, re.S) if tag == 'title' else re.search(r'<meta name="description" content="([^"]*)"', page)
    return html.unescape(m[1]).strip()


def jsonld(nom, lang, titre, desc, p):
    if not DOM: return ''
    u = DOM + p[lang]; home = DOM + ('/en/' if lang == 'en' else '/')
    org = {"@type": "Organization", "@id": DOM + "/#org", "name": "Walklot", "url": DOM + "/",
           "logo": {"@type": "ImageObject", "url": DOM + "/logo/walklot-icone-512.png", "width": 512, "height": 512},
           "description": T("Maquettes 3D visitables pour l'immobilier neuf", lang)}
    site = {"@type": "WebSite", "@id": home + "#website", "url": home, "name": "Walklot", "inLanguage": lang, "publisher": {"@id": DOM + "/#org"}}
    img = {"@type": "ImageObject", "url": f"{DOM}/{p['img']}", "width": 1200, "height": 630, "caption": T(p['alt'], lang)}
    if nom == 'index.html':
        g = [org, site,
             {"@type": "WebPage", "@id": u + "#webpage", "url": u, "name": titre, "description": desc, "inLanguage": lang,
              "isPartOf": {"@id": home + "#website"}, "about": {"@id": u + "#service"}, "primaryImageOfPage": img},
             {"@type": "Service", "@id": u + "#service", "name": T("Maquettes 3D pour l'immobilier neuf", lang),
              "serviceType": T("Maquette 3D interactive pour programme immobilier neuf", lang),
              "description": T("Walklot fabrique la maquette 3D de votre programme neuf à partir de vos plans. Vos acheteurs s'y promènent librement, dans leur navigateur, depuis un simple lien.", lang),
              "provider": {"@id": DOM + "/#org"}, "audience": {"@type": "BusinessAudience", "name": T("Pour les professionnels de l'immobilier", lang)}}]
    else:
        def item(i, n, d, url, im):
            return {"@type": "ListItem", "position": i, "item": {"@type": "CreativeWork", "name": T(n, lang), "genre": T("Démonstration", lang), "url": DOM + url, "description": T(d, lang),
                    "image": f"{DOM}/{im}", "creator": {"@id": DOM + "/#org"}}}
        g = [org, site,
             {"@type": "CollectionPage", "@id": u + "#webpage", "url": u, "name": titre, "description": desc, "inLanguage": lang, "isPartOf": {"@id": home + "#website"},
              "primaryImageOfPage": img, "breadcrumb": {"@id": u + "#breadcrumb"},
              "mainEntity": {"@type": "ItemList", "itemListElement": [
                  item(1, "Canopée, la résidence", "L'immeuble entier dans son quartier. Faites le tour depuis la rue, entrez à chaque étage et visitez les logements meublés jusqu'au toit-terrasse.", '/3d/', 'img/og-accueil.jpg'),
                  item(2, "Canopée, la tour", "Une tour de verre de 150 m à sa vraie place à Toulouse, entre la gare Matabiau et le canal du Midi, au milieu du quartier réel. Tournez autour et suivez la faille plantée jusqu'aux gradins du sommet, à toute heure du jour.", '/3d/tour/', 'img/og-tour.jpg')]}},
             {"@type": "BreadcrumbList", "@id": u + "#breadcrumb", "itemListElement": [
                 {"@type": "ListItem", "position": 1, "name": "Walklot", "item": home},
                 {"@type": "ListItem", "position": 2, "name": T("Maquettes 3D", lang)}]}]
    return '<script type="application/ld+json">' + json.dumps({"@context": "https://schema.org", "@graph": g}, ensure_ascii=False, separators=(',', ':')) + '</script>\n'


def bloc(nom, lang, titre, desc, p, racine=''):
    L = [M1, '<meta property="og:type" content="website">', '<meta property="og:site_name" content="Walklot">',
         f'<meta property="og:title" content="{esc(titre)}">', f'<meta property="og:description" content="{esc(desc)}">',
         f'<meta property="og:locale" content="{"en_GB" if lang == "en" else "fr_FR"}">', '<meta name="twitter:card" content="summary_large_image">',
         f'<link rel="icon" type="image/png" sizes="48x48" href="{racine}favicon-48.png">', f'<link rel="apple-touch-icon" href="{racine}apple-touch-icon.png">']
    if DOM:
        L += [f'<link rel="canonical" href="{DOM}{p[lang]}">', f'<meta property="og:url" content="{DOM}{p[lang]}">',
              f'<meta property="og:image" content="{DOM}/{p["img"]}">', '<meta property="og:image:width" content="1200">', '<meta property="og:image:height" content="630">']
        if 'alt' in p: L.append(f'<meta property="og:image:alt" content="{esc(T(p["alt"], lang))}">')
        if 'en' in p:
            L += [f'<meta property="og:locale:alternate" content="{"fr_FR" if lang == "en" else "en_GB"}">',
                  f'<link rel="alternate" hreflang="fr" href="{DOM}{p["fr"]}">', f'<link rel="alternate" hreflang="en" href="{DOM}{p["en"]}">',
                  f'<link rel="alternate" hreflang="x-default" href="{DOM}{p["fr"]}">']
            L.append(jsonld(nom, lang, titre, desc, p).rstrip('\n'))
    L.append(M2)
    return '\n'.join(x for x in L if x) + '\n'


def poser(page, b):
    if M1 in page:
        i = page.index(M1); j = page.index(M2) + len(M2) + 1
        return page[:i] + b + page[j:]
    m = re.search(r'<meta name="description" content="[^"]*">\n', page)
    return page[:m.end()] + b + page[m.end():]


# ---------------------------------------------------------------- pages
os.makedirs(os.path.join(SITE, 'en'), exist_ok=True)
for nom, p in PAGES.items():
    src = open(os.path.join(SITE, nom), encoding='utf-8').read()
    fr = poser(src, bloc(nom, 'fr', meta(src, 'title'), meta(src, 'desc'), p))
    open(os.path.join(SITE, nom), 'w', encoding='utf-8').write(fr)
    # version anglaise : traduction du HTML, puis chemins (la page vit un dossier plus bas)
    en = traduire(fr.replace(fr[fr.index(M1):fr.index(M2) + len(M2) + 1], '@@SEO@@\n'))
    en = en.replace('<html lang="fr">', '<html lang="en">', 1)
    en = re.sub(r'(?<=["\'`(, ])(img/|logo/|i18n\.js|3d/|assets-site/)', r'../\1', en)
    en = en.replace('"../3d/"', '"../3d/?lang=en"').replace('"../3d/index.html"', '"../3d/index.html?lang=en"').replace('../3d/index.html?lot=', '../3d/index.html?lang=en&lot=')
    autre = '../' if nom == 'index.html' else '../maquettes.html'
    en, n = re.subn(r'<a class="lang-sw" href="[^"]*" hreflang="en" lang="en" aria-label="[^"]*">EN</a>', f'<a class="lang-sw" href="{autre}" hreflang="fr" lang="fr" aria-label="Version française">FR</a>', en)
    assert n >= 1, 'lien de langue introuvable dans ' + nom
    en = en.replace('@@SEO@@\n', bloc(nom, 'en', meta(en, 'title'), meta(en, 'desc'), p, '../'))
    open(os.path.join(SITE, 'en', nom), 'w', encoding='utf-8').write(en)

for nom, p in VIEWERS.items():
    src = open(os.path.join(SITE, nom), encoding='utf-8').read()
    open(os.path.join(SITE, nom), 'w', encoding='utf-8').write(poser(src, bloc(nom, 'fr', meta(src, 'title'), meta(src, 'desc'), p, '../' * nom.count('/'))))

# ---------------------------------------------------------------- robots et sitemap
robots = 'User-agent: *\nAllow: /\nDisallow: /3d/dev/\n'
if DOM:
    robots += f'\nSitemap: {DOM}/sitemap.xml\n'
    urls = ''
    for p in PAGES.values():
        alt = ''.join(f'  <xhtml:link rel="alternate" hreflang="{h}" href="{DOM}{p[k]}"/>\n' for h, k in (('fr', 'fr'), ('en', 'en'), ('x-default', 'fr')))
        urls += ''.join(f' <url>\n  <loc>{DOM}{p[k]}</loc>\n{alt} </url>\n' for k in ('fr', 'en'))
    open(os.path.join(SITE, 'sitemap.xml'), 'w', encoding='utf-8').write(
        '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n' + urls + '</urlset>\n')
open(os.path.join(SITE, 'robots.txt'), 'w', encoding='utf-8').write(robots)

print('domaine :', DOM or 'NON RÉGLÉ (canonical, hreflang, og:image, sitemap et données structurées non écrits)')
print('textes restés en français dans les pages anglaises :', len(set(reste)))
for r in sorted(set(reste)): print('   ', r)
