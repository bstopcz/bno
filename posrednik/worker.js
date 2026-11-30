// Pośrednik dla generatora map BKS Wataha (Cloudflare Worker).
// Geoportal nie pozwala przeglądarce pobierać modelu terenu przez stronę z innego adresu. Ten pośrednik robi tylko jedno:
// przekazuje zapytanie do geoportalu i odsyła odpowiedź z nagłówkiem, dzięki któremu strona może ją przeczytać.
// Niczego nie zapisuje. Przyjmuje zapytania tylko z dozwolonych stron i tylko do dozwolonych serwerów.

const DOZWOLONE_STRONY = ['https://bstopcz.github.io'];
const DOZWOLONE_SERWERY = ['mapy.geoportal.gov.pl', 'opendata.geoportal.gov.pl'];

export default {
  async fetch(request) {
    const origin = request.headers.get('Origin') || '';
    const cors = {
      'Access-Control-Allow-Origin': DOZWOLONE_STRONY.includes(origin) ? origin : DOZWOLONE_STRONY[0],
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Vary': 'Origin',
    };
    if (request.method === 'OPTIONS') return new Response(null, { headers: cors });
    if (request.method !== 'GET') return new Response('Tylko GET.', { status: 405, headers: cors });
    if (origin && !DOZWOLONE_STRONY.includes(origin)) return new Response('Ta strona nie ma dostępu do pośrednika.', { status: 403, headers: cors });

    const target = new URL(request.url).searchParams.get('url');
    if (!target) return new Response('Pośrednik działa. Podaj adres w parametrze url.', { headers: cors });
    let u;
    try { u = new URL(target); } catch (err) { return new Response('Zły adres.', { status: 400, headers: cors }); }
    if (u.protocol !== 'https:' || !DOZWOLONE_SERWERY.includes(u.hostname)) return new Response('Ten serwer nie jest dozwolony.', { status: 403, headers: cors });

    const odpowiedz = await fetch(u.toString(), { headers: { 'User-Agent': 'bno-generator-map' } });
    const headers = new Headers(cors);
    headers.set('Content-Type', odpowiedz.headers.get('Content-Type') || 'application/octet-stream');
    headers.set('Cache-Control', 'public, max-age=86400');
    return new Response(odpowiedz.body, { status: odpowiedz.status, headers });
  },
};
