# -*- coding: utf-8 -*-
"""Składa trzy strony aplikacji z jednego szablonu (szablon.html):
  index.html              – apka biegacza
  organizator/index.html  – panel organizatora
  pracownia/index.html    – pracownia map i tras
Każda strona dostaje tylko swoje zakładki (<main id="tab-...">) i skrypty, które ich potrzebują.
Strony w podfolderach mają <base href="../">, więc wszystkie pliki (skrypty, mapy, dane) biorą z folderu głównego.
Uruchom po każdej zmianie szablonu:  python narzedzia/strony.py
"""
import io, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# skrypt -> zakładki, bez których nie działa (skrypt trafia na stronę tylko wtedy, gdy ma wszystkie)
NEEDS = {
    'info.js': ['info'], 'app.js': ['routes'], 'treningi.js': ['comp'], 'druk.js': ['comp'], 'opisy.js': ['comp'], 'budowa-ui.js': ['build'], 'budowa.js': ['build'],
    'gen.js': ['gen'], 'mapgen.js': ['mapgen'], 'mapgen-wzorce.js': ['mapgen'], 'mapgen-config.js': ['mapgen'], 'mapgen-ui.js': ['mapgen'],
    'kalendarz.js': ['cal'], 'analiza.js': ['replay'], 'odtwarzacz.js': ['comp'], 'organizator.js': ['comp'],
}

# zakładki: (identyfikator, napis w pasku, czy widoczna w pasku)
PAGES = {
    'biegacz': {
        'out': 'index.html', 'title': 'Internetowy Punkt Kontrolny – BKS Wataha', 'manifest': 'manifest.webmanifest', 'cls': '',
        'tabs': [('comp', 'Zawody', 1), ('live', 'Na żywo', 1), ('replay', 'Analiza', 1),
                 ('profile', 'Profil', 0), ('build', 'Ułóż trasę', 0), ('about', 'O projekcie', 0), ('privacy', 'Prywatność', 0)],
        'foot': '<a href="#" onclick="document.getElementById(\'tabbtn-about\').click();scrollTo(0,0);return false">O projekcie</a> · <a href="#" onclick="document.getElementById(\'tabbtn-privacy\').click();scrollTo(0,0);return false">Prywatność i zasady</a> · <a href="organizator/">Dla organizatorów</a> · <a href="pracownia/">Pracownia map i tras</a>',
    },
    'organizator': {
        'out': 'organizator/index.html', 'title': 'BKS Wataha BnO – organizator', 'manifest': 'organizator.webmanifest', 'cls': 'org',
        'tabs': [('comp', 'Zawody', 1), ('gen', 'Nowe zawody', 1), ('live', 'Podgląd mapy', 1), ('help', 'Instrukcja', 1),
                 ('profile', 'Profil', 0)],
        'foot': '<a href="./">Apka biegacza</a> · <a href="pracownia/">Pracownia map i tras</a>',
    },
    'pracownia': {
        'out': 'pracownia/index.html', 'title': 'BKS Wataha BnO – pracownia map i tras', 'manifest': 'pracownia.webmanifest', 'cls': 'org lab',
        'tabs': [('mapgen', 'Generator map', 1), ('build', 'Budowa tras', 1), ('routes', 'Warianty', 1), ('info', 'Założenia', 1), ('cal', 'Kalendarz', 1), ('live', 'Podgląd mapy', 1),
                 ('gen', 'Nowe zawody', 0), ('profile', 'Profil', 0)],
        'foot': '<a href="organizator/">Panel organizatora</a> · <a href="./">Apka biegacza</a>',
    },
}


def build(name, tpl):
    p = PAGES[name]
    sub = '/' in p['out']
    tabs = [t[0] for t in p['tabs']]
    t = tpl
    # zakładki spoza tej strony znikają z pliku
    def keep(m):
        return m.group(0) if m.group(1) in tabs else ''
    t, n = re.subn(r'<main id="tab-(\w+)".*?</main>\n*', keep, t, flags=re.S)
    found = re.findall(r'<main id="tab-(\w+)"', t)
    assert sorted(found) == sorted(tabs), (name, found, tabs)
    # skrypty
    def script(m):
        need = NEEDS.get(m.group(1), [])
        return m.group(0) if all(x in tabs for x in need) else ''
    t = re.sub(r'<script src="([^"]+)"></script>\n', script, t)
    # pasek zakładek
    nav = []
    for tid, label, vis in p['tabs']:
        extra = '' if vis else ' data-ukryta="1" style="display:none" tabindex="-1" aria-hidden="true"'
        nav.append('      <button id="tabbtn-%s" data-tab="%s"%s>%s</button>' % (tid, tid, extra, label))
    t = t.replace('<!--@nav-->', '\n'.join(nav))
    t = t.replace('<!--@stopka-->', '  <span class="footlinks">%s</span>' % p['foot'])
    head = []
    if sub:
        head.append('<base href="../">')
    else:
        # stare adresy (?org, ?lab) prowadzą do nowych stron
        head.append("<script>if (/[?&]org\\b/.test(location.search)) location.replace('organizator/' + location.hash); else if (/[?&]lab\\b/.test(location.search)) location.replace('pracownia/' + location.hash);</script>")
    head.append("<script>window.BNO_PAGE = '%s'; window.BNO_ORG = %s; window.BNO_LAB = %s;%s</script>" % (
        name, 'true' if 'org' in p['cls'] else 'false', 'true' if 'lab' in p['cls'] else 'false',
        " document.documentElement.className = '%s';" % p['cls'] if p['cls'] else ''))
    t = t.replace('<!--@tryb-->', '\n'.join(head))
    if sub:  # <base> musi stać przed pierwszym odnośnikiem do pliku
        t = t.replace('<base href="../">\n', '', 1).replace('<meta charset="utf-8">\n', '<meta charset="utf-8">\n<base href="../">\n', 1)
    assert '<title>BKS Wataha BnO</title>' in t
    t = t.replace('<title>BKS Wataha BnO</title>', '<title>%s</title>' % p['title'], 1)
    t = t.replace('href="manifest.webmanifest"', 'href="%s"' % p['manifest'], 1)
    assert '<!--@' not in t, name
    t = '<!-- Plik składany przez narzedzia/strony.py z szablon.html – zmiany rób w szablonie. -->\n'.join(['<!doctype html>\n', t.split('<!doctype html>\n', 1)[1]])
    out = os.path.join(ROOT, p['out'])
    os.makedirs(os.path.dirname(out), exist_ok=True)
    io.open(out, 'w', encoding='utf-8', newline='').write(t)
    return len(t)


if __name__ == '__main__':
    tpl = io.open(os.path.join(ROOT, 'szablon.html'), encoding='utf-8').read()
    for name in PAGES:
        print(name, build(name, tpl))
