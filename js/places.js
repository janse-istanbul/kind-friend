/**
 * Suggestions for the country / city fields (<datalist>): typing the first letter
 * shows matching places. Names are given in English, Turkish and Persian so the
 * list matches the interface language. Any other place can still be typed freely.
 */
const C = (en, tr, fa, cities = []) => ({ en, tr, fa, cities });

export const PLACES = [
  C('Turkey', 'Türkiye', 'ترکیه', ['İstanbul', 'Ankara', 'İzmir', 'Bursa', 'Antalya', 'Konya', 'Adana', 'Gaziantep', 'Şanlıurfa', 'Kayseri', 'Mersin', 'Eskişehir', 'Denizli', 'Samsun', 'Kocaeli', 'Sakarya', 'Trabzon', 'Erzurum', 'Van', 'Diyarbakır', 'Malatya', 'Hatay', 'Kahramanmaraş', 'Muğla', 'Tekirdağ', 'Aydın', 'Manisa', 'Balıkesir', 'Edirne', 'Çanakkale', 'Isparta', 'Nevşehir', 'Afyonkarahisar', 'Sivas', 'Yozgat', 'Kırşehir', 'Niğde', 'Aksaray', 'Bolu', 'Düzce']),
  C('Iran', 'İran', 'ایران', ['تهران', 'مشهد', 'اصفهان', 'کرج', 'شیراز', 'تبریز', 'قم', 'اهواز', 'کرمانشاه', 'ارومیه', 'رشت', 'زاهدان', 'کرمان', 'همدان', 'یزد', 'اردبیل', 'بندرعباس', 'اراک', 'زنجان', 'سنندج', 'قزوین', 'خرم‌آباد', 'گرگان', 'ساری', 'Tehran', 'Mashhad', 'Isfahan', 'Karaj', 'Shiraz', 'Tabriz', 'Qom']),
  C('Afghanistan', 'Afganistan', 'افغانستان', ['کابل', 'هرات', 'مزار شریف', 'قندهار', 'جلال‌آباد', 'Kabul', 'Herat', 'Mazar-i-Sharif', 'Kandahar']),
  C('Germany', 'Almanya', 'آلمان', ['Berlin', 'Hamburg', 'München', 'Köln', 'Frankfurt am Main', 'Stuttgart', 'Düsseldorf', 'Dortmund', 'Essen', 'Leipzig', 'Bremen', 'Dresden', 'Hannover', 'Nürnberg']),
  C('Netherlands', 'Hollanda', 'هلند', ['Amsterdam', 'Rotterdam', 'Den Haag', 'Utrecht', 'Eindhoven']),
  C('Belgium', 'Belçika', 'بلژیک', ['Brussels', 'Antwerpen', 'Gent', 'Liège']),
  C('France', 'Fransa', 'فرانسه', ['Paris', 'Marseille', 'Lyon', 'Toulouse', 'Nice', 'Strasbourg']),
  C('Austria', 'Avusturya', 'اتریش', ['Wien', 'Graz', 'Linz', 'Salzburg', 'Innsbruck']),
  C('Switzerland', 'İsviçre', 'سوئیس', ['Zürich', 'Genève', 'Basel', 'Bern', 'Lausanne']),
  C('Sweden', 'İsveç', 'سوئد', ['Stockholm', 'Göteborg', 'Malmö', 'Uppsala']),
  C('Norway', 'Norveç', 'نروژ', ['Oslo', 'Bergen', 'Trondheim']),
  C('Denmark', 'Danimarka', 'دانمارک', ['København', 'Aarhus', 'Odense']),
  C('Finland', 'Finlandiya', 'فنلاند', ['Helsinki', 'Espoo', 'Tampere']),
  C('United Kingdom', 'Birleşik Krallık', 'بریتانیا', ['London', 'Manchester', 'Birmingham', 'Glasgow', 'Leeds', 'Liverpool']),
  C('Ireland', 'İrlanda', 'ایرلند', ['Dublin', 'Cork']),
  C('Italy', 'İtalya', 'ایتالیا', ['Roma', 'Milano', 'Napoli', 'Torino', 'Bologna']),
  C('Spain', 'İspanya', 'اسپانیا', ['Madrid', 'Barcelona', 'Valencia', 'Sevilla']),
  C('Greece', 'Yunanistan', 'یونان', ['Athens', 'Thessaloniki']),
  C('Bulgaria', 'Bulgaristan', 'بلغارستان', ['Sofia', 'Plovdiv', 'Varna']),
  C('Cyprus', 'Kıbrıs', 'قبرس', ['Lefkoşa', 'Girne', 'Gazimağusa', 'Limassol', 'Larnaca']),
  C('Azerbaijan', 'Azerbaycan', 'آذربایجان', ['Bakı', 'Gəncə']),
  C('Georgia', 'Gürcistan', 'گرجستان', ['Tbilisi', 'Batumi']),
  C('Armenia', 'Ermenistan', 'ارمنستان', ['Yerevan']),
  C('Iraq', 'Irak', 'عراق', ['Baghdad', 'Erbil', 'Sulaymaniyah', 'Basra']),
  C('Syria', 'Suriye', 'سوریه', ['Damascus', 'Aleppo']),
  C('United Arab Emirates', 'Birleşik Arap Emirlikleri', 'امارات', ['Dubai', 'Abu Dhabi', 'Sharjah']),
  C('Russia', 'Rusya', 'روسیه', ['Moscow', 'Saint Petersburg']),
  C('Ukraine', 'Ukrayna', 'اوکراین', ['Kyiv', 'Odesa', 'Lviv']),
  C('Canada', 'Kanada', 'کانادا', ['Toronto', 'Vancouver', 'Montreal', 'Calgary', 'Ottawa']),
  C('United States', 'Amerika Birleşik Devletleri', 'آمریکا', ['Los Angeles', 'New York', 'Houston', 'San Francisco', 'Washington, D.C.']),
  C('Australia', 'Avustralya', 'استرالیا', ['Sydney', 'Melbourne', 'Brisbane', 'Perth']),
];

const norm = (s) => String(s || '').trim().toLocaleLowerCase('tr');

/** Country names for the current interface language (with the other spellings after them). */
export function countryOptions(lang) {
  const key = ['fa', 'tr'].includes(lang) ? lang : 'en';
  const main = PLACES.map((p) => p[key]);
  const rest = PLACES.flatMap((p) => ['en', 'tr', 'fa'].filter((k) => k !== key).map((k) => p[k]));
  return [...new Set([...main, ...rest])];
}

/** Cities for the typed country (any spelling); all cities if the country is unknown. */
export function cityOptions(country) {
  const c = norm(country);
  const match = PLACES.find((p) => [p.en, p.tr, p.fa].some((n) => norm(n) === c));
  return match ? match.cities : PLACES.flatMap((p) => p.cities);
}

const esc = (s) => String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
export const optionsHtml = (list) => list.map((v) => `<option value="${esc(v)}"></option>`).join('');

/** Wire a country input + city input to their datalists (city list follows the country). */
export function wirePlaceInputs(countryInput, cityInput, lang) {
  const doc = countryInput.ownerDocument;
  const mk = (id) => {
    let dl = doc.getElementById(id);
    if (!dl) { dl = doc.createElement('datalist'); dl.id = id; doc.body.appendChild(dl); }
    return dl;
  };
  const cdl = mk('dl-countries');
  const tdl = mk('dl-cities');
  cdl.innerHTML = optionsHtml(countryOptions(lang));
  countryInput.setAttribute('list', 'dl-countries');
  cityInput.setAttribute('list', 'dl-cities');
  const refresh = () => { tdl.innerHTML = optionsHtml(cityOptions(countryInput.value)); };
  countryInput.addEventListener('input', refresh);
  countryInput.addEventListener('change', refresh);
  refresh();
}
