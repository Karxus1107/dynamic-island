// 天氣：Open-Meteo（免費、免金鑰）。位置可自動用 IP 判斷，或在設定填城市。
const WMO = {
  0: ['晴', '☀️', '🌙'], 1: ['大致晴朗', '🌤️', '🌙'], 2: ['多雲', '⛅', '☁️'], 3: ['陰', '☁️', '☁️'],
  45: ['霧', '🌫️'], 48: ['霧凇', '🌫️'],
  51: ['毛毛雨', '🌦️'], 53: ['毛毛雨', '🌦️'], 55: ['毛毛雨', '🌧️'], 56: ['凍毛雨', '🌧️'], 57: ['凍毛雨', '🌧️'],
  61: ['小雨', '🌦️'], 63: ['中雨', '🌧️'], 65: ['大雨', '🌧️'], 66: ['凍雨', '🌧️'], 67: ['凍雨', '🌧️'],
  71: ['小雪', '🌨️'], 73: ['中雪', '🌨️'], 75: ['大雪', '❄️'], 77: ['雪粒', '🌨️'],
  80: ['陣雨', '🌦️'], 81: ['陣雨', '🌧️'], 82: ['強陣雨', '⛈️'], 85: ['陣雪', '🌨️'], 86: ['陣雪', '❄️'],
  95: ['雷雨', '⛈️'], 96: ['雷雨冰雹', '⛈️'], 99: ['雷雨冰雹', '⛈️']
};

let cachedLoc = null;

async function json(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'DynamicIsland/1.0' } });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}

async function geocode(name) {
  const d = await json('https://geocoding-api.open-meteo.com/v1/search?' + new URLSearchParams({ name, count: '1', language: 'zh' }));
  const r = d.results && d.results[0];
  if (!r) throw new Error('找不到城市：' + name);
  return { lat: r.latitude, lon: r.longitude, label: r.name };
}

async function ipLocate() {
  try {
    const d = await json('https://ipapi.co/json/');
    if (d.latitude) return { lat: d.latitude, lon: d.longitude, label: d.city || '' };
  } catch { /* fallback */ }
  const d = await json('https://ipwho.is/?lang=zh-CN');
  if (!d.success) throw new Error('無法自動定位');
  return { lat: d.latitude, lon: d.longitude, label: d.city || '' };
}

async function resolve(cfg) {
  if (cfg.mode === 'city' && cfg.city) {
    if (cachedLoc && cachedLoc.key === 'city:' + cfg.city) return cachedLoc;
    cachedLoc = { key: 'city:' + cfg.city, ...(await geocode(cfg.city)) };
  } else if (!cachedLoc || cachedLoc.key !== 'auto') {
    cachedLoc = { key: 'auto', ...(await ipLocate()) };
  }
  return cachedLoc;
}

async function fetchWeather(cfg) {
  const loc = await resolve(cfg);
  const p = new URLSearchParams({
    latitude: loc.lat, longitude: loc.lon, timezone: 'auto', forecast_days: '1',
    current: 'temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,is_day,wind_speed_10m',
    daily: 'temperature_2m_max,temperature_2m_min,precipitation_probability_max'
  });
  const d = await json('https://api.open-meteo.com/v1/forecast?' + p);
  const c = d.current;
  const w = WMO[c.weather_code] || ['—', '🌡️'];
  return {
    city: cfg.mode === 'city' && cfg.label ? cfg.label : loc.label,
    temp: Math.round(c.temperature_2m),
    feels: Math.round(c.apparent_temperature),
    humidity: c.relative_humidity_2m,
    wind: Math.round(c.wind_speed_10m),
    desc: w[0],
    icon: (!c.is_day && w[2]) ? w[2] : w[1],
    max: Math.round(d.daily.temperature_2m_max[0]),
    min: Math.round(d.daily.temperature_2m_min[0]),
    rain: d.daily.precipitation_probability_max[0],
    updated: Date.now()
  };
}

function resetLocation() { cachedLoc = null; }

module.exports = { fetchWeather, resetLocation, geocode };
