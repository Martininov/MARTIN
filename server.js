// server.js
// Simple proxy to 1xBet "GetSportsShortZip" with gzip handling and small in-memory cache.
// Ready for Render deployment.

const express = require('express');
const axios = require('axios');
const zlib = require('zlib');
const cors = require('cors');

const app = express();
const PORT = process.env.PORT || 3000;

// Allow your frontend to call this backend from any origin.
// In production, replace "*" with your domain for better security.
app.use(cors());

// ---- Small in-memory cache to reduce upstream load ----
const CACHE_TTL = Number(process.env.CACHE_TTL || 20); // seconds
const cache = new Map(); // key -> { expiresAt, data }

function getCache(key) {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    cache.delete(key);
    return null;
  }
  return entry.data;
}
function setCache(key, data) {
  cache.set(key, { data, expiresAt: Date.now() + CACHE_TTL * 1000 });
}

// Build upstream URL from query (fallback to defaults)
function buildUpstreamUrl(q) {
  const sports = q.sports || '40';
  const lng = q.lng || 'fr';
  const gr = q.gr || '54';
  const country = q.country || '96';
  return `https://1x-bet.mobi/LiveFeed/GetSportsShortZip?sports=${encodeURIComponent(sports)}&lng=${encodeURIComponent(lng)}&gr=${encodeURIComponent(gr)}&country=${encodeURIComponent(country)}`;
}

// Health route
app.get('/', (_req, res) => {
  res.send('✅ 1xBet proxy is running. Use /api/sports');
});

// Main proxy route
app.get('/api/sports', async (req, res) => {
  const upstreamUrl = buildUpstreamUrl(req.query);

  // Serve from cache if available
  const cached = getCache(upstreamUrl);
  if (cached) {
    return res.json(cached);
  }

  try {
    const response = await axios.get(upstreamUrl, {
      responseType: 'arraybuffer', // handle gzip or plain
      timeout: 15000,
      headers: {
        'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36',
        'Accept': 'application/json, text/plain, */*',
        'Accept-Encoding': 'gzip, deflate',
        'Referer': 'https://1x-bet.mobi/'
      }
    });

    const buf = Buffer.from(response.data);

    // Try to gunzip; if it fails, try direct JSON parse
    let jsonData;
    try {
      const decompressed = zlib.gunzipSync(buf);
      jsonData = JSON.parse(decompressed.toString('utf-8'));
    } catch (e) {
      try {
        jsonData = JSON.parse(buf.toString('utf-8'));
      } catch (e2) {
        // As a last resort, try inflate
        try {
          const inflated = zlib.inflateSync(buf);
          jsonData = JSON.parse(inflated.toString('utf-8'));
        } catch (e3) {
          console.error('Decompression/parse failed:', e3.message);
          return res.status(502).json({ error: 'Failed to decode upstream response' });
        }
      }
    }

    // Cache and return
    setCache(upstreamUrl, jsonData);
    return res.json(jsonData);
  } catch (err) {
    console.error('Upstream error:', err.message);
    const status = err.response?.status || 500;
    return res.status(status).json({ error: 'Upstream request failed', detail: err.message });
  }
});

app.listen(PORT, () => {
  console.log(`🚀 Server listening on port ${PORT}`);
});
