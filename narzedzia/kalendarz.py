# Kalendarz zawodów: pobiera terminarze z orienteering.waw.pl i ze strony PZOS (orienteering.org.pl),
# skleja je w jedną listę i zapisuje do pliku kalendarz.json, który wyświetla zakładka „Kalendarz”.
# Uruchamia to codziennie automat GitHuba (.github/workflows/kalendarz.yml); ręcznie: python narzedzia/kalendarz.py
#
# Zasady bezpieczeństwa:
#  - gdy któreś źródło nie odpowie albo zmieni wygląd strony, zostaje ostatnia dobra lista z tego źródła,
#    a skrypt kończy się błędem (GitHub wyśle wtedy e-mail właścicielowi repozytorium);
#  - plik zmienia się tylko wtedy, gdy zmieniła się lista zawodów.
import datetime
import hashlib
import html
import json
import os
import re
import sys
import time
import unicodedata
import urllib.parse
import urllib.request

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'kalendarz.json')
WAW = 'https://www.orienteering.waw.pl'
PZOS = 'https://orienteering.org.pl'
MONTHS = {'stycznia': 1, 'lutego': 2, 'marca': 3, 'kwietnia': 4, 'maja': 5, 'czerwca': 6, 'lipca': 7, 'sierpnia': 8,
          'września': 9, 'października': 10, 'listopada': 11, 'grudnia': 12}
PZOS_TYPES = {'BnO': 'BnO', 'MTBO': 'RJnO', 'NBnO': 'NBnO', 'Trail-O': 'OP'}
MIN_WAW = 30  # mniej imprez w roku bieżącym = strona się zmieniła albo nie wczytała


def get(url):
    req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0 (kalendarz klubowy, raz dziennie)'})
    last = None
    for _ in range(3):
        try:
            return urllib.request.urlopen(req, timeout=90).read().decode('utf-8', errors='replace')
        except Exception as err:  # ponawiamy, serwery bywają chwilowo zajęte
            last = err
    raise last


def text(s):
    return re.sub(r'\s+', ' ', html.unescape(re.sub(r'<[^>]+>', ' ', s))).strip()


def absolute(base, href):
    href = html.unescape(href).strip()
    if href.startswith('//'):
        return 'https:' + href
    if href.startswith('/'):
        return base + href
    return href


def iso(y, m, d):
    return '%04d-%02d-%02d' % (y, m, d)


def waw_dates(s):
    """'19 - 20 grudnia 2026 (sobota - niedziela)' -> ('2026-12-19', '2026-12-20')"""
    s = re.sub(r'\(.*?\)', '', s).strip()
    parts = [p.strip() for p in re.split(r'\s+[-–]\s+', s)]
    m = re.match(r'^(\d{1,2})\s+(\S+)\s+(\d{4})$', parts[-1])
    if not m or m.group(2).lower() not in MONTHS:
        return None
    d2, mo2, y2 = int(m.group(1)), MONTHS[m.group(2).lower()], int(m.group(3))
    if len(parts) == 1:
        return iso(y2, mo2, d2), iso(y2, mo2, d2)
    a = parts[0].split()
    d1 = int(a[0])
    mo1 = MONTHS.get(a[1].lower(), mo2) if len(a) > 1 else mo2
    y1 = int(a[2]) if len(a) > 2 and a[2].isdigit() else (y2 - 1 if mo1 > mo2 else y2)
    return iso(y1, mo1, d1), iso(y2, mo2, d2)


def parse_waw(page):
    rows = re.findall(r'<tr class="grider"><td[^>]*><strong[^>]*>([^<]*)</strong></td>\s*<td[^>]*>([\s\S]*?)</td>', page)
    events, cur = [], None
    for label, val in rows:
        label = label.strip()
        if label == 'Data':
            cur = {'raw': {}}
            events.append(cur)
        if cur is not None:
            cur['raw'][label] = val
    out = []
    for ev in events:
        r = ev['raw']
        dates = waw_dates(text(r.get('Data', '')))
        name = text(r.get('Nazwa', ''))
        if not dates or not name:
            continue
        e = {'from': dates[0], 'to': dates[1], 'name': name, 'src': ['waw']}
        m = re.search(r'href="([^"]+)"', r.get('Nazwa', ''))
        if m:
            e['url'] = absolute(WAW, m.group(1))
        place = text(r.get('Miejsce', ''))
        m = re.match(r'^(.*)\(([^()]*)\)\s*$', place)
        if m:
            e['place'], e['region'] = m.group(1).strip(), m.group(2).strip()
        elif place:
            e['place'] = place
        m = re.search(r'href="([^"]+)"', r.get('Miejsce', ''))
        if m:
            e['map'] = absolute(WAW, m.group(1))
        typ = text(r.get('Typ', ''))
        if ':' in typ:
            e['scope'] = typ.split(':')[0].strip()
        e['types'] = [text(t) for t in re.findall(r'<a[^>]*>([^<]+)</a>', r.get('Typ', ''))]
        desc = text(r.get('Opis', ''))
        if desc:
            e['desc'] = desc
        links = []
        for href, label in re.findall(r'<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)</a>', r.get('Więcej', '')):
            url, label = absolute(WAW, href), text(label)
            if '/entry/' in href:
                e['entry'] = url
            elif label:
                links.append({'t': label, 'u': url})
        if links:
            e['links'] = links
        out.append(e)
    return out


def parse_pzos(page):
    out = []
    blocks = page.split('upcoming-competition')[1:]
    for b in blocks:
        b = re.sub(r'src="data:[^"]*"', '', b)
        m = re.search(r'data-href="(/pzos/detail/competition/(\d+))"', b[:300])
        name = re.search(r'label-primary[^>]*>([\s\S]*?)</label>', b)
        if not m or not name:
            continue
        e = {'id': int(m.group(2)), 'name': text(name.group(1)), 'pzos': PZOS + m.group(1), 'stages': []}
        org = re.search(r'label-warning[^>]*>([\s\S]*?)</label>', b)
        if org and text(org.group(1)):
            e['org'] = text(org.group(1))
        chunks = b.split('label-lightgreen')
        site = re.search(r'<a[^>]*class="link-wrapped"[^>]*href="([^"]+)"', chunks[0])
        if site:
            e['url'] = absolute(PZOS, site.group(1))
        for c in chunks[1:]:
            c = c.split('</p>')[0]
            st = {}
            t = re.search(r'title="([^"]*)"\s*src="/pzos/resources/images/icon_', c)
            if t:
                st['type'] = PZOS_TYPES.get(t.group(1), t.group(1))
            n = re.search(r'/>([^<]*)</span>', c)
            if n and n.group(1).strip():
                st['name'] = n.group(1).strip()
            p = re.search(r'fa-map-marker-alt"></i>([^<]*)', c)
            if p and text(p.group(1)):
                st['place'] = text(p.group(1))
            d = re.search(r'fa-calendar-alt"></i>(?:&nbsp;|\s)*(\d{4}-\d{2}-\d{2})', c)
            if d:
                st['date'] = d.group(1)
            dl = re.search(r'Term\. zgłoszeń:\s*<b>\s*(\d{4}-\d{2}-\d{2})', c)
            if dl:
                st['deadline'] = dl.group(1)
            first = re.search(r'pierwszy:\s*(\d{4}-\d{2}-\d{2})', c)
            if first:
                st['first'] = first.group(1)
            form = re.search(r'fa-info-circle"></i>([\s\S]*?)(?:<a|$)', c)
            if form and text(form.group(1)):
                st['form'] = text(form.group(1))
            pos = re.search(r'destination=(-?\d+\.\d+),(-?\d+\.\d+)', c)
            if pos and (pos.group(1), pos.group(2)) != ('52.23', '21.03'):
                st['pos'] = [round(float(pos.group(1)), 4), round(float(pos.group(2)), 4)]
            if st.get('date'):
                e['stages'].append(st)
        if e['stages']:
            out.append(e)
    return out


# ---------- położenie imprez (do filtra „w mojej okolicy”) ----------
PLACES = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'miejsca.json')


def coords_from(url):
    """Współrzędne z adresu Map Google (po rozwinięciu skróconego linku)."""
    u = url
    for _ in range(3):
        u = urllib.parse.unquote(u)
    for pat in (r'!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)', r'[?&](?:q|ll|query|destination)=(-?\d+\.\d+),\s*(-?\d+\.\d+)', r'/@(-?\d+\.\d+),(-?\d+\.\d+)'):
        m = re.search(pat, u)
        if m:
            lat, lon = float(m.group(1)), float(m.group(2))
            if -90 <= lat <= 90 and -180 <= lon <= 180:
                return [round(lat, 4), round(lon, 4)]
    return None


def locate(events):
    """Dopisuje lat/lon; rozwinięte linki pamięta w miejsca.json, żeby nie pytać o nie codziennie."""
    try:
        cache = json.load(open(PLACES, encoding='utf-8'))
    except Exception:
        cache = {}
    asked = 0
    for e in events:
        pos = None
        link = e.get('map')
        if link:
            if link not in cache and asked < 80:  # najwyżej 80 nowych linków na jedno uruchomienie
                asked += 1
                pos = coords_from(link)
                if not pos:
                    try:
                        req = urllib.request.Request(link, headers={'User-Agent': 'Mozilla/5.0'})
                        pos = coords_from(urllib.request.urlopen(req, timeout=30).geturl())
                    except Exception as err:
                        print('mapa: nie udało się rozwinąć', link, '-', err)
                        continue  # spróbujemy jutro
                cache[link] = pos
            pos = cache.get(link)
        if not pos:
            for s in e.get('stages') or []:
                if s.get('pos'):
                    pos = s['pos']
                    break
        if pos:
            e['lat'], e['lon'] = pos
    with open(PLACES, 'w', encoding='utf-8', newline='\n') as f:
        json.dump(cache, f, ensure_ascii=False, indent=0, sort_keys=True)
        f.write('\n')
    print('położenie: imprez ze współrzędnymi', sum(1 for e in events if 'lat' in e), 'z', len(events), '| nowych linków', asked)


# ---------- stan zgłoszeń (orienteering.waw.pl) i terminy zgłoszeń wyczytane ze stron imprez ----------
TERMS = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'terminy.json')
MAX_PAGES = 60        # najwyżej tyle stron organizatorów na jedno uruchomienie
HOST_PAUSE = 2.0      # sekundy przerwy między zapytaniami do tego samego serwera
AHEAD_DAYS = 150      # strony imprez dalszych niż tyle dni nie są jeszcze sprawdzane
WINDOW_DAYS = 120     # termin najwyżej tyle dni przed imprezą
SKIP_HOSTS = ('facebook.com', 'instagram.com', 'temposim.yq.cz', 'youtube.com', 'youtu.be', 'google.com', 'goo.gl', 'forms.gle', 'office.com')
SKIP_EXT = ('.pdf', '.doc', '.docx', '.xls', '.xlsx', '.jpg', '.jpeg', '.png', '.zip', '.gpx', '.kmz')
MONTHS_EN = {'january': 1, 'february': 2, 'march': 3, 'april': 4, 'may': 5, 'june': 6, 'july': 7, 'august': 8,
             'september': 9, 'october': 10, 'november': 11, 'december': 12}
_PL = '|'.join(MONTHS)
_EN = '|'.join(MONTHS_EN)
_DAYS = r'(?:poniedziałku|wtorku|środy|czwartku|piątku|soboty|niedzieli)'
# „10 stycznia”, „10 stycznia 2027”, „10.01”, „10.01.2027”
_DATE_PL = r'(\d{1,2})(?:\s+(%s)\b|\.(\d{1,2})(?!\d))(?:(?:\s+|\.)(20\d{2})\b)?' % _PL
_DO = r'\bdo\s+(?:dnia\s+|%s,?\s+)?' % _DAYS
# rzeczowniki i czasowniki o zgłoszeniach; bez przymiotników („formularz zgłoszeniowy”) i bez samego słowa „termin”
_TRIG = r'\b(?:zapis(?:y|ów|ami|ach)|zapis(?:ać|ywać|ujemy|ują)\w*|zgłosze(?:nia|ń|nie|niami|niach)|zgłasza\w*|rejestracj[aięą])\b'
RE_PL = re.compile(r'(?i)%s[^.!?]{0,80}?%s%s' % (_TRIG, _DO, _DATE_PL))
RE_PL_NEXT = re.compile(r'(?i)[^.!?]{0,60}?%s%s' % (_DO, _DATE_PL))
RE_PL_TERM = re.compile(r'(?i)\btermin\w*\s+(?:zgłoszeń|zapisów|rejestracji)\b[^.!?\d]{0,30}?(?:%s)?%s' % (_DO, _DATE_PL))
# po angielsku tylko z rokiem: „Registration deadline: February 14, 2027”, „Entry deadlines: … 21 March 2027”
_DATE_EN = r'(?:(\d{1,2})(?:st|nd|rd|th)?\s+(%s)|(%s)\s+(\d{1,2})(?:st|nd|rd|th)?,?)\s+(20\d{2})\b' % (_EN, _EN)
RE_EN = re.compile(r'(?i)\b(?:(?:entry|entries|registration)\s+deadlines?|deadline\s+for\s+(?:entries|entry|registration))\b[^.!?\d]{0,40}?%s' % _DATE_EN)
RE_EN_NEXT = re.compile(r'(?i)[^.!?\d]{0,12}?%s' % _DATE_EN)
RE_FEE = re.compile(r'(?i)płatno|opłat|wpisow|wpłat|przelew|\bod\s+(?:dnia\s+)?\d')  # terminy opłat i zakresy „od 10 do 12 marca”
RE_YEAR = re.compile(r'(?<!\d)(20\d{2})(?!\d)')
TITLE_STOP = {'mistrzostwa', 'mistrzostw', 'polski', 'puchar', 'grand', 'prix', 'bieg', 'biegi', 'rajd', 'zawody', 'trening', 'orientacje',
              'orientacji', 'orienteering', 'meeting', 'open', 'tour', 'festival', 'festiwal', 'cup', 'race', 'city', 'zima', 'zimowe', 'zimowa',
              'wiosna', 'jesien', 'lato', 'nocne', 'nocna', 'gorskie', 'warszawy', 'mazowsza', 'days', 'week', 'world', 'championships', 'final',
              'edycja', 'marsze', 'team', 'klubowe', 'szkolne', 'treningi', 'sprint', 'liga', 'ligi', 'rogaining', 'memorial', 'weekend', 'camp'}


def plain(page):
    """Sam tekst strony; adresy i e-maile zamienione na „§”, żeby ich kropki nie udawały końca zdania."""
    t = text(re.sub(r'(?i)<script[\s\S]*?</script>|<style[\s\S]*?</style>|<!--[\s\S]*?-->', ' ', page))
    t = re.sub(r'(?i)\b(?:https?://|www\.)\S+|\S+@\S+', '§', t)
    return re.sub(r'\(([^()]{0,120})\)', lambda m: '(' + re.sub(r'[!?]', ' ', m.group(1)) + ')', t)  # „(…!)” to nie koniec zdania


def page_title(page):
    parts = re.findall(r'(?is)<title[^>]*>(.*?)</title>', page)[:1] + re.findall(r'(?is)<h1[^>]*>(.*?)</h1>', page)[:1]
    parts += re.findall(r'(?i)<meta[^>]*property="og:title"[^>]*content="([^"]*)"', page)[:1]
    return ' | '.join(text(p) for p in parts if text(p))[:300]


def _pl_date(g):
    return [int(g[3]) if g[3] else 0, MONTHS[g[1].lower()] if g[1] else int(g[2]), int(g[0])]


def _en_date(g):
    return [int(g[4]), MONTHS_EN[(g[1] or g[2]).lower()], int(g[0] or g[3])]


def date_groups(txt):
    """Wszystkie zdania o terminie zgłoszeń na stronie. Każda grupa to daty z jednego zdania: [rok albo 0, miesiąc, dzień, najbliższy rok
    wymieniony przed zdaniem, najbliższy rok po nim] - dwa ostatnie pozwalają odróżnić datę bez roku z tej edycji od zeszłorocznej."""
    groups = []

    def near(a, b):
        before = RE_YEAR.findall(txt[max(0, a - 480):a])
        after = RE_YEAR.search(txt[b:b + 150])
        return [int(before[-1]) if before else 0, int(after.group(1)) if after else 0]

    def chain(m, conv, nxt, size, strict=False):
        if RE_FEE.search(m.group(0)) or (strict and re.search(r'(?i)\btermin', m.group(0))):
            return  # „wpisowe płatne do…”, „w terminie do…” to terminy opłat, nie zgłoszeń
        found, end = [conv(m.groups()[-size:])], m.end()
        while len(found) < 6:
            n = nxt.match(txt, end)
            if not n or RE_FEE.search(n.group(0)):
                break
            found.append(conv(n.groups()))
            end = n.end()
        ctx = near(m.end(), end)  # rok mógł paść też w samym zdaniu, przed datą
        g = [d + ctx for d in found if 1 <= d[1] <= 12 and 1 <= d[2] <= 31]
        if g and g not in groups:
            groups.append(g)

    for m in RE_PL.finditer(txt):
        chain(m, _pl_date, RE_PL_NEXT, 4, True)
    for m in RE_PL_TERM.finditer(txt):
        chain(m, _pl_date, RE_PL_NEXT, 4)
    for m in RE_EN.finditer(txt):
        chain(m, _en_date, RE_EN_NEXT, 5)
    return groups[:40]


def pick_deadline(groups, start, after=None, loose=False):
    """Z zapamiętanych zdań wybiera termin dla imprezy zaczynającej się w dniu start. Zwraca (ostateczny, pierwszy albo None) lub None.
    after = początek poprzedniej imprezy z tej samej strony (termin musi być po niej - tak rozróżniamy rundy cyklu).
    loose = strona dopięta w kalendarzu wprost do tej imprezy (aktualność z orienteering.waw.pl), więc mniej podejrzliwie."""
    y0 = int(start[:4])
    first = datetime.date(y0, int(start[5:7]), int(start[8:10]))
    best = None
    for g in groups:
        ok = []
        for y, mon, day, before, later in g:
            for yy in ([y] if y else [y0, y0 - 1]):
                try:
                    d = datetime.date(yy, mon, day)
                except ValueError:
                    continue
                if d > first or (first - d).days > WINDOW_DAYS:
                    continue
                if not y:  # data bez roku: rok wymieniony tuż przed zdaniem musi być rokiem tej imprezy
                    allowed = (y0, d.year) if loose else (y0,)
                    if before not in allowed or (later and later not in (y0, d.year)):
                        continue
                if after and d.isoformat() <= after:
                    continue
                ok.append(d)
                break
        if ok and (best is None or max(ok) > max(best)):
            best = ok
    if not best:
        return None
    return max(best).isoformat(), (min(best).isoformat() if min(best) < max(best) else None)


def title_matches(name, title):
    """Czy strona jest stroną tej imprezy (a nie np. ogólną stroną klubu z wieloma imprezami)."""
    a, b = norm(name), norm(title or '')
    common = a & b
    return len(common) >= 3 or any(len(w) >= 4 and w not in TITLE_STOP for w in common)


def fetch_page(url):
    """Jedna próba, krótki limit czasu i rozmiaru; tylko strony HTML."""
    req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0 (kalendarz imprez, raz dziennie)', 'Accept': 'text/html,*/*;q=0.5',
                                               'Accept-Language': 'pl,en;q=0.6'})
    with urllib.request.urlopen(req, timeout=20) as r:
        ctype = r.headers.get('Content-Type') or ''
        if ctype and 'html' not in ctype.lower():
            raise ValueError('to nie strona HTML (%s)' % ctype.split(';')[0])
        raw = r.read(1500000)
    m = re.search(r'charset=([\w-]+)', ctype) or re.search(r'charset=["\']?([\w-]+)', raw[:3000].decode('ascii', errors='replace'))
    try:
        return raw.decode(m.group(1) if m else 'utf-8', errors='replace')
    except LookupError:
        return raw.decode('utf-8', errors='replace')


def checkable(url):
    try:
        u = urllib.parse.urlparse(url)
    except ValueError:
        return False
    host = (u.hostname or '').lower()
    if u.scheme not in ('http', 'https') or not host:
        return False
    if any(host == h or host.endswith('.' + h) for h in SKIP_HOSTS):
        return False
    return not u.path.lower().endswith(SKIP_EXT)


def enrich_deadlines(events, today):
    """Termin zgłoszeń wyczytany ze strony imprezy albo z aktualności dopiętych do niej w kalendarzu.
    Sprawdzone adresy pamięta w terminy.json (to, co wyczytano, i kiedy), żeby nie pobierać ich codziennie.
    Kłopot z pojedynczą stroną niczego nie przerywa - najwyżej impreza zostaje bez terminu."""
    try:
        cache = json.load(open(TERMS, encoding='utf-8'))
        if not isinstance(cache, dict):
            cache = {}
    except Exception:
        cache = {}
    before = json.dumps(cache, sort_keys=True)
    tod, horizon = today.isoformat(), (today + datetime.timedelta(days=AHEAD_DAYS)).isoformat()

    def sources(e):
        out = []
        for l in e.get('links') or []:  # aktualności z orienteering.waw.pl dopięte do tej imprezy
            if l.get('u', '').startswith(WAW) and checkable(l['u']):
                out.append((l['u'], True))
        if e.get('url') and checkable(e['url']):
            out.append((e['url'], False))
        for l in e.get('links') or []:
            if l.get('u') and not l['u'].startswith(WAW) and checkable(l['u']):
                out.append((l['u'], False))
        return out

    used = {}  # adres -> daty rozpoczęcia wszystkich imprez, które go podają (także minionych)
    for e in events:
        for u, _ in sources(e):
            used.setdefault(u, set()).add(e['from'])
    todo = [e for e in events if e['to'] >= tod and e['from'] <= horizon and not e.get('deadline')]
    todo.sort(key=lambda e: e['from'])

    asked, failed, last, t0 = 0, 0, {}, time.time()
    for e in todo:
        soon = (datetime.date.fromisoformat(e['from']) - today).days <= 30
        for u, _ in sources(e):
            c = cache.get(u)
            age = (today - datetime.date.fromisoformat(c['d'])).days if c and c.get('d') else 999
            if age < (3 if soon or (c and c.get('e')) else 7):
                continue
            if asked >= MAX_PAGES or time.time() - t0 > 600:
                continue  # reszta jutro; na razie zostaje to, co pamiętamy
            host = urllib.parse.urlparse(u).netloc
            wait = HOST_PAUSE - (time.time() - last.get(host, 0))
            if wait > 0:
                time.sleep(wait)
            asked += 1
            try:
                page = fetch_page(u)
                cache[u] = {'d': tod, 't': page_title(page), 'g': date_groups(plain(page))}
            except Exception as err:
                failed += 1
                print('termin: nie wczytała się', u, '-', str(err)[:120])
                cache[u] = dict(c or {}, d=tod, e=1)  # stare odczyty zostają, spróbujemy za kilka dni
            last[host] = time.time()

    found = 0
    for e in todo:
        for u, loose in sources(e):
            c = cache.get(u) or {}
            if not c.get('g') or not (loose or title_matches(e['name'], c.get('t'))):
                continue
            earlier = [f for f in used.get(u, ()) if f < e['from']]
            got = pick_deadline(c['g'], e['from'], max(earlier) if earlier else None, loose)
            if got:
                e['deadline'], e['deadlineSrc'] = got[0], u
                if got[1]:
                    e['first'] = got[1]
                found += 1
                break

    old_limit = (today - datetime.timedelta(days=30)).isoformat()
    cache = {u: c for u, c in cache.items() if u in used or c.get('d', '') >= old_limit}
    if json.dumps(cache, sort_keys=True) != before:
        with open(TERMS, 'w', encoding='utf-8', newline='\n') as f:
            json.dump(cache, f, ensure_ascii=False, indent=0, sort_keys=True)
            f.write('\n')
    print('terminy ze stron imprez: znaleziono', found, 'z', len(todo), 'imprez bez terminu | pobrano stron', asked, '| nieudanych', failed)


def article(page):
    t = text(re.sub(r'<script[\s\S]*?</script>|<style[\s\S]*?</style>', ' ', page))
    a, b = t.find('Przejdź do treści'), t.find('Wybierz język')
    return t[a if a >= 0 else 0:b if b > a else len(t)]


def enrich_waw(events, today):
    """Dla przyszłych imprez: stan zgłoszeń z systemu zapisów orienteering.waw.pl."""
    n_status, n_pages = 0, 0
    for e in events:
        if e['to'] < today.isoformat() or not e.get('entry', '').startswith(WAW):
            continue
        if n_pages:
            time.sleep(1)  # nie zasypujemy serwera zapytaniami
        n_pages += 1
        try:
            page = get(e['entry'])
        except Exception as err:
            print('zgłoszenia: nie wczytała się', e['entry'], '-', err)
            continue
        m = re.search(r'Zgłoszenia (otwarte|wkrótce będą zamknięte|zamknięte|jeszcze nie[^.]{0,40}|zostały zamknięte)\.', article(page))
        if m:
            e['entryStatus'] = m.group(1)
            n_status += 1
    print('orienteering.waw.pl: stan zgłoszeń dla', n_status, 'imprez | stron', n_pages)


def norm(name):
    s = unicodedata.normalize('NFKD', name.lower().replace('ł', 'l'))
    s = ''.join(ch for ch in s if not unicodedata.combining(ch))
    words = re.findall(r'[a-z]+', s)
    return {w for w in words if len(w) > 2 and not re.fullmatch(r'[ivxlc]+', w) and w not in ('etap', 'runda', 'bno', 'oraz', 'the')}


def same_event(a_name, b_name):
    a, b = norm(a_name), norm(b_name)
    if not a or not b:
        return False
    common = len(a & b)
    return common / min(len(a), len(b)) >= 0.6 and common >= min(2, len(a), len(b))


def merge(waw, pzos):
    events = [dict(e) for e in waw]
    for p in pzos:
        dates = sorted(s['date'] for s in p['stages'])
        deadlines = sorted(s['deadline'] for s in p['stages'] if s.get('deadline'))
        firsts = sorted(s['first'] for s in p['stages'] if s.get('first'))
        target = None
        for e in events:
            if e['from'] <= dates[-1] and e['to'] >= dates[0] and same_event(e['name'], p['name']):
                target = e
                break
        if target is None:
            places = []
            for s in p['stages']:
                if s.get('place') and s['place'] not in places:
                    places.append(s['place'])
            target = {'from': dates[0], 'to': dates[-1], 'name': p['name'], 'src': [], 'scope': 'krajowe',
                      'types': sorted({s['type'] for s in p['stages'] if s.get('type')}), 'place': ', '.join(places)}
            if p.get('url'):
                target['url'] = p['url']
            events.append(target)
        target['src'] = target['src'] + ['pzos']
        target['pzos'] = p['pzos']
        if p.get('org'):
            target['org'] = p['org']
        if deadlines:
            target['deadline'] = deadlines[-1]  # ostateczny termin
            if firsts and firsts[0] < deadlines[-1]:
                target['first'] = firsts[0]     # pierwszy (tańszy) termin
        target['stages'] = p['stages']
        if not target.get('entry'):
            target['entry'] = p['pzos']
    for e in events:
        e['id'] = hashlib.md5((e['from'] + '|' + e['name']).encode('utf-8')).hexdigest()[:10]
    events.sort(key=lambda e: (e['from'], e['to'], e['name']))
    return events


def main():
    today = datetime.date.today()
    try:
        old = json.load(open(OUT, encoding='utf-8'))
    except Exception:
        old = {}
    problems = []

    waw = None
    try:
        waw = []
        for year in (today.year, today.year + 1):
            try:
                part = parse_waw(get('%s/pl/calendar/%d' % (WAW, year)))
            except Exception as err:
                if year == today.year:
                    raise
                print('orienteering.waw.pl: brak strony roku', year, '-', err)
                part = []
            if year == today.year and len(part) < MIN_WAW:
                raise ValueError('tylko %d imprez w roku %d - strona wygląda inaczej niż zwykle' % (len(part), year))
            waw += part
        print('orienteering.waw.pl: imprez', len(waw))
    except Exception as err:
        problems.append('orienteering.waw.pl: %s' % err)
        waw = None

    pzos = None
    try:
        seen, pzos = set(), []
        main_page = get(PZOS + '/pzos/competitions')
        if 'competitions-coming' not in main_page:
            raise ValueError('strona zawodów wygląda inaczej niż zwykle')
        pages = [main_page]
        try:
            pages.append(get('%s/pzos/competitions/%d' % (PZOS, today.year + 1)))
        except Exception as err:
            print('PZOS: brak strony następnego roku -', err)
        for page in pages:
            for e in parse_pzos(page):
                if e['id'] not in seen:
                    seen.add(e['id'])
                    pzos.append(e)
        print('PZOS: zawodów z terminami zgłoszeń', len(pzos))
    except Exception as err:
        problems.append('PZOS: %s' % err)
        pzos = None

    if waw is None and not old.get('events'):
        print('BŁĄD: brak danych i brak wcześniejszej listy.', problems)
        return 1
    if pzos is None:
        pzos = (old.get('raw') or {}).get('pzos', [])
    if waw is None:
        events = old['events']  # zostaje ostatnia dobra lista
    else:
        events = merge(waw, pzos)
        try:
            enrich_waw(events, today)
        except Exception as err:
            problems.append('stan zgłoszeń: %s' % err)
        try:
            enrich_deadlines(events, today)
        except Exception as err:  # terminy to dodatek: ich brak nie jest awarią źródła
            print('terminy ze stron imprez: pominięte -', err)
        try:
            locate(events)
        except Exception as err:
            problems.append('położenie imprez: %s' % err)

    if events != old.get('events') or pzos != (old.get('raw') or {}).get('pzos') or not old:
        data = {'updated': today.isoformat(), 'events': events, 'raw': {'pzos': pzos},
                'sources': [{'name': 'orienteering.waw.pl', 'url': WAW + '/pl/calendar'}, {'name': 'PZOS', 'url': PZOS + '/pzos/competitions'}]}
        with open(OUT, 'w', encoding='utf-8', newline='\n') as f:
            json.dump(data, f, ensure_ascii=False, separators=(',', ':'))
            f.write('\n')
        print('Zapisano kalendarz.json: imprez', len(events), '| z terminem zgłoszeń', sum(1 for e in events if e.get('deadline')))
    else:
        print('Bez zmian: imprez', len(events))
    if problems:
        print('PROBLEMY:', '; '.join(problems))
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
