const express = require('express');
const cors = require('cors');
const { createStore, deleteStore } = require('./helmService');

const app = express();
app.use(cors());
app.use(express.json());

// In-memory store registry
let stores = [];

// Audit log
const auditLog = [];
const logAction = (action, storeId, status, details = '') => {
  const entry = {
    timestamp: new Date().toISOString(),
    action,
    storeId,
    status,
    details
  };
  auditLog.push(entry);
  console.log(`[AUDIT] ${entry.timestamp} - ${action} - Store: ${storeId} - ${status}`);
};

// Rate limiting (simple in-memory)
const rateLimitMap = new Map();
const RATE_LIMIT_WINDOW = 60000; // 1 minute
const MAX_REQUESTS_PER_WINDOW = 10;

const checkRateLimit = (req, res, next) => {
  const ip = req.ip || 'unknown';
  const now = Date.now();
  
  if (!rateLimitMap.has(ip)) {
    rateLimitMap.set(ip, []);
  }
  
  const requests = rateLimitMap.get(ip).filter(time => now - time < RATE_LIMIT_WINDOW);
  
  if (requests.length >= MAX_REQUESTS_PER_WINDOW) {
    return res.status(429).json({ error: 'Too many requests. Please try again later.' });
  }
  
  requests.push(now);
  rateLimitMap.set(ip, requests);
  next();
};

// Max stores limit
const MAX_STORES = 50;

// Health check
app.get('/', (req, res) => {
  res.send('Urumi Orchestrator is running');
});

// List all stores
app.get('/stores', (req, res) => {
  res.json(stores);
});

// Get audit logs
app.get('/audit', (req, res) => {
  res.json(auditLog.slice(-100)); // Last 100 entries
});

// Create a new store
app.post('/stores', checkRateLimit, async (req, res) => {
  // Check max stores limit
  if (stores.length >= MAX_STORES) {
    logAction('CREATE_REJECTED', 'N/A', 'FAILED', 'Max stores limit reached');
    return res.status(429).json({ error: `Maximum ${MAX_STORES} stores allowed` });
  }

  // Simple unique ID (no uuid dependency)
  const id = Math.random().toString(36).substring(2, 10);

  // Idempotency check - prevent duplicate store creation
  const existing = stores.find(s => s.id === id);
  if (existing) {
    logAction('CREATE_DUPLICATE', id, 'SKIPPED', 'Store already exists');
    return res.status(200).json(existing);
  }

  const store = {
    id,
    name: `Store ${id}`,
    status: 'Provisioning',
    url: `http://store-${id}.127.0.0.1.nip.io`,
    createdAt: new Date()
  };

  stores.push(store);
  logAction('CREATE_STARTED', id, 'PROVISIONING', '');
  res.status(202).json(store);

  // Provisioning timeout
  const timeout = setTimeout(() => {
    if (store.status === 'Provisioning') {
      store.status = 'Failed';
      store.error = 'Provisioning timeout (5 minutes)';
      logAction('CREATE_TIMEOUT', id, 'FAILED', 'Provisioning exceeded 5 minutes');
    }
  }, 300000); // 5 minutes

  try {
    await createStore(id);
    clearTimeout(timeout);
    store.status = 'Ready';
    logAction('CREATE_SUCCESS', id, 'READY', '');
    console.log(`✅ Store ${id} ready`);
    console.log(`🌐 Access at: ${store.url}`);
  } catch (err) {
    clearTimeout(timeout);
    store.status = 'Failed';
    store.error = err.toString();
    logAction('CREATE_FAILED', id, 'FAILED', err.toString());
    console.error(`❌ Store ${id} failed`, err);
  }
});

// Delete a store
app.delete('/stores/:id', checkRateLimit, async (req, res) => {
  const { id } = req.params;
  const index = stores.findIndex(s => s.id === id);

  if (index === -1) {
    logAction('DELETE_REJECTED', id, 'FAILED', 'Store not found');
    return res.status(404).json({ error: 'Store not found' });
  }

  stores[index].status = 'Deleting';
  logAction('DELETE_STARTED', id, 'DELETING', '');
  res.json({ message: 'Deletion started' });

  try {
    await deleteStore(id);
    stores = stores.filter(s => s.id !== id);
    logAction('DELETE_SUCCESS', id, 'DELETED', '');
    console.log(`🗑️ Store ${id} deleted`);
    console.log(`🧹 Namespace store-${id} cleaned up`);
  } catch (err) {
    const storeIndex = stores.findIndex(s => s.id === id);
    if (storeIndex !== -1) {
      stores[storeIndex].status = 'Error Deleting';
      stores[storeIndex].error = err.toString();
    }
    logAction('DELETE_FAILED', id, 'FAILED', err.toString());
    console.error(err);
  }
});

const PORT = 3001;
app.listen(PORT, () => {
  console.log(`🚀 Orchestrator running on http://localhost:${PORT}`);
});
