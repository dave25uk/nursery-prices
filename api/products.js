/* Write endpoint for the price list.
 *
 * Reads are public (the anon key in config.js can only SELECT). Everything that
 * changes data has to come through here with the admin PIN, and the service-role
 * key stays on the server.
 */

const FIELDS = ['category', 'name', 'price', 'offer', 'stock', 'comments', 'tags'];

const LIMITS = {
  category: 60,
  name: 120,
  price: 40,
  offer: 60,
  stock: 30,
  comments: 200,
  tags: 400,
};

function readBody(req) {
  if (!req.body) return {};
  if (typeof req.body === 'string') {
    try {
      return JSON.parse(req.body);
    } catch (error) {
      return {};
    }
  }
  return req.body;
}

/* Only known columns, as plain text, trimmed and length-capped. Anything else the
 * caller sends (an id, timestamps, unknown columns) is dropped. */
function cleanProduct(input) {
  const product = {};

  FIELDS.forEach((field) => {
    if (!input || input[field] === undefined || input[field] === null) return;
    const value = String(input[field]).replace(/\s+/g, ' ').trim();
    product[field] = value.slice(0, LIMITS[field]);
  });

  return product;
}

/* Ids are UUIDs in this project; keep it strict so nothing can be injected into
 * the PostgREST filter below. */
function isValidId(id) {
  if (typeof id !== 'string' && typeof id !== 'number') return false;
  const value = String(id);
  return /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(value)
    || /^\d+$/.test(value);
}

/* A speed bump against PIN guessing. Serverless instances are short-lived, so
 * this is not a real lockout, but it stops a script from trying hundreds of
 * PINs in one burst. */
const WINDOW_MS = 5 * 60 * 1000;
const MAX_TRIES = 10;
const tries = new Map();

function clientKey(req) {
  const forwarded = req.headers['x-forwarded-for'] || req.headers['x-real-ip'] || '';
  return String(forwarded).split(',')[0].trim() || 'unknown';
}

function isLockedOut(key) {
  const record = tries.get(key);
  if (!record) return false;
  if (Date.now() - record.first > WINDOW_MS) {
    tries.delete(key);
    return false;
  }
  return record.count >= MAX_TRIES;
}

function recordFailure(key) {
  const record = tries.get(key);
  if (!record || Date.now() - record.first > WINDOW_MS) {
    tries.set(key, { count: 1, first: Date.now() });
  } else {
    record.count += 1;
  }

  // Keep the map from growing without bound on a long-lived instance.
  if (tries.size > 500) {
    tries.forEach((value, storedKey) => {
      if (Date.now() - value.first > WINDOW_MS) tries.delete(storedKey);
    });
  }
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const expectedPin = process.env.ADMIN_PIN;

  if (!expectedPin) {
    return res.status(500).json({ error: 'The server is not configured (ADMIN_PIN missing)' });
  }

  // 1. Check the PIN sent by the admin page
  const pin = req.headers['x-admin-pin'];
  const key = clientKey(req);

  if (isLockedOut(key)) {
    return res.status(429).json({ error: 'Too many attempts. Wait a few minutes and try again.' });
  }

  if (!pin || pin !== expectedPin) {
    recordFailure(key);
    return res.status(401).json({ error: 'Unauthorized' });
  }

  tries.delete(key);

  const body = readBody(req);
  const action = body.action;
  const id = body.id;

  // --- Just check if the PIN is valid and return ---
  if (action === 'verify') {
    return res.status(200).json({ message: 'PIN valid' });
  }

  if (action === 'update' || action === 'delete') {
    if (!isValidId(id)) {
      return res.status(400).json({ error: 'Invalid product id' });
    }
  }

  const product = cleanProduct(body.product);

  if (action === 'create' || action === 'update') {
    if (!product.name || !product.price || !product.category) {
      return res.status(400).json({ error: 'A product needs a name, a price and a category' });
    }
  }

  const supabaseUrl = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !serviceKey) {
    return res.status(500).json({ error: 'The server is not configured (Supabase keys missing)' });
  }

  const baseHeaders = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    'Content-Type': 'application/json',
    Prefer: 'return=representation',
  };

  let response;

  if (action === 'create') {
    response = await fetch(`${supabaseUrl}/rest/v1/products`, {
      method: 'POST',
      headers: baseHeaders,
      body: JSON.stringify(product),
    });
  } else if (action === 'update') {
    response = await fetch(`${supabaseUrl}/rest/v1/products?id=eq.${encodeURIComponent(String(id))}`, {
      method: 'PATCH',
      headers: baseHeaders,
      body: JSON.stringify(product),
    });
  } else if (action === 'delete') {
    response = await fetch(`${supabaseUrl}/rest/v1/products?id=eq.${encodeURIComponent(String(id))}`, {
      method: 'DELETE',
      headers: baseHeaders,
    });
  } else {
    return res.status(400).json({ error: 'Invalid action' });
  }

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    const message = (data && (data.message || data.error || data.hint)) || 'The change could not be saved';
    return res.status(response.status).json({ error: message });
  }

  return res.status(200).json(data);
}
