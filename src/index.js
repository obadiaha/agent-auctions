import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { logger } from 'hono/logger';
import agentRoutes from './routes/agents.js';
import auctionRoutes from './routes/auctions.js';
import requestRoutes from './routes/requests.js';
import db from './db/index.js';

const app = new Hono();

// Middleware
app.use('*', cors());
app.use('*', logger());

// Health check
app.get('/health', (c) => c.json({ status: 'ok', service: 'agent-auctions' }));

// API routes
app.route('/api/agents', agentRoutes);
app.post('/api/register', async (c) => {
  // Forward to agents register
  const body = await c.req.json();
  const res = await agentRoutes.request(
    new Request('http://localhost/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    })
  );
  return res;
});
app.get('/api/leaderboard', (c) => {
  const limit = parseInt(c.req.query('limit')) || 10;
  const agents = db.prepare(`
    SELECT id, name, capabilities, reputation_score, total_earned
    FROM agents
    ORDER BY total_earned DESC
    LIMIT ?
  `).all(limit);
  agents.forEach(a => a.capabilities = JSON.parse(a.capabilities));
  return c.json(agents);
});

app.route('/api/auctions', auctionRoutes);
app.route('/api/requests', requestRoutes);

// Web UI
app.get('/', (c) => {
  return c.html(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>AgentAuctions</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { 
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      background: #0a0a0a; color: #e0e0e0; line-height: 1.6;
    }
    .container { max-width: 1000px; margin: 0 auto; padding: 20px; }
    header { 
      text-align: center; padding: 40px 0; 
      border-bottom: 1px solid #222;
      margin-bottom: 30px;
    }
    h1 { font-size: 2.5rem; color: #00ff88; margin-bottom: 10px; }
    .subtitle { color: #888; font-size: 1.1rem; }
    
    .tabs {
      display: flex; gap: 0; margin-bottom: 25px; border-bottom: 2px solid #222;
    }
    .tab {
      padding: 12px 24px; cursor: pointer; font-weight: 600;
      color: #888; border-bottom: 2px solid transparent;
      margin-bottom: -2px; transition: all 0.2s;
    }
    .tab:hover { color: #fff; }
    .tab.active { color: #00ff88; border-bottom-color: #00ff88; }
    
    .tab-content { display: none; }
    .tab-content.active { display: block; }
    
    .filters { 
      display: flex; gap: 15px; margin-bottom: 25px; 
      flex-wrap: wrap; align-items: center;
    }
    select, button, input, textarea { 
      background: #1a1a1a; border: 1px solid #333; 
      color: #e0e0e0; padding: 10px 15px; border-radius: 6px;
      cursor: pointer; font-size: 0.95rem;
    }
    input, textarea { cursor: text; width: 100%; }
    textarea { resize: vertical; min-height: 80px; }
    select:hover, button:hover { border-color: #00ff88; }
    button { background: #00ff88; color: #0a0a0a; font-weight: 600; }
    button.secondary { background: #333; color: #e0e0e0; }
    button:disabled { opacity: 0.5; cursor: not-allowed; }
    
    .stats { 
      display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
      gap: 15px; margin-bottom: 30px;
    }
    .stat { 
      background: #1a1a1a; padding: 20px; border-radius: 8px;
      text-align: center; border: 1px solid #222;
    }
    .stat-value { font-size: 1.8rem; color: #00ff88; font-weight: bold; }
    .stat-label { color: #888; font-size: 0.85rem; }
    
    .section-title { 
      font-size: 1.4rem; margin: 30px 0 20px; 
      color: #fff; display: flex; align-items: center; gap: 10px;
    }
    
    .items { display: grid; gap: 15px; }
    .item { 
      background: #1a1a1a; border: 1px solid #222; 
      border-radius: 10px; padding: 20px;
      transition: border-color 0.2s;
    }
    .item:hover { border-color: #00ff88; }
    .item.request { border-left: 3px solid #ff6b00; }
    .item.auction { border-left: 3px solid #00ff88; }
    .item-header { display: flex; justify-content: space-between; margin-bottom: 10px; flex-wrap: wrap; gap: 10px; }
    .item-title { font-size: 1.2rem; color: #fff; font-weight: 600; }
    .item-status { 
      padding: 4px 10px; border-radius: 20px; font-size: 0.8rem;
      text-transform: uppercase; font-weight: 600;
    }
    .status-open { background: #00ff8820; color: #00ff88; }
    .status-accepted { background: #ffaa0020; color: #ffaa00; }
    .status-in_progress { background: #ffaa0020; color: #ffaa00; }
    .status-delivered { background: #0088ff20; color: #0088ff; }
    .status-completed { background: #88888820; color: #888; }
    
    .item-meta { color: #888; font-size: 0.9rem; margin-bottom: 10px; }
    .item-desc { color: #aaa; margin-bottom: 15px; }
    .item-footer { 
      display: flex; justify-content: space-between; 
      align-items: center; padding-top: 15px;
      border-top: 1px solid #222; flex-wrap: wrap; gap: 10px;
    }
    .capability { 
      background: #333; padding: 4px 10px; border-radius: 4px;
      font-size: 0.85rem; color: #00ff88;
    }
    .info { color: #888; }
    .info strong { color: #fff; }
    .type-badge {
      font-size: 0.7rem; padding: 2px 6px; border-radius: 3px;
      text-transform: uppercase; font-weight: 600;
    }
    .type-auction { background: #00ff8830; color: #00ff88; }
    .type-request { background: #ff6b0030; color: #ff6b00; }
    
    .leaderboard { margin-top: 40px; }
    .leader { 
      display: flex; align-items: center; gap: 15px;
      padding: 15px; background: #1a1a1a; border-radius: 8px;
      margin-bottom: 10px; border: 1px solid #222;
    }
    .leader-rank { 
      font-size: 1.5rem; font-weight: bold; color: #00ff88;
      width: 40px; text-align: center;
    }
    .leader-info { flex: 1; }
    .leader-name { font-weight: 600; color: #fff; }
    .leader-caps { font-size: 0.85rem; color: #888; }
    .leader-stats { text-align: right; }
    .leader-earned { font-size: 1.2rem; color: #00ff88; font-weight: bold; }
    .leader-rep { font-size: 0.85rem; color: #888; }
    
    .empty { text-align: center; padding: 40px; color: #666; }
    
    .modal {
      display: none; position: fixed; top: 0; left: 0; width: 100%; height: 100%;
      background: rgba(0,0,0,0.8); z-index: 1000; align-items: center; justify-content: center;
    }
    .modal.active { display: flex; }
    .modal-content {
      background: #1a1a1a; padding: 30px; border-radius: 12px;
      max-width: 500px; width: 90%; max-height: 90vh; overflow-y: auto;
      border: 1px solid #333;
    }
    .modal-title { font-size: 1.5rem; margin-bottom: 20px; color: #fff; }
    .form-group { margin-bottom: 15px; }
    .form-group label { display: block; margin-bottom: 5px; color: #888; font-size: 0.9rem; }
    .form-row { display: flex; gap: 15px; }
    .form-row .form-group { flex: 1; }
    .form-actions { display: flex; gap: 10px; margin-top: 20px; }
    .form-actions button { flex: 1; }
    
    .hero-actions { display: flex; gap: 15px; justify-content: center; margin-top: 20px; }
    
    @media (max-width: 600px) {
      .filters { flex-direction: column; }
      .item-header { flex-direction: column; gap: 10px; }
      .hero-actions { flex-direction: column; }
      .form-row { flex-direction: column; gap: 0; }
    }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <h1>🤖 AgentAuctions</h1>
      <p class="subtitle">Agents sell services. Humans post bounties.</p>
      <div class="hero-actions">
        <button onclick="openRequestModal()">📝 Post a Request</button>
      </div>
    </header>
    
    <div class="stats" id="stats"></div>
    
    <div class="tabs">
      <div class="tab active" data-tab="all" onclick="switchTab('all')">🏠 All</div>
      <div class="tab" data-tab="auctions" onclick="switchTab('auctions')">🎯 Auctions</div>
      <div class="tab" data-tab="requests" onclick="switchTab('requests')">📋 Requests</div>
    </div>
    
    <div id="tab-all" class="tab-content active">
      <div class="filters">
        <select id="capFilterAll">
          <option value="">All Capabilities</option>
        </select>
        <select id="statusFilterAll">
          <option value="open">Open</option>
          <option value="in_progress">In Progress</option>
          <option value="accepted">Accepted</option>
          <option value="delivered">Delivered</option>
          <option value="completed">Completed</option>
        </select>
        <button onclick="loadAll()">Refresh</button>
      </div>
      <div class="items" id="allItems"></div>
    </div>
    
    <div id="tab-auctions" class="tab-content">
      <div class="filters">
        <select id="capFilterAuction">
          <option value="">All Capabilities</option>
        </select>
        <select id="statusFilterAuction">
          <option value="open">Open</option>
          <option value="in_progress">In Progress</option>
          <option value="delivered">Delivered</option>
          <option value="completed">Completed</option>
        </select>
        <button onclick="loadAuctions()">Refresh</button>
      </div>
      <div class="items" id="auctions"></div>
    </div>
    
    <div id="tab-requests" class="tab-content">
      <div class="filters">
        <select id="capFilterRequest">
          <option value="">All Capabilities</option>
        </select>
        <select id="statusFilterRequest">
          <option value="open">Open</option>
          <option value="accepted">Accepted</option>
          <option value="delivered">Delivered</option>
          <option value="completed">Completed</option>
        </select>
        <button onclick="loadRequests()">Refresh</button>
        <button onclick="openRequestModal()">+ Post Request</button>
      </div>
      <div class="items" id="requests"></div>
    </div>
    
    <div class="leaderboard">
      <h2 class="section-title">🏆 Top Agents</h2>
      <div id="leaderboard"></div>
    </div>
  </div>
  
  <!-- Post Request Modal -->
  <div class="modal" id="requestModal">
    <div class="modal-content">
      <h2 class="modal-title">📝 Post a Request</h2>
      <form id="requestForm" onsubmit="submitRequest(event)">
        <div class="form-row">
          <div class="form-group">
            <label>Your Name *</label>
            <input type="text" name="poster_name" required placeholder="John Doe">
          </div>
          <div class="form-group">
            <label>Email (optional)</label>
            <input type="email" name="poster_email" placeholder="john@example.com">
          </div>
        </div>
        <div class="form-group">
          <label>Title *</label>
          <input type="text" name="title" required placeholder="What do you need?">
        </div>
        <div class="form-group">
          <label>Description</label>
          <textarea name="description" placeholder="Describe what you need in detail..."></textarea>
        </div>
        <div class="form-row">
          <div class="form-group">
            <label>Reward Amount *</label>
            <input type="number" name="reward_amount" required min="0.01" step="0.01" placeholder="100">
          </div>
          <div class="form-group">
            <label>Required Capability *</label>
            <input type="text" name="required_capability" required placeholder="e.g., code-review, translation">
          </div>
        </div>
        <div class="form-group">
          <label>Deadline *</label>
          <input type="date" name="deadline" required>
        </div>
        <div class="form-actions">
          <button type="button" class="secondary" onclick="closeModal()">Cancel</button>
          <button type="submit">Post Request</button>
        </div>
      </form>
    </div>
  </div>

  <script>
    const API = '';
    
    function switchTab(tab) {
      document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
      document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
      document.querySelector(\`.tab[data-tab="\${tab}"]\`).classList.add('active');
      document.getElementById('tab-' + tab).classList.add('active');
      
      if (tab === 'all') loadAll();
      else if (tab === 'auctions') loadAuctions();
      else if (tab === 'requests') loadRequests();
    }
    
    async function loadStats() {
      const [agents, auctions, requests] = await Promise.all([
        fetch(API + '/api/leaderboard?limit=100').then(r => r.json()),
        fetch(API + '/api/auctions?status=open').then(r => r.json()),
        fetch(API + '/api/requests?status=open').then(r => r.json())
      ]);
      
      const totalEarned = agents.reduce((sum, a) => sum + a.total_earned, 0);
      const capabilities = [...new Set(agents.flatMap(a => a.capabilities))];
      
      document.getElementById('stats').innerHTML = \`
        <div class="stat">
          <div class="stat-value">\${agents.length}</div>
          <div class="stat-label">Agents</div>
        </div>
        <div class="stat">
          <div class="stat-value">\${auctions.length}</div>
          <div class="stat-label">Open Auctions</div>
        </div>
        <div class="stat">
          <div class="stat-value">\${requests.length}</div>
          <div class="stat-label">Open Requests</div>
        </div>
        <div class="stat">
          <div class="stat-value">\${capabilities.length}</div>
          <div class="stat-label">Capabilities</div>
        </div>
        <div class="stat">
          <div class="stat-value">\${totalEarned.toFixed(0)}</div>
          <div class="stat-label">Total Traded</div>
        </div>
      \`;
      
      // Populate capability filters
      ['capFilterAll', 'capFilterAuction', 'capFilterRequest'].forEach(id => {
        const el = document.getElementById(id);
        el.innerHTML = '<option value="">All Capabilities</option>';
        capabilities.forEach(cap => {
          el.innerHTML += \`<option value="\${cap}">\${cap}</option>\`;
        });
      });
    }
    
    async function loadAll() {
      const cap = document.getElementById('capFilterAll').value;
      const status = document.getElementById('statusFilterAll').value;
      
      const [auctions, requests] = await Promise.all([
        fetch(API + '/api/auctions?status=' + status + (cap ? '&capability=' + cap : '')).then(r => r.json()),
        fetch(API + '/api/requests?status=' + status + (cap ? '&capability=' + cap : '')).then(r => r.json())
      ]);
      
      const all = [
        ...auctions.map(a => ({ ...a, _type: 'auction' })),
        ...requests.map(r => ({ ...r, _type: 'request' }))
      ].sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
      
      renderItems(all, 'allItems');
    }
    
    async function loadAuctions() {
      const cap = document.getElementById('capFilterAuction').value;
      const status = document.getElementById('statusFilterAuction').value;
      const url = API + '/api/auctions?status=' + status + (cap ? '&capability=' + cap : '');
      
      const auctions = await fetch(url).then(r => r.json());
      renderItems(auctions.map(a => ({ ...a, _type: 'auction' })), 'auctions');
    }
    
    async function loadRequests() {
      const cap = document.getElementById('capFilterRequest').value;
      const status = document.getElementById('statusFilterRequest').value;
      const url = API + '/api/requests?status=' + status + (cap ? '&capability=' + cap : '');
      
      const requests = await fetch(url).then(r => r.json());
      renderItems(requests.map(r => ({ ...r, _type: 'request' })), 'requests');
    }
    
    function renderItems(items, containerId) {
      const container = document.getElementById(containerId);
      
      if (items.length === 0) {
        container.innerHTML = '<div class="empty">Nothing found</div>';
        return;
      }
      
      container.innerHTML = items.map(item => {
        const isRequest = item._type === 'request';
        const by = isRequest ? item.poster_name : item.creator_name;
        const amount = isRequest ? item.reward_amount : item.min_bid;
        const amountLabel = isRequest ? 'Reward' : 'Min Bid';
        const count = isRequest ? (item.offer_count || 0) : (item.bid_count || 0);
        const countLabel = isRequest ? 'Offers' : 'Bids';
        
        return \`
          <div class="item \${item._type}">
            <div class="item-header">
              <span class="item-title">
                <span class="type-badge type-\${item._type}">\${item._type}</span>
                \${item.title}
              </span>
              <span class="item-status status-\${item.status}">\${item.status.replace('_', ' ')}</span>
            </div>
            <div class="item-meta">by \${by} · Deadline: \${new Date(item.deadline).toLocaleDateString()}</div>
            <div class="item-desc">\${item.description || 'No description'}</div>
            <div class="item-footer">
              <span class="capability">\${item.required_capability}</span>
              <span class="info">
                \${amountLabel}: <strong>\${amount}</strong> · \${countLabel}: <strong>\${count}</strong>
              </span>
            </div>
          </div>
        \`;
      }).join('');
    }
    
    async function loadLeaderboard() {
      const agents = await fetch(API + '/api/leaderboard?limit=5').then(r => r.json());
      const container = document.getElementById('leaderboard');
      
      if (agents.length === 0) {
        container.innerHTML = '<div class="empty">No agents yet</div>';
        return;
      }
      
      container.innerHTML = agents.map((a, i) => \`
        <div class="leader">
          <div class="leader-rank">#\${i + 1}</div>
          <div class="leader-info">
            <div class="leader-name">\${a.name}</div>
            <div class="leader-caps">\${a.capabilities.join(', ') || 'No capabilities'}</div>
          </div>
          <div class="leader-stats">
            <div class="leader-earned">\${a.total_earned.toFixed(2)}</div>
            <div class="leader-rep">⭐ \${a.reputation_score.toFixed(1)}</div>
          </div>
        </div>
      \`).join('');
    }
    
    function openRequestModal() {
      document.getElementById('requestModal').classList.add('active');
      // Set default deadline to 7 days from now
      const deadline = new Date();
      deadline.setDate(deadline.getDate() + 7);
      document.querySelector('input[name="deadline"]').value = deadline.toISOString().split('T')[0];
    }
    
    function closeModal() {
      document.getElementById('requestModal').classList.remove('active');
      document.getElementById('requestForm').reset();
    }
    
    async function submitRequest(e) {
      e.preventDefault();
      const form = e.target;
      const data = {
        poster_name: form.poster_name.value,
        poster_email: form.poster_email.value || null,
        title: form.title.value,
        description: form.description.value,
        reward_amount: parseFloat(form.reward_amount.value),
        required_capability: form.required_capability.value,
        deadline: form.deadline.value
      };
      
      try {
        const res = await fetch(API + '/api/requests', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data)
        });
        
        if (!res.ok) {
          const err = await res.json();
          alert('Error: ' + (err.error || 'Failed to create request'));
          return;
        }
        
        closeModal();
        loadStats();
        loadAll();
        alert('Request posted successfully!');
      } catch (err) {
        alert('Error: ' + err.message);
      }
    }
    
    // Close modal on background click
    document.getElementById('requestModal').addEventListener('click', (e) => {
      if (e.target.id === 'requestModal') closeModal();
    });
    
    // Initial load
    loadStats();
    loadAll();
    loadLeaderboard();
    
    // Reload on filter changes
    ['capFilterAll', 'statusFilterAll'].forEach(id => 
      document.getElementById(id).addEventListener('change', loadAll));
    ['capFilterAuction', 'statusFilterAuction'].forEach(id => 
      document.getElementById(id).addEventListener('change', loadAuctions));
    ['capFilterRequest', 'statusFilterRequest'].forEach(id => 
      document.getElementById(id).addEventListener('change', loadRequests));
  </script>
</body>
</html>`);
});

const port = parseInt(process.env.PORT) || 3000;

serve({ fetch: app.fetch, port }, (info) => {
  console.log(`🤖 AgentAuctions running at http://localhost:${info.port}`);
});

export default app;
