# Lokalny pośrednik dla generatora map BKS Wataha.
# Robi to samo co posrednik/worker.js, tylko na tym komputerze: przekazuje zapytania strony do geoportalu
# i odsyła odpowiedź z nagłówkiem, dzięki któremu przeglądarka pozwala stronie ją przeczytać.
# Uruchomienie: dwuklik na "uruchom-posrednik.bat" (albo: python posrednik/lokalny.py). Zatrzymanie: zamknij okno.
# W generatorze map wpisz adres pośrednika: http://127.0.0.1:8787
import http.server
import urllib.parse
import urllib.request

PORT = 8787
DOZWOLONE_STRONY = ('https://bstopcz.github.io', 'null', 'file://')  # dwa ostatnie = strona otwarta z pliku na dysku
DOZWOLONE_SERWERY = ('mapy.geoportal.gov.pl', 'opendata.geoportal.gov.pl')


class Posrednik(http.server.BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        print('  ' + fmt % args, flush=True)

    def _cors(self):
        origin = self.headers.get('Origin') or ''
        self.send_header('Access-Control-Allow-Origin', origin if origin in DOZWOLONE_STRONY else DOZWOLONE_STRONY[0])
        self.send_header('Access-Control-Allow-Methods', 'GET, OPTIONS')
        self.send_header('Access-Control-Allow-Private-Network', 'true')  # zgoda na wywołanie adresu lokalnego ze strony w internecie
        self.send_header('Vary', 'Origin')

    def _reply(self, code, body, ctype='text/plain; charset=utf-8'):
        self.send_response(code)
        self._cors()
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self._reply(204, b'')

    def do_GET(self):
        origin = self.headers.get('Origin') or ''
        if origin and origin not in DOZWOLONE_STRONY:
            return self._reply(403, 'Ta strona nie ma dostępu do pośrednika.'.encode())
        query = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
        target = (query.get('url') or [''])[0]
        if not target:
            return self._reply(200, 'Pośrednik działa. Podaj adres w parametrze url.'.encode())
        parts = urllib.parse.urlparse(target)
        if parts.scheme != 'https' or parts.hostname not in DOZWOLONE_SERWERY:
            return self._reply(403, 'Ten serwer nie jest dozwolony.'.encode())
        try:
            request = urllib.request.Request(target, headers={'User-Agent': 'bno-generator-map'})
            with urllib.request.urlopen(request, timeout=180) as response:
                body = response.read()
                return self._reply(response.status, body, response.headers.get('Content-Type', 'application/octet-stream'))
        except Exception as err:  # geoportal nie odpowiedział: strona dostaje błąd i sama wraca do usługi punktowej
            return self._reply(502, ('Geoportal nie odpowiedział: ' + str(err)).encode())


if __name__ == '__main__':
    print('Pośrednik generatora map działa pod adresem http://127.0.0.1:%d' % PORT)
    print('Zostaw to okno otwarte na czas generowania map. Zamknięcie okna wyłącza pośrednika.')
    http.server.ThreadingHTTPServer(('127.0.0.1', PORT), Posrednik).serve_forever()
