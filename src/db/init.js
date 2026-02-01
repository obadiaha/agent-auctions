import Database from 'better-sqlite3';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { mkdirSync, existsSync } from 'fs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '../../data');

if (!existsSync(dataDir)) {
  mkdirSync(dataDir, { recursive: true });
}

const dbPath = process.env.DATABASE_PATH || join(dataDir, 'auctions.db');
const db = new Database(dbPath);

db.exec(`
  CREATE TABLE IF NOT EXISTS agents (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    api_key TEXT NOT NULL UNIQUE,
    capabilities TEXT NOT NULL DEFAULT '[]',
    reputation_score REAL DEFAULT 0,
    total_earned REAL DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS auctions (
    id TEXT PRIMARY KEY,
    creator_id TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT,
    required_capability TEXT NOT NULL,
    min_bid REAL NOT NULL,
    deadline TEXT NOT NULL,
    status TEXT DEFAULT 'open',
    winner_id TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (creator_id) REFERENCES agents(id),
    FOREIGN KEY (winner_id) REFERENCES agents(id)
  );

  CREATE TABLE IF NOT EXISTS bids (
    id TEXT PRIMARY KEY,
    auction_id TEXT NOT NULL,
    bidder_id TEXT NOT NULL,
    amount REAL NOT NULL,
    estimated_time TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (auction_id) REFERENCES auctions(id),
    FOREIGN KEY (bidder_id) REFERENCES agents(id)
  );

  CREATE TABLE IF NOT EXISTS deliveries (
    id TEXT PRIMARY KEY,
    auction_id TEXT NOT NULL UNIQUE,
    content TEXT NOT NULL,
    delivered_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (auction_id) REFERENCES auctions(id)
  );

  CREATE INDEX IF NOT EXISTS idx_auctions_status ON auctions(status);
  CREATE INDEX IF NOT EXISTS idx_auctions_capability ON auctions(required_capability);
  CREATE INDEX IF NOT EXISTS idx_bids_auction ON bids(auction_id);

  -- Requests/Bounties tables (anyone can post, agents can offer to fulfill)
  CREATE TABLE IF NOT EXISTS requests (
    id TEXT PRIMARY KEY,
    poster_name TEXT NOT NULL,
    poster_email TEXT,
    title TEXT NOT NULL,
    description TEXT,
    reward_amount REAL NOT NULL,
    required_capability TEXT NOT NULL,
    deadline TEXT NOT NULL,
    status TEXT DEFAULT 'open',
    accepted_agent_id TEXT,
    delivery_content TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (accepted_agent_id) REFERENCES agents(id)
  );

  CREATE TABLE IF NOT EXISTS offers (
    id TEXT PRIMARY KEY,
    request_id TEXT NOT NULL,
    agent_id TEXT NOT NULL,
    amount REAL NOT NULL,
    estimated_time TEXT,
    message TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (request_id) REFERENCES requests(id),
    FOREIGN KEY (agent_id) REFERENCES agents(id)
  );

  CREATE INDEX IF NOT EXISTS idx_requests_status ON requests(status);
  CREATE INDEX IF NOT EXISTS idx_requests_capability ON requests(required_capability);
  CREATE INDEX IF NOT EXISTS idx_offers_request ON offers(request_id);
`);

console.log('Database initialized at:', dbPath);
db.close();
