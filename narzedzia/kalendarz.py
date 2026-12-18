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


# ---------- stan zgłoszeń i terminy z komunikatów orienteering.waw.pl ----------
def article(page):
    t = text(re.sub(r'<script[\s\S]*?</script>|<style[\s\S]*?</style>', ' ', page))
    a, b = t.find('Przejdź do treści'), t.find('Wybierz język')
    return t[a if a >= 0 else 0:b if b > a else len(t)]


def deadline_in(txt, start):
    """Szuka w komunikacie zdania typu „zapisy do 10 stycznia” / „zgłoszenia do 05.03.2027”. start = pierwszy dzień imprezy."""
    y0, m0, d0 = [int(x) for x in start.split('-')]
    first = datetime.date(y0, m0, d0)
    months = '|'.join(MONTHS)
    pat = r'(?i)(?:zapis\w*|zgłosze\w*|termin\w*)[^.!?]{0,70}?\bdo\s+(?:dnia\s+)?(\d{1,2})(?:\s+(%s)|\.(\d{1,2}))(?:[ .](\d{4}))?' % months
    best = None
    for m in re.finditer(pat, txt):
        day = int(m.group(1))
        mon = MONTHS[m.group(2).lower()] if m.group(2) else int(m.group(3))
        years = [int(m.group(4))] if m.group(4) else [y0, y0 - 1]
        for y in years:
            try:
                d = datetime.date(y, mon, day)
            except ValueError:
                continue
            if d <= first and (first - d).days <= 120:  # termin musi być przed imprezą i niezbyt dawno
                if best is None or d > best:
                    best = d
                break
    return best.isoformat() if best else None


def enrich_waw(events, today):
    """Dla przyszłych imprez: stan zgłoszeń z systemu orienteering.waw.pl i termin wyczytany z komunikatów."""
    pages, n_status, n_dead = {}, 0, 0

    def page(url):
        if url not in pages:
            try:
                pages[url] = get(url)
            except Exception as err:
                print('komunikat: nie wczytał się', url, '-', err)
                pages[url] = ''
        return pages[url]

    for e in events:
        if e['to'] < today.isoformat():
            continue
        if e.get('entry', '').startswith(WAW):
            m = re.search(r'Zgłoszenia (otwarte|wkrótce będą zamknięte|zamknięte|jeszcze nie[^.]{0,40}|zostały zamknięte)\.', article(page(e['entry'])))
            if m:
                e['entryStatus'] = m.group(1)
                n_status += 1
        if not e.get('deadline'):
            for l in e.get('links') or []:
                if not l['u'].startswith(WAW):
                    continue
                d = deadline_in(article(page(l['u'])), e['from'])
                if d:
                    e['deadline'], e['deadlineSrc'] = d, l['u']
                    n_dead += 1
                    break
    print('orienteering.waw.pl: stan zgłoszeń dla', n_status, 'imprez, termin z komunikatu dla', n_dead, '| stron', len(pages))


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
